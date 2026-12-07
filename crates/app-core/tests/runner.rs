//! What the web app may start: validated picks and the fixed `sherlock-rec` argv.

use app_core::ingestion::{Team, TeamRun};
use app_core::runner::{Pick, Project, display_command, validate_pick};
use serde_json::json;
use std::path::PathBuf;

fn teams() -> Vec<Team> {
    vec![Team {
        assistant_id: "a-1".into(),
        graph_id: "order_desk".into(),
        name: None,
    }]
}

fn run(id: &str, meta: serde_json::Value) -> TeamRun {
    TeamRun {
        thread_id: id.into(),
        status: Some("idle".into()),
        assistant_id: Some("a-1".into()),
        created_at: None,
        metadata: meta,
    }
}

fn runs() -> Vec<TeamRun> {
    vec![
        run("f-1", json!({})),
        run("g-1", json!({})),
        run("t-1", json!({"sherlock_fork_of": "f-1"})),
    ]
}

#[test]
fn a_pick_of_two_listed_runs_of_the_team_is_accepted() {
    let p = validate_pick(&teams(), &runs(), "a-1", "f-1", "g-1").unwrap();
    assert_eq!(
        p,
        Pick {
            graph_id: "order_desk".into(),
            failed: "f-1".into(),
            good: "g-1".into()
        }
    );
}

#[test]
fn bad_or_unknown_ids_are_rejected_before_anything_runs() {
    let t = teams();
    let r = runs();
    let rejects = [
        ("a-1", "f-1; rm -rf /", "g-1"),
        ("a-1", "--url=http://evil", "g-1"),
        ("a-1", "../../etc", "g-1"),
        ("a-1", "", "g-1"),
        ("a-2", "f-1", "g-1"),
        ("a-1", "nope", "g-1"),
        ("a-1", "f-1", "f-1"),
        ("a-1", "t-1", "g-1"),
        ("a-1", "f-1", "t-1"),
    ];
    for (team, failed, good) in rejects {
        assert!(
            validate_pick(&t, &r, team, failed, good).is_err(),
            "{team} {failed} {good}"
        );
    }
}

fn project(dir: &std::path::Path) -> Project {
    Project {
        dir: dir.to_path_buf(),
        program: "sherlock-rec".into(),
        langgraph_url: "http://127.0.0.1:2024".into(),
        sherlock_dir: PathBuf::from("out"),
    }
}

fn temp(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("sherlock-runner-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(d.join("checks")).unwrap();
    std::fs::create_dir_all(d.join(".sherlock")).unwrap();
    d
}

#[test]
fn argv_is_fixed_and_uses_the_team_check_and_node_map() {
    let d = temp("argv");
    std::fs::write(d.join("checks/order_desk.yaml"), "assert: []").unwrap();
    std::fs::write(d.join("checks/order_desk.node-map.json"), "{}").unwrap();
    let p = project(&d);
    let pick = validate_pick(&teams(), &runs(), "a-1", "f-1", "g-1").unwrap();
    let argv = p.diagnose_argv(&pick, None).unwrap();
    assert_eq!(
        argv[..5],
        [
            "sherlock-rec",
            "diagnose",
            "--progress",
            "--thread-id",
            "f-1"
        ]
    );
    assert_eq!(argv[5..7], ["--good-run", "g-1"]);
    let found = p
        .diagnose_argv_discovering("order_desk", "f-1", None)
        .unwrap();
    assert_eq!(found[5], "--discover-good");
    assert!(!found.contains(&"--good-run".to_string()));
    assert_eq!(found.len(), argv.len() - 1);
    let at = |flag: &str| argv[argv.iter().position(|a| a == flag).unwrap() + 1].clone();
    assert_eq!(at("--url"), "http://127.0.0.1:2024");
    assert!(at("-c").ends_with("order_desk.yaml"));
    assert!(at("--node-map").ends_with("order_desk.node-map.json"));
    assert!(at("--cassette").ends_with("cassette.db"));
    assert_eq!(at("--out"), "out");
    assert!(!argv.contains(&"--operator".to_string())); // absent: the engine's default stays
    let swap = p.diagnose_argv(&pick, Some("output")).unwrap();
    assert_eq!(swap[swap.len() - 2..], ["--operator", "output"]);
    let auto = p.diagnose_argv(&pick, Some("auto")).unwrap();
    assert_eq!(auto[auto.len() - 2..], ["--operator", "auto"]);
    assert!(p.diagnose_argv(&pick, Some("magic")).is_err());
    let o = p.outcomes_argv("order_desk", 200, None).unwrap();
    assert_eq!(
        o[..4],
        ["sherlock-rec", "outcomes", "--graph-id", "order_desk"]
    );
    assert_eq!(o[o.len() - 2..], ["--limit", "200"]);
    let one = p.outcomes_argv("order_desk", 200, Some("t-1")).unwrap();
    assert_eq!(one[one.len() - 2..], ["--thread-id", "t-1"]);
    assert!(p.outcomes_argv("../x", 200, None).is_err());
}

#[test]
fn the_calls_argv_names_the_run_the_cassette_and_the_run_to_compare_with() {
    let p = project(&temp("calls"));
    let c = p.calls_argv("t-1", None).unwrap();
    assert_eq!(
        c[..5],
        ["sherlock-rec", "calls", "--thread-id", "t-1", "--cassette"]
    );
    assert!(c[5].ends_with("cassette.db") && c.len() == 6);
    let d = p.calls_argv("t-1", Some("g-1")).unwrap();
    assert_eq!(d[d.len() - 2..], ["--against", "g-1"]);
    assert!(p.calls_argv("../x", None).is_err());
    assert!(p.calls_argv("t-1", Some("a b")).is_err());
}

#[test]
fn the_rules_argv_reads_the_project_check_or_the_graphs_own() {
    let d = temp("rules");
    std::fs::create_dir_all(d.join("checks")).unwrap();
    std::fs::write(d.join("checks/order_desk.yaml"), "output_key: a\n").unwrap();
    let p = project(&d);
    let all = p.rules_argv(None).unwrap();
    assert_eq!(all[..3], ["sherlock-rec", "rules", "--project"]);
    assert_eq!(all.len(), 4);
    let one = p.rules_argv(Some("order_desk")).unwrap();
    assert_eq!(one[one.len() - 2], "-c");
    assert!(one[one.len() - 1].ends_with("checks/order_desk.yaml"));
    assert!(p.rules_argv(Some("../x")).is_err());
    assert!(p.rules_argv(Some("nope")).unwrap_err().contains("no check"));
}

#[test]
fn the_prune_argv_names_the_age_the_project_and_a_dry_run() {
    let p = project(&temp("prune"));
    let real = p.prune_argv(30, false, false);
    assert_eq!(
        real[..4],
        ["sherlock-rec", "prune", "--older-than-days", "30"]
    );
    assert_eq!(real[4], "--project");
    assert_eq!(real.len(), 6);
    assert_eq!(p.prune_argv(7, true, false).last().unwrap(), "--dry-run");
    assert!(!real.contains(&"--force".to_string()));
    assert_eq!(p.prune_argv(30, false, true).last().unwrap(), "--force");
}

#[test]
fn a_shared_sherlock_yaml_is_the_fallback_and_missing_files_are_named() {
    let d = temp("fallback");
    let p = project(&d);
    let problems = p.problems("order_desk");
    assert_eq!(problems.len(), 2, "{problems:?}");
    assert!(
        problems[0].contains("no recording") && problems[1].contains("no check for order_desk")
    );
    std::fs::write(d.join("sherlock.yaml"), "assert: []").unwrap();
    std::fs::write(d.join(".sherlock/cassette.db"), "").unwrap();
    assert!(p.problems("order_desk").is_empty());
    assert!(
        p.check_file("order_desk")
            .unwrap()
            .ends_with("sherlock.yaml")
    );
    assert_eq!(p.node_map_file("order_desk"), None);
    std::fs::write(d.join("checks/sherlock.yaml"), "assert: []").unwrap();
    assert!(
        p.check_file("order_desk")
            .unwrap()
            .ends_with("checks/sherlock.yaml")
    );
}

#[test]
fn the_node_map_is_the_teams_own_else_a_shared_one_in_checks_else_the_project() {
    let d = temp("nodemap");
    let p = project(&d);
    assert_eq!(p.node_map_file("order_desk"), None);
    std::fs::write(d.join("node-map.json"), "{}").unwrap();
    assert!(
        p.node_map_file("order_desk")
            .unwrap()
            .ends_with("node-map.json")
    );
    std::fs::write(d.join("checks/node-map.yaml"), "a: b").unwrap();
    assert!(
        p.node_map_file("order_desk")
            .unwrap()
            .ends_with("checks/node-map.yaml")
    );
    std::fs::write(d.join("checks/order_desk.node-map.yml"), "a: b").unwrap();
    assert!(
        p.node_map_file("order_desk")
            .unwrap()
            .ends_with("order_desk.node-map.yml")
    );
    assert!(
        p.node_map_file("other")
            .unwrap()
            .ends_with("checks/node-map.yaml")
    );
}

#[test]
fn display_command_quotes_only_what_needs_it() {
    let argv: Vec<String> = [
        "sherlock-rec",
        "-c",
        "C:/My Project/x.yaml",
        "--url",
        "http://h:1",
    ]
    .iter()
    .map(|s| s.to_string())
    .collect();
    assert_eq!(
        display_command(&argv),
        "sherlock-rec -c \"C:/My Project/x.yaml\" --url http://h:1"
    );
}

#[test]
fn the_demo_lab_and_a_plain_project_are_discovered_from_the_sherlock_dir() {
    let demo = temp("discover-demo");
    std::fs::create_dir_all(demo.join("lab").join(".sherlock")).unwrap();
    std::fs::write(demo.join("lab").join(".sherlock").join("cassette.db"), b"").unwrap();
    assert_eq!(Project::discover(&demo), Some(demo.join("lab")));
    let plain = temp("discover-plain");
    std::fs::create_dir_all(plain.join(".sherlock")).unwrap();
    std::fs::write(plain.join(".sherlock").join("cassette.db"), b"").unwrap();
    assert_eq!(
        Project::discover(&plain.join(".sherlock")),
        Some(plain.clone())
    );
    assert_eq!(Project::discover(&temp("discover-none")), None);
}

#[test]
fn the_intake_argv_is_fixed_and_carries_free_text_as_single_arguments() {
    let p = Project {
        dir: PathBuf::from("/p"),
        program: "sherlock-rec".into(),
        langgraph_url: "http://x".into(),
        sherlock_dir: PathBuf::from("/out"),
    };
    let argv = p
        .intake_argv("f-1", Some("a; rm -rf /"), Some("wrong total"))
        .unwrap();
    assert_eq!(
        argv,
        [
            "sherlock-rec",
            "intake",
            "--thread-id",
            "f-1",
            "--dir",
            "/out",
            "--expected",
            "a; rm -rf /",
            "--note",
            "wrong total"
        ]
    );
    assert_eq!(p.intake_argv("f-1", None, None).unwrap().len(), 6);
    assert!(p.intake_argv("../x", None, None).is_err());
    assert!(p.intake_argv("f-1", Some(&"x".repeat(5000)), None).is_err());
}

#[test]
fn the_test_and_accept_argv_are_fixed_and_checked() {
    let dir = std::env::temp_dir().join(format!("sherlock-runner-test-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let inputs = dir.join("inputs.jsonl");
    let project = Project {
        dir: dir.clone(),
        program: "rec".into(),
        langgraph_url: "http://x".into(),
        sherlock_dir: dir.join(".sherlock"),
    };
    assert!(
        project
            .test_argv(&inputs, None)
            .unwrap_err()
            .contains("no tests file")
    );
    std::fs::write(&inputs, "").unwrap();
    let argv = project.test_argv(&inputs, Some("g")).unwrap();
    assert_eq!(argv[..3], ["rec", "test", "--inputs"]);
    assert_eq!(argv[argv.len() - 3..], ["--progress", "--graph", "g"]);
    assert!(project.test_argv(&inputs, Some("a b")).is_err());

    let argv = project
        .accept_argv("s-1", &["a".into(), "b".into()], &inputs)
        .unwrap();
    assert_eq!(argv[..4], ["rec", "accept", "--session", "s-1"]);
    assert_eq!(argv[argv.len() - 2..], ["--ids", "a,b"]);
    assert!(
        project
            .accept_argv("s-1", &["a,b".into()], &inputs)
            .is_err()
    );
}
