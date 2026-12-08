//! `POST /api/tests/remove`: take tests out of the tests file (the setup screen's "Remove").

use crate::AppState;
use crate::run::status;
use crate::setup::{idle, project_of};
use app_core::setup::{self as files, RemoveError};
use axum::{Json, extract::State, http::StatusCode, response::IntoResponse, response::Response};
use serde::Deserialize;
use serde_json::json;

#[derive(Deserialize)]
pub(crate) struct RemoveRequest {
    ids: Vec<String>,
}

/// Body `{ids}` -> 200 `{removed, total}`; 404 naming ids that are not in the file (nothing is removed);
/// 409 while a job runs.
pub(crate) async fn remove_tests(
    State(state): State<AppState>,
    Json(req): Json<RemoveRequest>,
) -> Response {
    let ready = project_of(&state).and_then(|p| idle(&state).map(|()| p));
    let project = match ready {
        Ok(p) => p,
        Err(e) => return e.into_response(),
    };
    let _writing = state.run.file_lock.lock().expect("tests file lock");
    match files::remove(&project.dir, &req.ids) {
        Ok(done) => Json(json!(done)).into_response(),
        Err(RemoveError::Unknown(ids)) => status(
            StatusCode::NOT_FOUND,
            format!("no such test: {}", ids.join(", ")),
        )
        .into_response(),
        Err(RemoveError::Io(m)) => status(StatusCode::INTERNAL_SERVER_ERROR, m).into_response(),
    }
}
