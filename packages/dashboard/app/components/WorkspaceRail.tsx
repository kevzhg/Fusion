import "./WorkspaceRail.css";
import { useCallback, useEffect, useState, type KeyboardEvent } from "react";
import type { Task, TaskDetail, WorkspaceCandidateItem, WorkspaceCandidateStatus } from "@fusion/core";
import { isColumn } from "@fusion/core";
import { convertWorkspaceCandidate, fetchWorkspaceCandidates, refreshWorkspaceCandidateSources, seedWorkspaceCandidate, updateWorkspaceCandidateStatus } from "../api";

type WorkspaceRailProps = {
  tasks: Task[];
  onOpenDetail: (task: Task | TaskDetail) => void;
  onPlanningMode?: (initialPlan: string) => void;
  projectId?: string;
  onCandidatesChanged?: () => Promise<void> | void;
};

const COLUMN_LABELS: Record<string, string> = {
  triage: "Triage",
  todo: "Todo",
  "in-progress": "In progress",
  "in-review": "In review",
  done: "Done",
  archived: "Archived",
};

const COLUMN_WEIGHT: Record<string, number> = {
  "in-progress": 0,
  "in-review": 1,
  todo: 2,
  triage: 3,
  done: 4,
  archived: 5,
};

const MAX_WORKSPACE_TASKS = 12;
const CANDIDATE_STATUS_LABELS: Record<WorkspaceCandidateStatus, string> = {
  new: "New",
  ready: "Ready",
  converted: "Converted",
  dismissed: "Dismissed",
  snoozed: "Snoozed",
  ignored: "Ignored",
};

function getTaskTitle(task: Task): string {
  return task.title?.trim() || task.description?.trim().split("\n")[0] || task.id;
}

function getTaskColumnLabel(task: Task): string {
  return COLUMN_LABELS[isColumn(task.column) ? task.column : "triage"] ?? task.column;
}

function getOwnerLabel(task: Task): string | null {
  if (task.assignedAgentId) return `Agent ${task.assignedAgentId}`;
  if (task.assigneeUserId) return task.assigneeUserId === "requesting-user" ? "Requester" : `User ${task.assigneeUserId}`;
  if (task.checkedOutBy) return `Checked out by ${task.checkedOutBy}`;
  return null;
}

function getRecencyLabel(task: Task, now = Date.now()): string {
  const timestamp = Date.parse(task.updatedAt || task.createdAt);
  if (!Number.isFinite(timestamp)) return "Updated recently";

  const elapsedMs = Math.max(0, now - timestamp);
  const elapsedMinutes = Math.floor(elapsedMs / 60000);
  if (elapsedMinutes < 1) return "Updated just now";
  if (elapsedMinutes < 60) return `Updated ${elapsedMinutes}m ago`;

  const elapsedHours = Math.floor(elapsedMinutes / 60);
  if (elapsedHours < 24) return `Updated ${elapsedHours}h ago`;

  const elapsedDays = Math.floor(elapsedHours / 24);
  if (elapsedDays < 14) return `Updated ${elapsedDays}d ago`;

  return `Updated ${new Date(timestamp).toLocaleDateString(undefined, { month: "short", day: "numeric" })}`;
}

function getTaskWeight(task: Task): number {
  const column = isColumn(task.column) ? task.column : "triage";
  return COLUMN_WEIGHT[column] ?? COLUMN_WEIGHT.triage;
}

function sortWorkspaceTasks(tasks: Task[]): Task[] {
  return [...tasks].sort((left, right) => {
    const columnDelta = getTaskWeight(left) - getTaskWeight(right);
    if (columnDelta !== 0) return columnDelta;

    const updatedDelta = Date.parse(right.updatedAt || right.createdAt) - Date.parse(left.updatedAt || left.createdAt);
    if (Number.isFinite(updatedDelta) && updatedDelta !== 0) return updatedDelta;

    return left.id.localeCompare(right.id);
  });
}

export function WorkspaceRail({ tasks, onOpenDetail, onPlanningMode, projectId, onCandidatesChanged }: WorkspaceRailProps) {
  const [composerValue, setComposerValue] = useState("");
  const [candidates, setCandidates] = useState<WorkspaceCandidateItem[]>([]);
  const [candidateError, setCandidateError] = useState<string | null>(null);
  const [candidateBusyId, setCandidateBusyId] = useState<string | null>(null);
  const workspaceTasks = sortWorkspaceTasks(tasks).slice(0, MAX_WORKSPACE_TASKS);
  const trimmedComposerValue = composerValue.trim();
  const canStartPlanning = Boolean(onPlanningMode && trimmedComposerValue);

  const loadCandidates = useCallback(async () => {
    try {
      setCandidateError(null);
      setCandidates(await fetchWorkspaceCandidates(projectId, ["new", "ready", "snoozed"]));
    } catch (error) {
      setCandidateError(error instanceof Error ? error.message : "Failed to load workspace candidates");
    }
  }, [projectId]);

  useEffect(() => {
    void loadCandidates();
  }, [loadCandidates]);

  const handleCandidateStatus = useCallback(async (candidate: WorkspaceCandidateItem, status: WorkspaceCandidateStatus) => {
    try {
      setCandidateBusyId(candidate.id);
      const snoozedUntil = status === "snoozed" ? new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString() : undefined;
      await updateWorkspaceCandidateStatus(candidate.id, status, { projectId, snoozedUntil });
      await loadCandidates();
    } catch (error) {
      setCandidateError(error instanceof Error ? error.message : "Failed to update workspace candidate");
    } finally {
      setCandidateBusyId(null);
    }
  }, [loadCandidates, projectId]);

  const handleConvertCandidate = useCallback(async (candidate: WorkspaceCandidateItem) => {
    try {
      setCandidateBusyId(candidate.id);
      await convertWorkspaceCandidate(candidate.id, { projectId });
      await loadCandidates();
      await onCandidatesChanged?.();
    } catch (error) {
      setCandidateError(error instanceof Error ? error.message : "Failed to convert workspace candidate");
    } finally {
      setCandidateBusyId(null);
    }
  }, [loadCandidates, onCandidatesChanged, projectId]);

  const handleRefreshSources = useCallback(async () => {
    try {
      setCandidateBusyId("refresh-sources");
      const response = await refreshWorkspaceCandidateSources(projectId);
      const warnings = response.results.flatMap((result) => result.warnings);
      setCandidateError(warnings.length > 0 ? warnings.join(" ") : null);
      await loadCandidates();
    } catch (error) {
      setCandidateError(error instanceof Error ? error.message : "Failed to refresh workspace sources");
    } finally {
      setCandidateBusyId(null);
    }
  }, [loadCandidates, projectId]);

  const handleSeedCandidate = useCallback(async () => {
    try {
      setCandidateBusyId("seed");
      await seedWorkspaceCandidate(projectId);
      await loadCandidates();
    } catch (error) {
      setCandidateError(error instanceof Error ? error.message : "Failed to seed workspace candidate");
    } finally {
      setCandidateBusyId(null);
    }
  }, [loadCandidates, projectId]);

  const handleStartPlanning = useCallback(() => {
    if (!onPlanningMode || !trimmedComposerValue) return;
    onPlanningMode(trimmedComposerValue);
    setComposerValue("");
  }, [onPlanningMode, trimmedComposerValue]);

  const handleComposerKeyDown = useCallback((event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || event.shiftKey) return;
    event.preventDefault();
    handleStartPlanning();
  }, [handleStartPlanning]);

  return (
    <aside className="workspace-rail" aria-label="Workspace">
      <div className="workspace-rail__header">
        <p className="workspace-rail__eyebrow">Workspace</p>
        <h2 className="workspace-rail__title">Fusion work</h2>
        <p className="workspace-rail__subtitle">Existing tasks surfaced alongside the board.</p>
      </div>

      <section className="workspace-composer" aria-label="Workspace task composer">
        <div className="workspace-composer__heading-row">
          <h3 className="workspace-composer__title">Capture work</h3>
          <span className="workspace-composer__badge">Planning</span>
        </div>
        <p className="workspace-composer__hint">
          Try “make a task for …”. Ambiguous ideas open the guided planner before creating a task.
        </p>
        <textarea
          className="workspace-composer__input"
          value={composerValue}
          onChange={(event) => setComposerValue(event.target.value)}
          onKeyDown={handleComposerKeyDown}
          placeholder="Make a task for…"
          rows={3}
          aria-label="Describe work to plan"
          data-testid="workspace-composer-input"
        />
        <button
          type="button"
          className="btn btn-sm workspace-composer__submit"
          onClick={handleStartPlanning}
          disabled={!canStartPlanning}
          data-testid="workspace-composer-start"
        >
          Start task chat
        </button>
      </section>

      <section className="workspace-candidates" aria-label="External candidate triage inbox">
        <div className="workspace-candidates__heading-row">
          <h3 className="workspace-candidates__title">External triage</h3>
          <div className="workspace-candidates__source-actions">
            <button
              type="button"
              className="btn btn-sm btn-secondary workspace-candidates__refresh"
              onClick={handleRefreshSources}
              disabled={candidateBusyId === "refresh-sources"}
            >
              Refresh sources
            </button>
            <button
              type="button"
              className="btn btn-sm btn-secondary workspace-candidates__seed"
              onClick={handleSeedCandidate}
              disabled={candidateBusyId === "seed"}
            >
              Seed demo
            </button>
          </div>
        </div>
        <p className="workspace-candidates__hint">Review external messages/cards before sending them into Fusion.</p>
        {candidateError ? <p className="workspace-candidates__error" role="alert">{candidateError}</p> : null}
        {candidates.length > 0 ? (
          <ul className="workspace-candidates__list">
            {candidates.map((candidate) => {
              const busy = candidateBusyId === candidate.id;
              return (
                <li key={candidate.id} className="workspace-candidate">
                  <div className="workspace-candidate__topline">
                    <span className="workspace-candidate__source">{candidate.source.label || candidate.source.provider}</span>
                    <span className="workspace-candidate__status">{CANDIDATE_STATUS_LABELS[candidate.status]}</span>
                  </div>
                  <p className="workspace-candidate__title">Candidate: {candidate.title}</p>
                  <p className="workspace-candidate__summary">{candidate.summary || candidate.body || candidate.suggestedAction || "No summary provided."}</p>
                  <div className="workspace-candidate__meta">
                    <span>{candidate.dedupeKey}</span>
                    {candidate.sourceLink ? <a href={candidate.sourceLink} target="_blank" rel="noreferrer">Source</a> : null}
                  </div>
                  <div className="workspace-candidate__actions">
                    <button type="button" className="btn btn-sm" disabled={busy} onClick={() => handleCandidateStatus(candidate, "ready")}>Ready</button>
                    <button type="button" className="btn btn-sm" disabled={busy} onClick={() => handleConvertCandidate(candidate)}>Convert</button>
                    <button type="button" className="btn btn-sm btn-secondary" disabled={busy} onClick={() => handleCandidateStatus(candidate, "snoozed")}>Snooze</button>
                    <button type="button" className="btn btn-sm btn-secondary" disabled={busy} onClick={() => handleCandidateStatus(candidate, "dismissed")}>Dismiss</button>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="workspace-candidates__empty">No external candidates yet.</p>
        )}
      </section>

      {workspaceTasks.length > 0 ? (
        <ul className="workspace-rail__list" aria-label="Workspace tasks">
          {workspaceTasks.map((task) => {
            const ownerLabel = getOwnerLabel(task);
            return (
              <li key={task.id} className="workspace-rail__item">
                <button
                  type="button"
                  className="workspace-task"
                  onClick={() => onOpenDetail(task)}
                  aria-label={`Open ${task.id}: ${getTaskTitle(task)}`}
                >
                  <span className="workspace-task__topline">
                    <span className="workspace-task__id">{task.id}</span>
                    <span className="workspace-task__status">{getTaskColumnLabel(task)}</span>
                  </span>
                  <span className="workspace-task__title">Task: {getTaskTitle(task)}</span>
                  <span className="workspace-task__signals">
                    {ownerLabel ? <span>{ownerLabel}</span> : <span>Unassigned</span>}
                    <span aria-hidden="true">•</span>
                    <span>{getRecencyLabel(task)}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="workspace-rail__empty">No Fusion tasks yet.</p>
      )}
    </aside>
  );
}

export const workspaceRailTestUtils = {
  sortWorkspaceTasks,
  getRecencyLabel,
};
