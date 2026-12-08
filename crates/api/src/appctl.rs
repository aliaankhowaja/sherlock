//! Start and stop the user's LangGraph app server from the web app. Security, decided: the command is fixed
//! (`langgraph dev --no-browser --no-reload --port <port of --langgraph-url>`, or the operator's `--app-command`), never
//! anything from a request; no shell. Only a server Sherlock started can be stopped, and only a local one is started.
//! Output goes to `<sherlock-dir>/app.log`.
//!
//! `sherlock ui` from a project folder runs in `auto` mode: Sherlock itself keeps the project's app up in replay
//! mode (what "Find the cause" needs) whenever a recording exists and no test run is going, on a free port. A test
//! run (from the web app, or `sherlock test` in a terminal) starts its own recording server, and two servers in one
//! folder overwrite each other's saved threads (the dev server flushes them every 10 s), so the replay app steps aside
//! for it and comes back afterwards.

use crate::run::status;
use crate::setup::project_of;
use crate::views::langgraph;
use crate::{ApiError, AppState};
use app_core::appproc;
use axum::{Json, extract::State, http::StatusCode};
use serde_json::{Value, json};
use std::process::Child;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, SystemTime};

/// How long a stopping server gets to flush its recording and runs after Ctrl-C, before it is killed.
const GRACE: Duration = Duration::from_secs(30);
/// How long a starting app gets to answer before a diagnosis gives up on it.
const READY: Duration = Duration::from_secs(120);

/// A server Sherlock started, and what the project's finished test runs looked like at that moment.
struct Running {
    child: Child,
    tests: TestsSeen,
}

/// The finished test runs (`.sherlock/tests/*.json`): a replay app started before one does not hold its runs.
type TestsSeen = (usize, Option<SystemTime>);

fn tests_seen(sherlock_dir: &std::path::Path) -> TestsSeen {
    let files = std::fs::read_dir(sherlock_dir.join("tests"))
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| e.path().extension().is_some_and(|x| x == "json"));
    files.fold((0, None), |(n, newest), e| {
        let m = e.metadata().and_then(|m| m.modified()).ok();
        (n + 1, newest.max(m))
    })
}

/// Is a `sherlock test` going in this project (from a terminal)? The engine leaves `tests/<session>.running` while it
/// does; a marker left behind by a crash stops counting after half an hour.
fn terminal_test_running(sherlock_dir: &std::path::Path) -> bool {
    let fresh = |e: std::fs::DirEntry| {
        let age = e
            .metadata()
            .and_then(|m| m.modified())
            .ok()?
            .elapsed()
            .ok()?;
        (e.path().extension()? == "running" && age < Duration::from_secs(30 * 60)).then_some(())
    };
    std::fs::read_dir(sherlock_dir.join("tests"))
        .into_iter()
        .flatten()
        .flatten()
        .any(|e| fresh(e).is_some())
}

pub struct App {
    /// `--app-command`: the whole command line, split on spaces (no quoting, no shell).
    command: Option<String>,
    pub(crate) grace: Duration,
    /// The server Sherlock started, while it lives.
    child: tokio::sync::Mutex<Option<Running>>,
    /// `sherlock ui` from a project folder: Sherlock keeps the replay app up itself.
    auto: AtomicBool,
    /// The user pressed Stop: leave it stopped until they press Start.
    suspended: AtomicBool,
}

impl App {
    pub fn new(command: Option<String>) -> Self {
        Self {
            command,
            grace: GRACE,
            child: tokio::sync::Mutex::new(None),
            auto: AtomicBool::new(false),
            suspended: AtomicBool::new(false),
        }
    }

    pub(crate) fn set_auto(&self, on: bool) {
        self.auto.store(on, Ordering::Relaxed);
    }

    fn is_auto(&self) -> bool {
        self.auto.load(Ordering::Relaxed)
    }

    /// Stop the server Sherlock started, if any (when `serve` itself ends).
    pub async fn stop_if_started(&self) {
        if let Some(running) = self.child.lock().await.take() {
            stop_child(running.child, self.grace).await;
        }
    }
}

/// The port in `http://host:port[/...]`, when the host is this machine.
pub(crate) fn local_port(url: &str) -> Result<u16, String> {
    let rest = url.split_once("://").map_or(url, |(_, r)| r);
    let authority = rest.split('/').next().unwrap_or_default();
    let (host, port) = authority
        .rsplit_once(':')
        .ok_or("the LangGraph URL has no port")?;
    if !matches!(host, "127.0.0.1" | "localhost" | "[::1]") {
        return Err(format!(
            "Sherlock only starts a server on this machine, and {url} is not local"
        ));
    }
    port.parse()
        .map_err(|_| format!("`{port}` is not a port number"))
}

/// The argv that starts the app, run in the project folder.
pub(crate) fn argv(command: Option<&str>, project: &std::path::Path, port: u16) -> Vec<String> {
    if let Some(c) = command {
        return c.split_whitespace().map(str::to_string).collect();
    }
    let mut argv: Vec<String> = if project.join("pyproject.toml").is_file() {
        vec!["uv".into(), "run".into()]
    } else {
        vec![]
    };
    // No reload: the log is in the project folder, and the reloader would restart the app on every line it writes.
    argv.extend(["langgraph", "dev", "--no-browser", "--no-reload", "--port"].map(String::from));
    argv.push(port.to_string());
    argv
}

/// Does the server answer its health endpoint? (a blocking probe: run it off the async threads)
async fn healthy(base: &str) -> bool {
    let Ok(port) = local_port(base) else {
        return false;
    };
    tokio::task::spawn_blocking(move || appproc::healthy(port))
        .await
        .unwrap_or(false)
}

/// Ctrl-C the server's whole process group (`uv` and the server under it), then kill it after `grace`.
async fn stop_child(mut child: Child, grace: Duration) {
    let _ = tokio::task::spawn_blocking(move || appproc::stop(&mut child, grace)).await;
}

async fn describe(state: &AppState) -> Value {
    let url = state.source.1.clone();
    let up = healthy(&url).await;
    // A busy lock means a stop is under way, and that is a server Sherlock started.
    let mine = match state.app.child.try_lock() {
        Ok(mut slot) => {
            if slot
                .as_mut()
                .is_some_and(|r| r.child.try_wait().is_ok_and(|s| s.is_some()))
            {
                *slot = None;
            }
            slot.is_some()
        }
        Err(_) => true,
    };
    let word = match (up, mine) {
        (true, _) => "running",
        (false, true) => "starting",
        (false, false) => "stopped",
    };
    json!({"state": word, "url": url, "started_by_sherlock": mine})
}

/// `GET /api/app` -> `{state: "running"|"stopped"|"starting", url, started_by_sherlock}`. `running` = the server's
/// `/ok` answers; `starting` = Sherlock started it and it does not answer yet.
pub(crate) async fn get(State(state): State<AppState>) -> Result<Json<Value>, ApiError> {
    langgraph(&state)?;
    Ok(Json(describe(&state).await))
}

/// What starts the app: in auto mode with a recording (and no `--app-command`) the replay app, which needs it;
/// otherwise the plain app, so a fresh project (nothing recorded yet) can still show its graph before the first test.
pub(crate) fn start_argv(
    state: &AppState,
    project: &app_core::runner::Project,
    port: u16,
) -> (Vec<String>, bool) {
    let replay = state.app.command.is_none() && state.app.is_auto() && project.cassette().is_file();
    let argv = if replay {
        appproc::replay_argv(&project.program, &project.cassette(), port)
    } else {
        argv(state.app.command.as_deref(), &project.dir, port)
    };
    (argv, replay)
}

/// Start the app in the project folder, logging to `<sherlock-dir>/app.log`, into the empty `slot`.
fn launch(state: &AppState, slot: &mut Option<Running>) -> Result<(), ApiError> {
    let project = project_of(state)?;
    let port =
        local_port(&state.source.1).map_err(|e| status(StatusCode::UNPROCESSABLE_ENTITY, e))?;
    let (argv, own) = start_argv(state, &project, port);
    let hint = if own {
        "pass --sherlock-rec to change it"
    } else {
        "pass --app-command to change it"
    };
    let child = appproc::spawn(&argv, &project.dir, &project.sherlock_dir.join("app.log"))
        .map_err(|e| {
            status(
                StatusCode::UNPROCESSABLE_ENTITY,
                format!("could not start `{}`: {e} ({hint})", argv[0]),
            )
        })?;
    *slot = Some(Running {
        child,
        tests: tests_seen(&project.sherlock_dir),
    });
    Ok(())
}

/// `POST /api/app/start`: run `langgraph dev --no-browser --port <port>` in the project folder, logging to
/// `<sherlock-dir>/app.log`. 202 with the same body as `GET /api/app`; 409 when a server already answers
/// or Sherlock's own is still up; 422 when the URL is not local.
pub(crate) async fn start(
    State(state): State<AppState>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    project_of(&state)?;
    let mut slot = state.app.child.lock().await;
    if slot
        .as_mut()
        .is_some_and(|r| r.child.try_wait().is_ok_and(|s| s.is_none()))
    {
        return Err(status(
            StatusCode::CONFLICT,
            "the app server Sherlock started is already up",
        ));
    }
    if healthy(&state.source.1).await {
        return Err(status(
            StatusCode::CONFLICT,
            "an app server already answers at that URL; Sherlock did not start it",
        ));
    }
    launch(&state, &mut slot)?;
    state.app.suspended.store(false, Ordering::Relaxed);
    drop(slot);
    Ok((StatusCode::ACCEPTED, Json(describe(&state).await)))
}

/// `POST /api/app/stop`: stop the server Sherlock started (Ctrl-C, then a kill after 30 s) and answer when it is
/// gone, with the body of `GET /api/app`. 409 when Sherlock did not start it: it is never stopped from here.
pub(crate) async fn stop(State(state): State<AppState>) -> Result<Json<Value>, ApiError> {
    project_of(&state)?;
    // The lock stays held while it stops, so `GET /api/app` meanwhile still says it is ours.
    let mut slot = state.app.child.lock().await;
    let Some(running) = slot.take() else {
        return Err(status(
            StatusCode::CONFLICT,
            "Sherlock did not start the app server, so it will not stop it: stop it where you started it",
        ));
    };
    state.app.suspended.store(true, Ordering::Relaxed);
    stop_child(running.child, state.app.grace).await;
    drop(slot);
    Ok(Json(describe(&state).await))
}

/// Make sure the app answers before a diagnosis reads from it (auto mode; otherwise the user's server is theirs).
/// Starts the replay app when it is down and waits for it. 422/502 say why it cannot be had.
pub(crate) async fn ensure(state: &AppState) -> Result<(), ApiError> {
    if !state.app.is_auto() || healthy(&state.source.1).await {
        return Ok(());
    }
    let port =
        local_port(&state.source.1).map_err(|e| status(StatusCode::UNPROCESSABLE_ENTITY, e))?;
    let mut slot = state.app.child.lock().await;
    if slot.is_none() {
        launch(state, &mut slot)?;
        state.app.suspended.store(false, Ordering::Relaxed);
    }
    let end = std::time::Instant::now() + READY;
    loop {
        if healthy(&state.source.1).await {
            return Ok(());
        }
        let running = slot.as_mut().expect("launched above");
        if let Ok(Some(exit)) = running.child.try_wait() {
            *slot = None;
            return Err(status(
                StatusCode::BAD_GATEWAY,
                format!("the app exited while starting ({exit}); see .sherlock/app.log"),
            ));
        }
        if std::time::Instant::now() >= end {
            return Err(status(
                StatusCode::BAD_GATEWAY,
                format!(
                    "the app did not answer on port {port} within {} s; see .sherlock/app.log",
                    READY.as_secs()
                ),
            ));
        }
        tokio::time::sleep(Duration::from_millis(250)).await;
    }
}

/// Before a test run: the replay app steps aside (a test run records through its own server and both write the
/// project's saved threads), and the keeper does not bring it back until the run is over.
pub(crate) async fn make_way_for_tests(state: &AppState) {
    if !state.app.is_auto() {
        return;
    }
    if let Some(running) = state.app.child.lock().await.take() {
        stop_child(running.child, state.app.grace).await;
    }
}

/// Is a test run going in this project, from the web app or from a terminal?
fn testing(state: &AppState, sherlock_dir: &std::path::Path) -> bool {
    let board = state.run.board.lock().expect("job board lock");
    let from_app = board
        .running()
        .and_then(|id| board.get(id))
        .is_some_and(|j| j.kind == "test");
    from_app || terminal_test_running(sherlock_dir)
}

/// Auto mode: after a test run ends the replay app takes a few seconds to come back. A page that loads in that
/// window waits up to `limit` for it instead of showing "your app isn't answering". It does not wait while a test
/// is running (the app is down on purpose then) or when it was stopped by hand.
pub(crate) async fn wait_back(state: &AppState, limit: Duration) {
    let Some(project) = state.run.project.as_ref() else {
        return;
    };
    let end = std::time::Instant::now() + limit;
    while state.app.is_auto()
        && !state.app.suspended.load(Ordering::Relaxed)
        && project.cassette().is_file()
        && !testing(state, &project.sherlock_dir)
        && std::time::Instant::now() < end
        && !healthy(&state.source.1).await
    {
        tokio::time::sleep(Duration::from_millis(250)).await;
    }
}

/// Auto mode: keep the replay app up while nothing is testing, and restart it when a finished test run has
/// added runs it has not seen. Runs for as long as `serve` does.
pub(crate) async fn keep_up(state: AppState) {
    if !state.app.is_auto() {
        return;
    }
    let mut last_error = String::new();
    loop {
        tokio::time::sleep(Duration::from_secs(1)).await;
        if state.app.suspended.load(Ordering::Relaxed) {
            continue;
        }
        let Some(project) = state.run.project.clone() else {
            continue;
        };
        let busy = state
            .run
            .board
            .lock()
            .expect("job board lock")
            .running()
            .is_some();
        let testing = testing(&state, &project.sherlock_dir);
        let mut slot = state.app.child.lock().await;
        if let Some(running) = slot.as_mut() {
            let gone = running.child.try_wait().is_ok_and(|s| s.is_some());
            let stale = !busy && running.tests != tests_seen(&project.sherlock_dir);
            if gone {
                *slot = None;
            } else if (testing || stale)
                && let Some(r) = slot.take()
            {
                stop_child(r.child, state.app.grace).await;
            }
            continue;
        }
        if testing || !project.cassette().is_file() || healthy(&state.source.1).await {
            continue;
        }
        if let Err(e) = launch(&state, &mut slot)
            && e.message != last_error
        {
            eprintln!("could not start the app: {}", e.message);
            last_error = e.message;
        }
    }
}
