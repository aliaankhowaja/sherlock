# Sherlock web app (v5)

React 19 + Vite + TypeScript, no extra dependencies. Entry: `src/main.tsx` -> `v5/App.tsx`. Visual source of truth:
the approved prototype (`styles/app.css` is its `styles.css`; class names are the same, so its `ui.js` / `screens.js`
markup is the reference for any screen).

## Folders and owners

| Folder | Owner | Holds |
| --- | --- | --- |
| `lib/`, `shell/`, `graph/`, `inspector/`, `styles/` | foundation | Shared. **Do not edit.** If you must add something, add only, and report it. |
| `setup/` | setup wave | `SetupScreen` (`/setup`) |
| `pipeline/` | pipeline wave | `PipelineScreen` (`/`, and `/tests` with `tests`) |
| `run/` | run wave | `RunScreen` (`/runs/:id`), replay |
| `track/` | track wave | Overview, Sessions, Session, Agents, Agent, Rules, Recordings, Settings, Report |

Each owned folder has an `index.tsx` exporting its screens (placeholders today). `App.tsx` already routes to them; add
files and CSS inside your folder (import CSS from your own files), do not touch `App.tsx` unless you add a route.

## Shared API

**`lib/api.ts`**: `api.<endpoint>()` is typed for every endpoint in `docs/internal/notes/ui-api-contract.md`, plus
`rules`, `app`, `appStart`, `appStop`, `runExport`, `recordings`, `recordingsPrune`, `diagnosisTrials`. POSTs add the
guard token for you (`postJson`). Also `useJson<T>(url | null)` -> `{data, error, loading, reload}`, `errorText`,
`upstream`, `when`, `short`. Job polling: `useJob(id)` in `lib/jobs.ts` (progress `node` events are in `JobEvent`).
Two shapes the contract leaves open are typed loosely: `Recordings.sessions` (`unknown`) and the `runExport` body (text).
Other lib files: `model.ts` (run/graph/job types), `diff.ts`, `format.ts` (`fmtMs`, `ago`, `humanize`), `hl.ts`
(`hl(code, lang)` -> HTML, colours in `styles/highlight.css`), `theme.ts` (`useTheme`; light default, saved in
`localStorage` `sherlock-theme`, no-flash script in `index.html`), `team.ts` (`useTeam()` -> selected team),
`route.ts` (`useRoute()` -> `{name, id}`, `navigate`, `runPath`, `sessionPath`, `agentPath`, `reportPath`).

**`shell/`**: `<Shell>` (rail, already in `App`), `<Page crumb actions>` (top bar with breadcrumb slot, your actions and
the theme toggle; body scrolls), `<Crumbs items>`, `<Workspace left inspector>` (list | canvas | inspector layout),
`<Link to>`, `<Icon name size>`, `<StatusIcon s>`, `<Code code lang>`, `<Placeholder>`. Icon helpers: `shell/icons.ts`.

**`graph/Canvas.tsx`** (also `fromGraph(graphView)` in `graph/adapt.ts`):

```
<Canvas nodes edges statusByNode badges chips selected onSelect onOpen dim>children</Canvas>
nodes:        {id, role?: 'start'|'end'|'node', kind?, label?, meta?, duration?, layer?, row?}[]   (API GNode fits)
edges:        {source, target, conditional?, label?}[]                                            (API GEdge fits)
statusByNode: {id: 'cause'|'changed'|'pass'|'notrun'}   tint; 'cause' also draws the "Caused it" tag and red edges
badges:       {id: number|string}   round badge top right (e.g. failures caused)
chips:        {id: {text, was?, tone?: 'chg'|'ok'}}   value chip under a node
selected, onSelect(id) (click, Space), onOpen(id) (double click, Enter), dim: ids drawn faded
children:     overlay on the canvas (banner at the top)
```

Layout is fixed: rows of four that snake, Test input above the first agent, Answer last. Pan: drag; zoom: wheel or the
controls; the fit button re-fits. Tab moves between nodes in order.

**`inspector/`**: `<Inspector title kind meta onClose onOpenDetails tone>` + `<Section title right open>` for the
right panel (pass it as `<Workspace inspector>`). `<Drawer title kind chip controls banner input agent output onClose
onPrev onNext>`: full agent details, centred, equal margins, max 1600 px, columns Input / Agent / Output; render it inside
the `<Page>` body. Esc closes, arrows go to the previous/next agent.

## Run it

Dev: `cd ui && SHERLOCK_URL=http://127.0.0.1:<serve port> npm run dev` (proxies `/api`; default `:3000`).
Gate: `npm run lint && npm run build && npm run check`.
