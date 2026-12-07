//! Ingestion of LangGraph data for the debugger.
//!
//! Maps LangGraph concepts to sherlock terms:
//! - agentic team  -> assistant (`POST /assistants/search`)
//! - team run      -> thread (`POST /threads/search`); a thread holds the
//!   accumulated checkpoints of a group of runs and is the unit of replay.
//!   LangGraph does not index threads by assistant server-side, so team
//!   association uses the `assistant_id` thread-metadata convention (set it
//!   when creating threads); without it, pass no filter and match client-side.
//! - run logs      -> checkpoint history (`POST /threads/{id}/history`),
//!   expanded to one event per task, so fault isolation can blame a single
//!   node. A task's `result` is that node's output; `metadata.writes` (removed
//!   in LangGraph 0.5) is only a fallback for old servers. Attribution to a
//!   single run uses `metadata.run_id`.
//!
//! The module does no I/O itself: callers inject a [`LangGraphTransport`]
//! (real HTTP lives outside `app-core`; tests use a fake). This keeps
//! `app-core` free of CLI/HTTP/UI dependencies per `AGENTS.md` and `docs/internal/notes/architecture.md`.

/// LangGraph API paths used by this module.
pub const ASSISTANTS_SEARCH_PATH: &str = "/assistants/search";
pub const THREADS_SEARCH_PATH: &str = "/threads/search";

/// Path for checkpoint history of one thread.
pub fn thread_history_path(thread_id: &str) -> String {
    format!("/threads/{thread_id}/history")
}

/// Minimal transport over the LangGraph local API.
///
/// Implemented with real HTTP outside `app-core`; faked in tests.
pub trait LangGraphTransport {
    fn post_json(&self, path: &str, body: serde_json::Value) -> anyhow::Result<serde_json::Value>;

    /// `GET` a LangGraph path (e.g. an assistant's graph). Transports that cannot say so.
    fn get_json(&self, path: &str) -> anyhow::Result<serde_json::Value> {
        anyhow::bail!("GET {path} is not supported by this transport")
    }
}

/// An agentic team: a configured instance of a graph.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct Team {
    pub assistant_id: String,
    pub graph_id: String,
    pub name: Option<String>,
}

/// Filter for listing team runs (threads).
#[derive(Debug, Clone, Default)]
pub struct TeamRunsQuery {
    /// Page size for `POST /threads/search`.
    pub limit: u32,
    /// Offset for `POST /threads/search`.
    pub offset: u32,
    /// When set, sent as `metadata.assistant_id` server-side filter
    /// (requires threads created with that metadata key).
    pub assistant_id: Option<String>,
}

impl TeamRunsQuery {
    pub fn new(limit: u32) -> Self {
        Self {
            limit,
            offset: 0,
            assistant_id: None,
        }
    }
}

/// One team run: a thread holding the checkpoints of its runs.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct TeamRun {
    pub thread_id: String,
    pub status: Option<String>,
    /// Team association via thread metadata convention; `None` when untagged.
    pub assistant_id: Option<String>,
    pub created_at: Option<String>,
    pub metadata: serde_json::Value,
}

/// Filter for fetching run logs.
#[derive(Debug, Clone, Default)]
pub struct RunLogsQuery {
    /// Page size for `POST /threads/{id}/history`.
    pub limit: u32,
    /// When set, keep only events whose checkpoint `metadata.run_id` matches.
    pub run_id: Option<String>,
}

impl RunLogsQuery {
    pub fn new(limit: u32) -> Self {
        Self {
            limit,
            run_id: None,
        }
    }
}

/// One per-node log event: a task that ran from a checkpoint.
///
/// `checkpoint_id` is the checkpoint the node ran *from*, i.e. the fork point for
/// re-running that node.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct RunEvent {
    pub checkpoint_id: Option<String>,
    pub step: Option<i64>,
    pub node: String,
    pub writes: serde_json::Value,
    pub error: Option<String>,
    pub run_id: Option<String>,
    pub created_at: Option<String>,
}

/// Logs for one team run, in server order (most recent checkpoint first).
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct RunLogs {
    pub thread_id: String,
    pub events: Vec<RunEvent>,
}

/// List all agentic teams (`POST /assistants/search` with `{}`).
pub fn list_teams(transport: &dyn LangGraphTransport) -> anyhow::Result<Vec<Team>> {
    let raw = transport.post_json(ASSISTANTS_SEARCH_PATH, serde_json::json!({}))?;
    parse_teams(&raw)
}

/// Fetch team runs (threads), optionally filtered by team via metadata.
pub fn fetch_team_runs(
    transport: &dyn LangGraphTransport,
    query: &TeamRunsQuery,
) -> anyhow::Result<Vec<TeamRun>> {
    let mut body = serde_json::json!({"limit": query.limit, "offset": query.offset});
    if let Some(team) = &query.assistant_id {
        body["metadata"] = serde_json::json!({"assistant_id": team});
    }
    let raw = transport.post_json(THREADS_SEARCH_PATH, body)?;
    parse_team_runs(&raw)
}

/// Fetch one team run (thread) by id, whatever its age.
pub fn fetch_team_run(
    transport: &dyn LangGraphTransport,
    thread_id: &str,
) -> anyhow::Result<TeamRun> {
    let raw = transport.get_json(&format!("/threads/{thread_id}"))?;
    parse_team_runs(&serde_json::json!([raw]))?
        .pop()
        .ok_or_else(|| anyhow::anyhow!("no thread {thread_id}"))
}

/// Fetch run logs (checkpoint history) for one team run.
pub fn fetch_run_logs(
    transport: &dyn LangGraphTransport,
    thread_id: &str,
    query: &RunLogsQuery,
) -> anyhow::Result<RunLogs> {
    if thread_id.is_empty() {
        anyhow::bail!("thread_id must not be empty");
    }
    let raw = transport.post_json(
        &thread_history_path(thread_id),
        serde_json::json!({"limit": query.limit}),
    )?;
    parse_run_logs(thread_id, &raw, query.run_id.as_deref())
}

fn required_str(value: &serde_json::Value, field: &str) -> anyhow::Result<String> {
    value
        .get(field)
        .and_then(|v| v.as_str())
        .map(str::to_string)
        .ok_or_else(|| anyhow::anyhow!("missing required field '{field}' in: {value}"))
}

fn optional_str(value: &serde_json::Value, field: &str) -> Option<String> {
    value.get(field)?.as_str().map(str::to_string)
}

fn parse_teams(raw: &serde_json::Value) -> anyhow::Result<Vec<Team>> {
    let items = raw
        .as_array()
        .ok_or_else(|| anyhow::anyhow!("expected JSON array for assistants, got: {raw}"))?;
    items
        .iter()
        .map(|item| {
            Ok(Team {
                assistant_id: required_str(item, "assistant_id")?,
                graph_id: required_str(item, "graph_id")?,
                name: optional_str(item, "name"),
            })
        })
        .collect()
}

fn parse_team_runs(raw: &serde_json::Value) -> anyhow::Result<Vec<TeamRun>> {
    let items = raw
        .as_array()
        .ok_or_else(|| anyhow::anyhow!("expected JSON array for threads, got: {raw}"))?;
    items
        .iter()
        .map(|item| {
            let metadata = item.get("metadata").cloned().unwrap_or_default();
            Ok(TeamRun {
                thread_id: required_str(item, "thread_id")?,
                status: optional_str(item, "status"),
                assistant_id: metadata
                    .get("assistant_id")
                    .and_then(|v| v.as_str())
                    .map(str::to_string),
                created_at: optional_str(item, "created_at"),
                metadata,
            })
        })
        .collect()
}

fn parse_run_logs(
    thread_id: &str,
    raw: &serde_json::Value,
    run_id_filter: Option<&str>,
) -> anyhow::Result<RunLogs> {
    let states = raw
        .as_array()
        .ok_or_else(|| anyhow::anyhow!("expected JSON array for history, got: {raw}"))?;
    let mut events = Vec::new();
    for state in states {
        let checkpoint_id = state
            .get("checkpoint")
            .and_then(|c| c.get("checkpoint_id"))
            .and_then(|v| v.as_str())
            .map(str::to_string);
        let metadata = state.get("metadata");
        let step = metadata
            .and_then(|m| m.get("step"))
            .and_then(|s| s.as_i64());
        let run_id = metadata
            .and_then(|m| m.get("run_id"))
            .and_then(|v| v.as_str())
            .map(str::to_string);
        if let Some(wanted) = run_id_filter
            && run_id.as_deref() != Some(wanted)
        {
            continue;
        }
        let created_at = optional_str(state, "created_at");
        // LangGraph < 0.5 put per-node writes in metadata; current servers do not.
        let legacy_writes = metadata
            .and_then(|m| m.get("writes"))
            .and_then(|w| w.as_object());
        let event = |node: &str, writes: serde_json::Value, error: Option<String>| RunEvent {
            checkpoint_id: checkpoint_id.clone(),
            step,
            node: node.to_string(),
            writes,
            error,
            run_id: run_id.clone(),
            created_at: created_at.clone(),
        };
        let tasks = state
            .get("tasks")
            .and_then(|t| t.as_array())
            .map(Vec::as_slice)
            .unwrap_or_default();
        if !tasks.is_empty() {
            // Each task ran from this checkpoint; its `result` is that node's output.
            for task in tasks {
                let Some(node) = task.get("name").and_then(|n| n.as_str()) else {
                    continue;
                };
                let writes = task
                    .get("result")
                    .filter(|r| !r.is_null())
                    .or_else(|| legacy_writes.and_then(|w| w.get(node)))
                    .cloned()
                    .unwrap_or(serde_json::Value::Null);
                events.push(event(node, writes, optional_str(task, "error")));
            }
        } else if let Some(map) = legacy_writes {
            for (node, payload) in map {
                events.push(event(node, payload.clone(), None));
            }
        }
    }
    Ok(RunLogs {
        thread_id: thread_id.to_string(),
        events,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    /// Fake transport returning canned JSON and recording requests.
    struct Fake {
        response: serde_json::Value,
        fail_with: Option<String>,
        seen: RefCell<Vec<(String, serde_json::Value)>>,
    }

    impl Fake {
        fn ok(response: serde_json::Value) -> Self {
            Self {
                response,
                fail_with: None,
                seen: RefCell::new(Vec::new()),
            }
        }

        fn failing(msg: &str) -> Self {
            Self {
                response: serde_json::Value::Null,
                fail_with: Some(msg.to_string()),
                seen: RefCell::new(Vec::new()),
            }
        }
    }

    impl LangGraphTransport for Fake {
        fn post_json(
            &self,
            path: &str,
            body: serde_json::Value,
        ) -> anyhow::Result<serde_json::Value> {
            self.seen
                .borrow_mut()
                .push((path.to_string(), body.clone()));
            if let Some(msg) = &self.fail_with {
                return Err(anyhow::anyhow!("{msg}"));
            }
            Ok(self.response.clone())
        }
    }

    fn assistant_fixture() -> serde_json::Value {
        serde_json::json!([
            {"assistant_id": "a1", "graph_id": "triage", "name": "triage-team",
             "metadata": {}},
            {"assistant_id": "a2", "graph_id": "triage"}
        ])
    }

    fn threads_fixture() -> serde_json::Value {
        serde_json::json!([
            {"thread_id": "t1", "status": "idle",
             "metadata": {"assistant_id": "a1"},
             "created_at": "2026-01-01T00:00:00Z"},
            {"thread_id": "t2", "status": "error",
             "metadata": {},
             "created_at": "2026-01-02T00:00:00Z"}
        ])
    }

    /// Current server shape (LangGraph >= 0.5): newest first, each node's output in
    /// `tasks[].result`, no `metadata.writes`.
    fn history_fixture() -> serde_json::Value {
        serde_json::json!([
            {"values": {}, "next": [],
             "checkpoint": {"thread_id": "t1", "checkpoint_ns": "",
                            "checkpoint_id": "c2"},
             "metadata": {"step": 2, "source": "loop", "run_id": "r2"},
             "created_at": "2026-01-01T00:02:00Z",
             "tasks": []},
            {"values": {}, "next": ["nurse"],
             "checkpoint": {"thread_id": "t1", "checkpoint_ns": "",
                            "checkpoint_id": "c1"},
             "metadata": {"step": 1, "source": "loop", "run_id": "r1"},
             "created_at": "2026-01-01T00:01:00Z",
             "tasks": [{"id": "y", "name": "nurse", "error": "boom", "result": null}]},
            {"values": {}, "next": ["router"],
             "checkpoint": {"thread_id": "t1", "checkpoint_ns": "",
                            "checkpoint_id": "c0"},
             "metadata": {"step": 0, "source": "loop", "run_id": "r1"},
             "created_at": "2026-01-01T00:00:00Z",
             "tasks": [{"id": "x", "name": "router", "result": {"route": "nurse"}}]}
        ])
    }

    #[test]
    fn list_teams_posts_to_assistants_search_with_empty_body() {
        let fake = Fake::ok(assistant_fixture());
        let teams = list_teams(&fake).expect("list_teams should parse fixture");
        assert_eq!(fake.seen.borrow().len(), 1);
        let (path, body) = &fake.seen.borrow()[0];
        assert_eq!(path, ASSISTANTS_SEARCH_PATH);
        assert_eq!(*body, serde_json::json!({}));
        assert_eq!(teams.len(), 2);
        assert_eq!(teams[0].assistant_id, "a1");
        assert_eq!(teams[0].graph_id, "triage");
        assert_eq!(teams[0].name.as_deref(), Some("triage-team"));
        assert_eq!(teams[1].name, None);
    }

    #[test]
    fn list_teams_errors_on_missing_assistant_id() {
        let fake = Fake::ok(serde_json::json!([{"graph_id": "triage"}]));
        assert!(list_teams(&fake).is_err());
    }

    #[test]
    fn list_teams_propagates_transport_errors() {
        let fake = Fake::failing("server down");
        let err = format!("{:?}", list_teams(&fake).expect_err("should fail"));
        assert!(err.contains("server down"), "got: {err}");
    }

    #[test]
    fn fetch_team_runs_sends_limit_offset_and_metadata_filter() {
        let fake = Fake::ok(threads_fixture());
        let query = TeamRunsQuery {
            limit: 5,
            offset: 10,
            assistant_id: Some("a1".to_string()),
        };
        let runs = fetch_team_runs(&fake, &query).expect("should parse");
        let (path, body) = &fake.seen.borrow()[0];
        assert_eq!(path, THREADS_SEARCH_PATH);
        assert_eq!(body["limit"], 5);
        assert_eq!(body["offset"], 10);
        assert_eq!(body["metadata"]["assistant_id"], "a1");
        assert_eq!(runs.len(), 2);
        assert_eq!(runs[0].thread_id, "t1");
        assert_eq!(runs[0].assistant_id.as_deref(), Some("a1"));
        assert_eq!(runs[0].status.as_deref(), Some("idle"));
        assert_eq!(runs[1].assistant_id, None);
    }

    #[test]
    fn fetch_team_runs_omits_metadata_when_no_team_filter() {
        let fake = Fake::ok(serde_json::json!([]));
        let runs = fetch_team_runs(&fake, &TeamRunsQuery::new(10)).expect("ok");
        assert!(runs.is_empty());
        let (_, body) = &fake.seen.borrow()[0];
        assert!(
            body.get("metadata").is_none(),
            "no metadata filter expected, got: {body}"
        );
    }

    #[test]
    fn fetch_team_runs_errors_on_missing_thread_id() {
        let fake = Fake::ok(serde_json::json!([{"status": "idle"}]));
        assert!(fetch_team_runs(&fake, &TeamRunsQuery::new(10)).is_err());
    }

    #[test]
    fn fetch_run_logs_hits_thread_history_path() {
        let fake = Fake::ok(history_fixture());
        let logs = fetch_run_logs(&fake, "t1", &RunLogsQuery::new(50)).expect("parse");
        let (path, body) = &fake.seen.borrow()[0];
        assert_eq!(path, "/threads/t1/history");
        assert_eq!(body["limit"], 50);
        assert_eq!(logs.thread_id, "t1");
    }

    #[test]
    fn fetch_run_logs_rejects_empty_thread_id_without_request() {
        let fake = Fake::ok(history_fixture());
        assert!(fetch_run_logs(&fake, "", &RunLogsQuery::new(10)).is_err());
        assert!(fake.seen.borrow().is_empty());
    }

    #[test]
    fn fetch_run_logs_expands_tasks_to_per_node_events() {
        let fake = Fake::ok(history_fixture());
        let logs = fetch_run_logs(&fake, "t1", &RunLogsQuery::new(50)).expect("parse");
        // c2 is the final checkpoint (no tasks) -> no event; c1 -> nurse error; c0 -> router.
        assert_eq!(logs.events.len(), 2);
        assert_eq!(logs.events[0].node, "nurse");
        assert_eq!(logs.events[0].error.as_deref(), Some("boom"));
        assert_eq!(logs.events[0].writes, serde_json::Value::Null);
        assert_eq!(logs.events[1].node, "router");
        assert_eq!(logs.events[1].writes, serde_json::json!({"route": "nurse"}));
        assert_eq!(logs.events[1].step, Some(0));
        assert_eq!(logs.events[1].checkpoint_id.as_deref(), Some("c0"));
        assert_eq!(logs.events[1].error, None);
    }

    #[test]
    fn fetch_run_logs_falls_back_to_legacy_metadata_writes() {
        let fake = Fake::ok(serde_json::json!([
            {"checkpoint": {"checkpoint_id": "c1"},
             "metadata": {"step": 1, "writes": {"router": {"route": "nurse"}}},
             "tasks": []}
        ]));
        let logs = fetch_run_logs(&fake, "t1", &RunLogsQuery::new(10)).expect("parse");
        assert_eq!(logs.events.len(), 1);
        assert_eq!(logs.events[0].node, "router");
        assert_eq!(logs.events[0].writes, serde_json::json!({"route": "nurse"}));
    }

    #[test]
    fn fetch_run_logs_reads_a_real_langgraph_history() {
        // Captured from langgraph-api 0.16.0 by eval/harness/spikes/fork_recipe.py.
        let raw: serde_json::Value = serde_json::from_str(include_str!(
            "../../../eval/harness/fixtures/vendor_brief_two_cause_history.json"
        ))
        .expect("fixture is JSON");
        let logs = fetch_run_logs(&Fake::ok(raw), "t1", &RunLogsQuery::new(100)).expect("parse");
        let nodes: Vec<&str> = logs.events.iter().map(|e| e.node.as_str()).collect();
        assert_eq!(
            nodes,
            [
                "reviewer",
                "writer",
                "extractor",
                "retriever",
                "router",
                "__start__"
            ]
        );
        assert_eq!(
            logs.events[2].writes["certifications"],
            serde_json::json!(["SOC 2"])
        );
        assert!(logs.events.iter().all(|e| e.error.is_none()));
    }

    #[test]
    fn fetch_run_logs_filters_by_run_id() {
        let fake = Fake::ok(history_fixture());
        let query = RunLogsQuery {
            limit: 50,
            run_id: Some("r1".to_string()),
        };
        let logs = fetch_run_logs(&fake, "t1", &query).expect("parse");
        assert_eq!(logs.events.len(), 2);
        assert!(
            logs.events
                .iter()
                .all(|e| e.run_id.as_deref() == Some("r1"))
        );
    }

    #[test]
    fn fetch_run_logs_empty_history_yields_no_events() {
        let fake = Fake::ok(serde_json::json!([]));
        let logs = fetch_run_logs(&fake, "t1", &RunLogsQuery::new(10)).expect("parse");
        assert!(logs.events.is_empty());
    }

    /// Every agent task becomes one event, and the event's write is that task's `result`.
    /// Nothing else becomes an event. `parse_steps` then replays those same nodes oldest first.
    fn assert_history_is_one_to_one(history: &serde_json::Value) {
        let logs = fetch_run_logs(
            &Fake::ok(history.clone()),
            "public",
            &RunLogsQuery::new(10_000),
        )
        .expect("parse");
        let snaps = history.as_array().expect("history array");
        assert!(
            snaps[0]["tasks"].as_array().expect("tasks").is_empty(),
            "the newest snapshot is the terminal one"
        );
        let mut expected = Vec::new();
        for snap in snaps {
            let tasks = snap["tasks"].as_array().expect("tasks");
            if tasks.is_empty() {
                continue;
            }
            let step = snap
                .pointer("/metadata/step")
                .and_then(serde_json::Value::as_i64);
            let run_id = snap
                .pointer("/metadata/run_id")
                .and_then(serde_json::Value::as_str)
                .map(str::to_string);
            let checkpoint_id = snap
                .pointer("/checkpoint/checkpoint_id")
                .and_then(serde_json::Value::as_str)
                .map(str::to_string);
            for task in tasks {
                expected.push((
                    task["name"].as_str().expect("name").to_string(),
                    task["result"].clone(),
                    step,
                    run_id.clone(),
                    checkpoint_id.clone(),
                ));
            }
        }
        assert!(
            expected.len() >= 2,
            "a kept trace has at least two agent turns"
        );
        assert_eq!(
            logs.events.len(),
            expected.len(),
            "one event per agent task"
        );
        for (event, (name, result, step, run_id, checkpoint_id)) in
            logs.events.iter().zip(expected.iter())
        {
            assert_eq!(event.node, *name);
            assert_eq!(&event.writes, result, "the event write is the task result");
            assert_eq!(event.step, *step);
            assert_eq!(&event.run_id, run_id);
            assert_eq!(&event.checkpoint_id, checkpoint_id);
            assert!(event.error.is_none());
        }
        let distinct: std::collections::BTreeSet<&str> =
            expected.iter().map(|(name, ..)| name.as_str()).collect();
        assert!(distinct.len() >= 2);
        for banned in ["User", "System", "user", "human"] {
            assert!(!distinct.contains(banned));
        }
        let steps = crate::steps::parse_steps("public", history, None).expect("steps");
        let replayed: Vec<&str> = steps.steps.iter().map(|step| step.node.as_str()).collect();
        let conversation: Vec<&str> = expected
            .iter()
            .rev()
            .map(|(name, ..)| name.as_str())
            .collect();
        assert_eq!(replayed, conversation);
    }

    #[test]
    fn fetch_run_logs_reads_converted_public_traces() {
        let raw =
            include_str!("../../../python/sherlock/tests/fixtures/public_traces/histories.jsonl");
        let mut seen = 0usize;
        for line in raw.lines().filter(|line| !line.trim().is_empty()) {
            let record: serde_json::Value = serde_json::from_str(line).expect("fixture record");
            assert_history_is_one_to_one(record.get("history").expect("history"));
            seen += 1;
        }
        assert_eq!(seen, 5);
    }

    /// One converted trace per framework from the generated corpus, when that file is on disk.
    #[test]
    #[ignore = "reads the gitignored docs/eval/public_traces/cases.jsonl"]
    fn fetch_run_logs_matches_a_subset_of_the_ingested_corpus() {
        let path = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../../docs/eval/public_traces/cases.jsonl");
        let file =
            std::fs::File::open(&path).unwrap_or_else(|_| panic!("missing {}", path.display()));
        let reader = std::io::BufReader::new(file);
        let mut want = [
            "agentverse",
            "dylan",
            "llm_debate",
            "macnet",
            "smoagents",
            "magentic_one",
            "magentic-one",
            "debate",
            "metagpt",
            "mathchat",
        ]
        .into_iter()
        .collect::<std::collections::BTreeSet<_>>();
        for line in std::io::BufRead::lines(reader) {
            let line = line.expect("read");
            if line.trim().is_empty() {
                continue;
            }
            let record: serde_json::Value = serde_json::from_str(&line).expect("record");
            let framework = record["framework"].as_str().unwrap_or("");
            if !want.remove(framework) {
                continue;
            }
            assert_history_is_one_to_one(record.get("history").expect("history"));
            if want.is_empty() {
                break;
            }
        }
        assert!(want.is_empty(), "missing frameworks: {want:?}");
    }
}
