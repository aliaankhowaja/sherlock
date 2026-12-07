# Presenter script: exam grader

Total time: about 12 minutes for three stories, 20 for all six. Each `sherlock test` takes about half a minute on a laptop.
Run the stories in the order below; the first three are the ones to show a panel.

## Before the panel arrives (once, 5 minutes)

1. Follow "Run it" in `README.md` up to `sherlock test`. All 8 tests must show a tick.
2. `sherlock accept`. The eight reports are now the expected answers (`tests/inputs.jsonl` changes; that is fine).
3. In VS Code open the Source Control panel (Ctrl+Shift+G, or Cmd+Shift+G on macOS). You see the project's history: six commits.
4. Run `sherlock ui` once and leave the browser tab open on the project.
5. If Windows asks whether Python may use the network, choose Allow: it only talks to your own laptop.

## The opening (30 seconds)

**Say:** "This is an exam marker a course team could run. A student's answer booklet goes in; eleven small programs, which we
call agents, read it, run the code questions, grade the written answers, check for copying, apply the late penalty and write
feedback. Three of them are language models. If a student says 'my total is wrong', eleven things touched her exam and
nothing crashed. Sherlock finds which agent changed the mark, without calling any model or service: it replays what it
recorded."

**Show:** `config.yaml` (every agent's settings in plain words) and `sherlock.yaml` (the rules a good report must follow,
each with a plain-English comment). Then run `sherlock test`: eight ticks.

## Story 1: a setting changed (`strict-grader`), about 3 minutes

**Say:** "The course lead asks for stricter grading of the written answers. One engineer changes one line in the settings
file."

**Type:** `python demo.py break strict-grader`. It prints one sentence of what changed.

**Click:** Source Control, the new top commit, `config.yaml`: `fair` became `strict`.

**Type:** `sherlock test`. Two students are now marked differently.

**Say:** "Marks changed and nothing crashed. Which of the eleven agents?" **Click:** in the browser, open
`eli-no-examples` (a student who answered correctly but gave no example), choose **Find the cause**.

**The panel sees:** Sherlock names one agent, `answer_grader`. Say: "Strict mode demands a concrete example for every point.
Sherlock put the old setting back in a replay and the report became correct again."

**If it goes wrong:** skip the web app: `sherlock why` in the terminal gives the same answer. Reset with `python demo.py reset`.

## Story 2: nothing in our code changed (`rubric-weights-changed`), about 3 minutes

**Say:** "Now the harder case. Nobody on our team changed anything. The course's rubric service started returning different
weights for the questions."

**Type:** `python demo.py reset`, then `python demo.py break rubric-weights-changed`, then `sherlock test`. All eight reports change, because every total depends on the weights.

**Click:** Source Control, the top commit: the message starts with "simulate:" and the change is in `exam_grader/stubs.py`, the
stand-in for the course's service. "In real life this edit happens on the service's side, not ours." Open
`alice-strong-on-time` and choose **Find the cause**.

**The panel sees:** Sherlock names `rubric_reader`. Say: "There is no setting to put back, so Sherlock does something
different: it puts back that one agent's answer from the run that passed, and checks the report becomes correct."

**If it goes wrong:** `python demo.py reset` and run the story again.

## Story 3: Sherlock says "cannot say" (`feedback-and-plagiarism`), about 3 minutes

**Say:** "A good tool must also know when not to guess. Two settings changed: the plagiarism threshold was lowered, and the
feedback was made terse."

**Type:** `python demo.py reset`, `python demo.py break feedback-and-plagiarism`, `sherlock test`. Every report changes (the feedback is terse now). Open `dana-honest-answers`
(an honest student now flagged for copying) and choose **Find the cause**.

**The panel sees:** "Cannot say". Say: "Both changes alter what the feedback model is asked. To check one change alone,
Sherlock would have to ask the model a question nobody ever recorded, and it never calls a model. So it stops rather than
guess." That honesty is the point of this story.

**If it goes wrong:** the same wording appears in the terminal with `sherlock why`.

## More stories (optional)

- **`weights-and-late`, two agents together (3 min).** One commit changes two settings: last year's question weights and a
  harsher late-penalty policy. Open `bilal-three-days-late`. Sherlock names `late_penalty` and `rubric_reader` together. Say:
  "Fixing only one still leaves the total wrong, so both are named."
- **`late-cap-removed`, a code change (3 min).** The diff is in `exam_grader/graph.py`: the 25% cap on the late penalty is
  gone. Open `gus-ten-days-late-blank-answers` (ten days late: he now loses half the marks). Sherlock names `late_penalty`.
- **`slow-sandbox`, two changes, one culprit (3 min).** Two settings changed on one day: a 1-second sandbox timeout and
  all-or-nothing code scoring. Open `carol-slow-fibonacci` (correct but slow code loses marks). Sherlock names only
  `code_runner`. Say: "The second change looked just as suspicious, but Sherlock shows it did no harm on its own."

## Closing (30 seconds)

**Say:** "Four kinds of cause: a setting, a code change, an outside service, and a case it honestly cannot decide. In every case
Sherlock worked from recordings, offline, and showed which agent to look at first."

## Always works

`python demo.py reset` returns the project to the last good commit and keeps your accepted answers. `python demo.py stories`
lists the stories. `python e2e.py` replays every story in a throwaway folder and prints what Sherlock named, so you can check
before the day that nothing changed.
