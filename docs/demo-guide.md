# Sherlock demo guide

How to install Sherlock on a laptop, run the example apps, show each use case in the web app, run a 10-minute demo, and debug when it goes wrong.

Facts in this guide come from the repo (`README.md`, `AGENTS.md`, `docs/demo-laptop.md`, each example's `README.md` and `DEMO.md`, `crates/`, `ui/src/v5`) and from the end-to-end run of 2026-12-08 (`~/scratch/e2e/findings`). Anything not seen in code or in a run is marked **(unverified)**.

`<SHERLOCK>` below means the folder where you cloned the Sherlock repo.

## Quick start (two commands)

From the Sherlock repo folder:

```sh
make install                          # once per laptop: web app, sherlock binary, engine, PATH (Windows: python scripts/install.py)
make example NAME=lunch-order         # sets the example up once, then opens it in Sherlock (Windows: python scripts/example.py lunch-order)
```

`make example` makes the project in `~/sherlock-examples/<name>`, gives it its own venv with the engine and the app (so an
old `sherlock-rec` on PATH cannot win), records the tests once and keeps those answers, then runs `sherlock ui` with the
app started and connected. Without `NAME` it lists the examples. During the demo, in a second terminal:

```sh
make break NAME=lunch-order STORY=settings    # plant a story's break and run the tests (some fail)
make reset NAME=lunch-order                   # undo it and run the tests again (all pass), before the next story
```

Windows: `python scripts/example.py lunch-order break settings` and `python scripts/example.py lunch-order reset`.
The sections below explain the same steps by hand.

## 1. Install and setup

### 1.1 Tools (once)

| Tool | Version | Windows | macOS |
|---|---|---|---|
| Git (includes Git Bash) | any | https://git-scm.com/download/win | `xcode-select --install` |
| Python | 3.12 or 3.13 | https://www.python.org/downloads/ (tick "Add python.exe to PATH") | `brew install python@3.12` |
| uv | any | `winget install astral-sh.uv` | `brew install uv` |
| Node.js | 20 or newer | `winget install OpenJS.NodeJS.LTS` | `brew install node` |
| Rust | stable | https://rustup.rs (asks for Visual Studio Build Tools, C++ workload) | https://rustup.rs |
| VS Code | any | https://code.visualstudio.com | `brew install --cask visual-studio-code` |

Open a NEW terminal after installing, so the tools are found. `make` is not needed on Windows.

### 1.2 Get Sherlock and build it

```
git clone https://github.com/aliaankhowaja/sherlock.git
cd sherlock
```

Pick one:

| Way | Command | What you get |
|---|---|---|
| Installer (laptops, recommended) | `python scripts/install.py` | web app built, `sherlock` binary with the web app inside, engine `sherlock-rec`, both on PATH, then `sherlock doctor`. First run 5-10 minutes. Windows PowerShell, cmd and macOS zsh all work. |
| Developer build | `make setup` (Windows: `bash scripts/setup.sh` in Git Bash) | `target/debug/sherlock` and `ui/dist`. It does not put `sherlock-rec` on PATH; the example's venv does that (1.3). |

If the installer ends with "One more step", run the line it prints and open a new terminal. Check: `sherlock doctor` (every line `ok`; "note langgraph.json" is fine outside an app folder).

Not sure what is missing: `make doctor` or `bash scripts/doctor.sh`.

### 1.3 One example project (do this per example)

The four examples are `course-advisor`, `exam-grader`, `refund-assistant`, `loan-assistant` under `<SHERLOCK>/examples/`. Each is made into its own git project so the stories have commits to blame.

**Windows (PowerShell)**

```powershell
cd <SHERLOCK>\examples\loan-assistant
python demo.py init C:\demo\loans
cd C:\demo\loans
py -3.12 -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install <SHERLOCK>\python\sherlock
pip install -e .
```

If PowerShell refuses to run `Activate.ps1`, run `Set-ExecutionPolicy -Scope Process Bypass` first **(unverified, standard Windows behaviour)**.

**macOS (Terminal)**

```sh
cd <SHERLOCK>/examples/loan-assistant
python3 demo.py init ~/demo/loans
cd ~/demo/loans
python3.12 -m venv .venv
source .venv/bin/activate
pip install <SHERLOCK>/python/sherlock
pip install -e .
```

With uv instead of `venv` (this is what the e2e run used): `uv venv -p 3.12 .venv && uv pip install -p .venv/bin/python <SHERLOCK>/python/sherlock -e .` (Windows: `.venv\Scripts\python.exe`).

Install `python/sherlock` first so `pip install -e .` does not look for it online.

For another example, replace `loan-assistant` / `loans` with its name. The project folder holds `langgraph.json`, `config.yaml` (the settings), `sherlock.yaml` (the check), `tests/inputs.jsonl`, `demo.py`, `e2e.py`.

### 1.4 The PATH trap: an old `sherlock-rec`

`sherlock test`, `sherlock why` and `sherlock ui` run the engine `sherlock-rec`. Sherlock looks for it in this order: flag `--sherlock-rec`, env `SHERLOCK_REC`, then PATH. An older install in `~/.local/bin` (macOS) or the user `Scripts` folder (Windows) has no `--app-port` option, so the app cannot be started and everything that needs the app fails. On the e2e machine, `~/.local/bin/sherlock-rec` had no `--app-port` and the venv one had it.

Check which one wins:

```sh
# macOS / Git Bash
which -a sherlock-rec sherlock
sherlock-rec run --help | grep -- --app-port        # must print lines; nothing printed = old engine
```

```powershell
# Windows PowerShell
where.exe sherlock-rec sherlock
sherlock-rec run --help | Select-String app-port    # must print lines; nothing printed = old engine
```

Fix, in order of preference:

1. Activate the project's venv in the terminal you start `sherlock ui` from, so `.venv/bin` (Windows: `.venv\Scripts`) is first on PATH. Re-run the check above.
2. Or point at it directly: macOS `export SHERLOCK_REC=$PWD/.venv/bin/sherlock-rec`; PowerShell `$env:SHERLOCK_REC = "$PWD\.venv\Scripts\sherlock-rec.exe"`; or pass `--sherlock-rec <path>`.
3. If an older `sherlock` binary also sits earlier on PATH, call the new one by full path (`<SHERLOCK>/target/debug/sherlock` or `~/.local/bin/sherlock` after `python scripts/install.py`).

The same applies to `uv`: if `sherlock ui` is started with a PATH that lacks `uv`, the "Start my app" button fails with HTTP 422 "could not start uv: No such file" (seen in the e2e run, agent B; the project has a `pyproject.toml`, so the default start command is `uv run langgraph dev`). Add `uv` to PATH and restart `sherlock ui`.

## 2. Running each example app

| Example | Agents | Stand-in ports | Stories (`python demo.py stories`) |
|---|---|---|---|
| `course-advisor` | 14 | 7101 university, 7102 model | `fees-v2-4`, `limits-joint`, `scholarship-cutoff`, `timetable-cancelled`, `friday-either`, `upstream-moved` |
| `exam-grader` | 11 | 7201, 7202 | `strict-grader`, `weights-and-late`, `late-cap-removed`, `rubric-weights-changed`, `slow-sandbox`, `feedback-and-plagiarism` |
| `refund-assistant` | 7 | 7301 orders, 7302 fraud, 7303 model | `settings`, `outside`, `new-policy`, `cant-tell`, `code` (optional); from DEMO.md, not re-verified |
| `loan-assistant` | 7 | 7401 payroll, 7402 bureau, 7403 model | `settings`, `joint`, `outside`, `either`, `cannot-tell`, `code-refactor` (optional) |
| `lunch-order` (new, simplest, show first) | 6 | 7501 menu service, 7502 model | `settings`, `joint`, `outside`, `either`, `cannot-tell` (verdicts per `examples/lunch-order/DEMO.md`; section 4) |

The stand-ins start inside the app's own process and are skipped if their port is taken. Change them with the env vars in each example's README (loan: `PAYROLL_API_PORT`, `CREDIT_BUREAU_PORT`, `LLM_STUB_PORT`). Keep them the same for recording and replay: the port is part of every recorded request.

### Start

From the project folder, venv active:

```
sherlock test        # starts the app under the recorder, runs the tests; first run ~30 s
sherlock accept      # keeps today's answers as the expected ones
sherlock ui          # web app on http://127.0.0.1:3000 (opens the browser)
```

`sherlock ui` options (from `sherlock ui --help`): `--port <PORT>` (default 3000), `--no-open` (no browser), `--langgraph-url <URL>` (use an app that is already running; **do not use it for the demo**, see below). Run from a folder with `langgraph.json` and without `--langgraph-url`: Sherlock then starts your app itself in replay mode on a free port and stops it when you quit. That replay app is what **Find the cause** needs. With a fixed `--langgraph-url`, **Find the cause** ends with "The last try stopped with an error (no replay session on this cassette: start the server with sherlock-rec run --replay ...)" (agent B, F2).

First browser visit to `/` opens the Welcome page (the choice is remembered in the browser, key `sherlock-welcomed`). Choose **Connect my app** (setup wizard, section 3, UC-1) or **Explore the demo** (goes to the Pipeline). To see Welcome again, clear the site data for the address.

### Check it is up

```sh
curl -s http://127.0.0.1:3000/api/info      # PowerShell: curl.exe -s ... or Invoke-RestMethod
curl -s http://127.0.0.1:3000/api/app       # {"state": "running" | "stopped" | "starting", "url": ...}
```

- `/api/info` returns `source`, `url`, `sherlock_dir`, `token` and `run`. POST requests need the token as header `X-Sherlock-Token`.
- `/api/app` `state` must be `running` before "Find the cause" works. The app answers `GET <url>/ok` with 200.
- In the browser, the bottom of the left rail shows "Connected to Sherlock" (tooltip), or "The server is not answering" when the server is down.

### Reset between stories

```
python demo.py reset      # back to the good version; recordings and accepted answers are kept
python demo.py break <story>
sherlock test             # the same tests; the broken ones fail
```

`demo.py break` and `reset` only work inside a project made by `demo.py init`, not inside the Sherlock repo. After `reset`, run `sherlock test` once more if you want the next story's session to start from passing.

Stop: Ctrl-C in the `sherlock ui` terminal; it also stops the app and the stand-in services. Start from scratch: `python demo.py init <new folder>` again (do not reuse a folder).

## 3. Use cases on screen

Labels below are the ones in `ui/src/v5` of this branch. Agent names are shown humanized (`affordability_calculator` appears as "Affordability calculator"); setting keys are shown as written in `config.yaml`. Screens: left rail Pipeline, Tests, Overview, Sessions, Agents, Rules, Recordings, Settings, Help.

Verified so far means: label read in the code. Behaviour seen in a real run is marked **(seen)** with the agent that saw it; findings are in section 6 as they come in.

Quick values check for any use case, from a terminal (token from `/api/info`):

```sh
curl -s http://127.0.0.1:3000/api/info                          # note "token"
curl -s -H "X-Sherlock-Token: <token>" http://127.0.0.1:3000/api/sessions
```

Files: `.sherlock/sessions.jsonl` (one line per `sherlock test`), `.sherlock/tests/<session>.json` (results), `.sherlock/diagnoses/<run>.json` (verdicts, section 5.3), `.sherlock/app.log`.

### UC-1 Set up Sherlock for an app (the wizard)

1. Open `http://127.0.0.1:3000/setup` (or Welcome, then **Connect my app**).
2. Step 1 "Find your app". Title "We found your app." The agents are drawn as a graph. If the app is not running the button says **Start it for me** ("Starting your app. This takes a few seconds."; it works before anything is recorded; it runs `uv run langgraph dev`, which can swap your Sherlock install, see 5.2); when it is up: "<graph> · N agents · running at 127.0.0.1:<port>" and **Continue**.
3. Step 2 "Add test inputs." Three tabs: **Import a file** (Recommended; drop a `.jsonl` or `.csv`, or **Choose a file**), **Type one** (a test name, a JSON object, **Add this test**), **Use my pytest tests** (run `sherlock test`, then **Check again**). A project that already has tests shows "<file> · N tests" with **Replace** and **Add more**; **Show each test** opens the list with a **Remove** button per test ("Removed <id>.", the count drops). **Continue**.
4. Step 3 "Run them once." Button **Run N tests**. This is the only step that calls the app for real; progress is shown; **Continue** when done. A failed run offers **Run again**.
5. Step 4 "Your baseline." Heading is "N of M tests pass your rules." (rules from `sherlock.yaml`), or "N of M tests match their expected answer." when every test already carries an expected answer, or "Save these N answers as your baseline?" in snapshot mode. Tabs **Rules** and **Exact answer (snapshot)**; **Save these N answers as my baseline** shows in both tabs ("Saved to tests/inputs.jsonl"). Per test **Show answer**. Then **Open the pipeline**.

Point at: the agent graph matches the DEMO.md team; "N calls recorded. Your app is not called again."; after saving, `tests/inputs.jsonl` has an `expected` for every test.

Extensions seen in code: no `langgraph.json` gives "We couldn't find your app." with an example file and **Check again** (2a); an app that dies at start gives "Your app stopped right after it started." (2b); not-valid JSON in Type one gives "That is not valid JSON: ..." (5a, one test). Importing a bad file (5a, rows) **(unverified)**.

Trap: baseline runs recorded without run settings make a later diagnosis say "Can't tell ... differs in <every setting>". `sherlock init` now writes `context_file: config.yaml` into `sherlock.yaml`, but the web wizard never writes `sherlock.yaml`: a project set up only through the GUI still records runs without settings (known limit; fix: add `context_file: config.yaml` to `sherlock.yaml`). The terminal route (`sherlock test`, `sherlock accept`) never had the problem. UC-1 was blocked at step 1 by bug 4 on the old build and is **(unverified)** in the GUI since the fix.

### UC-2 Run the tests and triage failures

1. Run the tests: `sherlock test` in the project folder (terminal). Or press **Run tests** in the Pipeline strip or on the Tests page ("Running tests... 2 of 10", then a new session; section 6, bug 2).
2. In the browser open **Pipeline**. The strip on the canvas says "Session N: X of Y tests broke" and "P% passing, down from Q% in session N-1". Every pass: "Session N: every test passes." and "Nothing to debug right now."
3. Left panel "Tests": groups **Broke**, **Broke, cause unclear**, **Needs a correct answer**, **Passing** (Passing is collapsed), with a **Filter tests** box. The **Tests** page in the rail shows a table (Test, Latest result, Caused by) with chips All / Broke / Needs a correct answer / Passing, each with a count.
4. Click a broke test: the run page opens at `/runs/<id>`. The canvas shows the agents; "Passing run" and "Diff N" switch what the canvas shows; the agent whose output differs is tinted and shows a chip "<key> <value>" (with the passing value as "was").

Point at: counts on the Tests page equal the `sherlock test` summary and `.sherlock/tests/<session>.json`. When no `langgraph dev` is up: "Start my app" on the Pipeline error panel (log: `.sherlock/app.log`).

### UC-3 Find the cause of a failed test

1. Pipeline, left panel, group **Broke**, click the test (or Tests page, click its row).
2. Banner "Wrong answer." with the failed check in red. Press **Find the cause**. Banner becomes "Finding the cause..." with "Replaying this run offline. No live calls." and progress. (From the Pipeline strip, **Find causes for N tests** does all of them.)
3. Verdict banner, one of:

| Banner | Meaning | Example story |
|---|---|---|
| "<A> caused this." | one agent alone fixes it | loan `settings`; refund `settings` (from DEMO.md, not re-verified) |
| "<A> and <B> together caused this." | only both put back together fix it | loan `joint` |
| "<A> or <B> caused this." | either one alone fixes it | loan `either` |
| "Can't tell which agent caused this." + reason | evidence stops; may add "Putting back A and B together fixes it." | loan `cannot-tell` |

   Under it: "Putting back its settings fixes the answer. Proven by N experiments." When no setting differs the text says "what it returned in the passing run" instead (the output route, `operator_used: output`; loan `outside`; refund `outside` is from DEMO.md, not re-verified).
4. Click the blamed agent on the canvas (tag "Caused it"). The right panel shows **What changed** (Output / Input before and after), **What changed in its setup** (setting names with "passing run: <value>"), **Experiments**. Double-click the agent, or **Open details**, for the full Input / Agent / Output view with **This run / Passing run / Diff**. **Show what changed** in the banner switches the canvas to Diff.

Point at: the setting in the panel against `config.yaml` before and after `demo.py break`; the number of experiments; "Putting back" wording tells settings from output.

Extensions in code: no passing run of the test gives "No correct answer to compare with."; a failed search shows "The last try stopped with an error (...)". A replay needing an unrecorded call ends as "can't replay" in the experiment list.

### UC-4 Check the proof behind a verdict

1. On a diagnosed run press **Replay how we found it** (banner) or **N experiments** (opens the blamed agent's Experiments list).
2. Replay controls: **Previous step**, **Play / Pause**, **Next step**, speed buttons, and one marker per step; the canvas marks the agents put back ("Passing run" tag). **Exit replay** (or Esc) leaves it.
3. One experiment alone: bottom bar "Timeline, experiments, compare and raw events", tab **Experiments**, **Replay** on a row; or **Replay it** inside agent details.
4. Experiment results read "answer fixed", "partly helps", "still wrong", "can't replay".

Point at: every experiment lists what it put back ("Put back A + B"); the verdict's agents are exactly those in the experiments marked "answer fixed"; for "Can't tell" the replay still shows what was tried.

### UC-7 Share a diagnosis

1. On a diagnosed run press **Share report** (top right). The page `/report/<id>` shows the test, the verdict ("<A> caused this."), what changed and the experiments ("Fixed the run", "Partly helped", "Did not help", "Can't say").
2. Buttons: **Copy link** (shows "Copied"), **Print or save as PDF** (browser print), **Download** (a JSON file named `sherlock-report-<id>.json`, not a printable file; bug 11, section 6).
3. Whole run as a file: **Recordings**, **Export a run**, choose the run, **Download**. The JSON holds `schema`, `run`, `steps`, `calls`, `diagnosis` (seen by A and B); it contains prompts and responses.
4. An undiagnosed run gives "No diagnosis for this run" with the advice to open the run and find the cause first.

### UC-10 Track pipeline health

1. **Overview** ("How healthy is this pipeline?"): pass rate of recent sessions as a chart (click a point to open that session), card "Agents that caused the most failures", card "Recent diagnoses". Empty: "No sessions yet" or "No agent has caused a failure yet".
2. Click an agent in the card, or open **Agents**: table with Agent, Times blamed, Runs seen, Avg duration, Last blamed. A chip "flaky" means the agent gave different outputs for the same input (also shown when only settings changed: stats group by agent and input and ignore run settings, bug 10).
3. The agent page lists "Tests it broke"; **Open its latest failure** opens the newest run.

Point at: Times blamed equals the number of saved diagnoses that name that agent (`/api/agents/stats`, `.sherlock/diagnoses/`). Known, not fixed (bug 10): Overview, Agents and Sessions take 6-21 s to load on a project with ~60 runs; load them once before presenting.

### UC-11 Find when tests started failing

1. **Sessions** ("Each time you ran sherlock test"): table When, Command, Result (bar and "P passed . F failed . N runs"), Compared with previous ("X broke . Y fixed" or "No change"), Took.
2. Open a session: counters Broke and Fixed, cards "Broke in this session", "Fixed in this session", "Runs in this session". **Previous session** / **Next session** arrows walk through history. First session: no comparison.
3. Click a test in "Broke in this session": its run and, if diagnosed, the verdict.

Point at: broke and fixed lists equal the difference between consecutive `.sherlock/tests/<session>.json` files. The git commit of each session is in `/api/sessions/<id>` (`git_sha`) and on screen: a Commit column on Sessions (7 characters) and "commit <sha>" in the session header (bug 3).

### UC-12 Free space from old recordings

1. **Recordings** ("What Sherlock has stored"). **Delete old recordings** opens a dialog: "Delete every recording older than:" with 7 days / 30 days / 90 days.
2. The dialog previews "N runs will go (X recorded calls, Y)." and "The passing runs your tests need are kept (n), and so are runs with a diagnosis (m)." Nothing old enough: "Nothing is older than 7 days. Nothing to delete." and the button stays disabled. Delete button reads "Delete N runs"; warning "This cannot be undone." Result: "Deleted N runs, freed Y."
3. A run a diagnosis needs is kept (4b); if it cannot be kept the dialog says so and the button becomes "Delete anyway".

Point at: after deleting, open a diagnosed run and press **Replay how we found it**: it still replays. Fresh recordings are younger than 7 days, so on a demo laptop the preview says "Nothing to delete"; A and B saw a real deletion only after backdating rows in `.sherlock/cassette.db` (`calls.started`, `sessions.at`) and `sessions.jsonl`, then pruning through the API; the dialog preview matched the real prune (A). Run the ERD check (`artefacts/check_erd.py` on the report repo branch `origin/artefacts/fyp1-final`) before pruning: afterwards TestResult->Run and Intake->Run links can fail (old runs deleted on purpose) while every Diagnosis->Run still resolves. Lunch-order: ALL LINKS HOLD (D).

### Planned only (not in the product): UC-5, 6, 8, 9

UC-5 repair with a proposed fix, UC-6 confirm a fix across all tests, UC-8 reproduce a teammate's failure from a shared file, UC-9 cause on a pull request. Do not demo them; if asked, say they are planned.

## 4. Recommended demo script (about 10 minutes)

App: `examples/lunch-order` (agent D). Six agents, one line each: `order_reader` (language model) reads the message, `menu_lookup` (menu service) prices the items, `discount_applier` takes the lunch discount, `delivery_fee` adds the rider's fee, `balance_checker` asks "does the card cover it?", `receipt_writer` (language model) writes the note. The answer is "card covers it" or "card does not cover it", checkable on a napkin. Source of the script: `examples/lunch-order/DEMO.md`.

Verdict banners seen by agent B on course-advisor (same wording as section 3): "Fee calculator caused this. ... Proven by 1 experiment."; "Plan assembler and Credit limit together caused this. Only putting back their settings fixes the answer. Proven by 3 experiments."; "Timetable or Section picker caused this. Putting back either one's settings fixes the answer. Proven by 4 experiments."; "Timetable caused this. Putting back what it returned in the passing run fixes the answer. Proven by 27 experiments."

Time to a verdict (seen by agent B on course-advisor): a setting story answered in about 3 s with 1 experiment (joint 9 s, either 15 s); an outside-service story took about 39 s and 27 experiments. Say something while it runs, and expect the "outside" step to be the slow one.

Status of this section: `python e2e.py` passes all five stories, and agent D ran all five in the browser (Ayesha's test, values below). settings: 4 of 10 fail, banner "Delivery fee caused this. Putting back its settings fixes the answer. Proven by 1 experiment."; verdict `delivery_fee`, operator `context`, `unattributed` []; the Delivery fee step shows `fee_charged 150 -> 250` and `total 1,770 -> 1,870`; the side panel shows only the passing value ("delivery_fee passing run: 150"). joint: 3 fail, 3 experiments. outside: 10 fail, 16 experiments, about 34 s, `operator_used: output`, config unchanged. either: 2 fail, 3 experiments, Delivery fee step `fee_charged 150 -> 170`, `total 1,770 -> 1,808`. cannot-tell: 10 fail, about 33 s, abstain `unrecorded_call`. The **Find the cause** button can appear a few seconds after the run page opens. Loan-assistant stories were also run in the browser by A; refund-specific claims are from DEMO.md, not re-verified.

Setup: section 1.3 with `lunch-order` (`python demo.py init ~/demo/lunch`, venv, two `pip install`s). Ports 7501 menu service, 7502 model stand-in (`MENU_API_PORT`, `LLM_STUB_PORT`).

### Before the panel (10 minutes at your desk)

```
sherlock-rec run --help | grep -- --app-port     # the new engine is first on PATH (section 1.4)
sherlock test                                    # expect 10 passed, about 30 s
sherlock accept
python demo.py break settings
sherlock test                                    # 4 fail
python demo.py reset
sherlock test                                    # 10 passed again: the newest session is the good one the panel sees first
```

Then open VS Code on the project folder with `config.yaml` and `lunch_order/nodes.py` in tabs, and run `sherlock ui`. In the browser choose **Explore the demo** once so Welcome does not appear on stage. Check the Pipeline shows the six agents. Keep a screen recording of a working run as backup.

### Timeline

| Time | Step | You do | Panel sees | Fallback |
|---|---|---|---|---|
| 0:00-2:00 | Opening | Show `config.yaml` (five settings, plain comments) and Ayesha's order in `tests/inputs.jsonl`. Do the napkin sum: food 1,800, 10% off gives 1,620, fee 150 gives 1,770, card 1,800: covered by 30. Run `sherlock test`, then `sherlock accept`. | Ten tests, ten passes. Pipeline in the browser: six agents in a row, tests panel "Passing 10". | Skip the live run; the pre-run session is already there. |
| 2:00-4:30 | Story 1, `settings` (one agent). UC-2, UC-3 | `python demo.py break settings`, `sherlock test`. Browser: Pipeline, group **Broke** (4 tests), click Ayesha's test, **Find the cause**. | Banner "Delivery fee caused this. Putting back its settings fixes the answer. Proven by 1 experiment." Click the agent: setting `delivery_fee` was 150 in the passing run; the step shows fee 150 to 250, total 1,770 to 1,870. | `sherlock why <run id>` in the terminal; or `python e2e.py settings`. |
| 4:30-5:30 | Proof. UC-4 | Press **Replay how we found it**. It plays by itself (caption "1/3"); press Pause, then **Next step**; **Exit replay** (or Esc). | One experiment at a time on the graph: which agent was put back, and the answer fixed. Captions end with "The answer is right again, so putting back Delivery fee is enough to fix it." | Open the bottom bar, tab **Experiments** ("Put back Delivery fee from the passing run, answer fixed", with a **Replay** button). |
| 5:30-7:00 | Story 2, `joint` (two together) | `python demo.py reset`, `sherlock test` (10 pass), `python demo.py break joint`, `sherlock test` (3 fail), Ayesha, **Find the cause**. | "Discount applier and Delivery fee together caused this. Only putting back their settings fixes the answer. Proven by 3 experiments." Say: each alone still refuses her; only both fix it. | `python e2e.py joint`. |
| 7:00-8:30 | Story 3, `outside` (the world changed) | `reset`, `sherlock test`, `break outside`, `sherlock test` (all 10 fail), Ayesha, **Find the cause**. Show `lunch_order/data/menu.json`: 45000 not 450. | "Menu lookup caused this. Putting back what it returned in the passing run fixes the answer." 16 experiments, about 30 s; no setting is named because none changed. | `python e2e.py outside`. |
| 8:30-9:30 | Story 4, `cannot-tell` (honest answer) | `reset`, `sherlock test`, `break cannot-tell`, `sherlock test`, Ayesha, **Find the cause**. | "Can't tell which agent caused this. A replay needed a call that was never recorded, so one fix alone cannot be tested. Putting back Receipt writer and Order reader together fixes it." (about 30 s) | `python e2e.py cannot-tell` (expect "abstain"). |
| 9:30-10:00 | Tour. UC-10, UC-11, UC-7 | `python demo.py reset`. Click **Sessions** (one row per `sherlock test`, "X broke . Y fixed"), **Overview** ("Agents that caused the most failures"), then a diagnosed run, **Share report**. | History of the four stories, the agents blamed most, a printable report. | Skip to Overview only. |

Story `either` ("Discount applier or Delivery fee caused this. Putting back either one's settings fixes the answer." Two failures, three experiments all "answer fixed") is the spare if a story fails or time is left.

### Rules for the presenter

- After every story: `python demo.py reset`, then `sherlock test` (all pass), then the next `break`. Sherlock compares a failed test with the latest passing run of that test; without the passing run in between, the "before" settings on screen are the previous story's broken values (the verdict is still right). Recordings and accepted answers stay.
- The `python e2e.py <story>` fallbacks copy the folder as it is, so run `python demo.py reset` first: right after a `break` it stops with "the good version must pass all ten tests: {'pass': 0, 'fail': 10 ...}" (seen in the dry run). After a reset it passes in about 45 s.
- The same test must have passed once before it can be diagnosed: run `sherlock test` and `sherlock accept` before the first `break`.
- Pages wait up to 15 s for the app after a `sherlock test` (bug 9). During a test run the app is down on purpose, so "Your LangGraph app isn't answering" can still show: wait, reload.
- Do not press **Find the cause** twice for the same run; wait for the banner.
- Order per story: `break`, `sherlock test` in a terminal (the UI's app can stay up), then reload the browser. Verified on the merged build: a new session with 10 runs (6 pass, 4 fail for `settings`); the first Sessions call took 4.8 s, later ones 0.6 s.
- Overview, Agents and Sessions can take 6-21 s on a project with ~60 runs (bug 10): open them once before the tour.
- Start `sherlock ui` plain. Never with `--langgraph-url`: **Find the cause** then fails.
- Do not demo UC-12 live: fresh recordings are younger than 7 days, so the dialog says "Nothing to delete". Describe it in one sentence.

## 5. Debugging

### 5.1 Where the logs are

| What | Where |
|---|---|
| The app Sherlock started for you (LangGraph server, stand-in services, agent errors) | `<project>/.sherlock/app.log`. Start here for "app not answering". |
| Sherlock's own server (requests, port errors) | The terminal where you ran `sherlock ui`. |
| `make demo` (repo demo teams) | `.sherlock-demo/lab.log` and `.sherlock-demo/serve.log` in the repo. |
| What each `sherlock test` did | `.sherlock/sessions.jsonl` (one line per run) and `.sherlock/tests/<session>.json` (per-test results). |
| Verdicts | `.sherlock/diagnoses/<run id>.json` (5.3). |
| Is this machine fine | `sherlock doctor` (engine found, web app built in, `langgraph.json` found). |

```sh
tail -n 40 .sherlock/app.log                 # PowerShell: Get-Content .sherlock\app.log -Tail 40
```

### 5.2 Common problems

| What you see | What it means | Fix |
|---|---|---|
| "Start Sherlock inside your project." (Setup page) | `sherlock ui` was started outside the project folder, or without the run button | Stop it, `cd` into the project folder (the one with `langgraph.json`), run `sherlock ui` again. |
| "Sherlock's server isn't answering." / "Sherlock's server is not answering." / rail says "The server is not answering" | The `sherlock ui` process stopped or the port changed | Restart `sherlock ui` in the project folder, reload. |
| "Your LangGraph app isn't answering." (Pipeline, Run) | The project's app is not running, or is restarting. Pages now wait up to 15 s after a test run; during the run itself it can still show (bug 9) | Wait and press **Try again**; or **Start my app**. If it stays: `tail .sherlock/app.log`. `GET /api/app` shows `state`. |
| **Start my app** / **Start it for me** fails with 422 "could not start uv: No such file" | `uv` is not on the PATH of the `sherlock ui` process (the project has a `pyproject.toml`, so the start command is `uv run langgraph dev`) | Put `uv` on PATH (`~/.local/bin`, or the winget folder), restart `sherlock ui`. Seen by agent B. |
| After **Start it for me** (or `uv run` in the project) `sherlock-rec` is gone from `.venv` or the old one wins: "unrecognized arguments: --app-port" in `.sherlock/app.log`, **Start it for me** says "Your app stopped right after it started" | The project's `pyproject.toml` lists `sherlock` as a dependency. `uv run` (what **Start it for me** uses) then re-syncs the venv and replaces the local Sherlock (`sherlock 0.0.0`) with an unrelated PyPI package `sherlock` 0.4.1. The examples no longer list it (fixed in this build); an older copy of an example, or your own app, can still hit it. | Remove `"sherlock"` from the `dependencies` in `pyproject.toml`, then reinstall: `uv pip install -p .venv/bin/python <SHERLOCK>/python/sherlock -e .` and check `uv pip list` shows `sherlock 0.0.0`. |
| 422 "`.sherlock/cassette.db` is missing: run the tests first" on the first press of **Start it for me** | Fixed (merged on `e2e/usecases-and-demo`): the wizard now starts the plain app when nothing is recorded. On an older build: press it again after one `sherlock test`. | Update to this branch. |
| "The app did not answer within two minutes. Its log is .sherlock/app.log." / "the app exited while starting ... see .sherlock/app.log" | The app crashed at import, or a port it needs is taken | Read `.sherlock/app.log`; run `langgraph dev` in the project folder to see the error. |
| `port 3000 is already in use` or similar from `sherlock ui` | Another Sherlock (or program) holds the port | `sherlock ui --port 3100`. For `make demo`: `PORT=3100 make demo`. |
| Stand-in port taken (7101/7102, 7201/7202, 7301-3, 7401-3, 7501/7502) | A second copy of the same example is running; the stand-in is skipped and the app talks to the other copy | Close the other copy, or set the env vars from the example's README (e.g. `MENU_API_PORT`, `LLM_STUB_PORT`) and keep the same ports for recording and replay. |
| The app port: how to choose | In auto mode `sherlock ui` picks a free port itself; it cannot be set (agent A). Do not pass `--langgraph-url` to pin it: diagnosis then fails with "no replay session on this cassette" (agent B). | `GET /api/app` shows the url. |
| Wrong or odd answers from the stand-ins, or a test run hangs, after a crashed or interrupted run | An orphan app server from an earlier run still holds the stand-in ports and answers with stale data (agent D saw 400 "internal error"). The stand-in "port taken, skipped" is by design | Find it and stop only that process: Linux `ss -ltnp`; macOS `lsof -i :7501`; Windows `netstat -ano \| findstr 7501` then `Stop-Process -Id <pid>`. Then rerun. |
| `sherlock` says engine not found, or app start fails with `unrecognized arguments: --app-port` | Old `sherlock-rec` earlier on PATH (1.4) | Activate the venv; `SHERLOCK_REC=<venv>/bin/sherlock-rec`. |
| "Can't tell which agent caused this." | See the reason codes below | |
| "Can't tell ... differs in <every setting>, which no node name claims" (`cannot_attribute`) | The baseline runs carry no run settings because `sherlock.yaml` had no `context_file:` line when they were recorded (bug 1; the web wizard never writes it) | Run `sherlock init` (it now adds the line), or add `context_file: config.yaml` to `sherlock.yaml` by hand, then record the baseline again (`sherlock test`, `sherlock accept`). The examples already have the line. |
| "No correct answer to compare with." | The test never passed | Fix the app or `sherlock accept` a passing run, then `sherlock test` again. |
| "No check has run on this run." | The project has no rule or expected answer | Add rules in `sherlock.yaml` (Rules page) or accept answers. |

"Cannot say" reason codes (`reason_code` in the diagnosis file; from `python/sherlock/src/sherlock/search.py` and `diagnose.py`):

| Code | Meaning |
|---|---|
| `unrecorded_call` | A replay needed a model or service call that was never recorded. By design for the `cannot-tell` stories. |
| `cannot_test` | A candidate set could not be tested honestly (not a missing recorded call; for example an agent would start from a state the good run never had). It may add "{A, B} passes but is not confirmed minimal". |
| `cutoff` | Restoring all candidates fixes the run, but no set of at most 3 agents does (`--max-size` raises it). |
| `no_set_fixes_it` / `no_clue` | Evaluation-script codes (`evaluation.py`); not seen in the web app. |
| `no_candidates` | No agent on the recorded path can be restored to a different behaviour (the auto operator then tries the output route). |
| `no_known_good` | No known-good behaviour for some agents. |
| `budget_exhausted` | Out of trials or minutes (default 40 trials, 10 minutes, groups of at most 3) before a minimal set was confirmed. |
| `cannot_attribute` | The passing run differs in settings no agent name claims. |
| `sources_disagree` | Two passing runs gave different answers. |
| `no_history`, `no_check`, `interrupt_unsupported` | No recorded history; no check to judge by; a run with an interrupt is out of scope. |

### 5.3 Reading a diagnosis file

`.sherlock/diagnoses/<run id>.json` (same JSON as `sherlock why <run id> --json`, `sherlock show <id>`, `GET /api/diagnoses/<run id>`). Real example from the e2e run, loan `settings` story (interest 18 to 24), shortened:

```json
{
  "thread_id": "01a2578e-24f4-...", "graph_id": "loan_assistant",
  "check": {"pass": false, "results": [{"type": "equals", "pass": false, "reason": "output does not equal the expected value"}]},
  "context": {"interest_rate_percent": 24, "max_debt_to_income": 40, ...},
  "status": "found", "reason_code": "ok",
  "reason": "minimal set(s) of nodes whose restoration fixes the run: {affordability_calculator}",
  "minimal_sets": [["affordability_calculator"]],
  "counts": {"fixes": 1, "partly_helps": 0, "does_not_help": 0, "cannot_say": 0, "total": 1},
  "budget": {"max_trials": 40, "max_minutes": 10.0, "max_size": 3, "trials_used": 1},
  "trials": [{"n": 1, "restored": ["affordability_calculator"], "label": "fixes", "verdict": "pass"}],
  "known_good_source": {"kind": "run", "thread_id": "<the passing run>", "confirmed": true,
    "differing_nodes": ["affordability_calculator", "policy_checker", "letter_writer", "formatter"],
    "same_output_nodes": ["application_reader", "income_verifier", "credit_score_lookup"],
    "unattributed": [],
    "context_diff": {"affordability_calculator": {"interest_rate_percent": 18}}},
  "operator": "context", "operator_used": "context"
}
```

| Field | Read it as |
|---|---|
| `status` | `found` (named agents) or `abstain` (cannot say). |
| `minimal_sets` | The verdict. `[[A]]` one agent; `[[A,B]]` both together; `[[A],[B]]` either one. This is what the banner shows. |
| `reason_code`, `reason` | `ok`, or why it abstained (5.2). |
| `trials` / `counts` | The experiments (UC-4). `label`: `fixes`, `partly_helps`, `does_not_help`, `cannot_say`. `restored` is what was put back. Number of experiments in the banner = `len(trials)`. |
| `operator_used` | `context` = the agent's settings were put back. `output` = its recorded output from the passing run was swapped in (an outside service or code changed, no setting differs). The `outside` stories must say `output`. |
| `known_good_source` | The passing run used as reference. `thread_id` is that run. |
| `known_good_source.context_diff` | Per agent, the settings the passing run had (the values to compare with `config.yaml`). Empty `{}` together with a non-empty `unattributed` is the wizard-settings problem. |
| `known_good_source.differing_nodes` / `same_output_nodes` | Agents whose output differs from, or equals, the passing run. |
| `context` | The settings of the failed run (the broken values). |
| `check` | How the failed answer was judged. |

Quick look: `python -c "import json,sys; d=json.load(open(sys.argv[1])); print(d['status'], d['minimal_sets'], d['operator_used'], d['known_good_source']['context_diff'])" .sherlock/diagnoses/<run>.json`

### 5.4 Find which step broke: `e2e.py`

Every example has `e2e.py` (standard library only; needs the example and Sherlock installed in the active environment, `sherlock-rec` first on PATH). It does the whole presenter round trip in a temporary copy that is deleted afterwards: copy the project (`demo.py init`), run the ten tests (must be 10 of 10 pass), `accept`, then per story `demo.py break`, run the tests again, diagnose the headline test and compare the verdict with the expected one, `demo.py reset`.

```sh
python e2e.py                 # all stories
python e2e.py settings joint  # just these
KEEP=1 python e2e.py settings # keep the temporary folder and print its path
```

Reading the output: `good: 10 of 10 pass; diagnosing with [...]` means the setup is fine. Then one line per story, for example `PASS settings: 2 of 10 fail; ayesha-car-loan fail; found [['affordability_calculator']]`.

| Where it stops | Meaning |
|---|---|
| Assertion "the good version must pass all ten tests" | The folder you ran it in is still broken (run `python demo.py reset` first: `demo.py init` copies the folder as it is), or the app cannot run, or a port is taken: read the error above it; run `sherlock test` by hand in a copy made with `demo.py init`. |
| `FAIL <story>: ... outcome` is not `fail` | The break did not change the answer (the planted edit is missing: `git log` in the copy). |
| `FAIL` with a different `found [...]` or `abstain <code>` | Sherlock named other agents; compare with the story's table in `DEMO.md`; open the diagnosis file (5.3). |
| Exit `stories that did not give the expected diagnosis: [...]` | The list of failed stories. |

`e2e.py` drives the terminal commands, not the browser: it proves the engine and the stories, not the clicks. For the clicks use section 3.

## 6. Known limits

### 6.1 Bugs found before the e2e run (status in this build)

Source: the e2e brief, 2026-12-08. All fixes below are merged on branch `e2e/usecases-and-demo`, except bug 10 (not fixed) and the web-wizard limit of bug 1.

| # | Problem | Status |
|---|---|---|
| 1 | Wizard-recorded baseline runs carry no run settings; later diagnosis says "Can't tell ... differs in <every setting>" (`cannot_attribute`, empty `context_diff`) | Cause (C1): the baseline was recorded when `sherlock.yaml` had no `context_file:` line. The four examples and lunch-order have it, so they are not hit. Fixed for `sherlock init`, which now writes `context_file:` when a `config.yaml`/`config.yml`/`config.json`/`settings.*` exists (C1 first added an output-swap fallback, then reverted it). Not changed: the web wizard never writes `sherlock.yaml`, so a raw project that skips `sherlock init` still records baselines without settings. |
| 2 | No Run button on Pipeline or Tests after setup | fixed: **Run tests** in the Pipeline strip and on the Tests page, "Running tests... 2 of 10", then a new session (seen by C2). |
| 3 | Sessions never show their git commit | fixed: Sessions has a Commit column (7 characters, "-" when none); the session page header says "commit 5f8ae28" (seen by C2) |
| 4 | **Start it for me** gave 422 "cassette.db is missing" (not only on the first press: agent B was blocked at wizard step 1 on a fresh exam-grader project, ~8 tries) | fixed (C1): the plain app starts when nothing is recorded (test `with_nothing_recorded_start_runs_the_plain_app_instead_of_refusing`); the plain app also starts with `--no-reload` |
| 5 | Tests added in setup cannot be removed, only replaced (**Replace**) | fixed: **Remove** per test in setup step 2, under **Show each test** (the build's `ui/dist` must be rebuilt after pulling: `cd ui && npm run build`) |
| 6 | **Save these N answers as my baseline** sat under the **Exact answer (snapshot)** tab | fixed: also shown in Rules mode; pressing it gives "Saved to tests/inputs.jsonl" (seen by C2) |
| 7 | A test job ends Failed when one test errors although the result file exists | fixed (C1): the job ends Done (it accepts exit 1 when the engine printed its result; test in `app-core tests/jobs.rs`) |
| 8 | Answer/End node panel is empty ("This run has no step for End.") | fixed: the Answer node now shows "Final answer" with a diff against the passing run (seen by C2). Its header chip may still say "Not checked". |
| 9 | "Your LangGraph app isn't answering" for 10-30 s after `sherlock test` | fixed (C1): pages now wait up to 15 s for the app to come back after a test run (first request after a 10-test run took 3.1 s and returned 200, no 502). While a test run is going the app is down on purpose, so the browser can still show "isn't answering" then. |
| 10 | Overview and Agents load slowly (5-20 s); "flaky" shown when only settings changed between sessions | not fixed: Overview, Agents and Sessions take 6-21 s on a project with ~60 runs (B saw up to 68 s on a busy machine). "flaky" is shown for agents whose output changed only because settings changed: stats group by agent and input and ignore run settings. |
| 11 | Report page has no Download button; **Copy link** gives no confirmation | fixed: **Download** saves `sherlock-report-<id>.json` (keys `summary`, `nodes`, `artifact`); **Copy link** then shows "Copied" (seen by C2). |

### 6.2 Found by the e2e run

- `sherlock ui` picks the app's port itself (a free port); it cannot be set. Starting `sherlock ui --langgraph-url <port>` breaks diagnosis ("no replay session on this cassette"), so always run plain `sherlock ui` (agents A, B).
- An `e2e.py` run that exits during diagnose can leave its app server running and holding the stand-in ports; the next run then gets stale stub answers (agent D). Kill the orphan by PID (5.2).
- On a loaded machine a test run took about 4 minutes instead of 1 and `sherlock-rec diagnose` then got "HTTP 404 Thread ... not found" (agent D, not a product bug as far as D could tell).
- In the run side panel, **What changed in its setup** shows only the passing run's value ("interest_rate_percent passing run: 18"); the failed run's value (24) is under **Open details**, Run settings, marked Changed. DEMO.md says "24 against 18" (agent A).
- Experiments rows in the inspector overlap the "Highlighted: ..." line (visual glitch, agent A).
- `python demo.py break` also commits `tests/inputs.jsonl` (the accepted expected answers) (agent A).
- UC-11: in B's survey of course-advisor the broke/fixed counts the API gives equal the counts computed from consecutive session files for most sessions; the two sessions around the F1 incident differ (API 0 broke vs 10 computed, and the reverse; old build, finding F1), and B's `ids_match` check was false for every row (reason not stated; open question).
- Welcome shows on first visit even for a project that already has tests; **Explore the demo** keeps the URL at `/` (agent B).
- "Start my app" needs `uv` on the PATH of the `sherlock ui` process (agent B).
- After a UI-started test run (**Run tests**), an open Tests or Pipeline page keeps the old counts for about 10-15 s, then updates by itself; reload if in a hurry (agent I). **Run tests** only shows once the page has finished loading ("Loading..." first).
- A freshly opened diagnosed run can show "Proven by 0 experiments" for about a second before "1 experiment" (agent I).
- The Pipeline strip of the dry run: UI-started test with one erroring test (input without `request`) ends as a finished run, session exit code 1, that test listed under "Needs a correct answer"; wizard step 3 says "10 of 11 ran. 1 test did not finish." with **Continue** (agent I).

### 6.3 By design

- Offline only: Sherlock replays recordings and never calls a model or a service while diagnosing. A replay that needs a call nobody recorded ends as "cannot say".
- Code edits are found by putting back an agent's recorded output from the passing run (`operator_used: output`), not by undoing the code. When the fault spans two agents in a row Sherlock may name the pair and decline to blame (loan `code-refactor`, verified by A; refund `code` from DEMO.md, not re-verified).
- A diagnosis needs an earlier passing run of the same test: run `sherlock test` and `sherlock accept` before the first break.
- The example apps use deterministic stand-ins for services and the model; the data is made up. A real model can word answers differently.
- Wizard (Welcome, `/setup`) and `/` first-visit redirect depend on browser storage; a private window shows Welcome every time.
- `docs/demo-laptop.md` step 5 mentions `scripts/record-good.sh`, `break-it.sh`, `ui.sh` in `examples/course-advisor`; those scripts are not in this branch. Use section 1.3 and 2 of this guide instead.
- Windows: the example commands in this guide use PowerShell; `docs/demo-laptop.md` says CI covers install and the demo stories on Windows, macOS and Linux (workflow `laptop`). Not re-run on Windows in the e2e run **(unverified)**.

### 6.4 Planned, not built

UC-5 (repair with a proposed fix), UC-6 (confirm a fix across all tests), UC-8 (reproduce a teammate's failure from a shared file), UC-9 (cause on a pull request).

### 6.5 Use-case text that does not match the product

- UC-7 step 3 "Developer downloads the report": the report page now has **Download** (bug 11, fixed); it saves JSON, so "save as PDF" is the separate **Print or save as PDF**. The run export (**Recordings**, **Export a run**, **Download**) also downloads.
- UC-2 "Developer runs the tests": fixed, the **Run tests** button exists (bug 2).

