# Presenter script: the loan assistant

About 12 minutes for three stories, 20 for all five (stories 1 to 5; the optional extra adds 3). Audience: professors who know what a bank loan is, not what a LangGraph is. Say "agent" for a step of the team, and "recording" for what Sherlock replays.

Labels on the web app (`Connect my app`, `Find the cause`) are the ones in the current build; check them once on the laptop you present from.

## Before the panel (10 minutes, at your desk)

1. Follow "Run it" in [`README.md`](README.md) up to `pip install -e .`.
2. `sherlock test`. Expect "10 passed". The first run is the slowest (about 30 seconds).
3. `sherlock accept`.
4. `python demo.py break settings`, `sherlock test` (2 fail), then `python demo.py reset`. This proves your machine can do the whole round trip. Close the terminal afterwards or keep it: reset leaves the recordings and the accepted answers.
5. Open VS Code on the project folder. Put the terminal at the bottom and `config.yaml` and `loan_assistant/nodes.py` in tabs.

If a step fails, run `python e2e.py settings` in a second terminal. It does the whole round trip in a temporary folder and tells you which step broke.

## Opening (2 minutes)

**Say.** "This is a bank's loan pre-approval assistant. A customer asks for a loan in a sentence. Seven agents work on it, one after another: one reads the request, one checks pay at the employer, one asks the credit bureau, one works out the monthly instalment, one applies the bank's rules, one writes the letter, one formats the answer. Today it works. Tomorrow someone changes something, a test fails, and the question is: which agent broke it?"

**Show.** `config.yaml`: "Every setting has a plain comment. The agents read them." Then `tests/inputs.jsonl`: "Ten customers."

**Type.** `sherlock test`

**Panel sees.** Ten tests, ten passes. Say: "Sherlock recorded every call each agent made. From now on it can replay a run without calling anything."

**Type.** `sherlock accept`. Say: "We keep today's answers as the right ones."

## Story 1: the interest rate (settings)

**Say.** "The State Bank raised the policy rate, so the bank's loan rate goes from 18 percent to 24."

**Type.** `python demo.py break settings`. The terminal prints the commit. Open `config.yaml`: the one-line change is there. Then `sherlock test`.

**Panel sees.** Two failures: Ayesha and Bilal, whose repayments only just fitted at 18 percent. The other eight are unchanged.

**Click.** `sherlock ui`, then "Connect my app" the first time. Open Ayesha's failed test and choose **Find the cause**.

**Panel sees.** One agent blamed: Affordability calculator, with the setting `interest_rate_percent: 24` against 18 in the passing run. Say: "Sherlock put the old rate back into that one agent and replayed the run offline. Ayesha was approved again."

**Fallback.** `sherlock why <run id>` in the terminal, or `python e2e.py settings`.

**Reset.** `python demo.py reset`

## Story 2: a new lending policy, two settings (joint)

**Say.** "The risk team issued a new lending policy in one commit: the interest rate goes to 23 percent and the debt-to-income limit to 35."

**Type.** `python demo.py break joint`, then `sherlock test`. `config.yaml` shows both lines.

**Panel sees.** Five failures: Ayesha, Bilal, Usman and Hamza are turned down, and Omar's decline gains a second reason. Say: "Either change alone is already enough to turn Ayesha down."

**Click.** `sherlock ui`, Ayesha's failed test, **Find the cause**.

**Panel sees.** Both Affordability calculator and Policy checker blamed together. Say: "Sherlock put back each setting on its own and Ayesha was still turned down. Only both together fix her. It proves that by replaying, not by guessing."

**Fallback.** `python e2e.py joint`.

**Reset.** `python demo.py reset`

## Story 3: the world outside changed (outside)

**Say.** "This one is not our code. The credit bureau switched its scores from a 300-to-850 scale to 0-to-100. Nobody touched our app."

**Type.** `python demo.py break outside`, then `sherlock test`. Open `loan_assistant/data/bureau.json`: "Ayesha's 720 is now 76."

**Panel sees.** All ten fail: every customer looks like a terrible credit risk.

**Click.** Ayesha's failed test, **Find the cause**.

**Panel sees.** Credit score lookup, and no setting is named, because no setting changed. Say: "Sherlock swapped in what that agent answered in the good run, and everything downstream came right. That is how it finds a cause in the outside world."

**Fallback.** `python e2e.py outside`.

**Reset.** `python demo.py reset`

## Story 4: either one is enough (either)

**Say.** "Two settings changed on the same day, made by two different people: the rate went to 20 percent, and the risk team lowered the debt-to-income limit to 37."

**Type.** `python demo.py break either`, then `sherlock test`. `config.yaml` shows both lines.

**Panel sees.** Three failures: Ayesha, Bilal, Hamza. Say: "Each change on its own would have been harmless. Together they tip these three over the line."

**Click.** Ayesha's failed test, **Find the cause**.

**Panel sees.** Two alternatives: put back the Affordability calculator's setting, or the Policy checker's, and Ayesha is approved again. Say: "Either one is enough to fix it. Sherlock tells you so rather than picking one."

**Fallback.** `python e2e.py either`.

**Reset.** `python demo.py reset`

## Story 5: the honest "I cannot tell" (cannot-tell)

**Say.** "Someone edited the house-style prompt that the language-model agents start from, to 'as short as possible'. The letters lost the amount."

**Type.** `python demo.py break cannot-tell`, then `sherlock test`. Open `loan_assistant/prompts.py`.

**Panel sees.** All ten fail. A letter now says "your car is pre-approved" with no amount.

**Click.** Ayesha's failed test, **Find the cause**.

**Panel sees.** Sherlock does not name one agent. It says it cannot tell, and why: restoring the letter writer alone would send the language model a question nobody recorded, and Sherlock never calls a model to find out. Say: "A tool that always has an answer is a tool you cannot trust. This one tells you where its evidence stops."

**Fallback.** `python e2e.py cannot-tell`. Expect "abstain".

**Reset.** `python demo.py reset`

## Optional extra: two code edits (code-refactor)

**Say.** "This time the changes are in code, not settings. The risk team tightened the debt-to-income rule in the policy checker, and a teammate made a related change in the calculator."

**Type.** `python demo.py break code-refactor`, then `sherlock test`. Open `loan_assistant/nodes.py` and show the two edits (`- 5` in the policy checker, `* 1.25` in the calculator). Seven tests fail.

**Click.** Ayesha's failed test, **Find the cause**.

**Panel sees.** Sherlock names Affordability calculator and Policy checker as the pair that fixes the run, but it does not blame them. Say this plainly: "It declines to blame, and that is deliberate. Code is not a setting, so Sherlock can only paste in what an agent said in the good run. To test the policy checker alone it would have to start it from the calculator's wrong answer, a situation the good run never had. It will not guess, so it shows what it can prove and stops."

**Fallback.** `python e2e.py code-refactor`. Expect "abstain" with both agents named.

**Reset.** `python demo.py reset`

## If something goes wrong on stage

- A test run hangs or errors: `Ctrl-C`, `python demo.py reset`, run `sherlock test` again.
- Port in use (7401 to 7403 are the stand-ins): close any other copy of the app, or set `PAYROLL_API_PORT`, `CREDIT_BUREAU_PORT`, `LLM_STUB_PORT`.
- The web app will not open: use `sherlock why <run id>` and `sherlock list` in the terminal. Same answers.
- Anything else: `python e2e.py <story>` runs the story end to end and prints the diagnosis.
