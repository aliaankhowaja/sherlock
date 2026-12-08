# Loan assistant: find the agent that broke a loan decision

You ask a bank: "Can I get a car loan of PKR 2,500,000 over 5 years? I earn PKR 180,000 a month." A team of seven agents checks your pay, looks up your credit score, works out the monthly instalment, applies the bank's rules and writes you a pre-approval letter. Everyone knows how this goes. The app is the same team of agents that Sherlock debugs, just in a setting the audience has lived through.

In this example you break the team in six ways, one at a time, and ask Sherlock which agent is to blame. It works from recordings, offline: no model is called and no bank is contacted while it investigates.

Everything runs on your own machine. Stand-ins for the payroll system, the credit bureau and the language model are built in (ports 7401, 7402 and 7403), so there is no account, key or network call.

## The team

```
application_reader* -> income_verifier -> credit_score_lookup -> affordability_calculator -> policy_checker
  -> letter_writer* -> formatter
```

| Agent | Kind | What it does |
|---|---|---|
| `application_reader` | language model | Reads the request: amount, years, income, purpose |
| `income_verifier` | tool (payroll API) | The employer and monthly income on record |
| `credit_score_lookup` | tool (credit bureau API) | The credit score (300 to 850) and the debts the customer already pays |
| `affordability_calculator` | code | The monthly instalment at the bank's interest rate, and the debt-to-income ratio |
| `policy_checker` | code | Three rules: minimum score, maximum debt-to-income, maximum amount for the income |
| `letter_writer` | language model | The pre-approval or decline letter |
| `formatter` | code | The final answer, ending in one `AUDIT` line |

Each agent reads its settings from the run context (`config.yaml`, with a plain comment on every setting). `node-map.yaml` says which agent each setting belongs to.

`sherlock.yaml` holds four plain-text rules. The `AUDIT` line recomputes them from the facts in the answer and from the bank's written policy (`loan_assistant/policy.py`), so a rule can be a simple "contains":

```
AUDIT decision_ok=yes; debt_ok=yes; score_valid=yes; letter_ok=yes;
```

## The ten applicants

`tests/inputs.jsonl` has ten customers (Pakistani names, PKR). With the settings as shipped, six are pre-approved and four are declined for different reasons: a low score (Omar), too much debt (Sana, Maryam) and a loan too big for the income (Daniyal). The headline request above is Ayesha's: she is approved today, and she is the customer most of the stories turn around.

## Run it

You need Python 3.12 or 3.13, git, and Sherlock installed (`sherlock` and `sherlock-rec` must work in the terminal you use). From the Sherlock repository, installing the Python part into your environment is `pip install <path to sherlock>/python/sherlock`.

**Windows (PowerShell)**

```powershell
python demo.py init C:\demo\loans      # a copy with a short git history, so the stories have commits to blame
cd C:\demo\loans
uv venv --python 3.12 .venv
.\.venv\Scripts\Activate.ps1
uv pip install <path to sherlock>\python\sherlock     # first, so the next line does not look for it online
uv pip install -e .
```

**macOS (Terminal)**

```sh
python3 demo.py init ~/demo/loans
cd ~/demo/loans
python3.12 -m venv .venv
source .venv/bin/activate
pip install <path to sherlock>/python/sherlock
pip install -e .
```

Then, in that folder (the same on both):

```
sherlock test                  # starts the app, runs the ten tests under the recorder: all ten pass
sherlock accept                # keep today's ten answers as the expected ones
python demo.py stories         # the six stories
python demo.py break settings  # a real edit and a real commit, like a teammate would make
sherlock test                  # the same ten tests: some now fail
sherlock ui                    # open a failed test and choose "Find the cause"
python demo.py reset           # back to the good version (recordings and accepted answers are kept)
```

`sherlock why <run id>` gives the same answer in the terminal. The presenter's script, with what to say and what the panel should see, is in [`DEMO.md`](DEMO.md).

Ports: the stand-ins use 7401 (payroll), 7402 (bureau) and 7403 (language model). Change them with `PAYROLL_API_PORT`, `CREDIT_BUREAU_PORT` and `LLM_STUB_PORT`. Each is started inside the app's own process, and skipped if the port is already taken.

## The six stories

| Story | Real edit | Tests it breaks | What Sherlock says |
|---|---|---|---|
| `settings` | `config.yaml`: the State Bank raised its rate, interest 18% to 24% | Ayesha, Bilal | `affordability_calculator`, alone |
| `joint` | One commit, "Risk team: new lending policy": rate 18% to 23% and debt-to-income limit 40% to 35% | five (Ayesha, Bilal, Usman, Hamza, and Omar's decline gains a reason) | both together: `affordability_calculator` and `policy_checker` |
| `outside` | The bureau's stand-in data moves from 300-850 to 0-100 | all ten | `credit_score_lookup` (no setting changed, only the behaviour swap can say it) |
| `either` | Rate 18% to 20% and debt-to-income limit 40% to 37% | Ayesha, Bilal, Hamza | either one: `affordability_calculator` or `policy_checker` |
| `code-refactor` (optional extra) | A safety margin in the policy checker's code and a heavier debt count in the calculator's code | seven (everyone with debts) | declines to blame: names both, cannot test either alone |
| `cannot-tell` | The house-style prompt both language-model agents start from becomes "as short as possible" | all ten | cannot say |

Two of these need care, and the tests below measure what Sherlock does today:

- **`either`**: each change alone would still approve Ayesha; together they turn her down. So putting back either one fixes her answer, and Sherlock lists both as alternatives. (Two changes that each reject her on their own would instead need both put back.)
- **`joint`**: each of the two changes alone already turns Ayesha down, so putting back only one leaves her turned down; both must go back. The settings are read through the run context, so Sherlock can test each agent alone and the verdict is a clean "both needed".
- **`code-refactor` and `cannot-tell`**: the problem sits in two agents in a row. Putting back the second one alone starts it from a state that differs from the good run, which a replay cannot test honestly. Sherlock reports the pair that fixes the run, and abstains instead of claiming that neither alone is enough. In `cannot-tell` it also says that restoring the application reader alone leads to a question the language model was never recorded answering.

## Checks

```
python -m pytest              # the ten tests, in-process, with the shipped settings
python e2e.py                 # all six stories end to end, in a temporary copy that is deleted afterwards
python e2e.py settings joint  # just these
```

`e2e.py` is standard-library only and runs the same on Windows, macOS and Linux. It needs the example and Sherlock installed in the active environment. It uses `--operator auto` when the installed Sherlock has it, and otherwise tries the settings first and then the behaviour swap, which is what `auto` does.

## To use your own model or services

Set `LOAN_LLM_BASE_URL` (an OpenAI-compatible URL ending in `/v1`), `PAYROLL_API_URL` or `CREDIT_BUREAU_URL`; the matching stand-in is then not started. A real model may word letters differently, so the recorded runs, not the stand-in's answers, are what a diagnosis replays.

## Limits

- The stand-ins are deterministic and the data is made up.
- The stand-in language model follows a few of its instructions by keyword (the loan-amount sentence, "as short as possible", the tone). That is enough to make a prompt edit change a letter; it is not a model.
- The final answer does not show the instalment or the interest rate. Putting back one setting must give back exactly the accepted answer, and a shown instalment would still carry the other setting.
