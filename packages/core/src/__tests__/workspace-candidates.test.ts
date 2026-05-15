import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTaskStoreTestHarness } from "./store-test-helpers.js";

const harness = createTaskStoreTestHarness();

beforeEach(harness.beforeEach);
afterEach(harness.afterEach);

describe("workspace candidates", () => {
  it("persists candidate dedupe metadata and status updates", () => {
    const candidate = harness.store().createWorkspaceCandidate({
      source: { provider: "jira", externalId: "PROJ-123", label: "Jira" },
      title: "Fix checkout flow",
      summary: "Customer reported checkout failures.",
      sourceLink: "https://jira.example/browse/PROJ-123",
      suggestedAction: "Convert to a Fusion task",
    });

    expect(candidate.dedupeKey).toBe("jira:PROJ-123");
    expect(candidate.status).toBe("new");

    const updated = harness.store().updateWorkspaceCandidateStatus(candidate.id, {
      status: "ready",
      updatedBy: "test-user",
    });

    expect(updated.status).toBe("ready");
    expect(updated.updatedBy).toBe("test-user");
    expect(harness.store().listWorkspaceCandidates(["ready"]).map((item) => item.id)).toEqual([candidate.id]);
  });

  it("converts a candidate to a task with source metadata and marks it converted", async () => {
    const candidate = harness.store().createWorkspaceCandidate({
      source: { provider: "slack", externalId: "C123:456" },
      title: "Investigate onboarding bug",
      body: "A user cannot finish onboarding.",
      sourceLink: "https://slack.example/archives/C123/p456",
      dedupeKey: "slack:C123:456",
    });

    const result = await harness.store().convertWorkspaceCandidateToTask(candidate.id);

    expect(result.candidate.status).toBe("converted");
    expect(result.candidate.convertedTaskId).toBe(result.task.id);
    expect(result.task.title).toBe("Investigate onboarding bug");
    expect(result.task.sourceType).toBe("workspace_candidate");
    expect(result.task.sourceMetadata).toMatchObject({
      workspaceCandidateId: candidate.id,
      workspaceCandidateDedupeKey: "slack:C123:456",
      sourceLink: "https://slack.example/archives/C123/p456",
    });
  });
});
