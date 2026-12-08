//! The endpoints the web app's pages need: rules, app server, export, recordings, trials. Engines are fake
//! scripts that log their argv, like `setup_tests`.

use crate::run::TOKEN_HEADER;
use crate::tests::state_with;
use crate::{AppState, Project};
use axum::body::{Body, to_bytes};
use axum::http::{Request, StatusCode};
use serde_json::{Value, json};
use std::path::{Path, PathBuf};
use tower::ServiceExt;

fn dir(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("sherlock-api-ui-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

/// A state with the button on for `d`, whose engine is `program`; returns it and its token.
fn on(d: &Path, program: &str, routes: &[(&str, Value)]) -> (AppState, String) {
    let (state, _) = state_with(routes);
    let project = Project {
        program: program.into(),
        langgraph_url: "http://fake".into(),
        sherlock_dir: d.join(".sherlock"),
        dir: d.to_path_buf(),
    };
    let state = state.with_project(Some(project), Some(3000));
    let token = state.run.token.clone();
    (state, token)
}

/// Like `call`, but returns the whole response (headers too).
async fn raw(
    state: &AppState,
    method: &str,
    uri: &str,
    token: Option<&str>,
    body: Option<Value>,
) -> (StatusCode, axum::http::HeaderMap, Value) {
    let mut req = Request::builder().method(method).uri(uri);
    if let Some(t) = token {
        req = req.header(TOKEN_HEADER, t);
    }
    let body = match body {
        Some(b) => {
            req = req.header("content-type", "application/json");
            Body::from(b.to_string())
        }
        None => Body::empty(),
    };
    let res = crate::build_router(state.clone())
        .oneshot(req.body(body).unwrap())
        .await
        .unwrap();
    let (status, headers) = (res.status(), res.headers().clone());
    let bytes = to_bytes(res.into_body(), 64 << 20).await.unwrap();
    (
        status,
        headers,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

async fn call(
    state: &AppState,
    method: &str,
    uri: &str,
    token: Option<&str>,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let (status, _, json) = raw(state, method, uri, token, body).await;
    (status, json)
}

/// Write an executable script `name` into `d` and return its path.
#[cfg(unix)]
fn script(d: &Path, name: &str, body: &str) -> String {
    use std::os::unix::fs::PermissionsExt;
    let path = d.join(name);
    std::fs::write(&path, format!("#!/bin/sh\n{body}\n")).unwrap();
    std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
    path.display().to_string()
}

#[cfg(unix)]
mod rules {
    use super::*;

    const ENGINE: &str = r#"echo "$@" > "$0.argv"
[ -f sherlock.yaml ] || { echo "sherlock-rec: no check file here" >&2; exit 2; }
echo '{"file":"sherlock.yaml","output_key":"answer","rules":[{"type":"contains","value":"x","note":""}]}'"#;

    #[tokio::test]
    async fn the_engines_rules_pass_through_and_a_missing_check_is_a_plain_404() {
        let d = dir("rules");
        let engine = script(&d, "rec.sh", &format!("cd \"{}\"\n{ENGINE}", d.display()));
        let (state, _) = on(&d, &engine, &[]);
        let (status, none) = call(&state, "GET", "/api/rules", None, None).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{none}");
        assert_eq!(none["error"], "no check file here");

        std::fs::write(d.join("sherlock.yaml"), "output_key: answer\n").unwrap();
        let (status, rules) = call(&state, "GET", "/api/rules", None, None).await;
        assert_eq!(status, StatusCode::OK, "{rules}");
        assert_eq!(rules["output_key"], "answer");
        assert_eq!(rules["rules"][0]["type"], "contains");
        let argv = std::fs::read_to_string(format!("{engine}.argv")).unwrap();
        assert!(argv.starts_with("rules --project "), "{argv}");

        let (status, _) = call(&state, "GET", "/api/rules?graph=team", None, None).await;
        assert_eq!(
            status,
            StatusCode::OK,
            "the shared sherlock.yaml is the fallback"
        );
        let argv = std::fs::read_to_string(format!("{engine}.argv")).unwrap();
        assert!(
            argv.contains(" -c ") && argv.contains("sherlock.yaml"),
            "{argv}"
        );
        let (status, _) = call(&state, "GET", "/api/rules?graph=a%20b", None, None).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
    }

    #[tokio::test]
    async fn rules_need_a_project() {
        let (state, _) = state_with(&[]);
        let (status, _) = call(&state, "GET", "/api/rules", None, None).await;
        assert_eq!(status, StatusCode::NOT_FOUND);
    }
}

mod trials {
    use super::*;

    fn demo_state() -> AppState {
        let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../../eval/harness/fixtures/sherlock-demo");
        state_with(&[]).0.with_sherlock_dir(dir)
    }

    #[tokio::test]
    async fn a_diagnosis_lists_its_trials_with_the_fork_thread_of_each() {
        let state = demo_state();
        let id = "01a1371a-f0a7-79f2-bb6e-4b065c36df4b";
        let (status, trials) = call(
            &state,
            "GET",
            &format!("/api/diagnoses/{id}/trials"),
            None,
            None,
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{trials}");
        let trials = trials.as_array().unwrap();
        assert_eq!(trials.len(), 3);
        assert_eq!(trials[0]["n"], 1);
        assert_eq!(trials[0]["restored"], json!(["retriever", "extractor"]));
        assert_eq!(
            trials[0]["fork_thread"],
            "01a1371b-1ba3-7082-be3c-36273e6b3eec"
        );
        for key in ["verdict", "label", "fork_node"] {
            assert!(!trials[0][key].is_null(), "{key}");
        }
        let (status, _) = call(&state, "GET", "/api/diagnoses/nope/trials", None, None).await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        let (status, _) = call(&state, "GET", "/api/diagnoses/.x/trials", None, None).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
    }

    /// A trial's fork on the server: the parent's checkpoints copied as `update`s, then the re-run (`loop`).
    #[tokio::test]
    async fn the_steps_of_a_fork_thread_load_like_any_run() {
        let cp = |step: i64, source: &str, node: Option<&str>, out: Value| {
            json!({"values": {"answer": step}, "next": [],
                   "checkpoint": {"checkpoint_id": format!("c{step}")},
                   "metadata": {"step": step, "source": source, "sherlock_fork_of": "bad"},
                   "created_at": format!("2026-01-01T00:00:0{step}Z"),
                   "tasks": node.map(|n| json!({"id": n, "name": n, "result": out})).into_iter().collect::<Vec<_>>()})
        };
        let history = json!([
            cp(2, "loop", None, Value::Null),
            cp(1, "update", Some("writer"), json!({"answer": 2})),
            cp(0, "update", Some("router"), json!({"answer": 1})),
        ]);
        let (state, _) = state_with(&[("/threads/fork-1/history", history)]);
        let (status, steps) = call(&state, "GET", "/api/runs/fork-1/steps", None, None).await;
        assert_eq!(status, StatusCode::OK, "{steps}");
        let nodes: Vec<_> = steps["steps"]
            .as_array()
            .unwrap()
            .iter()
            .map(|s| s["node"].as_str().unwrap())
            .collect();
        assert_eq!(nodes, ["router", "writer"]);
        assert_eq!(steps["final_state"]["answer"], 2);
    }
}

#[cfg(unix)]
mod export {
    use super::*;

    const DEMO_ID: &str = "01a1371a-f0a7-79f2-bb6e-4b065c36df4b";

    fn routes(id: &str) -> Vec<(String, Value)> {
        let step = |n: i64, node: &str| {
            json!({"values": {"answer": n}, "next": [],
                   "checkpoint": {"checkpoint_id": format!("c{n}")},
                   "metadata": {"step": n, "source": "loop", "assistant_id": "a1"},
                   "created_at": format!("2026-01-01T00:00:0{n}Z"),
                   "tasks": [{"id": node, "name": node, "result": {"answer": n}}]})
        };
        vec![
            (
                format!("/threads/{id}"),
                json!({"thread_id": id, "status": "idle", "created_at": "2026-01-01T00:00:00Z",
                       "metadata": {"assistant_id": "a1", "graph_id": "team"}}),
            ),
            (
                format!("/threads/{id}/history"),
                json!([step(1, "writer"), step(0, "router")]),
            ),
        ]
    }

    fn state_for(d: &Path, id: &str, engine: &str) -> AppState {
        let routes = routes(id);
        let routes: Vec<_> = routes
            .iter()
            .map(|(p, v)| (p.as_str(), v.clone()))
            .collect();
        on(d, engine, &routes).0
    }

    #[tokio::test]
    async fn the_export_holds_run_steps_calls_and_diagnosis_as_one_download() {
        let d = dir("export");
        let engine = script(
            &d,
            "rec.sh",
            "echo '{\"schema\":1,\"steps\":[],\"nodes\":{}}'",
        );
        let demo = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../../eval/harness/fixtures/sherlock-demo");
        std::fs::create_dir_all(d.join(".sherlock")).unwrap();
        std::fs::write(d.join(".sherlock/cassette.db"), "x").unwrap();
        let state = state_for(&d, DEMO_ID, &engine).with_sherlock_dir(demo);
        let uri = format!("/api/runs/{DEMO_ID}/export");
        let (status, headers, body) = raw(&state, "GET", &uri, None, None).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(
            headers["content-disposition"],
            format!("attachment; filename=\"sherlock-run-{DEMO_ID}.json\"")
        );
        assert_eq!(body["schema"], 1);
        assert_eq!(body["run"]["thread_id"], DEMO_ID);
        assert_eq!(body["steps"]["steps"].as_array().unwrap().len(), 2);
        assert_eq!(body["calls"]["schema"], 1);
        assert_eq!(body["diagnosis"]["summary"]["status"], "found");
    }

    #[tokio::test]
    async fn what_is_missing_is_null_and_a_bad_id_is_refused() {
        let d = dir("export-null");
        let engine = script(&d, "rec.sh", "exit 1");
        let state = state_for(&d, "t1", &engine);
        let (status, body) = call(&state, "GET", "/api/runs/t1/export", None, None).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert!(body["run"].is_object() && body["steps"].is_object());
        assert!(
            body["calls"].is_null() && body["diagnosis"].is_null(),
            "{body}"
        );
        let (status, _) = call(&state, "GET", "/api/runs/.x/export", None, None).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
    }
}

/// The `POST`s are guarded like `/api/diagnose`: token, a local Host and Origin, the button on.
#[cfg(unix)]
async fn assert_guarded(state: &AppState, token: &str, uri: &str, body: Value) {
    let (status, _) = call(state, "POST", uri, None, Some(body.clone())).await;
    assert_eq!(status, StatusCode::FORBIDDEN, "{uri} without a token");
    let (status, _) = call(state, "POST", uri, Some("wrong"), Some(body.clone())).await;
    assert_eq!(status, StatusCode::FORBIDDEN, "{uri} with a wrong token");
    let req = |extra: (&str, &str)| {
        Request::builder()
            .method("POST")
            .uri(uri)
            .header(TOKEN_HEADER, token)
            .header("content-type", "application/json")
            .header(extra.0, extra.1)
            .body(Body::from(body.to_string()))
            .unwrap()
    };
    for bad in [("origin", "http://evil.example"), ("host", "evil.example")] {
        let res = crate::build_router(state.clone())
            .oneshot(req(bad))
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::FORBIDDEN, "{uri} with {bad:?}");
    }
    let (off, _) = state_with(&[]);
    let (status, _) = call(&off, "POST", uri, None, Some(body)).await;
    assert_eq!(
        status,
        StatusCode::SERVICE_UNAVAILABLE,
        "{uri} with the button off"
    );
}

#[cfg(unix)]
mod recordings {
    use super::*;

    const ENGINE: &str = r#"echo "$@" > "$0.argv"
echo '{"dry_run":true,"older_than_days":30,"removed":{"sessions":1,"runs":["r1"],"calls":4,"bytes":99},"kept":{"baseline_runs":[],"diagnosed_runs":["r2"]},"threads":"not touched"}'"#;

    #[tokio::test]
    async fn the_recordings_page_shows_the_cassette_and_the_sessions() {
        let d = dir("recordings");
        let (state, _) = on(&d, "rec", &[]);
        let state = state.with_sherlock_dir(d.join(".sherlock"));
        let (status, none) = call(&state, "GET", "/api/recordings", None, None).await;
        assert_eq!(status, StatusCode::OK, "{none}");
        assert!(
            none["cassette"].is_null() && none["sessions"] == json!([]),
            "{none}"
        );

        std::fs::create_dir_all(d.join(".sherlock")).unwrap();
        std::fs::write(d.join(".sherlock/cassette.db"), "12345").unwrap();
        let session = app_core::sessions::Session {
            id: "s1".into(),
            command: "test".into(),
            started_at: "2026-01-01T00:00:00Z".into(),
            finished_at: "2026-01-01T00:01:00Z".into(),
            exit_code: 0,
            cwd: d.display().to_string(),
            git_sha: None,
        };
        app_core::sessions::append(&d.join(".sherlock"), &session).unwrap();
        let (_, page) = call(&state, "GET", "/api/recordings", None, None).await;
        assert_eq!(page["cassette"]["bytes"], 5);
        assert!(
            page["cassette"]["path"]
                .as_str()
                .unwrap()
                .ends_with("cassette.db")
        );
        assert_eq!(page["sessions"][0]["id"], "s1");
        assert_eq!(
            page["sessions"][0]["runs"], 0,
            "the fake server lists no runs"
        );
    }

    #[tokio::test]
    async fn pruning_goes_to_the_engine_and_is_guarded() {
        let d = dir("prune");
        let engine = script(&d, "rec.sh", ENGINE);
        let (state, token) = on(&d, &engine, &[]);
        let t = Some(token.as_str());
        let uri = "/api/recordings/prune";
        assert_guarded(&state, &token, uri, json!({"older_than_days": 30})).await;

        let (status, out) = call(
            &state,
            "POST",
            uri,
            t,
            Some(json!({"older_than_days": 30, "dry_run": false})),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{out}");
        assert_eq!(out["removed"]["runs"], json!(["r1"]));
        let argv = std::fs::read_to_string(format!("{engine}.argv")).unwrap();
        assert!(
            argv.starts_with("prune --older-than-days 30 --project "),
            "{argv}"
        );
        assert!(!argv.contains("--dry-run"), "{argv}");

        let (_, _) = call(&state, "POST", uri, t, Some(json!({"older_than_days": 7}))).await;
        let argv = std::fs::read_to_string(format!("{engine}.argv")).unwrap();
        assert!(
            argv.trim_end().ends_with("--dry-run"),
            "leaving dry_run out must not delete: {argv}"
        );

        let (_, _) = call(
            &state,
            "POST",
            uri,
            t,
            Some(json!({"older_than_days": 30, "dry_run": false, "force": true})),
        )
        .await;
        let argv = std::fs::read_to_string(format!("{engine}.argv")).unwrap();
        assert!(argv.trim_end().ends_with("--force"), "{argv}");

        for days in [0, 99999999] {
            let (status, _) = call(
                &state,
                "POST",
                uri,
                t,
                Some(json!({"older_than_days": days})),
            )
            .await;
            assert_eq!(status, StatusCode::BAD_REQUEST, "{days}");
        }
        state
            .run
            .board
            .lock()
            .unwrap()
            .start_test("x".into(), 0)
            .unwrap();
        let (status, _) = call(&state, "POST", uri, t, Some(json!({"older_than_days": 7}))).await;
        assert_eq!(status, StatusCode::CONFLICT);
    }

    #[tokio::test]
    async fn an_engine_that_fails_is_a_502_with_its_last_line() {
        let d = dir("prune-fail");
        let engine = script(
            &d,
            "rec.sh",
            "echo 'sherlock-rec: the cassette is locked' >&2; exit 1",
        );
        let (state, token) = on(&d, &engine, &[]);
        let (status, out) = call(
            &state,
            "POST",
            "/api/recordings/prune",
            Some(&token),
            Some(json!({"older_than_days": 7})),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_GATEWAY);
        assert!(
            out["error"]
                .as_str()
                .unwrap()
                .contains("the cassette is locked"),
            "{out}"
        );
    }
}

#[cfg(unix)]
mod app_server {
    use super::*;
    use crate::appctl::App;
    use std::sync::Arc;

    /// A port nothing listens on, and a state whose LangGraph server is meant to be there.
    fn state_on_free_port(d: &Path, command: &str, grace_ms: u64) -> (AppState, u16, String) {
        let port = std::net::TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap()
            .port();
        let (mut state, token) = on(d, "rec", &[]);
        state.source = ("langgraph", format!("http://127.0.0.1:{port}"));
        let mut app = App::new(Some(command.to_string()));
        app.grace = std::time::Duration::from_millis(grace_ms);
        state.app = Arc::new(app);
        (state, port, token)
    }

    /// Answers `/ok` on `port`, like a LangGraph server that finished booting.
    async fn serve_ok(port: u16) -> tokio::task::JoinHandle<()> {
        let listener = tokio::net::TcpListener::bind(("127.0.0.1", port))
            .await
            .unwrap();
        tokio::spawn(async move {
            use tokio::io::{AsyncReadExt, AsyncWriteExt};
            while let Ok((mut socket, _)) = listener.accept().await {
                let mut buf = [0u8; 1024];
                let _ = socket.read(&mut buf).await;
                let _ = socket
                    .write_all(
                        b"HTTP/1.1 200 OK\r\ncontent-length: 2\r\nconnection: close\r\n\r\n{}",
                    )
                    .await;
            }
        })
    }

    const FAKE_APP: &str = r#"echo "app is booting"
trap 'echo flushed > "$0.flushed"; exit 0' INT
while :; do sleep 0.05; done"#;

    #[tokio::test]
    async fn the_app_is_started_logged_seen_running_and_stopped_with_ctrl_c() {
        let d = dir("app");
        let fake = script(&d, "fake-app.sh", FAKE_APP);
        let (state, port, token) = state_on_free_port(&d, &fake, 10_000);
        let t = Some(token.as_str());

        let (status, app) = call(&state, "GET", "/api/app", None, None).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(
            app,
            json!({"state": "stopped", "url": format!("http://127.0.0.1:{port}"), "started_by_sherlock": false})
        );
        let (status, _) = call(&state, "POST", "/api/app/stop", t, None).await;
        assert_eq!(status, StatusCode::CONFLICT, "nothing of ours to stop");

        let (status, app) = call(&state, "POST", "/api/app/start", t, None).await;
        assert_eq!(status, StatusCode::ACCEPTED, "{app}");
        assert_eq!(
            (&app["state"], &app["started_by_sherlock"]),
            (&json!("starting"), &json!(true))
        );
        let (status, _) = call(&state, "POST", "/api/app/start", t, None).await;
        assert_eq!(status, StatusCode::CONFLICT, "already ours");

        let server = serve_ok(port).await;
        let (_, app) = call(&state, "GET", "/api/app", None, None).await;
        assert_eq!(
            (&app["state"], &app["started_by_sherlock"]),
            (&json!("running"), &json!(true))
        );
        let log = std::fs::read_to_string(d.join(".sherlock/app.log")).unwrap();
        assert!(log.contains("app is booting"), "{log}");

        let (status, app) = call(&state, "POST", "/api/app/stop", t, None).await;
        assert_eq!(status, StatusCode::OK, "{app}");
        assert!(
            Path::new(&format!("{fake}.flushed")).exists(),
            "Ctrl-C reached the app, which flushed before it exited"
        );
        server.abort();
        let (_, app) = call(&state, "GET", "/api/app", None, None).await;
        assert_eq!(
            (&app["state"], &app["started_by_sherlock"]),
            (&json!("stopped"), &json!(false))
        );
    }

    #[tokio::test]
    async fn an_app_that_ignores_ctrl_c_is_killed_after_the_grace_period() {
        let d = dir("app-kill");
        let stubborn = script(
            &d,
            "stubborn.sh",
            "trap '' INT\nwhile :; do sleep 0.05; done",
        );
        let (state, _, token) = state_on_free_port(&d, &stubborn, 300);
        let t = Some(token.as_str());
        call(&state, "POST", "/api/app/start", t, None).await;
        let began = std::time::Instant::now();
        let (status, app) = call(&state, "POST", "/api/app/stop", t, None).await;
        assert_eq!(
            (status, &app["state"]),
            (StatusCode::OK, &json!("stopped")),
            "{app}"
        );
        assert!(
            began.elapsed() >= std::time::Duration::from_millis(300),
            "it was given the grace period first"
        );
        assert!(began.elapsed() < std::time::Duration::from_secs(10));
    }

    #[tokio::test]
    async fn a_server_sherlock_did_not_start_is_not_started_again_or_stopped() {
        let d = dir("app-foreign");
        let (state, port, token) = state_on_free_port(&d, "/no/such/app", 100);
        let t = Some(token.as_str());
        let (status, app) = call(&state, "POST", "/api/app/start", t, None).await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{app}");
        assert!(
            app["error"].as_str().unwrap().contains("--app-command"),
            "{app}"
        );

        let server = serve_ok(port).await;
        let (_, app) = call(&state, "GET", "/api/app", None, None).await;
        assert_eq!(
            (&app["state"], &app["started_by_sherlock"]),
            (&json!("running"), &json!(false))
        );
        let (status, _) = call(&state, "POST", "/api/app/start", t, None).await;
        assert_eq!(status, StatusCode::CONFLICT);
        let (status, _) = call(&state, "POST", "/api/app/stop", t, None).await;
        assert_eq!(status, StatusCode::CONFLICT);
        server.abort();
    }

    #[tokio::test]
    async fn starting_and_stopping_are_guarded_like_the_run_button() {
        let d = dir("app-guard");
        let (state, _, token) = state_on_free_port(&d, "/no/such/app", 100);
        for uri in ["/api/app/start", "/api/app/stop"] {
            assert_guarded(&state, &token, uri, json!({})).await;
        }
    }

    #[test]
    fn the_command_is_langgraph_dev_on_the_port_of_the_url_with_uv_for_a_python_project() {
        let d = dir("app-argv");
        let plain = crate::appctl::argv(None, &d, 2024);
        assert_eq!(
            plain,
            [
                "langgraph",
                "dev",
                "--no-browser",
                "--no-reload",
                "--port",
                "2024"
            ]
        );
        std::fs::write(d.join("pyproject.toml"), "").unwrap();
        let uv = crate::appctl::argv(None, &d, 3301);
        assert_eq!(uv[..3], ["uv", "run", "langgraph"]);
        assert_eq!(uv.last().unwrap(), "3301");
        let own = crate::appctl::argv(Some("make  serve"), &d, 1);
        assert_eq!(own, ["make", "serve"]);
        assert_eq!(
            crate::appctl::local_port("http://localhost:2024/x"),
            Ok(2024)
        );
        assert!(crate::appctl::local_port("http://example.com:2024").is_err());
        assert!(crate::appctl::local_port("http://127.0.0.1").is_err());
    }
}

/// `sherlock ui` from a project folder: Sherlock starts the replay app itself, on the port of its URL.
#[cfg(unix)]
mod auto_app {
    use super::*;
    use crate::appctl::App;
    use std::sync::Arc;
    use std::time::Duration;

    /// A fake `sherlock-rec` that logs its arguments and runs until Ctrl-C.
    const FAKE_REC: &str = r#"echo "$@" >> "$(dirname "$0")/argv.log"
trap 'exit 0' INT
while :; do sleep 0.05; done"#;

    /// A project `d` with a fake engine, in auto mode, whose app is meant to be on a free port.
    fn auto_state(name: &str, recorded: bool) -> (AppState, PathBuf, u16, String) {
        let d = dir(name).join("my project"); // a space in the path, as on a laptop
        std::fs::create_dir_all(d.join(".sherlock")).unwrap();
        if recorded {
            std::fs::write(d.join(".sherlock/cassette.db"), "").unwrap();
        }
        let program = script(&d, "fake rec.sh", FAKE_REC);
        let port = std::net::TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap()
            .port();
        let (mut state, token) = on(&d, &program, &[]);
        state.source = ("langgraph", format!("http://127.0.0.1:{port}"));
        let mut app = App::new(None);
        app.grace = Duration::from_millis(500);
        app.set_auto(true);
        state.app = Arc::new(app);
        (state, d, port, token)
    }

    fn argv_log(d: &Path) -> Vec<String> {
        std::fs::read_to_string(d.join("argv.log"))
            .unwrap_or_default()
            .lines()
            .map(String::from)
            .collect()
    }

    #[tokio::test]
    async fn start_runs_the_engine_in_replay_mode_on_the_urls_port_and_stop_ends_it() {
        let (state, d, port, token) = auto_state("auto-start", true);
        let t = Some(token.as_str());
        let (status, app) = call(&state, "POST", "/api/app/start", t, None).await;
        assert_eq!(status, StatusCode::ACCEPTED, "{app}");
        tokio::time::sleep(Duration::from_millis(500)).await;
        let cassette = d.join(".sherlock").join("cassette.db");
        assert_eq!(
            argv_log(&d),
            [format!(
                "run --replay --cassette {} --app-port {port}",
                cassette.display()
            )]
        );
        let (status, app) = call(&state, "POST", "/api/app/stop", t, None).await;
        assert_eq!(status, StatusCode::OK, "{app}");
        assert_eq!(app["started_by_sherlock"], json!(false));
    }

    #[tokio::test]
    async fn with_nothing_recorded_start_runs_the_plain_app_instead_of_refusing() {
        let (state, _, port, _) = auto_state("auto-empty", false);
        let project = state.run.project.clone().unwrap();
        let (argv, replay) = crate::appctl::start_argv(&state, &project, port);
        assert!(!replay);
        assert_eq!(
            argv[argv.len() - 6..],
            [
                "langgraph",
                "dev",
                "--no-browser",
                "--no-reload",
                "--port",
                &port.to_string()
            ]
        );
        let (recorded, _, port, _) = auto_state("auto-recorded", true);
        let project = recorded.run.project.clone().unwrap();
        let (argv, replay) = crate::appctl::start_argv(&recorded, &project, port);
        assert!(replay && argv[1..3] == ["run", "--replay"]);
    }

    /// Answer `200` on `port` from now on (the app "boots").
    fn boot(port: u16) -> tokio::task::JoinHandle<()> {
        tokio::spawn(async move {
            let listener = tokio::net::TcpListener::bind(("127.0.0.1", port))
                .await
                .unwrap();
            use tokio::io::{AsyncReadExt, AsyncWriteExt};
            while let Ok((mut s, _)) = listener.accept().await {
                let mut buf = [0u8; 512];
                let _ = s.read(&mut buf).await;
                let _ = s
                    .write_all(
                        b"HTTP/1.1 200 OK\r\ncontent-length: 2\r\nconnection: close\r\n\r\n{}",
                    )
                    .await;
            }
        })
    }

    #[tokio::test]
    async fn a_page_waits_for_the_replay_app_to_come_back_after_a_test_run_but_not_during_one() {
        let (state, d, port, _) = auto_state("auto-wait", true);
        let wait = |ms| crate::appctl::wait_back(&state, Duration::from_millis(ms));
        // The app is down while a test runs in a terminal: no waiting.
        std::fs::create_dir_all(d.join(".sherlock/tests")).unwrap();
        std::fs::write(d.join(".sherlock/tests/abc.running"), "1").unwrap();
        let t = std::time::Instant::now();
        wait(3000).await;
        assert!(
            t.elapsed() < Duration::from_millis(500),
            "waited during a test"
        );
        // The run is over and the app boots 1 s later: the page waits for it.
        std::fs::remove_file(d.join(".sherlock/tests/abc.running")).unwrap();
        let up = tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(1000)).await;
            boot(port).await.ok();
        });
        let t = std::time::Instant::now();
        wait(5000).await;
        let waited = t.elapsed();
        up.abort();
        assert!(
            waited > Duration::from_millis(800) && waited < Duration::from_millis(3000),
            "{waited:?}"
        );
    }

    #[tokio::test]
    async fn a_diagnosis_waits_for_the_app_it_starts_and_a_test_run_makes_way_for_it() {
        let (state, d, port, _) = auto_state("auto-ensure", true);
        let up = tokio::spawn({
            // The app "boots" after 1.5 s: the request has to wait for it.
            async move {
                tokio::time::sleep(Duration::from_millis(1500)).await;
                let listener = tokio::net::TcpListener::bind(("127.0.0.1", port))
                    .await
                    .unwrap();
                use tokio::io::{AsyncReadExt, AsyncWriteExt};
                while let Ok((mut s, _)) = listener.accept().await {
                    let mut buf = [0u8; 512];
                    let _ = s.read(&mut buf).await;
                    let _ = s
                        .write_all(
                            b"HTTP/1.1 200 OK\r\ncontent-length: 2\r\nconnection: close\r\n\r\n{}",
                        )
                        .await;
                }
            }
        });
        assert!(crate::appctl::ensure(&state).await.is_ok());
        assert_eq!(argv_log(&d).len(), 1);
        up.abort();
        crate::appctl::make_way_for_tests(&state).await;
        let (_, app) = call(&state, "GET", "/api/app", None, None).await;
        assert_eq!(
            app["started_by_sherlock"],
            json!(false),
            "the replay app stepped aside"
        );
    }

    #[tokio::test]
    async fn the_keeper_starts_the_app_once_there_is_a_recording_and_restarts_it_after_a_test_run()
    {
        let (state, d, _, _) = auto_state("auto-keeper", true);
        let keeper = tokio::spawn(crate::appctl::keep_up(state.clone()));
        tokio::time::sleep(Duration::from_millis(3500)).await;
        assert_eq!(argv_log(&d).len(), 1, "started by the keeper");
        std::fs::create_dir_all(d.join(".sherlock/tests")).unwrap();
        std::fs::write(d.join(".sherlock/tests/abc.json"), "{}").unwrap(); // a test run finished
        tokio::time::sleep(Duration::from_millis(6500)).await;
        assert_eq!(argv_log(&d).len(), 2, "restarted to see the new runs");
        keeper.abort();
        state.app.stop_if_started().await;
    }

    #[tokio::test]
    async fn a_terminal_test_run_keeps_the_replay_app_down_until_it_is_over() {
        let (state, d, _, _) = auto_state("auto-terminal-test", true);
        std::fs::create_dir_all(d.join(".sherlock/tests")).unwrap();
        std::fs::write(d.join(".sherlock/tests/abc.running"), "1").unwrap();
        let keeper = tokio::spawn(crate::appctl::keep_up(state.clone()));
        tokio::time::sleep(Duration::from_millis(3500)).await;
        assert!(
            argv_log(&d).is_empty(),
            "two servers would overwrite each other's threads"
        );
        std::fs::remove_file(d.join(".sherlock/tests/abc.running")).unwrap();
        tokio::time::sleep(Duration::from_millis(2500)).await;
        assert_eq!(argv_log(&d).len(), 1, "back once the run is over");
        keeper.abort();
        state.app.stop_if_started().await;
    }

    #[tokio::test]
    async fn outside_auto_mode_nothing_is_started_for_a_diagnosis() {
        let (mut state, d, _, _) = auto_state("auto-off", true);
        let app = App::new(None);
        state.app = Arc::new(app);
        assert!(crate::appctl::ensure(&state).await.is_ok());
        assert!(argv_log(&d).is_empty());
    }
}
