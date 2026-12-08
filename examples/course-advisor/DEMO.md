# Presenter script: course advisor

Total time: about 12 minutes for three stories, 20 for all six. Each `sherlock test` takes about half a minute on a laptop.
Run the stories in the order below; the first three are the ones to show a panel.

## Before the panel arrives (once, 5 minutes)

1. Follow "Run it" in `README.md` up to `sherlock test`. All 10 tests must show a tick.
2. `sherlock accept`. The ten plans are now the expected answers (`tests/inputs.jsonl` changes; that is fine).
3. In VS Code open the Source Control panel (Ctrl+Shift+G, or Cmd+Shift+G on macOS). You see the project's history: six commits.
4. Run `sherlock ui` once and leave the browser tab open on the project.
5. If Windows asks whether Python may use the network, choose Allow: it only talks to your own laptop.

## The opening (30 seconds)

**Say:** "This is a registration assistant that a university team could run. A student types what they want to study; fourteen
small programs, which we call agents, read the university's systems and return a plan with courses, times, fees and a
scholarship. Three of those agents are language models. When something goes wrong, fourteen things touched the answer and
nothing crashed. Sherlock finds which agent broke it, without calling any model or any university system: it replays what it
recorded."

**Show:** `config.yaml` (every agent's settings in plain words) and `sherlock.yaml` (the rules a good plan must follow, each
with a plain-English comment). Then run `sherlock test`: ten ticks.

## Story 1: a setting changed (`fees-v2-4`), about 3 minutes

**Say:** "The university is retiring the old version of its fees service. One engineer changes one line in our settings file."

**Type:** `python demo.py break fees-v2-4`. It prints one sentence of what changed.

**Click:** Source Control, the new top commit, `config.yaml`: the line `v2.3` became `v2.4`.

**Type:** `sherlock test`. Ten crosses.

**Say:** "Every bill is wrong and nothing crashed. Which of the fourteen agents?" **Click:** in the browser, open
`ayesha-ai-databases-se`, choose **Find the cause**.

**The panel sees:** Sherlock names one agent, `fee_calculator`. Say: "The new version quotes the price of one credit hour, our
agent still thinks it is the whole course, so each course costs a third of what it should. Sherlock put the old setting back
in a replay and the plan became correct again."

**If it goes wrong:** the web app can be skipped: `sherlock why ayesha-ai-databases-se` in the terminal gives the same answer. Reset with
`python demo.py reset`.

## Story 2: nothing in our code changed (`timetable-cancelled`), about 3 minutes

**Say:** "Now the harder case. Nobody on our team changed anything. The university's timetable system started returning a
section that was cancelled."

**Type:** `python demo.py reset`, then `python demo.py break timetable-cancelled`, then `sherlock test`.

**Click:** Source Control, the top commit: the message starts with "simulate:" and the change is in `course_advisor/stubs.py`,
the stand-in for the university's system. "In real life this edit would happen on the university's side, not ours."
Five tests fail (every student who asked for databases). Open `ayesha-ai-databases-se` and choose **Find the cause**.

**The panel sees:** Sherlock names `timetable`. Say: "There is no setting to put back here, so Sherlock does something
different: it puts back that one agent's answer from the run that passed, and checks that the plan becomes correct." It may
also list agents before `timetable` as possible fixes; say: "Those agents come before the timetable in the chain, so
re-running them re-asks the timetable. The agent whose answer actually changed is `timetable`."

**If it goes wrong:** `python demo.py reset` and run the story again.

## Story 3: Sherlock says "cannot say" (`upstream-moved`), about 3 minutes

**Say:** "A good tool must also know when not to guess. One release rewords the advisor's prompt and moves to the new
transcript service."

**Type:** `python demo.py reset`, `python demo.py break upstream-moved`, `sherlock test`. One cross: `sana-ai-databases`
(her transfer credits moved to another field, so a course looks blocked). Open it and choose **Find the cause**.

**The panel sees:** "Cannot say". Say: "Two things changed and both feed a language model. To check one change alone,
Sherlock would have to ask the model a question nobody ever recorded, and it never calls a model. So it stops rather than
guess." That honesty is the point of this story.

**If it goes wrong:** the result is the same wording in the terminal with `sherlock why sana-ai-databases`.

## More stories (optional)

- **`limits-joint`, two agents together (3 min).** One commit changes two settings (the old credit-limit table and "do not
  trim plans"). Only `omar-five-courses` fails: a student on probation is registered for 15 credits, the limit is 12. Sherlock
  names `credit_limit` and `plan_assembler` together. Say: "Fixing only one still leaves the plan wrong, so both are named."
- **`scholarship-cutoff`, a code change (3 min).** Five tests fail (students with a GPA between 3.0 and 3.5 get a scholarship
  they should not). The diff is in `course_advisor/nodes.py`. Sherlock names `scholarship`.
- **`friday-either`, either one is enough (3 min).** Two settings changed on different days: the June timetable draft and "pick
  the first section". Only `hamza-networks-no-friday` fails: he asked for no Friday classes and gets one. Sherlock names
  `section_picker` or `timetable`. Say: "Undoing either change is enough, so it shows both options."

## Closing (30 seconds)

**Say:** "Four kinds of cause: a setting, a code change, an outside system, and a case it honestly cannot decide. In every case
Sherlock worked from recordings, offline, and showed which agent to look at first."

## Always works

`python demo.py reset` returns the project to the last good commit and keeps your accepted answers. `python demo.py stories`
lists the stories. `python e2e.py` replays every story in a throwaway folder and prints what Sherlock named, so you can check
before the day that nothing changed.
