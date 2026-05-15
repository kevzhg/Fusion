// @vitest-environment node

import express from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createApiRoutes } from "../../routes.js";
import { request } from "../../test-request.js";

vi.mock("@fusion/engine", async () => {
  const actual = await vi.importActual<typeof import("@fusion/engine")>("@fusion/engine");
  return {
    ...actual,
    createFnAgent: vi.fn(async () => ({ session: { state: { messages: [] }, prompt: vi.fn(), dispose: vi.fn() } })),
    promptWithFallback: vi.fn(),
  };
});

function createMockStore() {
  return {
    getRootDir: vi.fn().mockReturnValue(process.cwd()),
    getFusionDir: vi.fn().mockReturnValue(`${process.cwd()}/.fusion-test`),
    listTasks: vi.fn().mockResolvedValue([]),
    searchTasks: vi.fn().mockResolvedValue([]),
    getSettings: vi.fn().mockResolvedValue({}),
    getSettingsFast: vi.fn().mockResolvedValue({}),
    getSettingsByScope: vi.fn().mockResolvedValue({ global: {}, project: {} }),
    getSettingsByScopeFast: vi.fn().mockResolvedValue({ global: {}, project: {} }),
    getGlobalSettingsStore: vi.fn(),
    getAgentLogs: vi.fn().mockResolvedValue([]),
    getAgentLogCount: vi.fn().mockResolvedValue(0),
    getAgentLogsByTimeRange: vi.fn().mockResolvedValue([]),
    getTaskDocuments: vi.fn().mockResolvedValue([]),
    getTaskDocument: vi.fn().mockResolvedValue(null),
    getTaskDocumentRevisions: vi.fn().mockResolvedValue([]),
    getAllDocuments: vi.fn().mockResolvedValue([]),
    listWorkflowSteps: vi.fn().mockResolvedValue([]),
    getMissionStore: vi.fn(),
    pullWorkspaceCandidates: vi.fn().mockReturnValue({ created: 2, skipped: 0, errors: [], connectorLabel: "Manual" }),
  } as any;
}

describe("workspace candidate pull route", () => {
  let app: express.Express;
  let mockStore: ReturnType<typeof createMockStore>;

  beforeEach(() => {
    vi.clearAllMocks();
    mockStore = createMockStore();
    app = express();
    app.use(express.json());
    app.use(createApiRoutes(mockStore));
  });

  it("POST /workspace/candidates/pull returns created/skipped counts", async () => {
    const res = await request(
      app,
      "POST",
      "/workspace/candidates/pull",
      JSON.stringify({}),
      { "content-type": "application/json" },
    );

    expect(res.status).toBe(200);
    expect((res.body as any).created).toBe(2);
    expect((res.body as any).skipped).toBe(0);
    expect((res.body as any).connectorLabel).toBe("Manual");
    expect(mockStore.pullWorkspaceCandidates).toHaveBeenCalledWith(
      { provider: "manual", label: "Manual" },
      expect.arrayContaining([expect.objectContaining({ dedupeKey: "manual:manual-001" })]),
    );
  });

  it("POST /workspace/candidates/pull rejects unknown provider with 400", async () => {
    const res = await request(
      app,
      "POST",
      "/workspace/candidates/pull",
      JSON.stringify({ provider: "slack" }),
      { "content-type": "application/json" },
    );

    expect(res.status).toBe(400);
    expect((res.body as any).error).toMatch(/not configured/);
  });
});
