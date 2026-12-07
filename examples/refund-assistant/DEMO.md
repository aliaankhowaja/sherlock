# Presenter script

Audience: professors who are not software specialists. The whole talk is one picture: **a shop's refund request passes through seven helpers, one of them made a mistake, and Sherlock finds which one without asking anybody.**

## Before you start (once, 5 minutes)

1. Follow "Run it" in `README.md` up to and including `pip install -e .`, in a fresh copy made by `python demo.py init`.
2. Ports 7301, 7302, 7303 (the stand-in services) and 3000 (the web app) must be free. If a stale app holds them, close it.
3. Rehearse: `python e2e.py` in the example folder runs all five stories in a temporary copy and prints what Sherlock says. It takes a few minutes.
4. Open the project folder in VS Code with a terminal. Keep `config.yaml` open in one tab.

**Opening (30 seconds).** "I write to a shop: *my blender arrived broken, I want my money back.* Seven software helpers handle it: one reads my message, one looks up the order, one checks the shop's rules, one works out the money, one checks for fraud, one writes the reply, one assembles the answer. When the money is wrong, which helper broke? That is what Sherlock answers."

**Set the baseline.**

| | |
|---|---|
| Type | `sherlock test` |
| Say | "Ten customers write in. Ten correct answers." |
| Click | Optional: `sherlock ui`, then "Connect my app". It finds the ten customers, runs them, and shows the seven helpers as a chain. |
| Panel sees | Ten green results. |
| Type | `sherlock accept` |
| Say | "I keep these ten answers as what correct looks like." |

After each story below, type `python demo.py reset` to undo the edit before the next one.

Finding the cause, every time: in the terminal, copy the thread id of a red test from the `sherlock test` output and type `sherlock why <thread id>`. In the web app, open the red test and click **Find the cause**.

## Story 1: a setting changed (`settings`)

| | |
|---|---|
| Say | "Finance decides to keep 25% of the price, not 10%, when a customer simply changed their mind." |
| Type | `python demo.py break settings`, then `sherlock test` |
| Panel sees | Three red: Bilal, Omar, Usman. Everyone else is still green (a broken blender is the shop's fault, so no fee). Open `config.yaml` to show the one changed line. |
| Type | `sherlock why <Bilal's thread id>` (or **Find the cause**) |
| Panel sees | One agent: `refund_calculator`, with the setting `restocking_fee_percent` 25 against 10. |
| Say | "It put the old setting back for that one helper, replayed the recording, and the answer became right. It never called anything live." |
| Fallback | If the web app misbehaves, use the terminal. If `why` says nothing useful, `python e2e.py settings` shows the expected answer. |

## Story 2 (optional extra): code changed in two places (`code`)

This is the one story where Sherlock is not fully sure, and that is the point to make. Skip it if time is short; story 4 is the clean "both together" story.

| | |
|---|---|
| Say | "A developer follows a marketplace rule: 14-day returns, and only 80% back after the first week. They edit the rules helper and the money helper." |
| Type | `python demo.py break code`, then `sherlock test` |
| Panel sees | Four red: Bilal, Hina, Omar, Hamza. `git log` shows the commit; the diff touches `policy_checker` and `refund_calculator` in `nodes.py`. |
| Type | `sherlock why` on Bilal, then on Omar |
| Panel sees | Bilal: `refund_calculator` alone (he is inside 14 days, only the money rule hurts him). Omar: `policy_checker` and `refund_calculator` together, marked as **not proven minimal**. |
| Say | "No setting changed, only code, so Sherlock used the other method: it takes what each helper answered in the good run and drops it in. For Omar it needs both helpers fixed. It is honest that it could not test the money helper alone, because the rules helper's wrong answer feeds into it." |
| Fallback | If asked why not "proven": a helper can only be swapped when it starts from exactly the same inputs as in the good run, and the second helper does not. |

## Story 3: the outside world changed (`outside`)

| | |
|---|---|
| Say | "Not our code, not our settings. The shop's orders system is upgraded and now reports prices in paisa, hundredths of a rupee." |
| Type | `python demo.py break outside`, then `sherlock test` |
| Panel sees | All ten red. `git diff HEAD~1` shows one line in `refund_assistant/stubs.py` (`PRICE_UNIT`), the stand-in for the orders system. |
| Type | `sherlock why <any thread id>` |
| Panel sees | One agent: `order_lookup`. |
| Say | "Nothing in our settings differed between the good and the bad run, so there was nothing to put back. Sherlock swapped in what the orders system had said in the good run, and everything became right. The first helper that touched the outside world is the one to blame." |
| Fallback | If it takes long, say that the recording is being replayed offline, and show `sherlock list`. |

## Story 4: a new policy changes two things at once (`new-policy`)

| | |
|---|---|
| Say | "Two teams each tighten one thing: support shortens returns to 21 days, risk lowers the fraud limit to 15. Either change alone is enough to ruin Omar's refund." |
| Type | `python demo.py break new-policy`, then `sherlock test` |
| Panel sees | Three red: Hina, Omar, Hamza. |
| Type | `sherlock why` on Hina, then on Omar |
| Panel sees | Hina: `fraud_check` only. Omar: `fraud_check` and `policy_checker` together. |
| Say | "Hina only suffers from the fraud limit, so one fix is enough. Omar suffers from both, so fixing just one does not help him. Sherlock tried each one alone first, saw that neither fixed Omar, and only then named the pair. Either change alone was enough to break him, so both have to be put back." |
| Fallback | Open `config.yaml` and point at the two changed numbers. |

## Story 5: when Sherlock must say "I cannot tell" (`cant-tell`)

| | |
|---|---|
| Say | "Customer care makes replies formal and tells the writer not to use customers' names." |
| Type | `python demo.py break cant-tell`, then `sherlock test` |
| Panel sees | All ten red: the replies no longer greet anyone by name. The diff shows a setting and a line of instructions changed. |
| Type | `sherlock why <any thread id>` |
| Panel sees | "Cannot say", with a reason: restoring the tone would need the writer's new instructions answered in a way nobody recorded. |
| Say | "This is the part I like. Sherlock does not guess. The language model was asked a question that was never recorded, and it will not call the model to find out. A tool that is honest about what it cannot prove is a tool you can trust." |
| Fallback | If it finds an agent instead of saying "cannot say", run `python e2e.py cant-tell` and tell the panel which version of Sherlock you have. |

## If something goes wrong

- A step hangs: press Ctrl-C, run `python demo.py reset`, then repeat from `sherlock test`.
- "Port in use": an old app is still running; close it (7301-7303 are the stand-in services).
- Out of time: skip stories 2 and 4. Stories 1, 3 and 5 show the three kinds of answer: one agent, one agent found by swapping, and "cannot say".
