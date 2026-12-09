# Presenter script: the clinic-booking assistant

About 15 minutes for four stories, 25 for all seven. Audience: professors who have booked a doctor, not people who know what a LangGraph is. Say "agent" for a step of the team, and "recording" for what Sherlock replays. Every answer is "BOOKED: Dr ..., day time, you pay PKR n" or "NO SLOT THIS WEEK", so the panel can check it with a pencil. The team only books: it gives no medical advice.

Labels on the web app (`Connect my app`, `Find the cause`) are the ones in the current build; check them once on the laptop you present from.

## Before the panel (15 minutes, at your desk)

1. Follow "Run it" in [`README.md`](README.md) up to `pip install -e .`.
2. `sherlock test`. Expect "14 passed". The first run is the slowest (about two minutes for fourteen tests).
3. `sherlock accept`.
4. `python demo.py break settings`, `sherlock test` (3 fail), then `python demo.py reset` and `sherlock test` again. This proves your machine can do the whole round trip. Reset leaves the recordings and the accepted answers.
5. `sherlock ui`, open Overview and Agents once (they are slow the first time), then keep the tab open.
6. Open VS Code on the project folder. Put the terminal at the bottom and `config.yaml` and `clinic_booking/nodes.py` in tabs.

If a step fails, run `python e2e.py settings` in a second terminal. It does the whole round trip in a temporary folder and tells you which step broke.

## Opening (3 minutes)

**Say.** "This is a clinic's booking assistant. A patient writes a sentence: who is ill, with what, for how long, and which insurance. Eleven agents work on it. One reads the message. A router decides: children, general or skin. Each department has its own desk with its own rules. Then two lanes run side by side: one finds the doctors' free slots, the other asks the insurer how much it pays. One picks the earliest slot, the other works out the fee. A reviewer checks the draft and one agent writes the note. Today it works. Tomorrow someone changes something, a test fails, and the question is: which agent broke it?"

**Show.** `config.yaml`: "Fourteen settings, each with a plain comment. The agents read them." Then `tests/inputs.jsonl`: "Fourteen patients." Point at Hina's: a six-year-old with a fever for four days, Jubilee Silver.

**Say (the napkin sum).** "Children's consultation: 1,500, and children get 10 percent off: 1,350. Jubilee Silver pays 60 percent, so she pays 40 percent: 540. Add 5 percent tax: 567. The clinic quotes round amounts, to the nearest 50: 550. Four days counts as urgent, so she may take the reserved slot: Monday 11:30 with Dr Sana Malik."

**Type.** `sherlock test`

**Panel sees.** Fourteen tests, fourteen passes: "BOOKED: Dr Sana Malik, Monday 11:30, you pay PKR 550". Say: "Sherlock recorded every call each agent made. From now on it can replay a run without calling anything."

**Type.** `sherlock accept`. Say: "We keep today's answers as the right ones."

## Story 1: the insurers' contract changed (settings)

**Say.** "The insurers signed a new contract: they pay at most 75 percent of a fee, so the clinic lowered the most it counts from 80 to 75."

**Type.** `python demo.py break settings`. Open `config.yaml`: the one-line change is there. Then `sherlock test`.

**Panel sees.** Three failures: Junaid, Rubina and Zainab, the three patients on the Jubilee Gold plan (80 percent). Junaid's fee goes from PKR 300 to PKR 350. The other eleven are unchanged.

**Click.** `sherlock ui`, then "Connect my app" the first time. Open Junaid's failed test and choose **Find the cause**.

**Panel sees.** "Insurance checker caused this. Putting back its settings fixes the answer." Click the Insurance checker box: `coverage_cap_percent` was 80 in the passing run.

**Fallback.** `sherlock why <run id>` in the terminal, or `python e2e.py settings`.

**Reset.** `python demo.py reset`, then `sherlock test` once (14 pass). Sherlock compares a failed run with the latest passing run of the same test, so that run must come from the good version.

## Story 2: the budget update, two settings (joint)

**Say.** "One budget update changed two things at once: the children's discount was halved, from 10 to 5 percent, and the sales tax went from 5 to 7."

**Type.** `python demo.py break joint`, then `sherlock test`. `config.yaml` shows both lines.

**Panel sees.** Eight failures, across all three branches (Hina, Omer, Sadia, Mehwish, Farhan, Rubina, Asad, Noor). Say: "Hina pays 600 instead of 550. Either change alone already makes her fee wrong."

**Click.** Hina's failed test, **Find the cause**.

**Panel sees.** "Children's desk and Fee calculator caused this together." Putting back only one still leaves her fee wrong; Sherlock tests the combinations and says so.

**Fallback.** `python e2e.py joint`.

**Reset.** `python demo.py reset`, then `sherlock test` once (14 pass). Sherlock compares a failed run with the latest passing run of the same test, so that run must come from the good version.

## Story 3: the world outside changed (outside)

**Say.** "This one is not our code or our settings. The insurer's service started answering with a fraction, 0.6, instead of a percent, 60. Nobody touched our app."

**Type.** `python demo.py break outside`, then `sherlock test`. Open `clinic_booking/data/insurers.json`: "Jubilee Silver was 60. Now it says 0.6."

**Panel sees.** Twelve failures: every insured patient who got a slot now pays almost the full fee (Hina PKR 1,400 instead of 550). Farhan (no insurance) and Hassan (no slot) still pass.

**Click.** Hina's failed test, **Find the cause**.

**Panel sees.** "Insurance checker caused this. Putting back what it returned in the passing run fixes the answer." No setting is named, because no setting changed. Say: "Sherlock swapped in what that agent answered in the good run, and everything after it came right. That is how it finds a cause in the outside world."

**Fallback.** `python e2e.py outside`.

**Reset.** `python demo.py reset`, then `sherlock test` once (14 pass). Sherlock compares a failed run with the latest passing run of the same test, so that run must come from the good version.

## Story 4: either one is enough (either)

**Say.** "Two small settings changed on the same day, by two different people: the children's discount went from 10 to 9 percent, and the sales tax from 5 to 6."

**Type.** `python demo.py break either`, then `sherlock test`. `config.yaml` shows both lines.

**Panel sees.** One failure: Hina. Say: "Each change on its own moves her bill by about 20 rupees, and the clinic rounds to the nearest 50, so nobody notices. Together they push her over the line: 600 instead of 550."

**Click.** Hina's failed test, **Find the cause**.

**Panel sees.** "Children's desk or Fee calculator caused this. Putting back either one's settings fixes the answer." Say: "Either one is enough to fix it. Sherlock tells you so rather than picking one."

**Fallback.** `python e2e.py either`.

**Reset.** `python demo.py reset`, then `sherlock test` once (14 pass). Sherlock compares a failed run with the latest passing run of the same test, so that run must come from the good version.

## Story 5: the honest "I cannot tell" (cannot-tell)

**Say.** "Someone edited the house-style prompt that the two language-model agents start from, to 'as short as possible'. The note to the patient lost what they asked for."

**Type.** `python demo.py break cannot-tell`, then `sherlock test`. Open `clinic_booking/prompts.py`.

**Panel sees.** All fourteen fail. The note no longer repeats the request, and the audit says `letter_ok=no`.

**Click.** Hina's failed test, **Find the cause**.

**Panel sees.** "Can't tell which agent caused this." Sherlock does not name one agent. It says that putting back the Confirmation writer and the Intake reader together fixes it, and that one fix alone cannot be tested, because that would send the language model a question nobody recorded. Say: "A tool that always has an answer is a tool you cannot trust. This one tells you where its evidence stops."

**Fallback.** `python e2e.py cannot-tell`. Expect "abstain".

**Reset.** `python demo.py reset`, then `sherlock test` once (14 pass). Sherlock compares a failed run with the latest passing run of the same test, so that run must come from the good version.

## Story 6: the cause is early, the symptom is at the end (far-downstream)

**Say.** "Too many patients were being marked urgent and taking the reserved slots, so a teammate changed the triage rule: a symptom is urgent after 5 days, not 3. That is the second agent. Nothing looks wrong there. The effect only shows at the very end, in the slot."

**Type.** `python demo.py break far-downstream`, then `sherlock test`. Open `config.yaml`.

**Panel sees.** Four failures: Hina, Junaid, Bilal and Zainab, the patients whose symptom lasted 3 or 4 days. They lose the reserved slot: Hina now gets Tuesday 10:00, not Monday 11:30. The department, the insurer and the fee are all still right.

**Click.** Hina's failed test, **Find the cause**.

**Panel sees.** "Triage router caused this." Say: "Several agents ran between the cause and the symptom. Sherlock did not blame the slot picker, where the wrong slot appears, but the triage router that made the patient non-urgent."

**Fallback.** `python e2e.py far-downstream`.

**Reset.** `python demo.py reset`, then `sherlock test` once (14 pass). Sherlock compares a failed run with the latest passing run of the same test, so that run must come from the good version.

## Story 7: one branch only (one-branch)

**Say.** "The skin doctors changed their days from Tuesday and Thursday to Wednesday and Thursday. Children and general patients are not affected."

**Type.** `python demo.py break one-branch`, then `sherlock test`. `config.yaml` shows the `skin_days` line.

**Panel sees.** Three failures, all skin patients: Zainab, Asad and Noor. The other eleven pass. Zainab's slot goes from Tuesday 09:00 (Dr Kamran Ali) to Wednesday 11:00.

**Click.** Zainab's failed test, **Find the cause**.

**Panel sees.** "Skin desk caused this." Say: "The router, the fee calculator and the slot picker handled many patients and are fine. Only the desk of the one department whose rules changed is named."

**Fallback.** `python e2e.py one-branch`.

**Reset.** `python demo.py reset`, then `sherlock test` once (14 pass). Sherlock compares a failed run with the latest passing run of the same test, so that run must come from the good version.

## If something goes wrong on stage

- A test run hangs or errors: `Ctrl-C`, `python demo.py reset`, run `sherlock test` again.
- Port in use (7701, 7702 and 7703 are the stand-ins): close any other copy of the app, or set `CLINIC_API_PORT`, `INSURER_API_PORT`, `LLM_STUB_PORT`.
- The web app will not open: use `sherlock why <run id>` and `sherlock list` in the terminal. Same answers.
- Anything else: `python e2e.py <story>` runs the story end to end and prints the diagnosis.
