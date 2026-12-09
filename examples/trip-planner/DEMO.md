# Presenter script: the trip-planner assistant

About 12 minutes for four stories, 20 for all seven. Audience: professors who have planned a trip with friends, not people who know what a LangGraph is. Say "agent" for a step of the team, and "recording" for what Sherlock replays. Every answer is "FITS BUDGET" or "OVER BUDGET", so the panel can check it with a pencil. The engineer's sheet for this demo is [`NOTES.md`](NOTES.md).

Labels on the web app (`Connect my app`, `Find the cause`) are the ones in the current build; check them once on the laptop you present from.

## Before the panel (10 minutes, at your desk)

1. Follow "Run it" in [`README.md`](README.md) up to `pip install -e .`.
2. `sherlock test`. Expect "14 passed". The first run is the slowest.
3. `sherlock accept`.
4. `python demo.py break settings`, `sherlock test` (3 fail), then `python demo.py reset`. This proves your machine can do the whole round trip. Reset leaves the recordings and the accepted answers.
5. Open VS Code on the project folder. Put the terminal at the bottom and `config.yaml` and `trip_planner/nodes.py` in tabs.

If a step fails, run `python e2e.py settings` in a second terminal. It does the whole round trip in a temporary folder and tells you which step broke.

## Opening (3 minutes)

**Say.** "This is a travel desk's trip planner. You send a sentence: where you want to go, with how many people, for how long, and your budget. Ten agents work on it. One reads the message. One checks the weather. A router decides if it is a day trip, a night or two away, or a long trip, and sends it down the right branch. On that branch, several agents work side by side: the bus fare, the hotel, the food, and for long trips the sightseeing tickets. Then one adds it up, one reviews the plan, and one writes the note. Today it works. Tomorrow someone changes something, a test fails, and the question is: which agent broke it?"

**Show.** `config.yaml`: "Eleven settings, each with a plain comment. The agents read them." Then `tests/inputs.jsonl`: "Fourteen trips: four day trips, six overnight, four long." Point at Ayesha's: a 2-day trip to Murree for 4 people from Islamabad, PKR 27,900.

**Say (the napkin sum).** "Two days is one night. The bus there and back is 500 each way for each of four people: 4,000, plus 5 percent fuel: 4,200. Two rooms at 6,000 for the night, plus 10 percent tax: 13,200. Food, 4 people, 2 days at 1,500: 12,000. That is 29,400. Groups of four get 10 percent off: 26,460. The desk adds 5 percent: 27,783. The budget is 27,900. Fits, by 117 rupees."

**Type.** `sherlock test`

**Panel sees.** Fourteen tests, fourteen passes. Say: "Sherlock recorded every call each agent made, including the weather, transport and hotel services. From now on it can replay a run without calling anything."

**Type.** `sherlock accept`. Say: "We keep today's answers as the right ones."

## Story 1: the hotel tax went up (settings)

**Say.** "The government raised the hotel tax. The setting goes from 10 percent to 16."

**Type.** `python demo.py break settings`. Open `config.yaml`: the one-line change. Then `sherlock test`.

**Panel sees.** Three failures: Ayesha, Farhan and Imran, overnight trips that fitted by a small margin. They now read "OVER BUDGET". The four day trips and the long trips are unchanged: they do not book a hotel, or have room to spare. Redo Ayesha's sum on the board: the hotel is now 13,920, and the total 28,463, over her 27,900.

**Click.** `sherlock ui`, then "Connect my app" the first time. Open Ayesha's failed test and choose **Find the cause**.

**Panel sees.** "Hotel finder caused this. Putting back its settings fixes the answer." Click the Hotel finder box: the setting `hotel_tax_percent` was 10 in the passing run. Say: "Sherlock put the old tax back into that one agent and replayed the run offline. Ayesha fitted again."

**Fallback.** `sherlock why <run id>`, or `python e2e.py settings`.

**Reset.** `python demo.py reset`, then `sherlock test` once (14 pass), so the next story compares against a clean passing run.

## Story 2: the promotion shrank, two settings (joint)

**Say.** "In one commit the agency halved its group discount, from 10 percent to 5, and raised the fuel surcharge from 5 to 10."

**Type.** `python demo.py break joint`, then `sherlock test`. `config.yaml` shows both lines.

**Panel sees.** Two failures: Ayesha and Noor, both big groups. Say: "Either change alone is already enough to turn Ayesha down. The discount alone costs her 1,543 more, the fuel alone 189, and she had 117 to spare."

**Click.** Ayesha's failed test, **Find the cause**.

**Panel sees.** "Budget planner and Transport finder together caused this. Only putting back their settings fixes the answer." The experiments list shows both back (answer fixed), only the discount (still wrong), only the fuel (still wrong). Say: "Putting back one on its own is not enough. Only both together fix her."

**Fallback.** `python e2e.py joint`.

**Reset.** `python demo.py reset`, then `sherlock test` once (14 pass), so the next story compares against a clean passing run.

## Story 3: the world outside changed (outside)

**Say.** "This one is not our code or our settings. The transport service started quoting the fare there and back, instead of one way. Our agent still doubles the fare for the way back. Nobody touched our app."

**Type.** `python demo.py break outside`, then `sherlock test`. Open `trip_planner/data/fares.json`: "Islamabad to Murree was 500. Now it says 1,000, and the basis says 'return'."

**Panel sees.** All fourteen fail: every bus cost is doubled, and the audit says `prices_ok=no`.

**Click.** Ayesha's failed test, **Find the cause**.

**Panel sees.** "Transport finder caused this. Putting back what it returned in the passing run fixes the answer." No setting is named, because no setting changed. Say: "Sherlock swapped in what that agent answered in the good run, and everything after it came right. The hotel and the food agents ran at the same moment; they were fine."

**Fallback.** `python e2e.py outside`.

**Reset.** `python demo.py reset`, then `sherlock test` once (14 pass), so the next story compares against a clean passing run.

## Story 4: the mistake shows up at the end (far-downstream)

**Say.** "Someone changed how the first agent counts nights. Hotels bill by the night and customers say 'days', so a 2-day trip is now 2 nights, not 1."

**Type.** `python demo.py break far-downstream`, then `sherlock test`.

**Panel sees.** Three failures: the trips asked for in days (Ayesha, Imran, Omar). The note says "2 nights" where the traveller asked for two days, and the audit says `nights_ok=no`. Ayesha now reads "OVER BUDGET". Say: "The budget planner added correctly, the checker checked correctly, the writer wrote correctly. They all worked from a wrong count that was made at the very start."

**Click.** Ayesha's failed test, **Find the cause**.

**Panel sees.** "Request reader caused this." Say: "Sherlock did not stop at the agent where the answer looks wrong. It put the first agent's setting back and the whole run came right."

**Fallback.** `python e2e.py far-downstream`.

**Reset.** `python demo.py reset`, then `sherlock test` once (14 pass), so the next story compares against a clean passing run.

## Story 5: only one kind of trip is hurt (one-branch)

**Say.** "The sightseeing tickets cost more now, 1,500 a day instead of 1,000. Only long trips book sightseeing."

**Type.** `python demo.py break one-branch`, then `sherlock test`.

**Panel sees.** Three failures, all long trips: Usman, Maryam and Hina. Say: "Eleven trips are untouched, because the day branch and the overnight branch never run that agent."

**Click.** Usman's failed test, **Find the cause**.

**Panel sees.** "Activity finder caused this."

**Fallback.** `python e2e.py one-branch`.

**Reset.** `python demo.py reset`, then `sherlock test` once (14 pass), so the next story compares against a clean passing run.

## Story 6: either one is enough (either)

**Say.** "Two small settings changed on the same day by two people: meals went from 1,500 to 1,550 a day, and the desk's service charge from 5 to 6 percent."

**Type.** `python demo.py break either`, then `sherlock test`. `config.yaml` shows both lines.

**Panel sees.** Three failures: Ayesha, Farhan and Imran. Say: "Each change on its own is harmless for Farhan: 315 more, or 261 more, and he had 453 to spare. Together they cost 576."

**Click.** Farhan's failed test, **Find the cause**.

**Panel sees.** "Food estimator or Budget planner caused this. Putting back either one's settings fixes the answer." Say: "Either one is enough. Sherlock tells you so rather than picking one."

**Fallback.** `python e2e.py either`.

**Reset.** `python demo.py reset`, then `sherlock test` once (14 pass), so the next story compares against a clean passing run.

## Story 7: the honest "I cannot tell" (cannot-tell)

**Say.** "Someone edited the house-style prompt that the two language-model agents start from, to 'as short as possible'. The note lost the trip details."

**Type.** `python demo.py break cannot-tell`, then `sherlock test`. Open `trip_planner/prompts.py`.

**Panel sees.** All fourteen fail. A note now says "fits your budget" with no trip details, and the audit says `letter_ok=no`.

**Click.** Ayesha's failed test, **Find the cause**.

**Panel sees.** "Can't tell which agent caused this." Sherlock does not name one agent. The banner says a replay needed a call that was never recorded, so one fix alone cannot be tested, and names the pair that fixes it together. Say: "A tool that always has an answer is a tool you cannot trust. This one tells you where its evidence stops."

**Fallback.** `python e2e.py cannot-tell`. Expect "abstain".

**Reset.** `python demo.py reset`, then `sherlock test` once (14 pass), so the next story compares against a clean passing run.

## If something goes wrong on stage

- A test run hangs or errors: `Ctrl-C`, `python demo.py reset`, run `sherlock test` again.
- Port in use (7601 to 7604 are the stand-ins): close any other copy of the app, or set `WEATHER_API_PORT`, `TRANSPORT_API_PORT`, `HOTEL_API_PORT`, `LLM_STUB_PORT`.
- The web app will not open: use `sherlock why <run id>` and `sherlock list` in the terminal. Same answers.
- Anything else: `python e2e.py <story>` runs the story end to end and prints the diagnosis.
