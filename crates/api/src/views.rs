//! Read-only views for the redesigned UI: a recorded run step by step, and the team's pipeline
//! graph (plain, or joined to a diagnosis). Thin: the work is in `app_core::{steps, topology}`.

use crate::{ApiError, AppState, Upstream, diagnosis_error};
use app_core::ingestion::LangGraphTransport;
use axum::{
    Json,
    extract::{Path, Query, State},
    http::header,
    response::IntoResponse,
};
use serde::Deserialize;
use std::sync::Arc;

pub(crate) type Transport = Arc<dyn LangGraphTransport + Send + Sync>;

pub(crate) fn langgraph(state: &AppState) -> Result<Transport, ApiError> {
    match &state.upstream {
        Upstream::LangGraph(t) => Ok(t.clone()),
        Upstream::LangSmith(_) => Err(ApiError::bad_request(
            "this view needs a LangGraph server (checkpoint history and graph); start serve with --source langgraph",
        )),
    }
}

fn valid(id: &str, what: &str) -> Result<(), ApiError> {
    if app_core::runner::id_ok(id) {
        Ok(())
    } else {
        Err(ApiError::bad_request(format!("not a valid {what} id")))
    }
}

/// `GET /api/runs/{thread_id}/steps`: each node run with its input, output and hand-offs.
pub(crate) async fn run_steps(
    State(state): State<AppState>,
    Path(thread_id): Path<String>,
) -> Result<Json<app_core::steps::RunSteps>, ApiError> {
    valid(&thread_id, "thread")?;
    let t = langgraph(&state)?;
    app_core::steps::fetch_run_steps(t.as_ref(), &thread_id)
        .map(Json)
        .map_err(ApiError::bad_gateway)
}

/// `GET /api/teams/{assistant_id}/graph`: the team's pipeline laid out, no verdict.
pub(crate) async fn team_graph(
    State(state): State<AppState>,
    Path(assistant_id): Path<String>,
) -> Result<Json<app_core::topology::GraphView>, ApiError> {
    valid(&assistant_id, "team")?;
    let t = langgraph(&state)?;
    app_core::topology::graph_for_team(t.as_ref(), &assistant_id)
        .map(Json)
        .map_err(ApiError::bad_gateway)
}

/// `GET /api/diagnoses/{thread_id}/graph`: the diagnosed team's graph with verified statuses and
/// per-node evidence.
pub(crate) async fn diagnosis_graph(
    State(state): State<AppState>,
    Path(thread_id): Path<String>,
) -> Result<Json<app_core::topology::GraphView>, ApiError> {
    let d = app_core::diagnosis::DiagnosisStore::new(&state.sherlock_dir)
        .get(&thread_id)
        .map_err(diagnosis_error)?;
    let t = langgraph(&state)?;
    app_core::topology::graph_for_diagnosis(t.as_ref(), &d)
        .map(Json)
        .map_err(ApiError::bad_gateway)
}

#[derive(Deserialize)]
pub(crate) struct CallsParams {
    /// A known-good run to compare each step with.
    against: Option<String>,
}

/// `GET /api/runs/{thread_id}/calls[?against=GOOD]`: the run's recorded calls per node, each node's
/// code and git commit, and what changed against a passing run. Python reads the cassette
/// (`sherlock-rec calls`); the JSON is passed through (`contract/calls.schema.json`).
pub(crate) async fn run_calls(
    State(state): State<AppState>,
    Path(thread_id): Path<String>,
    Query(p): Query<CallsParams>,
) -> Result<Json<serde_json::Value>, ApiError> {
    calls_of(&state, &thread_id, p.against.as_deref())
        .await
        .map(Json)
}

/// The run's recorded calls from the engine; shared by `/calls` and the export.
pub(crate) async fn calls_of(
    state: &AppState,
    thread_id: &str,
    against: Option<&str>,
) -> Result<serde_json::Value, ApiError> {
    let project = state.run.project.as_ref().ok_or_else(|| {
        ApiError::not_found("no recorded project: start serve with --project DIR".to_string())
    })?;
    let argv = project
        .calls_argv(thread_id, against)
        .map_err(ApiError::bad_request)?;
    if !project.cassette().is_file() {
        return Err(ApiError::not_found("this project has no recording yet"));
    }
    let (program, args) = argv.split_first().expect("argv has the program");
    let run = tokio::process::Command::new(program)
        .args(args)
        .stdin(std::process::Stdio::null())
        .kill_on_drop(true)
        .output();
    let out = match tokio::time::timeout(std::time::Duration::from_secs(30), run).await {
        Ok(Ok(out)) if out.status.success() => out,
        Ok(Ok(out)) => {
            let why = String::from_utf8_lossy(&out.stderr);
            let last = why.lines().last().unwrap_or("it failed").to_string();
            return Err(ApiError::bad_gateway(anyhow::anyhow!(
                "`sherlock-rec calls`: {last}"
            )));
        }
        Ok(Err(e)) => {
            return Err(ApiError::bad_gateway(anyhow::anyhow!(
                "could not start `{program}`: {e} (pass --sherlock-rec PATH to serve)"
            )));
        }
        Err(_) => {
            return Err(ApiError::bad_gateway(anyhow::anyhow!(
                "`sherlock-rec calls` took over 30 seconds"
            )));
        }
    };
    let calls: serde_json::Value =
        serde_json::from_slice(&out.stdout).map_err(|e| ApiError::bad_gateway(e.into()))?;
    if calls["schema"] != 1 {
        return Err(ApiError::bad_gateway(anyhow::anyhow!(
            "`sherlock-rec calls` answered with schema {}, this build reads 1",
            calls["schema"]
        )));
    }
    Ok(calls)
}

#[derive(Deserialize)]
pub(crate) struct RulesParams {
    /// Read this team's check (`checks/<graph>.yaml`) instead of the project's default.
    graph: Option<String>,
}

/// `GET /api/rules[?graph=ID]`: the rules of the check, as the engine reads them (`sherlock-rec rules`).
/// 404 with a plain message when the project has no check file.
pub(crate) async fn rules(
    State(state): State<AppState>,
    Query(p): Query<RulesParams>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let project = state.run.project.as_ref().ok_or_else(|| {
        ApiError::not_found("no recorded project: start serve with --project DIR".to_string())
    })?;
    let argv = match project.rules_argv(p.graph.as_deref()) {
        Ok(argv) => argv,
        Err(why) if why.starts_with("no check") => return Err(ApiError::not_found(why)),
        Err(why) => return Err(ApiError::bad_request(why)),
    };
    // Exit 2 = the project has no check file.
    crate::run::engine_json(&argv, "rules", &[(2, axum::http::StatusCode::NOT_FOUND)])
        .await
        .map(Json)
}

/// `GET /api/diagnoses/{id}/trials`: each trial the diagnosis ran, with the run it forked on the
/// LangGraph server (`fork_thread`, readable at `/api/runs/{fork_thread}/steps`). Fields the artifact
/// lacks are `null`.
pub(crate) async fn diagnosis_trials(
    State(state): State<AppState>,
    Path(thread_id): Path<String>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let d = app_core::diagnosis::DiagnosisStore::new(&state.sherlock_dir)
        .get(&thread_id)
        .map_err(diagnosis_error)?;
    let trials = d.artifact["trials"]
        .as_array()
        .map_or(&[][..], Vec::as_slice);
    let keep = [
        "n",
        "restored",
        "verdict",
        "label",
        "fork_node",
        "fork_thread",
    ];
    Ok(Json(
        trials
            .iter()
            .map(|t| keep.iter().map(|k| (k.to_string(), t[k].clone())).collect())
            .map(serde_json::Value::Object)
            .collect(),
    ))
}

/// `GET /api/runs/{id}/export`: one file holding everything about a run, for sharing or a bug report.
/// `{schema: 1, run, steps, calls, diagnosis}`; each part is `null` when it is missing (no recording,
/// no diagnosis, an engine that failed). 404 when the server has no such run.
pub(crate) async fn run_export(
    State(state): State<AppState>,
    Path(thread_id): Path<String>,
) -> Result<impl IntoResponse, ApiError> {
    valid(&thread_id, "thread")?;
    let run = crate::summary::summaries(&state, None, Some(thread_id.clone()), 1)
        .await?
        .pop();
    let t = langgraph(&state)?;
    let steps = app_core::steps::fetch_run_steps(t.as_ref(), &thread_id).ok();
    let calls = calls_of(&state, &thread_id, None).await.ok();
    let diagnosis = app_core::diagnosis::DiagnosisStore::new(&state.sherlock_dir)
        .get(&thread_id)
        .ok();
    let body = serde_json::json!({
        "schema": 1, "run": run, "steps": steps, "calls": calls, "diagnosis": diagnosis,
    });
    Ok((
        [(
            header::CONTENT_DISPOSITION,
            format!("attachment; filename=\"sherlock-run-{thread_id}.json\""),
        )],
        Json(body),
    ))
}
