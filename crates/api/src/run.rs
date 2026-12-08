//! The "Run diagnosis" button. Security, decided: `serve` binds loopback only; every `/api` request
//! must name a loopback Host (DNS rebinding); a state-changing request must also carry the
//! per-process token from `GET /api/info` in `X-Sherlock-Token`, and an Origin (when sent) must be
//! this server. Only the fixed argv from `app_core::runner` is spawned (no shell), for ids the
//! LangGraph server itself lists, one job at a time.

use crate::{ApiError, AppState, fetch_runs, list_teams};
use app_core::jobs::{Board, Job};
use app_core::runner::Project;
use axum::{
    Json,
    extract::{Path, Request, State},
    http::{HeaderMap, Method, StatusCode},
    middleware::Next,
    response::{IntoResponse, Response},
};
use serde::Deserialize;
use std::sync::{Arc, Mutex};

pub const TOKEN_HEADER: &str = "x-sherlock-token";
/// Runs of the chosen team read from the server to validate a pick.
const RUNS_LIMIT: u32 = 1000;
/// A job still running after this is stopped (diagnose's own budget is 10 minutes).
pub(crate) const JOB_TIMEOUT_SECS: u64 = 15 * 60;

/// Everything the run button needs. `project: None` = the button is off.
pub struct RunState {
    pub(crate) project: Option<Project>,
    pub(crate) token: String,
    /// The port `serve` bound; when known, Host and Origin must use it.
    pub(crate) port: Option<u16>,
    pub(crate) board: Arc<Mutex<Board>>,
    /// Held while the tests file is rewritten, so two imports cannot lose each other's lines.
    pub(crate) file_lock: Mutex<()>,
}

impl RunState {
    pub fn new(project: Option<Project>, port: Option<u16>) -> Self {
        Self {
            project,
            token: random_token(),
            port,
            board: Arc::new(Mutex::new(Board::default())),
            file_lock: Mutex::new(()),
        }
    }
}

/// 128 bits from the standard library's OS-seeded hasher keys; no extra dependency.
fn random_token() -> String {
    use std::hash::{BuildHasher, Hasher};
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos());
    (0..2u8)
        .map(|i| {
            let mut h = std::collections::hash_map::RandomState::new().build_hasher();
            h.write_u128(nanos);
            h.write_u8(i);
            h.write_u32(std::process::id());
            format!("{:016x}", h.finish())
        })
        .collect()
}

pub(crate) fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}

/// `host[:port]` (or `[::1]:port`) names this machine, and the port matches when known.
fn loopback_authority(authority: &str, port: Option<u16>) -> bool {
    let (host, given_port) = match authority.rsplit_once(':') {
        Some((h, p)) if !h.ends_with(':') && p.chars().all(|c| c.is_ascii_digit()) => {
            (h, p.parse::<u16>().ok())
        }
        _ => (authority, None),
    };
    let host_ok = matches!(
        host.to_ascii_lowercase().as_str(),
        "127.0.0.1" | "localhost" | "[::1]"
    );
    host_ok && (port.is_none() || given_port.is_none() || given_port == port)
}

fn header<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers.get(name).and_then(|v| v.to_str().ok())
}

/// Why a request must be refused, or `None` when it may proceed.
pub(crate) fn refusal(method: &Method, headers: &HeaderMap, run: &RunState) -> Option<String> {
    // Read-only server (may bind any interface): nothing can run, `start` answers 503.
    run.project.as_ref()?;
    if let Some(host) = header(headers, "host")
        && !loopback_authority(host, run.port)
    {
        return Some(format!("refused: Host `{host}` is not this local server"));
    }
    if matches!(*method, Method::GET | Method::HEAD | Method::OPTIONS) {
        return None;
    }
    if let Some(origin) = header(headers, "origin") {
        let ok = origin
            .strip_prefix("http://")
            .is_some_and(|a| loopback_authority(a, run.port));
        if !ok {
            return Some(format!(
                "refused: Origin `{origin}` is not this local server"
            ));
        }
    }
    if header(headers, "sec-fetch-site").is_some_and(|s| s != "same-origin" && s != "none") {
        return Some("refused: cross-site request".into());
    }
    match header(headers, TOKEN_HEADER) {
        Some(t) if t == run.token => None,
        Some(_) => Some("refused: wrong X-Sherlock-Token".into()),
        None => Some("refused: missing X-Sherlock-Token (read it from GET /api/info)".into()),
    }
}

/// Middleware over every route: Host check always, Origin + token on anything that changes state.
pub(crate) async fn guard(State(state): State<AppState>, req: Request, next: Next) -> Response {
    match refusal(req.method(), req.headers(), &state.run) {
        Some(why) => ApiError {
            status: StatusCode::FORBIDDEN,
            message: why,
        }
        .into_response(),
        None => {
            if reads_the_app(&req) {
                crate::appctl::wait_back(&state, APP_WAIT).await;
            }
            next.run(req).await
        }
    }
}

/// How long a page waits for the replay app to come back after a test run (it takes about five seconds).
const APP_WAIT: std::time::Duration = std::time::Duration::from_secs(15);

/// Does this request read runs or agents from the user's LangGraph app?
fn reads_the_app(req: &Request) -> bool {
    let path = req.uri().path();
    req.method() == Method::GET
        && [
            "/api/teams",
            "/api/runs",
            "/api/sessions",
            "/api/agents",
            "/api/overview",
        ]
        .iter()
        .any(|p| path.starts_with(p))
}

#[derive(Deserialize)]
pub(crate) struct DiagnoseRequest {
    #[serde(alias = "team")]
    assistant_id: String,
    failed_thread_id: String,
    good_thread_id: String,
    /// `context` or `output`; absent leaves the engine's default (`context`).
    #[serde(default)]
    operator: Option<String>,
}

pub(crate) fn status(code: StatusCode, message: impl Into<String>) -> ApiError {
    ApiError {
        status: code,
        message: message.into(),
    }
}

/// `POST /api/diagnose`: validate the pick against the server's lists, then start the one fixed
/// command. 202 `{job_id, command}`; 400 bad pick, 409 busy, 422 project incomplete, 503 off.
pub(crate) async fn start(
    State(state): State<AppState>,
    Json(req): Json<DiagnoseRequest>,
) -> Result<(StatusCode, Json<serde_json::Value>), ApiError> {
    let project = state.run.project.clone().ok_or_else(|| {
        status(
            StatusCode::SERVICE_UNAVAILABLE,
            "the run button is off: start `sherlock serve` with --project DIR (a recorded project)",
        )
    })?;
    for id in [
        &req.assistant_id,
        &req.failed_thread_id,
        &req.good_thread_id,
    ] {
        if !app_core::runner::id_ok(id) {
            return Err(ApiError::bad_request(format!("`{id}` is not a valid id")));
        }
    }
    crate::appctl::ensure(&state).await?;
    let teams = list_teams(&state).map_err(ApiError::bad_gateway)?;
    let mut query = app_core::ingestion::TeamRunsQuery::new(RUNS_LIMIT);
    query.assistant_id = Some(req.assistant_id.clone());
    let runs = fetch_runs(&state, &query).map_err(ApiError::bad_gateway)?;
    let pick = app_core::runner::validate_pick(
        &teams,
        &runs,
        &req.assistant_id,
        &req.failed_thread_id,
        &req.good_thread_id,
    )
    .map_err(ApiError::bad_request)?;
    let problems = project.problems(&pick.graph_id);
    if !problems.is_empty() {
        return Err(status(
            StatusCode::UNPROCESSABLE_ENTITY,
            problems.join("; "),
        ));
    }
    let argv = project
        .diagnose_argv(&pick, req.operator.as_deref())
        .map_err(|e| status(StatusCode::UNPROCESSABLE_ENTITY, e))?;
    let command = app_core::runner::display_command(&argv);
    let id = state
        .run
        .board
        .lock()
        .expect("job board lock")
        .start(&pick, command.clone(), now_ms())
        .map_err(|e| status(StatusCode::CONFLICT, e))?;
    crate::spawn::run_job(state.run.board.clone(), id, argv, None);
    Ok((
        StatusCode::ACCEPTED,
        Json(serde_json::json!({ "job_id": id, "command": command })),
    ))
}

#[derive(Deserialize)]
pub(crate) struct IntakeRequest {
    failed_thread_id: String,
    expected: Option<String>,
    note: Option<String>,
}

/// `POST /api/intake` (the "Wrong" button): record that a listed run gave a wrong answer, by running
/// the fixed `sherlock-rec intake` argv. 200 `{command, output}`; 400 bad id / unlisted run / too long.
pub(crate) async fn intake(
    State(state): State<AppState>,
    Json(req): Json<IntakeRequest>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let project = state.run.project.clone().ok_or_else(|| {
        status(
            StatusCode::SERVICE_UNAVAILABLE,
            "the Wrong button is off: start `sherlock serve` with --project DIR (a recorded project)",
        )
    })?;
    let argv = project
        .intake_argv(
            &req.failed_thread_id,
            req.expected.as_deref(),
            req.note.as_deref(),
        )
        .map_err(ApiError::bad_request)?;
    let runs = fetch_runs(&state, &app_core::ingestion::TeamRunsQuery::new(RUNS_LIMIT))
        .map_err(ApiError::bad_gateway)?;
    let listed = runs.iter().find(|r| r.thread_id == req.failed_thread_id);
    match listed {
        None => return Err(ApiError::bad_request("the server lists no such run")),
        Some(r) if r.metadata.get("sherlock_fork_of").is_some() => {
            return Err(ApiError::bad_request(
                "that is one of Sherlock's own trial runs",
            ));
        }
        Some(_) => {}
    }
    let out = run_engine(&argv, "intake").await?;
    let text = |b: &[u8]| String::from_utf8_lossy(b).trim().to_string();
    if !out.status.success() {
        return Err(status(
            StatusCode::UNPROCESSABLE_ENTITY,
            format!("intake failed: {}", text(&out.stderr)),
        ));
    }
    Ok(Json(serde_json::json!({
        "command": app_core::runner::display_command(&argv),
        "output": text(&out.stdout),
    })))
}

/// Run one fixed engine argv to the end (30 s cap) and return what it printed.
pub(crate) async fn run_engine(
    argv: &[String],
    verb: &str,
) -> Result<std::process::Output, ApiError> {
    let (program, args) = argv.split_first().expect("argv has a program");
    let run = tokio::process::Command::new(program)
        .args(args)
        .stdin(std::process::Stdio::null())
        .kill_on_drop(true)
        .output();
    tokio::time::timeout(std::time::Duration::from_secs(30), run)
        .await
        .map_err(|_| {
            status(
                StatusCode::BAD_GATEWAY,
                format!("`sherlock-rec {verb}` timed out"),
            )
        })?
        .map_err(|e| {
            status(
                StatusCode::BAD_GATEWAY,
                format!("could not start `{program}`: {e} (pass --sherlock-rec PATH to serve)"),
            )
        })
}

/// Run one fixed engine argv and parse the JSON it printed. A failing engine is a 502 with its last
/// stderr line, except exit codes in `own` (code, status): the engine's own answer, said in its words.
pub(crate) async fn engine_json(
    argv: &[String],
    verb: &str,
    own: &[(i32, StatusCode)],
) -> Result<serde_json::Value, ApiError> {
    let out = run_engine(argv, verb).await?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr);
        let last = err.lines().last().unwrap_or("it failed").trim();
        let last = last.trim_start_matches("sherlock-rec: ");
        let code = out.status.code();
        let known = own.iter().find(|(c, _)| Some(*c) == code);
        return Err(match known {
            Some((_, http)) => status(*http, last),
            None => status(
                StatusCode::BAD_GATEWAY,
                format!("`sherlock-rec {verb}`: {last}"),
            ),
        });
    }
    serde_json::from_slice(&out.stdout).map_err(|e| {
        status(
            StatusCode::BAD_GATEWAY,
            format!("`sherlock-rec {verb}` printed invalid JSON: {e}"),
        )
    })
}

/// `GET /api/jobs/{id}`: the job so far (poll it).
pub(crate) async fn job(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<Job>, ApiError> {
    let id: u64 = id
        .parse()
        .map_err(|_| ApiError::bad_request("a job id is a number"))?;
    let board = state.run.board.lock().expect("job board lock");
    board
        .get(id)
        .cloned()
        .map(Json)
        .ok_or_else(|| status(StatusCode::NOT_FOUND, format!("no job {id}")))
}

/// `GET /api/jobs`: every kept job, newest first (to find a running one after a reload).
pub(crate) async fn jobs(State(state): State<AppState>) -> Json<Vec<Job>> {
    let board = state.run.board.lock().expect("job board lock");
    Json(board.list().into_iter().cloned().collect())
}

/// What `GET /api/info` says about the run button.
pub(crate) fn info(run: &RunState) -> serde_json::Value {
    serde_json::json!({
        "enabled": run.project.is_some(),
        "project": run.project.as_ref().map(|p| p.dir.display().to_string()),
        "program": run.project.as_ref().map(|p| p.program.clone()),
        "running_job": run.board.lock().expect("job board lock").running(),
    })
}

#[cfg(test)]
#[path = "run_tests.rs"]
mod tests;
