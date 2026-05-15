import type { WorkspaceCandidateStatus, WorkspaceCandidateCreateInput, WorkspaceConnectorConfig, WorkspaceExternalSourceProvider, WorkspaceSourceMockItem } from "@fusion/core";
import { WORKSPACE_CANDIDATE_STATUSES, WORKSPACE_EXTERNAL_SOURCE_PROVIDERS, createWorkspaceSourceAdapters, getWorkspaceSourceAdapter, isColumn } from "@fusion/core";
import { badRequest, notFound, rethrowAsApiError } from "../api-error.js";
import { fetchManualConnectorItems, MANUAL_CONNECTOR_PROVIDER } from "../connectors/manual-connector.js";
import type { ApiRoutesContext } from "./types.js";

function parseStatuses(value: unknown): WorkspaceCandidateStatus[] | undefined {
  if (typeof value !== "string" || !value.trim()) return undefined;
  const statuses = value.split(",").map((status) => status.trim()).filter(Boolean);
  for (const status of statuses) {
    if (!(WORKSPACE_CANDIDATE_STATUSES as readonly string[]).includes(status)) {
      throw badRequest(`Invalid workspace candidate status: ${status}`);
    }
  }
  return statuses as WorkspaceCandidateStatus[];
}

function parseMockItems(value: unknown): WorkspaceSourceMockItem[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.map((item) => {
    const payload = item && typeof item === "object" ? item as Record<string, unknown> : {};
    return {
      ...(typeof payload.id === "string" ? { id: payload.id } : {}),
      ...(typeof payload.title === "string" ? { title: payload.title } : {}),
      ...(typeof payload.body === "string" ? { body: payload.body } : {}),
      ...(typeof payload.summary === "string" ? { summary: payload.summary } : {}),
      ...(typeof payload.url === "string" ? { url: payload.url } : {}),
      ...(typeof payload.timestamp === "string" ? { timestamp: payload.timestamp } : {}),
      ...(typeof payload.suggestedAction === "string" ? { suggestedAction: payload.suggestedAction } : {}),
      ...(payload.raw !== undefined ? { raw: payload.raw } : {}),
    };
  });
}

function parseSourceProvider(value: string): WorkspaceExternalSourceProvider {
  if ((WORKSPACE_EXTERNAL_SOURCE_PROVIDERS as readonly string[]).includes(value)) return value as WorkspaceExternalSourceProvider;
  throw badRequest(`Unsupported workspace source provider: ${value}`);
}

function parseCandidateCreateInput(body: unknown): WorkspaceCandidateCreateInput {
  const payload = body && typeof body === "object" ? body as Record<string, unknown> : {};
  const source = payload.source && typeof payload.source === "object" ? payload.source as Record<string, unknown> : undefined;
  if (!source || typeof source.provider !== "string") {
    throw badRequest("source.provider is required");
  }
  if (typeof payload.title !== "string") {
    throw badRequest("title is required");
  }
  return {
    source: {
      provider: source.provider,
      ...(typeof source.externalId === "string" ? { externalId: source.externalId } : {}),
      ...(typeof source.label === "string" ? { label: source.label } : {}),
    },
    title: payload.title,
    ...(typeof payload.body === "string" ? { body: payload.body } : {}),
    ...(typeof payload.summary === "string" ? { summary: payload.summary } : {}),
    ...(typeof payload.sourceLink === "string" ? { sourceLink: payload.sourceLink } : {}),
    ...(typeof payload.sourceTimestamp === "string" ? { sourceTimestamp: payload.sourceTimestamp } : {}),
    ...(typeof payload.status === "string" && (WORKSPACE_CANDIDATE_STATUSES as readonly string[]).includes(payload.status) ? { status: payload.status as WorkspaceCandidateStatus } : {}),
    ...(typeof payload.dedupeKey === "string" ? { dedupeKey: payload.dedupeKey } : {}),
    ...(typeof payload.suggestedAction === "string" ? { suggestedAction: payload.suggestedAction } : {}),
    ...(typeof payload.createdBy === "string" ? { createdBy: payload.createdBy } : {}),
  };
}

export function registerWorkspaceCandidateRoutes(ctx: ApiRoutesContext): void {
  const { router } = ctx;

  router.get("/workspace/candidates", async (req, res) => {
    try {
      const store = await ctx.getScopedStore(req);
      res.json(store.listWorkspaceCandidates(parseStatuses(req.query.status)));
    } catch (error) {
      rethrowAsApiError(error, "Failed to list workspace candidates");
    }
  });

  router.post("/workspace/candidates", async (req, res) => {
    try {
      const store = await ctx.getScopedStore(req);
      res.status(201).json(store.createWorkspaceCandidate(parseCandidateCreateInput(req.body)));
    } catch (error) {
      rethrowAsApiError(error, "Failed to create workspace candidate");
    }
  });

  router.post("/workspace/candidates/dev-seed", async (req, res) => {
    try {
      const store = await ctx.getScopedStore(req);
      const created = store.createWorkspaceCandidate({
        source: { provider: "manual", externalId: "demo-workspace-candidate", label: "Manual seed" },
        title: "Demo external request for Workspace triage",
        summary: "A stubbed candidate item used to validate the Workspace triage inbox without Slack/Jira/Notion adapters.",
        sourceLink: "https://example.com/fusion/workspace-candidate",
        suggestedAction: "Review and convert if this should become Fusion work.",
        dedupeKey: "manual:demo-workspace-candidate",
        createdBy: "dev-seed",
      });
      res.status(201).json(created);
    } catch (error) {
      rethrowAsApiError(error, "Failed to seed workspace candidate");
    }
  });

  router.get("/workspace/candidates/sources", async (_req, res) => {
    try {
      const adapters = createWorkspaceSourceAdapters();
      res.json(adapters.map((adapter) => ({
        provider: adapter.provider,
        label: adapter.label,
        configured: adapter.isConfigured({}),
      })));
    } catch (error) {
      rethrowAsApiError(error, "Failed to list workspace candidate sources");
    }
  });

  router.post("/workspace/candidates/sources/refresh", async (req, res) => {
    try {
      const payload = req.body && typeof req.body === "object" ? req.body as Record<string, unknown> : {};
      const store = await ctx.getScopedStore(req);
      const adapters = createWorkspaceSourceAdapters();
      const mockItemsByProvider = payload.mockItemsByProvider && typeof payload.mockItemsByProvider === "object"
        ? payload.mockItemsByProvider as Record<string, unknown>
        : {};
      const results = [];
      for (const adapter of adapters) {
        const result = await adapter.refresh({ mockItems: parseMockItems(mockItemsByProvider[adapter.provider]) });
        const candidates = result.candidates.map((candidate) => store.createWorkspaceCandidate(candidate));
        results.push({ ...result, candidates, importedCount: candidates.length });
      }
      res.json({ results });
    } catch (error) {
      rethrowAsApiError(error, "Failed to refresh workspace candidate sources");
    }
  });

  router.post("/workspace/candidates/sources/:provider/refresh", async (req, res) => {
    try {
      const provider = parseSourceProvider(req.params.provider);
      const adapter = getWorkspaceSourceAdapter(provider);
      if (!adapter) throw badRequest(`Unsupported workspace source provider: ${provider}`);
      const payload = req.body && typeof req.body === "object" ? req.body as Record<string, unknown> : {};
      const result = await adapter.refresh({ mockItems: parseMockItems(payload.mockItems) });
      const store = await ctx.getScopedStore(req);
      const candidates = result.candidates.map((candidate) => store.createWorkspaceCandidate(candidate));
      res.json({ ...result, candidates, importedCount: candidates.length });
    } catch (error) {
      rethrowAsApiError(error, "Failed to refresh workspace candidate source");
    }
  });

  router.post("/workspace/candidates/pull", async (req, res) => {
    try {
      const payload = req.body && typeof req.body === "object" ? req.body as Record<string, unknown> : {};
      const provider = typeof payload.provider === "string" ? payload.provider : MANUAL_CONNECTOR_PROVIDER;

      if (provider !== MANUAL_CONNECTOR_PROVIDER) {
        throw badRequest(`Connector provider "${provider}" is not configured. Only "manual" is currently supported.`);
      }

      const items = fetchManualConnectorItems();
      const connector: WorkspaceConnectorConfig = { provider, label: "Manual" };
      const store = await ctx.getScopedStore(req);
      const result = store.pullWorkspaceCandidates(connector, items);
      res.json(result);
    } catch (error) {
      rethrowAsApiError(error, "Failed to pull workspace candidates");
    }
  });

  router.patch("/workspace/candidates/:id/status", async (req, res) => {
    try {
      const payload = req.body && typeof req.body === "object" ? req.body as Record<string, unknown> : {};
      if (typeof payload.status !== "string" || !(WORKSPACE_CANDIDATE_STATUSES as readonly string[]).includes(payload.status)) {
        throw badRequest("Valid status is required");
      }
      const store = await ctx.getScopedStore(req);
      res.json(store.updateWorkspaceCandidateStatus(req.params.id, {
        status: payload.status as WorkspaceCandidateStatus,
        ...(typeof payload.snoozedUntil === "string" ? { snoozedUntil: payload.snoozedUntil } : {}),
        ...(typeof payload.updatedBy === "string" ? { updatedBy: payload.updatedBy } : {}),
      }));
    } catch (error) {
      if (error instanceof Error && error.message.includes("not found")) throw notFound(error.message);
      rethrowAsApiError(error, "Failed to update workspace candidate");
    }
  });

  router.post("/workspace/candidates/:id/convert", async (req, res) => {
    try {
      const payload = req.body && typeof req.body === "object" ? req.body as Record<string, unknown> : {};
      const store = await ctx.getScopedStore(req);
      const result = await store.convertWorkspaceCandidateToTask(req.params.id, {
        ...(typeof payload.column === "string" && isColumn(payload.column) ? { column: payload.column } : {}),
        ...(typeof payload.updatedBy === "string" ? { updatedBy: payload.updatedBy } : {}),
      });
      res.status(201).json(result);
    } catch (error) {
      if (error instanceof Error && error.message.includes("not found")) throw notFound(error.message);
      rethrowAsApiError(error, "Failed to convert workspace candidate");
    }
  });
}
