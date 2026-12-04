> **Working note (tier 3). Not authoritative.** It may be stale or wrong. Facts about the pinned JSONL files were checked on 2026-11-17 against the Hugging Face snapshots named below. Paper claims in the last section were checked against the papers the same day; re-check them before submission. Never cite this file in anything submitted to the university.

# What the public traces can and cannot test

Checked 2026-11-17 against:

- AEGIS `Fancylalala/AEGIS` @ `b936269a5143e4450242d8628bff026bdc5bae18`, `Aegis-Bench/test.jsonl` (600 rows; the val file is the same shape).
- Who&When Pro text mirror `Leoxx/whowhen_pro` @ `0bd196c8a040841c4ae167ab33cc8151de246f1f`, `data/text.jsonl` (6,257 rows).
- The converter `python/sherlock/eval/convert_public_traces.py`.
- The draft `sherlock.pdf` (15 Nov 2026), sections 3, 8 and 10.
- The build spec, sections 2.1, 5.6 and 9.1.

## The mix-up

A **known-good answer**, in this debugger, is not the benchmark’s correct final answer.

Sherlock’s trial restores one or more **nodes** to behaviour or writes taken from a passing run of the same task, reruns what comes after, and asks a **check** whether the final output is now acceptable (spec §2.1, FR-K1, FR-G3.2). The check is a separate object. A pasted final answer is a check and is forbidden as a restore source (FR-K6).

The pinned files contain the check, or something close to it. They do not contain the restore source, and they do not contain the recorded model calls a rerun would need.

| Object the trial needs | What it is | AEGIS test (600) | Who&When Pro text (6,257) |
|---|---|---|---|
| Failed log | What each agent said | `input.conversation_history[]` (`step`, `agent_name`, `content`, `phase`; some turns also `is_injected`, `agent_role`) | `trajectory` (JSON string). Utterances only |
| Check Z | Did the final answer become right? | `ground_truth.correct_answer`, a worked solution, often ending `#### N`. 0 of 600 equal the system’s `input.final_output` | `task` is a JSON string with `query` and `answer` on all 6,257 rows. Median length is a few characters on math, MMLU, GPQA, GAIA. Empty on all 311 `alfworld` rows and all 129 `livecodebench_pro` rows |
| Known-good node | What that agent wrote on a run that passed | Not stored. Injected turns carry one `content` string. No pre-corruption text | Not stored. `extras` is agent lists, a topology, an eval stderr, or a count `post_injection_turns`. No second trajectory |
| Cassette | Request/response pairs so a changed downstream call can be served without going live | Not stored. No prompts, no tool-call records, no response ids | Not stored |
| Blame label | Who the dataset says was at fault | `ground_truth.injected_agents[]` (`agent_name`, `error_type`, `injection_strategy`). Strategies seen: `response_corruption` 720, `prompt_injection` 633, `prompt` 28 | `ground_truth.agent` or `.agents`, plus `step` / `round` / `position` and a `mode` code. This is a published name, not a set shown to fix the task |

`output` on an AEGIS row repeats the injected-agent list. It is not the system’s answer and not a clean run.

## What the converter did with this

AEGIS `correct_answer` is kept, shortened to the text after the last `####`, as `reference`. That field is the check string.

Who&When `task.answer` is never read. `convert_whowhen` passes `reference=None` (`convert_public_traces.py`, the `_record` call in `convert_whowhen`). The plan in `public-trace-conversion.md` says the text file has no reference solution. That sentence is wrong for this snapshot: the answer is on `task`, which is a JSON string, so a reader that does not parse `task` will not see it.

Keeping `task.answer` would give Who&When the same kind of check AEGIS already has. It would still not be a passing run.

The converted `gold` lists are the published blamed names. The draft (section 8) already scores those as an ordering task. `trials_to_label` is the step at which an order first names a labelled agent. It is not a count of replay trials that made the check pass.

## Why these rows cannot be edited into a replay set

A counterfactual trial on a two-cause run needs a combination that appears in neither the failed tape nor the passing tape: the restored node’s good output, then a downstream node that still has its bad behaviour and is seeing that good output for the first time (spec §9.1). The request hash changes. The cassette misses. The trial abstains (`unrecorded_call`). Filling that miss with a written stub is an invented reply, which FR-G3.5 forbids.

Stuffing synthetic “good” utterances into the 5,032 converted rows would also make the label and the restore source the same text. Gold in the harness is computed by restoring subsets and watching the check (`catalog.gold_minimal_sets`), and FR-E3 forbids using the injected names as that gold. A hand-written good output, produced by someone who can see the label, is the planted-names failure the project is built to refuse.

Hand entry does not scale past a small audit. AEGIS test+val is 2,387 rows and Who&When text is 6,257, many with three or four blamed agents and long utterances. The missing object is not a column someone can type. It is a second execution.

## What the draft already shows, and what it cannot show yet

The planted harness (86 cases, seven teams) is the only corpus in the draft on which the full contract runs: a passing run, a failed run, a check, a cassette, and gold by restoration. 84 exact, 0 wrong, 2 abstentions that are `unrecorded_call` by design. The draft’s own section 10 says this corpus cannot show that the ordering gate is necessary, because the clue order is already near a first-try fix.

The public 4,112-row table is an ordering comparison against published names. Section 10 says a claim that ordering matters, under a budget, with verification, needs a replayable corpus where the clues are not already optimal. None of the three corpora in the paper is that corpus.

Ablations of the gates on the planted set can proceed on the data that exists. An ablation that asks “did the verified replay find a real fix the baselines missed, on logs we did not write” cannot.

## What to build instead

Keep the public conversion as the ordering corpus. Do not re-download it, do not invent cassettes for it, and do not treat its `gold` as a minimal fix.

Build a second, smaller corpus with a pipeline. A few hundred cases is the right size: large enough for the paired tests the draft already uses, small enough to re-record. The pipeline, per case:

1. Take the **task** from a benchmark that already has an automatic check. The queries and answers inside these two files are usable as that task list. GAIA, GSM-style math, MMLU, GPQA and the short-answer table benchmarks are the ones whose `task.answer` or `correct_answer` is a real check. Skip `alfworld` and `livecodebench_pro` until there is a non-empty checker.
2. Run a team Sherlock can fork, record the passing run with `sherlock run`, and keep the cassette.
3. Plant the fault in a **deterministic** node (router, parser, retriever filter, tool argument, formatter). Re-record the failed run. Downstream model calls whose request bytes did not change are served from the cassette. A request that changed is an abstention, and that abstention stays in the table.
4. Compute gold by restoration against the check, the way `gold_minimal_sets` does. Store the injection list beside it, and publish both. Disagreement between “who we injected” and “which set actually fixes the check” is a result, and it is the result AEGIS and Who&When do not measure.
5. Add a thin slice of prompt-level faults whose expected verdict is `unrecorded_call`, so the honest-abstain claim is measured on this corpus too. Do not pre-record every subset so that those trials become cache hits. The spec rejected that because a reviewer would call it assuming the answer.

Manual work belongs on a 20-to-40 row audit of that generated set: a person checks that the automatic check matches the task and that a reported minimal set is believable. It is not how the set is produced.

Re-running all 5,032 logs through the original frameworks would redo someone else’s execution without the original prompts, seeds, or tool state, and still would not create the counterfactual calls. Use the logs as a task list. Record new runs.

## Claim boundary for the paper

The public numbers in section 8 can stay, labelled as ordering against published blame. The effectiveness table (84 of 86) can stay, labelled as planted teams whose gold is the restore operation. The missing experiment is external: the same restore operation on tasks taken from these benchmarks, with a passing run and a cassette that were recorded rather than written in. Until that set exists, the paper’s section 10 boundary should stay in the abstract as well as in the limitations.

## What the papers add

Source notes, re-read from the papers on 2026-11-17, are in [`dataset-gap-literature.md`](dataset-gap-literature.md). They do not change the plan above. They make four boundaries sharper.

Who&When (2505.00212, §4) says the query’s final answer “may not serve as definitive golden labels for each agent’s correct behavior.” §2 defines the decisive error as a counterfactual (replace the action, adjust the suffix, require the check to flip). §3.2 does not run that intervention. Experts annotate by reading. Uncertain annotations were 15–30%. Hand labels, even careful ones, are not the restore source.

AEGIS (2509.14295, §3) and Who&When Pro (2607.09996, §3.3) both start from a successful seed, corrupt one step or one set of agents, and publish the failed trace. AEGIS sets the label equal to the injection plan after checking that the injected run fails. Who&When Pro says reverting the injected action recovers the seed, so that step is decisive by definition, and a human check of 100 traces accepts 94% of those step labels. The seed is a construction input. It is not a column. AEGIS ships the injector (`github.com/kfq20/AEGIS`, `aegis_core/malicious_factory`). Re-running it is useful only if both trajectories and the recorded calls are kept, and if gold is then computed by restoration rather than copied from the injection list. Who&When Pro’s construction cache covers static tool observations only. LLM actions stay live, and a divergent replay aborts.

AgenTracer (2509.03312, §4.1) writes the substitute with an analyzer that can see the ground-truth solution, re-simulates the suffix, and keeps the earliest step that flips the checker. The repaired trace is not what it publishes. On 500 failed trajectories the best analyzer’s correction pass@1 is 54%, so a natural failure often yields no label. That substitute is not a message from a passing run. It should not be used as Sherlock’s known-good source.

GCJR (2608.29228) is the closest method. The replay backend replaces the candidate messages with paired clean copies and reruns downstream. The method is not shown the clean values. It calls itself deliberately oracle-assisted, memoizes requests inside one search, and does not state a cache-miss rule. Downstream calls in the 24-case Qwen pilot are live. It abstains on all 30 Sequential-Joint controls, which are two faults on one causal chain. Search is capped at size 2. The graph is given. No code or data URL is in the paper. CAR (2606.08275) re-samples the same policy. It does not paste a known-good message.

LangGraph’s own time-travel page says nodes after a checkpoint re-execute, including LLM calls, which may produce different results. Nothing in these papers is a released row that pairs a failed log, the passing trajectory it came from, per-node known-good writes, and a model-response cache with an abstain-on-miss rule.
