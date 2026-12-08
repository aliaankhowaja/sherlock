# Lunch order: notes for the engineer running the demo

Everything to know before you present this app. Values below come from real runs (Linux, Sherlock built from branch `e2e/usecases-and-demo`, stand-in ports moved to 7801/7802, `sherlock ui` on 3210). Where a value was not seen in a run it says (unverified). The talk track is in [`DEMO.md`](DEMO.md); this is the sheet behind it.

## 1. The app in one minute

A customer messages a cafe: "deliver 2 zinger burgers, 1 chicken biryani, 1 fries and 1 cola, my lunch card has PKR 1,800". Six agents work on it one after another and the answer is one sentence: **the card covers it, or it does not.** You can check it with a pencil.

```
order_reader -> menu_lookup -> discount_applier -> delivery_fee -> balance_checker -> receipt_writer
```

| Agent | Kind | One line |
|---|---|---|
| `order_reader` | language model | Reads the message: items, delivery or pick-up, card balance |
| `menu_lookup` | outside service | Asks the cafe's menu service for each price |
| `discount_applier` | code | Takes the lunch discount off, when the food is big enough |
| `delivery_fee` | code | Adds the rider's fee, unless the food is over the free-delivery line |
| `balance_checker` | code | Total fits on the card? "covered" or "not covered" |
| `receipt_writer` | language model | Writes the note and the final answer |

**Right answer on screen** (Ayesha, good version):

```
Lunch order for Ayesha: CARD COVERS IT
Hi Ayesha, good news: your order (2 x Zinger burger, 1 x Chicken biryani, 1 x Fries, 1 x Cola) is covered by your card. We are cooking it now.
Order: ... (delivery)
Card balance: PKR 1,800
AUDIT verdict_ok=yes; prices_ok=yes; letter_ok=yes;
```

**Wrong answer:** the first line says `CARD DOES NOT COVER IT` and the last line has a `no`, for example `AUDIT verdict_ok=no; prices_ok=yes; letter_ok=yes;`. The AUDIT line is recomputed from the cafe's printed menu and rules (`lunch_order/policy.py`), so `sherlock.yaml` only checks that the text contains `verdict_ok=yes;`, `prices_ok=yes;`, `letter_ok=yes;`. The total in rupees is not shown in the answer (on purpose: see README "Limits"); it is visible in the steps of `delivery_fee` and `balance_checker`.

Ayesha's napkin sum: food 1,800, 10% off = 1,620, rider 150 = 1,770, card 1,800, covered by 30.

## 2. Settings

All five are in `config.yaml`; `node-map.yaml` says which agent owns each one. Sherlock sends the file with every test run, so a change shows up in the recording.

| Key | Good value | What it does | Agent that reads it |
|---|---|---|---|
| `discount_percent` | 10 | Lunch discount, percent of the food | `discount_applier` |
| `discount_min_order` | 1500 | Discount only applies when the food is at least this many PKR | `discount_applier` |
| `delivery_fee` | 150 | Rider's fee in PKR, for delivery orders | `delivery_fee` |
| `free_delivery_over` | 2000 | Delivery is free when the food after discount is at least this many PKR | `delivery_fee` |
| `letter_tone` | `friendly` | `friendly` or `formal` greeting in the note | `receipt_writer` |

No story changes `discount_min_order`, `free_delivery_over` or `letter_tone`; they are there so the panel sees that most settings are not the cause.

## 3. Tests

Ten customers in `tests/inputs.jsonl` (the ids are what `sherlock test` prints). Good version: 7 covered, 3 not covered (Omar, Daniyal, Zara ordered more than the card holds). Totals below were computed from `lunch_order/policy.py`.

| Test id | Order | Food | Total | Card | Left on card |
|---|---|---|---|---|---|
| `ayesha-lunch` | 2 zinger, biryani, fries, cola, delivery | 1,800 | 1,770 | 1,800 | **30** (headline) |
| `bilal-office-lunch` | 2 shawarma, fries, 2 cola, delivery | 1,100 | 1,250 | 1,330 | 80 |
| `hina-quick-bite` | zinger, cola, pick-up | 550 | 550 | 600 | 50 |
| `omar-team-order` | 2 biryani, 2 milkshake, 2 brownie, delivery | 2,300 | 2,070 | 2,000 | -70 (not covered) |
| `sana-family-feast` | 4 zinger, 2 fries, 4 cola, delivery | 2,600 | 2,340 (free delivery) | 2,900 | 560 |
| `usman-snack-run` | 3 shawarma, milkshake, fries, delivery | 1,550 | 1,545 | 1,585 | 40 |
| `maryam-coffee-break` | fries, milkshake, pick-up | 500 | 500 | 500 | 0 (just covered) |
| `daniyal-big-order` | 2 zinger, 2 brownie, delivery | 1,400 | 1,550 | 1,400 | -150 (not covered) |
| `hamza-two-biryanis` | 2 biryani, 2 shawarma, delivery | 1,900 | 1,860 | 1,880 | 20 |
| `zara-light-lunch` | shawarma, cola, delivery | 450 | 600 | 450 | -150 (not covered) |

Headline customers: `ayesha-lunch` (every story turns her answer) and, for the "close to the line" stories, `hamza-two-biryanis` and `usman-snack-run`. The customers with little left on the card are the ones a small change flips.

## 4. Stories

Every story: `python demo.py break <story>` (a real edit and a real commit), `sherlock test`, open Ayesha's failed test, **Find the cause**, then `python demo.py reset`. "Took" is the time from pressing the button (API job) to the verdict file, in this run; the web app adds a few seconds to start the replay copy of the app.

### settings: the riders raised their price

- **Change and why.** `config.yaml`, `delivery_fee: 150` to `250`, commit "Raise the delivery fee to PKR 250". The rider company raised its price.
- **Tests that break: 4.** `ayesha-lunch`, `bilal-office-lunch`, `usman-snack-run`, `hamza-two-biryanis`. Six unchanged. Ayesha: 1,620 + 250 = 1,870 over 1,800.
- **Sherlock says.** Banner: "Delivery fee caused this. Putting back its settings fixes the answer. Proven by 1 experiment." Kind: settings (`operator_used: context`). Agents: `delivery_fee`. Experiments: 1. Took 5 s.
- **Diagnosis file** (`.sherlock/diagnoses/<Ayesha's failed run id>.json`):
  - `status: found`, `minimal_sets: [["delivery_fee"]]`
  - `known_good_source.context_diff: {"delivery_fee": {"delivery_fee": 150}}` (the value in the passing run)
  - `context.delivery_fee: 250` (the value in the failing run)
  - `known_good_source.same_output_nodes: order_reader, menu_lookup, discount_applier` (these were not blamed: they wrote the same thing as in the good run)
- **Fix.** Set `delivery_fee` back to 150 in `config.yaml` (or decide 250 is real and raise the cards). Proof: `python demo.py reset`, `sherlock test` gives `10 passed (of 10)`.

### joint: promotion ended, two settings in one commit

- **Change and why.** One commit "End the lunch promotion, riders cost more": `discount_percent` 10 to 5 and `delivery_fee` 150 to 200.
- **Tests that break: 3.** `ayesha-lunch`, `usman-snack-run`, `hamza-two-biryanis`. Each change alone already costs Ayesha more than her 30 (discount alone 90, fee alone 50).
- **Sherlock says.** Banner: "Discount applier and Delivery fee together caused this. Only putting back their settings fixes the answer. Proven by 3 experiments." Kind: settings (`operator_used: context`). Agents: `discount_applier` and `delivery_fee`, together. Experiments: 3. Took 16 s.
- **Diagnosis file.**
  - `minimal_sets: [["discount_applier", "delivery_fee"]]` (one set, two agents)
  - `counts: {fixes: 1, does_not_help: 2, total: 3}` and `trials`: both back = `fixes`, discount alone = `does_not_help`, fee alone = `does_not_help`
  - `known_good_source.context_diff`: `discount_percent: 10`, `delivery_fee: 150`
- **Fix.** Put both back (10 and 150). Proven by hand: only the discount back leaves 3 failing, only the fee back leaves 3 failing, both back gives `10 passed (of 10)`. `python demo.py reset` also gives 10 passed.

### outside: the menu service started quoting paisa

- **Change and why.** `lunch_order/data/menu.json` (the stand-in for the menu service): `unit` becomes `paisa` and every price is multiplied by 100. Commit "Menu sample data: prices are now in paisa". No setting changed, our code did not change.
- **Tests that break: 10.** All of them, a cola included. In Ayesha's answer: `AUDIT verdict_ok=no; prices_ok=no; letter_ok=yes;`.
- **Sherlock says.** Banner: "Menu lookup caused this. Putting back what it returned in the passing run fixes the answer. Proven by 16 experiments." Kind: outside service (`operator_used: output`). Agents: `menu_lookup`. Experiments: 16. Took 14 s by API (34 s in the web app).
- **Diagnosis file.**
  - `operator_used: output` (the behaviour swap, the only way to find a cause that is not a setting)
  - `known_good_source.context_diff: {}` and `config.yaml` unchanged
  - `minimal_sets: [["menu_lookup"]]`, `complete: false` (it stops once the answer is found; 2 of 16 experiments fix it: `menu_lookup` alone, and a bigger set that contains it; 14 are `cannot_say`)
- **Fix.** Not ours to fix in `config.yaml`. Ask the menu service to answer in rupees again, or make `menu_lookup` divide paisa by 100. In the demo: `python demo.py reset` puts `menu.json` back. Proof: `sherlock test` gives `10 passed (of 10)`.

### either: two tiny changes, putting back either one fixes it

- **Change and why.** Commit "Discount to 9% and delivery fee to PKR 170": `discount_percent` 10 to 9 and `delivery_fee` 150 to 170, two small tweaks the same day.
- **Tests that break: 2.** `ayesha-lunch`, `hamza-two-biryanis`. Alone, the discount change costs Ayesha 18 and the fee change 20, and she had 30. Together 38. (Usman is left with 5 and still passes.)
- **Sherlock says.** Banner: "Discount applier or Delivery fee caused this. Putting back either one's settings fixes the answer. Proven by 3 experiments." Kind: settings (`operator_used: context`). Agents: `discount_applier` or `delivery_fee`, either. Experiments: 3, all "fixes". Took 9 s.
- **Diagnosis file.**
  - `minimal_sets: [["discount_applier"], ["delivery_fee"]]` (two sets of one agent each = alternatives)
  - `counts: {fixes: 3, total: 3}`
  - `known_good_source.context_diff`: `discount_percent: 10`, `delivery_fee: 150`
  - On the `delivery_fee` step: fee charged 150 to 170, total 1,770 to 1,808 (from the GUI run, not re-read by me).
- **Fix.** Put back either one. Proven by hand: only the discount back, `10 passed (of 10)`; only the fee back, `10 passed (of 10)`. `python demo.py reset` also gives 10 passed.

### cannot-tell: the honest "I cannot tell"

- **Change and why.** `lunch_order/prompts.py`, `HOUSE_STYLE` becomes "Keep every answer as short as possible." Commit "Prompts: ask for the shortest possible answers". Both language-model agents start from that one line.
- **Tests that break: 10.** All of them. The verdict is right ("CARD COVERS IT" for Ayesha) but the note no longer lists the items: `AUDIT verdict_ok=yes; prices_ok=yes; letter_ok=no;`.
- **Sherlock says.** Banner: "Can't tell which agent caused this. A replay needed a call that was never recorded ... Putting back Receipt writer and Order reader together fixes it." Kind: abstain (`operator_used: output`). Agents: none named; the pair `receipt_writer` + `order_reader` is offered, unproven as minimal. Experiments: 3. Took 9 s by API (33 s in the web app).
- **Diagnosis file.**
  - `status: abstain`, `reason_code: unrecorded_call`, `minimal_sets: []`
  - `unverified_sets: [["receipt_writer", "order_reader"]]`
  - `reason`: "... receipt_writer starts from a different state than in the passing run, so its passing output does not say what it would do here; {receipt_writer, order_reader} passes but is not confirmed minimal"
  - `trials`: the pair = `fixes`; `receipt_writer` alone and `order_reader` alone = `cannot_say`
- **Fix.** Put the sentence back in `prompts.py` (one line fixes both agents), or write the note's item list some other way. Sherlock never calls a model to find out, so it cannot test one agent alone. Proof: `python demo.py reset`, `sherlock test` gives `10 passed (of 10)`.

After each story: `python demo.py reset`, then `sherlock test` (10 pass): Sherlock compares a failed test with the latest passing run of that test, so without it the next story's "before" settings are this story's broken values. It keeps the recordings and the accepted answers (it re-writes `tests/inputs.jsonl` after resetting git, so `git status` shows that file as changed; that is expected).

## 5. Before the demo

1. Python 3.12 or 3.13, git, Sherlock installed. Make the project, then the venv, then install:
   `python demo.py init <folder>`, `cd <folder>`, make a venv, `pip install -e .` (README "Run it").
2. **Put the project's `.venv/bin` (Windows: `.venv\Scripts`) first on PATH.** An old `sherlock` or `sherlock-rec` in another folder lacks `--app-port` and the app will not start (from the e2e brief; I always ran with the venv first and did not reproduce the failure).
3. Ports: stand-ins 7501 (menu service) and 7502 (language model), change with `MENU_API_PORT` and `LLM_STUB_PORT`. `sherlock ui` is on 3000 (`--port` to change); it starts your app itself on a free port, so give it no `--langgraph-url`. All of these must be free. Nothing needs a key or the network.
4. Run `sherlock test` (expect `10 passed (of 10)`) then `sherlock accept`. First run 43 s here; later runs took 16 to 62 s depending on how busy the machine was (other jobs were running).
5. Do `python demo.py break settings`, `sherlock test` (4 fail), `python demo.py reset`, `sherlock test` (10 pass) once at your desk.
6. **Warm up the web app.** Start `sherlock ui`, connect the app, open Overview and Agents once: they are slow the first time (5 to 20 s, from the e2e brief, not timed by me). "Find the cause" appears a few seconds after a run page opens.
7. Timings to plan with (from the table above): break + `sherlock test` 15 to 60 s; Find the cause 5 to 16 s by API, up to 34 s in the web app; reset + `sherlock test` 17 to 41 s. Three stories fit in about 10 minutes, all five in 15.
8. Run `sherlock test` before opening a story in the web app, not while the web app's copy of the app is already running (see section 6).
9. If anything misbehaves: `python e2e.py <story>` runs the round trip in a temporary folder and tells you which step broke (a story takes 1 to 3 minutes).

## 6. Known issues and workarounds

| Issue | What you see | Workaround |
|---|---|---|
| The web app's copy of the app was running while `sherlock test` ran in the terminal | The Tests page shows the old passing run for Ayesha ("This test passes"); the new runs are missing (seen by agent D, not re-run by me) | Stop the app (quit `sherlock ui`, or `POST /api/app/stop`) before `sherlock test`; start it after (I did this for every story) |
| `sherlock ui --langgraph-url ...` | "Find the cause" fails: "no replay session on this cassette: start the server with `sherlock-rec run --replay ...` first" (D) | Run `sherlock ui` from the project folder with no `--langgraph-url` |
| A crashed `e2e.py` leaves an app running | It still holds ports 7501 and 7502; the next run's stand-in requests get 400 or stale answers (D) | Kill only your own leftover process (find it by its folder or port), then re-run |
| `GET /api/teams` while the app is stopped | 502 (mine). Only matters if you drive the API yourself | `POST /api/app/start` first, wait for `state: running` (3 to 6 s here) |
| Inspector "What changed in its setup" | Shows only the passing run's value (`delivery_fee passing run: 150`), not the failing 250 (D) | Click the step ("Show what changed") for `fee_charged 150 -> 250` |
| "Find the cause" button late | Appears several seconds after the run page opens (D) | Wait; do not click elsewhere |
| After a break, `git status` shows `tests/inputs.jsonl` changed | Accepted answers live in that file | By design; reset keeps them |
| Other known product bugs (Run button missing after setup, "app isn't answering" for 10 to 30 s after `sherlock test`, "flaky" label on agents whose output changed with settings) | From the e2e brief's list; (unverified) for this app | Wait 30 s after `sherlock test` before the web app; ignore "flaky" |

## 7. Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `python demo.py break ...` says "no longer contains the text this story edits" | A previous story is still applied | `python demo.py reset`, then break again |
| `python demo.py ...` says "Run this inside a project made by `init`" | You are in the repo's example folder | `cd` into the folder made by `python demo.py init` |
| `init` says folder is not empty | It will not overwrite | Choose a new folder |
| A test run hangs or errors | Port 7501/7502 taken, or a leftover app | Ctrl-C, close other copies of the app, `python demo.py reset`, `sherlock test` again |
| Every answer is wrong and prices look 100 times too big | `menu.json` is in paisa (outside story is applied) | `python demo.py reset` |
| Stand-in answers look stale or `sherlock test` gets 400 from the stand-ins | A leftover app from an earlier or crashed run still holds 7501/7502 (D saw this) | Free the ports (kill only your own leftover), or set `MENU_API_PORT`/`LLM_STUB_PORT` |
| "Find the cause" says no replay session | `sherlock ui` was given `--langgraph-url` | Restart `sherlock ui` from the project folder without it |
| Web app shows an old passing run | App was running during `sherlock test` | Stop the app, run `sherlock test`, start the app again |
| `sherlock-rec` or `--app-port` errors | Old install earlier on PATH | Put the venv's bin folder first on PATH |
| Web app will not open | Browser or port | `sherlock why <run id>` and `sherlock list` give the same answers in the terminal |
