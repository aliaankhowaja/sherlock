//! The recordings page: what the cassette holds and the sessions that made it (`GET /api/recordings`), and
//! pruning old recordings (`POST /api/recordings/prune`, run by the engine; Rust deletes nothing itself).

use crate::run::engine_json;
use crate::setup::{idle, project_of};
use crate::{ApiError, AppState, sessions};
use axum::{Json, extract::State};
use serde::Deserialize;
use serde_json::{Value, json};

/// The most days a prune may ask for (100 years); a typo like 3650000 is refused, not taken as "never".
const MAX_DAYS: u32 = 36_500;

/// `GET /api/recordings` -> `{cassette: {path, bytes} | null, sessions: [session row]}`. The cassette is
/// `null` without `--project` or before anything was recorded; the sessions are those of `GET /api/sessions`.
pub(crate) async fn list(State(state): State<AppState>) -> Json<Value> {
    let cassette = state.run.project.as_ref().and_then(|p| {
        let path = p.cassette();
        let bytes = std::fs::metadata(&path).ok()?.len();
        Some(json!({"path": path.display().to_string(), "bytes": bytes}))
    });
    Json(json!({"cassette": cassette, "sessions": sessions::rows(&state).await}))
}

#[derive(Deserialize)]
pub(crate) struct PruneRequest {
    older_than_days: u32,
    /// Absent means a dry run: leaving the field out must never delete anything.
    #[serde(default = "yes")]
    dry_run: bool,
    /// Delete even runs whose baseline status is unknown (the engine refuses those otherwise).
    #[serde(default)]
    force: bool,
}

fn yes() -> bool {
    true
}

/// `POST /api/recordings/prune {older_than_days, dry_run, force}` -> the engine's `sherlock-rec prune` JSON
/// (`{dry_run, older_than_days, removed, kept, threads, unprotected?}`). 409 while a job runs, 400 for days outside 1..=36500.
pub(crate) async fn prune(
    State(state): State<AppState>,
    Json(req): Json<PruneRequest>,
) -> Result<Json<Value>, ApiError> {
    let project = project_of(&state)?;
    if !(1..=MAX_DAYS).contains(&req.older_than_days) {
        return Err(ApiError::bad_request(format!(
            "older_than_days must be between 1 and {MAX_DAYS}"
        )));
    }
    // Pruning changes what a running test or diagnosis reads, so it waits for them.
    idle(&state)?;
    let argv = project.prune_argv(req.older_than_days, req.dry_run, req.force);
    engine_json(&argv, "prune", &[]).await.map(Json)
}
