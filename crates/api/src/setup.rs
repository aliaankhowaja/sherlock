//! The setup screens: what the project has (`GET /api/project`), the tests file (`POST /api/tests/import`),
//! running the tests as a job (`POST /api/tests/run`) and approving their answers (`POST /api/tests/accept`).
//! Thin: the file work is `app_core::setup`, the engine runs `sherlock-rec test` / `accept`. The project
//! directory is `--project`, never anything in a request.

use crate::run::{now_ms, run_engine, status};
use crate::{ApiError, AppState, spawn, views};
use app_core::runner::Project;
use app_core::setup::{self as files, ImportError};
use axum::{Json, extract::State, http::StatusCode, response::IntoResponse, response::Response};
use serde::Deserialize;
use serde_json::{Value, json};

/// Request body cap on the import route: the text limit (5 MB) plus room for JSON escaping.
pub(crate) const IMPORT_BODY_LIMIT: usize = 4 * files::MAX_IMPORT_BYTES;

pub(crate) fn project_of(state: &AppState) -> Result<Project, ApiError> {
    state.run.project.clone().ok_or_else(|| {
        status(
            StatusCode::SERVICE_UNAVAILABLE,
            "setup is off: start `sherlock serve` with --project DIR (the folder with langgraph.json)",
        )
    })
}

/// Tests and the tests file must not change under a running job.
pub(crate) fn idle(state: &AppState) -> Result<(), ApiError> {
    match state.run.board.lock().expect("job board lock").running() {
        Some(id) => Err(status(
            StatusCode::CONFLICT,
            format!("a job is running (job {id}); wait for it to finish"),
        )),
        None => Ok(()),
    }
}

/// `GET /api/project`: what is set up, so the screens know what to ask for next.
pub(crate) async fn project(State(state): State<AppState>) -> Json<Value> {
    let Some(p) = state.run.project.as_ref() else {
        return Json(json!({"enabled": false, "dir": null}));
    };
    let found = files::find_langgraph_json(&p.dir);
    let mut declared = Vec::new();
    let mut json_error = None;
    if let Some(f) = &found {
        match files::graph_names(f) {
            Ok(names) => declared = names,
            Err(e) => json_error = Some(e.to_string()),
        }
    }
    let server = views::langgraph(&state).ok().and_then(|t| {
        let teams = app_core::ingestion::list_teams(t.as_ref()).ok()?;
        Some((t, teams))
    });
    if declared.is_empty()
        && let Some((_, teams)) = &server
    {
        for team in teams {
            if !declared.contains(&team.graph_id) {
                declared.push(team.graph_id.clone());
            }
        }
    }
    let graphs: Vec<Value> = declared
        .iter()
        .map(|name| {
            // The agent count is the drawn graph's nodes without start/end; null when the server cannot say.
            let agents = server.as_ref().and_then(|(t, teams)| {
                let team = teams.iter().find(|t| &t.graph_id == name)?;
                let view =
                    app_core::topology::graph_for_team(t.as_ref(), &team.assistant_id).ok()?;
                Some(
                    view.nodes
                        .iter()
                        .filter(|n| n.role == app_core::topology::NodeRole::Node)
                        .count(),
                )
            });
            json!({"name": name, "agents": agents})
        })
        .collect();
    let latest = app_core::sessions::latest_test(&p.sherlock_dir).map(|s| {
        let result = match s.exit_code {
            0 => "pass",
            100 => "fail",
            _ => "error",
        };
        json!({"id": s.id, "command": s.command, "started_at": s.started_at,
               "finished_at": s.finished_at, "exit_code": s.exit_code, "result": result})
    });
    Json(json!({
        "enabled": true,
        "dir": p.dir.display().to_string(),
        "langgraph_json": {
            "found": found.is_some(),
            "path": found.map(|f| f.display().to_string()),
            "error": json_error,
        },
        "graphs": graphs,
        "langgraph_server": {"url": p.langgraph_url, "reachable": server.is_some()},
        "check": files::check_info(&p.dir),
        "inputs": files::inputs_info(&p.dir),
        "latest_session": latest,
    }))
}

#[derive(Deserialize)]
pub(crate) struct ImportRequest {
    format: String,
    text: String,
    #[serde(default)]
    replace: bool,
}

/// `POST /api/tests/import`: check the pasted tests, then write `<project>/tests/inputs.jsonl`.
/// 200 `{added, total, path}`; 400 `{error, errors: [{line, message}]}`; 413 over 5 MB; 409 while a job runs.
pub(crate) async fn import(
    State(state): State<AppState>,
    Json(req): Json<ImportRequest>,
) -> Response {
    let ready = project_of(&state).and_then(|p| idle(&state).map(|()| p));
    let project = match ready {
        Ok(p) => p,
        Err(e) => return e.into_response(),
    };
    let _writing = state.run.file_lock.lock().expect("tests file lock");
    match files::import(&project.dir, &req.format, &req.text, req.replace) {
        Ok(done) => Json(json!(done)).into_response(),
        Err(ImportError::Invalid(errors)) => (
            StatusCode::BAD_REQUEST,
            Json(json!({
                "error": format!("line {}: {}; nothing was saved", errors[0].line, errors[0].message),
                "errors": errors,
            })),
        )
            .into_response(),
        Err(ImportError::TooBig(m)) => status(StatusCode::PAYLOAD_TOO_LARGE, m).into_response(),
        Err(ImportError::Io(m)) => {
            status(StatusCode::INTERNAL_SERVER_ERROR, m).into_response()
        }
    }
}

#[derive(Deserialize, Default)]
pub(crate) struct RunRequest {
    /// Run only the tests of this graph (`--graph`).
    graph: Option<String>,
}

/// `POST /api/tests/run` (body optional `{graph?}`): start `sherlock-rec test` as a job. 202
/// `{job_id, command}`; poll `GET /api/jobs/{id}`. 409 while a job runs; 422 without a tests file.
pub(crate) async fn run_tests(
    State(state): State<AppState>,
    body: Option<Json<RunRequest>>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let project = project_of(&state)?;
    let req = body.map(|b| b.0).unwrap_or_default();
    let inputs = project.dir.join(files::INPUTS_PATH);
    let argv = project
        .test_argv(&inputs, req.graph.as_deref())
        .map_err(|e| status(StatusCode::UNPROCESSABLE_ENTITY, e))?;
    let command = app_core::runner::display_command(&argv);
    let id = state
        .run
        .board
        .lock()
        .expect("job board lock")
        .start_test(command.clone(), now_ms())
        .map_err(|e| status(StatusCode::CONFLICT, e))?;
    crate::appctl::make_way_for_tests(&state).await;
    spawn::run_job(
        state.run.board.clone(),
        id,
        argv,
        Some(spawn::TestRun {
            cwd: project.dir.clone(),
            sherlock_dir: project.sherlock_dir.clone(),
        }),
    );
    Ok((
        StatusCode::ACCEPTED,
        Json(json!({"job_id": id, "command": command})),
    ))
}

#[derive(Deserialize, Default)]
pub(crate) struct AcceptRequest {
    /// Tests to approve; absent or empty means every test of the latest run.
    #[serde(default)]
    ids: Vec<String>,
}

/// `POST /api/tests/accept` (body optional `{ids?}`): make the latest test run's answers the expected
/// ones, by running `sherlock-rec accept`. 200 `{command, session, accepted}`; 422 when there is no
/// test run yet or the engine refuses; 409 while a job runs.
pub(crate) async fn accept(
    State(state): State<AppState>,
    body: Option<Json<AcceptRequest>>,
) -> Result<Json<Value>, ApiError> {
    let project = project_of(&state)?;
    idle(&state)?;
    let req = body.map(|b| b.0).unwrap_or_default();
    let session = app_core::sessions::latest_test(&project.sherlock_dir).ok_or_else(|| {
        status(
            StatusCode::UNPROCESSABLE_ENTITY,
            "there is no test run to accept yet: run the tests first",
        )
    })?;
    let argv = project
        .accept_argv(&session.id, &req.ids, &project.dir.join(files::INPUTS_PATH))
        .map_err(ApiError::bad_request)?;
    let out = run_engine(&argv, "accept").await?;
    let text = |b: &[u8]| String::from_utf8_lossy(b).trim().to_string();
    if !out.status.success() {
        return Err(status(
            StatusCode::UNPROCESSABLE_ENTITY,
            format!("accept failed: {}", text(&out.stderr)),
        ));
    }
    let printed = text(&out.stdout);
    Ok(Json(json!({
        "command": app_core::runner::display_command(&argv),
        "session": session.id,
        "accepted": serde_json::from_str::<Value>(&printed).unwrap_or(Value::String(printed)),
    })))
}

#[cfg(test)]
#[path = "setup_tests.rs"]
mod tests;
