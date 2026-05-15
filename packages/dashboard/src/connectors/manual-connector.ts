import type { WorkspaceCandidateCreateInput } from "@fusion/core";

export const MANUAL_CONNECTOR_PROVIDER = "manual";

export function fetchManualConnectorItems(): WorkspaceCandidateCreateInput[] {
  return [
    {
      source: { provider: "manual", externalId: "manual-001", label: "Manual" },
      title: "Review Q2 planning doc",
      summary: "Kev flagged this for Workspace: the Q2 roadmap doc needs a review task.",
      sourceLink: "https://example.com/docs/q2-planning",
      sourceTimestamp: new Date().toISOString(),
      dedupeKey: "manual:manual-001",
      suggestedAction: "Convert to a review task if still relevant.",
      createdBy: "manual-connector",
    },
    {
      source: { provider: "manual", externalId: "manual-002", label: "Manual" },
      title: "Fix workspace sidebar scroll on mobile",
      summary: "Reported via chat: sidebar overflows on small screens.",
      sourceTimestamp: new Date().toISOString(),
      dedupeKey: "manual:manual-002",
      createdBy: "manual-connector",
    },
  ];
}
