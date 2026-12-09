# Presenter script: the lunch-order assistant

About 10 minutes for three stories, 15 for all five. Audience: professors who have paid for lunch, not people who know what a LangGraph is. Say "agent" for a step of the team, and "recording" for what Sherlock replays. Every answer is "card covers it" or "card does not cover it", so the panel can check it with a pencil.

Labels on the web app (`Connect my app`, `Find the cause`) are the ones in the current build; check them once on the laptop you present from.

## Before the panel (10 minutes, at your desk)

1. Follow "Run it" in [`README.md`](README.md) up to `pip install -e .`.
2. `sherlock test`. Expect "10 passed". The first run is the slowest (about 30 seconds).
3. `sherlock accept`.
4. `python demo.py break settings`, `sherlock test` (4 fail), then `python demo.py reset`. This proves your machine can do the whole round trip. Reset leaves the recordings and the accepted answers.
5. Open VS Code on the project folder. Put the terminal at the bottom and `config.yaml` and `lunch_order/nodes.py` in tabs.

If a step fails, run `python e2e.py settings` in a second terminal. It does the whole round trip in a temporary folder and tells you which step broke.

## Opening (2 minutes)

**Say.** "This is a cafe's lunch-card assistant. You send a sentence: what you want, and how much is on your card. Six agents work on it, one after another: one reads the message, one looks up the prices, one applies the lunch discount, one adds the rider's fee, one checks the card, one writes the note. Today it works. Tomorrow someone changes something, a test fails, and the question is: which agent broke it?"

**Show.** `config.yaml`: "Five settings, each with a plain comment. The agents read them." Then `tests/inputs.jsonl`: "Ten customers." Point at Ayesha's: two zinger burgers, a biryani, fries and a cola, delivered, PKR 1,800 on the card.

**Say (the napkin sum).** "Food is 450 plus 450 plus 600 plus 200 plus 100: 1,800. Over 1,500, so 10 percent off: 1,620. Under 2,000, so the rider charges 150: 1,770. She has 1,800. Covered, by 30 rupees."

**Type.** `sherlock test`

**Panel sees.** Ten tests, ten passes. Say: "Sherlock recorded every call each agent made. From now on it can replay a run without calling anything."

**Type.** `sherlock accept`. Say: "We keep today's answers as the right ones."

## Story 1: the riders raised their price (settings)

**Say.** "The riders raised their price, so the delivery fee goes from 150 to 250."

**Type.** `python demo.py break settings`. The terminal prints the commit. Open `config.yaml`: the one-line change is there. Then `sherlock test`.

**Panel sees.** Four failures: Ayesha, Bilal, Usman and Hamza, whose cards covered the order by less than 100 rupees. They now read "CARD DOES NOT COVER IT". The other six are unchanged. Redo Ayesha's sum on the board: 1,620 plus 250 is 1,870, over her 1,800.

**Click.** `sherlock ui`, then "Connect my app" the first time. Open Ayesha's failed test and choose **Find the cause**.

**Panel sees.** "Delivery fee caused this. Putting back its settings fixes the answer." Click the Delivery fee box: the setting `delivery_fee` was 150 in the passing run, and the step shows the fee charged going from 150 to 250 and the total from 1,770 to 1,870. Say: "Sherlock put the old fee back into that one agent and replayed the run offline. Ayesha's card covered it again."

**Fallback.** `sherlock why <run id>` in the terminal, or `python e2e.py settings`.

**Reset.** `python demo.py reset`, then `sherlock test` (10 pass) so the next story compares with a clean passing run.

## Story 2: the promotion ended, two settings (joint)

**Say.** "In one commit the promotion ended: the lunch discount goes from 10 percent to 5, and the delivery fee from 150 to 200."

**Type.** `python demo.py break joint`, then `sherlock test`. `config.yaml` shows both lines.

**Panel sees.** Three failures: Ayesha, Usman and Hamza. Say: "Either change alone is already enough to refuse Ayesha. The discount alone costs her 90 more, the fee alone 50 more, and she had 30 to spare."

**Click.** Ayesha's failed test, **Find the cause**.

**Panel sees.** "Discount applier and Delivery fee together caused this. Only putting back their settings fixes the answer." The experiments list shows three: both back (answer fixed), only the discount (still wrong), only the fee (still wrong). Say: "Sherlock put back each setting on its own and Ayesha was still refused. Only both together fix her. It proves that by replaying, not by guessing."

**Fallback.** `python e2e.py joint`.

**Reset.** `python demo.py reset`, then `sherlock test` (10 pass) so the next story compares with a clean passing run.

## Story 3: the world outside changed (outside)

**Say.** "This one is not our code or our settings. The cafe's menu service started quoting prices in paisa, a hundredth of a rupee, instead of rupees. Nobody touched our app."

**Type.** `python demo.py break outside`, then `sherlock test`. Open `lunch_order/data/menu.json`: "A zinger burger was 450. Now it says 45,000."

**Panel sees.** All ten fail: every order costs a hundred times too much, so even a cola is refused. In the answer, the audit line says `prices_ok=no`.

**Click.** Ayesha's failed test, **Find the cause**.

**Panel sees.** "Menu lookup caused this. Putting back what it returned in the passing run fixes the answer." No setting is named, because no setting changed. It takes about 30 seconds. Say: "Sherlock swapped in what that agent answered in the good run, and everything after it came right. That is how it finds a cause in the outside world."

**Fallback.** `python e2e.py outside`.

**Reset.** `python demo.py reset`, then `sherlock test` (10 pass) so the next story compares with a clean passing run.

## Story 4: either one is enough (either)

**Say.** "Two small settings changed on the same day, by two different people: the discount went from 10 percent to 9, and the delivery fee from 150 to 170."

**Type.** `python demo.py break either`, then `sherlock test`. `config.yaml` shows both lines.

**Panel sees.** Two failures: Ayesha and Hamza. Say: "Each change on its own is harmless: 18 rupees more, or 20 more, and Ayesha had 30 to spare. Together they cost 38 and tip her over."

**Click.** Ayesha's failed test, **Find the cause**.

**Panel sees.** "Discount applier or Delivery fee caused this. Putting back either one's settings fixes the answer." Three experiments, all marked "answer fixed": both, the discount alone, the fee alone. Say: "Either one is enough to fix it. Sherlock tells you so rather than picking one."

**Fallback.** `python e2e.py either`.

**Reset.** `python demo.py reset`, then `sherlock test` (10 pass) so the next story compares with a clean passing run.

## Story 5: the honest "I cannot tell" (cannot-tell)

**Say.** "Someone edited the house-style prompt that the two language-model agents start from, to 'as short as possible'. The note to the customer lost the list of what was ordered."

**Type.** `python demo.py break cannot-tell`, then `sherlock test`. Open `lunch_order/prompts.py`.

**Panel sees.** All ten fail. A note now says "covered by your card" with no list of items, and the audit says `letter_ok=no`.

**Click.** Ayesha's failed test, **Find the cause**.

**Panel sees.** "Can't tell which agent caused this." Sherlock does not name one agent (about 30 seconds to get there). The banner reads "A replay needed a call that was never recorded, so one fix alone cannot be tested. Putting back Receipt writer and Order reader together fixes it." In other words: restoring the receipt writer alone would send the language model a question nobody recorded, and Sherlock never calls a model to find out. Say: "A tool that always has an answer is a tool you cannot trust. This one tells you where its evidence stops."

**Fallback.** `python e2e.py cannot-tell`. Expect "abstain".

**Reset.** `python demo.py reset`, then `sherlock test` (10 pass) so the next story compares with a clean passing run.

## If something goes wrong on stage

- A test run hangs or errors: `Ctrl-C`, `python demo.py reset`, run `sherlock test` again.
- Port in use (7501 and 7502 are the stand-ins): close any other copy of the app, or set `MENU_API_PORT`, `LLM_STUB_PORT`.
- The web app will not open: use `sherlock why <run id>` and `sherlock list` in the terminal. Same answers.
- Anything else: `python e2e.py <story>` runs the story end to end and prints the diagnosis.
