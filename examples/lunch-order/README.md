# Lunch order: find the agent that broke a card decision

You message a cafe: "Please deliver 2 zinger burgers, 1 chicken biryani, 1 fries and 1 cola. My lunch card has PKR 1,800." A team of six agents reads the order, looks up the prices, applies the lunch discount, adds the rider's fee and says one thing: **does your card cover it, yes or no?** Nobody needs to know what an agent is to check that answer: it is a sum on the back of a napkin.

This is the simplest example in the folder. It is the one to show first to people who have never seen an agent team.

In this example you break the team in five ways, one at a time, and ask Sherlock which agent is to blame. It works from recordings, offline: no model is called and no cafe is contacted while it investigates.

Everything runs on your own machine. Stand-ins for the menu service and the language model are built in (ports 7501 and 7502), so there is no account, key or network call.

## Why this app

Three ideas were weighed, all everyday and all with a yes/no or a number as the answer.

| Idea | Why not (or why) |
|---|---|
| Library fine ("do I owe a fine?") | One lookup and one formula: too few places for two settings to interact. |
| Parcel delivery date ("will it arrive by Friday?") | Needs couriers, cut-off hours and warehouses; the panel has to learn the domain first. |
| **Lunch card ("does my card cover this order?")** | **Chosen.** Everyone has paid for lunch. The agents are one line each, the answer is a yes/no a person can check by hand, and the money rules (a discount, a delivery fee, free delivery above a line) have real thresholds, so every kind of story below has a natural cause. |

No bank words (instalment, debt-to-income, score scale), no regulations, no hidden state.

## The team

```
order_reader* -> menu_lookup -> discount_applier -> delivery_fee -> balance_checker -> receipt_writer*
```

| Agent | Kind | One line |
|---|---|---|
| `order_reader` | language model | Reads the message: what was ordered, delivery or pick-up, what is on the card |
| `menu_lookup` | tool (menu service) | The price of each item, from the cafe's menu |
| `discount_applier` | code | The lunch discount, when the food is big enough |
| `delivery_fee` | code | The rider's fee, unless the food is over the free-delivery line |
| `balance_checker` | code | Does the total fit on the card? |
| `receipt_writer` | language model | A short note to the customer, and the final answer |

Each agent reads its settings from the run context (`config.yaml`, with a plain comment on every setting). `node-map.yaml` says which agent each setting belongs to.

`sherlock.yaml` holds three plain-text rules. The last line of every answer is an `AUDIT` line, recomputed from the facts in the answer and from the cafe's printed menu and rules (`lunch_order/policy.py`), so a rule can be a simple "contains":

```
AUDIT verdict_ok=yes; prices_ok=yes; letter_ok=yes;
```

## The ten customers

`tests/inputs.jsonl` has ten orders (Pakistani names, PKR). With the settings as shipped, seven cards cover the order and three do not (Omar, Daniyal and Zara ordered more than their card holds). The headline order above is Ayesha's: her card covers it by PKR 30, so she is the customer most of the stories turn around.

## Run it

You need Python 3.12 or 3.13, git, and Sherlock installed (`sherlock` and `sherlock-rec`; see the repository's install instructions). No keys, no Bash, no servers to start.

Windows (PowerShell) and macOS / Linux, from this folder:

```
python demo.py init ..\lunch-demo        # macOS: ../lunch-demo. A copy with a believable git history
cd ..\lunch-demo
python -m venv .venv                     # macOS: python3 -m venv .venv
.venv\Scripts\activate                   # macOS: source .venv/bin/activate
pip install -e .                         # installs LangGraph and the app
sherlock test                            # ten tests: all pass
sherlock accept                          # keep today's answers as the right ones
python demo.py break settings            # a real edit and a real commit, like a teammate would make
sherlock test                            # the same ten tests: some now fail
sherlock ui                              # open a failed test and choose "Find the cause"
python demo.py reset                     # back to the good version (recordings and accepted answers are kept)
```

`sherlock why <run id>` gives the same answer in the terminal. The presenter's script, with what to say and what the panel should see, is in [`DEMO.md`](DEMO.md).

Ports: the stand-ins use 7501 (menu service) and 7502 (language model). Change them with `MENU_API_PORT` and `LLM_STUB_PORT`. Each is started inside the app's own process, and skipped if the port is already taken.

## The five stories

| Story | Real edit | Tests it breaks | What Sherlock says |
|---|---|---|---|
| `settings` | `config.yaml`: the riders raised their price, delivery fee PKR 150 to 250 | four (Ayesha, Bilal, Usman, Hamza) | `delivery_fee`, alone |
| `joint` | One commit: the lunch discount 10% to 5% and the delivery fee PKR 150 to 200 | three (Ayesha, Usman, Hamza) | both together: `discount_applier` and `delivery_fee` |
| `outside` | The menu service's stand-in data moves from rupees to paisa | all ten (every price is 100 times too high) | `menu_lookup` (no setting changed, only the behaviour swap can say it) |
| `either` | Discount 10% to 9% and delivery fee PKR 150 to 170 | two (Ayesha, Hamza) | either one: `discount_applier` or `delivery_fee` |
| `cannot-tell` | The house-style prompt both language-model agents start from becomes "as short as possible" | all ten | cannot say |

Notes on what the tests measure today:

- **`either`**: each change alone still leaves Ayesha's card enough (by PKR 30, and the changes cost her 18 and 20). Together they cost 38 and the card is short. So putting back either one fixes her answer, and Sherlock lists both as alternatives.
- **`joint`**: each change alone already costs Ayesha more than her PKR 30 (90 for the discount, 50 for the fee), so putting back only one leaves her refused; both must go back.
- **`cannot-tell`**: the problem sits in two agents (the order reader's wording and the note). Putting back the receipt writer alone asks the model a question that was never recorded. Sherlock names the pair that fixes the run and says it cannot go further.

## Checks

```
python -m pytest              # the ten tests, in-process, with the shipped settings
python e2e.py                 # all five stories end to end, in a temporary copy that is deleted afterwards
python e2e.py settings joint  # just these
```

`e2e.py` is standard-library only and runs the same on Windows, macOS and Linux. It needs the example and Sherlock installed in the active environment.

## To use your own model or service

Set `LUNCH_LLM_BASE_URL` (an OpenAI-compatible URL ending in `/v1`) or `MENU_API_URL`; the matching stand-in is then not started. A real model may word notes differently, so the recorded runs, not the stand-in's answers, are what a diagnosis replays.

## Limits

- The stand-ins are deterministic and the data is made up.
- The stand-in language model follows a few of its instructions by keyword (the "as short as possible" instruction, the tone). That is enough to make a prompt edit change a note; it is not a model.
- The final answer does not show the total. Putting back one setting must give back exactly the accepted answer, and a shown total would still carry the other setting. The total is visible in the app's steps (`delivery_fee`, `balance_checker`).
