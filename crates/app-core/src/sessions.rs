//! Sessions: one line in `<sherlock_dir>/sessions.jsonl` for each `sherlock test` / `sherlock rec`
//! command. Written by the CLI when the command ends, read by the API to group runs.
//! A run belongs to the session whose time window holds the run's `created_at`.

use crate::steps::epoch_ms;
use serde::{Deserialize, Serialize};
use std::io::Write;
use std::path::Path;

pub const FILE: &str = "sessions.jsonl";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Session {
    pub id: String,
    /// What the user ran, without the program name: `test -k slow`, `rec python app.py`.
    pub command: String,
    pub started_at: String,
    pub finished_at: String,
    pub exit_code: i32,
    pub cwd: String,
    /// `git rev-parse HEAD` in `cwd`; null outside a git repo.
    pub git_sha: Option<String>,
}

impl Session {
    /// The window `[start, end]` in epoch milliseconds, or None when a timestamp cannot be read.
    pub fn window_ms(&self) -> Option<(i64, i64)> {
        Some((epoch_ms(&self.started_at)?, epoch_ms(&self.finished_at)?))
    }
}

/// `2026-12-06T10:15:00.123+00:00` for epoch milliseconds (inverse of `steps::epoch_ms`).
pub fn format_utc(ms: i64) -> String {
    let days = ms.div_euclid(86_400_000);
    let rest = ms.rem_euclid(86_400_000);
    // Civil from days (Howard Hinnant's algorithm).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}.{:03}+00:00",
        rest / 3_600_000,
        rest / 60_000 % 60,
        rest / 1000 % 60,
        rest % 1000
    )
}

pub fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as i64)
}

/// The commit `cwd` is on, if it is a git checkout.
pub fn git_sha(cwd: &Path) -> Option<String> {
    let out = std::process::Command::new("git")
        .args(["rev-parse", "HEAD"])
        .current_dir(cwd)
        .stderr(std::process::Stdio::null())
        .output()
        .ok()?;
    let sha = String::from_utf8(out.stdout).ok()?.trim().to_string();
    (out.status.success() && !sha.is_empty()).then_some(sha)
}

/// Add one line to `<dir>/sessions.jsonl`, creating the directory and file when needed.
pub fn append(dir: &Path, session: &Session) -> std::io::Result<()> {
    std::fs::create_dir_all(dir)?;
    let mut line = serde_json::to_string(session).map_err(std::io::Error::other)?;
    line.push('\n');
    // One write call: two commands finishing together cannot interleave inside a line.
    std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(dir.join(FILE))?
        .write_all(line.as_bytes())
}

/// Every readable session, oldest first. A missing file is no sessions; a torn or foreign line is skipped.
pub fn read(dir: &Path) -> Vec<Session> {
    let Ok(text) = std::fs::read_to_string(dir.join(FILE)) else {
        return Vec::new();
    };
    let mut sessions: Vec<Session> = text
        .lines()
        .filter_map(|l| serde_json::from_str(l).ok())
        .collect();
    sessions.sort_by_key(|s| s.window_ms().map(|w| w.0));
    sessions
}

/// Log one finished command as a session in `dir`. `id` is the engine's own session id when it
/// gave one (so `sherlock accept` and the engine agree), else `s-<start ms>`.
pub fn record(
    dir: &Path,
    cwd: &Path,
    label: &str,
    (started, finished): (i64, i64),
    exit_code: i32,
    id: Option<&str>,
) -> std::io::Result<()> {
    let id = id
        .filter(|i| crate::runner::id_ok(i))
        .map_or_else(|| new_id(started), String::from);
    append(
        dir,
        &Session {
            id,
            command: label.to_string(),
            started_at: format_utc(started),
            finished_at: format_utc(finished),
            exit_code,
            git_sha: git_sha(cwd),
            cwd: cwd.display().to_string(),
        },
    )
}

/// The newest session whose command starts with `test` (what `accept` approves).
pub fn latest_test(dir: &Path) -> Option<Session> {
    read(dir)
        .into_iter()
        .rfind(|s| s.command == "test" || s.command.starts_with("test "))
}

/// `s-<start ms>`: unique per start time, and a valid id for the API paths.
pub fn new_id(started_ms: i64) -> String {
    format!("s-{started_ms}")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample(id: &str, start: &str) -> Session {
        Session {
            id: id.into(),
            command: "test".into(),
            started_at: start.into(),
            finished_at: start.into(),
            exit_code: 0,
            cwd: "/x".into(),
            git_sha: None,
        }
    }

    #[test]
    fn format_utc_round_trips_through_epoch_ms() {
        for ms in [0, 1_796_551_500_123, 951_782_400_000, 1_709_251_199_999] {
            assert_eq!(epoch_ms(&format_utc(ms)), Some(ms), "{}", format_utc(ms));
        }
        assert_eq!(format_utc(0), "1970-01-01T00:00:00.000+00:00");
    }

    #[test]
    fn append_then_read_gives_oldest_first_and_skips_bad_lines() {
        let dir = std::env::temp_dir().join(format!("sherlock-sessions-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        assert!(read(&dir).is_empty());
        append(&dir, &sample("late", "2026-12-06T10:00:00.000+00:00")).unwrap();
        append(&dir, &sample("early", "2026-12-05T10:00:00.000+00:00")).unwrap();
        let mut f = std::fs::OpenOptions::new()
            .append(true)
            .open(dir.join(FILE))
            .unwrap();
        f.write_all(b"{\"id\": \"torn\n").unwrap();
        let ids: Vec<_> = read(&dir).into_iter().map(|s| s.id).collect();
        assert_eq!(ids, ["early", "late"]);
    }

    #[test]
    fn new_ids_are_valid_api_ids() {
        assert!(crate::runner::id_ok(&new_id(1_796_551_500_123)));
    }
}
