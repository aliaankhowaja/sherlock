//! `sherlock doctor`: is this machine ready to run the demo? One line per check, with the fix.

use std::path::Path;

pub struct Check {
    pub ok: bool,
    /// A failed required check makes `doctor` exit 1; a failed optional one is only a note.
    pub required: bool,
    pub name: &'static str,
    pub detail: String,
}

/// `program` is the resolved `sherlock-rec` (flag, `SHERLOCK_REC`, or `PATH`).
pub fn checks(program: &str, ui_embedded: bool, cwd: &Path) -> Vec<Check> {
    let engine = std::process::Command::new(program)
        .arg("--help")
        .output()
        .map_err(|e| e.to_string())
        .and_then(|o| {
            o.status
                .success()
                .then_some(())
                .ok_or_else(|| format!("`{program} --help` exited with {}", o.status))
        });
    let project = app_core::setup::find_langgraph_json(cwd);
    vec![
        Check {
            ok: engine.is_ok(),
            required: true,
            name: "sherlock-rec",
            detail: match engine {
                Ok(()) => format!("engine found ({program})"),
                Err(e) => format!(
                    "{e}. Fix: run `python scripts/install.py`, or `uv tool install python/sherlock`, \
                     then open a new terminal; or point to it with SHERLOCK_REC"
                ),
            },
        },
        Check {
            ok: ui_embedded,
            required: true,
            name: "web app",
            detail: if ui_embedded {
                "web app is built into this binary".into()
            } else {
                "this binary has no web app. Fix: `cd ui && npm ci && npm run build`, then \
                 `cargo build --release -p cli` (or just run `python scripts/install.py`)"
                    .into()
            },
        },
        Check {
            ok: project.is_some(),
            required: false,
            name: "langgraph.json",
            detail: match project {
                Some(p) => format!("found {}", p.display()),
                None => {
                    "none here or in a parent folder. Fine for this check; to debug an app, `cd` \
                         into its folder first (for example examples/course-advisor)"
                        .into()
                }
            },
        },
    ]
}

/// The lines to print and whether every required check passed.
pub fn report(checks: &[Check]) -> (String, bool) {
    let mut out = String::new();
    for c in checks {
        let tag = match (c.ok, c.required) {
            (true, _) => "ok  ",
            (false, true) => "FAIL",
            (false, false) => "note",
        };
        out += &format!("  {tag}  {:<15} {}\n", c.name, c.detail);
    }
    (out, checks.iter().all(|c| c.ok || !c.required))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_missing_engine_fails_and_a_missing_project_is_only_a_note() {
        let dir = std::env::temp_dir();
        let (text, ok) = report(&checks("sherlock-rec-does-not-exist", true, &dir));
        assert!(!ok);
        assert!(text.contains("FAIL  sherlock-rec"));
        assert!(text.contains("note  langgraph.json") || text.contains("ok    langgraph.json"));
    }

    #[test]
    fn a_missing_web_app_fails() {
        let (_, ok) = report(&[Check {
            ok: false,
            required: true,
            name: "web app",
            detail: String::new(),
        }]);
        assert!(!ok);
    }
}
