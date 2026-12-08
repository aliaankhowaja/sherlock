//! One job started from the web app (a diagnosis, or a test run), as the page sees it: the command, each progress event
//! `sherlock-rec diagnose --progress` printed (JSON lines on stderr), any plain log line, and how it ended.
//! Pure: the `api` crate feeds lines and the exit code in.

use serde::Serialize;
use serde_json::Value;

/// `sherlock-rec diagnose` exit codes: 0 found, 75 cannot say. Anything else is an error.
const EXIT_FOUND: i32 = 0;
const EXIT_ABSTAIN: i32 = 75;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum JobState {
    Running,
    /// Finished with a verdict (found or cannot say); the artifact was written.
    Done,
    /// Did not produce a verdict: an error, a crash, or a timeout.
    Failed,
}

#[derive(Debug, Clone, Serialize)]
pub struct Job {
    pub id: u64,
    /// `"diagnose"` or `"test"`. A test job has empty `graph_id`, `failed` and `good`.
    pub kind: &'static str,
    pub graph_id: String,
    pub failed: String,
    pub good: String,
    /// The exact command, for the copy-paste fallback and the record.
    pub command: String,
    pub state: JobState,
    /// Progress events in arrival order, each with `"event"`; `"at_ms"` is added on arrival.
    pub events: Vec<Value>,
    /// Non-JSON stderr lines (errors, the summary line).
    pub log: Vec<String>,
    pub exit_code: Option<i32>,
    /// Why it failed, in plain words.
    pub error: Option<String>,
    /// The diagnosis it wrote (`GET /api/diagnoses/{artifact_id}`), once done.
    pub artifact_id: Option<String>,
    /// A test job's answer: the JSON `sherlock-rec test` printed (`{session, results}`), once it ran.
    pub result: Option<Value>,
    pub started_ms: u64,
    pub finished_ms: Option<u64>,
}

const MAX_LOG: usize = 200;
const MAX_EVENTS: usize = 2000;

impl Job {
    pub fn new(id: u64, pick: &crate::runner::Pick, command: String, started_ms: u64) -> Self {
        Self {
            id,
            kind: "diagnose",
            graph_id: pick.graph_id.clone(),
            failed: pick.failed.clone(),
            good: pick.good.clone(),
            command,
            state: JobState::Running,
            events: Vec::new(),
            log: Vec::new(),
            exit_code: None,
            error: None,
            artifact_id: None,
            result: None,
            started_ms,
            finished_ms: None,
        }
    }

    pub fn new_test(id: u64, command: String, started_ms: u64) -> Self {
        let none = crate::runner::Pick {
            graph_id: String::new(),
            failed: String::new(),
            good: String::new(),
        };
        Self {
            kind: "test",
            ..Self::new(id, &none, command, started_ms)
        }
    }

    /// A test run ended. 0 (all pass), 100 (some fail) and 1 (some test errored, none failed) are a finished run
    /// when `stdout` holds its result; anything else is a failure, said in the last log line. A 1 without a
    /// result is the engine failing before it could run anything.
    pub fn finish_test(&mut self, exit_code: Option<i32>, now_ms: u64, stdout: &str) {
        let result = serde_json::from_str::<Value>(stdout)
            .ok()
            .filter(|v| v["results"].is_array());
        match (exit_code, result) {
            (Some(0 | 1 | 100), Some(result)) => {
                self.exit_code = exit_code;
                self.finished_ms = Some(now_ms);
                self.state = JobState::Done;
                self.result = Some(result);
            }
            _ => self.finish(exit_code, now_ms),
        }
    }

    /// One stderr line: a progress event if it is a JSON object with `event`, otherwise a log line.
    pub fn on_line(&mut self, line: &str, now_ms: u64) {
        let line = line.trim_end();
        if line.is_empty() {
            return;
        }
        match serde_json::from_str::<Value>(line) {
            Ok(Value::Object(mut obj)) if obj.get("event").is_some_and(Value::is_string) => {
                if self.events.len() < MAX_EVENTS {
                    obj.insert(
                        "at_ms".into(),
                        Value::from(now_ms.saturating_sub(self.started_ms)),
                    );
                    self.events.push(Value::Object(obj));
                }
            }
            _ => {
                if self.log.len() < MAX_LOG {
                    self.log.push(line.to_string());
                }
            }
        }
    }

    /// The process ended. `None` = killed or no exit code.
    pub fn finish(&mut self, exit_code: Option<i32>, now_ms: u64) {
        self.exit_code = exit_code;
        self.finished_ms = Some(now_ms);
        let said_done = self
            .events
            .iter()
            .any(|e| e["event"].as_str() == Some("done"));
        match exit_code {
            Some(EXIT_FOUND | EXIT_ABSTAIN) if said_done => {
                self.state = JobState::Done;
                self.artifact_id = Some(self.failed.clone());
            }
            _ => {
                self.state = JobState::Failed;
                self.error = Some(match self.log.iter().rev().find(|l| !l.trim().is_empty()) {
                    Some(last) => last.trim_start_matches("sherlock-rec: ").to_string(),
                    None => match exit_code {
                        Some(c) => {
                            format!("sherlock-rec {} exited with code {c}", self.kind_verb())
                        }
                        None => format!(
                            "sherlock-rec {} was stopped before it finished",
                            self.kind_verb()
                        ),
                    },
                });
            }
        }
    }

    fn kind_verb(&self) -> &'static str {
        if self.kind == "test" {
            "test"
        } else {
            "diagnose"
        }
    }

    /// Could not start the process at all.
    pub fn failed_to_start(&mut self, why: String, now_ms: u64) {
        self.state = JobState::Failed;
        self.error = Some(why);
        self.finished_ms = Some(now_ms);
    }
}

/// Jobs started from the web app. One runs at a time; finished ones are kept for the page to read.
#[derive(Debug, Default)]
pub struct Board {
    last_id: u64,
    jobs: Vec<Job>,
}

/// Finished jobs kept in memory (oldest dropped first).
const KEEP_JOBS: usize = 20;

impl Board {
    /// The running job's id, if any.
    pub fn running(&self) -> Option<u64> {
        self.jobs
            .iter()
            .find(|j| j.state == JobState::Running)
            .map(|j| j.id)
    }

    /// Register a new job, refusing while another is still running.
    pub fn start(
        &mut self,
        pick: &crate::runner::Pick,
        command: String,
        now_ms: u64,
    ) -> Result<u64, String> {
        self.push(|id| Job::new(id, pick, command, now_ms))
    }

    /// Register a test run, refusing while another job is still running.
    pub fn start_test(&mut self, command: String, now_ms: u64) -> Result<u64, String> {
        self.push(|id| Job::new_test(id, command, now_ms))
    }

    fn push(&mut self, make: impl FnOnce(u64) -> Job) -> Result<u64, String> {
        if let Some(id) = self.running() {
            return Err(format!(
                "a job is already running (job {id}); wait for it to finish"
            ));
        }
        self.last_id += 1;
        self.jobs.push(make(self.last_id));
        if self.jobs.len() > KEEP_JOBS {
            self.jobs.remove(0);
        }
        Ok(self.last_id)
    }

    pub fn get(&self, id: u64) -> Option<&Job> {
        self.jobs.iter().find(|j| j.id == id)
    }

    pub fn get_mut(&mut self, id: u64) -> Option<&mut Job> {
        self.jobs.iter_mut().find(|j| j.id == id)
    }

    /// Newest first.
    pub fn list(&self) -> Vec<&Job> {
        self.jobs.iter().rev().collect()
    }
}
