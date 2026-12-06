> **Working note (tier 3). Not authoritative.** It is a plan, and it may be stale or wrong. Facts come from the code and from docs/eval.

# UX redesign: from demo wizard to product

**Status:** in progress on branch `ux-redesign` (started 2026-12-05). Nothing here is merged to `main`.

## Why

The web app is a proof-of-concept wizard: "Pick runs → Pipeline & replay → Diagnose → Verdict". A new user does not know what "pick runs" means. The answer is hidden behind a click on a graph node. The replay screen is an animated log stream.

Every tool our users already know (LangSmith, Langfuse, Phoenix, Braintrust, W&B Weave, Laminar, Opik) is organised the same way. The home screen is a list of runs, and each run has one page. That page shows the answer first and the details on demand.

What none of them do is prove which agent caused a failure, or show where a failed run first diverged from a passing one. Langfuse RFC #21023 and Phoenix issue #8852 ask for exactly that. That is our product. The UI must put it first.

## Screens

There is no wizard and no stepper.

1. **Runs (home, `/`)**
   - A list of runs with failures first.
   - Each row shows: status (failed / passed / crashed / not checked), the question (the run's input), what went wrong (the failed check, in one line), the blamed agents if diagnosed, and when it ran.
   - Filters: team, and failed / passed / all.
   - Clicking a row opens the run page.
   - Sherlock's own replay forks are hidden.
   - The empty state says how to record a run.
2. **Run page (`/runs/:id`)**, answer first, top to bottom:
   - **Header:** the team, when it ran, and the status. "Expected … / Got …" shows what the run actually output.
   - **Cause card:** a plain sentence. For example, "extract_refunds and agg_month both went wrong. If both had behaved as in the passing run, this run would pass. Either one alone is not enough." Alternatives read "Either A or B alone is enough to fix it." Below the sentence: "Proven by N replays · compared with the passing run from <time>".
     - If the run is not diagnosed, the card shows one button, "Find the cause". The passing run is picked automatically, with a "change" link.
     - If Sherlock cannot say, the card shows the reason in one sentence.
   - **One card per blamed agent:** its kind, and whether its input matched the passing run. Then only the fields whose output differs, as "passing run → this run". Full input and output sit behind a toggle.
   - **Tabs:**
     - *Pipeline*: the graph, fitted on open, with blamed agents marked. Other nodes stay readable.
     - *Steps*: every step in order with time, error and a "≠ passing run" marker. Clicking a step opens a side panel. This replaces the log stream and the animation.
     - *Compare*: the failed and passing runs side by side, showing only the differences by default, with "jump to first difference".
     - *Proof*: each replay as a sentence, for example "Restored extract_refunds alone → still fails."
3. **Fix and confirm** (later, needs the engine): "Re-check this case" after a code change, and "Save as regression test". These are spec FR-S1 to S3.
4. **Tests** (later): saved cases and checks with their last result.

**Removed:** the stepper, Pick, Diagnose and Welcome screens, the "NEXT" bar, the replay animation, the Advanced raw-log explorer (raw events become a toggle inside Steps), and `/dev/big` from navigation.

## Words

| Old | New |
|---|---|
| known-good run | passing run |
| verdict | cause |
| trial | replay |
| culprit / must change | caused the failure |
| joint, complete, clue, pruned, G0–G3, FR-* | hidden from users |

"Cannot say" stays.

## CLI

`sherlock diagnoses show` and `list` print the answer first, in the same sentences as the cause card. They print no spec IDs. Untested nodes are collapsed into one count line. Merging `sherlock-rec` into one `sherlock` command is a team decision (see below).

## Build order on this branch

1. This note.
2. CLI answer-first wording.
3. App shell, the Runs list as home, and removal of the wizard.
4. Graph readability: fit on open, labels inside boxes, no fading.
5. Run page: header, cause card, blamed-agent cards, Pipeline and Proof tabs.
6. Steps tab.
7. Compare tab with first difference.

## Open decisions for the team

1. **The old spec rules some things out** (`spec.md` section 7): "ask an AI why this failed", live calls, and the words "root cause" and "rerun". The proposal is to allow an AI fix suggestion and an opt-in live re-check, both clearly labelled, never as the main answer.
2. **Which binary becomes the single `sherlock`:** Rust (`crates/cli`) or Python (`sherlock-rec`).
3. **LLM-heavy pipelines.** A fix that changes what a later LLM agent sees causes a recording miss, and Sherlock says "cannot say". One option is Laminar's approach: serve the recording up to the edited agent and go live after it, opt-in.
