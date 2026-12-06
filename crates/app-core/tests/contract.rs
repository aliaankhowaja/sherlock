//! The Rust half of the Python/Rust contract (docs/internal/notes/python-rust-contract.md).
//! Reads the same `contract/samples/` files the Python tests validate against the schemas.

use app_core::diagnosis::parse_artifact;
use app_core::jobs::Job;
use app_core::runner::Pick;
use std::path::PathBuf;

fn samples() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../contract/samples")
}

fn read(name: &str) -> String {
    std::fs::read_to_string(samples().join(name)).unwrap_or_else(|e| panic!("{name}: {e}"))
}

#[test]
fn every_diagnosis_sample_parses_with_the_real_reader() {
    let mut seen = Vec::new();
    for entry in std::fs::read_dir(samples()).unwrap() {
        let name = entry.unwrap().file_name().into_string().unwrap();
        if !name.starts_with("diagnosis-") {
            continue;
        }
        let d = parse_artifact(&read(&name)).unwrap_or_else(|e| panic!("{name}: {e}"));
        match d.summary.status.as_str() {
            "found" => assert!(!d.summary.minimal_sets.is_empty(), "{name}"),
            _ => assert!(d.summary.minimal_sets.is_empty(), "{name}"),
        }
        assert!(!d.nodes.is_empty(), "{name}");
        seen.push(name);
    }
    assert!(seen.len() >= 3, "found only {seen:?}");
}

#[test]
fn every_progress_event_sample_is_taken_as_an_event_by_the_job_board() {
    let events: Vec<serde_json::Value> =
        serde_json::from_str(&read("progress-events.json")).unwrap();
    let pick = Pick {
        graph_id: "g".into(),
        failed: "f".into(),
        good: "g".into(),
    };
    let mut job = Job::new(1, &pick, "sherlock-rec diagnose".into(), 0);
    for e in &events {
        job.on_line(&e.to_string(), 10);
    }
    assert_eq!(job.events.len(), events.len());
    assert!(job.log.is_empty());
    assert_eq!(job.events.last().unwrap()["event"], "done");
}

#[test]
fn the_calls_sample_has_what_the_endpoint_checks_and_the_ui_reads() {
    let calls: serde_json::Value = serde_json::from_str(&read("calls.json")).unwrap();
    assert_eq!(calls["schema"], 1);
    let step = &calls["steps"][0];
    assert_eq!(step["node"], "narrative_llm");
    assert_eq!(step["checkpoint_step"], step["step"].as_i64().unwrap() - 1);
    assert_eq!(step["calls"][0]["llm"]["model"], "stub-1");
    assert!(step["setup"]["code"]["source_hash"].is_string());
    assert_eq!(step["diff"]["prompt_changed"], false);
    assert!(calls["nodes"]["extract_crm"]["code"]["lines"].is_array());
}
