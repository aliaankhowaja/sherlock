//! First-run setup: find the LangGraph app, create the starter files, and read them back. The same
//! functions serve `sherlock init` and the setup screens (`GET /api/project`, `POST /api/tests/import`).
//! Everything here is plain file work; running the tests is the engine's job (`sherlock-rec test`).

use crate::runner::id_ok;
use serde::Serialize;
use serde_json::{Map, Value};
use std::io::Write;
use std::path::{Path, PathBuf};

/// The tests file, relative to the project directory.
pub const INPUTS_PATH: &str = "tests/inputs.jsonl";
/// Largest import (text, and the file it makes), in bytes.
pub const MAX_IMPORT_BYTES: usize = 5 * 1024 * 1024;
/// The check file names the engine looks for (`sherlock.checks.FILENAMES`).
const CHECK_FILES: [&str; 2] = ["sherlock.yaml", "sherlock.yml"];
/// The engine's default when a check file has no `output_key` (`sherlock.checks.DEFAULT_OUTPUT_KEY`).
const DEFAULT_OUTPUT_KEY: &str = "final_output";
const MAX_LINE_ERRORS: usize = 50;
/// Where a project usually keeps the settings its agents read from the run context.
const SETTINGS_FILES: [&str; 6] = [
    "config.yaml",
    "config.yml",
    "config.json",
    "settings.yaml",
    "settings.yml",
    "settings.json",
];

const CHECK_TEMPLATE: &str = "\
# What a correct answer looks like. `sherlock test` scores each run's output against these checks.
# output_key: the state key of your graph that holds its final answer.
output_key: final_output
assert:
  # Replace this with checks for your own graph. Types: contains, icontains, contains-all,
  # contains-any, equals, regex, is-json. Put `not-` in front of a type to require the opposite.
  - {type: not-contains, value: \"Traceback\"}
";

const TESTS_README: &str = "\
# tests/inputs.jsonl

One test per line, as JSON. JSONL has no comments, so the format is explained here.

    {\"id\": \"refund-1\", \"graph\": \"my_graph\", \"input\": {\"question\": \"...\"}, \"expected\": \"...\"}

- `id` (required): letters, digits, `-`, `_`, `.`; unique in the file.
- `input` (required): what your graph is started with. Use your graph's own input keys.
- `graph` (optional): which graph from `langgraph.json`; leave it out when there is only one.
- `expected` (optional): the answer you want. Leave it out and `sherlock test` reports the run as
  unchecked; `sherlock accept` fills it in from a run you looked at and approved.

The example line is only a placeholder: replace its `input` with a real input for your graph.
";

/// The nearest `langgraph.json` in `start` or a parent directory.
pub fn find_langgraph_json(start: &Path) -> Option<PathBuf> {
    let abs = std::path::absolute(start).ok()?;
    abs.ancestors()
        .map(|d| d.join("langgraph.json"))
        .find(|p| p.is_file())
}

/// The graph names a `langgraph.json` declares, sorted (JSON objects here have no order).
pub fn graph_names(file: &Path) -> anyhow::Result<Vec<String>> {
    let text = std::fs::read_to_string(file)?;
    let v: Value = serde_json::from_str(&text)
        .map_err(|e| anyhow::anyhow!("{} is not valid JSON: {e}", file.display()))?;
    Ok(v["graphs"]
        .as_object()
        .map(|g| g.keys().cloned().collect())
        .unwrap_or_default())
}

/// What `init` did, so the caller can say it.
#[derive(Debug, Serialize)]
pub struct InitReport {
    pub root: PathBuf,
    pub graphs: Vec<String>,
    pub created: Vec<String>,
    pub kept: Vec<String>,
}

/// Write `content` only when `path` does not exist (never overwrites); true when it wrote.
fn create_new(path: &Path, content: &str) -> std::io::Result<bool> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    match std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)
    {
        Ok(mut f) => f.write_all(content.as_bytes()).map(|()| true),
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => Ok(false),
        Err(e) => Err(e),
    }
}

/// Add `.sherlock/` to `<root>/.gitignore` unless a line already covers it; true when it changed the file.
fn ignore_state_dir(root: &Path) -> std::io::Result<bool> {
    let path = root.join(".gitignore");
    let existing = std::fs::read_to_string(&path).unwrap_or_default();
    let covered = existing.lines().any(|l| {
        matches!(
            l.trim(),
            ".sherlock" | ".sherlock/" | "/.sherlock" | "/.sherlock/"
        )
    });
    if covered {
        return Ok(false);
    }
    let sep = if existing.is_empty() || existing.ends_with('\n') {
        ""
    } else {
        "\n"
    };
    std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)?
        .write_all(format!("{sep}.sherlock/\n").as_bytes())?;
    Ok(true)
}

/// The starter check file. When the project has a settings file, it is sent with every test run (`context_file`),
/// so the baseline carries the settings and a later diagnosis can tell which agent a changed setting belongs to.
fn check_template(root: &Path) -> String {
    let Some(name) = SETTINGS_FILES.iter().find(|n| root.join(n).is_file()) else {
        return CHECK_TEMPLATE.to_string();
    };
    CHECK_TEMPLATE.replacen(
        "output_key: final_output\n",
        &format!(
            "output_key: final_output\ncontext_file: {name}   # the settings sent with every test run\n"
        ),
        1,
    )
}

/// `sherlock init`: the starter files next to `langgraph.json`. Existing files are left alone.
pub fn init(langgraph_json: &Path) -> anyhow::Result<InitReport> {
    let root = langgraph_json
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_default();
    let graphs = graph_names(langgraph_json)?;
    let example = match graphs.as_slice() {
        [first, _, ..] => {
            serde_json::json!({"id": "example", "graph": first, "input": {"question": "Replace with an input your graph accepts"}})
        }
        _ => {
            serde_json::json!({"id": "example", "input": {"question": "Replace with an input your graph accepts"}})
        }
    };
    let mut report = InitReport {
        root: root.clone(),
        graphs,
        created: Vec::new(),
        kept: Vec::new(),
    };
    let files = [
        (INPUTS_PATH, format!("{example}\n")),
        ("tests/README.md", TESTS_README.to_string()),
        ("sherlock.yaml", check_template(&root)),
    ];
    for (name, content) in files {
        let list = if create_new(&root.join(name), &content)? {
            &mut report.created
        } else {
            &mut report.kept
        };
        list.push(name.to_string());
    }
    if ignore_state_dir(&root)? {
        report.created.push(".gitignore (added .sherlock/)".into());
    }
    Ok(report)
}

#[derive(Debug, Serialize)]
pub struct CheckInfo {
    pub present: bool,
    pub path: Option<String>,
    pub output_key: Option<String>,
}

/// The project's check file and the state key it reads. A line scan, not a YAML parse: the engine
/// owns the format, Rust only shows the key.
pub fn check_info(dir: &Path) -> CheckInfo {
    let found = CHECK_FILES
        .iter()
        .map(|n| dir.join(n))
        .find(|p| p.is_file());
    let output_key = found.as_ref().map(|p| {
        let text = std::fs::read_to_string(p).unwrap_or_default();
        text.lines()
            .find_map(|l| l.strip_prefix("output_key:"))
            .map(|v| {
                v.split('#')
                    .next()
                    .unwrap_or("")
                    .trim()
                    .trim_matches(['"', '\''])
            })
            .filter(|v| !v.is_empty())
            .unwrap_or(DEFAULT_OUTPUT_KEY)
            .to_string()
    });
    CheckInfo {
        present: found.is_some(),
        path: found.map(|p| p.display().to_string()),
        output_key,
    }
}

#[derive(Debug, Serialize)]
pub struct InputsInfo {
    pub present: bool,
    pub path: String,
    pub tests: usize,
    pub with_expected: usize,
    /// The id of every test, in file order.
    pub ids: Vec<String>,
}

/// The non-blank lines of the tests file that are JSON objects with an `id`.
fn read_tests(file: &Path) -> Vec<Value> {
    std::fs::read_to_string(file)
        .unwrap_or_default()
        .lines()
        .filter_map(|l| serde_json::from_str::<Value>(l).ok())
        .filter(|v| v["id"].is_string())
        .collect()
}

pub fn inputs_info(dir: &Path) -> InputsInfo {
    let file = dir.join(INPUTS_PATH);
    let tests = read_tests(&file);
    InputsInfo {
        present: file.is_file(),
        path: file.display().to_string(),
        tests: tests.len(),
        with_expected: tests.iter().filter(|t| !t["expected"].is_null()).count(),
        ids: tests
            .iter()
            .filter_map(|t| t["id"].as_str().map(String::from))
            .collect(),
    }
}

/// One thing wrong with an import, at a 1-based line of the pasted text.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct LineError {
    pub line: usize,
    pub message: String,
}

#[derive(Debug)]
pub enum ImportError {
    /// The text has problems; every one is listed (at most 50).
    Invalid(Vec<LineError>),
    TooBig(String),
    Io(String),
}

#[derive(Debug, Serialize)]
pub struct Imported {
    pub added: usize,
    pub total: usize,
    pub path: String,
}

fn err(line: usize, message: impl Into<String>) -> LineError {
    LineError {
        line,
        message: message.into(),
    }
}

/// One test, checked: the line of the text it came from, its id, and the JSON line to write.
fn check_test(line: usize, v: &Value) -> Result<(String, String), LineError> {
    let o = v.as_object().ok_or_else(|| {
        err(
            line,
            "a test is a JSON object like {\"id\": ..., \"input\": {...}}",
        )
    })?;
    let id = match o.get("id").and_then(Value::as_str) {
        Some(id) if id_ok(id) => id,
        Some(id) => {
            return Err(err(
                line,
                format!(
                    "id `{id}` is not valid: use letters, digits, - _ . (at most 64, not starting with . or -)"
                ),
            ));
        }
        None => return Err(err(line, "missing `id` (a short name for this test)")),
    };
    if !o.get("input").is_some_and(Value::is_object) {
        return Err(err(
            line,
            "missing `input` (an object: what your graph is started with)",
        ));
    }
    if o.get("graph")
        .is_some_and(|g| g.as_str().is_none_or(str::is_empty))
    {
        return Err(err(
            line,
            "`graph` must be a graph name from langgraph.json",
        ));
    }
    Ok((id.to_string(), v.to_string()))
}

/// RFC 4180 rows with the line each starts on. Quoted fields may hold commas, quotes and newlines.
fn parse_csv(text: &str) -> Result<Vec<(usize, Vec<String>)>, LineError> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let (mut rows, mut row, mut field) = (Vec::new(), Vec::new(), String::new());
    let (mut line, mut row_line, mut quoted_at) = (1, 1, None);
    let mut chars = text.chars().peekable();
    let mut end_row = |row: &mut Vec<String>, field: &mut String, row_line: usize| {
        row.push(std::mem::take(field));
        let done = std::mem::take(row);
        if done != [""] {
            rows.push((row_line, done));
        }
    };
    while let Some(c) = chars.next() {
        match (quoted_at, c) {
            (Some(_), '"') if chars.peek() == Some(&'"') => {
                chars.next();
                field.push('"');
            }
            (Some(_), '"') => quoted_at = None,
            (Some(_), _) => {
                line += usize::from(c == '\n');
                field.push(c);
            }
            (None, '"') if field.is_empty() => quoted_at = Some(line),
            (None, ',') => row.push(std::mem::take(&mut field)),
            (None, '\r') => {}
            (None, '\n') => {
                end_row(&mut row, &mut field, row_line);
                line += 1;
                row_line = line;
            }
            (None, _) => field.push(c),
        }
    }
    if let Some(at) = quoted_at {
        return Err(err(at, "a quoted value is never closed"));
    }
    if !field.is_empty() || !row.is_empty() {
        end_row(&mut row, &mut field, row_line);
    }
    Ok(rows)
}

/// CSV (`id`, input columns, optional `expected`) as `(line, test object)`.
fn csv_tests(text: &str) -> Result<Vec<(usize, Value)>, Vec<LineError>> {
    let rows = parse_csv(text).map_err(|e| vec![e])?;
    let Some(((hline, header), body)) = rows.split_first().map(|(h, b)| (h.clone(), b)) else {
        return Err(vec![err(
            1,
            "the CSV is empty: the first row names the columns",
        )]);
    };
    let header: Vec<String> = header.iter().map(|h| h.trim().to_string()).collect();
    let mut seen = std::collections::HashSet::new();
    if let Some(dup) = header.iter().find(|h| !seen.insert(h.as_str())) {
        return Err(vec![err(
            hline,
            format!("the column `{dup}` appears twice"),
        )]);
    }
    if !header.iter().any(|h| h == "id") {
        return Err(vec![err(hline, "the first row needs an `id` column")]);
    }
    let mut errors = Vec::new();
    let mut tests = Vec::new();
    for (line, cells) in body {
        if cells.len() != header.len() {
            errors.push(err(
                *line,
                format!(
                    "{} values but the header has {} columns",
                    cells.len(),
                    header.len()
                ),
            ));
            continue;
        }
        let mut test = Map::new();
        let mut input = Map::new();
        for (name, cell) in header.iter().zip(cells) {
            match name.as_str() {
                "id" => test.insert("id".into(), cell.trim().into()),
                "expected" if cell.is_empty() => None,
                "expected" => test.insert("expected".into(), cell.clone().into()),
                _ => input.insert(name.clone(), cell.clone().into()),
            };
        }
        test.insert("input".into(), Value::Object(input));
        tests.push((*line, Value::Object(test)));
    }
    if errors.is_empty() {
        Ok(tests)
    } else {
        Err(errors)
    }
}

/// `POST /api/tests/import`: check `text` (`jsonl` or `csv`) and write it to `<dir>/tests/inputs.jsonl`.
/// `replace` overwrites the file; otherwise the tests are appended and an id already there is refused.
/// Nothing is written unless every test is valid.
pub fn import(
    dir: &Path,
    format: &str,
    text: &str,
    replace: bool,
) -> Result<Imported, ImportError> {
    let too_big = || {
        ImportError::TooBig(format!(
            "the tests file is limited to {} MB",
            MAX_IMPORT_BYTES >> 20
        ))
    };
    if text.len() > MAX_IMPORT_BYTES {
        return Err(too_big());
    }
    let tests: Vec<(usize, Result<Value, String>)> = match format {
        "jsonl" => text
            .lines()
            .enumerate()
            .filter(|(_, l)| !l.trim().is_empty())
            .map(|(i, l)| {
                let v = serde_json::from_str(l).map_err(|e| format!("not valid JSON: {e}"));
                (i + 1, v)
            })
            .collect(),
        "csv" => csv_tests(text)
            .map_err(ImportError::Invalid)?
            .into_iter()
            .map(|(line, v)| (line, Ok(v)))
            .collect(),
        other => {
            return Err(ImportError::Invalid(vec![err(
                1,
                format!("unknown format `{other}`: use jsonl or csv"),
            )]));
        }
    };
    if tests.is_empty() {
        return Err(ImportError::Invalid(vec![err(
            1,
            "no tests found in the text",
        )]));
    }
    let file = dir.join(INPUTS_PATH);
    let existing = if replace {
        String::new()
    } else {
        std::fs::read_to_string(&file).unwrap_or_default()
    };
    let mut ids: std::collections::HashMap<String, usize> = std::collections::HashMap::new();
    let mut lines = Vec::new();
    let mut errors = Vec::new();
    for (line, v) in &tests {
        let checked = match v {
            Ok(v) => check_test(*line, v),
            Err(m) => Err(err(*line, m.clone())),
        };
        match checked {
            Err(e) => errors.push(e),
            Ok((id, json)) => {
                if let Some(first) = ids.insert(id.clone(), *line) {
                    errors.push(err(
                        *line,
                        format!("duplicate id `{id}` (first on line {first})"),
                    ));
                } else if read_tests_from(&existing).any(|t| t["id"] == id.as_str()) {
                    errors.push(err(*line, format!("id `{id}` is already in {INPUTS_PATH}")));
                }
                lines.push(json);
            }
        }
    }
    if !errors.is_empty() {
        errors.truncate(MAX_LINE_ERRORS);
        return Err(ImportError::Invalid(errors));
    }
    let mut out = existing;
    if !out.is_empty() && !out.ends_with('\n') {
        out.push('\n');
    }
    for l in &lines {
        out.push_str(l);
        out.push('\n');
    }
    if out.len() > MAX_IMPORT_BYTES {
        return Err(too_big());
    }
    let tmp = file.with_extension("jsonl.tmp");
    std::fs::create_dir_all(file.parent().unwrap_or(dir))
        .and_then(|()| std::fs::write(&tmp, &out))
        .and_then(|()| std::fs::rename(&tmp, &file))
        .map_err(|e| ImportError::Io(format!("cannot write {}: {e}", file.display())))?;
    Ok(Imported {
        added: lines.len(),
        total: read_tests_from(&out).count(),
        path: file.display().to_string(),
    })
}

#[derive(Debug)]
pub enum RemoveError {
    /// These ids are not in the tests file; nothing was removed.
    Unknown(Vec<String>),
    Io(String),
}

#[derive(Debug, Serialize)]
pub struct Removed {
    pub removed: usize,
    pub total: usize,
}

/// `POST /api/tests/remove`: drop the tests with these ids from `<dir>/tests/inputs.jsonl`.
/// All or nothing: an id that is not there refuses the whole request. Other lines stay as they were.
pub fn remove(dir: &Path, ids: &[String]) -> Result<Removed, RemoveError> {
    let file = dir.join(INPUTS_PATH);
    let text = std::fs::read_to_string(&file).unwrap_or_default();
    let has = |id: &str| read_tests_from(&text).any(|t| t["id"] == id);
    let unknown: Vec<String> = ids.iter().filter(|i| !has(i)).cloned().collect();
    if !unknown.is_empty() {
        return Err(RemoveError::Unknown(unknown));
    }
    let is_removed = |l: &str| {
        serde_json::from_str::<Value>(l)
            .ok()
            .and_then(|v| v["id"].as_str().map(|i| ids.iter().any(|x| x == i)))
            .unwrap_or(false)
    };
    let mut out = String::new();
    for l in text.lines().filter(|l| !is_removed(l)) {
        out.push_str(l);
        out.push('\n');
    }
    let tmp = file.with_extension("jsonl.tmp");
    std::fs::write(&tmp, &out)
        .and_then(|()| std::fs::rename(&tmp, &file))
        .map_err(|e| RemoveError::Io(format!("cannot write {}: {e}", file.display())))?;
    Ok(Removed {
        removed: read_tests_from(&text).count() - read_tests_from(&out).count(),
        total: read_tests_from(&out).count(),
    })
}

fn read_tests_from(text: &str) -> impl Iterator<Item = Value> + '_ {
    text.lines()
        .filter_map(|l| serde_json::from_str::<Value>(l).ok())
        .filter(|v| v["id"].is_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("sherlock-setup-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn lines(dir: &Path) -> Vec<String> {
        std::fs::read_to_string(dir.join(INPUTS_PATH))
            .unwrap()
            .lines()
            .map(String::from)
            .collect()
    }

    fn invalid(r: Result<Imported, ImportError>) -> Vec<LineError> {
        match r {
            Err(ImportError::Invalid(e)) => e,
            other => panic!("expected invalid, got {other:?}"),
        }
    }

    #[test]
    fn remove_drops_only_the_named_tests_and_refuses_an_unknown_id() {
        let d = temp("remove");
        import(&d, "jsonl", "{\"id\":\"a\",\"input\":{}}\n{\"id\":\"b\",\"input\":{}}\n{\"id\":\"c\",\"input\":{}}\n", false).unwrap();
        assert!(
            matches!(remove(&d, &["a".into(), "zz".into()]), Err(RemoveError::Unknown(u)) if u == ["zz"])
        );
        assert_eq!(lines(&d).len(), 3, "an unknown id removes nothing");
        let r = remove(&d, &["a".into(), "c".into()]).unwrap();
        assert_eq!((r.removed, r.total), (2, 1));
        assert_eq!(inputs_info(&d).ids, ["b"]);
    }

    #[test]
    fn jsonl_is_appended_and_a_bad_line_or_duplicate_is_named_by_line_number() {
        let d = temp("jsonl");
        let ok = "{\"id\":\"a\",\"input\":{\"q\":1}}\n\n{\"id\":\"b\",\"input\":{},\"expected\":\"x\"}\n";
        let done = import(&d, "jsonl", ok, false).unwrap();
        assert_eq!((done.added, done.total), (2, 2));
        let more = import(&d, "jsonl", "{\"id\":\"c\",\"input\":{}}", false).unwrap();
        assert_eq!((more.added, more.total), (1, 3));
        assert_eq!(lines(&d).len(), 3);

        let e = invalid(import(
            &d,
            "jsonl",
            "{\"id\":\"d\",\"input\":{}}\nnot json\n{\"id\":\"e\"}",
            false,
        ));
        assert_eq!(e.iter().map(|e| e.line).collect::<Vec<_>>(), [2, 3]);
        let e = invalid(import(
            &d,
            "jsonl",
            "{\"id\":\"a\",\"input\":{}}\n{\"id\":\"z\",\"input\":{}}\n{\"id\":\"z\",\"input\":{}}",
            false,
        ));
        assert!(e[0].message.contains("already in"), "{e:?}");
        assert!(
            e[1].message.contains("duplicate id `z` (first on line 2)"),
            "{e:?}"
        );
        assert_eq!(lines(&d).len(), 3, "a refused import writes nothing");

        let done = import(&d, "jsonl", "{\"id\":\"a\",\"input\":{}}", true).unwrap();
        assert_eq!((done.added, done.total), (1, 1));
    }

    #[test]
    fn csv_columns_become_the_input_and_expected_is_kept_apart() {
        let d = temp("csv");
        let csv = "id,question,expected\r\nq1,\"hello, \"\"world\"\"\nline two\",42\nq2,plain,\n";
        let done = import(&d, "csv", csv, false).unwrap();
        assert_eq!(done.added, 2);
        let rows: Vec<Value> = lines(&d)
            .iter()
            .map(|l| serde_json::from_str(l).unwrap())
            .collect();
        assert_eq!(rows[0]["input"]["question"], "hello, \"world\"\nline two");
        assert_eq!(rows[0]["expected"], "42");
        assert!(rows[1].get("expected").is_none());
        let e = invalid(import(&d, "csv", "id,q\nr1,a\nr2,b,c\n", true));
        assert_eq!(e[0].line, 3);
        assert!(
            invalid(import(&d, "csv", "q\nx\n", true))[0]
                .message
                .contains("`id` column")
        );
        assert!(
            invalid(import(&d, "csv", "id,q\nr1,\"open\n", true))[0]
                .message
                .contains("never closed")
        );
    }

    #[test]
    fn nothing_over_the_limit_is_written() {
        let d = temp("big");
        let big = format!(
            "{{\"id\":\"a\",\"input\":{{\"t\":\"{}\"}}}}",
            "x".repeat(MAX_IMPORT_BYTES)
        );
        assert!(matches!(
            import(&d, "jsonl", &big, false),
            Err(ImportError::TooBig(_))
        ));
        assert!(!d.join(INPUTS_PATH).exists());
    }

    #[test]
    fn init_creates_the_starter_files_once_and_never_overwrites() {
        let d = temp("init");
        std::fs::write(
            d.join("langgraph.json"),
            r#"{"graphs": {"triage": "./a.py:g", "other": "./b.py:g"}}"#,
        )
        .unwrap();
        std::fs::write(d.join(".gitignore"), "target").unwrap();
        let r = init(&d.join("langgraph.json")).unwrap();
        assert_eq!(r.graphs, ["other", "triage"]);
        assert_eq!(r.created.len(), 4, "{r:?}");
        assert_eq!(
            std::fs::read_to_string(d.join(".gitignore")).unwrap(),
            "target\n.sherlock/\n"
        );
        assert!(lines(&d)[0].contains("\"graph\":\"other\""));
        assert_eq!(inputs_info(&d).tests, 1);
        let check = check_info(&d);
        assert_eq!(
            (check.present, check.output_key.as_deref()),
            (true, Some("final_output"))
        );

        std::fs::write(
            d.join("sherlock.yaml"),
            "output_key: answer  # mine\nassert: []\n",
        )
        .unwrap();
        let again = init(&d.join("langgraph.json")).unwrap();
        assert!(again.created.is_empty(), "{again:?}");
        assert_eq!(again.kept.len(), 3);
        assert_eq!(check_info(&d).output_key.as_deref(), Some("answer"));
        assert_eq!(
            std::fs::read_to_string(d.join(".gitignore"))
                .unwrap()
                .matches(".sherlock/")
                .count(),
            1
        );
    }

    #[test]
    fn init_sends_the_projects_settings_file_with_every_test() {
        let d = temp("init-settings");
        std::fs::write(d.join("langgraph.json"), r#"{"graphs": {"g": "./a.py:g"}}"#).unwrap();
        std::fs::write(d.join("config.yaml"), "tone: friendly\n").unwrap();
        init(&d.join("langgraph.json")).unwrap();
        let check = std::fs::read_to_string(d.join("sherlock.yaml")).unwrap();
        assert!(check.contains("\ncontext_file: config.yaml "), "{check}");
        let plain = temp("init-no-settings");
        std::fs::write(
            plain.join("langgraph.json"),
            r#"{"graphs": {"g": "./a.py:g"}}"#,
        )
        .unwrap();
        init(&plain.join("langgraph.json")).unwrap();
        let check = std::fs::read_to_string(plain.join("sherlock.yaml")).unwrap();
        assert!(!check.contains("context_file"), "{check}");
    }

    #[test]
    fn langgraph_json_is_found_in_a_parent() {
        let d = temp("find");
        std::fs::create_dir_all(d.join("a/b")).unwrap();
        assert_eq!(find_langgraph_json(&d.join("a/b")), None);
        std::fs::write(d.join("langgraph.json"), "{}").unwrap();
        assert_eq!(
            find_langgraph_json(&d.join("a/b")),
            Some(std::path::absolute(d.join("langgraph.json")).unwrap())
        );
    }
}
