import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { JiraWorkspaceSourceAdapter, SlackWorkspaceSourceAdapter, createWorkspaceSourceAdapters } from "../workspace-source-adapters.js";
import { createTaskStoreTestHarness } from "./store-test-helpers.js";

const harness = createTaskStoreTestHarness();

beforeEach(harness.beforeEach);
afterEach(harness.afterEach);

describe("workspace source adapters", () => {
  it("exposes Slack, Jira, and Notion adapters with explicit unconfigured placeholders", async () => {
    const adapters = createWorkspaceSourceAdapters();
    expect(adapters.map((adapter) => adapter.provider)).toEqual(["slack", "jira", "notion"]);

    const results = await Promise.all(adapters.map((adapter) => adapter.refresh({ env: {} })));

    expect(results).toHaveLength(3);
    for (const result of results) {
      expect(result.configured).toBe(false);
      expect(result.candidates).toEqual([]);
      expect(result.warnings[0]).toContain("not configured");
    }
  });

  it("normalizes mocked source items and dedupes them through workspace candidates", () => {
    const adapter = new SlackWorkspaceSourceAdapter();

    return adapter.refresh({
      env: {},
      now: () => new Date("2026-05-15T00:00:00.000Z"),
      mockItems: [{
        id: "C123:1715800000.000100",
        title: "Please fix onboarding copy",
        body: "Please fix onboarding copy before launch.",
        url: "https://slack.example/archives/C123/p1715800000000100",
        timestamp: "2026-05-14T12:00:00.000Z",
      }],
    }).then((result) => {
      expect(result.configured).toBe(true);
      expect(result.candidates[0]).toMatchObject({
        source: { provider: "slack", externalId: "C123:1715800000.000100", label: "Slack mock" },
        title: "Please fix onboarding copy",
        dedupeKey: "slack:C123:1715800000.000100",
        sourceLink: "https://slack.example/archives/C123/p1715800000000100",
        suggestedAction: "Review this Slack item and convert it manually if it should become Fusion work.",
      });

      const first = harness.store().createWorkspaceCandidate(result.candidates[0]);
      const second = harness.store().createWorkspaceCandidate({ ...result.candidates[0], summary: "Updated from refresh" });
      expect(second.id).toBe(first.id);
      expect(second.summary).toBe("Updated from refresh");
      expect(harness.store().listWorkspaceCandidates()).toHaveLength(1);
    });
  });

  it("maps Jira API issues into workspace candidate create inputs", async () => {
    const adapter = new JiraWorkspaceSourceAdapter();
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      issues: [{
        id: "10001",
        key: "PROJ-123",
        fields: {
          summary: "Ship adapter architecture",
          updated: "2026-05-14T10:30:00.000+0000",
        },
      }],
    }), { status: 200 }));

    const result = await adapter.refresh({
      env: {
        FUSION_WORKSPACE_JIRA_BASE_URL: "https://jira.example",
        FUSION_WORKSPACE_JIRA_EMAIL: "kev@example.com",
        FUSION_WORKSPACE_JIRA_API_TOKEN: "secret-token",
      },
      fetch: fetchMock as unknown as typeof fetch,
    });

    expect(result.warnings).toEqual([]);
    expect(result.candidates[0]).toMatchObject({
      source: { provider: "jira", externalId: "PROJ-123", label: "Jira" },
      title: "PROJ-123: Ship adapter architecture",
      summary: "Ship adapter architecture",
      sourceLink: "https://jira.example/browse/PROJ-123",
      dedupeKey: "jira:PROJ-123",
      suggestedAction: "Review this Jira issue and convert it manually if it should enter the Fusion queue.",
    });
    expect(fetchMock.mock.calls[0][0]).toContain("/rest/api/3/search");
  });
});
