# FN-005 — Workspace Command Center (Technical Spec)

**Status:** Spec / feasibility from FN-005; phase 1 implementation (FN-013) shipped the board-adjacent Workspace rail for existing Fusion tasks, phase 2 (FN-014) added a compact Workspace composer that seeds guided planning for natural-language task capture, phase 3 (FN-015) added the persisted external candidate triage inbox foundation, and phase 4 (FN-016) added first-pass Slack/Jira/Notion source adapters for safe manual refresh into the candidate inbox.
**Author:** Fusion (FN-005 agent)
**Date:** 2026-05-14
**Size:** M (spec); follow-on build is L–XL split across phases.

## 1. Problem & North Star

Fusion today is a place where tasks already exist. Kev wants Fusion to be the
**command center for deciding what deserves execution**: it should watch where
work appears (Notion, Slack, Jira), surface both existing Fusion tasks and
external candidates in one view, and let Kev turn fuzzy intent into real tasks
through conversation — without context-switching.

The deliverable is a left-rail **Workspace** adjacent to the Kanban board that
contains three integrated parts:

1. **Fusion task queue** — items Kev cares about right now (assigned,
   in-progress, recent activity).
2. **External candidate inbox** — normalized signals from Notion / Slack / Jira.
3. **Compact agent chat composer** — conversational quick-capture that reuses
   the existing planning/quick-chat stack to create or shape tasks.

External candidates and existing tasks must feel like one inbox while being
visually distinguishable.

## 2. Critical Ambiguities to Resolve Before Build

These two questions block coding. Spec defines the architecture conditionally.

### 2.1 MCP access path

Kev's question: "Can Fusion call my Claude's MCP servers (Notion/Slack/Jira)?"

Findings from this repo (no in-process MCP client today):

- The only MCP touch points are `packages/pi-claude-cli/src/mcp-config.ts` and
  `packages/droid-cli/src/mcp-config.ts` — both write an `--mcp-config` file
  consumed by the spawned Claude / Droid CLI subprocess. There is no
  `@modelcontextprotocol/sdk` dependency in `package.json`. There is no Fusion
  server-side MCP client and no in-process tool router.
- "MCP built into your Claude desktop/app" runs in a separate process owned by
  that client. It is **not** reachable from Fusion's Node server.
- Claude-managed MCP tools (Notion/Slack/Jira shown in this session) are scoped
  to the assistant runtime, not the Fusion server runtime.

**Implication:** Fusion cannot piggy-back on the Claude desktop's MCP
connection. It must either ship its own MCP client or use direct provider APIs.

Three feasible patterns, with the recommendation:

| Pattern | What it is | Pros | Cons |
|---|---|---|---|
| **A. Fusion-native MCP client (recommended for v2+)** | Add `@modelcontextprotocol/sdk` to the dashboard server. Spawn or connect to MCP servers Kev configures (`@notionhq/notion-mcp-server`, slack MCP, atlassian MCP). | Reuses the MCP ecosystem; symmetric with `pi-claude-cli` configs; future-proof. | New runtime dependency; auth handoff (PATs/OAuth) needs settings UI; MCP servers are immature for some providers. |
| **B. Direct provider SDKs (recommended for v1 MVP)** | Use Notion JS SDK, Slack Bolt/Web API, Jira REST. No MCP layer. Polled via existing automation/cron infra. | Stable APIs; well-documented OAuth/PAT; no new abstraction; Slack already has webhook patterns the repo touches. | Per-provider adapter code; doesn't share auth with Claude. |
| **C. Manual import bridge** | User pastes Notion link / Slack permalink / Jira key into the composer; chat resolves it via fetch + creates the candidate. | Zero new infra; instantly demoable. | Not "magical"; doesn't satisfy the "Fusion quietly watches" goal. |

**Recommendation:** v1 ships **B (direct provider adapters) + C (manual paste fallback)**. v2 adds **A (MCP client)** behind a feature flag once the candidate-item plumbing is stable. The Workspace UI is identical across all three; only the source adapter swaps. This decouples UX delivery from MCP maturity.

### 2.2 Chat / planning-mode reuse

Findings:

- `packages/dashboard/app/components/QuickChatFAB.tsx` (~2.8k LOC) already
  implements the compact chat experience with agent mentions, file mentions,
  attachments, tool calls, and model selection.
- `packages/dashboard/app/hooks/useQuickChat.ts` (~900 LOC) owns the streaming
  client.
- `packages/dashboard/src/routes/register-chat-routes.ts` exposes
  `/api/chat/sessions*` (SSE streaming).
- `packages/dashboard/src/routes/register-planning-subtask-routes.ts` exposes
  `/api/planning/start`, `/api/planning/start-streaming`,
  `/api/planning/respond`, `/api/planning/create-task`, plus subtask streaming
  routes and a planning-session model resolver
  (`resolvePlanningSessionModel`).
- `PlanningModeModal.tsx` (~3.1k LOC) is the full planning experience and
  already drives the "create-task from chat" flow end-to-end.

**Conclusion:** Do **not** build a new chat stack. The shipped phase-2 Workspace
composer starts with the existing `PlanningModeModal` path: the rail textarea
pre-seeds guided planning so ambiguous natural-language task requests are
clarified before creation. A future inline `QuickChatFAB` variant can deepen the
same surface without replacing the planning APIs.

## 3. Architecture (MVP)

```
┌──────────────────────────────────────────────────────────────────────┐
│                        Dashboard (App.tsx)                            │
│ ┌──────────────────┐  ┌────────────────────────────────────────────┐ │
│ │  Workspace rail  │  │             <Board /> Kanban                │ │
│ │ (new)            │  │                                              │ │
│ │ ┌──────────────┐ │  │                                              │ │
│ │ │ Fusion tasks │ │  │                                              │ │
│ │ ├──────────────┤ │  │                                              │ │
│ │ │ External     │ │  │                                              │ │
│ │ │ candidates   │ │  │                                              │ │
│ │ ├──────────────┤ │  │                                              │ │
│ │ │ Composer     │ │  │                                              │ │
│ │ │ (QuickChat)  │ │  │                                              │ │
│ │ └──────────────┘ │  │                                              │ │
│ └──────────────────┘  └────────────────────────────────────────────┘ │
└──────────────────────────────────────────────────────────────────────┘
            │
            │ GET /api/workspace/items?source=*  (new)
            ▼
┌──────────────────────────────────────────────────────────────────────┐
│  Dashboard server: register-workspace-routes.ts (new)                 │
│  - lists Fusion tasks (via existing TaskStore) +                       │
│    external WorkspaceItems (via new WorkspaceItemStore)                │
│  - approve/dismiss/snooze actions                                      │
└──────────────────────────────────────────────────────────────────────┘
            │
            ▼
┌──────────────────────────────────────────────────────────────────────┐
│ Core: WorkspaceItemStore (new, sqlite-backed, alongside ChatStore)    │
│ + Source adapters (engine layer):                                      │
│   - NotionSourceAdapter   (Notion API)                                 │
│   - SlackSourceAdapter    (Slack Web API)                              │
│   - JiraSourceAdapter     (Jira REST)                                  │
│   - (v2) McpSourceAdapter (delegates to per-server MCP client)         │
│ Polled by an existing cron-style runner (re-using                      │
│ engine/cron-runner.ts pattern, not the user-facing automation UI)      │
└──────────────────────────────────────────────────────────────────────┘
```

## 4. Data Model

### 4.0 Phase-3 implemented candidate foundation (FN-015)

FN-015 implements the first persisted external inbox as `WorkspaceCandidateItem` in `packages/core/src/types.ts` with SQLite table `workspace_candidates` in the project database. This phase intentionally keeps adapters manual/stubbed: candidates can be created through backend APIs or the dev seed action, listed in the Workspace rail, triaged (`new`, `ready`, `snoozed`, `dismissed`, `ignored`), and converted to Fusion tasks. Converted tasks use `sourceType: "workspace_candidate"` and retain `workspaceCandidateId`, `workspaceCandidateDedupeKey`, source metadata, source link, and source timestamp in `sourceMetadata`.

APIs:

- `GET /api/workspace/candidates?status=new,ready,snoozed&projectId=...`
- `POST /api/workspace/candidates` for manual/dev insertion
- `POST /api/workspace/candidates/dev-seed` for local UI validation without integrations
- `GET /api/workspace/candidates/sources` to show Slack/Jira/Notion adapter configuration state without exposing secrets
- `POST /api/workspace/candidates/sources/refresh` to manually refresh all configured sources into deduped candidates
- `POST /api/workspace/candidates/sources/:provider/refresh` to manually refresh one provider (`slack`, `jira`, `notion`); tests/dev callers may pass `mockItems` for safe mocked ingestion
- `PATCH /api/workspace/candidates/:id/status`
- `POST /api/workspace/candidates/:id/convert`

### 4.1 `WorkspaceItem` (future unified model, in `packages/core/src/types.ts`)

```ts
export type WorkspaceItemSource = "notion" | "slack" | "jira" | "manual" | "mcp";
export type WorkspaceItemStatus = "open" | "snoozed" | "dismissed" | "promoted";

export interface WorkspaceItem {
  /** Stable internal ID. */
  id: string;
  source: WorkspaceItemSource;
  /** Provider-specific stable ID used for dedupe (e.g., slack ts+channel,
   *  notion page id, jira issue key). */
  dedupeKey: string;
  title: string;
  /** Short markdown body or summary. */
  summary?: string;
  /** Canonical URL back to the source. */
  url?: string;
  /** ISO-8601 source timestamp (message ts / page edited / issue updated). */
  sourceTimestamp: string;
  /** ISO-8601 of when Fusion observed it. */
  observedAt: string;
  status: WorkspaceItemStatus;
  /** Set when status=promoted; points at the created Fusion task. */
  promotedTaskId?: string;
  /** Snooze target ISO-8601; controlled by scheduler to flip back to open. */
  snoozeUntil?: string;
  /** Suggested action heuristically classified at ingest time. */
  suggestedAction?: "make-task" | "reply" | "review" | "ignore";
  /** Free-form per-source metadata (channel name, assignee, labels, etc.). */
  meta?: Record<string, unknown>;
  /** projectId scope so multi-project Fusion installs don't cross streams. */
  projectId?: string;
}
```

Dedupe rule: `(source, dedupeKey, projectId)` is unique. Re-observing an item
updates `summary`/`sourceTimestamp` but never resets `status`.

### 4.2 Unified presentation type (frontend-only)

```ts
type WorkspaceRow =
  | { kind: "task"; task: Task }
  | { kind: "external"; item: WorkspaceItem };
```

Rendered list groups by **source** (Fusion / Notion / Slack / Jira), with
filter chips for `attention-needed`, `priority`, and `status`. Existing
Fusion tasks reuse `TaskCard` in a compact variant; external items use a new
`WorkspaceCandidateCard`.

### 4.3 Persistence

- New SQLite table `workspace_items` next to `chat_messages` (see
  `packages/core/src/chat-store.ts` for the existing pattern — better-sqlite3,
  per-project DB at `.fusion/<project>.db`).
- New `packages/core/src/workspace-store.ts` with the same shape as
  `ChatStore`: constructor takes the fusion dir + db handle, exposes CRUD +
  list/filter, owns migrations via `db-migrate.ts`.

## 5. Source Adapters

Phase 4 ships a first-pass adapter interface in `packages/core/src/workspace-source-adapters.ts` and dashboard routes that write normalized results through the FN-015 `WorkspaceCandidateItem` store:

```ts
interface WorkspaceSourceAdapter {
  provider: "slack" | "jira" | "notion";
  label: string;
  isConfigured(config: WorkspaceSourceAdapterConfig): boolean;
  refresh(config?: WorkspaceSourceAdapterConfig): Promise<WorkspaceSourceRefreshResult>;
}
```

The adapters are deliberately safe-by-default: manual refresh returns an explicit unconfigured warning when credentials/settings are missing, mock ingestion is available for tests/dev validation, and no adapter auto-creates Fusion tasks. Imported items dedupe via candidate `dedupeKey`; Kev must still triage and convert candidates manually from the Workspace rail.

Supported phase-4 environment configuration:

- Slack: `FUSION_WORKSPACE_SLACK_BOT_TOKEN`, `FUSION_WORKSPACE_SLACK_CHANNEL_IDS` (comma-separated channel IDs).
- Jira: `FUSION_WORKSPACE_JIRA_BASE_URL`, `FUSION_WORKSPACE_JIRA_EMAIL`, `FUSION_WORKSPACE_JIRA_API_TOKEN`, optional `FUSION_WORKSPACE_JIRA_JQL`.
- Notion: `FUSION_WORKSPACE_NOTION_TOKEN`, `FUSION_WORKSPACE_NOTION_DATABASE_ID`.

Secrets must remain local environment/global credential material; do not commit them to project settings. Fusion still cannot call Claude Desktop's MCP servers directly. A later implementation may move credentials into a redacted global settings UI and add a scheduler/poll coordinator, but phase 4 only exposes manual refresh plus safe mocked/configured pulls.

### MVP source coverage

| Source | Auth | Initial query | Polling cadence | Dedupe key |
|---|---|---|---|---|
| Notion | Internal integration PAT | Database(s) assigned to Kev or @-mentions in selected pages | 10 min | `notion:<page_id>` |
| Slack | User token (`xoxp-*`) or app token; reuse existing pattern in webhooks routes | Threads where Kev is @-mentioned or messages flagged with the configured "make-task" reaction (e.g. `:fusion:`) | 2 min | `slack:<channel>:<ts>` |
| Jira | Email + API token | Issues assigned to current user + watched issues updated since | 10 min | `jira:<issue_key>` |

All three credentials live in `packages/core/src/global-settings.ts`
(per-user, per-machine) — never in project settings, never committed.

## 6. UX Surfaces

### 6.1 Layout

- `App.tsx` introduces a new `<WorkspaceRail />` component, rendered to the
  left of `<Board />` only on the Kanban view. Width: 360 px default,
  user-resizable, collapsible.
- On `<768px`, the rail collapses behind a single nav item ("Workspace") that
  opens a full-screen sheet.

### 6.2 Components (all new under `packages/dashboard/app/components/workspace/`)

- `WorkspaceRail.tsx` — top-level container, owns filter chips + scroll state.
- `WorkspaceTasksSection.tsx` — slimmed Fusion-task list (reuses `TaskCard` in
  a `variant="rail"` mode).
- `WorkspaceCandidatesSection.tsx` — external candidate list, grouped by
  source.
- `WorkspaceCandidateCard.tsx` — single external item with actions:
  `Approve → task`, `Dismiss`, `Snooze 1h/today/week`, `Open source`.
- `WorkspaceComposer.tsx` / current `WorkspaceRail` composer — compact rail UI
  for natural-language task capture. The shipped phase-2 version opens
  `PlanningModeModal` with the typed prompt; future work can replace the inline
  body with a `QuickChatFAB` rail variant without changing the task-planning
  handoff.

### 6.3 Filter / grouping affordances

- Source chips: `All / Fusion / Notion / Slack / Jira` (multi-select).
- Status chips: `Needs attention / Open / Snoozed`.
- Sort: `Newest` (default) / `Priority` / `Source timestamp`.
- Search box reuses the existing board search query when populated.

## 7. APIs (new, in `packages/dashboard/src/routes/register-workspace-routes.ts`)

```
GET    /api/workspace/items?status=&source=&since=
POST   /api/workspace/items/:id/dismiss
POST   /api/workspace/items/:id/snooze            body: { until: ISO }
POST   /api/workspace/items/:id/promote           body: { priority?, missionId? }
                                                   → creates Fusion task, sets
                                                     status=promoted,
                                                     promotedTaskId=<new id>
POST   /api/workspace/sources/:source/refresh     manual pull trigger
GET    /api/workspace/sources/health              probe() results
```

SSE event `workspace:item-changed` is published over the existing
`sse-buffer.ts` bus so the rail updates without polling.

## 8. Chat → Task Creation Flow

1. User types in `WorkspaceComposer`. Behaviour:
   - **Quick capture** ("make a task to fix the version banner"): if the model
     classifies intent as `direct-create` with high confidence, fall through
     to the existing `POST /api/planning/create-task` path with a single-shot
     summary. No modal opens; toast confirms.
   - **Conversational** (anything else, or ambiguous): chat replies inline,
     same SSE stream as `QuickChatFAB` today. When the user accepts a
     suggestion ("yes make it"), composer calls `POST /api/planning/start`
     and opens `PlanningModeModal` with the running session so the user can
     refine.
2. Approve-external flow:
   - `WorkspaceCandidateCard` "Approve" calls
     `POST /api/workspace/items/:id/promote` server-side. The server creates
     a task whose description is the source title + summary + URL, sets
     `sourceIssue` (already in `types.ts` for Jira/GitHub provenance), and
     stores `promotedTaskId` on the item.
   - For Jira specifically, reuse the existing `sourceIssue: TaskSourceIssue`
     contract; extend `provider` to allow `"notion" | "slack"` if needed
     (low risk — it's typed as `string`).

## 9. Automation Policy

Phase 1 / phase 4 implementation: **Monitor + suggest + manual approve.** All ingested candidate items land in `status="new"` (or remain in their current triage status if deduped). No task is auto-created; Workspace users must choose `Ready`, `Snooze`, `Dismiss`, or `Convert` manually.

Phase 2 (post-MVP, feature-flagged and off by default): per-source rules table in settings, e.g.:

```jsonc
{
  "workspaceAutomations": [
    { "source": "slack", "when": { "reaction": ":fusion:" }, "action": "promote" },
    { "source": "jira", "when": { "assigneeIsMe": true }, "action": "promote" },
    { "source": "notion", "when": { "databaseId": "...", "status": "Ready for Fusion" }, "action": "promote" }
  ]
}
```

Rules engine reuses the cron+step pattern in `packages/core/src/automation.ts`.

## 10. Security & Privacy

- **Credentials**: stored in user-scope (global) settings, encrypted at rest
  using the same approach the dashboard uses today for provider tokens.
  Never written to project DB, never to logs.
- **Body retention**: only `title` + `summary` (≤2 KB) is stored locally for
  any external item. Full Slack/Notion/Jira bodies are fetched on demand via
  "Open source". This bounds leak surface on `.fusion/<project>.db`.
- **Audit trail**: every state transition on a `WorkspaceItem` writes a row to
  the existing task/agent activity log (`log: TaskLogEntry[]` pattern). The
  promotion event records `{ source, dedupeKey, url, byUser }`.
- **Read-only by default**: adapters only call `read`/`list` endpoints in v1.
  Reply/comment-back is explicitly out of scope until v2.
- **Multi-project**: items are scoped by `projectId`. Cross-project leakage
  blocked by the same scoped store pattern as `ChatStore`.

## 11. Test Strategy

| Layer | Tests |
|---|---|
| `WorkspaceItemStore` | unit: insert/dedupe/list/snooze expiry; migration round-trip |
| Source adapters | unit per adapter with mocked HTTP (`nock`); contract test: every adapter returns valid `WorkspaceItem[]` against a fixture |
| Poll coordinator | integration: schedules ticks, persists items, emits SSE |
| `/api/workspace/*` | route tests in `dashboard/src/__tests__/` alongside existing `routes-*.test.ts` |
| `WorkspaceRail` | RTL: renders mixed task+external rows, filter chips work, approve calls `promote` and opens detail |
| Composer | reuse existing `useQuickChat` tests; add a test that "make a task to X" routes to `create-task` not modal |
| E2E smoke | playwright (existing infra): open Workspace, dismiss a Notion item, promote a Jira item, verify task on board |

## 12. Phases & File Scope

### Phase 0 — Settings & schema (1–2 days)

- `packages/core/src/types.ts` — add `WorkspaceItem*` types, extend
  `GlobalSettings` with `workspaceSources: { notion?: {...}, slack?: {...},
  jira?: {...} }`.
- `packages/core/src/db-migrate.ts` — new migration `workspace_items` table.
- `packages/core/src/workspace-store.ts` — new store, mirroring `chat-store.ts`.
- Settings UI: new "Workspace sources" section under existing settings model.

### Phase 1 — Manual + paste-bridge MVP (3–5 days)

- `packages/dashboard/src/routes/register-workspace-routes.ts` — full CRUD +
  promote.
- `packages/dashboard/app/components/workspace/*` — Rail + sections + cards +
  inline composer wrapping existing `QuickChatFAB`.
- "Paste a URL" candidate creator: chat composer recognises Notion/Slack/Jira
  URLs and creates a manual `WorkspaceItem` without an adapter.
- All tests for store, routes, components.

### Phase 2 — Real adapters (5–8 days)

- `packages/engine/src/workspace-sources/{notion,slack,jira}-adapter.ts`.
- Poll coordinator (1 ticker per source per project, jittered).
- Adapter probe + settings health UI.

### Phase 3 — Automation policy + MCP option (post-MVP)

- Rules engine reusing `automation.ts` step shape.
- `packages/engine/src/workspace-sources/mcp-adapter.ts` — optional MCP client
  using `@modelcontextprotocol/sdk`, behind `experimentalFeatures.workspaceMcp`.
- v2 reply/comment-back actions for Slack threads and Jira issues.

## 13. Risks & Open Questions

| Risk | Mitigation |
|---|---|
| MCP servers for Notion/Slack/Jira are inconsistent in quality | v1 ships direct SDK adapters; MCP path is additive (Phase 3) |
| Slack API rate limits + per-workspace token complexity | Use Bolt's built-in throttling; restrict v1 to user-token pull only |
| Storing tokens locally is sensitive | Reuse existing encrypted-at-rest pattern; never sync to project DB |
| Compact composer collides with existing FAB on mobile | On `<768px` only one of {FAB, rail composer} renders; FAB stays primary |
| `PlanningModeModal` is 3k LOC and hard to extend | Don't extend it. Pass `initialPlan` only; treat it as a black box |
| Polling 3 sources × N projects burns API quota | Adaptive cadence: idle source backs off to 30 min; manual refresh always available |
| Duplicate items from re-edits | `(source, dedupeKey, projectId)` unique index + update-in-place semantics |

### Open questions to confirm before Phase 2

1. **Which Slack workspace(s)?** Need explicit list; v1 supports exactly one.
2. **Notion: page-watchlist vs database-watchlist?** Default to database; let
   user paste page IDs as overrides.
3. **Jira: assigned-to-me vs JQL?** Start with `assignee = currentUser()`;
   advanced users get a custom JQL field in settings.
4. **Should "Approve → task" go straight to `todo` or land in `triage`?**
   Default to `triage` (safer); add per-source override later.

## 14. Acceptance Criteria

- [ ] Spec reviewed by Kev; questions in §13 answered (blocking Phase 2).
- [ ] Phase 0 ships behind feature flag `experimentalFeatures.workspaceRail`;
      no behaviour change with flag off.
- [ ] Phase 1 demo: paste a Notion URL → candidate appears → approve →
      Fusion task created → SSE updates Rail in <1 s.
- [ ] Phase 2 demo: live Slack `:fusion:` reaction in a watched channel
      creates a candidate within the polling cadence; user can dismiss or
      promote.
- [ ] All new code typechecks under `pnpm typecheck`, passes `pnpm lint`,
      passes its added unit/integration tests, and adds no new flakes to the
      existing suite.
- [ ] No regression in `Board`, `QuickChatFAB`, or `PlanningModeModal`
      behaviour when the Workspace Rail is collapsed.

## 15. Explicitly Out of Scope (v1)

- Writing back to Notion/Slack/Jira from Fusion (comments, replies).
- Real-time websocket subscriptions to source providers (polling only).
- Cross-project Workspace aggregation.
- Custom rules UI in the dashboard (settings-only JSON in Phase 3).
- Replacing `QuickChatFAB` or `PlanningModeModal` with new chat surfaces.

---

**Next step:** Kev reviews §2 (MCP path), §13 (open questions), and §12
(phasing). On approval, Phase 0 becomes a new task (FN-005-P0) and is the
only thing that gets implemented in the next sprint.
