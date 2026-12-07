> **Working note (tier 3). Not authoritative.** It may be stale or wrong. Facts come from the code and from docs/eval. Never cite this file in anything submitted to the university.

# Spike: the fork recipe against a live server

**Date:** 2026-10-13 · **Phase:** 0 (P0.2, P0.3, P0.5) · **Result:** 20/20 checks pass, two corrections to spec §4.3

**Versions:** langgraph-api 0.16.0, langgraph 1.2.15, langgraph-runtime-inmem 0.36.0
**Code:** `eval/harness/spikes/fork_recipe.py` · **Raw results:** `eval/harness/spikes/results/fork_recipe-2026-10-13.json`

## Question

Does spec §4.3 (fork over HTTP) and §4.4 (behaviour restoration via run `context`) work as written against a real Agent Server? And what does real checkpoint history look like, for the FR-R10 ingestion fix?

## Setup

Demo team #1 (`vendor_brief`): five deterministic nodes, router → retriever → extractor → writer → reviewer. The planted two-cause fault is chained:

- the retriever drops the document carrying ISO 27001;
- the extractor's legacy pattern reports an expired SOC 2 as current.

The check Z requires "ISO 27001" and "Data region: EU", and forbids "SOC 2" and "BLOCKED".

## The recipe that works

1. **Build an isolated fork thread.** `POST /threads` with:
   - `metadata: {"graph_id": "<graph>"}` — required;
   - `supersteps`: replay the original's per-node writes up to, but not including, the fork node. The first superstep is the input, with `as_node: "__start__"`.
2. **Find the fork point.** `POST /threads/{id}/history` → the newest snapshot, whose `next` is `[fork_node]`.
3. **Restore.**
   - **Behaviour:** skip to step 4, and pass the restored behaviour in the run's `context`.
   - **Output:** `POST /threads/{id}/state` with `{values: <known-good output>, checkpoint, as_node: <fork_node>}`, then resume from the returned checkpoint.
4. **Resume.** `POST /threads/{id}/runs/wait` with `input: null`, the checkpoint, and `context` only (never also `config.configurable`).

The original thread is never touched.

## Corrections to spec §4.3

| Spec says | Reality | Impact |
|---|---|---|
| `POST /threads` with `supersteps` synthesises the thread | Also needs `metadata.graph_id`. Without it: **HTTP 201**, an error `detail`, no `thread_id`, and an orphan thread | Clients must check the body for `thread_id`, not the status code |
| (not specified) | The first superstep must be `as_node: "__start__"`. `"__input__"` silently drops the input values | Silent corruption of the fork's state if done wrong |

## Confirmed as the spec says

- `as_node=X` on a state update resumes at X's successors.
- Sending `config.configurable` and `context` together → HTTP 400.
- `{"__overwrite__": [...]}` over HTTP replaces an append-reducer list; a plain list appends (open item 4 closed).
- Forks leave the original thread's history byte-identical (NFR-2).
- Behaviour restoration through `context` re-runs only the fork node and its downstream; repeated trials on deterministic nodes give identical results.

## Results on the chained two-cause case

| Trial | Restores | Result |
|---|---|---|
| Behaviour | {retriever} | fails — the extractor still adds SOC 2 |
| Behaviour | {extractor} | fails — ISO 27001 still missing |
| Behaviour | {retriever, extractor} | **passes** |
| Output (message) | retriever's message | fails |
| Output (message) | extractor's message | **passes** |

Message-level restoration (GCJR's unit) blames the extractor alone, because overwriting its message hides the retriever's fault. Behaviour-level restoration finds the pair the engineer actually has to fix. This is the GCJR gap from spec §3.3, reproduced on a real server.

## For FR-R10 (P0.1)

- Checkpoint metadata from this server version has no `writes` key. The keys seen are recorded in the results JSON.
- Diffing each checkpoint's `values` against its parent's, and attributing the change to the parent's `next`, recovers per-node writes in the correct order: `__start__, router, retriever, extractor, writer, reviewer`.
- **Better, and what the fix uses:** each snapshot's `tasks[]` already carries `result`, the exact output of the node that ran from that checkpoint. This needs no diffing and is safe for parallel nodes.
- Run `context` is copied into checkpoint metadata, so never pass secrets through it (FR-R8).
- The real history is saved as `eval/harness/fixtures/vendor_brief_two_cause_history.json` for the Rust tests.

## Not covered by this spike

- LLM-backed nodes and cassette replay (Phase 1).
- Parallel super-steps, conditional edges, subgraphs, and message-list surgery with `tool_calls` (spec §4.3 sharp edges 3–5).
- Interceptor-level behaviour restoration (spec §4.4 primary mechanism).

## Re-run

```sh
cd eval/harness
uv run langgraph dev --no-browser --no-reload --port 2024   # terminal 1
uv run python spikes/fork_recipe.py                         # terminal 2
```

# Spike: swapping a node's output (the `output` restore operator)

**Date:** 2026-12-06 · **Result:** 15/15 checks pass · **Versions:** langgraph 1.2.15, langgraph-api 0.16.0, langgraph-runtime-inmem 0.36.0
**Code:** `eval/harness/spikes/output_swap.py` (starts its own feed stub and `langgraph dev`) · **Raw results:** `eval/harness/spikes/results/output_swap-2026-12-06.json`

## Question

Restoring through the run `context` cannot blame a node whose behaviour changed for another reason (an external API, its code or prompt, the model provider). The `output` operator instead skips the node and writes its output from the passing run in its place. What does `update_state(..., as_node=X)` really do over HTTP, with parallel nodes, supersteps and resumes?

Team: `quote_desk` (`eval/harness/sherlock_harness/teams/quote_desk.py`), parse -> fx || vat || carrier_a || carrier_b -> quote. The four tool nodes read an external feed; the failed run's feed served a stale EUR rate.

## What LangGraph does (checked live, with the source that explains it)

| Behaviour | Seen live | Why, in the installed source |
|---|---|---|
| `POST /threads/{id}/state` with `as_node=fx`, at a checkpoint whose `next` is `[fx, vat, carrier_a, carrier_b]`, gives a checkpoint (`metadata.source: "update"`) whose `next` is `[quote]` only. The three siblings **never run**; their keys are missing downstream. | yes | `Pregel.bulk_update_state` (`langgraph/pregel/main.py`) runs fx's writers as one task with triggers `[INTERRUPT]`. `apply_writes` (`pregel/_algo.py`) then bumps the step and calls `update(EMPTY_SEQ)` on every channel not written, which clears the siblings' `branch:to:<node>` triggers: they are `EphemeralValue(Any, guard=False)` (`graph/state.py`). An update is a whole superstep. |
| The update's values show up as fx's task `result` at the old checkpoint, in `/history`. | yes | `perform_superstep` reuses the task ids from `prepare_next_tasks` and stores the writes under them. |
| Several updates in one superstep: only through `POST /threads` with `supersteps` (`{"updates": [{values, as_node}, ...]}`). One checkpoint per superstep; `next` is the step's successors; every task of the step carries its written values as `result`. There is no bulk update for an existing thread. | yes | `langgraph_api/api/threads.py` exposes only the single `POST /threads/{id}/state`; `langgraph_runtime_inmem/ops.py` maps each creation superstep to `abulk_update_state`. |
| `interrupt_before` on `runs/wait` stops before a superstep holding a listed node, with no new checkpoint. | yes | `should_interrupt` in `pregel/_algo.py`. |
| ...but **never on the first superstep of a resumed run**: with `quote` already next, `interrupt_before: ["quote"]` lets it run. | yes | On resume `_loop.py` marks every channel version as seen for `INTERRUPT`; `should_interrupt` needs a channel updated since then. |
| Swapping in the passing output of the node that writes the final answer passes the check although fx is still wrong. | yes | Not a LangGraph quirk: the check only sees the final output. |

## The recipe (`g3._swap_trial`)

1. Plan the fork as before: the earliest superstep holding a restored node; the failed run's writes before it are the prefix.
2. Write the fork step whole, at thread creation (`supersteps` = prefix + one step). In it, each restored node writes its passing-run output and every other node of the step writes what it wrote in the failed run. That is exact: the fork point is the failed run's state (checked against the original, FR-G3.7), so an unrestored node of that step would produce the same write again.
3. If the new `next` holds a restored node, build the next step the same way, without running. Otherwise resume with `input: null`, the original run context, and `interrupt_before` = the restored nodes. Downstream nodes run again, served from the cassette as in the `context` operator.
4. When the run stops before a step with a restored node, rebuild the thread from all writes so far plus that step, and go on. Stop when nothing is next.

Run k of node X in the fork takes run k of X in the passing run (same node name, same occurrence). A swap is refused, and the trial is "cannot say", when:

- X never ran in the passing run, or runs more often here than there;
- X starts from a different state than in the passing run. Without this rule the final writer is always "the cause" (last row above), and output swapping repeats GCJR's gap (fork-recipe spike above: swapping the extractor's message hid the retriever's fault). The whole state is compared, because Sherlock does not know which keys a node reads;
- after the fork point, X shares a step with a node that is not restored: the server writes a step whole, so the other node cannot run beside a swapped one.

## Limits

- **Parallel nodes:** fine at the fork step and when every node of a later step is restored; a later step that mixes restored and unrestored nodes cannot say. Duality probes on wide teams ("all candidates but one") hit this often.
- **Loops:** handled by run number; a fork that runs X more often than the passing run cannot say.
- **Inputs that differ:** a node whose upstream also differs from the passing run cannot be swapped alone, so in a chained two-cause run the pair is found but the downstream node alone is "cannot say", and the pair is reported unverified rather than minimal.
- **Cassette:** nodes that run again downstream are served from the cassette. If their requests differ from every recording the trial abstains (unchanged). When the passing and the failed runs made the same request with different answers (an external API that changed), the cassette serves the first recording, not necessarily the failed run's; the swap tests keep every feed-reading node in the fork step, so none of them runs again.
- Each later swap step creates one more fork thread (all marked `sherlock_fork_of`).
