//! `GET /api/runs/summary`: one row per run for the runs list, in one request. Joins what the UI
//! would otherwise fetch per run: the run's input (history step -1) and, when the run button is on,
//! pass/fail against the team's check (`sherlock-rec outcomes`, one process per team).
//! `thread_id=` returns just that run, whatever its age, for a run page opened by URL.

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
use std::path::Path;
use std::sync::Mutex;
use std::sync::atomic::{AtomicUsize, Ordering};

/// How many history calls run at once when loading run inputs.
const INPUT_WORKERS: usize = 8;

fn default_limit() -> u32 {
    200
}

#[derive(Deserialize)]
pub(crate) struct SummaryParams {
    assistant_id: Option<String>,
    thread_id: Option<String>,
    #[serde(default = "default_limit")]
    limit: u32,
}

/// `outcome`: "pass" | "fail" | "error" | "no_output", or null when the check could not be run.
#[derive(Debug, PartialEq, Serialize)]
pub struct RunSummary {
    pub(crate) thread_id: String,
    pub(crate) assistant_id: Option<String>,
    pub(crate) graph_id: Option<String>,
    pub(crate) created_at: Option<String>,
    pub(crate) status: Option<String>,
    pub(crate) input: Map<String, Value>,
    pub(crate) outcome: Option<String>,
    /// The state key the team's check reads; the run page shows that key as the answer.
    pub(crate) output_key: Option<String>,
    /// How the engineer marked the run wrong (intake kind: "wrong" | "expected" | "check"); null when not marked.
    pub(crate) marked_wrong: Option<String>,
    pub(crate) failed: Vec<String>,
}

#[derive(Deserialize)]
struct Outcome {
    thread_id: String,
    outcome: String,
    output_key: Option<String>,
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

/// The `kind` of the run's intake record (`<sherlock_dir>/intake/<thread_id>.json`), if it was marked wrong.
fn marked_wrong_of(sherlock_dir: &Path, thread_id: &str) -> Option<String> {
    if !app_core::runner::id_ok(thread_id) {
        return None;
    }
    let text = std::fs::read_to_string(
        sherlock_dir
            .join("intake")
            .join(format!("{thread_id}.json")),
    )
    .ok()?;
    let record: Value = serde_json::from_str(&text).ok()?;
    record.get("kind")?.as_str().map(String::from)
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
    sherlock_dir: &Path,
) -> Vec<RunSummary> {
    let mut by_id: HashMap<String, Outcome> = outcomes
        .into_iter()
        .map(|o| (o.thread_id.clone(), o))
        .collect();
    runs.into_iter()
        .zip(inputs)
        .map(|(r, input)| {
            let o = by_id.remove(&r.thread_id);
            let marked_wrong = marked_wrong_of(sherlock_dir, &r.thread_id);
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
                marked_wrong,
                outcome: o.as_ref().map(|o| o.outcome.clone()),
                output_key: o.as_ref().and_then(|o| o.output_key.clone()),
                failed: o.map(|o| o.failed).unwrap_or_default(),
            }
        })
        .collect()
}

/// `f` over `items`, `INPUT_WORKERS` calls at a time, results in the order of `items`.
pub(crate) fn par_map<T: Sync, R: Send + Default>(
    items: &[T],
    f: impl Fn(&T) -> R + Sync,
) -> Vec<R> {
    let next = AtomicUsize::new(0);
    let out = Mutex::new((0..items.len()).map(|_| R::default()).collect::<Vec<R>>());
    std::thread::scope(|s| {
        for _ in 0..INPUT_WORKERS.min(items.len()) {
            s.spawn(|| {
                loop {
                    let at = next.fetch_add(1, Ordering::Relaxed);
                    let Some(item) = items.get(at) else { break };
                    let r = f(item);
                    out.lock().expect("lock")[at] = r;
                }
            });
        }
    });
    out.into_inner().expect("lock")
}

/// The run inputs, in the order of `ids`.
fn inputs_of(
    t: &(dyn app_core::ingestion::LangGraphTransport + Send + Sync),
    ids: &[String],
) -> Vec<Map<String, Value>> {
    par_map(ids, |id| input_of(t, id))
}

/// The newest `limit` runs. Sherlock's own trial forks are skipped while paging, so they cannot push real runs out.
fn team_runs(
    state: &AppState,
    assistant_id: Option<String>,
    limit: u32,
) -> Result<Vec<TeamRun>, ApiError> {
    let mut query = TeamRunsQuery::new(limit);
    query.assistant_id = assistant_id;
    let mut runs: Vec<TeamRun> = Vec::new();
    while runs.len() < limit as usize {
        let page = fetch_runs(state, &query).map_err(ApiError::bad_gateway)?;
        let full = page.len() >= limit as usize;
        runs.extend(
            page.into_iter()
                .filter(|r| r.metadata.get("sherlock_fork_of").is_none()),
        );
        if !full {
            break;
        }
        query.offset += limit;
    }
    runs.truncate(limit as usize);
    Ok(runs)
}

pub(crate) async fn run_summaries(
    State(state): State<AppState>,
    Query(p): Query<SummaryParams>,
) -> Result<Json<Vec<RunSummary>>, ApiError> {
    summaries(&state, p.assistant_id, p.thread_id, p.limit.min(1000))
        .await
        .map(Json)
}

/// The run rows for `assistant_id` (or one `thread_id`), joined to inputs and check outcomes.
pub(crate) async fn summaries(
    state: &AppState,
    assistant_id: Option<String>,
    thread_id: Option<String>,
    limit: u32,
) -> Result<Vec<RunSummary>, ApiError> {
    let t = langgraph(state)?;
    let runs = match &thread_id {
        Some(id) if !app_core::runner::id_ok(id) => {
            return Err(ApiError::bad_request("not a valid thread id"));
        }
        Some(id) => vec![
            app_core::ingestion::fetch_team_run(t.as_ref(), id).map_err(|e| {
                if format!("{e:#}").contains("404") {
                    ApiError::not_found(format!("this server has no run {id}"))
                } else {
                    ApiError::bad_gateway(e)
                }
            })?,
        ],
        None => team_runs(state, assistant_id, limit)?,
    };
    let graphs: HashSet<&str> = runs
        .iter()
        .filter_map(|r| r.metadata.get("graph_id")?.as_str())
        .collect();
    let checks: Vec<_> = graphs
        .into_iter()
        .filter_map(|g| {
            state
                .run
                .project
                .as_ref()?
                .outcomes_argv(g, limit, thread_id.as_deref())
                .ok()
        })
        .map(|argv| tokio::spawn(outcomes_of(argv)))
        .collect();
    let ids: Vec<String> = runs.iter().map(|r| r.thread_id.clone()).collect();
    let inputs = tokio::task::spawn_blocking(move || inputs_of(t.as_ref(), &ids))
        .await
        .map_err(|e| ApiError::bad_gateway(e.into()))?;
    let mut outcomes = Vec::new();
    for c in checks {
        outcomes.extend(c.await.unwrap_or_default());
    }
    Ok(merge(runs, inputs, outcomes, &state.sherlock_dir))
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

    #[tokio::test]
    async fn says_which_runs_were_marked_wrong() {
        let (mut state, _) = state_with(&routes());
        let dir = std::env::temp_dir().join(format!("sherlock-api-marked-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("intake")).unwrap();
        std::fs::write(dir.join("intake/r1.json"), r#"{"kind": "expected"}"#).unwrap();
        state.sherlock_dir = dir;
        assert_eq!(get(state).await[0]["marked_wrong"], "expected");
        let (state, _) = state_with(&routes());
        assert_eq!(get(state).await[0]["marked_wrong"], Value::Null);
    }

    #[tokio::test]
    async fn thread_id_returns_just_that_run() {
        let mut r = routes();
        r.push((
            "/threads/old",
            json!({"thread_id": "old", "status": "idle", "metadata": {"graph_id": "order_desk"}}),
        ));
        r.push((
            "/threads/old/history",
            json!([{"values": {}, "tasks": [{"name": "__start__", "result": {"order": "1 gear"}}]}]),
        ));
        let (state, _) = state_with(&r);
        let res = crate::build_router(state)
            .oneshot(
                Request::get("/api/runs/summary?thread_id=old")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), 200);
        let rows: Value =
            serde_json::from_slice(&to_bytes(res.into_body(), usize::MAX).await.unwrap()).unwrap();
        assert_eq!(rows.as_array().unwrap().len(), 1);
        assert_eq!(rows[0]["thread_id"], "old");
        assert_eq!(rows[0]["input"], json!({"order": "1 gear"}));
    }

    #[tokio::test]
    async fn thread_id_must_be_a_plain_id() {
        let (state, _) = state_with(&routes());
        let res = crate::build_router(state)
            .oneshot(
                Request::get("/api/runs/summary?thread_id=..%2Fx")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), 400);
    }

    #[test]
    fn inputs_keep_the_order_of_the_ids() {
        let ids: Vec<String> = (0..20).map(|i| format!("t{i}")).collect();
        let routes: Vec<(String, Value)> = ids
            .iter()
            .map(|id| {
                (
                    format!("/threads/{id}/history"),
                    json!([{"tasks": [{"result": {"id": id}}]}]),
                )
            })
            .collect();
        let routes: Vec<(&str, Value)> = routes
            .iter()
            .map(|(p, v)| (p.as_str(), v.clone()))
            .collect();
        let (state, _) = state_with(&routes);
        let Ok(t) = langgraph(&state) else {
            panic!("no transport")
        };
        let inputs = inputs_of(t.as_ref(), &ids);
        assert!(inputs.iter().zip(&ids).all(|(m, id)| m["id"] == json!(id)));
    }

    #[test]
    fn forks_do_not_use_up_the_limit() {
        // The fake answers every page alike: one fork and one real run. Limit 2 needs two pages.
        let page = json!([
            {"thread_id": "f", "metadata": {"sherlock_fork_of": "x"}},
            {"thread_id": "a", "metadata": {}},
        ]);
        let (state, seen) = state_with(&[("/threads/search", page)]);
        let runs = team_runs(&state, None, 2).unwrap_or_else(|e| panic!("{}", e.message));
        assert_eq!(runs.len(), 2);
        assert!(runs.iter().all(|r| r.thread_id == "a"));
        let offsets: Vec<_> = seen
            .lock()
            .unwrap()
            .iter()
            .map(|(_, b)| b["offset"].clone())
            .collect();
        assert_eq!(offsets, [json!(0), json!(2)]);
    }

    fn contract_sample(name: &str) -> String {
        std::fs::read_to_string(
            Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("../../contract/samples")
                .join(name),
        )
        .unwrap()
    }

    #[test]
    fn the_contract_outcomes_sample_parses_with_the_real_struct() {
        let rows: Vec<Outcome> = serde_json::from_str(&contract_sample("outcomes.json")).unwrap();
        assert!(rows.iter().any(|o| o.outcome == "pass"));
        assert!(
            rows.iter()
                .any(|o| o.outcome == "fail" && !o.failed.is_empty())
        );
        assert!(rows.iter().all(|o| o.output_key.is_some()));
    }

    #[test]
    fn the_contract_intake_sample_reads_as_marked_wrong() {
        let dir = std::env::temp_dir().join(format!("sherlock-api-intake-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("intake")).unwrap();
        let text = contract_sample("intake-expected.json");
        let id = serde_json::from_str::<Value>(&text).unwrap()["thread_id"]
            .as_str()
            .unwrap()
            .to_string();
        std::fs::write(dir.join("intake").join(format!("{id}.json")), text).unwrap();
        assert_eq!(marked_wrong_of(&dir, &id).as_deref(), Some("expected"));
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
