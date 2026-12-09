# Clinic booking: notes for the AI engineer

Everything to know before the demo. Plain words. Values come from real runs on Linux (Sherlock 0.x from the `e2e/usecases-and-demo` branch); anything not seen in a real run is marked (unverified). The presenter script is `DEMO.md`; the one-minute pitch is `README.md`.

## 1. The app in one minute

A patient writes to a clinic: "My 6-year-old has had a fever for 4 days. Earliest appointment please. Insurer: Jubilee, plan Silver." The team picks a department, finds the earliest slot, asks the insurer what it pays, works out the fee and answers in one line. It only books; it gives no medical advice.

```
intake_reader* -> triage_router -> one of  children_desk | general_desk | skin_desk
   -> side by side:  doctor_finder -> slot_picker      and      insurance_checker -> fee_calculator
   -> booking_checker (waits for both lanes) -> confirmation_writer*
```

`*` = language model (a stand-in on port 7703). `doctor_finder` and `insurance_checker` call outside services (ports 7701, 7702). Two of the three desks are skipped on every run ("not run (branch skipped)" in the Pipeline view).

| Agent | Kind | One line |
|---|---|---|
| `intake_reader` | language model | Reads the message into age, symptom, days, urgent words, latest day, insurer, plan |
| `triage_router` | code, router | Department (children if under the age limit, skin for rash/eczema/acne/itchy skin, else general) and urgent or not |
| `children_desk` / `general_desk` / `skin_desk` | code | Per-department rules: last appointment hour, children's discount, skin doctors' days |
| `doctor_finder` | tool (timetable service) | The open slots of the department |
| `insurance_checker` | tool (insurer service) | Percent of the fee the plan pays back, up to the clinic's cap |
| `slot_picker` | code | The earliest slot that is far enough away, inside the window, before the last hour, on the allowed days, and reserved only for urgent patients |
| `fee_calculator` | code | Fee, minus children's discount and cover, plus tax, rounded to the nearest PKR 50 |
| `booking_checker` | code | Review before the note: fee not negative, age fits department, slot from that department |
| `confirmation_writer` | language model | The note, and the final answer with the AUDIT line |

Today is fixed at Monday 08:00 so answers never depend on the date.

**Right answer on screen** (Hina, headline patient): first line `BOOKED: Dr Sana Malik, Monday 11:30, you pay PKR 550`, then the note, `Request: fever for 4 days`, `Department: children`, `Insurer: Jubilee Silver`, and last `AUDIT dept_ok=yes; slot_ok=yes; fee_ok=yes; letter_ok=yes;`.
**Wrong answer**: the same shape with another doctor, time or fee, and one or more `=no` in the AUDIT line (for example `fee_ok=no;`). `NO SLOT THIS WEEK` is also a valid answer (Hassan).
The AUDIT line is recomputed from the clinic's printed rules and timetable in `clinic_booking/policy.py`, not from the agents' numbers. That is how Sherlock's four plain-text checks in `sherlock.yaml` work.

## 2. Settings (`config.yaml`)

Sherlock sends the whole file as the run context; `node-map.yaml` says which agent reads each key.

| Key | Agent | What it does | Good value |
|---|---|---|---|
| `child_age_limit` | triage_router | Patients younger than this (years) go to the children's doctors | 12 |
| `urgent_after_days` | triage_router | A symptom this many days old or more counts as urgent (urgent patients may take reserved slots) | 3 |
| `children_last_hour` | children_desk | No children's appointment starts after this hour | 17 |
| `children_discount_percent` | children_desk | Discount on the children's consultation fee | 10 |
| `general_last_hour` | general_desk | No general appointment starts after this hour | 20 |
| `skin_days` | skin_desk | Days the skin doctors see patients | "tue,thu" |
| `coverage_cap_percent` | insurance_checker | The most the clinic counts from a plan, whatever the plan says | 80 |
| `fee_children` / `fee_general` / `fee_skin` | fee_calculator | Consultation fee per department (PKR) | 1500 / 2000 / 3000 |
| `tax_percent` | fee_calculator | Sales tax added to what the patient pays | 5 |
| `notice_hours` | slot_picker | The slot must start at least this many hours from now | 2 |
| `booking_window_days` | slot_picker | How many days ahead a slot may be (4 = Friday) | 4 |
| `letter_tone` | confirmation_writer | "friendly" or "formal" | friendly |

The fee is `fee x (1 - discount) x (1 - cover) x (1 + tax)`, rounded to the nearest 50. The rounding is what makes small changes harmless on their own, which is how the `either` story works. Not in `config.yaml`: the house-style prompt (`clinic_booking/prompts.py`) and the insurer's sample data (`clinic_booking/data/insurers.json`).

## 3. Tests (`tests/inputs.jsonl`, 14)

All pass before any break. Headline patients are in bold.

| Id | Department | What it checks (answer with the good settings) |
|---|---|---|
| **hina-child-fever** | children | Urgent by days (4), Jubilee Silver: Dr Sana Malik, Monday 11:30 (reserved slot), PKR 550. Headline of joint, outside, either, cannot-tell, far-downstream |
| omer-child-cough | children | Not urgent, EFU Basic: Dr Sana Malik, Tuesday 10:00, PKR 850 |
| sadia-toddler-ear | children | Not urgent, EFU Basic: Dr Sana Malik, Tuesday 10:00, PKR 850 |
| **junaid-sore-throat** | children | Urgent by days (3), Jubilee Gold: Monday 11:30, PKR 300. Headline of settings (cap 80 to 75 changes it to 350) |
| mehwish-urgent-baby | children | "urgent" in the message, Adamjee Standard: Monday 11:30, PKR 700 |
| bilal-stomach-ache | general | Urgent by days (3), EFU Plus: Dr Farah Khan, Monday 10:30 (reserved), PKR 650 |
| farhan-back-pain | general | Not urgent, no insurance: Dr Farah Khan, Monday 18:00, PKR 2,100 |
| rubina-headache | general | Not urgent, Jubilee Gold: Monday 18:00, PKR 400 |
| tariq-cough-monday | general | "by Monday", Jubilee Silver: Monday 18:00, PKR 850 |
| kiran-sore-throat | general | Urgent by days (6), Adamjee Standard: Monday 10:30, PKR 1,050 |
| **zainab-rash** | skin | Urgent by days (4), Jubilee Gold: Dr Kamran Ali, Tuesday 09:00 (reserved), PKR 650. Headline of one-branch |
| asad-acne | skin | Not urgent, EFU Basic: Dr Nadia Sheikh, Tuesday 11:00, PKR 1,900 |
| noor-eczema | skin | Not urgent, EFU Basic: Dr Nadia Sheikh, Tuesday 11:00, PKR 1,900 |
| hassan-itchy-monday | skin | "by Monday": the skin doctors do not come on Monday: `NO SLOT THIS WEEK` |

Spread: 5 children, 5 general, 4 skin. One no-slot case (Hassan), one no-insurance case (Farhan), one urgent by words (Mehwish), five urgent by days only (Hina, Junaid, Bilal, Kiran, Zainab).

## 4. Stories

Every story: `python demo.py break <story>` (one real edit, committed as a teammate), `sherlock test`, open the headline test, **Find the cause**, then `python demo.py reset` and `sherlock test` once (see section 6, "latest passing run"). Times: the "Find the cause" click took 1 to 5 seconds in every run here, because Sherlock only replays the recording (the diagnosis file says `elapsed_s` about 1 s for one experiment). Fields to point at in `.sherlock/diagnoses/<thread id>.json`: `status`, `minimal_sets`, `operator_used`, and `known_good_source.context_diff` (the old values). Every story below was run end to end with `python e2e.py` and in the web app with a headless browser.

### settings: the insurers' contract changed

- **Engineer changed**: `coverage_cap_percent` 80 to 75 ("the new contract pays at most 75%"). Why: a realistic outside rule change, one number.
- **Tests that break (3 of 14)**: `junaid-sore-throat`, `rubina-headache`, `zainab-rash` (the three Jubilee Gold patients, whose plan pays 80%). Junaid's fee goes from PKR 300 to PKR 350.
- **Sherlock says**: "wrong answer | Insurance checker caused this. | Putting back its settings fixes the answer. Proven by 1 experiment." Kind `found`, agent `insurance_checker`, operator `context`, 1 experiment, 2.4 s in the browser.
- **Read the diagnosis**: `status: found`, `minimal_sets: [["insurance_checker"]]`, `operator_used: context`, `known_good_source.context_diff: {"insurance_checker": {"coverage_cap_percent": 80}}`. The agent panel shows `coverage_cap_percent`, passing run 80. The replay text: "Fee calculator runs again and returns fee 300 (was 350)".
- **The fix**: put `coverage_cap_percent` back to 80 (`python demo.py reset` does this). Prove: `sherlock test` shows 14 passed.

### joint: the budget update, two settings that only work together

- **Engineer changed**: `children_discount_percent` 10 to 5 and `tax_percent` 5 to 7, in one commit ("budget update"). Each alone already makes Hina's fee wrong.
- **Tests that break (8 of 14)**: `hina-child-fever`, `omer-child-cough`, `sadia-toddler-ear`, `mehwish-urgent-baby`, `farhan-back-pain`, `rubina-headache`, `asad-acne`, `noor-eczema`. All three branches. Hina pays PKR 600, not 550.
- **Sherlock says**: "Children desk and Fee calculator together caused this. | Only putting back their settings fixes the answer. Proven by 3 experiments." Kind `found` with one set of two agents, operator `context`, 3 experiments, 4.4 s.
- **Read the diagnosis**: `minimal_sets: [["children_desk", "fee_calculator"]]`; `trials`: #1 both put back = answer fixed, #2 Children desk alone = still wrong, #3 Fee calculator alone = still wrong; `context_diff` lists `children_discount_percent: 10` and `tax_percent: 5`.
- **The fix**: put both settings back. Putting back only one leaves the fee wrong. Prove: `sherlock test`, 14 passed.

### either: two small changes, either one is enough to fix it

- **Engineer changed**: `children_discount_percent` 10 to 9 and `tax_percent` 5 to 6 on the same day. Each alone moves a bill by about PKR 20, which the clinic's rounding to the nearest 50 hides.
- **Tests that break (1 of 14)**: `hina-child-fever` (PKR 600 instead of 550). Nobody else is close enough to a rounding line.
- **Sherlock says**: "Children desk or Fee calculator caused this. | Putting back either one's settings fixes the answer. Proven by 3 experiments." Kind `found` with two alternative sets, operator `context`, 3 experiments (both, desk alone, calculator alone: all "answer fixed"), 4.4 s.
- **Read the diagnosis**: `minimal_sets: [["children_desk"], ["fee_calculator"]]`; three `trials`, all `fixes`.
- **The fix**: put back either setting. Prove: `sherlock test`, 14 passed.

### outside: the insurer's service answers a fraction, not a percent

- **Engineer changed**: nothing in the app. `clinic_booking/data/insurers.json` now says `"unit": "fraction"` and `0.6` instead of `60` (the stand-in for the insurer changing its answer; the code ignores the unit).
- **Tests that break (12 of 14)**: every patient with a plan who gets a slot. Only `farhan-back-pain` (no insurance) and `hassan-itchy-monday` (no slot, nothing to pay) pass. Hina pays PKR 1,400 instead of 550.
- **Sherlock says**: "Insurance checker caused this. | Putting back what it returned in the passing run fixes the answer. Proven by 5 experiments." Kind `found`, agent `insurance_checker`, `operator_used: output` (no setting changed, so the settings operator finds nothing and Sherlock swaps outputs), 5 experiments, 2.3 s.
- **Read the diagnosis**: `minimal_sets: [["insurance_checker"]]`, `operator_used: output`, `known_good_source.context_diff: {}` (empty: no setting differs). Of the 5 experiments only #3 (put back Insurance checker alone) says "answer fixed"; the ones that include Confirmation writer or Fee calculator without it say "can't replay".
- **The fix**: this is outside your code. Make the app read the insurer's `unit` (divide by 100 when it says "fraction") or ask the insurer to go back. Reset in the demo puts the sample data back. Prove: `sherlock test`, 14 passed.

### cannot-tell: the house-style prompt

- **Engineer changed**: `HOUSE_STYLE` in `clinic_booking/prompts.py` to "Keep every answer as short as possible." Both language-model agents start from it, so the intake reader now writes a shorter summary and the note drops the request.
- **Tests that break (14 of 14)**: all, with `letter_ok=no`.
- **Sherlock says**: "Can't tell which agent caused this. | A replay needed a call that was never recorded, so one fix alone cannot be tested. Putting back Intake reader and Confirmation writer together fixes it. See the 3 experiments." Kind `abstain`, reason code `unrecorded_call`, `operator_used: output`, 4.4 s.
- **Read the diagnosis**: `status: abstain`, `minimal_sets: []`, `reason` ends "{intake_reader, confirmation_writer} passes but is not confirmed minimal"; trials: both together = fixes, each alone = can't say.
- **The fix**: put the prompt back (a code edit, so `git revert` of that commit). Prove: `sherlock test`, 14 passed.

### far-downstream: the cause is the second agent, the symptom is at the end

- **Engineer changed**: `urgent_after_days` 3 to 5 in `config.yaml` (triage router): "too many patients were taking the reserved slots".
- **Tests that break (4 of 14)**: `hina-child-fever`, `junaid-sore-throat`, `bilal-stomach-ache`, `zainab-rash` (symptoms of 3 or 4 days). Each loses the reserved slot: Hina goes from Monday 11:30 to Tuesday 10:00. The department, the cover and the fee are still right.
- **Sherlock says**: "Triage router caused this. | Putting back its settings fixes the answer. Proven by 1 experiment." Kind `found`, agent `triage_router` (agent 2 of 11; the wrong slot first shows at `slot_picker`, several steps later), operator `context`, 1 experiment, 4.5 s.
- **Read the diagnosis**: `minimal_sets: [["triage_router"]]`, `known_good_source.context_diff: {"triage_router": {"urgent_after_days": 3}}`. The replay text: "Slot picker runs again and returns slot.day 0 (was 1)".
- **The fix**: set `urgent_after_days` back to 3, or decide on purpose and then `sherlock accept` the new slots. Prove: `sherlock test`, 14 passed.

### one-branch: a fault on one branch only

- **Engineer changed**: `skin_days` "tue,thu" to "wed,thu" (the skin doctors moved their Tuesday clinic).
- **Tests that break (3 of 14)**: `zainab-rash`, `asad-acne`, `noor-eczema`, all skin. The other eleven pass. Zainab moves from Tuesday 09:00 (Dr Kamran Ali) to Wednesday 11:00.
- **Sherlock says**: "wrong answer | Skin desk caused this. | Putting back its settings fixes the answer. Proven by 1 experiment." Kind `found`, agent `skin_desk`, operator `context`, 1 experiment.
- **Read the diagnosis**: `minimal_sets: [["skin_desk"]]`, `context_diff: {"skin_desk": {"skin_days": "tue,thu"}}`.
- **The fix**: put `skin_days` back to "tue,thu". Prove: `sherlock test`, 14 passed.

## 5. Before the demo

- **Install** (once): Python 3.12 or 3.13, git, Sherlock (`sherlock`, `sherlock-rec`). `python demo.py init ../clinic-demo`, `cd ../clinic-demo`, create a venv, `pip install -e .`, install Sherlock into the same venv. Sherlock is not a dependency of the app.
- **Ports**: the web app 3000 (or `--port`), the stand-ins 7701 (timetable), 7702 (insurer), 7703 (chat model). Change them with `CLINIC_API_PORT`, `INSURER_API_PORT`, `LLM_STUB_PORT` if something holds them (`ss -ltnp | grep 770` on Linux/macOS).
- **Warm-up**: `sherlock test` once (the first run takes the longest), `sherlock accept`, then open **Overview** and **Agents** in the web app once; they are slow the first time.
- **Timings seen** (Linux VM, other jobs running): `sherlock test` on 14 tests about 1.5 to 2.5 minutes; **Find the cause** 1 to 5 seconds; `python e2e.py` about 3 minutes per story, about 20 for all seven.
- **After every `python demo.py reset`, run `sherlock test` once** (all 14 pass) and wait about 20 seconds before the next break. Section 6 says why.
- Leave nothing else running on 7701-7703, and do not stop the app within seconds of a test run.

## 6. Known issues and workarounds

All seen with this app.

1. **Sherlock compares a failed run with the latest passing run of the same test, not with the accepted baseline.** A headline test that still passes in an earlier story (Hina passes under `settings`, with the cap at 75) becomes "the passing run" later, and a later story then blames the wrong agent (`either` and `cannot-tell` both said "Insurance checker caused this", with `coverage_cap_percent` 75 as the old value). Workaround: `sherlock test` once after each reset, so the latest passing run is the good version. `demo.py reset` prints that reminder. Why it matters: it comes from the product, so any app whose headline test passes in some stories has it.
2. **"no usable known-good run: <id> it has no usable checkpoint history"** ("Can't tell"). Happened when the app server was stopped a few seconds after the passing run: its threads had not been saved yet. Workaround: wait about 20 seconds after `sherlock test` before restarting the app or a new story.
3. **`sherlock test`, the replay server and the web app's app restarts leave app servers running** (the project had 17 after one session). A leftover server keeps writing its older saved threads over the newer ones. Symptoms: `sherlock-rec: GET /threads/<id> -> HTTP 404 ... not found` in `python e2e.py`, and the Tests page listing the previous session. Workaround: stop the leftover servers of the project (on Linux: processes whose command is `... langgraph_cli ...` and whose folder is the project). `e2e.py` now waits until the app has saved the run's threads, then stops the project's leftover servers (Linux and macOS; Windows not tried (unverified)). The other examples' `e2e.py` has the same weakness (not changed).
4. **The Tests page can still show the previous session for a few seconds** after `sherlock test`. Reload after about 10 seconds.
5. **A story's edit must change a visible fact.** The `either` story depends on the fee being rounded to the nearest PKR 50: the two small changes only matter together. If you change a number in `policy.py` the fees or slots in the tests above change too.
6. **A revise loop (the checker sending the draft back once) was not built.** It was not tried under record, replay and diagnose; the review step here only checks and passes or blocks. (unverified whether Sherlock handles it.)
7. **`sherlock.yaml`'s four checks only see the AUDIT line.** The note itself is a language-model answer from a stand-in; a real model would not give this exact text.
8. **Port 3200 was taken** on the VM by someone else's server while this was tested, so the web app was run on 3201. Nothing in the app uses 3200.
9. **The disk filled up** during testing (environment, not the app): test runs then fail with `RemoteProtocolError`. If `sherlock test` errors on every test, check `df -h` first.

## 7. Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| Every test errors with `RemoteProtocolError` | A leftover app server (or the disk) is holding the stand-in ports | Stop the leftover server on 7701-7703, or set the three port variables; check disk space |
| `Thread with ID ... not found` (404) in `e2e.py` or "Can't tell" immediately | The run's threads were not saved, or an older leftover server overwrote them | Wait 20 s after the test run; stop leftover app servers of the project; run again |
| "no usable known-good run ... no usable checkpoint history" | The passing run's threads were never saved (server stopped too soon) | `sherlock test` again on the good version, wait 20 s, then break |
| A later story blames the wrong agent with old values you did not expect | The latest passing run is from an earlier story | `python demo.py reset`, `sherlock test`, then break again |
| Tests page shows the old session | Page loaded before the new session was read | Reload after 10 s |
| `python demo.py break <story>` says the file no longer contains the text | The project is not at the good version | `python demo.py reset` first |
| Web app: "Your LangGraph app isn't answering" | The app restarts after each test run (a known product issue, 10 to 30 s) | Wait, then **Try again** |
| `NO SLOT THIS WEEK` for a patient who should be booked | `booking_window_days`, `notice_hours` or `skin_days` changed | `git diff config.yaml`; put back |
| UI port in use | Another `sherlock ui`/`serve` on the same port | `sherlock ui --port <free port>` |

## UC-2 counts and ERD (checked on the one-branch story)

`sherlock test` printed "11 passed, 3 failed (of 14)"; the newest session file `.sherlock/tests/<id>.json` has `{pass: 11, fail: 3, error: 0}`; the Tests page shows "All 14, Broke 3, Passing 11" with Noor eczema, Asad acne and Zainab rash as Broke. `python3 -I check_erd.py <project>`: ALL LINKS HOLD.
