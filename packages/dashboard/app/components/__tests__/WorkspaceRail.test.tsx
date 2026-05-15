import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { WorkspaceRail } from "../WorkspaceRail";
import type { WorkspaceCandidateItem } from "@fusion/core";

const fetchWorkspaceCandidates = vi.fn();
const updateWorkspaceCandidateStatus = vi.fn();
const convertWorkspaceCandidate = vi.fn();
const refreshWorkspaceCandidateSources = vi.fn();
const seedWorkspaceCandidate = vi.fn();

vi.mock("../../api", () => ({
  fetchWorkspaceCandidates: (...args: unknown[]) => fetchWorkspaceCandidates(...args),
  updateWorkspaceCandidateStatus: (...args: unknown[]) => updateWorkspaceCandidateStatus(...args),
  convertWorkspaceCandidate: (...args: unknown[]) => convertWorkspaceCandidate(...args),
  refreshWorkspaceCandidateSources: (...args: unknown[]) => refreshWorkspaceCandidateSources(...args),
  seedWorkspaceCandidate: (...args: unknown[]) => seedWorkspaceCandidate(...args),
}));

const candidate: WorkspaceCandidateItem = {
  id: "WC-1",
  source: { provider: "jira", externalId: "PROJ-1", label: "Jira" },
  title: "External checkout bug",
  summary: "Checkout fails for a customer.",
  sourceLink: "https://jira.example/browse/PROJ-1",
  sourceTimestamp: "2026-05-15T00:00:00.000Z",
  status: "new",
  dedupeKey: "jira:PROJ-1",
  suggestedAction: "Convert if actionable",
  createdAt: "2026-05-15T00:00:00.000Z",
  updatedAt: "2026-05-15T00:00:00.000Z",
};

beforeEach(() => {
  fetchWorkspaceCandidates.mockReset().mockResolvedValue([candidate]);
  updateWorkspaceCandidateStatus.mockReset().mockResolvedValue({ ...candidate, status: "ready" });
  convertWorkspaceCandidate.mockReset().mockResolvedValue({ candidate: { ...candidate, status: "converted" }, task: { id: "FN-999" } });
  refreshWorkspaceCandidateSources.mockReset().mockResolvedValue({ results: [{ provider: "manual", label: "Manual", warnings: [] }] });
  seedWorkspaceCandidate.mockReset().mockResolvedValue({ ...candidate, id: "WC-seed" });
});

describe("WorkspaceRail", () => {
  it("renders external candidates separately from Fusion tasks", async () => {
    render(
      <WorkspaceRail
        tasks={[{
          id: "FN-1",
          title: "Existing task",
          description: "Existing task",
          column: "todo",
          dependencies: [],
          steps: [],
          currentStep: 0,
          log: [],
          createdAt: "2026-05-15T00:00:00.000Z",
          updatedAt: "2026-05-15T00:00:00.000Z",
        }]}
        onOpenDetail={vi.fn()}
      />,
    );

    const candidateRegion = await screen.findByRole("region", { name: /external candidate triage inbox/i });
    expect(within(candidateRegion).getByText("Candidate: External checkout bug")).toBeInTheDocument();
    expect(within(candidateRegion).getByText("jira:PROJ-1")).toBeInTheDocument();
    expect(screen.getByText("Task: Existing task")).toBeInTheDocument();
  });

  it("refreshes candidate sources without full reload", async () => {
    const user = userEvent.setup();
    render(<WorkspaceRail tasks={[]} onOpenDetail={vi.fn()} projectId="proj-1" />);

    await screen.findByText("Candidate: External checkout bug");
    await user.click(screen.getByRole("button", { name: "Refresh sources" }));

    expect(refreshWorkspaceCandidateSources).toHaveBeenCalledWith("proj-1");
    expect(fetchWorkspaceCandidates).toHaveBeenLastCalledWith("proj-1", ["new", "ready", "snoozed"]);
  });

  it("seeds demo candidates without full reload", async () => {
    const user = userEvent.setup();
    render(<WorkspaceRail tasks={[]} onOpenDetail={vi.fn()} projectId="proj-1" />);

    await screen.findByText("Candidate: External checkout bug");
    await user.click(screen.getByRole("button", { name: "Seed demo" }));

    expect(seedWorkspaceCandidate).toHaveBeenCalledWith("proj-1");
    expect(fetchWorkspaceCandidates).toHaveBeenLastCalledWith("proj-1", ["new", "ready", "snoozed"]);
  });

  it("updates and converts candidates from triage actions", async () => {
    const user = userEvent.setup();
    const onCandidatesChanged = vi.fn();
    render(<WorkspaceRail tasks={[]} onOpenDetail={vi.fn()} projectId="proj-1" onCandidatesChanged={onCandidatesChanged} />);

    await screen.findByText("Candidate: External checkout bug");
    await user.click(screen.getByRole("button", { name: "Ready" }));
    expect(updateWorkspaceCandidateStatus).toHaveBeenCalledWith("WC-1", "ready", expect.objectContaining({ projectId: "proj-1" }));

    await user.click(screen.getByRole("button", { name: "Convert" }));
    expect(convertWorkspaceCandidate).toHaveBeenCalledWith("WC-1", { projectId: "proj-1" });
    expect(onCandidatesChanged).toHaveBeenCalled();
  });
});
