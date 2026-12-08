use clap::{Args, Parser, Subcommand, ValueEnum};

mod app;
mod doctor;
mod forward;
mod init;

#[derive(Parser, Debug)]
#[command(name = "sherlock", about = "Multi-agent team debugger")]
struct Cli {
    #[command(subcommand)]
    command: Commands,
}

#[derive(Subcommand, Debug)]
enum Commands {
    /// Set up this LangGraph project: a tests file, a check file, and what to run next
    Init,
    /// Record any command so Sherlock can replay it offline: `sherlock rec python app.py`
    Rec(RecArgs),
    /// Run your tests (tests/inputs.jsonl, or `--inputs FILE`), or pytest and record it: `sherlock test -k my_test`
    Test(TestArgs),
    /// Keep the answers of the latest test run as the expected ones: `sherlock accept --ids a,b`
    Accept(AcceptArgs),
    /// Explain one failed run: which agents to blame, or "cannot say"
    Why(WhyCliArgs),
    /// Score an output against your check file
    Check(PassArgs),
    /// Check that this machine is ready: engine, web app, and whether this folder is a LangGraph project
    Doctor(DoctorArgs),
    /// Open the web app
    Ui(ServeArgs),
    /// List diagnoses, newest first
    List(ReadArgs),
    /// Show one diagnosis: verdict, per-node status, trial log
    Show(ShowArgs),
    /// Start the API server and serve the embedded React UI (same as `ui`)
    #[command(hide = true)]
    Serve(ServeArgs),
    /// Ingest data from a LangGraph API server
    #[command(hide = true)]
    Ingest(IngestArgs),
    /// Read diagnoses written by `sherlock-rec diagnose`
    #[command(hide = true)]
    Diagnoses(DiagnosesArgs),
}

#[derive(Args, Debug)]
struct RecArgs {
    /// Serve calls from the recording instead of going live
    #[arg(long)]
    replay: bool,

    /// Keep the calls already recorded and add this session's (default: start a fresh recording)
    #[arg(long, conflicts_with = "replay")]
    append: bool,

    /// Recording file (default `.sherlock/cassette.db`)
    #[arg(long)]
    cassette: Option<std::path::PathBuf>,

    /// The `sherlock-rec` program (default: $SHERLOCK_REC, then PATH)
    #[arg(long)]
    sherlock_rec: Option<String>,

    /// Where this session is logged for the web app (`<dir>/sessions.jsonl`)
    #[arg(long, env = "SHERLOCK_DIR", default_value = ".sherlock")]
    sherlock_dir: std::path::PathBuf,

    /// The command to record, as you would type it: `python app.py`, `langgraph dev`
    #[arg(required = true, trailing_var_arg = true, allow_hyphen_values = true)]
    command: Vec<String>,
}

#[derive(Args, Debug)]
struct TestArgs {
    /// Where this session is logged for the web app (`<dir>/sessions.jsonl`)
    #[arg(long, env = "SHERLOCK_DIR", default_value = ".sherlock")]
    sherlock_dir: std::path::PathBuf,

    /// Run the tests in this file through the engine instead of pytest (default: `tests/inputs.jsonl`
    /// when it exists and there are no pytest arguments)
    #[arg(long)]
    inputs: Option<std::path::PathBuf>,

    /// With the tests file: run only the tests of this graph
    #[arg(long)]
    graph: Option<String>,

    /// The project folder (default: this folder)
    #[arg(long)]
    project: Option<std::path::PathBuf>,

    #[command(flatten)]
    pass: PassArgs,
}

#[derive(Args, Debug)]
struct AcceptArgs {
    /// Only these tests (comma separated ids); default: all of the latest run
    #[arg(long, value_delimiter = ',')]
    ids: Vec<String>,

    /// The tests file to write `expected` into (default: the engine's)
    #[arg(long)]
    inputs: Option<std::path::PathBuf>,

    /// The `sherlock-rec` program (default: $SHERLOCK_REC, then PATH)
    #[arg(long)]
    sherlock_rec: Option<String>,

    /// Where test runs are logged (`<dir>/sessions.jsonl`)
    #[arg(long, env = "SHERLOCK_DIR", default_value = ".sherlock")]
    sherlock_dir: std::path::PathBuf,
}

#[derive(Args, Debug)]
struct DoctorArgs {
    /// The `sherlock-rec` program (default: $SHERLOCK_REC, then PATH)
    #[arg(long)]
    sherlock_rec: Option<String>,
}

#[derive(Args, Debug)]
struct PassArgs {
    /// The `sherlock-rec` program (default: $SHERLOCK_REC, then PATH)
    #[arg(long)]
    sherlock_rec: Option<String>,

    /// Passed on unchanged
    #[arg(trailing_var_arg = true, allow_hyphen_values = true)]
    args: Vec<String>,
}

#[derive(Args, Debug)]
struct WhyCliArgs {
    /// The failed run: its thread id, or a test id from `sherlock test` (that test's newest run)
    run_id: String,

    /// A run that passed; default: the newest passing run of the same team
    #[arg(long)]
    good_run: Option<String>,

    /// Recorded project (`.sherlock/cassette.db`, `checks/<graph_id>.yaml`); default: this folder
    #[arg(long)]
    project: Option<std::path::PathBuf>,

    /// Where the diagnosis is written (default `<project>/.sherlock`)
    #[arg(long)]
    out: Option<std::path::PathBuf>,

    /// Base URL of a LangGraph server started with `sherlock rec --replay`. Left out, Sherlock starts your app
    /// itself (replay mode, a free port) and stops it afterwards.
    #[arg(long)]
    langgraph_url: Option<String>,

    /// The `sherlock-rec` program (default: $SHERLOCK_REC, then PATH)
    #[arg(long)]
    sherlock_rec: Option<String>,

    /// How a node is restored: `auto` (default) tries `context` and, when no run setting differs between the two
    /// runs, `output`; `context` patches its run-context behaviour; `output` swaps in its output from the passing
    /// run (for an external API, code or provider that changed)
    #[arg(long, value_parser = app_core::runner::OPERATORS)]
    operator: Option<String>,

    /// Print JSON instead of text
    #[arg(long)]
    json: bool,
}

#[derive(Args, Debug)]
struct ReadArgs {
    /// Sherlock state directory; diagnoses are read from `<dir>/diagnoses/`
    #[arg(long, default_value = ".sherlock")]
    sherlock_dir: std::path::PathBuf,

    /// Print JSON instead of text
    #[arg(long, default_value_t = false)]
    json: bool,
}

#[derive(Args, Debug)]
struct ShowArgs {
    /// Thread id of the diagnosed run
    thread_id: String,

    #[command(flatten)]
    read: ReadArgs,
}

#[derive(Args, Debug)]
struct DiagnosesArgs {
    /// Sherlock state directory; diagnoses are read from `<dir>/diagnoses/`
    #[arg(long, global = true, default_value = ".sherlock")]
    sherlock_dir: std::path::PathBuf,

    /// Print JSON instead of text
    #[arg(long, global = true, default_value_t = false)]
    json: bool,

    #[command(subcommand)]
    command: DiagnosesCommands,
}

#[derive(Subcommand, Debug)]
enum DiagnosesCommands {
    /// List diagnoses, newest first
    List,
    /// Show one diagnosis: verdict, per-node status, trial log
    Show {
        /// Thread id of the diagnosed run
        thread_id: String,
    },
}

#[derive(Args, Debug)]
struct ServeArgs {
    /// Interface to bind
    #[arg(long, default_value = "127.0.0.1")]
    host: String,

    /// Port to bind
    #[arg(long, default_value_t = 3000)]
    port: u16,

    /// Do not open a browser window on startup
    #[arg(long, alias = "no-browser", default_value_t = false)]
    no_open: bool,

    /// Base URL of the LangGraph API server proxied by the dashboard. Left out, and run from a project folder
    /// (one with a `langgraph.json`), Sherlock starts your app itself on a free port: in replay mode to find
    /// causes, and it stops it when you quit. Otherwise `http://127.0.0.1:2024`.
    #[arg(long)]
    langgraph_url: Option<String>,

    /// API key for secured LangGraph servers, sent as X-Api-Key
    #[arg(long)]
    langgraph_api_key: Option<String>,

    /// Where teams, runs, and logs come from. `auto` uses LangSmith when a key is set.
    #[arg(long, value_enum, default_value = "auto")]
    source: IngestSource,

    /// LangSmith API key. Falls back to LANGSMITH_API_KEY, then a `.env` file.
    #[arg(long)]
    langsmith_api_key: Option<String>,

    /// LangSmith API origin
    #[arg(long, default_value = "https://api.smith.langchain.com")]
    langsmith_url: String,

    /// Sherlock state directory; diagnoses are read from `<dir>/diagnoses/`
    #[arg(long, default_value = ".sherlock")]
    sherlock_dir: std::path::PathBuf,

    /// Recorded project for the run button (`.sherlock/cassette.db`, `checks/<graph_id>.yaml`).
    /// Default: `<sherlock-dir>/lab` or the parent of `<sherlock-dir>` if it holds a recording;
    /// otherwise the button is off. Needs --host on loopback.
    #[arg(long)]
    project: Option<std::path::PathBuf>,

    /// The `sherlock-rec` program the run button starts (fixed argv, no shell)
    #[arg(long, default_value = "sherlock-rec")]
    sherlock_rec: String,

    /// What "Start app server" in the web app runs, split on spaces (no shell), in the project folder.
    /// Default: `langgraph dev --no-browser --port <port of --langgraph-url>`, with `uv run` in front
    /// when the project has a pyproject.toml.
    #[arg(long)]
    app_command: Option<String>,
}

#[derive(Clone, Debug, ValueEnum)]
enum IngestSource {
    /// LangSmith when a key is available, otherwise the local LangGraph server
    Auto,
    /// LangGraph Agent Server (`--langgraph-url` / `--base-url`)
    Langgraph,
    /// LangSmith traces (`--langsmith-api-key`)
    Langsmith,
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let cli = Cli::parse();
    match cli.command {
        Commands::Serve(args) | Commands::Ui(args) => {
            let url = format!("http://{}:{}", args.host, args.port);
            if !args.no_open
                && let Err(e) = webbrowser::open(&url)
            {
                eprintln!("warning: could not open browser ({e})");
            }
            let langsmith_key = resolve_langsmith_key(args.langsmith_api_key);
            let use_langsmith = match args.source {
                IngestSource::Langsmith => true,
                IngestSource::Langgraph => false,
                IngestSource::Auto => langsmith_key.is_some(),
            };
            let langsmith_api_key = if use_langsmith {
                Some(langsmith_key.ok_or_else(|| {
                    anyhow::anyhow!(
                        "LangSmith source selected but no API key. Set LANGSMITH_API_KEY or pass --langsmith-api-key"
                    )
                })?)
            } else {
                None
            };
            // From a project folder with no server named: Sherlock runs the app itself, on a free port.
            let own_app =
                if !use_langsmith && args.langgraph_url.is_none() && args.app_command.is_none() {
                    app::locate(args.project.as_deref())
                } else {
                    None
                };
            let (langgraph_url, project, sherlock_dir) = match &own_app {
                Some(dir) => {
                    let port = app_core::appproc::free_port()?;
                    let sherlock_dir = if args.sherlock_dir == std::path::Path::new(".sherlock") {
                        dir.join(".sherlock")
                    } else {
                        args.sherlock_dir
                    };
                    (
                        format!("http://127.0.0.1:{port}"),
                        Some(dir.clone()),
                        sherlock_dir,
                    )
                }
                None => (
                    args.langgraph_url
                        .unwrap_or_else(|| "http://127.0.0.1:2024".into()),
                    args.project,
                    args.sherlock_dir,
                ),
            };
            api::serve(api::ServeOptions {
                host: args.host,
                port: args.port,
                langgraph_url,
                langgraph_api_key: args.langgraph_api_key,
                langsmith_api_key,
                langsmith_url: args.langsmith_url,
                sherlock_dir,
                project,
                sherlock_rec: args.sherlock_rec,
                app_command: args.app_command,
                auto_app: own_app.is_some(),
            })
            .await?;
        }
        Commands::Diagnoses(args) => match args.command {
            DiagnosesCommands::List => list(&args.sherlock_dir, args.json)?,
            DiagnosesCommands::Show { thread_id } => {
                show(&args.sherlock_dir, args.json, &thread_id)?
            }
        },
        Commands::List(args) => list(&args.sherlock_dir, args.json)?,
        Commands::Show(args) => show(&args.read.sherlock_dir, args.read.json, &args.thread_id)?,
        Commands::Rec(args) => {
            let program = forward::resolve_program(args.sherlock_rec);
            let argv = forward::rec_argv(
                &program,
                args.replay,
                args.append,
                args.cassette.as_deref(),
                &args.command,
            );
            let label = [&["rec".to_string()][..], &args.command].concat().join(" ");
            std::process::exit(forward::run_as_session(&argv, &label, &args.sherlock_dir));
        }
        Commands::Doctor(args) => {
            let program = forward::resolve_program(args.sherlock_rec);
            let found = doctor::checks(&program, api::has_ui_assets(), &std::env::current_dir()?);
            let (text, ok) = doctor::report(&found);
            print!("{text}");
            if !ok {
                std::process::exit(1);
            }
        }
        Commands::Init => {
            let cwd = std::env::current_dir()?;
            match init::run(&cwd) {
                Ok(text) => print!("{text}"),
                Err(message) => {
                    eprintln!("error: {message}");
                    std::process::exit(1);
                }
            }
        }
        Commands::Accept(args) => {
            let program = forward::resolve_program(args.sherlock_rec);
            match forward::accept(
                &program,
                &args.ids,
                args.inputs.as_deref(),
                &args.sherlock_dir,
            ) {
                Ok(code) => std::process::exit(code),
                Err(message) => {
                    eprintln!("error: {message}");
                    std::process::exit(1);
                }
            }
        }
        Commands::Test(args) => {
            let program = forward::resolve_program(args.pass.sherlock_rec);
            let project_dir = args.project.clone().unwrap_or_else(|| ".".into());
            let default_inputs = project_dir.join(app_core::setup::INPUTS_PATH);
            let inputs = match args.inputs {
                Some(file) => Some(file),
                None if args.pass.args.is_empty() && default_inputs.is_file() => {
                    Some(default_inputs)
                }
                None => None,
            };
            match inputs {
                Some(file) if args.pass.args.is_empty() => {
                    let argv = forward::inputs_test_argv(
                        &program,
                        &file,
                        args.graph.as_deref(),
                        args.project.as_deref(),
                    );
                    std::process::exit(forward::run_inputs_test(&argv, "test", &args.sherlock_dir));
                }
                Some(_) => {
                    eprintln!(
                        "error: --inputs runs your tests file; it cannot be combined with pytest arguments."
                    );
                    std::process::exit(2);
                }
                None if args.graph.is_some() => {
                    eprintln!(
                        "error: --graph needs a tests file: pass --inputs FILE or run `sherlock init`."
                    );
                    std::process::exit(2);
                }
                None => {
                    let argv = forward::test_argv(&program, &args.pass.args);
                    let label = [&["test".to_string()][..], &args.pass.args]
                        .concat()
                        .join(" ");
                    std::process::exit(forward::run_as_session(&argv, &label, &args.sherlock_dir));
                }
            }
        }
        Commands::Check(args) => {
            let program = forward::resolve_program(args.sherlock_rec);
            std::process::exit(forward::run_attached(&forward::check_argv(
                &program, &args.args,
            )));
        }
        Commands::Why(args) => {
            let json = args.json;
            let program = forward::resolve_program(args.sherlock_rec.clone());
            let own_app = if args.langgraph_url.is_none() {
                app::locate(args.project.as_deref())
            } else {
                None
            };
            let why = forward::WhyArgs {
                run_id: args.run_id,
                good_run: args.good_run,
                project: own_app.clone().or(args.project),
                out: args.out,
                langgraph_url: args
                    .langgraph_url
                    .unwrap_or_else(|| "http://127.0.0.1:2024".into()),
                program: program.clone(),
                operator: args.operator,
            };
            let run = move |url: Option<String>| {
                let mut why = why;
                if let Some(url) = url {
                    why.langgraph_url = url;
                }
                let transport = HttpTransport::new(why.langgraph_url.clone(), None);
                forward::why(&why, &transport)
            };
            let outcome = match own_app {
                Some(dir) => {
                    match app::with_replay_app(&dir, &program, move |url| run(Some(url))).await {
                        Ok(outcome) => outcome,
                        Err(message) => Err((1, message)),
                    }
                }
                None => run(None),
            };
            match outcome {
                Ok((code, diagnosis)) => {
                    if json {
                        println!("{}", render_json(&diagnosis)?);
                    } else {
                        print!("{}", render_diagnosis(&diagnosis));
                    }
                    std::process::exit(code);
                }
                Err((code, message)) => {
                    eprintln!("error: {message}");
                    std::process::exit(code);
                }
            }
        }
        Commands::Ingest(args) => {
            let langsmith_key = resolve_langsmith_key(args.langsmith_api_key);
            let use_langsmith = match args.source {
                IngestSource::Langsmith => true,
                IngestSource::Langgraph => false,
                IngestSource::Auto => langsmith_key.is_some(),
            };
            if use_langsmith {
                let key = langsmith_key.ok_or_else(|| {
                    anyhow::anyhow!(
                        "LangSmith source selected but no API key. Set LANGSMITH_API_KEY or pass --langsmith-api-key"
                    )
                })?;
                let transport = LangSmithHttp::new(args.langsmith_url, key);
                match args.command {
                    IngestCommands::Teams => {
                        let teams = app_core::langsmith::list_teams(&transport)?;
                        println!("{}", render_json(&teams)?);
                    }
                    IngestCommands::Runs(r) => {
                        let runs = app_core::langsmith::fetch_team_runs(
                            &transport,
                            &app_core::ingestion::TeamRunsQuery {
                                limit: r.limit,
                                offset: r.offset,
                                assistant_id: r.assistant_id,
                            },
                        )?;
                        println!("{}", render_json(&runs)?);
                    }
                    IngestCommands::Logs(l) => {
                        let logs = app_core::langsmith::fetch_run_logs(
                            &transport,
                            &l.thread_id,
                            &app_core::ingestion::RunLogsQuery {
                                limit: l.limit,
                                run_id: l.run_id,
                            },
                        )?;
                        println!("{}", render_json(&logs)?);
                    }
                }
            } else {
                let transport = HttpTransport::new(args.base_url, args.api_key);
                match args.command {
                    IngestCommands::Teams => {
                        let teams = app_core::ingestion::list_teams(&transport)?;
                        println!("{}", render_json(&teams)?);
                    }
                    IngestCommands::Runs(r) => {
                        let runs = app_core::ingestion::fetch_team_runs(
                            &transport,
                            &app_core::ingestion::TeamRunsQuery {
                                limit: r.limit,
                                offset: r.offset,
                                assistant_id: r.assistant_id,
                            },
                        )?;
                        println!("{}", render_json(&runs)?);
                    }
                    IngestCommands::Logs(l) => {
                        let logs = app_core::ingestion::fetch_run_logs(
                            &transport,
                            &l.thread_id,
                            &app_core::ingestion::RunLogsQuery {
                                limit: l.limit,
                                run_id: l.run_id,
                            },
                        )?;
                        println!("{}", render_json(&logs)?);
                    }
                }
            }
        }
    }
    Ok(())
}

fn list(dir: &std::path::Path, json: bool) -> anyhow::Result<()> {
    let list = app_core::diagnosis::DiagnosisStore::new(dir).list();
    if json {
        println!("{}", render_json(&list)?);
    } else {
        print!("{}", render_diagnosis_list(&list));
    }
    Ok(())
}

fn show(dir: &std::path::Path, json: bool, thread_id: &str) -> anyhow::Result<()> {
    let diagnosis = app_core::diagnosis::DiagnosisStore::new(dir).get(thread_id)?;
    if json {
        println!("{}", render_json(&diagnosis)?);
    } else {
        print!("{}", render_diagnosis(&diagnosis));
    }
    Ok(())
}

fn resolve_langsmith_key(flag: Option<String>) -> Option<String> {
    flag.filter(|value| !value.is_empty())
        .or_else(|| {
            std::env::var("LANGSMITH_API_KEY")
                .ok()
                .filter(|value| !value.is_empty())
        })
        .or_else(|| dotenv_value("LANGSMITH_API_KEY"))
}

fn dotenv_value(key: &str) -> Option<String> {
    let text = std::fs::read_to_string(".env").ok()?;
    for line in text.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let (name, value) = line.split_once('=')?;
        if name.trim() == key {
            let value = value.trim().trim_matches('"').trim_matches('\'');
            if !value.is_empty() {
                return Some(value.to_string());
            }
        }
    }
    None
}

/// Shared connection options for all `ingest` subcommands.
#[derive(Args, Debug)]
struct IngestArgs {
    /// Base URL of the LangGraph API server
    #[arg(long, default_value = "http://127.0.0.1:2024")]
    base_url: String,

    /// API key for secured servers, sent as X-Api-Key
    #[arg(long)]
    api_key: Option<String>,

    /// Where teams, runs, and logs come from. `auto` uses LangSmith when a key is set.
    #[arg(long, value_enum, default_value = "auto")]
    source: IngestSource,

    /// LangSmith API key. Falls back to LANGSMITH_API_KEY, then a `.env` file.
    #[arg(long)]
    langsmith_api_key: Option<String>,

    /// LangSmith API origin
    #[arg(long, default_value = "https://api.smith.langchain.com")]
    langsmith_url: String,

    #[command(subcommand)]
    command: IngestCommands,
}

#[derive(Subcommand, Debug)]
enum IngestCommands {
    /// List all agentic teams (assistants)
    Teams,
    /// Fetch team runs (threads), optionally filtered by team
    Runs(RunsArgs),
    /// Fetch run logs (checkpoint history) for one team run
    Logs(LogsArgs),
}

#[derive(Args, Debug)]
struct RunsArgs {
    /// Only runs tagged with this team (assistant) id
    #[arg(long)]
    assistant_id: Option<String>,

    /// Maximum number of runs to return
    #[arg(long, default_value_t = 20)]
    limit: u32,

    /// Number of runs to skip
    #[arg(long, default_value_t = 0)]
    offset: u32,
}

#[derive(Args, Debug)]
struct LogsArgs {
    /// Thread id of the team run
    #[arg(long)]
    thread_id: String,

    /// Maximum number of checkpoints to read
    #[arg(long, default_value_t = 50)]
    limit: u32,

    /// Only events from this run id
    #[arg(long)]
    run_id: Option<String>,
}

/// Blocking HTTP transport over the LangGraph API (sync by design: the
/// `LangGraphTransport` trait is runtime-agnostic, and the CLI makes a
/// handful of sequential requests).
struct HttpTransport {
    base_url: String,
    api_key: Option<String>,
}

impl HttpTransport {
    fn new(base_url: String, api_key: Option<String>) -> Self {
        Self { base_url, api_key }
    }
}

struct LangSmithHttp {
    base_url: String,
    api_key: String,
}

impl LangSmithHttp {
    fn new(base_url: String, api_key: String) -> Self {
        Self {
            base_url: base_url.trim_end_matches('/').to_string(),
            api_key,
        }
    }

    fn read_json(
        url: &str,
        result: Result<ureq::http::Response<ureq::Body>, ureq::Error>,
    ) -> anyhow::Result<serde_json::Value> {
        let mut response = result.map_err(|e| anyhow::anyhow!("{url} failed: {e}"))?;
        response
            .body_mut()
            .read_json()
            .map_err(|e| anyhow::anyhow!("invalid JSON from {url}: {e}"))
    }
}

impl app_core::langsmith::LangSmithTransport for LangSmithHttp {
    fn get_json(&self, path: &str) -> anyhow::Result<serde_json::Value> {
        let url = format!("{}{}", self.base_url, path);
        Self::read_json(
            &url,
            ureq::get(&url).header("x-api-key", &self.api_key).call(),
        )
    }

    fn post_json(&self, path: &str, body: serde_json::Value) -> anyhow::Result<serde_json::Value> {
        let url = format!("{}{}", self.base_url, path);
        Self::read_json(
            &url,
            ureq::post(&url)
                .header("x-api-key", &self.api_key)
                .send_json(body),
        )
    }
}

impl app_core::ingestion::LangGraphTransport for HttpTransport {
    fn get_json(&self, path: &str) -> anyhow::Result<serde_json::Value> {
        let url = format!("{}{}", self.base_url, path);
        let mut request = ureq::get(&url);
        if let Some(key) = &self.api_key {
            request = request.header("X-Api-Key", key);
        }
        let mut response = request
            .call()
            .map_err(|e| anyhow::anyhow!("GET {url} failed: {e}"))?;
        response
            .body_mut()
            .read_json()
            .map_err(|e| anyhow::anyhow!("invalid JSON from {url}: {e}"))
    }

    fn post_json(&self, path: &str, body: serde_json::Value) -> anyhow::Result<serde_json::Value> {
        let url = format!("{}{}", self.base_url, path);
        let mut request = ureq::post(&url);
        if let Some(key) = &self.api_key {
            request = request.header("X-Api-Key", key);
        }
        let mut response = request
            .send_json(body)
            .map_err(|e| anyhow::anyhow!("POST {url} failed: {e}"))?;
        response
            .body_mut()
            .read_json()
            .map_err(|e| anyhow::anyhow!("invalid JSON from {url}: {e}"))
    }
}

/// Render a value as pretty JSON for stdout. Pure for testability.
fn render_json(value: &impl serde::Serialize) -> anyhow::Result<String> {
    Ok(serde_json::to_string_pretty(value)?)
}

/// Sets are alternatives ("or"); nodes inside one set are needed together ("+").
fn set_text(sets: &[Vec<String>]) -> String {
    sets.iter()
        .map(|s| s.join(" + "))
        .collect::<Vec<_>>()
        .join(" or ")
}

/// Drop internal spec references like `(FR-K1)`, as `plain()` does in ui/src/terms.ts.
fn plain(text: &str) -> String {
    let mut out = String::new();
    let mut rest = text;
    while let Some(i) = rest.find('(') {
        let inner = &rest[i + 1..];
        let spec = inner.find(')').filter(|&j| {
            let body = &inner[..j];
            body.strip_prefix("FR-").is_some_and(|t| {
                t.chars()
                    .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || " ,-".contains(c))
            }) || body
                .strip_prefix("spec ")
                .is_some_and(|t| t.starts_with(|c: char| c.is_ascii_digit() || c == '.'))
        });
        match spec {
            Some(j) => {
                out.push_str(rest[..i].trim_end());
                rest = &inner[j + 1..];
            }
            None => {
                out.push_str(&rest[..=i]);
                rest = inner;
            }
        }
    }
    out.push_str(rest);
    out.replace("to known-good", "to the passing run")
        .replace("known-good", "passing-run")
}

/// Short phrases for the engine's internal reason codes; unknown codes pass through.
fn reason_phrase(code: &str) -> &str {
    match code {
        "unrecorded_call" => "a call was not recorded",
        "no_known_good" => "no passing run to compare with",
        "no_history" => "no saved history for this run",
        "no_check" => "no pass/fail check",
        "already_passes" => "this run already passes",
        "path_check_failed" => "no suspect matches the recorded path",
        "interrupt_unsupported" => "the run was interrupted",
        "sources_disagree" => "the passing runs disagree",
        "budget_exhausted" => "the replay budget ran out first",
        "no_candidates" => "no agent could be given different behaviour",
        other => other,
    }
}

/// One line per diagnosis: the cause in words, not a bare status.
fn render_diagnosis_list(list: &app_core::diagnosis::DiagnosisList) -> String {
    let mut out = String::new();
    if list.diagnoses.is_empty() {
        out.push_str(&format!(
            "No diagnoses in {}.\nCreate one with `sherlock-rec diagnose --thread-id <failed run> --good-run <passing run>`.\n",
            list.dir
        ));
    }
    for d in &list.diagnoses {
        let verdict = if d.status == "found" {
            format!("cause: {}", set_text(&d.minimal_sets))
        } else {
            format!(
                "cannot say ({})",
                reason_phrase(d.reason_code.as_deref().unwrap_or("abstain"))
            )
        };
        out.push_str(&format!(
            "{}  {}  {}\n",
            d.thread_id,
            d.graph_id.as_deref().unwrap_or("-"),
            verdict
        ));
    }
    for bad in &list.invalid {
        out.push_str(&format!("INVALID {}: {}\n", bad.file, bad.error));
    }
    out
}

fn cause_sentence(s: &app_core::diagnosis::Summary) -> String {
    let mut text = match s.minimal_sets.as_slice() {
        sets if s.status != "found" || sets.is_empty() => {
            format!("Cannot say: {}", plain(&s.reason))
        }
        [set] if set.len() == 1 => format!(
            "{} caused the failure. Restoring its behaviour from the passing run makes this run pass.",
            set[0]
        ),
        [set] if set.len() == 2 => format!(
            "{} and {} both caused the failure. If both of them had behaved as in the passing run, this run would pass; either one alone is not enough.",
            set[0], set[1]
        ),
        [set] => format!(
            "{} and {} all caused the failure. If all of them had behaved as in the passing run, this run would pass; any one alone is not enough.",
            set[..set.len() - 1].join(", "),
            set[set.len() - 1]
        ),
        sets => format!(
            "There are {} separate fixes; any one of them makes this run pass: {}.",
            sets.len(),
            sets.iter()
                .map(|s| format!("restore {}", s.join(" + ")))
                .collect::<Vec<_>>()
                .join("; or ")
        ),
    };
    if s.status == "found" && !s.complete {
        text.push_str(" The search was incomplete, so there may be more.");
    }
    text
}

/// Wording for a group of `n` untested nodes sharing one reason.
fn group_line(n: usize, reason: &str) -> String {
    let reason = reason.replace(", so it is not tested", "");
    if n == 1 {
        return format!("1 other node {reason}.");
    }
    let reason = reason
        .replace("it wrote", "they wrote")
        .replace("restoring it", "restoring them")
        .replace("its passing-run behaviour", "their passing-run behaviour");
    format!("{n} other nodes {reason}.")
}

fn render_diagnosis(d: &app_core::diagnosis::Diagnosis) -> String {
    use app_core::diagnosis::NodeStatus;
    let s = &d.summary;
    let trials = d.artifact["trials"].as_array();
    let mut out = format!("{}\n", cause_sentence(s));
    if s.status == "found" {
        out.push_str(match d.artifact["operator_used"].as_str() {
            Some("output") => {
                "Putting back what it returned in the passing run fixes the answer (output swap).\n"
            }
            _ => "Putting back its settings from the passing run fixes the answer.\n",
        });
    }
    out.push('\n');
    let replays = s
        .trials_used
        .unwrap_or_else(|| trials.map_or(0, |t| t.len() as u64));
    out.push_str(&format!(
        "{} {replays} {}",
        if s.status == "found" {
            "Proven by"
        } else {
            "Tried"
        },
        if replays == 1 { "replay" } else { "replays" }
    ));
    if let Some(id) = d.artifact["known_good_source"]["thread_id"].as_str() {
        out.push_str(&format!(" · compared with passing run {id}"));
    }
    out.push('\n');
    for n in d.nodes.iter().filter(|n| n.status == NodeStatus::Culprit) {
        out.push_str(&format!("  {}  {}\n", n.node, plain(&n.reason)));
    }
    if let Some(trials) = trials {
        out.push_str("\nReplays:\n");
        for t in trials {
            let restored = t["restored"]
                .as_array()
                .map(|a| a.iter().filter_map(|v| v.as_str()).collect::<Vec<_>>())
                .unwrap_or_default()
                .join(" + ");
            let label = match t["label"].as_str() {
                Some("fixes") => "fixes the run",
                Some("partly_helps") => "partly helps",
                Some("does_not_help") => "does not help",
                Some("cannot_say") => "cannot say",
                Some(other) => other,
                None => "?",
            };
            out.push_str(&format!("  #{} restored {restored} → {label}\n", t["n"]));
        }
    }
    let mut groups: Vec<(String, usize)> = Vec::new();
    for n in d
        .nodes
        .iter()
        .filter(|n| !matches!(n.status, NodeStatus::Culprit | NodeStatus::Abstained))
    {
        let reason = plain(&n.reason);
        match groups.iter_mut().find(|(r, _)| *r == reason) {
            Some(g) => g.1 += 1,
            None => groups.push((reason, 1)),
        }
    }
    if !groups.is_empty() {
        out.push('\n');
    }
    for (reason, n) in groups {
        out.push_str(&format!("{}\n", group_line(n, &reason)));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    const DEMO: &str = "../../eval/harness/fixtures/sherlock-demo";

    fn summary(status: &str, sets: &[&[&str]]) -> app_core::diagnosis::Summary {
        app_core::diagnosis::Summary {
            thread_id: "t".into(),
            graph_id: None,
            created: None,
            status: status.into(),
            reason_code: None,
            reason: "the search found nothing".into(),
            minimal_sets: sets
                .iter()
                .map(|s| s.iter().map(|n| n.to_string()).collect())
                .collect(),
            complete: true,
            trials_used: None,
            fewer_pct: None,
        }
    }

    #[test]
    fn a_found_diagnosis_with_no_fix_sets_cannot_say() {
        assert_eq!(
            cause_sentence(&summary("found", &[])),
            "Cannot say: the search found nothing"
        );
        assert!(
            cause_sentence(&summary("found", &[&["a"], &["b"]]))
                .starts_with("There are 2 separate fixes")
        );
    }

    #[test]
    fn budget_and_candidate_reason_codes_read_plainly() {
        assert_eq!(
            reason_phrase("budget_exhausted"),
            "the replay budget ran out first"
        );
        assert_eq!(
            reason_phrase("no_candidates"),
            "no agent could be given different behaviour"
        );
    }

    #[test]
    fn diagnoses_commands_parse() {
        let cli = parse(&["sherlock", "diagnoses", "list", "--json"]);
        let Commands::Diagnoses(args) = cli.command else {
            panic!("expected diagnoses");
        };
        assert!(args.json && matches!(args.command, DiagnosesCommands::List));
        assert_eq!(args.sherlock_dir, std::path::PathBuf::from(".sherlock"));
        let cli = parse(&["sherlock", "diagnoses", "show", "t1", "--sherlock-dir", "x"]);
        let Commands::Diagnoses(args) = cli.command else {
            panic!("expected diagnoses");
        };
        assert!(
            matches!(args.command, DiagnosesCommands::Show { ref thread_id } if thread_id == "t1")
        );
        assert_eq!(args.sherlock_dir, std::path::PathBuf::from("x"));
        assert!(Cli::try_parse_from(["sherlock", "diagnoses", "show"]).is_err());
    }

    #[test]
    fn rec_takes_the_rest_of_the_line_as_the_command_with_no_dashes() {
        let Commands::Rec(a) =
            parse(&["sherlock", "rec", "python", "app.py", "--port", "5"]).command
        else {
            panic!("expected rec");
        };
        assert_eq!(a.command, ["python", "app.py", "--port", "5"]);
        assert!(!a.replay && a.cassette.is_none());
        let Commands::Rec(a) = parse(&[
            "sherlock",
            "rec",
            "--replay",
            "--cassette",
            "c.db",
            "langgraph",
            "dev",
            "--replay",
        ])
        .command
        else {
            panic!("expected rec");
        };
        assert!(a.replay);
        assert_eq!(a.cassette, Some(std::path::PathBuf::from("c.db")));
        assert_eq!(a.command, ["langgraph", "dev", "--replay"]);
        assert!(Cli::try_parse_from(["sherlock", "rec"]).is_err());
    }

    #[test]
    fn test_and_check_pass_their_arguments_on_untouched() {
        let Commands::Test(a) = parse(&["sherlock", "test", "-k", "slow", "-x"]).command else {
            panic!("expected test");
        };
        assert_eq!(a.pass.args, ["-k", "slow", "-x"]);
        assert_eq!(a.sherlock_dir, std::path::PathBuf::from(".sherlock"));
        let Commands::Test(a) = parse(&["sherlock", "test", "--sherlock-dir", "d", "-x"]).command
        else {
            panic!("expected test");
        };
        assert_eq!(
            (a.sherlock_dir, a.pass.args),
            ("d".into(), vec!["-x".to_string()])
        );
        let Commands::Check(a) =
            parse(&["sherlock", "check", "-c", "z.yaml", "--output", "hi"]).command
        else {
            panic!("expected check");
        };
        assert_eq!(a.args, ["-c", "z.yaml", "--output", "hi"]);
    }

    #[test]
    fn why_takes_auto_context_or_output_and_no_url_means_start_the_app() {
        for op in ["auto", "context", "output"] {
            let Commands::Why(a) = parse(&["sherlock", "why", "r1", "--operator", op]).command
            else {
                panic!("expected why");
            };
            assert_eq!((a.operator.as_deref(), a.langgraph_url), (Some(op), None));
        }
        assert!(Cli::try_parse_from(["sherlock", "why", "r1", "--operator", "swap"]).is_err());
    }

    #[test]
    fn why_ui_list_and_show_parse() {
        let Commands::Why(a) =
            parse(&["sherlock", "why", "r1", "--good-run", "g1", "--json"]).command
        else {
            panic!("expected why");
        };
        assert_eq!(
            (a.run_id.as_str(), a.good_run.as_deref(), a.json),
            ("r1", Some("g1"), true)
        );
        assert!(Cli::try_parse_from(["sherlock", "why"]).is_err());
        assert!(matches!(
            parse(&["sherlock", "ui", "--no-open"]).command,
            Commands::Ui(a) if a.no_open
        ));
        let Commands::Show(a) =
            parse(&["sherlock", "show", "t1", "--sherlock-dir", "x", "--json"]).command
        else {
            panic!("expected show");
        };
        assert_eq!(a.thread_id, "t1");
        assert!(a.read.json && a.read.sherlock_dir.as_os_str() == "x");
        assert!(matches!(
            parse(&["sherlock", "list"]).command,
            Commands::List(_)
        ));
    }

    #[test]
    fn serve_takes_an_app_command_for_the_start_button() {
        let cli = Cli::parse_from(["sherlock", "ui"]);
        let Commands::Ui(args) = cli.command else {
            panic!("expected ui");
        };
        assert_eq!(args.app_command, None);
        let cli = Cli::parse_from(["sherlock", "serve", "--app-command", "make dev"]);
        let Commands::Serve(args) = cli.command else {
            panic!("expected serve");
        };
        assert_eq!(args.app_command.as_deref(), Some("make dev"));
    }

    #[test]
    fn serve_takes_a_project_and_the_sherlock_rec_program() {
        let cli = Cli::parse_from(["sherlock", "serve"]);
        let Commands::Serve(args) = cli.command else {
            panic!("expected serve");
        };
        assert_eq!(
            (args.project, args.sherlock_rec.as_str()),
            (None, "sherlock-rec")
        );
        let cli = Cli::parse_from([
            "sherlock",
            "serve",
            "--project",
            "lab",
            "--sherlock-rec",
            "/x/sherlock-rec",
        ]);
        let Commands::Serve(args) = cli.command else {
            panic!("expected serve");
        };
        assert_eq!(args.project, Some(std::path::PathBuf::from("lab")));
        assert_eq!(args.sherlock_rec, "/x/sherlock-rec");
    }

    #[test]
    fn serve_takes_a_sherlock_dir() {
        let cli = parse(&["sherlock", "serve", "--sherlock-dir", "demo"]);
        let Commands::Serve(args) = cli.command else {
            panic!("expected serve");
        };
        assert_eq!(args.sherlock_dir, std::path::PathBuf::from("demo"));
    }

    #[test]
    fn list_text_says_the_verdict_and_the_empty_state_says_what_to_run() {
        let list = app_core::diagnosis::DiagnosisStore::new(DEMO).list();
        let text = render_diagnosis_list(&list);
        assert!(text.contains("cause: retriever + extractor"), "{text}");
        assert!(text.contains("cause: writer"), "{text}");
        assert!(!text.contains(" and {"), "{text}");
        assert!(
            text.contains("cannot say (no passing run to compare with)"),
            "{text}"
        );
        let empty = app_core::diagnosis::DiagnosisStore::new("nowhere").list();
        let text = render_diagnosis_list(&empty);
        assert!(text.contains("No diagnoses") && text.contains("sherlock-rec diagnose"));
    }

    fn show(pred: impl Fn(&app_core::diagnosis::Summary) -> bool) -> String {
        let store = app_core::diagnosis::DiagnosisStore::new(DEMO);
        let list = store.list();
        let id = &list.diagnoses.iter().find(|d| pred(d)).unwrap().thread_id;
        render_diagnosis(&store.get(id).unwrap())
    }

    #[test]
    fn show_text_joint_cause_first_then_replays() {
        let text = show(|d| d.minimal_sets.iter().any(|s| s.len() == 2));
        assert!(
            text.starts_with("retriever and extractor both caused the failure."),
            "{text}"
        );
        assert!(text.contains("either one alone is not enough"), "{text}");
        assert!(text.contains("Proven by 3 replays"), "{text}");
        assert!(
            text.contains("Replays:") && text.contains("#3 restored"),
            "{text}"
        );
        assert!(text.contains(" + ") && text.contains("→"), "{text}");
        assert!(
            !text.contains("fewer than") && !text.contains("FR-"),
            "{text}"
        );
        assert!(!text.contains("known-good"), "{text}");
    }

    #[test]
    fn show_text_single_and_alternatives() {
        let text = show(|d| d.minimal_sets.len() == 1 && d.minimal_sets[0].len() == 1);
        assert!(
            text.contains(" caused the failure. Restoring its behaviour from the passing run makes this run pass."),
            "{text}"
        );
        let raw = r#"{"schema":1,"thread_id":"t","status":"found","complete":true,
            "minimal_sets":[["a"],["b","c"]],"trials":[]}"#;
        let text = render_diagnosis(&app_core::diagnosis::parse_artifact(raw).unwrap());
        assert!(text.starts_with("There are 2 separate fixes; any one of them makes this run pass: restore a; or restore b + c."), "{text}");
    }

    #[test]
    fn show_text_cannot_say() {
        let text = show(|d| d.status == "abstain");
        assert!(text.starts_with("Cannot say: "), "{text}");
        assert!(
            text.contains("Tried ") && !text.contains("caused the failure"),
            "{text}"
        );
    }

    #[test]
    fn plain_strips_spec_references_and_groups_read_naturally() {
        assert_eq!(
            plain("not tested: same output (FR-K1) ok (spec 4.2 x) (keep)"),
            "not tested: same output ok (keep)"
        );
        assert_eq!(
            group_line(
                28,
                "not tested: it wrote the same output as the passing run, so it is not tested"
            ),
            "28 other nodes not tested: they wrote the same output as the passing run."
        );
    }

    fn parse(args: &[&str]) -> Cli {
        Cli::try_parse_from(args).expect("cli should parse")
    }

    #[test]
    fn serve_defaults_to_localhost_3000_with_browser() {
        let cli = parse(&["sherlock", "serve"]);
        let Commands::Serve(args) = cli.command else {
            panic!("expected serve subcommand");
        };
        assert_eq!(args.host, "127.0.0.1");
        assert_eq!(args.port, 3000);
        assert!(!args.no_open);
    }

    #[test]
    fn serve_accepts_custom_port_host_and_no_open() {
        let cli = parse(&[
            "sherlock",
            "serve",
            "--host",
            "0.0.0.0",
            "--port",
            "4001",
            "--no-open",
        ]);
        let Commands::Serve(args) = cli.command else {
            panic!("expected serve subcommand");
        };
        assert_eq!(args.host, "0.0.0.0");
        assert_eq!(args.port, 4001);
        assert!(args.no_open);
    }

    #[test]
    fn serve_rejects_invalid_port() {
        assert!(Cli::try_parse_from(["sherlock", "serve", "--port", "abc"]).is_err());
    }

    #[test]
    fn serve_defaults_langgraph_to_local_dev_server() {
        let cli = parse(&["sherlock", "serve"]);
        let Commands::Serve(args) = cli.command else {
            panic!("expected serve subcommand");
        };
        assert_eq!(args.langgraph_url, None);
        assert_eq!(args.langgraph_api_key, None);
    }

    #[test]
    fn serve_accepts_langgraph_options() {
        let cli = parse(&[
            "sherlock",
            "serve",
            "--langgraph-url",
            "http://prod:2024",
            "--langgraph-api-key",
            "secret",
        ]);
        let Commands::Serve(args) = cli.command else {
            panic!("expected serve subcommand");
        };
        assert_eq!(args.langgraph_url.as_deref(), Some("http://prod:2024"));
        assert_eq!(args.langgraph_api_key.as_deref(), Some("secret"));
    }

    fn ingest(args: &[&str]) -> IngestArgs {
        let cli = parse(args);
        let Commands::Ingest(ingest) = cli.command else {
            panic!("expected ingest subcommand, got {:?}", cli.command);
        };
        ingest
    }

    #[test]
    fn ingest_teams_defaults_to_local_dev_server() {
        let args = ingest(&["sherlock", "ingest", "teams"]);
        assert_eq!(args.base_url, "http://127.0.0.1:2024");
        assert_eq!(args.api_key, None);
        assert!(matches!(args.command, IngestCommands::Teams));
    }

    #[test]
    fn ingest_accepts_custom_base_url_and_api_key() {
        let args = ingest(&[
            "sherlock",
            "ingest",
            "--base-url",
            "http://prod:2024",
            "--api-key",
            "secret",
            "teams",
        ]);
        assert_eq!(args.base_url, "http://prod:2024");
        assert_eq!(args.api_key.as_deref(), Some("secret"));
    }

    #[test]
    fn ingest_runs_defaults_limit_offset_and_no_team_filter() {
        let args = ingest(&["sherlock", "ingest", "runs"]);
        let IngestCommands::Runs(runs) = args.command else {
            panic!("expected runs subcommand");
        };
        assert_eq!(runs.assistant_id, None);
        assert_eq!(runs.limit, 20);
        assert_eq!(runs.offset, 0);
    }

    #[test]
    fn ingest_runs_accepts_team_filter_and_paging() {
        let args = ingest(&[
            "sherlock",
            "ingest",
            "runs",
            "--assistant-id",
            "a1",
            "--limit",
            "5",
            "--offset",
            "10",
        ]);
        let IngestCommands::Runs(runs) = args.command else {
            panic!("expected runs subcommand");
        };
        assert_eq!(runs.assistant_id.as_deref(), Some("a1"));
        assert_eq!(runs.limit, 5);
        assert_eq!(runs.offset, 10);
    }

    #[test]
    fn ingest_logs_requires_thread_id() {
        assert!(Cli::try_parse_from(["sherlock", "ingest", "logs"]).is_err());
    }

    #[test]
    fn ingest_logs_defaults_limit_and_optional_run_id() {
        let args = ingest(&["sherlock", "ingest", "logs", "--thread-id", "t1"]);
        let IngestCommands::Logs(logs) = args.command else {
            panic!("expected logs subcommand");
        };
        assert_eq!(logs.thread_id, "t1");
        assert_eq!(logs.limit, 50);
        assert_eq!(logs.run_id, None);
    }

    #[test]
    fn ingest_logs_accepts_custom_limit_and_run_id() {
        let args = ingest(&[
            "sherlock",
            "ingest",
            "logs",
            "--thread-id",
            "t1",
            "--limit",
            "5",
            "--run-id",
            "r1",
        ]);
        let IngestCommands::Logs(logs) = args.command else {
            panic!("expected logs subcommand");
        };
        assert_eq!(logs.limit, 5);
        assert_eq!(logs.run_id.as_deref(), Some("r1"));
    }

    #[test]
    fn render_json_round_trips_teams() {
        let teams = vec![app_core::ingestion::Team {
            assistant_id: "a1".to_string(),
            graph_id: "triage".to_string(),
            name: Some("triage-team".to_string()),
        }];
        let out = render_json(&teams).expect("render");
        let back: serde_json::Value = serde_json::from_str(&out).expect("valid JSON");
        assert_eq!(back[0]["assistant_id"], "a1");
        assert_eq!(back[0]["graph_id"], "triage");
        assert_eq!(back[0]["name"], "triage-team");
    }

    #[test]
    fn render_json_round_trips_run_logs() {
        let logs = app_core::ingestion::RunLogs {
            thread_id: "t1".to_string(),
            events: vec![app_core::ingestion::RunEvent {
                checkpoint_id: Some("c1".to_string()),
                step: Some(1),
                node: "nurse".to_string(),
                writes: serde_json::json!({}),
                error: Some("boom".to_string()),
                run_id: Some("r1".to_string()),
                created_at: None,
            }],
        };
        let out = render_json(&logs).expect("render");
        let back: serde_json::Value = serde_json::from_str(&out).expect("valid JSON");
        assert_eq!(back["thread_id"], "t1");
        assert_eq!(back["events"][0]["node"], "nurse");
        assert_eq!(back["events"][0]["error"], "boom");
    }

    /// Single-shot mock LangGraph server over std TCP. Records the raw
    /// request and replies with a canned JSON body.
    fn mock_server(
        status: &'static str,
        body: &'static str,
    ) -> (
        std::net::SocketAddr,
        std::sync::Arc<std::sync::Mutex<String>>,
    ) {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("bind mock server");
        let addr = listener.local_addr().expect("local addr");
        let seen = std::sync::Arc::new(std::sync::Mutex::new(String::new()));
        let seen_clone = seen.clone();
        std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().expect("accept");
            let mut buf = vec![0u8; 8192];
            let mut request = Vec::new();
            // Read headers, then the exact body per Content-Length.
            loop {
                let n = stream.read(&mut buf).expect("read");
                if n == 0 {
                    break;
                }
                request.extend_from_slice(&buf[..n]);
                if let Some(end) = find_headers_end(&request) {
                    let headers = String::from_utf8_lossy(&request[..end]).into_owned();
                    let content_len = headers
                        .lines()
                        .find_map(|line| {
                            line.strip_prefix("Content-Length:")
                                .or_else(|| line.strip_prefix("content-length:"))
                                .and_then(|v| v.trim().parse::<usize>().ok())
                        })
                        .unwrap_or(0);
                    if request.len() >= end + content_len {
                        break;
                    }
                }
            }
            *seen_clone.lock().expect("lock") = String::from_utf8_lossy(&request).into_owned();
            let reply = format!(
                "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            stream.write_all(reply.as_bytes()).expect("write");
        });
        (addr, seen)
    }

    fn find_headers_end(request: &[u8]) -> Option<usize> {
        request
            .windows(4)
            .position(|w| w == b"\r\n\r\n")
            .map(|pos| pos + 4)
    }

    fn request_body(seen: &std::sync::Arc<std::sync::Mutex<String>>) -> serde_json::Value {
        let raw = seen.lock().expect("lock").clone();
        let body = raw.split("\r\n\r\n").nth(1).unwrap_or("").to_string();
        serde_json::from_str(&body).expect("request body is JSON")
    }

    #[test]
    fn transport_posts_json_to_path_and_returns_parsed_reply() {
        use app_core::ingestion::LangGraphTransport;
        let (addr, seen) = mock_server("200 OK", r#"{"ok":true}"#);
        let transport = HttpTransport::new(format!("http://{addr}"), None);
        let reply = transport
            .post_json("/assistants/search", serde_json::json!({}))
            .expect("post");
        assert_eq!(reply, serde_json::json!({"ok": true}));
        let raw = seen.lock().expect("lock").clone();
        assert!(raw.contains("POST /assistants/search"), "got: {raw}");
        assert!(raw.contains("application/json"), "got: {raw}");
        assert_eq!(request_body(&seen), serde_json::json!({}));
    }

    #[test]
    fn transport_sends_api_key_header_when_set() {
        use app_core::ingestion::LangGraphTransport;
        let (addr, seen) = mock_server("200 OK", "[]");
        let transport = HttpTransport::new(format!("http://{addr}"), Some("secret".to_string()));
        transport
            .post_json("/threads/search", serde_json::json!({"limit": 1}))
            .expect("post");
        let raw = seen.lock().expect("lock").clone();
        assert!(raw.contains("secret"), "api key missing, got: {raw}");
    }

    #[test]
    fn transport_errors_on_server_error() {
        use app_core::ingestion::LangGraphTransport;
        let (addr, _) = mock_server("500 Internal Server Error", r#"{"detail":"bad"}"#);
        let transport = HttpTransport::new(format!("http://{addr}"), None);
        let err = transport
            .post_json("/threads/search", serde_json::json!({}))
            .expect_err("should fail on 500");
        assert!(format!("{err:?}").contains("500"), "got: {err:?}");
    }

    #[test]
    fn test_and_accept_take_the_setup_flags() {
        let cli = Cli::try_parse_from(["sherlock", "test", "--inputs", "t.jsonl", "--graph", "g"])
            .unwrap();
        let Commands::Test(t) = cli.command else {
            panic!("not test")
        };
        assert_eq!(
            (t.inputs.unwrap().to_str(), t.graph.as_deref()),
            (Some("t.jsonl"), Some("g"))
        );
        let cli = Cli::try_parse_from(["sherlock", "test", "-k", "slow"]).unwrap();
        let Commands::Test(t) = cli.command else {
            panic!("not test")
        };
        assert_eq!(
            (t.inputs, t.pass.args),
            (None, vec!["-k".to_string(), "slow".into()])
        );
        let cli = Cli::try_parse_from(["sherlock", "accept", "--ids", "a,b"]).unwrap();
        let Commands::Accept(a) = cli.command else {
            panic!("not accept")
        };
        assert_eq!(a.ids, ["a", "b"]);
    }
}
