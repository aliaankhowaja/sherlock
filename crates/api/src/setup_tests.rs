//! The setup endpoints: the project view, import, the test job and accept.

use super::*;
use crate::run::TOKEN_HEADER;
use crate::tests::state_with;
use axum::body::{Body, to_bytes};
use axum::http::Request;
use std::path::PathBuf;
use tower::ServiceExt;

fn dir(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("sherlock-api-setup-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

/// A state with the button on for `dir`, whose engine is `program`; returns it and its token.
fn on(dir: &std::path::Path, program: &str, routes: &[(&str, Value)]) -> (AppState, String) {
    let (state, _) = state_with(routes);
    let project = Project {
        program: program.into(),
        langgraph_url: "http://fake".into(),
        sherlock_dir: dir.join(".sherlock"),
        dir: dir.to_path_buf(),
    };
    let state = state.with_project(Some(project), Some(3000));
    let token = state.run.token.clone();
    (state, token)
}

async fn call(
    state: &AppState,
    method: &str,
    uri: &str,
    token: Option<&str>,
    body: Option<Value>,
) -> (StatusCode, Value) {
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
    let status = res.status();
    let bytes = to_bytes(res.into_body(), 64 << 20).await.unwrap();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

fn test_line(id: &str) -> String {
    format!("{{\"id\":\"{id}\",\"input\":{{\"q\":\"x\"}}}}")
}

#[tokio::test]
async fn project_says_what_is_set_up_and_what_the_server_knows() {
    let d = dir("project");
    std::fs::write(
        d.join("langgraph.json"),
        r#"{"graphs": {"triage": "./a.py:g", "other": "./b.py:g"}}"#,
    )
    .unwrap();
    std::fs::write(d.join("sherlock.yaml"), "output_key: answer\nassert: []\n").unwrap();
    std::fs::create_dir_all(d.join("tests")).unwrap();
    std::fs::write(
        d.join("tests/inputs.jsonl"),
        format!(
            "{}\n{{\"id\":\"b\",\"input\":{{}},\"expected\":\"y\"}}\n",
            test_line("a")
        ),
    )
    .unwrap();
    let graph = json!({"nodes": [{"id": "__start__"}, {"id": "router"}, {"id": "writer"}, {"id": "__end__"}],
        "edges": [{"source": "__start__", "target": "router"}, {"source": "router", "target": "writer"}, {"source": "writer", "target": "__end__"}]});
    let routes = [
        (
            "/assistants/search",
            json!([{"assistant_id": "a1", "graph_id": "triage"}]),
        ),
        ("/assistants/a1/graph", graph),
    ];
    let (state, _) = on(&d, "rec", &routes);
    let (status, p) = call(&state, "GET", "/api/project", None, None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(p["dir"], d.display().to_string());
    assert_eq!(p["langgraph_json"]["found"], true);
    assert_eq!(
        p["graphs"],
        json!([{"name": "other", "agents": null}, {"name": "triage", "agents": 2}])
    );
    assert_eq!(p["langgraph_server"]["reachable"], true);
    assert_eq!(
        (&p["check"]["present"], &p["check"]["output_key"]),
        (&json!(true), &json!("answer"))
    );
    assert_eq!(
        (&p["inputs"]["tests"], &p["inputs"]["with_expected"]),
        (&json!(2), &json!(1))
    );
    assert_eq!(p["latest_session"], Value::Null);

    // server down: names only; nothing set up: absent, not an error
    let empty = dir("project-empty");
    let (state, _) = on(&empty, "rec", &[]);
    let (_, p) = call(&state, "GET", "/api/project", None, None).await;
    assert_eq!(p["langgraph_json"]["found"], false);
    assert_eq!(p["langgraph_server"]["reachable"], false);
    assert_eq!(
        (
            &p["check"]["present"],
            &p["inputs"]["present"],
            &p["graphs"]
        ),
        (&json!(false), &json!(false), &json!([]))
    );
    let (off, _) = state_with(&[]);
    assert_eq!(
        call(&off, "GET", "/api/project", None, None).await.1,
        json!({"enabled": false, "dir": null})
    );
}

#[tokio::test]
async fn import_writes_the_file_and_names_a_bad_line_and_a_duplicate() {
    let d = dir("import");
    let (state, token) = on(&d, "rec", &[]);
    let t = Some(token.as_str());
    let import = |body: Value| call(&state, "POST", "/api/tests/import", t, Some(body));

    let (status, done) = import(
        json!({"format": "jsonl", "text": format!("{}\n{}", test_line("a"), test_line("b"))}),
    )
    .await;
    assert_eq!(
        (status, &done["added"], &done["total"]),
        (StatusCode::OK, &json!(2), &json!(2))
    );
    let file = std::fs::read_to_string(d.join("tests/inputs.jsonl")).unwrap();
    assert_eq!(file.lines().count(), 2);

    let (status, bad) =
        import(json!({"format": "jsonl", "text": format!("{}\nnot json", test_line("c"))})).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(bad["errors"][0]["line"], 2);
    assert!(bad["error"].as_str().unwrap().contains("line 2"), "{bad}");

    let (status, dup) = import(json!({"format": "jsonl", "text": test_line("b")})).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert!(
        dup["errors"][0]["message"]
            .as_str()
            .unwrap()
            .contains("already in"),
        "{dup}"
    );

    let (status, done) =
        import(json!({"format": "csv", "text": "id,q\nc1,hello\n", "replace": true})).await;
    assert_eq!((status, &done["total"]), (StatusCode::OK, &json!(1)));
    assert_eq!(
        std::fs::read_to_string(d.join("tests/inputs.jsonl"))
            .unwrap()
            .lines()
            .count(),
        1
    );
    assert_eq!(
        import(json!({"format": "xml", "text": "x"})).await.0,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(
        import(json!({"text": "x"})).await.0,
        StatusCode::UNPROCESSABLE_ENTITY
    );
}

#[tokio::test]
async fn import_over_five_megabytes_is_refused_and_nothing_is_written() {
    let d = dir("big");
    let (state, token) = on(&d, "rec", &[]);
    let text = format!(
        "{{\"id\":\"a\",\"input\":{{\"q\":\"{}\"}}}}",
        "x".repeat(app_core::setup::MAX_IMPORT_BYTES)
    );
    let (status, json) = call(
        &state,
        "POST",
        "/api/tests/import",
        Some(&token),
        Some(json!({"format": "jsonl", "text": text})),
    )
    .await;
    assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE, "{json}");
    assert!(!d.join("tests/inputs.jsonl").exists());
}

#[tokio::test]
async fn the_write_endpoints_need_the_token_and_the_button() {
    let d = dir("guard");
    let (state, token) = on(&d, "rec", &[]);
    for uri in ["/api/tests/import", "/api/tests/run", "/api/tests/accept"] {
        let body = json!({"format": "jsonl", "text": test_line("a")});
        assert_eq!(
            call(&state, "POST", uri, None, Some(body.clone())).await.0,
            StatusCode::FORBIDDEN,
            "{uri}"
        );
        assert_eq!(
            call(&state, "POST", uri, Some("nope"), Some(body.clone()))
                .await
                .0,
            StatusCode::FORBIDDEN,
            "{uri}"
        );
        let (off, _) = state_with(&[]);
        let t = off.run.token.clone();
        assert_eq!(
            call(&off, "POST", uri, Some(&t), Some(body)).await.0,
            StatusCode::SERVICE_UNAVAILABLE,
            "{uri}"
        );
    }
    assert!(!d.join("tests/inputs.jsonl").exists());
    let _ = token;
}

#[cfg(unix)]
mod with_a_fake_engine {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    /// An engine script: logs its argv; `test` prints a progress line and a result and exits 100.
    fn engine(d: &std::path::Path) -> String {
        let script = d.join("fake-rec.sh");
        let body = "#!/bin/sh\necho \"$@\" > \"$0.$1.argv\"\ncase \"$1\" in\n\
            test) echo '{\"event\":\"node\",\"index\":1,\"total\":1,\"id\":\"a\",\"thread_id\":\"t\",\"node\":\"router\"}' >&2\n\
            echo '{\"event\":\"test\",\"id\":\"a\",\"outcome\":\"fail\"}' >&2\n\
            echo '{\"session\":\"sess-1\",\"results\":[{\"id\":\"a\",\"graph\":\"g\",\"thread_id\":\"t\",\"outcome\":\"fail\",\"output\":\"no\"}]}'; exit 100;;\n\
            accept) echo '{\"accepted\":[\"a\"]}';;\nesac\n";
        std::fs::write(&script, body).unwrap();
        std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
        script.display().to_string()
    }

    async fn wait_for_job(state: &AppState, id: u64) -> Value {
        for _ in 0..100 {
            let (_, job) = call(state, "GET", &format!("/api/jobs/{id}"), None, None).await;
            if job["state"] != "running" {
                return job;
            }
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        }
        panic!("job {id} never finished");
    }

    #[tokio::test]
    async fn running_the_tests_is_a_job_with_progress_a_result_and_a_session_that_accept_then_uses()
    {
        let d = dir("run");
        let (state, token) = on(&d, &engine(&d), &[]);
        let t = Some(token.as_str());
        let (status, none) = call(&state, "POST", "/api/tests/run", t, Some(json!({}))).await;
        assert_eq!(
            status,
            StatusCode::UNPROCESSABLE_ENTITY,
            "no tests file yet: {none}"
        );
        let (status, none) = call(&state, "POST", "/api/tests/accept", t, None).await;
        assert_eq!(
            status,
            StatusCode::UNPROCESSABLE_ENTITY,
            "no run yet: {none}"
        );

        std::fs::create_dir_all(d.join("tests")).unwrap();
        std::fs::write(d.join("tests/inputs.jsonl"), test_line("a") + "\n").unwrap();
        // no body at all is fine
        let (status, started) = call(&state, "POST", "/api/tests/run", t, None).await;
        assert_eq!(status, StatusCode::ACCEPTED, "{started}");
        assert!(
            started["command"]
                .as_str()
                .unwrap()
                .contains("test --inputs"),
            "{started}"
        );
        let job = wait_for_job(&state, started["job_id"].as_u64().unwrap()).await;
        assert_eq!(
            (&job["kind"], &job["state"], &job["exit_code"]),
            (&json!("test"), &json!("done"), &json!(100)),
            "{job}"
        );
        // The engine's `node` lines reach the page as they are, so it can light the agents up live.
        assert_eq!(
            (
                &job["events"][0]["event"],
                &job["events"][0]["node"],
                &job["events"][0]["thread_id"]
            ),
            (&json!("node"), &json!("router"), &json!("t"))
        );
        assert!(job["events"][0]["at_ms"].is_number(), "{job}");
        assert_eq!(job["events"][1]["id"], "a");
        assert_eq!(job["result"]["results"][0]["outcome"], "fail");
        let argv =
            std::fs::read_to_string(format!("{}.test.argv", d.join("fake-rec.sh").display()))
                .unwrap();
        assert!(
            argv.contains("--project") && argv.contains("--progress"),
            "{argv}"
        );

        let (_, project) = call(&state, "GET", "/api/project", None, None).await;
        assert_eq!(
            (
                &project["latest_session"]["id"],
                &project["latest_session"]["result"]
            ),
            (&json!("sess-1"), &json!("fail"))
        );

        let (status, done) = call(
            &state,
            "POST",
            "/api/tests/accept",
            t,
            Some(json!({"ids": ["a"]})),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{done}");
        assert_eq!(
            (&done["session"], &done["accepted"]),
            (&json!("sess-1"), &json!({"accepted": ["a"]}))
        );
        let argv =
            std::fs::read_to_string(format!("{}.accept.argv", d.join("fake-rec.sh").display()))
                .unwrap();
        assert!(
            argv.starts_with("accept --session sess-1 --inputs "),
            "{argv}"
        );
        assert!(argv.trim_end().ends_with("--ids a"), "{argv}");
        let (status, _) = call(
            &state,
            "POST",
            "/api/tests/accept",
            t,
            Some(json!({"ids": ["a b"]})),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
    }

    #[tokio::test]
    async fn only_one_job_runs_at_a_time_and_a_missing_engine_is_a_failed_job() {
        let d = dir("busy");
        std::fs::create_dir_all(d.join("tests")).unwrap();
        std::fs::write(d.join("tests/inputs.jsonl"), test_line("a") + "\n").unwrap();
        let (state, token) = on(&d, "sherlock-rec-that-does-not-exist", &[]);
        let t = Some(token.as_str());
        let (_, started) = call(
            &state,
            "POST",
            "/api/tests/run",
            t,
            Some(json!({"graph": "g"})),
        )
        .await;
        let job = wait_for_job(&state, started["job_id"].as_u64().unwrap()).await;
        assert_eq!(job["state"], "failed");
        assert!(
            job["error"].as_str().unwrap().contains("could not start"),
            "{job}"
        );
        assert_eq!(
            call(
                &state,
                "POST",
                "/api/tests/run",
                t,
                Some(json!({"graph": "a b"}))
            )
            .await
            .0,
            StatusCode::UNPROCESSABLE_ENTITY
        );

        state
            .run
            .board
            .lock()
            .unwrap()
            .start_test("cmd".into(), 0)
            .unwrap();
        assert_eq!(
            call(&state, "POST", "/api/tests/run", t, None).await.0,
            StatusCode::CONFLICT
        );
        let body = json!({"format": "jsonl", "text": test_line("z")});
        assert_eq!(
            call(&state, "POST", "/api/tests/import", t, Some(body))
                .await
                .0,
            StatusCode::CONFLICT
        );
        assert_eq!(
            call(&state, "POST", "/api/tests/accept", t, None).await.0,
            StatusCode::CONFLICT
        );
    }
}

#[tokio::test]
async fn removing_tests_drops_only_those_ids_and_project_lists_the_ids() {
    let d = dir("remove");
    let (state, token) = on(&d, "rec", &[]);
    let t = Some(token.as_str());
    let (status, _) = call(
        &state,
        "POST",
        "/api/tests/remove",
        None,
        Some(json!({"ids": ["a"]})),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    std::fs::create_dir_all(d.join("tests")).unwrap();
    std::fs::write(
        d.join("tests/inputs.jsonl"),
        [test_line("a"), test_line("b")].join("\n") + "\n",
    )
    .unwrap();
    let (_, p) = call(&state, "GET", "/api/project", None, None).await;
    assert_eq!(p["inputs"]["ids"], json!(["a", "b"]));
    let (status, body) = call(
        &state,
        "POST",
        "/api/tests/remove",
        t,
        Some(json!({"ids": ["a", "nope"]})),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{body}");
    let (status, body) = call(
        &state,
        "POST",
        "/api/tests/remove",
        t,
        Some(json!({"ids": ["a"]})),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!((&body["removed"], &body["total"]), (&json!(1), &json!(1)));
    let (_, p) = call(&state, "GET", "/api/project", None, None).await;
    assert_eq!(p["inputs"]["ids"], json!(["b"]));
}
