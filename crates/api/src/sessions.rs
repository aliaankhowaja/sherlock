//! Read-only views over sessions (`<sherlock_dir>/sessions.jsonl`, written by `sherlock test|rec`),
//! per-agent stats and the overview. Thin: runs and outcomes come from `summary.rs`, verdicts from
//! `app_core::diagnosis`, steps from `app_core::steps`.
//!
//! Rules (also in docs/internal/notes/ui-api-contract.md):
//! - A run belongs to the session whose window `[started_at, finished_at]` holds the run's `created_at`
//!   (the latest-started one when windows overlap). Runs in no window belong to no session.
//! - Outcomes: `pass` is passed; `fail`, `error`, `no_output` are failed; no outcome is unchecked.
//! - A test input is `graph_id` + the run input. Its outcome in a session is that of its newest run there.
//!   It *broke* when it passed the last time an earlier session ran it and fails now; *fixed* is the reverse.

use crate::summary::{RunSummary, par_map, summaries};
use crate::views::langgraph;
use crate::{ApiError, AppState};
use app_core::diagnosis::{DiagnosisStore, Summary as Verdict};
use app_core::sessions::{self, Session};
use app_core::steps::{RunSteps, epoch_ms, fetch_run_steps};
use axum::{
    Json,
    extract::{Path, Query, State},
};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::{BTreeMap, HashMap, HashSet};

/// Runs read per request (newest first). Older runs fall out of the session counts.
const RUN_LIMIT: u32 = 200;
/// Newest runs whose steps are read for agent stats (one history call each).
const STEP_RUNS: usize = 50;
const OVERVIEW_SESSIONS: usize = 12;
const OVERVIEW_TOP: usize = 5;

#[derive(Deserialize)]
pub(crate) struct TeamParams {
    assistant_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub(crate) struct Change {
    thread_id: String,
    graph_id: Option<String>,
    input: Map<String, Value>,
    /// The run this one was compared with, in the earlier session.
    previous_thread_id: String,
}

#[derive(Debug, PartialEq, Serialize)]
pub(crate) struct SessionRow {
    #[serde(flatten)]
    session: Session,
    runs: usize,
    passed: usize,
    failed: usize,
    broke: usize,
    fixed: usize,
}

struct Grouped {
    row: SessionRow,
    runs: Vec<usize>,
    broke: Vec<Change>,
    fixed: Vec<Change>,
}

/// `Some(true)` pass, `Some(false)` failed, `None` not checked.
fn passed(run: &RunSummary) -> Option<bool> {
    match run.outcome.as_deref()? {
        "pass" => Some(true),
        _ => Some(false),
    }
}

/// Sessions oldest first, each with its runs (indices into `runs`) and what changed since the last
/// earlier session that ran the same input.
fn group(sessions: Vec<Session>, runs: &[RunSummary]) -> Vec<Grouped> {
    let mut sessions: Vec<(Session, (i64, i64))> = sessions
        .into_iter()
        .filter_map(|s| s.window_ms().map(|w| (s, w)))
        .collect();
    sessions.sort_by_key(|(_, w)| w.0);
    let mut members: Vec<Vec<usize>> = vec![Vec::new(); sessions.len()];
    for (i, run) in runs.iter().enumerate() {
        let Some(at) = run.created_at.as_deref().and_then(epoch_ms) else {
            continue;
        };
        if let Some(s) = sessions.iter().rposition(|(_, w)| w.0 <= at && at <= w.1) {
            members[s].push(i);
        }
    }
    let mut last: HashMap<String, (bool, String)> = HashMap::new();
    let mut out = Vec::new();
    for ((session, _), mut idx) in sessions.into_iter().zip(members) {
        idx.sort_by_key(|&i| runs[i].created_at.as_deref().and_then(epoch_ms));
        let mut now: HashMap<String, (bool, usize)> = HashMap::new();
        for &i in &idx {
            let run = &runs[i];
            if let (Some(ok), false) = (passed(run), run.input.is_empty()) {
                let key = format!(
                    "{}|{}",
                    run.graph_id.as_deref().unwrap_or(""),
                    Value::Object(run.input.clone())
                );
                now.insert(key, (ok, i)); // later runs overwrite: the newest one counts
            }
        }
        let (mut broke, mut fixed) = (Vec::new(), Vec::new());
        for (key, &(ok, i)) in &now {
            let Some((was, previous)) = last.get(key) else {
                continue;
            };
            if was == &ok {
                continue;
            }
            let change = Change {
                thread_id: runs[i].thread_id.clone(),
                graph_id: runs[i].graph_id.clone(),
                input: runs[i].input.clone(),
                previous_thread_id: previous.clone(),
            };
            if ok { &mut fixed } else { &mut broke }.push(change);
        }
        for (key, (ok, i)) in now {
            last.insert(key, (ok, runs[i].thread_id.clone()));
        }
        broke.sort_by(|a, b| a.thread_id.cmp(&b.thread_id));
        fixed.sort_by(|a, b| a.thread_id.cmp(&b.thread_id));
        let ok = idx
            .iter()
            .filter(|&&i| passed(&runs[i]) == Some(true))
            .count();
        let bad = idx
            .iter()
            .filter(|&&i| passed(&runs[i]) == Some(false))
            .count();
        out.push(Grouped {
            row: SessionRow {
                session,
                runs: idx.len(),
                passed: ok,
                failed: bad,
                broke: broke.len(),
                fixed: fixed.len(),
            },
            runs: idx,
            broke,
            fixed,
        });
    }
    out
}

/// Sessions for the team's runs. The team filter applies to the runs, not to the sessions.
async fn load(
    state: &AppState,
    assistant_id: Option<String>,
) -> Result<(Vec<Grouped>, Vec<RunSummary>), ApiError> {
    let runs = summaries(state, assistant_id, None, RUN_LIMIT).await?;
    Ok((group(sessions::read(&state.sherlock_dir), &runs), runs))
}

/// `GET /api/sessions?assistant_id=`: newest first.
pub(crate) async fn list(
    State(state): State<AppState>,
    Query(p): Query<TeamParams>,
) -> Result<Json<Vec<SessionRow>>, ApiError> {
    let (grouped, _) = load(&state, p.assistant_id).await?;
    Ok(Json(grouped.into_iter().rev().map(|g| g.row).collect()))
}

/// Session rows, newest first. Without a readable server the sessions still list, with no runs counted.
pub(crate) async fn rows(state: &AppState) -> Vec<SessionRow> {
    let grouped = match load(state, None).await {
        Ok((grouped, _)) => grouped,
        Err(_) => group(sessions::read(&state.sherlock_dir), &[]),
    };
    grouped.into_iter().rev().map(|g| g.row).collect()
}

#[derive(Serialize)]
pub(crate) struct SessionDetail<'a> {
    session: SessionRow,
    runs: Vec<&'a RunSummary>,
    broke: Vec<Change>,
    fixed: Vec<Change>,
}

/// `GET /api/sessions/{id}`.
pub(crate) async fn one(
    State(state): State<AppState>,
    Path(id): Path<String>,
    Query(p): Query<TeamParams>,
) -> Result<Json<Value>, ApiError> {
    if !app_core::runner::id_ok(&id) {
        return Err(ApiError::bad_request("not a valid session id"));
    }
    let (grouped, runs) = load(&state, p.assistant_id).await?;
    let g = grouped
        .into_iter()
        .find(|g| g.row.session.id == id)
        .ok_or_else(|| ApiError::not_found(format!("no session {id}")))?;
    let detail = SessionDetail {
        runs: g.runs.iter().rev().map(|&i| &runs[i]).collect(),
        session: g.row,
        broke: g.broke,
        fixed: g.fixed,
    };
    Ok(Json(serde_json::to_value(detail).expect("serializes")))
}

/// Diagnoses of the team's graphs (all when no team is asked for), newest first.
fn diagnoses_of(state: &AppState, runs: &[RunSummary], team: &Option<String>) -> Vec<Verdict> {
    let graphs: HashSet<&str> = runs.iter().filter_map(|r| r.graph_id.as_deref()).collect();
    DiagnosisStore::new(&state.sherlock_dir)
        .list()
        .diagnoses
        .into_iter()
        .filter(|d| team.is_none() || d.graph_id.as_deref().is_some_and(|g| graphs.contains(g)))
        .collect()
}

/// Nodes in any minimal set of a found diagnosis: how often, and when last (`created` is ISO text).
fn blame(diagnoses: &[Verdict]) -> BTreeMap<String, (usize, Option<String>)> {
    let mut out: BTreeMap<String, (usize, Option<String>)> = BTreeMap::new();
    for d in diagnoses.iter().filter(|d| d.status == "found") {
        let nodes: HashSet<&String> = d.minimal_sets.iter().flatten().collect();
        for n in nodes {
            let e = out.entry(n.clone()).or_default();
            e.0 += 1;
            if d.created > e.1 {
                e.1 = d.created.clone();
            }
        }
    }
    out
}

#[derive(Debug, PartialEq, Serialize)]
pub(crate) struct AgentStat {
    node: String,
    times_blamed: usize,
    runs_seen: usize,
    avg_duration_ms: Option<i64>,
    last_blamed_at: Option<String>,
    flaky: bool,
}

/// A value the API cut short cannot be compared: equal-looking text may hide a difference.
fn clipped(v: &Value) -> bool {
    let s = v.to_string();
    s.contains("... (+") || s.contains("\"...\":")
}

/// Per node over the given runs. `flaky`: in at least two steps the node received the same input
/// state and returned different outputs. Cut-short values are never compared.
fn agent_stats(runs: &[RunSteps], diagnoses: &[Verdict]) -> Vec<AgentStat> {
    #[derive(Default)]
    struct Acc {
        runs: HashSet<usize>,
        ms: Vec<i64>,
        outputs: HashMap<String, HashSet<String>>,
    }
    let mut nodes: BTreeMap<String, Acc> = BTreeMap::new();
    for (r, run) in runs.iter().enumerate() {
        for step in run.steps.iter().filter(|s| !s.node.starts_with("__")) {
            let acc = nodes.entry(step.node.clone()).or_default();
            acc.runs.insert(r);
            acc.ms.extend(step.duration_ms);
            let input = Value::Object(step.input.clone());
            if !clipped(&input) && !clipped(&step.output) {
                acc.outputs
                    .entry(input.to_string())
                    .or_default()
                    .insert(step.output.to_string());
            }
        }
    }
    let blamed = blame(diagnoses);
    for n in blamed.keys() {
        nodes.entry(n.clone()).or_default();
    }
    let mut out: Vec<AgentStat> = nodes
        .into_iter()
        .map(|(node, a)| {
            let (times_blamed, last_blamed_at) = blamed.get(&node).cloned().unwrap_or_default();
            AgentStat {
                runs_seen: a.runs.len(),
                avg_duration_ms: (!a.ms.is_empty())
                    .then(|| (a.ms.iter().sum::<i64>() as f64 / a.ms.len() as f64).round() as i64),
                flaky: a.outputs.values().any(|o| o.len() > 1),
                times_blamed,
                last_blamed_at,
                node,
            }
        })
        .collect();
    out.sort_by_key(|a| std::cmp::Reverse(a.times_blamed));
    out
}

#[derive(Serialize)]
pub(crate) struct AgentsStats {
    assistant_id: Option<String>,
    /// How many of the newest runs the step data (`runs_seen`, durations, flaky) was read from.
    runs_sampled: usize,
    agents: Vec<AgentStat>,
}

/// `GET /api/agents/stats?assistant_id=`.
pub(crate) async fn agents_stats(
    State(state): State<AppState>,
    Query(p): Query<TeamParams>,
) -> Result<Json<AgentsStats>, ApiError> {
    let runs = summaries(&state, p.assistant_id.clone(), None, RUN_LIMIT).await?;
    let diagnoses = diagnoses_of(&state, &runs, &p.assistant_id);
    let t = langgraph(&state)?;
    let ids: Vec<String> = runs
        .iter()
        .take(STEP_RUNS)
        .map(|r| r.thread_id.clone())
        .collect();
    let steps = tokio::task::spawn_blocking(move || {
        par_map(&ids, |id| fetch_run_steps(t.as_ref(), id).ok())
    })
    .await
    .map_err(|e| ApiError::bad_gateway(e.into()))?;
    let steps: Vec<RunSteps> = steps.into_iter().flatten().collect();
    Ok(Json(AgentsStats {
        assistant_id: p.assistant_id,
        runs_sampled: steps.len(),
        agents: agent_stats(&steps, &diagnoses),
    }))
}

#[derive(Serialize)]
pub(crate) struct PassPoint {
    session_id: String,
    started_at: String,
    runs: usize,
    passed: usize,
    failed: usize,
    /// passed / (passed + failed); null when no run of the session was checked.
    pass_rate: Option<f64>,
}

#[derive(Serialize)]
pub(crate) struct Blamed {
    node: String,
    times_blamed: usize,
}

#[derive(Serialize)]
pub(crate) struct Overview {
    assistant_id: Option<String>,
    /// Last sessions, oldest first (chart order).
    pass_rate: Vec<PassPoint>,
    top_blamed: Vec<Blamed>,
    /// Newest first.
    recent_diagnoses: Vec<Verdict>,
}

fn overview_of(
    grouped: &[Grouped],
    diagnoses: Vec<Verdict>,
    assistant_id: Option<String>,
) -> Overview {
    let from = grouped.len().saturating_sub(OVERVIEW_SESSIONS);
    let mut top: Vec<Blamed> = blame(&diagnoses)
        .into_iter()
        .map(|(node, (times_blamed, _))| Blamed { node, times_blamed })
        .collect();
    top.sort_by_key(|a| std::cmp::Reverse(a.times_blamed));
    top.truncate(OVERVIEW_TOP);
    Overview {
        assistant_id,
        pass_rate: grouped[from..]
            .iter()
            .map(|g| PassPoint {
                session_id: g.row.session.id.clone(),
                started_at: g.row.session.started_at.clone(),
                runs: g.row.runs,
                passed: g.row.passed,
                failed: g.row.failed,
                pass_rate: (g.row.passed + g.row.failed > 0)
                    .then(|| g.row.passed as f64 / (g.row.passed + g.row.failed) as f64),
            })
            .collect(),
        top_blamed: top,
        recent_diagnoses: diagnoses.into_iter().take(OVERVIEW_TOP).collect(),
    }
}

/// `GET /api/overview?assistant_id=`.
pub(crate) async fn overview(
    State(state): State<AppState>,
    Query(p): Query<TeamParams>,
) -> Result<Json<Overview>, ApiError> {
    let (grouped, runs) = load(&state, p.assistant_id.clone()).await?;
    let diagnoses = diagnoses_of(&state, &runs, &p.assistant_id);
    Ok(Json(overview_of(&grouped, diagnoses, p.assistant_id)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::state_with;
    use app_core::steps::parse_steps;
    use axum::body::{Body, to_bytes};
    use axum::http::Request;
    use serde_json::json;
    use tower::ServiceExt;

    fn session(id: &str, start: &str, end: &str) -> Session {
        Session {
            id: id.into(),
            command: "test".into(),
            started_at: format!("2026-12-06T{start}:00.000+00:00"),
            finished_at: format!("2026-12-06T{end}:00.000+00:00"),
            exit_code: 0,
            cwd: "/x".into(),
            git_sha: None,
        }
    }

    fn run(id: &str, at: &str, input: &str, outcome: Option<&str>) -> RunSummary {
        RunSummary {
            thread_id: id.into(),
            assistant_id: Some("a1".into()),
            graph_id: Some("g".into()),
            created_at: Some(format!("2026-12-06T{at}:00.000+00:00")),
            status: None,
            input: serde_json::from_value(json!({"q": input})).unwrap(),
            outcome: outcome.map(String::from),
            output_key: None,
            marked_wrong: None,
            failed: vec![],
        }
    }

    fn ids(changes: &[Change]) -> Vec<&str> {
        changes.iter().map(|c| c.thread_id.as_str()).collect()
    }

    #[test]
    fn runs_join_the_session_whose_window_holds_them_and_changes_compare_with_the_last_earlier_run()
    {
        let sessions = vec![
            session("s2", "11:00", "11:10"),
            session("s1", "10:00", "10:10"),
            session("s3", "12:00", "12:10"),
        ];
        let runs = vec![
            run("a3", "12:01", "A", Some("pass")),
            run("a2", "11:01", "A", Some("fail")),
            run("b2", "11:02", "B", Some("pass")),
            run("c2", "11:03", "C", Some("fail")), // new input: nothing to compare with
            run("u2", "11:04", "U", None),         // not checked
            run("a1", "10:01", "A", Some("pass")),
            run("b1", "10:02", "B", Some("error")),
            run("out", "09:00", "A", Some("fail")), // in no window
        ];
        let g = group(sessions, &runs);
        let shape: Vec<_> = g
            .iter()
            .map(|g| {
                let r = &g.row;
                (
                    r.session.id.as_str(),
                    r.runs,
                    r.passed,
                    r.failed,
                    r.broke,
                    r.fixed,
                )
            })
            .collect();
        assert_eq!(
            shape,
            [
                ("s1", 2, 1, 1, 0, 0),
                ("s2", 4, 1, 2, 1, 1),
                ("s3", 1, 1, 0, 0, 1)
            ]
        );
        assert_eq!(ids(&g[1].broke), ["a2"]);
        assert_eq!(g[1].broke[0].previous_thread_id, "a1");
        assert_eq!(ids(&g[1].fixed), ["b2"]);
        // s3 fixes A against s2 (the last earlier session that ran it); B was not run, so it is not compared.
        assert_eq!(
            (ids(&g[2].fixed), g[2].fixed[0].previous_thread_id.as_str()),
            (vec!["a3"], "a2")
        );
    }

    #[test]
    fn the_newest_run_of_an_input_counts_and_overlapping_windows_go_to_the_later_start() {
        let sessions = vec![
            session("early", "10:00", "10:30"),
            session("late", "10:10", "10:20"),
        ];
        let runs = vec![
            run("x1", "10:05", "A", Some("fail")),
            run("x2", "10:15", "A", Some("pass")),
            run("x3", "10:16", "A", Some("fail")),
        ];
        let g = group(sessions, &runs);
        assert_eq!((g[0].row.runs, g[1].row.runs), (1, 2));
        // late: x2 pass then x3 fail -> failed now; early had A failing -> no change.
        assert_eq!((g[1].row.broke, g[1].row.fixed), (0, 0));
    }

    #[test]
    fn sessions_with_unreadable_times_are_left_out() {
        let mut bad = session("bad", "10:00", "10:10");
        bad.finished_at = "later".into();
        assert!(group(vec![bad], &[]).is_empty());
    }

    fn fixture_steps() -> RunSteps {
        let path = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../eval/harness/fixtures/vendor_brief_two_cause_history.json"
        );
        let history = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        parse_steps("t", &history, None).unwrap()
    }

    fn verdict(thread: &str, created: &str, sets: &[&[&str]]) -> Verdict {
        Verdict {
            thread_id: thread.into(),
            graph_id: Some("vendor_brief".into()),
            created: Some(created.into()),
            status: if sets.is_empty() { "abstain" } else { "found" }.into(),
            reason_code: None,
            reason: String::new(),
            minimal_sets: sets
                .iter()
                .map(|s| s.iter().map(|n| n.to_string()).collect())
                .collect(),
            complete: true,
            trials_used: None,
            fewer_pct: None,
        }
    }

    #[test]
    fn agent_stats_count_runs_blame_and_average_durations() {
        let one = fixture_steps();
        let writer_ms: Vec<i64> = one
            .steps
            .iter()
            .filter(|s| s.node == "writer")
            .filter_map(|s| s.duration_ms)
            .collect();
        let diagnoses = vec![
            verdict(
                "d2",
                "2026-12-06T09:00:00+00:00",
                &[&["retriever", "extractor"]],
            ),
            verdict(
                "d1",
                "2026-12-05T09:00:00+00:00",
                &[&["retriever"], &["writer"]],
            ),
            verdict("d0", "2026-12-04T09:00:00+00:00", &[]),
        ];
        let stats = agent_stats(&[one.clone(), one], &diagnoses);
        let get = |n: &str| stats.iter().find(|s| s.node == n).unwrap();
        assert_eq!(
            (
                get("retriever").times_blamed,
                get("extractor").times_blamed,
                get("router").times_blamed
            ),
            (2, 1, 0)
        );
        assert_eq!(
            get("retriever").last_blamed_at.as_deref(),
            Some("2026-12-06T09:00:00+00:00")
        );
        assert_eq!(
            get("extractor").last_blamed_at.as_deref(),
            Some("2026-12-06T09:00:00+00:00")
        );
        assert_eq!(get("writer").runs_seen, 2);
        assert_eq!(get("writer").avg_duration_ms, writer_ms.first().copied());
        assert!(stats.iter().all(|s| !s.flaky && !s.node.starts_with("__")));
        assert_eq!(stats[0].node, "retriever", "most blamed first");
    }

    #[test]
    fn a_node_is_flaky_when_the_same_input_gives_different_outputs_but_not_when_its_input_differs()
    {
        let a = fixture_steps();
        let mut same_input = a.clone();
        let w = same_input
            .steps
            .iter_mut()
            .find(|s| s.node == "writer")
            .unwrap();
        w.output = json!({"final_output": "something else"});
        let flaky = |runs: &[RunSteps]| -> Vec<String> {
            agent_stats(runs, &[])
                .into_iter()
                .filter(|s| s.flaky)
                .map(|s| s.node)
                .collect()
        };
        assert_eq!(flaky(&[a.clone(), same_input.clone()]), ["writer"]);
        let w = same_input
            .steps
            .iter_mut()
            .find(|s| s.node == "writer")
            .unwrap();
        w.input
            .insert("retrieved".into(), json!("different upstream"));
        assert!(flaky(&[a.clone(), same_input.clone()]).is_empty());
        // Cut-short text could hide the real difference: never compared.
        let mut cut = a.clone();
        let w = cut.steps.iter_mut().find(|s| s.node == "writer").unwrap();
        w.output = json!({"final_output": "abc... (+900 chars)"});
        let mut other = a.clone();
        let w = other.steps.iter_mut().find(|s| s.node == "writer").unwrap();
        w.output = json!({"final_output": "abd... (+900 chars)"});
        assert!(flaky(&[cut, other]).is_empty());
    }

    #[test]
    fn overview_keeps_the_last_twelve_sessions_oldest_first_and_the_top_blamed() {
        let sessions: Vec<Session> = (0..14)
            .map(|i| {
                session(
                    &format!("s{i:02}"),
                    &format!("{:02}:00", 8 + i),
                    &format!("{:02}:30", 8 + i),
                )
            })
            .collect();
        let runs: Vec<RunSummary> = (0..14)
            .flat_map(|i| {
                let at = format!("{:02}:10", 8 + i);
                [
                    run(&format!("p{i}"), &at, "A", Some("pass")),
                    run(
                        &format!("f{i}"),
                        &at,
                        "B",
                        Some(if i == 13 { "pass" } else { "fail" }),
                    ),
                ]
            })
            .collect();
        let grouped = group(sessions, &runs);
        let diagnoses: Vec<Verdict> = (0..7)
            .map(|i| {
                verdict(
                    &format!("d{i}"),
                    "2026-12-06T09:00:00+00:00",
                    &[&["n1", "n2", "n3", "n4", "n5", "n6"][..(i % 6) + 1]],
                )
            })
            .collect();
        let o = overview_of(&grouped, diagnoses, None);
        let ids: Vec<_> = o.pass_rate.iter().map(|p| p.session_id.as_str()).collect();
        assert_eq!((ids.len(), ids[0], ids[11]), (12, "s02", "s13"));
        assert_eq!(
            (o.pass_rate[0].pass_rate, o.pass_rate[11].pass_rate),
            (Some(0.5), Some(1.0))
        );
        assert_eq!(o.top_blamed.len(), 5);
        assert_eq!(
            (o.top_blamed[0].node.as_str(), o.top_blamed[0].times_blamed),
            ("n1", 7)
        );
        assert_eq!(o.recent_diagnoses.len(), 5);
    }

    #[test]
    fn the_contract_sample_session_line_has_exactly_the_documented_fields() {
        let schema: Value = serde_json::from_str(
            &std::fs::read_to_string(concat!(
                env!("CARGO_MANIFEST_DIR"),
                "/../../contract/sessions.schema.json"
            ))
            .unwrap(),
        )
        .unwrap();
        let mut documented: Vec<&String> =
            schema["properties"].as_object().unwrap().keys().collect();
        let line = serde_json::to_value(session("s", "10:00", "10:01")).unwrap();
        let mut written: Vec<&String> = line.as_object().unwrap().keys().collect();
        documented.sort();
        written.sort();
        assert_eq!(documented, written);
    }

    // The endpoints end to end: a sessions file, a diagnosis artifact, a fake engine, a fake LangGraph.
    #[cfg(unix)]
    mod endpoints {
        use super::*;
        use std::os::unix::fs::PermissionsExt;

        fn project(name: &str) -> (app_core::runner::Project, std::path::PathBuf) {
            let dir =
                std::env::temp_dir().join(format!("sherlock-api-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(dir.join("checks")).unwrap();
            std::fs::write(dir.join("checks/vendor_brief.yaml"), "assert: []\n").unwrap();
            let out = dir.join("out");
            std::fs::create_dir_all(out.join("diagnoses")).unwrap();
            let sample = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("../../contract/samples/diagnosis-found-joint.json");
            std::fs::copy(
                sample,
                out.join("diagnoses/01a2483e-4231-7641-9997-d342807dbe66.json"),
            )
            .unwrap();
            let lines = [
                r#"{"id":"s-1","command":"test","started_at":"2026-12-06T10:00:00.000+00:00","finished_at":"2026-12-06T10:10:00.000+00:00","exit_code":1,"cwd":"/p","git_sha":"abc"}"#,
                r#"{"id":"s-2","command":"test -k a","started_at":"2026-12-06T11:00:00.000+00:00","finished_at":"2026-12-06T11:10:00.000+00:00","exit_code":0,"cwd":"/p","git_sha":null}"#,
            ];
            std::fs::write(out.join("sessions.jsonl"), lines.join("\n") + "\n").unwrap();
            let program = dir.join("fake-rec");
            let outcomes = json!([
                {"thread_id": "r1", "outcome": "pass", "failed": []},
                {"thread_id": "r2", "outcome": "fail", "failed": ["no total"]},
            ]);
            std::fs::write(&program, format!("#!/bin/sh\necho '{outcomes}'\n")).unwrap();
            std::fs::set_permissions(&program, std::fs::Permissions::from_mode(0o755)).unwrap();
            let p = app_core::runner::Project {
                program: program.display().to_string(),
                langgraph_url: "http://fake".into(),
                sherlock_dir: out.clone(),
                dir,
            };
            (p, out)
        }

        fn routes(history: Value) -> Vec<(&'static str, Value)> {
            let meta = json!({"assistant_id": "a1", "graph_id": "vendor_brief"});
            let row = |id: &str, at: &str| json!({"thread_id": id, "status": "idle", "created_at": at, "metadata": meta});
            vec![
                (
                    "/threads/search",
                    json!([
                        row("r2", "2026-12-06T11:02:00+00:00"),
                        row("r1", "2026-12-06T10:02:00+00:00")
                    ]),
                ),
                ("/threads/r1/history", history.clone()),
                ("/threads/r2/history", history),
            ]
        }

        async fn get(state: AppState, uri: &str) -> (u16, Value) {
            let res = crate::build_router(state)
                .oneshot(Request::get(uri).body(Body::empty()).unwrap())
                .await
                .unwrap();
            let code = res.status().as_u16();
            (
                code,
                serde_json::from_slice(&to_bytes(res.into_body(), usize::MAX).await.unwrap())
                    .unwrap_or(Value::Null),
            )
        }

        fn same_input_both_runs() -> Value {
            json!([{"values": {}, "tasks": [{"name": "__start__", "result": {"order": "3 widget"}}]}])
        }

        #[tokio::test]
        async fn sessions_list_and_detail_say_what_broke() {
            let (project, out) = project("sess");
            let (state, _) = state_with(&routes(same_input_both_runs()));
            let state = state
                .with_sherlock_dir(out)
                .with_project(Some(project), None);
            let (code, list) = get(state.clone(), "/api/sessions").await;
            assert_eq!(code, 200);
            let rows = list.as_array().unwrap();
            assert_eq!(
                rows.iter()
                    .map(|r| r["id"].as_str().unwrap())
                    .collect::<Vec<_>>(),
                ["s-2", "s-1"],
                "newest first"
            );
            assert_eq!(
                (
                    rows[0]["runs"].clone(),
                    rows[0]["passed"].clone(),
                    rows[0]["failed"].clone()
                ),
                (json!(1), json!(0), json!(1))
            );
            assert_eq!(
                (rows[0]["broke"].clone(), rows[0]["fixed"].clone()),
                (json!(1), json!(0))
            );
            assert_eq!(rows[1]["git_sha"], "abc");
            assert_eq!(rows[0]["git_sha"], Value::Null);
            let (code, one) = get(state.clone(), "/api/sessions/s-2").await;
            assert_eq!(code, 200);
            assert_eq!(one["runs"][0]["thread_id"], "r2");
            assert_eq!(one["broke"][0]["previous_thread_id"], "r1");
            assert_eq!(one["fixed"], json!([]));
            assert_eq!(get(state.clone(), "/api/sessions/nope").await.0, 404);
            assert_eq!(get(state, "/api/sessions/..%2Fx").await.0, 400);
        }

        #[tokio::test]
        async fn no_sessions_file_is_an_empty_list() {
            let (state, _) = state_with(&routes(same_input_both_runs()));
            let (code, list) = get(state, "/api/sessions").await;
            assert_eq!((code, list), (200, json!([])));
        }

        #[tokio::test]
        async fn overview_and_agent_stats_read_artifacts_and_steps() {
            let (project, out) = project("stats");
            let history: Value = serde_json::from_str(
                &std::fs::read_to_string(concat!(
                    env!("CARGO_MANIFEST_DIR"),
                    "/../../eval/harness/fixtures/vendor_brief_two_cause_history.json"
                ))
                .unwrap(),
            )
            .unwrap();
            let (state, _) = state_with(&routes(history));
            let state = state
                .with_sherlock_dir(out)
                .with_project(Some(project), None);
            let (code, o) = get(state.clone(), "/api/overview?assistant_id=a1").await;
            assert_eq!(code, 200);
            assert_eq!(o["pass_rate"].as_array().unwrap().len(), 2);
            assert_eq!(o["pass_rate"][0]["pass_rate"], json!(1.0));
            assert_eq!(o["pass_rate"][1]["pass_rate"], json!(0.0));
            assert_eq!(o["top_blamed"][0]["times_blamed"], 1);
            assert_eq!(
                o["recent_diagnoses"][0]["thread_id"],
                "01a2483e-4231-7641-9997-d342807dbe66"
            );
            let (code, stats) = get(state, "/api/agents/stats?assistant_id=a1").await;
            assert_eq!(code, 200);
            assert_eq!(stats["runs_sampled"], 2);
            let agents = stats["agents"].as_array().unwrap();
            let retriever = agents.iter().find(|a| a["node"] == "retriever").unwrap();
            assert_eq!(
                (
                    retriever["times_blamed"].clone(),
                    retriever["runs_seen"].clone(),
                    retriever["flaky"].clone()
                ),
                (json!(1), json!(2), json!(false))
            );
            assert!(retriever["last_blamed_at"].is_string());
            assert!(
                agents
                    .iter()
                    .all(|a| !a["node"].as_str().unwrap().starts_with("__"))
            );
        }
    }
}
