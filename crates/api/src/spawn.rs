//! Runs one job's fixed argv (program + arguments, no shell) and feeds its stderr lines into the
//! job board as they arrive. For a diagnosis stdout is discarded: `--progress` events and errors come on
//! stderr. A test run is the other kind: its stdout is the result JSON, and the run is logged as a session.

use crate::run::{JOB_TIMEOUT_SECS, now_ms};
use app_core::jobs::{Board, JobState};
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, BufReader};

/// A test run: where it runs, and where its session is logged when it ends.
pub(crate) struct TestRun {
    pub cwd: std::path::PathBuf,
    pub sherlock_dir: std::path::PathBuf,
}

/// The most of the engine's stdout kept (the import limit: a result holds each test's output).
const MAX_STDOUT: u64 = 4 * app_core::setup::MAX_IMPORT_BYTES as u64;

fn with_job(board: &Mutex<Board>, id: u64, f: impl FnOnce(&mut app_core::jobs::Job)) {
    if let Some(job) = board.lock().expect("job board lock").get_mut(id) {
        f(job);
    }
}

/// The engine's own id for a test run (`session` in its result), when it gave one.
fn engine_session(result: Option<&serde_json::Value>) -> Option<String> {
    match &result?["session"] {
        serde_json::Value::String(s) => Some(s.clone()),
        serde_json::Value::Number(n) => Some(n.to_string()),
        _ => None,
    }
}

fn with_job_value<T>(
    board: &Mutex<Board>,
    id: u64,
    f: impl FnOnce(&mut app_core::jobs::Job) -> Option<T>,
) -> Option<T> {
    f(board.lock().expect("job board lock").get_mut(id)?)
}

pub(crate) fn run_job(board: Arc<Mutex<Board>>, id: u64, argv: Vec<String>, test: Option<TestRun>) {
    let Some((program, args)) = argv.split_first() else {
        with_job(&board, id, |j| {
            j.failed_to_start("empty command".into(), now_ms())
        });
        return;
    };
    let mut command = tokio::process::Command::new(program);
    command
        .args(args)
        .stdin(Stdio::null())
        .stdout(if test.is_some() {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    if let Some(t) = &test {
        command.current_dir(&t.cwd);
    }
    let child = command.spawn();
    let mut child = match child {
        Ok(c) => c,
        Err(e) => {
            let why =
                format!("could not start `{program}`: {e} (pass --sherlock-rec PATH to serve)");
            with_job(&board, id, |j| j.failed_to_start(why, now_ms()));
            return;
        }
    };
    let stderr = child.stderr.take();
    let stdout = child.stdout.take();
    tokio::spawn(async move {
        let started = app_core::sessions::now_ms();
        let read_stderr = async {
            if let Some(stderr) = stderr {
                let mut lines = BufReader::new(stderr).lines();
                while let Ok(Some(line)) = lines.next_line().await {
                    with_job(&board, id, |j| j.on_line(&line, now_ms()));
                }
            }
        };
        let read_stdout = async {
            let mut text = String::new();
            if let Some(out) = stdout {
                let _ = out.take(MAX_STDOUT).read_to_string(&mut text).await;
            }
            text
        };
        let work = async {
            let (_, text) = tokio::join!(read_stderr, read_stdout);
            (child.wait().await, text)
        };
        let limit = std::time::Duration::from_secs(JOB_TIMEOUT_SECS);
        let (code, text) = match tokio::time::timeout(limit, work).await {
            Ok((Ok(status), text)) => (status.code(), text),
            Ok((Err(_), text)) => (None, text),
            Err(_) => (None, String::new()),
        };
        let Some(t) = test else {
            with_job(&board, id, |j| j.finish(code, now_ms()));
            return;
        };
        let done = with_job_value(&board, id, |j| {
            j.finish_test(code, now_ms(), &text);
            (j.state == JobState::Done).then(|| engine_session(j.result.as_ref()))
        });
        // Only a finished run is a session; a failed start leaves nothing to accept.
        if let Some(session) = done {
            let _ = app_core::sessions::record(
                &t.sherlock_dir,
                &t.cwd,
                "test",
                (started, app_core::sessions::now_ms()),
                code.unwrap_or(1),
                session.as_deref(),
            );
        }
    });
}
