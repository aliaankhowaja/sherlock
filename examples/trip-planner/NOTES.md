# Trip planner: everything to know before the demo

The sheet for the engineer who runs this demo. Plain words, short. Every number below comes from a real run on the Linux VM (e2e.py and the web app, headless browser) unless it says (unverified). The presenter's script is [`DEMO.md`](DEMO.md); the one-minute pitch is [`README.md`](README.md).

## 1. The app in one minute

A traveller types one sentence: "Hi, I'm Ayesha. Plan a 2-day trip to Murree for 4 people from Islamabad. My budget is PKR 27,900." Ten agents work on it and the answer is one of two words: **FITS BUDGET** or **OVER BUDGET**.

```
request_reader -> weather_check -> trip_router -+-> day:       transport_finder + food_estimator
                                                +-> overnight: transport_finder + hotel_finder + food_estimator
                                                +-> long:      transport_finder + hotel_finder + food_estimator + activity_finder
                                  (side by side, then joined) -> budget_planner -> plan_checker -> plan_writer
```

| Agent | One line |
|---|---|
| `request_reader` (language model) | Reads the sentence: who, where, how many people, how many nights, budget |
| `weather_check` (tool, weather service) | Chance of rain at the destination |
| `trip_router` | Day trip, overnight trip or long trip (4+ nights); picks the branch |
| `transport_finder` (tool, transport service) | Bus there and back for everyone, plus fuel surcharge |
| `hotel_finder` (tool, hotel service) | One room per two people per night, plus hotel tax (not on day trips) |
| `food_estimator` | Meals for everyone for every day |
| `activity_finder` | Sightseeing tickets (long trips only) |
| `budget_planner` | Adds it up, group discount off, service charge on |
| `plan_checker` | The review: over budget? rain? hotel booked? Sets the verdict |
| `plan_writer` (language model) | The note, and the final answer with an AUDIT line |

Right answer on screen (Ayesha, good build):

```
Trip plan for Ayesha: FITS BUDGET
Hi Ayesha, good news: your trip to Murree (4 people, 1 night, Islamabad to Murree) fits your budget. Heads up: rain is likely, so pack a raincoat.
Trip: 4 people, 1 night, Islamabad to Murree
Budget: PKR 27,900
AUDIT verdict_ok=yes; nights_ok=yes; prices_ok=yes; weather_ok=yes; letter_ok=yes;
```

Wrong answer (hotel tax at 16%): the first line reads `OVER BUDGET` and the AUDIT line `verdict_ok=no;`. With the nights rule broken: `2 nights` in the Trip line and `nights_ok=no;`. A day trip shows "not run (branch skipped)" for the hotel and activity agents on the Pipeline page; a long trip runs all four side by side.

The final answer shows the verdict, never the total. That is on purpose: once the right setting is put back, the answer must match the accepted one exactly. The total is in the `budget_planner` step.

## 2. Settings

Every key in `config.yaml`. The app reads them from the run context, so Sherlock can put one back on one agent.

| Key | What it does | Agent that reads it | Good value |
|---|---|---|---|
| `nights_rule` | How a "N-day trip" counts in nights: `days_minus_one` (2 days = 1 night) or `days` (2 days = 2 nights) | `request_reader` | `days_minus_one` |
| `rain_warning_percent` | Warn the traveller about rain when the forecast chance is at least this | `weather_check` | 60 |
| `long_trip_from_nights` | A trip with this many nights or more is a long trip (adds the sightseeing agent) | `trip_router` | 4 |
| `fuel_surcharge_percent` | Fuel surcharge on the bus fare | `transport_finder` | 5 |
| `hotel_tax_percent` | Hotel tax on the room price | `hotel_finder` | 10 |
| `food_per_person_per_day` | Meals for one person for one day (PKR) | `food_estimator` | 1500 |
| `activity_per_person_per_day` | Sightseeing tickets for one person for one day (PKR); long trips only | `activity_finder` | 1000 |
| `group_discount_percent` | Group discount, in percent of the whole trip | `budget_planner` | 10 |
| `group_discount_from_people` | The group discount applies from this many travellers | `budget_planner` | 4 |
| `service_charge_percent` | The desk's service charge, added last | `budget_planner` | 5 |
| `letter_tone` | `friendly` or `formal` | `plan_writer` | friendly |

`rain_warning_percent`, `long_trip_from_nights`, `group_discount_from_people` and `letter_tone` have no story: they are there so the pipeline looks like a real one and so you can make up your own break during the demo (see "Make your own break" below).

Where the settings live: `config.yaml` (the values), `node-map.yaml` (which agent each belongs to), `trip_planner/state.py` (the defaults used when no settings are sent).

The printed rate board the audit checks against (`trip_planner/policy.py`) is a second, independent copy of the good values. Change a setting on purpose and the audit will say so; that is the point.

## 3. Tests

Fourteen trips in `tests/inputs.jsonl`. The id is the traveller's first name and the trip. Four are "OVER BUDGET" on a good build (marked over).

| Branch | Id | What it checks | Notes |
|---|---|---|---|
| day | `hamza-murree-day` | 4 people, day trip, plenty to spare | group discount applies, no hotel |
| day | `sana-naran-day` | 3 people, day trip | over budget (PKR 648 short) |
| day | `bilal-lahore-day` | 2 people from Lahore, PKR 299 to spare | only the transport story can tip it |
| day | `noor-nathia-day` | 5 people, PKR 974 to spare | second victim of `joint` |
| overnight | `ayesha-murree-weekend` | "2-day" trip, 4 people, PKR 117 to spare | **headline**: most stories turn around it; rain warning |
| overnight | `farhan-nathia-getaway` | "1-night" trip, 3 people, PKR 453 to spare | **headline for `either`**; rain warning |
| overnight | `imran-swat-couple` | "2-day" trip, 2 people, PKR 283 to spare | in `settings`, `either`, `far-downstream` |
| overnight | `zara-lahore-murree` | "1-night" trip, 2 people, comfortable | |
| overnight | `omar-naran-trip` | "3-day" trip, 4 people | over budget (PKR 3,580 short); only `far-downstream` and the two all-fail stories break it |
| overnight | `kiran-murree-friends` | "2-night" trip, 3 people | over budget by a wide margin |
| long | `usman-hunza-expedition` | "5-night" trip, 2 people | **headline for `one-branch`** |
| long | `maryam-swat-holiday` | "4-night" trip, 4 people | |
| long | `daniyal-hunza-big` | "6-night" trip, 3 people from Lahore | over budget by a wide margin |
| long | `hina-naran-family` | "5-night" trip, 5 people | |

Each test passes when the answer's AUDIT line has all five checks "yes" (`verdict_ok`, `nights_ok`, `prices_ok`, `weather_ok`, `letter_ok`), and, once accepted, when the answer is exactly the accepted one.

### Make your own break

Any setting in `config.yaml` can be edited by hand, then `sherlock test`. One with no story: `rain_warning_percent` (change 60 to 75: Murree and Nathia Gali trips lose the rain line and the audit says `weather_ok=no`) (unverified: not run).

## 4. Stories

Run each with `python demo.py break <story>`, then `sherlock test`, then open the headline test and press "Find the cause". After the story: `python demo.py reset`, **then `sherlock test` once more** (all 14 pass) so the next story compares against a clean passing run (see section 6).

All seven were run with `python e2e.py` (PASS) and in the web app with a headless browser. Times are from "Find the cause" to the banner.

| Story | Real reason | Tests that break | Banner (as seen) | Kind, agents | Operator | Experiments | Time |
|---|---|---|---|---|---|---|---|
| `settings` | Hotel tax raised, `hotel_tax_percent` 10 to 16 | 3: `ayesha-murree-weekend`, `farhan-nathia-getaway`, `imran-swat-couple` | "Hotel finder caused this. Putting back its settings fixes the answer. Proven by 1 experiment." | found: `hotel_finder` | context | 1 | 4 s |
| `joint` | Agency halved the group discount (10 to 5) and fuel went 5 to 10, one commit | 2: `ayesha-murree-weekend`, `noor-nathia-day` | "Transport finder and Budget planner together caused this. Only putting back their settings fixes the answer. Proven by 3 experiments." | found: `budget_planner` + `transport_finder` | context | 3 | 7 s |
| `either` | Meals 1,500 to 1,550 a day and service charge 5 to 6, two people, same day | 3: Ayesha, Farhan, Imran (headline: Farhan) | "Food estimator or Budget planner caused this. Putting back either one's settings fixes the answer. Proven by 3 experiments." | found: `food_estimator` or `budget_planner` | context | 3 | 7 s |
| `outside` | The transport service now quotes return fares (doubled) in `data/fares.json`; the agent still doubles them | all 14 | "Transport finder caused this. Putting back what it returned in the passing run fixes the answer. Proven by 9 experiments." | found: `transport_finder` | output | 9 | 18 s |
| `far-downstream` | `nights_rule` days_minus_one to days: a "2-day trip" counts as 2 nights | 3: Ayesha, Imran, Omar | "Request reader caused this. Putting back its settings fixes the answer. Proven by 1 experiment." | found: `request_reader` | context | 1 | 3 s |
| `one-branch` | Sightseeing tickets 1,000 to 1,500 a day | 3, all long trips: `usman-hunza-expedition`, `maryam-swat-holiday`, `hina-naran-family` | "Activity finder caused this. Putting back its settings fixes the answer. Proven by 1 experiment." | found: `activity_finder` | context | 1 | 3 s |
| `cannot-tell` | House-style prompt in `prompts.py` becomes "as short as possible" | all 14 | "Can't tell which agent caused this. A replay needed a call that was never recorded, so one fix alone cannot be tested. Putting back Plan writer and Request reader together fixes it. See the 3 experiments." | abstain: pair `plan_writer` + `request_reader` | output | 3 | 5 s |

Why each one breaks what it breaks (so you can answer a question on stage):

- **settings.** Hotel tax only touches overnight and long trips. Of those, only the three with less than about PKR 700 to spare tip over. Day trips book no hotel.
- **joint.** Ayesha has PKR 117 to spare. The discount alone costs her 1,543 more, the fuel alone 189: each alone is enough, so both must go back. Noor (5 people, a day trip) has 974 to spare: the discount alone costs 834, the fuel alone 378, both together 1,212.
- **either.** Farhan has 453 to spare; food +50 costs him 315, the service charge +1 point 261, both 576. Ayesha also fails but needs both put back (she has only 117 to spare), Imran too.
- **outside.** No setting changed, so Sherlock tries settings first and then swaps in what the agent returned in the good run. Every audit says `prices_ok=no`.
- **far-downstream.** The cost only looks wrong at the end. The three agents at the end (`budget_planner`, `plan_checker`, `plan_writer`) were fine and are not blamed. Sherlock names the first agent.
- **one-branch.** The other eleven trips never run `activity_finder`.
- **cannot-tell.** Both language-model agents start from the same prompt. Putting back only the plan writer would send the model a question nobody recorded (its input text differs), so Sherlock refuses to guess and names only the pair it could fix.

### Reading the diagnosis file

`.sherlock/diagnoses/<run id>.json` (the run id is in the page address). Point at these four fields:

| Story | `status` | `minimal_sets` | `operator_used` | `known_good_source.context_diff` (the old value) |
|---|---|---|---|---|
| settings | found | `[hotel_finder]` | context | `hotel_finder: hotel_tax_percent 10` |
| joint | found | `[budget_planner, transport_finder]` (one set of two) | context | `transport_finder: fuel_surcharge_percent 5`, `budget_planner: group_discount_percent 10` |
| either | found | `[food_estimator]`, `[budget_planner]` (two sets of one) | context | `food_estimator: food_per_person_per_day 1500`, `budget_planner: service_charge_percent 5` |
| outside | found | `[transport_finder]` | **output** | `{}` (no setting changed); `complete` is false |
| far-downstream | found | `[request_reader]` | context | `request_reader: nights_rule days_minus_one` |
| one-branch | found | `[activity_finder]` | context | `activity_finder: activity_per_person_per_day 1000` |
| cannot-tell | **abstain** | `[]` | output | none; `reason_code` is `unrecorded_call`, `unverified_sets` is `[[plan_writer, request_reader]]` |

`operator_used: output` is how to tell, on screen, that the cause was outside the settings (the transport service) and not something somebody edited.

### The fix, per story

Reverse the edit, then prove it: `sherlock test` must say `14 passed (of 14)`. The shortest way is `python demo.py reset` (it restores the good commit and keeps the recordings and accepted answers). In every story, `reset` followed by `sherlock test` gave 14 passed on the VM. Editing the one setting back by hand has the same effect (unverified, not run separately).

| Story | Change back | Or change instead |
|---|---|---|
| settings | `hotel_tax_percent: 16` back to `10` | Raise the budgets in the three tests (Ayesha needs PKR 28,500) |
| joint | `group_discount_percent: 5` back to `10` **and** `fuel_surcharge_percent: 10` back to `5` (one alone still leaves Ayesha over) | |
| either | Either `food_per_person_per_day: 1550` back to `1500` or `service_charge_percent: 6` back to `5` (for Farhan; Ayesha and Imran need both) | |
| outside | Nothing in the app. Ask the transport service to quote one-way again; here, `git checkout trip_planner/data/fares.json` | Teach `transport_finder` to read `basis` and not double a return fare (a code change, not in the demo) |
| far-downstream | `nights_rule: days` back to `days_minus_one` | |
| one-branch | `activity_per_person_per_day: 1500` back to `1000` | |
| cannot-tell | `HOUSE_STYLE` in `trip_planner/prompts.py` back to "Answer in plain English, in full sentences. " | |

## 5. Before the demo

Checklist (about 15 minutes, the first time):

1. Python 3.12 or 3.13, git, Sherlock installed (`sherlock`, `sherlock-rec`). `python demo.py init ..\trip-demo`, `cd` into it, make a venv, `pip install -e .`. Put the venv first on `PATH` (an old `sherlock-rec` elsewhere on the machine breaks app start).
2. Ports: 7601 weather, 7602 transport, 7603 hotels, 7604 model (stand-ins); `sherlock ui` default 3000; the app gets a free port. Override the stand-ins with `WEATHER_API_PORT`, `TRANSPORT_API_PORT`, `HOTEL_API_PORT`, `LLM_STUB_PORT`. If another copy of the app holds the ports, the stand-ins are skipped and you talk to the other copy (see section 6).
3. `sherlock test` (14 pass; about 25 seconds on the VM, the very first run a bit more), `sherlock accept`.
4. Run `sherlock ui` from the project folder, **without** `--langgraph-url`, so Sherlock starts the app itself in replay mode. Open Overview and Agents once before the panel: they are slow on a first open.
5. Open the Tests page once and wait for the list. On the VM it showed "Loading..." for more than 20 seconds on first load after a test run.
6. Rehearse `python demo.py break settings`, `sherlock test` (3 fail), Find the cause, `python demo.py reset`, `sherlock test`.

Timings seen: `sherlock test` about 23 seconds; Find the cause 3 to 18 seconds (outside is the slowest); `python e2e.py` all seven stories about 12 minutes (not timed precisely, unverified); `python -m pytest` 3 seconds.

## 6. Known issues and workarounds

- **The last passing run can be from an earlier story.** Sherlock compares a failing test with the most recent passing run of that same test. If you run story A, `reset`, and go straight to story B without `sherlock test`, a test that passed during story A (with A's settings) is the one compared. I saw it: the `either` story first showed old values `fuel_surcharge_percent 10` and `group_discount_percent 5` (A's `joint` settings) in the diagnosis. The answer was still right. **Workaround: run `sherlock test` after every `reset`.** With that, the `either` diagnosis showed only the two settings of the story.
- **Disk full gives a misleading Sherlock message.** While the VM disk was full, a diagnosis said "Can't tell ... no usable checkpoint history: fewer than two checkpoints (was the run started with durability='exit'?)" (`reason_code: no_history`). Free disk space and run the test again; the same story then found `activity_finder`.
- **Tests page and the "Find the cause" button load slowly.** First open of the Tests page sat on "Loading..." for about 20 seconds; in one run the failed test appeared only after about a minute. Wait; do not click again.
- **The inspector shows only the passing value.** "What changed in its setup" lists `hotel_tax_percent`, "passing run: 10", not the failing 16. The failing value is in `config.yaml` and in the step panel. Numbers over a thousand show a comma (`1,500`).
- **Several experiments say "can't replay" in `outside`.** Nine experiments are listed; several candidate fixes (such as only the plan writer) can't be replayed and are marked so. The answer is still proven by the one that fixes it (`transport_finder`). `complete` is false in the file for that reason.
- **A crashed `e2e.py` can leave an app holding ports 7601 to 7604** (seen on lunch-order, not on this app). Find your own app by its working directory and stop that one only; never `pkill -f`.
- **No revise loop.** The checker never sends the plan back for a second draft. No story needs one. Sherlock's notes (`docs/internal/notes/fork-recipe.md`) say loops are handled by run number, but a revise loop was not built or tried here (unverified).
- **`python e2e.py` checks the failing test list, not only the diagnosis.** If you edit a budget in `tests/inputs.jsonl`, the sets in `EXPECT` in `e2e.py` may change.

## 7. Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `sherlock test` says an error for every test, or the answers are odd | Another copy of the app holds ports 7601 to 7604, so this copy's stand-ins were skipped | Close the other copy, or set the four port variables |
| "Can't tell ... no usable checkpoint history" | Disk full, or the app was started before the test run wrote its threads | Free space; stop the app, run `sherlock test`, start the app |
| Tests page shows an old passing run after a new `sherlock test` (seen on lunch-order, not on this app) | The app was running while the test ran and did not see the new threads | Stop the app in the web app, run `sherlock test`, start it again |
| "Find the cause" gives old settings that you did not change in this story | The last passing run is from an earlier story | `python demo.py reset`, `sherlock test`, break again |
| `python demo.py break <story>` says the text "no longer contains" | The previous story is still applied | `python demo.py reset` first |
| `uv run` or "Start it for me" replaces Sherlock | The app's `pyproject.toml` lists `sherlock` as a dependency, which pulls an unrelated PyPI package | It does not here. Keep Sherlock installed separately |
| `either` shows Ayesha failing too | She has only PKR 117 to spare, so she needs both settings put back | Use Farhan as the headline test for this story |
| Hotel agents show "not run (branch skipped)" on day trips | By design: the router sends a day trip down a branch with no hotel | Nothing to fix |
