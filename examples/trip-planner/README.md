# Trip planner: find the agent that broke a budget decision

You message a travel desk: "Plan a 2-day trip to Murree for 4 people from Islamabad. My budget is PKR 27,900." A team of ten agents reads the request, checks the weather, works out the bus, the hotel and the food, adds it all up and says one thing: **does the trip fit your budget, yes or no?** Nobody needs to know what an agent is to check that answer: it is a sum on the back of a napkin.

This is the biggest of the easy examples. It has the shape of a real agent system: a router that sends each trip down one of three branches, agents that run side by side and then join, three outside services, and a review step before the final note. It is still small enough to follow in a minute.

In this example you break the team in seven ways, one at a time, and ask Sherlock which agent is to blame. It works from recordings, offline: no model is called and no service is contacted while it investigates.

Everything runs on your own machine. Stand-ins for the weather, transport and hotel services and the language model are built in (ports 7601 to 7604), so there is no account, key or network call.

## The team

```
request_reader* -> weather_check -> trip_router -+-> day:       transport_finder, food_estimator
                                                 +-> overnight: transport_finder, hotel_finder, food_estimator
                                                 +-> long:      transport_finder, hotel_finder, food_estimator, activity_finder
                  (the agents of a branch run side by side) -> budget_planner -> plan_checker -> plan_writer*
```

| Agent | Kind | One line |
|---|---|---|
| `request_reader` | language model | Reads the message: who, where to and from, how many people, how many nights, the budget |
| `weather_check` | tool (weather service) | How likely is rain at the destination? |
| `trip_router` | code | Day trip, overnight trip or long trip (4 nights or more): decides which agents run next |
| `transport_finder` | tool (transport service) | The bus fare there and back, plus the fuel surcharge |
| `hotel_finder` | tool (hotel service) | The rooms and the hotel tax (overnight and long trips only) |
| `food_estimator` | code | Meals for everyone for every day |
| `activity_finder` | code | Sightseeing tickets (long trips only) |
| `budget_planner` | code | Adds it all up, takes off the group discount, adds the desk's service charge |
| `plan_checker` | code | The review: is it within budget, is rain coming, is a hotel booked? Gives the verdict |
| `plan_writer` | language model | A short note to the traveller, and the final answer |

Each agent reads its settings from the run context (`config.yaml`, with a plain comment on every setting). `node-map.yaml` says which agent each setting belongs to.

`sherlock.yaml` holds five plain-text rules. The last line of every answer is an `AUDIT` line, recomputed from the traveller's own words and from the desk's printed rate board (`trip_planner/policy.py`), so a rule can be a simple "contains":

```
AUDIT verdict_ok=yes; nights_ok=yes; prices_ok=yes; weather_ok=yes; letter_ok=yes;
```

## The fourteen trips

`tests/inputs.jsonl` has fourteen requests (Pakistani names, PKR): four day trips, six overnight trips and four long trips. With the settings as shipped, ten fit the budget and four do not (Sana, Omar, Kiran and Daniyal). Most budgets are comfortable. A few are tight on purpose, so a small change tips them over: Ayesha (PKR 117 to spare) is the trip most stories turn around.

## Run it

You need Python 3.12 or 3.13, git, and Sherlock installed (`sherlock` and `sherlock-rec`; see the repository's install instructions). No keys, no servers to start.

Windows (PowerShell) and macOS / Linux, from this folder:

```
python demo.py init ..\trip-demo         # macOS: ../trip-demo. A copy with a believable git history
cd ..\trip-demo
python -m venv .venv                     # macOS: python3 -m venv .venv
.venv\Scripts\activate                   # macOS: source .venv/bin/activate
pip install -e .                         # installs LangGraph and the app
sherlock test                            # fourteen tests: all pass
sherlock accept                          # keep today's answers as the right ones
python demo.py break settings            # a real edit and a real commit, like a teammate would make
sherlock test                            # the same fourteen tests: some now fail
sherlock ui                              # open a failed test and choose "Find the cause"
python demo.py reset                     # back to the good version (recordings and accepted answers are kept)
```

`sherlock why <run id>` gives the same answer in the terminal. The presenter's script, with what to say and what the panel should see, is in [`DEMO.md`](DEMO.md). `NOTES.md` is the sheet for the engineer who runs the demo.

Ports: the stand-ins use 7601 (weather), 7602 (transport), 7603 (hotels) and 7604 (language model). Change them with `WEATHER_API_PORT`, `TRANSPORT_API_PORT`, `HOTEL_API_PORT` and `LLM_STUB_PORT`. Each is started inside the app's own process, and skipped if the port is already taken.

## The seven stories

| Story | Real edit | Tests it breaks | What Sherlock says |
|---|---|---|---|
| `settings` | `config.yaml`: the hotel tax went up, 10% to 16% | three (Ayesha, Farhan, Imran) | `hotel_finder`, alone |
| `joint` | One commit: the group discount 10% to 5% and the fuel surcharge 5% to 10% | two (Ayesha, Noor) | both together: `budget_planner` and `transport_finder` |
| `either` | Meals PKR 1,500 to 1,550 a day and the service charge 5% to 6% | three (Ayesha, Farhan, Imran) | for Farhan, either one: `food_estimator` or `budget_planner` |
| `outside` | The transport service's stand-in data moves from one-way to return fares | all fourteen (every fare is doubled) | `transport_finder` (no setting changed, only the behaviour swap can say it) |
| `far-downstream` | `config.yaml`: the request reader counts a "2-day trip" as 2 nights, not 1 | three (Ayesha, Imran, Omar) | `request_reader`, the first agent, not the agents at the end where the wrong answer shows |
| `one-branch` | `config.yaml`: sightseeing tickets PKR 1,000 to 1,500 a day | three, all long trips (Usman, Maryam, Hina) | `activity_finder`, alone |
| `cannot-tell` | The house-style prompt both language-model agents start from becomes "as short as possible" | all fourteen | cannot say |

Notes on what the tests measure today:

- **`either`** (Farhan's trip): the food change alone costs his group PKR 315 and the service charge alone PKR 261; he had PKR 453 to spare. Together they cost 576. So putting back either one fixes his answer. Ayesha also fails in this story, but she needs both put back.
- **`joint`** (Ayesha): each change alone already costs more than her PKR 117 (1,543 for the discount, 189 for the fuel), so putting back only one leaves her over budget; both must go back.
- **`far-downstream`**: the cost only looks wrong at the end, and the last agents (`budget_planner`, `plan_checker`, `plan_writer`) all behave correctly on what they were given.
- **`one-branch`**: the day and overnight branches never run the activity finder, so only the long-trip tests change.
- **`cannot-tell`**: the problem sits in two agents (the request reader's wording and the note). Putting back the plan writer alone asks the model a question that was never recorded. Sherlock names the pair that fixes the run and says it cannot go further.

## Checks

```
python -m pytest              # the fourteen tests, in-process, with the shipped settings
python e2e.py                 # all seven stories end to end, in a temporary copy that is deleted afterwards
python e2e.py settings joint  # just these
```

`e2e.py` is standard-library only and runs the same on Windows, macOS and Linux. It needs the example and Sherlock installed in the active environment.

## To use your own model or services

Set `TRIP_LLM_BASE_URL` (an OpenAI-compatible URL ending in `/v1`), `WEATHER_API_URL`, `TRANSPORT_API_URL` or `HOTEL_API_URL`; the matching stand-in is then not started. A real model may word notes differently, so the recorded runs, not the stand-in's answers, are what a diagnosis replays.

## Limits

- The stand-ins are deterministic and the data is made up.
- The stand-in language model follows a few of its instructions by keyword (the "as short as possible" instruction, the tone, the nights rule). That is enough to make a prompt edit change a note; it is not a model.
- There is no revise loop (the checker never sends the plan back). Sherlock handles loops by run number, but no story here needs one.
- The final answer does not show the total. Putting back one setting must give back exactly the accepted answer, and a shown total would still carry the other setting. The total is visible in the app's steps (`budget_planner`).
