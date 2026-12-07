//! Start, watch and stop the user's LangGraph app as a child process, the same way on Windows, macOS and Linux.
//!
//! The child runs in its own process group, so a Ctrl-C meant for it (`kill(-pgid, SIGINT)` on unix,
//! `CTRL_BREAK_EVENT` on Windows) reaches the launcher and the server under it, and never Sherlock itself. It gets
//! the environment Sherlock was started with. Nothing here goes through a shell.

use std::io::{Read, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpListener, TcpStream};
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// A port nothing listens on right now, found by letting the OS pick one.
pub fn free_port() -> std::io::Result<u16> {
    Ok(TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?
        .local_addr()?
        .port())
}

/// The argv that serves the project's recorded runs: `sherlock-rec run --replay` around the LangGraph dev
/// server on `port`. The engine finds `langgraph` itself (`--app-port`), as it does for `test`.
pub fn replay_argv(program: &str, cassette: &Path, port: u16) -> Vec<String> {
    vec![
        program.to_string(),
        "run".into(),
        "--replay".into(),
        "--cassette".into(),
        cassette.display().to_string(),
        "--app-port".into(),
        port.to_string(),
    ]
}

/// Does `http://127.0.0.1:<port>/ok` answer 200? (a plain GET over a socket: the app is always local)
pub fn healthy(port: u16) -> bool {
    let addr = SocketAddr::from((Ipv4Addr::LOCALHOST, port));
    let Ok(mut s) = TcpStream::connect_timeout(&addr, Duration::from_secs(1)) else {
        return false;
    };
    let _ = s.set_read_timeout(Some(Duration::from_secs(2)));
    let req = format!("GET /ok HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n");
    let mut head = [0u8; 12];
    s.write_all(req.as_bytes()).is_ok()
        && s.read_exact(&mut head).is_ok()
        && head.ends_with(b" 200")
}

/// Run `argv` in `cwd` with its output appended to `log`, in its own process group.
pub fn spawn(argv: &[String], cwd: &Path, log: &Path) -> std::io::Result<Child> {
    let (program, args) = argv
        .split_first()
        .ok_or_else(|| std::io::Error::other("the app command is empty"))?;
    if let Some(dir) = log.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let out = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(log)?;
    let mut command = Command::new(program);
    command
        .args(args)
        .current_dir(cwd)
        .stdin(Stdio::null())
        .stdout(out.try_clone()?)
        .stderr(out);
    #[cfg(unix)]
    std::os::unix::process::CommandExt::process_group(&mut command, 0);
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut command, 0x0000_0200); // CREATE_NEW_PROCESS_GROUP
    command.spawn()
}

/// Ask the child's whole group to stop like Ctrl-C does (so it flushes what it recorded). False when it could not.
#[cfg(unix)]
fn interrupt(child: &Child) -> bool {
    signal_group(child, 2)
}

#[cfg(unix)]
fn signal_group(child: &Child, signal: i32) -> bool {
    unsafe extern "C" {
        fn kill(pid: i32, sig: i32) -> i32;
    }
    // SAFETY: plain libc call; a negative pid is the process group, and the child leads its own (`process_group(0)`).
    unsafe { kill(-(child.id() as i32), signal) == 0 }
}

#[cfg(windows)]
fn interrupt(child: &Child) -> bool {
    unsafe extern "system" {
        fn GenerateConsoleCtrlEvent(event: u32, process_group: u32) -> i32;
    }
    // SAFETY: plain kernel32 call; the child leads its own process group (CREATE_NEW_PROCESS_GROUP), so
    // CTRL_BREAK_EVENT (1) reaches it and what it started, not us.
    unsafe { GenerateConsoleCtrlEvent(1, child.id()) != 0 }
}

/// End the child and everything it started, now.
#[cfg(unix)]
fn terminate(child: &mut Child) {
    signal_group(child, 9);
    let _ = child.kill();
}

#[cfg(windows)]
fn terminate(child: &mut Child) {
    // `/T` takes the launcher's children too; `Child::kill` alone would leave the server holding its port.
    let _ = Command::new("taskkill")
        .args(["/PID", &child.id().to_string(), "/T", "/F"])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
    let _ = child.kill();
}

/// Stop the child: Ctrl-C to its group, then a kill after `grace`. Returns when it has exited.
pub fn stop(child: &mut Child, grace: Duration) {
    if child.try_wait().is_ok_and(|s| s.is_some()) {
        return;
    }
    if interrupt(child) {
        let end = Instant::now() + grace;
        while Instant::now() < end {
            if child.try_wait().is_ok_and(|s| s.is_some()) {
                return;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
    }
    terminate(child);
    let _ = child.wait();
}

/// Wait until the app answers on `port`. `Err` says why not: it exited, or `timeout` ran out. The child is
/// behind a lock that is held only for a look, so another thread can stop it meanwhile.
pub fn wait_ready(child: &Mutex<Child>, port: u16, timeout: Duration) -> Result<(), String> {
    let end = Instant::now() + timeout;
    loop {
        let exited = child.lock().expect("app lock").try_wait();
        if let Ok(Some(status)) = exited {
            return Err(format!("the app exited while starting ({status})"));
        }
        if healthy(port) {
            return Ok(());
        }
        if Instant::now() >= end {
            return Err(format!(
                "the app did not answer on port {port} within {} s",
                timeout.as_secs()
            ));
        }
        std::thread::sleep(Duration::from_millis(250));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dir(name: &str) -> std::path::PathBuf {
        let d =
            std::env::temp_dir().join(format!("sherlock-appproc-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    /// Answer `200` to every request on `port`, for as long as the test runs.
    fn serve_ok() -> u16 {
        let l = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let port = l.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for mut s in l.incoming().flatten() {
                let mut buf = [0u8; 256];
                let _ = s.read(&mut buf);
                let _ = s.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok");
            }
        });
        port
    }

    #[test]
    fn a_free_port_can_be_bound_and_two_differ_while_held() {
        let a = free_port().unwrap();
        let held = TcpListener::bind((Ipv4Addr::LOCALHOST, a)).unwrap();
        assert_ne!(free_port().unwrap(), a);
        drop(held);
    }

    #[test]
    fn the_replay_argv_keeps_a_path_with_spaces_as_one_argument() {
        let cassette = Path::new("C:\\Users\\Pat Smith\\my app\\.sherlock").join("cassette.db");
        let argv = replay_argv("sherlock-rec", &cassette, 4711);
        assert_eq!(argv[..4], ["sherlock-rec", "run", "--replay", "--cassette"]);
        assert_eq!(argv[4], cassette.display().to_string());
        assert_eq!(argv[5..], ["--app-port", "4711"]);
    }

    #[test]
    fn health_is_a_200_on_ok_and_nothing_listening_is_not_healthy() {
        assert!(healthy(serve_ok()));
        assert!(!healthy(free_port().unwrap()));
    }

    #[test]
    fn an_empty_command_is_refused_and_a_missing_program_is_an_error() {
        let d = dir("empty");
        assert!(spawn(&[], &d, &d.join("app.log")).is_err());
        assert!(spawn(&["no-such-program-anywhere".into()], &d, &d.join("app.log")).is_err());
    }

    #[test]
    fn wait_ready_reports_an_app_that_exits_and_one_that_never_answers() {
        let d = dir("ready");
        #[cfg(unix)]
        let argv = ["sh", "-c", "exit 3"].map(String::from);
        #[cfg(windows)]
        let argv = ["cmd", "/C", "exit 3"].map(String::from);
        let child = Mutex::new(spawn(&argv, &d, &d.join("app.log")).unwrap());
        let err = wait_ready(&child, free_port().unwrap(), Duration::from_secs(20)).unwrap_err();
        assert!(err.contains("exited"), "{err}");
        #[cfg(unix)]
        let argv = ["sleep", "30"].map(String::from);
        #[cfg(windows)]
        let argv = ["ping", "-n", "30", "127.0.0.1"].map(String::from);
        let child = Mutex::new(spawn(&argv, &d, &d.join("app.log")).unwrap());
        let err = wait_ready(&child, free_port().unwrap(), Duration::from_millis(300)).unwrap_err();
        assert!(err.contains("did not answer"), "{err}");
        let mut child = child.into_inner().unwrap();
        stop(&mut child, Duration::from_millis(200));
        assert!(child.try_wait().unwrap().is_some());
    }

    /// Unix stands in for the real thing: a shell that traps SIGINT like a server that flushes on Ctrl-C.
    #[cfg(unix)]
    mod unix {
        use super::*;

        fn script(d: &Path, body: &str) -> Vec<String> {
            let p = d.join("fake app.sh"); // a space in the path, as on a laptop
            std::fs::write(&p, body).unwrap();
            vec!["sh".into(), p.display().to_string()]
        }

        #[test]
        fn it_inherits_the_environment_logs_output_and_stops_on_ctrl_c_after_flushing() {
            let d = dir("ctrlc");
            let argv = script(
                &d,
                "trap 'echo flushed; exit 0' INT\necho \"booting $SHERLOCK_TEST_STUB\"\nwhile true; do sleep 0.1; done\n",
            );
            let log = d.join("sub dir").join("app.log");
            // The child inherits our environment: set it for the spawn only (tests share the process).
            unsafe { std::env::set_var("SHERLOCK_TEST_STUB", "stub-url") };
            let mut child = spawn(&argv, &d, &log).unwrap();
            unsafe { std::env::remove_var("SHERLOCK_TEST_STUB") };
            std::thread::sleep(Duration::from_millis(400));
            stop(&mut child, Duration::from_secs(10));
            let text = std::fs::read_to_string(&log).unwrap();
            assert!(text.contains("booting stub-url"), "{text}");
            assert!(text.contains("flushed"), "Ctrl-C reached the app: {text}");
        }

        #[test]
        fn an_app_that_ignores_ctrl_c_is_killed_after_the_grace_period_with_what_it_started() {
            let d = dir("kill");
            let argv = script(
                &d,
                "trap '' INT\nsleep 30 &\necho $! > \"$(dirname \"$0\")/grandchild\"\nwait\n",
            );
            let mut child = spawn(&argv, &d, &d.join("app.log")).unwrap();
            std::thread::sleep(Duration::from_millis(400));
            let t = Instant::now();
            stop(&mut child, Duration::from_millis(500));
            assert!(
                t.elapsed() >= Duration::from_millis(500),
                "given the grace period first"
            );
            assert!(t.elapsed() < Duration::from_secs(10));
            assert!(child.try_wait().unwrap().is_some());
            let pid: i32 = std::fs::read_to_string(d.join("grandchild"))
                .unwrap()
                .trim()
                .parse()
                .unwrap();
            std::thread::sleep(Duration::from_millis(200));
            unsafe extern "C" {
                fn kill(pid: i32, sig: i32) -> i32;
            }
            // SAFETY: signal 0 only checks that the process exists.
            assert_ne!(
                unsafe { kill(pid, 0) },
                0,
                "the process under the launcher is gone too"
            );
        }

        #[test]
        fn stopping_an_app_that_already_exited_returns_at_once() {
            let d = dir("gone");
            let mut child = spawn(&["true".to_string()], &d, &d.join("app.log")).unwrap();
            std::thread::sleep(Duration::from_millis(300));
            let t = Instant::now();
            stop(&mut child, Duration::from_secs(10));
            assert!(t.elapsed() < Duration::from_secs(2));
        }
    }

    /// Compiled and run only on Windows (CI): a process group, CTRL_BREAK, then taskkill for the tree.
    #[cfg(windows)]
    mod windows {
        use super::*;

        #[test]
        fn a_child_in_its_own_group_is_stopped_with_what_it_started() {
            let d = dir("win");
            // `cmd` starts `ping`: the tree has two levels, like `sherlock-rec` and the server under it.
            let argv = ["cmd", "/C", "ping -n 60 127.0.0.1 > NUL"].map(String::from);
            let mut child = spawn(&argv, &d, &d.join("app.log")).unwrap();
            std::thread::sleep(Duration::from_millis(500));
            let t = Instant::now();
            stop(&mut child, Duration::from_secs(2));
            assert!(t.elapsed() < Duration::from_secs(15));
            assert!(child.try_wait().unwrap().is_some());
        }
    }
}
