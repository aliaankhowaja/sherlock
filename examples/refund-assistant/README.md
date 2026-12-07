# Refund assistant: find the agent that got a refund wrong

## The story in one minute

You buy a blender online. It arrives broken. You write to the shop: "my blender arrived broken, I want my money back."

Behind that message a small team of software agents works through the request, one after another:

| # | Agent | What it does in plain words | Kind |
|---|---|---|---|
| 1 | `request_reader` | reads the message: which order, which item, what went wrong | language model |
| 2 | `order_lookup` | asks the shop's orders system for the order | outside service |
| 3 | `policy_checker` | is it within 30 days, and is this kind of item returnable? | plain code |
| 4 | `refund_calculator` | price, minus a restocking fee if you just changed your mind, plus shipping if the shop is at fault | plain code |
| 5 | `fraud_check` | asks a fraud-score service whether a person should look first | outside service |
| 6 | `reply_writer` | writes a polite reply | language model |
| 7 | `formatter` | assembles the answer and adds a line that re-checks it against the written policy | plain code |

Then one day a customer is refunded the wrong amount, or refused when they should not have been. Seven agents touched the request. Which one is to blame?

Sherlock answers that. It has recordings of a run that went right and a run that went wrong, replays the wrong one offline, puts one agent's good behaviour back at a time, and reports the smallest set of agents whose repair fixes the answer. When it cannot know, it says "cannot say".

Everything runs on your machine. The orders service, the fraud service and the language model are small stand-ins inside the app: no account, no key, no network.

## Ten customers

`tests/inputs.jsonl` holds ten customers (Ayesha's broken blender, Bilal's shoes that do not fit, Sana's laptop returned too late, and so on). With the settings in `config.yaml`, all ten get a correct answer. `sherlock.yaml` says what correct means, in plain text rules.

## Five stories

`python demo.py stories` lists them. `python demo.py break <story>` makes the edit and commits it, like a teammate would.

| Story | What changed | Tests it breaks | What Sherlock says |
|---|---|---|---|
| `settings` | Finance raised the restocking fee from 10% to 25% (`config.yaml`) | Bilal, Omar, Usman | `refund_calculator` |
| `code` (optional extra) | A code change shortens the return window and cuts the refund after a week | Bilal, Hina, Omar, Hamza | `refund_calculator` for Bilal; `policy_checker` and `refund_calculator` together for the others (named as a pair; Sherlock cannot test each alone, so it does not call the pair proven) |
| `outside` | The orders service starts reporting prices in paisa (`refund_assistant/stubs.py`) | all ten | `order_lookup` |
| `new-policy` | Two settings tightened in one commit: 21-day window and fraud threshold 15. Either one alone breaks Omar and Hamza | Hina, Omar, Hamza | `fraud_check` for Hina; `policy_checker` and `fraud_check` together, proven, for Omar and Hamza |
| `cant-tell` | Reply tone and instructions changed | all ten | cannot say |

`DEMO.md` is the presenter script. `python e2e.py` runs all five and checks these answers.

## Run it

You need Python 3.12 or 3.13 and `git`. Sherlock itself comes from the Sherlock repository: its Python package (`python/sherlock`, gives `sherlock-rec`) and its `sherlock` command (built by `make setup`, or point `SHERLOCK` at it).

**Windows (PowerShell)**

```powershell
python demo.py init $HOME\refunds-demo        # a fresh copy with a short git history
cd $HOME\refunds-demo
python -m venv .venv
.venv\Scripts\Activate.ps1
pip install <path-to-sherlock-repo>\python\sherlock
pip install -e .
```

**macOS**

```sh
python3 demo.py init ~/refunds-demo
cd ~/refunds-demo
python3 -m venv .venv
. .venv/bin/activate
pip install <path-to-sherlock-repo>/python/sherlock
pip install -e .
```

Then, in that folder (same on both):

```sh
sherlock test                    # run the ten customers: all pass
sherlock accept                  # keep these answers as the expected ones
python demo.py break settings    # a teammate changes something
sherlock test                    # some customers now fail
sherlock why <thread id of a failed run>     # which agent broke it?
sherlock ui                      # or look at it all in the browser: http://127.0.0.1:3000
python demo.py reset             # undo the edits, ready for the next story
```

`sherlock test`, `sherlock why` and `sherlock ui` start the app themselves and send `config.yaml` as the run's settings (`context_file` in `sherlock.yaml`). Nothing else needs to be running.

## How the example is built

- Every setting an agent reads is a field of `Context` in `refund_assistant/state.py`; the values are in `config.yaml`, with a comment naming the agent. `checks/node-map.yaml` repeats that mapping for Sherlock. A wrong setting is a broken agent, and Sherlock can put the right one back.
- `refund_assistant/stubs.py` starts the orders service (port 7301), the fraud service (7302) and the model stand-in (7303) inside the app when the graph loads, if those ports are free. Change them with `ORDERS_API_PORT`, `FRAUD_API_PORT`, `LLM_STUB_PORT`. Set `ORDERS_API_URL`, `FRAUD_API_URL` or `REFUND_LLM_BASE_URL` (ending in `/v1`) to use real services.
- The reply writer never states money. The amounts come from the calculator and are printed under the reply, so a wrong amount points at the calculator, not at a language model.
- `python -m pytest` checks all ten customers in one process, without Sherlock running.

## Limits

- Putting a setting back works through the run settings. For a code change or an outside service that changed, Sherlock swaps in what each agent returned in the good run instead.
- The stand-ins are deterministic and the data is made up.
