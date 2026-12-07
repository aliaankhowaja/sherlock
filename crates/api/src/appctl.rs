//! Start and stop the user's LangGraph app server from the web app. Security, decided: the command is fixed
//! (`langgraph dev --no-browser --port <port of --langgraph-url>`, or the operator's `--app-command`), never
//! anything from a request; no shell. Only a server Sherlock started can be stopped, and only a local one is started.
//! Output goes to `<sherlock-dir>/app.log`.

use crate::run::status;
use crate::setup::project_of;
use crate::views::langgraph;
use crate::{ApiError, AppState};
use axum::{Json, extract::State, http::StatusCode};
use serde_json::{Value, json};
use std::time::Duration;
use tokio::process::{Child, Command};

/// How long a stopping server gets to flush its recording and runs after Ctrl-C, before it is killed.
const GRACE: Duration = Duration::from_secs(30);

pub struct App {
    /// `--app-command`: the whole command line, split on spaces (no quoting, no shell).
    command: Option<String>,
    pub(crate) grace: Duration,
    /// The server Sherlock started, while it lives.
    child: tokio::sync::Mutex<Option<Child>>,
}

impl App {
    pub fn new(command: Option<String>) -> Self {
        Self {
            command,
            grace: GRACE,
            child: tokio::sync::Mutex::new(None),
        }
    }

    /// Stop the server Sherlock started, if any (when `serve` itself ends).
    pub async fn stop_if_started(&self) {
        if let Some(child) = self.child.lock().await.take() {
            stop_child(child, self.grace).await;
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
    argv.extend(["langgraph", "dev", "--no-browser", "--port"].map(String::from));
    argv.push(port.to_string());
    argv
}

/// Does the server answer its health endpoint? (blocking client: run it off the async threads)
async fn healthy(base: &str) -> bool {
    let url = format!("{}/ok", base.trim_end_matches('/'));
    tokio::task::spawn_blocking(move || {
        ureq::get(&url)
            .config()
            .timeout_global(Some(Duration::from_secs(2)))
            .build()
            .call()
            .is_ok()
    })
    .await
    .unwrap_or(false)
}

/// Ctrl-C the server's whole process group (`uv` and the server under it), then kill it after `grace`.
async fn stop_child(mut child: Child, grace: Duration) {
    #[cfg(unix)]
    let signal = |name: &str, pid: u32| {
        let _ = std::process::Command::new("kill")
            .args([name, "--", &format!("-{pid}")])
            .status();
    };
    #[cfg(unix)]
    if let Some(pid) = child.id() {
        signal("-INT", pid);
    }
    // Windows has no process groups here: kill the whole tree (`uv` and the server under it), not just `uv`.
    #[cfg(windows)]
    if let Some(pid) = child.id() {
        let _ = std::process::Command::new("taskkill")
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .output();
    }
    #[cfg(not(any(unix, windows)))]
    let _ = child.start_kill();
    if tokio::time::timeout(grace, child.wait()).await.is_err() {
        #[cfg(unix)]
        if let Some(pid) = child.id() {
            signal("-KILL", pid);
        }
        let _ = child.kill().await;
    }
}

async fn describe(state: &AppState) -> Value {
    let url = state.source.1.clone();
    let up = healthy(&url).await;
    // A busy lock means a stop is under way, and that is a server Sherlock started.
    let mine = match state.app.child.try_lock() {
        Ok(mut slot) => {
            if slot
                .as_mut()
                .is_some_and(|c| c.try_wait().is_ok_and(|s| s.is_some()))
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

/// `POST /api/app/start`: run `langgraph dev --no-browser --port <port>` in the project folder, logging to
/// `<sherlock-dir>/app.log`. 202 with the same body as `GET /api/app`; 409 when a server already answers
/// or Sherlock's own is still up; 422 when the URL is not local.
pub(crate) async fn start(
    State(state): State<AppState>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let project = project_of(&state)?;
    let port =
        local_port(&state.source.1).map_err(|e| status(StatusCode::UNPROCESSABLE_ENTITY, e))?;
    let mut slot = state.app.child.lock().await;
    if slot
        .as_mut()
        .is_some_and(|c| c.try_wait().is_ok_and(|s| s.is_none()))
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
    let argv = argv(state.app.command.as_deref(), &project.dir, port);
    let (program, args) = argv
        .split_first()
        .ok_or_else(|| status(StatusCode::UNPROCESSABLE_ENTITY, "the app command is empty"))?;
    let log = project.sherlock_dir.join("app.log");
    let opened = std::fs::create_dir_all(&project.sherlock_dir).and_then(|()| {
        std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(&log)
    });
    let log_file = opened.map_err(|e| {
        status(
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("cannot write {}: {e}", log.display()),
        )
    })?;
    let mut command = Command::new(program);
    command
        .args(args)
        .current_dir(&project.dir)
        .stdin(std::process::Stdio::null())
        .stdout(
            log_file
                .try_clone()
                .map_err(|e| status(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?,
        )
        .stderr(log_file);
    #[cfg(unix)]
    command.process_group(0); // its own group, so Ctrl-C reaches `uv` and the server together
    let child = command.spawn().map_err(|e| {
        status(
            StatusCode::UNPROCESSABLE_ENTITY,
            format!("could not start `{program}`: {e} (pass --app-command to change it)"),
        )
    })?;
    *slot = Some(child);
    drop(slot);
    Ok((StatusCode::ACCEPTED, Json(describe(&state).await)))
}

/// `POST /api/app/stop`: stop the server Sherlock started (Ctrl-C, then a kill after 30 s) and answer when it is
/// gone, with the body of `GET /api/app`. 409 when Sherlock did not start it: it is never stopped from here.
pub(crate) async fn stop(State(state): State<AppState>) -> Result<Json<Value>, ApiError> {
    project_of(&state)?;
    // The lock stays held while it stops, so `GET /api/app` meanwhile still says it is ours.
    let mut slot = state.app.child.lock().await;
    let Some(child) = slot.take() else {
        return Err(status(
            StatusCode::CONFLICT,
            "Sherlock did not start the app server, so it will not stop it: stop it where you started it",
        ));
    };
    stop_child(child, state.app.grace).await;
    drop(slot);
    Ok(Json(describe(&state).await))
}
