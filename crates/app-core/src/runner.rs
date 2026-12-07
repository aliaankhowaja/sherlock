//! What the web app may start, decided here and nowhere else. Pure apart from file-existence checks:
//! no process is spawned in `app-core`.
//!
//! A diagnosis started from the browser runs one fixed argv of `sherlock-rec diagnose` (no shell, no
//! free-form arguments). The run ids must be runs of the chosen team that the LangGraph server lists,
//! and never Sherlock's own trial forks. The project directory says where the recording and the
//! team's check live:
//!
//! - `<project>/.sherlock/cassette.db` — the recording the replay server serves
//! - the check Z, the first that exists of `<project>/checks/<graph_id>.yaml`,
//!   `<project>/checks/sherlock.yaml`, `<project>/sherlock.yaml`
//! - optional node map, the first that exists of `<project>/checks/<graph_id>.node-map.{json,yaml,yml}`,
//!   `<project>/checks/node-map.{json,yaml,yml}`, `<project>/node-map.{json,yaml,yml}`

use crate::ingestion::{Team, TeamRun};
use std::path::PathBuf;

/// Where a diagnosis started from the browser reads and writes. Fixed at `serve` startup.
#[derive(Debug, Clone)]
pub struct Project {
    pub dir: PathBuf,
    /// The `sherlock-rec` program (a path, or a name found on `PATH`).
    pub program: String,
    pub langgraph_url: String,
    pub sherlock_dir: PathBuf,
}

/// A validated choice of failed run and known-good run of one team.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Pick {
    pub graph_id: String,
    pub failed: String,
    pub good: String,
}

/// How `diagnose` restores a node (`--operator`): `auto` (the engine's default: the run context, then a swap when no
/// setting differs), through the run context, or by swapping
/// in its output from the passing run.
pub const OPERATORS: [&str; 3] = ["auto", "context", "output"];

/// Longest free text the intake endpoint accepts.
pub const INTAKE_TEXT_MAX: usize = 2000;

/// A LangGraph-style id: letters, digits, `-`, `_`, `.`; at most 64 chars; no leading `.` or `-`.
pub fn id_ok(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
        && !id.starts_with('.')
        && !id.starts_with('-')
}

fn is_trial(run: &TeamRun) -> bool {
    run.metadata.get("sherlock_fork_of").is_some()
}

/// Accept only ids the server listed for this team. `runs` are that team's runs.
pub fn validate_pick(
    teams: &[Team],
    runs: &[TeamRun],
    assistant_id: &str,
    failed: &str,
    good: &str,
) -> Result<Pick, String> {
    for (what, id) in [
        ("team", assistant_id),
        ("failed run", failed),
        ("known-good run", good),
    ] {
        if !id_ok(id) {
            return Err(format!("the {what} id is not a valid id"));
        }
    }
    let team = teams
        .iter()
        .find(|t| t.assistant_id == assistant_id)
        .ok_or("the server lists no such team")?;
    if !id_ok(&team.graph_id) {
        return Err("the team's graph id cannot name a check file".into());
    }
    if failed == good {
        return Err("the failed run and the known-good run must be different runs".into());
    }
    for (what, id) in [("failed run", failed), ("known-good run", good)] {
        let run = runs
            .iter()
            .find(|r| r.thread_id == id)
            .ok_or_else(|| format!("the {what} is not a run of this team on the server"))?;
        if is_trial(run) {
            return Err(format!("the {what} is one of Sherlock's own trial runs"));
        }
    }
    Ok(Pick {
        graph_id: team.graph_id.clone(),
        failed: failed.to_string(),
        good: good.to_string(),
    })
}

fn path_str(p: &std::path::Path) -> String {
    p.display().to_string()
}

impl Project {
    /// Find the project next to a `--sherlock-dir`: the live demo's `<dir>/lab`, else the directory
    /// that holds `<dir>` when `<dir>` is a project's `.sherlock`. The one with a recording wins.
    pub fn discover(sherlock_dir: &std::path::Path) -> Option<PathBuf> {
        let has_recording = |p: &std::path::Path| p.join(".sherlock").join("cassette.db").is_file();
        let lab = sherlock_dir.join("lab");
        if has_recording(&lab) {
            return Some(lab);
        }
        let abs = std::path::absolute(sherlock_dir).ok()?;
        abs.parent()
            .filter(|p| has_recording(p))
            .map(std::path::Path::to_path_buf)
    }

    pub fn cassette(&self) -> PathBuf {
        self.dir.join(".sherlock").join("cassette.db")
    }

    pub fn check_file(&self, graph_id: &str) -> Option<PathBuf> {
        let checks = self.dir.join("checks");
        [
            checks.join(format!("{graph_id}.yaml")),
            checks.join("sherlock.yaml"),
            self.dir.join("sherlock.yaml"),
        ]
        .into_iter()
        .find(|p| p.is_file())
    }

    /// The node map, found like the check: the team's own file first, then a shared one in `checks/`,
    /// then in the project folder. The
    /// engine reads YAML or JSON from either extension.
    pub fn node_map_file(&self, graph_id: &str) -> Option<PathBuf> {
        let checks = self.dir.join("checks");
        let exts = ["json", "yaml", "yml"];
        let own = exts
            .iter()
            .map(|e| checks.join(format!("{graph_id}.node-map.{e}")));
        let shared = [checks.clone(), self.dir.clone()]
            .into_iter()
            .flat_map(|d| exts.map(|e| d.join(format!("node-map.{e}"))));
        own.chain(shared).find(|p| p.is_file())
    }

    /// What is missing before this team can be diagnosed from the browser, in plain words.
    pub fn problems(&self, graph_id: &str) -> Vec<String> {
        let mut out = Vec::new();
        if !self.cassette().is_file() {
            out.push(format!(
                "no recording at {} (record the team with `sherlock-rec run`, then serve it with `sherlock-rec run --replay`)",
                path_str(&self.cassette())
            ));
        }
        if self.check_file(graph_id).is_none() {
            out.push(format!(
                "no check for {graph_id}: add {} or {}",
                path_str(&self.dir.join("checks").join(format!("{graph_id}.yaml"))),
                path_str(&self.dir.join("sherlock.yaml"))
            ));
        }
        out
    }

    /// The one command the server may run for this pick. Program first; no shell involved.
    pub fn diagnose_argv(
        &self,
        pick: &Pick,
        operator: Option<&str>,
    ) -> Result<Vec<String>, String> {
        self.diagnose_argv_with(
            &pick.graph_id,
            &pick.failed,
            &["--good-run", &pick.good],
            operator,
        )
    }

    /// Like `diagnose_argv`, but the engine looks for a passing run of the same input itself
    /// (`--discover-good`): choosing the reference run is a diagnosis decision, so it is Python's.
    pub fn diagnose_argv_discovering(
        &self,
        graph_id: &str,
        failed: &str,
        operator: Option<&str>,
    ) -> Result<Vec<String>, String> {
        self.diagnose_argv_with(graph_id, failed, &["--discover-good"], operator)
    }

    fn diagnose_argv_with(
        &self,
        graph_id: &str,
        failed: &str,
        good: &[&str],
        operator: Option<&str>,
    ) -> Result<Vec<String>, String> {
        if let Some(op) = operator.filter(|op| !OPERATORS.contains(op)) {
            return Err(format!(
                "unknown operator `{op}`: use auto, context or output"
            ));
        }
        let check = self
            .check_file(graph_id)
            .ok_or_else(|| format!("no check for {graph_id}"))?;
        let mut argv: Vec<String> = [
            self.program.as_str(),
            "diagnose",
            "--progress",
            "--thread-id",
            failed,
            "--url",
            &self.langgraph_url,
            "--cassette",
            &path_str(&self.cassette()),
            "-c",
            &path_str(&check),
            "--out",
            &path_str(&self.sherlock_dir),
        ]
        .iter()
        .map(|s| s.to_string())
        .collect();
        argv.splice(5..5, good.iter().map(|s| s.to_string()));
        if let Some(map) = self.node_map_file(graph_id) {
            argv.extend(["--node-map".to_string(), path_str(&map)]);
        }
        if let Some(op) = operator {
            argv.extend(["--operator".to_string(), op.to_string()]);
        }
        Ok(argv)
    }

    /// `sherlock-rec intake` for one failed run (the "Wrong" button): what the answer should have
    /// been, and a note. Free text is one argv element each, never parsed by a shell.
    pub fn intake_argv(
        &self,
        thread_id: &str,
        expected: Option<&str>,
        note: Option<&str>,
    ) -> Result<Vec<String>, String> {
        if !id_ok(thread_id) {
            return Err(format!("`{thread_id}` is not a valid id"));
        }
        let mut argv: Vec<String> = [
            self.program.as_str(),
            "intake",
            "--thread-id",
            thread_id,
            "--dir",
            &path_str(&self.sherlock_dir),
        ]
        .iter()
        .map(|s| s.to_string())
        .collect();
        for (flag, text) in [("--expected", expected), ("--note", note)] {
            if let Some(t) = text.filter(|t| !t.is_empty()) {
                if t.len() > INTAKE_TEXT_MAX {
                    return Err(format!(
                        "{} is too long (max {INTAKE_TEXT_MAX} bytes)",
                        &flag[2..]
                    ));
                }
                argv.extend([flag.to_string(), t.to_string()]);
            }
        }
        Ok(argv)
    }

    /// `sherlock-rec calls` for one run: its recorded calls per node, and, with `against`, what changed
    /// since that (known-good) run. Prints JSON (`contract/calls.schema.json`).
    pub fn calls_argv(
        &self,
        thread_id: &str,
        against: Option<&str>,
    ) -> Result<Vec<String>, String> {
        for id in std::iter::once(thread_id).chain(against) {
            if !id_ok(id) {
                return Err(format!("not a valid thread id: {id}"));
            }
        }
        let mut argv: Vec<String> = [
            self.program.as_str(),
            "calls",
            "--thread-id",
            thread_id,
            "--cassette",
            &path_str(&self.cassette()),
        ]
        .iter()
        .map(|s| s.to_string())
        .collect();
        if let Some(id) = against {
            argv.extend(["--against".to_string(), id.to_string()]);
        }
        Ok(argv)
    }

    /// `sherlock-rec test` over the project's tests file (or `inputs`), with progress lines on stderr.
    pub fn test_argv(
        &self,
        inputs: &std::path::Path,
        graph: Option<&str>,
    ) -> Result<Vec<String>, String> {
        if !inputs.is_file() {
            return Err(format!("no tests file at {}", path_str(inputs)));
        }
        let mut argv: Vec<String> = [
            self.program.as_str(),
            "test",
            "--inputs",
            &path_str(inputs),
            "--project",
            &path_str(&self.dir),
            "--progress",
        ]
        .iter()
        .map(|s| s.to_string())
        .collect();
        if let Some(g) = graph {
            if !id_ok(g) {
                return Err(format!("`{g}` is not a valid graph name"));
            }
            argv.extend(["--graph".to_string(), g.to_string()]);
        }
        Ok(argv)
    }

    /// `sherlock-rec accept`: write the outputs of `session` back as `expected` (all tests, or `ids`).
    pub fn accept_argv(
        &self,
        session: &str,
        ids: &[String],
        inputs: &std::path::Path,
    ) -> Result<Vec<String>, String> {
        for id in std::iter::once(session).chain(ids.iter().map(String::as_str)) {
            if !id_ok(id) {
                return Err(format!("`{id}` is not a valid id"));
            }
        }
        let mut argv: Vec<String> = [
            self.program.as_str(),
            "accept",
            "--session",
            session,
            "--inputs",
            &path_str(inputs),
        ]
        .iter()
        .map(|s| s.to_string())
        .collect();
        if !ids.is_empty() {
            argv.extend(["--ids".to_string(), ids.join(",")]);
        }
        Ok(argv)
    }

    /// `sherlock-rec rules`: the check's rules as JSON, for the project's check or `graph_id`'s own.
    pub fn rules_argv(&self, graph_id: Option<&str>) -> Result<Vec<String>, String> {
        let mut argv = vec![
            self.program.clone(),
            "rules".into(),
            "--project".into(),
            path_str(&self.dir),
        ];
        if let Some(g) = graph_id {
            if !id_ok(g) {
                return Err(format!("`{g}` is not a valid graph name"));
            }
            let check = self
                .check_file(g)
                .ok_or_else(|| format!("no check for {g}"))?;
            argv.extend(["-c".to_string(), path_str(&check)]);
        }
        Ok(argv)
    }

    /// `sherlock-rec prune`: delete recorded sessions and runs older than `days` (or only count them).
    /// `force` deletes runs whose baseline status is unknown, which the engine refuses otherwise.
    pub fn prune_argv(&self, days: u32, dry_run: bool, force: bool) -> Vec<String> {
        let mut argv = vec![
            self.program.clone(),
            "prune".into(),
            "--older-than-days".into(),
            days.to_string(),
            "--project".into(),
            path_str(&self.dir),
        ];
        if dry_run {
            argv.push("--dry-run".into());
        }
        if force {
            argv.push("--force".into());
        }
        argv
    }

    /// `sherlock-rec outcomes` for one team: which of its newest `limit` runs pass or fail the check,
    /// or only `thread_id` (any age) when given.
    pub fn outcomes_argv(
        &self,
        graph_id: &str,
        limit: u32,
        thread_id: Option<&str>,
    ) -> Result<Vec<String>, String> {
        if !id_ok(graph_id) {
            return Err("the team's graph id cannot name a check file".into());
        }
        let check = self
            .check_file(graph_id)
            .ok_or_else(|| format!("no check for {graph_id}"))?;
        let mut argv: Vec<String> = [
            self.program.as_str(),
            "outcomes",
            "--graph-id",
            graph_id,
            "-c",
            &path_str(&check),
            "--url",
            &self.langgraph_url,
            "--limit",
            &limit.to_string(),
        ]
        .iter()
        .map(|s| s.to_string())
        .collect();
        if let Some(id) = thread_id {
            argv.extend(["--thread-id".to_string(), id.to_string()]);
        }
        Ok(argv)
    }
}

/// The argv as one line a person can paste into a terminal (quoted where needed).
pub fn display_command(argv: &[String]) -> String {
    argv.iter()
        .map(|a| {
            if !a.is_empty()
                && a.chars().all(|c| {
                    c.is_ascii_alphanumeric()
                        || matches!(c, '-' | '_' | '.' | '/' | ':' | '=' | ',')
                })
            {
                a.clone()
            } else {
                format!("\"{}\"", a.replace('"', "\\\""))
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}
