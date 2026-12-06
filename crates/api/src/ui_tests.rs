//! The endpoints the web app's pages need: rules, app server, export, recordings, trials. Engines are fake
//! scripts that log their argv, like `setup_tests`.

use crate::run::TOKEN_HEADER;
use crate::tests::state_with;
use crate::{AppState, Project};
use axum::body::{Body, to_bytes};
use axum::http::{Request, StatusCode};
use serde_json::Value;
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
