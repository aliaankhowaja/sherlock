# Examples

Each folder here is a standalone project that a Sherlock user could write. It shows how to point Sherlock at a real LangGraph app.

These are not test fixtures. The fault-injected teams used by the evaluation live in `eval/harness/`.

## Rules

1. **Standalone.** An example has its own `pyproject.toml`, its own dependencies and its own README. It never imports from, or points a path dependency at, anything else in this repo (`python/sherlock/`, `eval/`, `crates/`).
2. **Sherlock is installed, not imported.** The app does not depend on Sherlock. A user installs Sherlock once (`sherlock`, `sherlock-rec`), the way they would after downloading it, and points it at the project folder. An example never reaches into repo source paths.
3. **Runs on a laptop.** Windows first, macOS too: no Bash, no servers to start, no keys. The outside services and a deterministic stand-in model start inside the app (`<package>/stubs.py`), so `langgraph dev` alone runs everything.
4. **Tested outside the repo.** `python e2e.py` in each example copies it to a temporary folder, plays every story and asserts that Sherlock names the expected agent(s). An example that only works inside the repo is broken.

## The layout every example follows

```
<name>/
  README.md          the one-minute story, and how to run it (Windows PowerShell and macOS)
  DEMO.md            the presenter script: per story what to say, type and click, what the panel sees, the fallback
  langgraph.json, pyproject.toml
  <package>/         the agents; every tunable setting is read from the run context
  <package>/stubs.py the outside services (HTTP) and the stand-in model, started in-process
  config.yaml        the app's settings, in plain names with comments (Sherlock sends it as the run context)
  sherlock.yaml      the output key, the settings file and the rules, each with a plain-English comment
  tests/inputs.jsonl 8-12 tests with friendly ids
  demo.py            init <dir> | stories | break <story> | reset   (standard library only)
  e2e.py             the end-to-end check (standard library only)
```

## Examples

Run any of them from the repo folder: `make example NAME=<name>` (Windows: `python scripts/example.py <name>`); then `make break NAME=<name> STORY=<story>` and `make reset NAME=<name>`. See `docs/demo-guide.md`.

### `course-advisor/`: a 14-agent course registration advisor

A student asks for courses in plain words; the team returns a registration plan with sections, credit limit, fees and
scholarship. Ports 7101 and 7102.

| Story | What changes | Sherlock names |
|---|---|---|
| `fees-v2-4` | a setting: the fees service moved to API v2.4 | `fee_calculator` |
| `limits-joint` | two settings: the 2019 credit table and no trimming | `credit_limit` + `plan_assembler` |
| `scholarship-cutoff` | a code change in one agent | `scholarship` |
| `timetable-cancelled` | an outside service answers differently | `timetable` |
| `friday-either` | two settings that only fail together | `section_picker` or `timetable` |
| `upstream-moved` | a reworded prompt and a new transcript API | cannot say |

### `exam-grader/`: an 11-agent programming-exam grader

A submission goes in; per-question marks, late penalty, plagiarism check, total and feedback come out. Ports 7201 and 7202.

| Story | What changes | Sherlock names |
|---|---|---|
| `strict-grader` | a setting: the written-answer grader is strict | `answer_grader` |
| `weights-and-late` | two settings: last year's weights and a harsher late policy | `late_penalty` + `rubric_reader` |
| `late-cap-removed` | a code change in one agent | `late_penalty` |
| `rubric-weights-changed` | an outside service answers differently | `rubric_reader` |
| `slow-sandbox` | two settings changed, only one does harm | `code_runner` |
| `feedback-and-plagiarism` | a lower threshold and terse feedback | cannot say |

### `refund-assistant/`: a 7-agent online store refund assistant

A customer asks for a refund in plain words; the team looks up the order, checks the return policy and fraud score,
works out the refund in PKR and writes a reply. Ports 7301 and up.

| Story | What changes | Sherlock names |
|---|---|---|
| `settings` | a setting: finance raised the restocking fee to 25% | `refund_calculator` |
| `outside` | an outside service answers differently: the orders service now returns paisa | `order_lookup` |
| `new-policy` | two settings at once: a shorter return window and a stricter fraud threshold | `fraud_check` + `policy_checker` (Omar, Hamza); `fraud_check` (Hina) |
| `cant-tell` | a reply tone setting and a prompt edit | cannot say |
| `code` (optional) | a code change across two agents | named, not proven minimal |

### `lunch-order/`: a 6-agent lunch-card assistant (the simplest to follow)

A customer sends a lunch order and what is on their lunch card; the team prices it, applies the discount and the
delivery fee, and says whether the card covers it, yes or no. No domain words, and a napkin sum checks the answer.
Ports 7501 and 7502.

| Story | What changes | Sherlock names |
|---|---|---|
| `settings` | a setting: the riders raised the delivery fee to PKR 250 | `delivery_fee` |
| `joint` | two settings at once: a smaller discount and a higher delivery fee | `discount_applier` + `delivery_fee` |
| `outside` | an outside service answers differently: the menu service now quotes paisa | `menu_lookup` |
| `either` | two settings that only fail together | `discount_applier` or `delivery_fee` |
| `cannot-tell` | a shared house-style prompt both language-model agents read | cannot say |

### `clinic-booking/`: an 11-agent clinic appointment assistant (branches, side-by-side lanes, a review step)

A patient writes to a clinic in plain words; the team works out the department (children, general or skin), finds the
earliest slot, asks the insurer what it pays, adds tax, reviews the draft and answers "BOOKED: Dr ..., day time, you
pay PKR n" or "NO SLOT THIS WEEK". It only books; it gives no medical advice. Ports 7701, 7702 and 7703.

| Story | What changes | Sherlock names |
|---|---|---|
| `settings` | a setting: insurers pay at most 75%, not 80% | `insurance_checker` |
| `joint` | two settings at once: a smaller children's discount and a higher tax | `children_desk` + `fee_calculator` |
| `either` | two settings that only fail together | `children_desk` or `fee_calculator` |
| `outside` | an outside service answers differently: the insurer now returns a fraction, not a percent | `insurance_checker` |
| `cannot-tell` | a shared house-style prompt both language-model agents read | cannot say |
| `far-downstream` | the cause is the second agent (the urgent rule), the symptom shows only in the last step | `triage_router` |
| `one-branch` | a fault on one branch: the skin doctors' days moved | `skin_desk` (only skin patients fail) |

### `trip-planner/`: a 10-agent trip budget assistant (branches, side-by-side agents, a review step)

A traveller asks for a day trip, a night or two away, or a long trip; a router sends it down the right branch, agents
price the bus, the hotel, the food and the sightseeing side by side, one adds it up, a checker reviews it and the team
says whether it fits the budget, yes or no. Three outside services (weather, transport, hotels). Ports 7601 to 7604.
Fourteen tests, five checks.

| Story | What changes | Sherlock names |
|---|---|---|
| `settings` | a setting: the hotel tax went from 10% to 16% | `hotel_finder` |
| `joint` | two settings at once: a smaller group discount and a higher fuel surcharge | `budget_planner` + `transport_finder` |
| `either` | two settings that only fail together | `food_estimator` or `budget_planner` |
| `outside` | an outside service answers differently: the transport service now quotes return fares | `transport_finder` |
| `far-downstream` | the first agent counts nights wrongly; the wrong cost only shows at the end | `request_reader` |
| `one-branch` | sightseeing tickets cost more; only the long-trip branch breaks | `activity_finder` |
| `cannot-tell` | a shared house-style prompt both language-model agents read | cannot say |

### `loan-assistant/`: a 7-agent bank loan pre-approval assistant

A person asks whether they can borrow for a car or a house; the team checks payroll and the credit bureau, works out
the monthly instalment, applies the bank's policy and writes a decision letter. Ports 7401 and up.

| Story | What changes | Sherlock names |
|---|---|---|
| `settings` | a setting: the interest rate went from 18% to 24% | `affordability_calculator` |
| `joint` | two settings at once: a new lending policy (rate and debt limit) | `affordability_calculator` + `policy_checker` |
| `outside` | an outside service answers differently: the credit bureau switched score scales | `credit_score_lookup` |
| `either` | two settings that only fail together | `affordability_calculator` or `policy_checker` |
| `cannot-tell` | a shared house-style prompt both letter agents read | cannot say |
| `code-refactor` (optional) | a code change across two agents | declines to blame; see `DEMO.md` |
