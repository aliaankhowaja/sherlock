# Clinic booking: find the agent that broke an appointment

You message a clinic: "My 6-year-old has had a fever for 4 days. Earliest appointment please. Insurer: Jubilee, plan Silver." A team of eleven agents works out which department you need, finds the doctors' open slots, asks your insurer what it pays, adds the clinic's tax and answers in one line: **"BOOKED: Dr Sana Malik, Monday 11:30, you pay PKR 550"** or **"NO SLOT THIS WEEK"**. Nobody needs a medical background: the team only books, it never gives advice.

This is the biggest of the easy examples: the team has branches (three departments), two lanes that run side by side, two outside services, and a review step before the final note.

In this example you break the team in seven ways, one at a time, and ask Sherlock which agent is to blame. It works from recordings, offline: no model is called and no clinic or insurer is contacted while it investigates.

Everything runs on your own machine. Stand-ins for the clinic's timetable service, the insurer's service and the language model are built in (ports 7701, 7702 and 7703), so there is no account, key or network call.

## The team

```
intake_reader* -> triage_router -> one of  children_desk | general_desk | skin_desk
   -> side by side:  doctor_finder -> slot_picker      and      insurance_checker -> fee_calculator
   -> booking_checker (waits for both) -> confirmation_writer*
```

`*` = language model. Today is always Monday 08:00 in this example, so answers never depend on the date.

| Agent | Kind | One line |
|---|---|---|
| `intake_reader` | language model | Reads the message: age, symptom, how many days, urgent words, latest day, insurer and plan |
| `triage_router` | code (router) | Picks the department (children, general, skin) and whether it is urgent; sends the patient down that branch |
| `children_desk` | code | The children's booking rules: last appointment hour, the children's discount |
| `general_desk` | code | The general booking rules: last appointment hour |
| `skin_desk` | code | The skin doctors' days |
| `doctor_finder` | tool (timetable service) | The open slots of the department |
| `insurance_checker` | tool (insurer service) | How much of the fee the plan pays back, up to the clinic's cap |
| `slot_picker` | code | The earliest slot that fits the rules (reserved slots only for urgent patients) |
| `fee_calculator` | code | What the patient pays: fee, minus discount and cover, plus tax, to the nearest PKR 50 |
| `booking_checker` | code | Review: the fee is not negative, the age fits the department, the slot is from that department |
| `confirmation_writer` | language model | A short note to the patient, and the final answer |

Each agent reads its settings from the run context (`config.yaml`, with a plain comment on every setting). `node-map.yaml` says which agent each setting belongs to.

`sherlock.yaml` holds four plain-text rules. The last line of every answer is an `AUDIT` line, recomputed from the facts in the answer and from the clinic's printed rules and timetable (`clinic_booking/policy.py`), so a rule can be a simple "contains":

```
AUDIT dept_ok=yes; slot_ok=yes; fee_ok=yes; letter_ok=yes;
```

## The fourteen patients

`tests/inputs.jsonl` has fourteen requests (Pakistani names, PKR): five children, five general, four skin. With the settings as shipped, thirteen get a slot and one does not (Hassan asks for a skin appointment by Monday, but the skin doctors only come on Tuesday and Thursday). The headline patient is Hina's: a 6-year-old with a fever for 4 days, which counts as urgent, so she takes the reserved Monday slot, and she pays PKR 550 after the discount, the insurer and tax. She is the patient most stories turn around.

## Run it

You need Python 3.12 or 3.13, git, and Sherlock installed (`sherlock` and `sherlock-rec`; see the repository's install instructions). No keys, no Bash, no servers to start.

Windows (PowerShell) and macOS / Linux, from this folder:

```
python demo.py init ..\clinic-demo       # macOS: ../clinic-demo. A copy with a believable git history
cd ..\clinic-demo
python -m venv .venv                     # macOS: python3 -m venv .venv
.venv\Scripts\activate                   # macOS: source .venv/bin/activate
pip install -e .                         # installs the app; Sherlock must be installed in the same environment
pytest -q                                # 14 passed
sherlock ui                              # the web app; add the project in the wizard, or run `sherlock test` first
```

Then follow `DEMO.md` for the script, or run `python e2e.py` to check all seven stories end to end (about ten minutes).

## The seven stories

`python demo.py stories` lists them; `python demo.py break <story>` makes the edit and commits it as a teammate would; `python demo.py reset` goes back.

| Story | What changed | What Sherlock should say |
|---|---|---|
| `settings` | The insurers' cap went from 80 to 75 percent | Insurance checker, alone |
| `joint` | The children's discount went from 10 to 5 percent and the tax from 5 to 7, in one commit | Children's desk and Fee calculator, together |
| `either` | The children's discount 10 to 9 and the tax 5 to 6, on the same day | Either Children's desk or Fee calculator fixes it |
| `outside` | The insurer's service now answers 0.6 instead of 60 (no setting changed) | Insurance checker |
| `cannot-tell` | The house-style prompt was changed to "as short as possible" | Cannot say: names the pair it could fix |
| `far-downstream` | "Urgent" now needs 5 days, not 3: the cause is the second agent, the wrong slot only shows at the end | Triage router |
| `one-branch` | The skin doctors' days moved from Tuesday and Thursday to Wednesday and Thursday | Skin desk; only skin patients are affected |

Details, values and the fix for each: `NOTES.md`.
