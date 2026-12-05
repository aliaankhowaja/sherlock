//! `GET /api/runs/summary`: one row per run for the runs list, in one request. Joins what the UI
//! would otherwise fetch per run: the run's input (history step -1) and, when the run button is on,
//! pass/fail against the team's check (`sherlock-rec outcomes`, one process per team).

use crate::views::langgraph;
use crate::{ApiError, AppState, fetch_runs};
use app_core::ingestion::{TeamRun, TeamRunsQuery, thread_history_path};
use axum::{
    Json,
    extract::{Query, State},
};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::{HashMap, HashSet};

fn default_limit() -> u32 {
    200
}

#[derive(Deserialize)]
pub(crate) struct SummaryParams {
    assistant_id: Option<String>,
    #[serde(default = "default_limit")]
    limit: u32,
}

/// `outcome`: "pass" | "fail" | "error" | "no_output", or null when the check could not be run.
#[derive(Debug, PartialEq, Serialize)]
pub struct RunSummary {
    thread_id: String,
    assistant_id: Option<String>,
    graph_id: Option<String>,
    created_at: Option<String>,
    status: Option<String>,
    input: Map<String, Value>,
    outcome: Option<String>,
    failed: Vec<String>,
}

#[derive(Deserialize)]
struct Outcome {
    thread_id: String,
    outcome: String,
    #[serde(default)]
    failed: Vec<String>,
}

/// The run's input: the writes of its `__start__` task (history checkpoint with `step` -1).
fn input_of(
    t: &dyn app_core::ingestion::LangGraphTransport,
    thread_id: &str,
) -> Map<String, Value> {
    let body = serde_json::json!({"limit": 1, "metadata": {"step": -1}});
    let Ok(history) = t.post_json(&thread_history_path(thread_id), body) else {
        return Map::new();
    };
    history
        .pointer("/0/tasks")
        .and_then(Value::as_array)
        .and_then(|tasks| tasks.iter().find_map(|t| t.get("result")?.as_object()))
        .map(|m| {
            m.iter()
                .map(|(k, v)| (k.clone(), app_core::steps::clip(v)))
                .collect()
        })
        .unwrap_or_default()
}

/// Run one `sherlock-rec outcomes` argv. Any failure means "not checked", never a guess.
async fn outcomes_of(argv: Vec<String>) -> Vec<Outcome> {
    let Some((program, args)) = argv.split_first() else {
        return Vec::new();
    };
    let run = tokio::process::Command::new(program)
        .args(args)
        .stdin(std::process::Stdio::null())
        .kill_on_drop(true)
        .output();
    let out = match tokio::time::timeout(std::time::Duration::from_secs(30), run).await {
        Ok(Ok(out)) if out.status.success() => out,
        other => {
            eprintln!("`sherlock-rec outcomes` gave no answer: {other:?}");
            return Vec::new();
        }
    };
    serde_json::from_slice(&out.stdout).unwrap_or_default()
}

fn merge(
    runs: Vec<TeamRun>,
    inputs: Vec<Map<String, Value>>,
    outcomes: Vec<Outcome>,
) -> Vec<RunSummary> {
    let mut by_id: HashMap<String, Outcome> = outcomes
        .into_iter()
        .map(|o| (o.thread_id.clone(), o))
        .collect();
    runs.into_iter()
        .zip(inputs)
        .map(|(r, input)| {
            let o = by_id.remove(&r.thread_id);
            RunSummary {
                graph_id: r
                    .metadata
                    .get("graph_id")
                    .and_then(Value::as_str)
                    .map(String::from),
                thread_id: r.thread_id,
                assistant_id: r.assistant_id,
                created_at: r.created_at,
                status: r.status,
                input,
                outcome: o.as_ref().map(|o| o.outcome.clone()),
                failed: o.map(|o| o.failed).unwrap_or_default(),
            }
        })
        .collect()
}

pub(crate) async fn run_summaries(
    State(state): State<AppState>,
    Query(p): Query<SummaryParams>,
) -> Result<Json<Vec<RunSummary>>, ApiError> {
    let t = langgraph(&state)?;
    let mut query = TeamRunsQuery::new(p.limit.min(1000));
    query.assistant_id = p.assistant_id;
    let runs: Vec<TeamRun> = fetch_runs(&state, &query)
        .map_err(ApiError::bad_gateway)?
        .into_iter()
        .filter(|r| r.metadata.get("sherlock_fork_of").is_none())
        .collect();
    let graphs: HashSet<&str> = runs
        .iter()
        .filter_map(|r| r.metadata.get("graph_id")?.as_str())
        .collect();
    let checks: Vec<_> = graphs
        .into_iter()
        .filter_map(|g| state.run.project.as_ref()?.outcomes_argv(g).ok())
        .map(|argv| tokio::spawn(outcomes_of(argv)))
        .collect();
    let ids: Vec<String> = runs.iter().map(|r| r.thread_id.clone()).collect();
    let inputs = tokio::task::spawn_blocking(move || {
        ids.iter()
            .map(|id| input_of(t.as_ref(), id))
            .collect::<Vec<_>>()
    })
    .await
    .map_err(|e| ApiError::bad_gateway(e.into()))?;
    let mut outcomes = Vec::new();
    for c in checks {
        outcomes.extend(c.await.unwrap_or_default());
    }
    Ok(Json(merge(runs, inputs, outcomes)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::state_with;
    use axum::body::{Body, to_bytes};
    use axum::http::Request;
    use serde_json::json;
    use tower::ServiceExt;

    fn routes() -> Vec<(&'static str, Value)> {
        let run =
            |id: &str, meta: Value| json!({"thread_id": id, "status": "idle", "metadata": meta});
        vec![
            (
                "/threads/search",
                json!([
                    run(
                        "r1",
                        json!({"assistant_id": "a1", "graph_id": "order_desk"})
                    ),
                    run(
                        "fork",
                        json!({"assistant_id": "a1", "sherlock_fork_of": "r1"})
                    ),
                ]),
            ),
            (
                "/threads/r1/history",
                json!([{"values": {}, "tasks": [{"name": "__start__", "result": {"order": "3 widget"}}]}]),
            ),
        ]
    }

    async fn get(state: AppState) -> Value {
        let res = crate::build_router(state)
            .oneshot(
                Request::get("/api/runs/summary")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), 200);
        serde_json::from_slice(&to_bytes(res.into_body(), usize::MAX).await.unwrap()).unwrap()
    }

    #[tokio::test]
    async fn lists_runs_with_input_and_hides_trial_forks() {
        let (state, _) = state_with(&routes());
        let rows = get(state).await;
        assert_eq!(rows.as_array().unwrap().len(), 1);
        assert_eq!(rows[0]["thread_id"], "r1");
        assert_eq!(rows[0]["graph_id"], "order_desk");
        assert_eq!(rows[0]["input"], json!({"order": "3 widget"}));
        assert_eq!(rows[0]["outcome"], Value::Null);
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn joins_the_check_outcome_when_the_project_can_run_it() {
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("sherlock-api-summary-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("checks")).unwrap();
        std::fs::write(dir.join("checks/order_desk.yaml"), "assert: []\n").unwrap();
        let program = dir.join("fake-rec");
        std::fs::write(
            &program,
            "#!/bin/sh\necho '[{\"thread_id\":\"r1\",\"outcome\":\"fail\",\"failed\":[\"no total\"]}]'\n",
        )
        .unwrap();
        std::fs::set_permissions(&program, std::fs::Permissions::from_mode(0o755)).unwrap();
        let project = app_core::runner::Project {
            program: program.display().to_string(),
            langgraph_url: "http://fake".into(),
            sherlock_dir: dir.join("out"),
            dir,
        };
        let (state, _) = state_with(&routes());
        let rows = get(state.with_project(Some(project), None)).await;
        assert_eq!(rows[0]["outcome"], "fail");
        assert_eq!(rows[0]["failed"], json!(["no total"]));
    }
}
