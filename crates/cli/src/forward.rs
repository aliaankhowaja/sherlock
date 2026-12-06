//! The `sherlock` commands that hand work to the Python engine: `rec`, `test`, `check`, `why`.
//!
//! The only link to Python is the one in `docs/internal/notes/python-rust-contract.md`: run
//! `sherlock-rec <verb> ...` as a subprocess (an argv list, no shell) and read its JSON and exit code.

use app_core::diagnosis::{Diagnosis, DiagnosisStore};
use app_core::ingestion::{LangGraphTransport, fetch_team_run};
use app_core::runner::{Pick, Project, id_ok};
use app_core::sessions::{self, Session};
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

const DEFAULT_PROGRAM: &str = "sherlock-rec";
/// `sherlock-rec diagnose` found nothing to blame: "cannot say". A verdict, not an error.
const EXIT_ABSTAIN: i32 = 75;

/// The `sherlock-rec` program: the flag, then the env var `SHERLOCK_REC`, then `PATH`.
pub fn resolve_program(flag: Option<String>) -> String {
    flag.or_else(|| std::env::var("SHERLOCK_REC").ok().filter(|s| !s.is_empty()))
        .unwrap_or_else(|| DEFAULT_PROGRAM.to_string())
}

fn argv(program: &str, rest: &[&str], tail: &[String]) -> Vec<String> {
    [program]
        .into_iter()
        .chain(rest.iter().copied())
        .map(String::from)
        .chain(tail.iter().cloned())
        .collect()
}

/// `sherlock rec [--replay] [--cassette PATH] <command...>` is `sherlock-rec run ...`.
pub fn rec_argv(
    program: &str,
    replay: bool,
    append: bool,
    cassette: Option<&Path>,
    command: &[String],
) -> Vec<String> {
    let mut flags: Vec<String> = Vec::new();
    if replay {
        flags.push("--replay".into());
    }
    if append {
        flags.push("--append".into());
    }
    if let Some(c) = cassette {
        flags.extend(["--cassette".into(), c.display().to_string()]);
    }
    flags.extend(command.iter().cloned());
    argv(program, &["run"], &flags)
}

/// `sherlock test [pytest args...]` records `pytest ...`.
pub fn test_argv(program: &str, pytest_args: &[String]) -> Vec<String> {
    let mut tail = vec!["pytest".to_string()];
    tail.extend(pytest_args.iter().cloned());
    argv(program, &["run"], &tail)
}

/// `sherlock check ...` is `sherlock-rec check ...`.
pub fn check_argv(program: &str, args: &[String]) -> Vec<String> {
    argv(program, &["check"], args)
}

fn not_found(program: &str) -> String {
    format!(
        "cannot find `{program}`, the Sherlock engine. Install it (`cd python/sherlock && uv tool install .`), \
         put it on PATH, or point to it with --sherlock-rec or the SHERLOCK_REC variable."
    )
}

/// Ctrl-C reaches the whole terminal group. `sherlock-rec` handles it itself (it flushes the recording
/// before it exits), so this wrapper must outlive it instead of dying first.
#[cfg(unix)]
fn ignore_sigint() {
    unsafe extern "C" {
        fn signal(signum: i32, handler: usize) -> usize;
    }
    // SAFETY: plain libc call; SIGINT is 2 and SIG_IGN is 1 on every unix Rust supports.
    unsafe {
        signal(2, 1);
    }
}

#[cfg(not(unix))]
fn ignore_sigint() {}

/// Run the argv with the terminal attached and return its exit code (1 when it cannot start).
pub fn run_attached(argv: &[String]) -> i32 {
    let child = Command::new(&argv[0]).args(&argv[1..]).spawn();
    let mut child = match child {
        Ok(c) => c,
        Err(e) => {
            eprintln!("error: {}", spawn_error(&argv[0], &e));
            return 1;
        }
    };
    ignore_sigint(); // after the spawn, so the child keeps the default
    child.wait().ok().and_then(|s| s.code()).unwrap_or(1)
}

/// `run_attached`, then one line in `<sherlock_dir>/sessions.jsonl` so the web app can group the runs
/// it made. `label` is what the user typed after `sherlock`, e.g. `test -k slow`. A failed write
/// is a warning: it never changes the command's exit code.
pub fn run_as_session(argv: &[String], label: &str, sherlock_dir: &Path) -> i32 {
    let started = sessions::now_ms();
    let exit_code = run_attached(argv);
    let finished = sessions::now_ms();
    let cwd = std::env::current_dir().unwrap_or_default();
    let session = Session {
        id: sessions::new_id(started),
        command: label.to_string(),
        started_at: sessions::format_utc(started),
        finished_at: sessions::format_utc(finished),
        exit_code,
        git_sha: sessions::git_sha(&cwd),
        cwd: cwd.display().to_string(),
    };
    if let Err(e) = sessions::append(sherlock_dir, &session) {
        eprintln!("warning: could not record this session ({e})");
    }
    exit_code
}

fn spawn_error(program: &str, e: &std::io::Error) -> String {
    if e.kind() == std::io::ErrorKind::NotFound {
        not_found(program)
    } else {
        format!("cannot start `{program}`: {e}")
    }
}

/// Everything `why` needs from the command line.
pub struct WhyArgs {
    pub run_id: String,
    pub good_run: Option<String>,
    pub project: Option<PathBuf>,
    /// Where the diagnosis is written; default `<project>/.sherlock`.
    pub out: Option<PathBuf>,
    pub langgraph_url: String,
    pub program: String,
    /// `--operator` passed on to `sherlock-rec diagnose`; None leaves its default.
    pub operator: Option<String>,
}

/// `Err((exit code, plain message))`: what to print and how to exit.
type Failure = (i32, String);

fn fail(message: impl Into<String>) -> Failure {
    (1, message.into())
}

/// Say each step of a running diagnosis in one short line; pass anything else through.
fn show_progress(line: &str) {
    match serde_json::from_str::<serde_json::Value>(line) {
        Ok(e) if e["event"] == "start" => {
            eprintln!("diagnosing {}", e["thread_id"].as_str().unwrap_or("?"))
        }
        Ok(e) if e["event"] == "trial" => eprintln!(
            "  trial {}: restore {} -> {}",
            e["n"],
            e["restored"]
                .as_array()
                .map(|a| a
                    .iter()
                    .filter_map(|n| n.as_str())
                    .collect::<Vec<_>>()
                    .join(" + "))
                .unwrap_or_default(),
            e["label"].as_str().unwrap_or("?")
        ),
        Ok(e) if e["event"].is_string() => {}
        _ => eprintln!("{line}"),
    }
}

/// Diagnose one run with the same argv the web app's Run button uses. `Ok` carries the exit code
/// (0 found, 75 cannot say) and the diagnosis read back from the artifact file.
pub fn why(
    args: &WhyArgs,
    transport: &dyn LangGraphTransport,
) -> Result<(i32, Diagnosis), Failure> {
    if !id_ok(&args.run_id) {
        return Err(fail(format!("`{}` is not a valid run id.", args.run_id)));
    }
    let dir = args
        .project
        .clone()
        .or_else(|| Project::discover(Path::new(".sherlock")))
        .ok_or_else(|| {
            fail(
                "no recorded project here. Record your app first with `sherlock rec <command>`, \
                 then run this in the same folder, or pass --project DIR.",
            )
        })?;
    let run = fetch_team_run(transport, &args.run_id).map_err(|e| {
        fail(format!(
            "cannot read run {} from the LangGraph server at {} ({e}). Start your app with \
             `sherlock rec --replay <command>`, or pass --langgraph-url.",
            args.run_id, args.langgraph_url
        ))
    })?;
    let graph_id = run.metadata["graph_id"]
        .as_str()
        .ok_or_else(|| {
            fail(format!(
                "run {} has no graph id, so Sherlock cannot find its check.",
                args.run_id
            ))
        })?
        .to_string();
    let project = Project {
        sherlock_dir: args.out.clone().unwrap_or_else(|| dir.join(".sherlock")),
        dir,
        program: args.program.clone(),
        langgraph_url: args.langgraph_url.clone(),
    };
    let problems = project.problems(&graph_id);
    if !problems.is_empty() {
        let list: String = problems.iter().map(|p| format!("\n  - {p}")).collect();
        return Err(fail(format!(
            "this project cannot diagnose {graph_id} yet:{list}"
        )));
    }
    let argv = match &args.good_run {
        Some(g) if !id_ok(g) => return Err(fail(format!("`{g}` is not a valid run id."))),
        Some(g) if *g == args.run_id => {
            return Err(fail(
                "the failed run and the passing run must be different runs.",
            ));
        }
        Some(g) => project.diagnose_argv(
            &Pick {
                graph_id,
                failed: args.run_id.clone(),
                good: g.clone(),
            },
            args.operator.as_deref(),
        ),
        // The engine picks a passing run of the same input (`--discover-good`).
        None => {
            project.diagnose_argv_discovering(&graph_id, &args.run_id, args.operator.as_deref())
        }
    }
    .map_err(fail)?;
    let mut child = Command::new(&argv[0])
        .args(&argv[1..])
        .stdin(Stdio::null())
        .stdout(Stdio::null()) // the artifact file is the answer; stdout repeats it
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| fail(spawn_error(&argv[0], &e)))?;
    let mut last_log = String::new();
    for line in BufReader::new(child.stderr.take().expect("piped"))
        .lines()
        .map_while(Result::ok)
    {
        show_progress(&line);
        if serde_json::from_str::<serde_json::Value>(&line).is_err() {
            last_log = line;
        }
    }
    let code = child.wait().ok().and_then(|s| s.code()).unwrap_or(1);
    if !matches!(code, 0 | EXIT_ABSTAIN) {
        let why = last_log.trim_start_matches("sherlock-rec: ");
        return Err((code, format!("the diagnosis did not finish: {why}")));
    }
    let diagnosis = DiagnosisStore::new(&project.sherlock_dir)
        .get(&args.run_id)
        .map_err(|e| {
            fail(format!(
                "the engine finished but its diagnosis cannot be read: {e}"
            ))
        })?;
    if args.good_run.is_none() && diagnosis.summary.reason_code.as_deref() == Some("no_known_good")
    {
        eprintln!(
            "No earlier run of this same input passed. Give one with --good-run <run-id>, \
             or record the test again after it passes."
        );
    }
    Ok((code, diagnosis))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn s(items: &[&str]) -> Vec<String> {
        items.iter().map(|i| i.to_string()).collect()
    }

    #[test]
    fn rec_has_no_dashes_and_passes_replay_and_cassette_first() {
        assert_eq!(
            rec_argv("rec", false, false, None, &s(&["python", "app.py"])),
            s(&["rec", "run", "python", "app.py"])
        );
        assert_eq!(
            rec_argv(
                "rec",
                true,
                false,
                Some(Path::new("c.db")),
                &s(&["langgraph", "dev"])
            ),
            s(&[
                "rec",
                "run",
                "--replay",
                "--cassette",
                "c.db",
                "langgraph",
                "dev"
            ])
        );
        assert_eq!(
            rec_argv("rec", false, true, None, &s(&["python", "app.py"])),
            s(&["rec", "run", "--append", "python", "app.py"])
        );
    }

    #[test]
    fn test_and_check_forward_their_arguments() {
        assert_eq!(
            test_argv("rec", &s(&["-k", "slow"])),
            s(&["rec", "run", "pytest", "-k", "slow"])
        );
        assert_eq!(test_argv("rec", &[]), s(&["rec", "run", "pytest"]));
        assert_eq!(
            check_argv("rec", &s(&["-c", "z.yaml"])),
            s(&["rec", "check", "-c", "z.yaml"])
        );
    }

    #[test]
    fn the_program_is_the_flag_then_the_env_then_path() {
        // One test owns the env var: tests in this binary run in parallel.
        unsafe { std::env::remove_var("SHERLOCK_REC") };
        assert_eq!(resolve_program(None), "sherlock-rec");
        unsafe { std::env::set_var("SHERLOCK_REC", "/x/rec") };
        assert_eq!(resolve_program(None), "/x/rec");
        assert_eq!(resolve_program(Some("/flag/rec".into())), "/flag/rec");
        unsafe { std::env::remove_var("SHERLOCK_REC") };
    }

    // The fake `sherlock-rec` below is a shell script: these tests run on unix only.
    #[cfg(unix)]
    mod with_a_fake_engine {
        use super::*;
        use std::os::unix::fs::PermissionsExt;

        /// A script written in one test can be held open by a fork in another: run these one at a time.
        fn serial() -> std::sync::MutexGuard<'static, ()> {
            static LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
            LOCK.lock().unwrap_or_else(|e| e.into_inner())
        }

        const FOUND: &str = "01a2483e-4231-7641-9997-d342807dbe66";
        const GOOD: &str = "good-run";

        struct FakeLangGraph;
        impl LangGraphTransport for FakeLangGraph {
            fn post_json(
                &self,
                _: &str,
                _: serde_json::Value,
            ) -> anyhow::Result<serde_json::Value> {
                anyhow::bail!("not used")
            }
            fn get_json(&self, path: &str) -> anyhow::Result<serde_json::Value> {
                let id = path.trim_start_matches("/threads/");
                Ok(serde_json::json!({"thread_id": id, "metadata": {"graph_id": "g"}}))
            }
        }

        /// A project with a recording and a check, and a fake engine that logs each verb's argv to
        /// `<dir>/<verb>.argv`, answers `outcomes` with `outcomes`, and for `diagnose` writes the
        /// contract sample `artifact` into `--out` and exits with `diagnose_exit`.
        fn setup(
            name: &str,
            outcomes: &str,
            artifact: &str,
            id: &str,
            diagnose_exit: i32,
        ) -> (PathBuf, WhyArgs) {
            let dir =
                std::env::temp_dir().join(format!("sherlock-cli-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(dir.join(".sherlock")).unwrap();
            std::fs::create_dir_all(dir.join("checks")).unwrap();
            std::fs::write(dir.join(".sherlock/cassette.db"), "").unwrap();
            std::fs::write(dir.join("checks/g.yaml"), "assert: []\n").unwrap();
            let sample = Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("../../contract/samples")
                .join(artifact);
            let program = dir.join("fake-rec");
            let script = format!(
                "#!/bin/sh\nprintf '%s\\n' \"$@\" > '{d}'/\"$1\".argv\n\
                 case \"$1\" in\n\
                 outcomes) echo '{outcomes}';;\n\
                 diagnose) while [ $# -gt 0 ]; do [ \"$1\" = --out ] && out=$2; shift; done\n\
                 mkdir -p \"$out/diagnoses\"; cp '{s}' \"$out/diagnoses/{id}.json\"\n\
                 echo '{{\"event\":\"start\",\"thread_id\":\"x\"}}' >&2; echo 'sherlock-rec: engine says no' >&2\n\
                 exit {diagnose_exit};;\n\
                 esac\n",
                d = dir.display(),
                s = sample.display(),
            );
            std::fs::write(&program, script).unwrap();
            std::fs::set_permissions(&program, std::fs::Permissions::from_mode(0o755)).unwrap();
            let args = WhyArgs {
                run_id: id.into(),
                good_run: None,
                project: Some(dir.clone()),
                out: None,
                langgraph_url: "http://fake".into(),
                program: program.display().to_string(),
                operator: None,
            };
            (dir, args)
        }

        fn logged(dir: &Path, verb: &str) -> Vec<String> {
            let text = std::fs::read_to_string(dir.join(format!("{verb}.argv"))).unwrap();
            text.lines().map(String::from).collect()
        }

        #[test]
        fn a_command_is_logged_as_a_session_with_its_exit_code_and_window() {
            let _serial = serial();
            let dir =
                std::env::temp_dir().join(format!("sherlock-cli-sess-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).unwrap();
            let program = dir.join("fake-rec");
            std::fs::write(&program, "#!/bin/sh\nsleep 0.05\nexit 3\n").unwrap();
            std::fs::set_permissions(&program, std::fs::Permissions::from_mode(0o755)).unwrap();
            let argv = test_argv(&program.display().to_string(), &s(&["-k", "slow"]));
            let out = dir.join("state");
            assert_eq!(run_as_session(&argv, "test -k slow", &out), 3);
            assert_eq!(run_as_session(&argv, "test -k slow", &out), 3);
            let sessions = sessions::read(&out);
            assert_eq!(sessions.len(), 2);
            let first = &sessions[0];
            assert_eq!(
                (first.command.as_str(), first.exit_code),
                ("test -k slow", 3)
            );
            let (start, end) = first.window_ms().unwrap();
            assert!(end - start >= 50, "window {start}..{end}");
            assert_eq!(
                first.cwd,
                std::env::current_dir().unwrap().display().to_string()
            );
        }

        #[test]
        fn a_session_that_cannot_be_written_does_not_change_the_exit_code() {
            let _serial = serial();
            let blocker =
                std::env::temp_dir().join(format!("sherlock-cli-blk-{}", std::process::id()));
            std::fs::write(&blocker, "a file, not a directory").unwrap();
            let argv = s(&["/bin/sh", "-c", "exit 4"]);
            assert_eq!(run_as_session(&argv, "rec x", &blocker.join("sub")), 4);
        }

        #[test]
        fn why_runs_exactly_the_argv_the_server_would_for_the_same_pick() {
            let _serial = serial();
            let (dir, args) = setup("same", "[]", "diagnosis-found-joint.json", FOUND, 0);
            let args = WhyArgs {
                good_run: Some(GOOD.into()),
                ..args
            };
            let (code, d) = why(&args, &FakeLangGraph).unwrap();
            assert_eq!((code, d.summary.status.as_str()), (0, "found"));
            let project = Project {
                dir: dir.clone(),
                program: args.program.clone(),
                langgraph_url: "http://fake".into(),
                sherlock_dir: dir.join(".sherlock"),
            };
            let pick = Pick {
                graph_id: "g".into(),
                failed: FOUND.into(),
                good: GOOD.into(),
            };
            let server_argv = project.diagnose_argv(&pick, None).unwrap();
            assert_eq!(logged(&dir, "diagnose"), server_argv[1..]);
        }

        #[test]
        fn without_good_run_the_engine_is_asked_to_find_one() {
            let _serial = serial();
            let (dir, args) = setup("auto", "[]", "diagnosis-found-joint.json", FOUND, 0);
            why(&args, &FakeLangGraph).unwrap();
            let argv = logged(&dir, "diagnose");
            assert!(argv.contains(&"--discover-good".to_string()), "{argv:?}");
            assert!(!argv.contains(&"--good-run".to_string()), "{argv:?}");
            assert!(!dir.join("outcomes.argv").exists());
        }

        #[test]
        fn no_same_input_pass_is_still_a_cannot_say_with_exit_75() {
            let _serial = serial();
            let id = "01a2483e-4e73-7490-838b-09dd45d74741";
            // The abstain sample's reason is unrecorded_call; this case needs the engine's no_known_good.
            let text = std::fs::read_to_string(
                Path::new(env!("CARGO_MANIFEST_DIR"))
                    .join("../../contract/samples/diagnosis-abstain.json"),
            )
            .unwrap()
            .replace("\"unrecorded_call\"", "\"no_known_good\"");
            let artifact = std::env::temp_dir().join(format!(
                "sherlock-cli-no-known-good-{}.json",
                std::process::id()
            ));
            std::fs::write(&artifact, text).unwrap();
            let (_, args) = setup("nopass", "[]", artifact.to_str().unwrap(), id, 75);
            let (code, d) = why(&args, &FakeLangGraph).unwrap();
            assert_eq!(code, 75);
            assert_eq!(d.summary.reason_code.as_deref(), Some("no_known_good"));
        }

        #[test]
        fn a_missing_check_or_recording_is_explained_with_the_fix() {
            let _serial = serial();
            let (dir, args) = setup("nocheck", "[]", "diagnosis-found-joint.json", FOUND, 0);
            std::fs::remove_file(dir.join("checks/g.yaml")).unwrap();
            let (_, message) = why(&args, &FakeLangGraph).err().unwrap();
            assert!(message.contains("no check for g: add"), "{message}");
        }

        #[test]
        fn the_operator_is_passed_on_to_the_engine() {
            let _serial = serial();
            let (dir, args) = setup("operator", "[]", "diagnosis-found-joint.json", FOUND, 0);
            let args = WhyArgs {
                good_run: Some(GOOD.into()),
                operator: Some("output".into()),
                ..args
            };
            why(&args, &FakeLangGraph).unwrap();
            let argv = logged(&dir, "diagnose");
            assert_eq!(argv[argv.len() - 2..], ["--operator", "output"]);
        }

        #[test]
        fn cannot_say_is_a_verdict_and_keeps_exit_code_75() {
            let id = "01a2483e-4e73-7490-838b-09dd45d74741";
            let (_, args) = setup("abstain", "[]", "diagnosis-abstain.json", id, 75);
            let args = WhyArgs {
                good_run: Some(GOOD.into()),
                ..args
            };
            let (code, d) = why(&args, &FakeLangGraph).unwrap();
            assert_eq!((code, d.summary.status.as_str()), (75, "abstain"));
        }

        #[test]
        fn an_engine_error_comes_back_with_its_exit_code_and_message() {
            let _serial = serial();
            let (_, args) = setup("broken", "[]", "diagnosis-found-joint.json", FOUND, 1);
            let args = WhyArgs {
                good_run: Some(GOOD.into()),
                ..args
            };
            let (code, message) = why(&args, &FakeLangGraph).err().unwrap();
            assert_eq!(code, 1);
            assert!(message.contains("engine says no"), "{message}");
        }

        #[test]
        fn forwarded_commands_return_the_engine_exit_code() {
            let _serial = serial();
            for code in [0, 100, 75, 2] {
                assert_eq!(
                    run_attached(&s(&["sh", "-c", &format!("exit {code}")])),
                    code
                );
            }
            assert_eq!(run_attached(&s(&["/no/such/sherlock-rec", "run", "x"])), 1);
        }
    }
}
