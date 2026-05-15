# Fusion Agent Instructions

Fusion is a self-hosted AI task-board and agent orchestration system. This repo is Kev's local fork of `Runfusion/Fusion`; `origin` is Kev's fork and `upstream` is the public repo. Never push to `upstream`.

## Working Style

- Be concise and explicit about assumptions.
- Ask before guessing when product intent, data shape, or safety impact is ambiguous.
- Prefer small, surgical changes over broad refactors.
- Every changed line should trace to the task.
- Tests with assertions are required for behavior changes.

## Fork Safety

- `main` mirrors `upstream/main`. Never commit directly on `main`; fast-forward it from upstream only.
- `kev/main` is Kev's working branch for personal customizations and local fork development.
- Push only to `origin`. Force-push only with `--force-with-lease` and only to `origin/kev/main`.
- See `CLAUDE.md` for the detailed sync flow.

## Self-Hosting Fusion

Fusion can manage work on this Fusion repo itself.

- Use Fusion tasks for non-trivial feature work, bugs, or research spikes.
- Keep tasks scoped so agents can work safely in isolated worktrees.
- Running Fusion processes do not pick up dashboard/engine code changes until rebuild/restart.
- For planner/executor UX changes, prefer staged rollout: planning-time collaboration first, runtime pause/resume later.

## Package Map

- `packages/core` - domain model, task store, storage, shared types.
- `packages/dashboard` - web UI, API routes, planning mode UI/API.
- `packages/engine` - scheduler, executor, reviewer, merger, heartbeat agents.
- `packages/cli` - published `@runfusion/fusion` CLI and Pi extension.
- `packages/cli-alias` - published `runfusion.ai` package alias.
- `docs` - architecture, settings, missions, workflow steps, task management.
- `.fusion` - local Fusion runtime data. Do not commit ignored runtime artifacts.

## Must-Know Architecture Rules

- Published CLI bundle relies on static analyzable `@fusion/*` imports. Do not add dynamic `import("@fusion/engine")` tricks.
- `@fusion/core` must not statically import engine; use the existing dependency-injection loader pattern.
- Engine code runs on one Node event loop. Do not use `execSync` for user-configured commands. Use async `exec` with timeout.
- Port `4040` is reserved for the live dashboard. Never kill it and never start test servers there; use `--port 0`.
- Do not force-add ignored paths such as `.fusion/`, `.worktrees/`, `.pi/`, `node_modules/`, or `dist/`.

## Dashboard/CSS Rules

- Component CSS belongs beside the component, not in `styles.css`, unless the rule is genuinely global.
- Use design tokens and CSS variables. Do not hardcode raw colors, pixel spacing, or durations in component CSS.
- Reuse existing primitives: `.btn`, `.card`, `.modal`, `.input`, `.select`, status badges, etc.
- Lazy-loaded heavy views must stay lazy-loaded.
- Buttons are frozen: do not change mobile button responsiveness, touch-target sizing, or action-row reflow unless Kev explicitly asks.

### Lazy-Loaded Heavy Views

These 17 views are lazy-loaded via `React.lazy()` to manage bundle size:

- `AgentsView`, `NodesView`, `ChatView`, `MemoryView`
- `DevServerView`, `InsightsView`, `DocumentsView`, `SkillsView`, `ResearchView`, `ReliabilityView`, `EvalsView`, `TodoView`, `StashRecoveryView`
- `SetupWizardModal`, `PluginManager`, `PiExtensionsManager`, `AgentDetailView`

They are loaded in `App.tsx` / `AppModals.tsx` / `SettingsModal.tsx` / `AgentsView.tsx` with `<Suspense fallback={null}>`.

A `prefetchLazyViews()` function runs once on mount via `requestIdleCallback` to warm chunks. **Do not make these eager again** — bundle size matters.

---

## Planning/Agent UX Direction

When improving planning mode:

- Do not let ambiguous requests become executable specs too early.
- Prefer a conversational planner that can explain tradeoffs and ask clarifying questions before task creation.
- Keep planning-time chat separate from runtime executor pause/resume unless the task explicitly targets runtime clarification.
- Persist enough planning context to debug later: user request, decisions, questions, answers, summaries, generated spec, and model choices.

## Verification

Use the narrowest command that proves the change, then broaden when needed.

```bash
pnpm --filter @fusion/core test
pnpm --filter @fusion/dashboard test
pnpm --filter @fusion/engine test
pnpm --filter @runfusion/fusion test
pnpm test:full
pnpm build
pnpm verify:workspace
```

Dashboard lanes:

```bash
pnpm --filter @fusion/dashboard test
pnpm --filter @fusion/dashboard test:deep
pnpm --filter @fusion/dashboard test:browser-smoke
pnpm --filter @fusion/dashboard test:build
```

For single Vitest files, prefer package-local `exec vitest run ...`.

## Changesets

If a change affects published package behavior, add an appropriate changeset in `.changeset/` (`patch`, `minor`, or `major`). Published packages include `@runfusion/fusion` and `runfusion.ai`.

Do not add changesets for internal docs, CI-only edits, or refactors with no behavior change.

## Git and Release Safety

- Commit format: `feat(FN-XXX):`, `fix(FN-XXX):`, or `test(FN-XXX):` when tied to a Fusion task.
- Ask before protected branch merges, release actions, npm publishing, rollbacks, or deploy-like operations.
- Use `pnpm release --yes` for npm releases. Do not manually run `changeset version`, `pnpm publish`, or create release tags.

## When Unsure

1. Read the closest package docs/tests.
2. State the ambiguity.
3. Propose the smallest safe option.
4. Ask Kev before changing high-impact behavior.
