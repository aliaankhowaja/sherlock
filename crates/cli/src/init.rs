//! `sherlock init`: starter files for a LangGraph project. No engine call; the files are `app_core::setup`'s.

use app_core::setup;
use std::path::Path;

/// Set up the project that holds (or is under) `cwd`'s `langgraph.json`; the text to print.
pub fn run(cwd: &Path) -> Result<String, String> {
    let file = setup::find_langgraph_json(cwd).ok_or(
        "no langgraph.json here or in a parent folder. Sherlock debugs a LangGraph app served by \
         `langgraph dev`: run this from your app's folder (the one with langgraph.json).",
    )?;
    let r = setup::init(&file).map_err(|e| format!("cannot set up {}: {e}", file.display()))?;
    let mut out = format!(
        "Found {} (graphs: {}).\n",
        file.display(),
        if r.graphs.is_empty() {
            "none listed".to_string()
        } else {
            r.graphs.join(", ")
        }
    );
    if !r.created.is_empty() {
        out += &format!("Created: {}\n", r.created.join(", "));
    }
    if !r.kept.is_empty() {
        out += &format!("Already there, left as it is: {}\n", r.kept.join(", "));
    }
    if std::path::absolute(cwd).ok().as_deref() != Some(r.root.as_path()) {
        out += &format!("Run the commands below from {}.\n", r.root.display());
    }
    out += "\nNext:\n\
            \x20 1. sherlock test    run every test in tests/inputs.jsonl against your graph\n\
            \x20 2. sherlock accept  keep the answers you are happy with as the expected ones\n\
            \x20 3. sherlock ui      open the web app to look at runs and ask why one failed\n";
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("sherlock-init-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn without_langgraph_json_it_says_what_sherlock_needs() {
        let d = temp("none");
        let e = run(&d).unwrap_err();
        assert!(
            e.contains("langgraph.json") && e.contains("langgraph dev"),
            "{e}"
        );
        assert!(!d.join("sherlock.yaml").exists());
    }

    #[test]
    fn it_creates_the_starter_files_and_names_the_next_three_commands() {
        let d = temp("make");
        std::fs::write(
            d.join("langgraph.json"),
            r#"{"graphs": {"triage": "./a.py:g"}}"#,
        )
        .unwrap();
        let out = run(&d).unwrap();
        for f in [
            "tests/inputs.jsonl",
            "tests/README.md",
            "sherlock.yaml",
            ".gitignore",
        ] {
            assert!(d.join(f).is_file(), "{f}");
        }
        assert!(
            std::fs::read_to_string(d.join(".gitignore"))
                .unwrap()
                .contains(".sherlock/")
        );
        let (t, a, u) = (
            out.find("sherlock test").unwrap(),
            out.find("sherlock accept").unwrap(),
            out.find("sherlock ui").unwrap(),
        );
        assert!(t < a && a < u, "{out}");
        assert!(out.contains("graphs: triage"), "{out}");
    }

    #[test]
    fn it_never_overwrites_and_works_from_a_subfolder() {
        let d = temp("again");
        std::fs::write(d.join("langgraph.json"), r#"{"graphs": {}}"#).unwrap();
        std::fs::create_dir_all(d.join("tests")).unwrap();
        std::fs::write(d.join("tests/inputs.jsonl"), "mine\n").unwrap();
        std::fs::write(d.join("sherlock.yaml"), "mine: true\n").unwrap();
        std::fs::create_dir_all(d.join("sub")).unwrap();
        let out = run(&d.join("sub")).unwrap();
        assert_eq!(
            std::fs::read_to_string(d.join("tests/inputs.jsonl")).unwrap(),
            "mine\n"
        );
        assert_eq!(
            std::fs::read_to_string(d.join("sherlock.yaml")).unwrap(),
            "mine: true\n"
        );
        assert!(
            out.contains("left as it is: tests/inputs.jsonl, sherlock.yaml"),
            "{out}"
        );
        assert!(out.contains("from "), "{out}");
        let second = run(&d).unwrap();
        assert_eq!(
            std::fs::read_to_string(d.join(".gitignore"))
                .unwrap()
                .matches(".sherlock/")
                .count(),
            1
        );
        assert!(!second.contains("Created: tests/inputs.jsonl"), "{second}");
    }
}
