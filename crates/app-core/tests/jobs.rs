//! A diagnosis job as the page sees it: events from `--progress`, log lines, and the end state.

use app_core::jobs::{Board, Job, JobState};
use app_core::runner::Pick;

fn job() -> Job {
    let pick = Pick {
        graph_id: "order_desk".into(),
        failed: "f".into(),
        good: "g".into(),
    };
    Job::new(1, &pick, "sherlock-rec diagnose ...".into(), 1000)
}

#[test]
fn json_lines_become_events_and_other_lines_the_log() {
    let mut j = job();
    j.on_line(r#"{"event": "start", "thread_id": "f"}"#, 1200);
    j.on_line("sherlock-rec: something plain", 1300);
    j.on_line(r#"{"no_event": 1}"#, 1300);
    j.on_line("   ", 1300);
    assert_eq!(j.events.len(), 1);
    assert_eq!(j.events[0]["event"], "start");
    assert_eq!(j.events[0]["at_ms"], 200);
    assert_eq!(
        j.log,
        ["sherlock-rec: something plain", r#"{"no_event": 1}"#]
    );
    assert_eq!(j.state, JobState::Running);
}

#[test]
fn found_or_cannot_say_with_a_done_event_is_done() {
    for code in [0, 75] {
        let mut j = job();
        j.on_line(r#"{"event": "done", "status": "found"}"#, 1100);
        j.finish(Some(code), 2000);
        assert_eq!(j.state, JobState::Done, "{code}");
        assert_eq!(j.finished_ms, Some(2000));
    }
}

#[test]
fn an_error_exit_is_failed_with_the_last_log_line_as_the_reason() {
    let mut j = job();
    j.on_line("sherlock-rec: no replay session on this cassette", 1100);
    j.finish(Some(2), 2000);
    assert_eq!(j.state, JobState::Failed);
    assert_eq!(
        j.error.as_deref(),
        Some("no replay session on this cassette")
    );
}

#[test]
fn a_clean_exit_without_a_done_event_is_not_trusted() {
    let mut j = job();
    j.finish(Some(0), 2000);
    assert_eq!(j.state, JobState::Failed);
    assert!(j.error.as_deref().unwrap().contains("code 0"));
    let mut k = job();
    k.finish(None, 2000);
    assert!(k.error.as_deref().unwrap().contains("stopped"));
}

#[test]
fn a_process_that_cannot_start_says_why() {
    let mut j = job();
    j.failed_to_start("program not found".into(), 1001);
    assert_eq!(j.state, JobState::Failed);
    assert_eq!(j.error.as_deref(), Some("program not found"));
}

#[test]
fn a_finished_verdict_names_its_artifact_and_a_failure_does_not() {
    let mut ok = job();
    ok.on_line(r#"{"event": "done", "status": "found"}"#, 1100);
    ok.finish(Some(0), 1200);
    assert_eq!(ok.artifact_id.as_deref(), Some("f"));
    let mut bad = job();
    bad.finish(Some(2), 1200);
    assert_eq!(bad.artifact_id, None);
}

#[test]
fn the_board_runs_one_job_at_a_time_and_numbers_them() {
    let pick = Pick {
        graph_id: "order_desk".into(),
        failed: "f".into(),
        good: "g".into(),
    };
    let mut board = Board::default();
    let first = board.start(&pick, "cmd".into(), 0).unwrap();
    assert_eq!(first, 1);
    let busy = board.start(&pick, "cmd".into(), 1).unwrap_err();
    assert!(busy.contains("already running"));
    board.get_mut(first).unwrap().finish(None, 2);
    let second = board.start(&pick, "cmd".into(), 3).unwrap();
    assert_eq!(second, 2);
    assert!(board.get(first).is_some() && board.get(99).is_none());
    assert_eq!(board.running(), Some(2));
}

#[test]
fn a_test_job_is_done_when_the_engine_printed_its_result_even_if_some_tests_failed() {
    let mut board = Board::default();
    let id = board.start_test("sherlock-rec test ...".into(), 0).unwrap();
    assert!(
        board
            .start_test("again".into(), 1)
            .unwrap_err()
            .contains("already running")
    );
    let j = board.get_mut(id).unwrap();
    assert_eq!(j.kind, "test");
    j.on_line(r#"{"event": "test", "id": "a", "outcome": "fail"}"#, 5);
    j.finish_test(
        Some(100),
        9,
        r#"{"session": "s1", "results": [{"id": "a"}]}"#,
    );
    assert_eq!((j.state, j.exit_code), (JobState::Done, Some(100)));
    assert_eq!(j.result.as_ref().unwrap()["session"], "s1");
    assert_eq!(j.events[0]["id"], "a");

    let id = board
        .start_test("sherlock-rec test ...".into(), 10)
        .unwrap();
    let j = board.get_mut(id).unwrap();
    j.on_line("sherlock-rec: no such graph", 11);
    j.finish_test(Some(1), 12, "");
    assert_eq!(j.state, JobState::Failed);
    assert_eq!(j.error.as_deref(), Some("no such graph"));
    assert!(j.result.is_none());
}

#[test]
fn a_test_job_is_done_when_one_test_errored_and_the_engine_still_printed_its_result() {
    let mut j = Job::new_test(1, "sherlock-rec test ...".into(), 0);
    j.finish_test(
        Some(1),
        9,
        r#"{"session": "s1", "results": [{"id": "a", "outcome": "pass"}, {"id": "b", "outcome": "error"}]}"#,
    );
    assert_eq!((j.state, j.exit_code), (JobState::Done, Some(1)));
    assert_eq!(j.result.as_ref().unwrap()["session"], "s1");
}

#[test]
fn a_test_jobs_node_events_are_kept_whole_with_their_fields() {
    let mut j = Job::new_test(1, "sherlock-rec test ...".into(), 1000);
    j.on_line(
        r#"{"event":"node","index":2,"total":5,"id":"a","thread_id":"t","node":"router"}"#,
        1050,
    );
    j.on_line(
        r#"{"event":"test","index":2,"total":5,"id":"a","outcome":"pass"}"#,
        1100,
    );
    let kinds: Vec<_> = j
        .events
        .iter()
        .map(|e| e["event"].as_str().unwrap())
        .collect();
    assert_eq!(kinds, ["node", "test"]);
    assert_eq!(j.events[0]["node"], "router");
    assert_eq!(
        (&j.events[0]["index"], &j.events[0]["total"]),
        (&2.into(), &5.into())
    );
    assert_eq!(j.events[0]["at_ms"], 50);
    assert!(j.log.is_empty());
}
