//! `sherlock ui` and `sherlock why` from a project folder: find `langgraph.json`, and run the user's app in replay
//! mode on a free port for as long as the command needs it. The app gets the environment the command was started
//! with and is stopped on the way out, Ctrl-C included.

use app_core::appproc;
use std::path::{Path, PathBuf};
use std::time::Duration;

/// How long the app gets to start answering.
const READY: Duration = Duration::from_secs(120);
/// How long it gets to flush its runs after Ctrl-C before it is killed.
const GRACE: Duration = Duration::from_secs(30);

/// The project folder: the one holding the nearest `langgraph.json`, looking up from `--project` or from here.
pub fn locate(project: Option<&Path>) -> Option<PathBuf> {
    let start = match project {
        Some(p) => p.to_path_buf(),
        None => std::env::current_dir().ok()?,
    };
    let file = app_core::setup::find_langgraph_json(&start)?;
    file.parent().map(Path::to_path_buf)
}

/// Run `work(url)` against the project's app served from its recording, then stop the app. `Err` is a plain
/// message: nothing recorded yet, the app would not start, or Ctrl-C.
pub async fn with_replay_app<T: Send + 'static>(
    project: &Path,
    program: &str,
    work: impl FnOnce(String) -> T + Send + 'static,
) -> Result<T, String> {
    let cassette = project.join(".sherlock").join("cassette.db");
    if !cassette.is_file() {
        return Err(format!(
            "nothing is recorded yet ({} is missing): run `sherlock test` first, or pass --langgraph-url",
            cassette.display()
        ));
    }
    let port = appproc::free_port().map_err(|e| format!("no free port: {e}"))?;
    let argv = appproc::replay_argv(program, &cassette, port);
    let log = project.join(".sherlock").join("app.log");
    let child = appproc::spawn(&argv, project, &log)
        .map_err(|e| format!("could not start `{program}`: {e} (pass --sherlock-rec PATH)"))?;
    eprintln!("starting your app on port {port} (log: {})", log.display());
    let child = std::sync::Arc::new(std::sync::Mutex::new(child));
    let ready = {
        let child = child.clone();
        tokio::task::spawn_blocking(move || appproc::wait_ready(&child, port, READY))
    };
    let stop = |child: std::sync::Arc<std::sync::Mutex<std::process::Child>>| async move {
        let _ = tokio::task::spawn_blocking(move || {
            appproc::stop(&mut child.lock().expect("app lock"), GRACE)
        })
        .await;
    };
    let url = format!("http://127.0.0.1:{port}");
    let result = tokio::select! {
        r = async {
            ready.await.map_err(|e| e.to_string())??;
            tokio::task::spawn_blocking(move || work(url)).await.map_err(|e| e.to_string())
        } => r,
        _ = tokio::signal::ctrl_c() => Err("interrupted".to_string()),
    };
    stop(child).await;
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dir(name: &str) -> PathBuf {
        let d =
            std::env::temp_dir().join(format!("sherlock-cli-app-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn the_project_is_the_folder_with_langgraph_json_even_from_a_subfolder_with_spaces() {
        let d = dir("locate").join("my project");
        std::fs::create_dir_all(d.join("src").join("sub dir")).unwrap();
        std::fs::write(d.join("langgraph.json"), "{}").unwrap();
        let found = locate(Some(&d.join("src").join("sub dir"))).unwrap();
        assert_eq!(found, std::path::absolute(&d).unwrap());
        assert_eq!(locate(Some(&dir("locate-none"))), None);
    }

    #[tokio::test]
    async fn nothing_recorded_yet_says_to_run_the_tests_first_and_starts_nothing() {
        let d = dir("empty");
        let err = with_replay_app(&d, "no-such-engine", |_| ())
            .await
            .unwrap_err();
        assert!(err.contains("run `sherlock test` first"), "{err}");
    }

    #[tokio::test]
    async fn an_engine_that_cannot_start_is_named() {
        let d = dir("noengine");
        std::fs::create_dir_all(d.join(".sherlock")).unwrap();
        std::fs::write(d.join(".sherlock").join("cassette.db"), "").unwrap();
        let err = with_replay_app(&d, "no-such-engine-anywhere", |_| ())
            .await
            .unwrap_err();
        assert!(
            err.contains("could not start `no-such-engine-anywhere`"),
            "{err}"
        );
    }

    /// A fake engine: a shell script that serves `/ok` is too much for a unit test, so this one exits at once and
    /// the wait for the app says so.
    #[cfg(unix)]
    #[tokio::test]
    async fn an_app_that_exits_while_starting_is_reported_and_the_work_never_runs() {
        use std::os::unix::fs::PermissionsExt;
        let d = dir("exits");
        std::fs::create_dir_all(d.join(".sherlock")).unwrap();
        std::fs::write(d.join(".sherlock").join("cassette.db"), "").unwrap();
        let engine = d.join("fake engine.sh"); // a space in the path
        std::fs::write(
            &engine,
            "#!/bin/sh\necho \"$@\" > \"$(dirname \"$0\")/argv\"\nexit 3\n",
        )
        .unwrap();
        std::fs::set_permissions(&engine, std::fs::Permissions::from_mode(0o755)).unwrap();
        let err = with_replay_app(&d, &engine.display().to_string(), |_| {
            panic!("no app, no work")
        })
        .await
        .unwrap_err();
        assert!(err.contains("exited while starting"), "{err}");
        let argv = std::fs::read_to_string(d.join("argv")).unwrap();
        assert!(argv.starts_with("run --replay --cassette "), "{argv}");
        assert!(argv.contains("--app-port"), "{argv}");
    }
}
