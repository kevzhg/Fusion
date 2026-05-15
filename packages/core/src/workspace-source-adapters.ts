import { Buffer } from "node:buffer";
import type { WorkspaceCandidateCreateInput } from "./types.js";

export type WorkspaceExternalSourceProvider = "slack" | "jira" | "notion";

export const WORKSPACE_EXTERNAL_SOURCE_PROVIDERS: readonly WorkspaceExternalSourceProvider[] = ["slack", "jira", "notion"] as const;

export interface WorkspaceSourceMockItem {
  id?: string;
  title?: string;
  body?: string;
  summary?: string;
  url?: string;
  timestamp?: string;
  suggestedAction?: string;
  raw?: unknown;
}

export interface WorkspaceSourceAdapterConfig {
  env?: Record<string, string | undefined>;
  mockItems?: WorkspaceSourceMockItem[];
  fetch?: typeof fetch;
  now?: () => Date;
}

export interface WorkspaceSourceRefreshResult {
  provider: WorkspaceExternalSourceProvider;
  label: string;
  configured: boolean;
  candidates: WorkspaceCandidateCreateInput[];
  warnings: string[];
}

export interface WorkspaceSourceAdapter {
  provider: WorkspaceExternalSourceProvider;
  label: string;
  isConfigured(config: WorkspaceSourceAdapterConfig): boolean;
  refresh(config?: WorkspaceSourceAdapterConfig): Promise<WorkspaceSourceRefreshResult>;
}

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as JsonRecord : undefined;
}

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(asRecord(value));
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function env(config: WorkspaceSourceAdapterConfig | undefined, key: string): string | undefined {
  return config?.env?.[key] ?? process.env[key];
}

function nowIso(config: WorkspaceSourceAdapterConfig | undefined): string {
  return (config?.now?.() ?? new Date()).toISOString();
}

function normalizeTimestamp(value: string | undefined, fallback: string): string {
  if (!value) return fallback;
  const numeric = Number(value);
  if (Number.isFinite(numeric)) {
    // Slack timestamps are seconds with a fractional component.
    return new Date(numeric * 1000).toISOString();
  }
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : fallback;
}

function truncate(value: string | undefined, max = 240): string | undefined {
  if (!value) return undefined;
  return value.length <= max ? value : `${value.slice(0, max - 1)}…`;
}

function mockCandidates(provider: WorkspaceExternalSourceProvider, label: string, config: WorkspaceSourceAdapterConfig | undefined): WorkspaceCandidateCreateInput[] | undefined {
  if (!config?.mockItems) return undefined;
  const fallbackTimestamp = nowIso(config);
  return config.mockItems.map((item, index) => {
    const externalId = item.id?.trim() || `mock-${index + 1}`;
    const title = item.title?.trim() || item.summary?.trim() || item.body?.trim().split("\n")[0] || `${label} mock item ${index + 1}`;
    return {
      source: { provider, externalId, label: `${label} mock` },
      title,
      ...(item.body?.trim() ? { body: item.body.trim() } : {}),
      ...(item.summary?.trim() ? { summary: item.summary.trim() } : {}),
      ...(item.url?.trim() ? { sourceLink: item.url.trim() } : {}),
      sourceTimestamp: normalizeTimestamp(item.timestamp, fallbackTimestamp),
      dedupeKey: `${provider}:${externalId}`,
      suggestedAction: item.suggestedAction?.trim() || `Review this ${label} item and convert it manually if it should become Fusion work.`,
      createdBy: `${provider}-adapter`,
    };
  });
}

async function fetchJson(fetchImpl: typeof fetch, url: string, init: RequestInit): Promise<unknown> {
  const response = await fetchImpl(url, init);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json() as Promise<unknown>;
}

abstract class BaseWorkspaceSourceAdapter implements WorkspaceSourceAdapter {
  abstract provider: WorkspaceExternalSourceProvider;
  abstract label: string;
  abstract isConfigured(config: WorkspaceSourceAdapterConfig): boolean;
  protected abstract fetchConfigured(config: WorkspaceSourceAdapterConfig): Promise<WorkspaceCandidateCreateInput[]>;

  async refresh(config: WorkspaceSourceAdapterConfig = {}): Promise<WorkspaceSourceRefreshResult> {
    const mocked = mockCandidates(this.provider, this.label, config);
    if (mocked) {
      return { provider: this.provider, label: this.label, configured: true, candidates: mocked, warnings: [] };
    }

    if (!this.isConfigured(config)) {
      return {
        provider: this.provider,
        label: this.label,
        configured: false,
        candidates: [],
        warnings: [`${this.label} is not configured. Add explicit ${this.label} workspace source credentials/settings or use mockItems for a safe test refresh.`],
      };
    }

    try {
      return { provider: this.provider, label: this.label, configured: true, candidates: await this.fetchConfigured(config), warnings: [] };
    } catch (error) {
      return {
        provider: this.provider,
        label: this.label,
        configured: true,
        candidates: [],
        warnings: [`${this.label} refresh failed: ${error instanceof Error ? error.message : String(error)}`],
      };
    }
  }
}

export class SlackWorkspaceSourceAdapter extends BaseWorkspaceSourceAdapter {
  provider = "slack" as const;
  label = "Slack";

  isConfigured(config: WorkspaceSourceAdapterConfig): boolean {
    return Boolean(env(config, "FUSION_WORKSPACE_SLACK_BOT_TOKEN") && env(config, "FUSION_WORKSPACE_SLACK_CHANNEL_IDS"));
  }

  protected async fetchConfigured(config: WorkspaceSourceAdapterConfig): Promise<WorkspaceCandidateCreateInput[]> {
    const token = env(config, "FUSION_WORKSPACE_SLACK_BOT_TOKEN")!;
    const channels = env(config, "FUSION_WORKSPACE_SLACK_CHANNEL_IDS")!.split(",").map((item) => item.trim()).filter(Boolean);
    const fetchImpl = config.fetch ?? fetch;
    const fallbackTimestamp = nowIso(config);
    const candidates: WorkspaceCandidateCreateInput[] = [];
    for (const channel of channels) {
      const json = asRecord(await fetchJson(fetchImpl, `https://slack.com/api/conversations.history?channel=${encodeURIComponent(channel)}&limit=25`, {
        headers: { Authorization: `Bearer ${token}` },
      }));
      if (json?.ok === false) throw new Error(asString(json.error) ?? "Slack API returned ok=false");
      for (const message of asArray(json?.messages).filter(isRecord)) {
        const ts = asString(message.ts) ?? asString(message.client_msg_id) ?? `${channel}-${candidates.length}`;
        const text = asString(message.text) ?? "Slack message";
        candidates.push({
          source: { provider: this.provider, externalId: `${channel}:${ts}`, label: `Slack #${channel}` },
          title: truncate(text.replace(/\s+/g, " "), 96) ?? "Slack message",
          body: text,
          summary: truncate(text),
          sourceTimestamp: normalizeTimestamp(ts, fallbackTimestamp),
          dedupeKey: `${this.provider}:${channel}:${ts}`,
          suggestedAction: "Review this Slack message and convert it manually if it represents actionable Fusion work.",
          createdBy: "slack-adapter",
        });
      }
    }
    return candidates;
  }
}

export class JiraWorkspaceSourceAdapter extends BaseWorkspaceSourceAdapter {
  provider = "jira" as const;
  label = "Jira";

  isConfigured(config: WorkspaceSourceAdapterConfig): boolean {
    return Boolean(env(config, "FUSION_WORKSPACE_JIRA_BASE_URL") && env(config, "FUSION_WORKSPACE_JIRA_EMAIL") && env(config, "FUSION_WORKSPACE_JIRA_API_TOKEN"));
  }

  protected async fetchConfigured(config: WorkspaceSourceAdapterConfig): Promise<WorkspaceCandidateCreateInput[]> {
    const baseUrl = env(config, "FUSION_WORKSPACE_JIRA_BASE_URL")!.replace(/\/$/, "");
    const email = env(config, "FUSION_WORKSPACE_JIRA_EMAIL")!;
    const token = env(config, "FUSION_WORKSPACE_JIRA_API_TOKEN")!;
    const jql = env(config, "FUSION_WORKSPACE_JIRA_JQL") || "assignee = currentUser() AND resolution = Unresolved ORDER BY updated DESC";
    const fetchImpl = config.fetch ?? fetch;
    const json = asRecord(await fetchJson(fetchImpl, `${baseUrl}/rest/api/3/search?maxResults=25&jql=${encodeURIComponent(jql)}`, {
      headers: { Authorization: `Basic ${Buffer.from(`${email}:${token}`).toString("base64")}`, Accept: "application/json" },
    }));
    return asArray(json?.issues).filter(isRecord).map((issue) => {
      const fields = asRecord(issue.fields) ?? {};
      const key = asString(issue.key) ?? asString(issue.id) ?? "unknown";
      const title = asString(fields.summary) ?? `Jira issue ${key}`;
      return {
        source: { provider: this.provider, externalId: key, label: "Jira" },
        title: `${key}: ${title}`,
        summary: title,
        sourceLink: `${baseUrl}/browse/${encodeURIComponent(key)}`,
        sourceTimestamp: normalizeTimestamp(asString(fields.updated) ?? asString(fields.created), nowIso(config)),
        dedupeKey: `${this.provider}:${key}`,
        suggestedAction: "Review this Jira issue and convert it manually if it should enter the Fusion queue.",
        createdBy: "jira-adapter",
      };
    });
  }
}

export class NotionWorkspaceSourceAdapter extends BaseWorkspaceSourceAdapter {
  provider = "notion" as const;
  label = "Notion";

  isConfigured(config: WorkspaceSourceAdapterConfig): boolean {
    return Boolean(env(config, "FUSION_WORKSPACE_NOTION_TOKEN") && env(config, "FUSION_WORKSPACE_NOTION_DATABASE_ID"));
  }

  protected async fetchConfigured(config: WorkspaceSourceAdapterConfig): Promise<WorkspaceCandidateCreateInput[]> {
    const token = env(config, "FUSION_WORKSPACE_NOTION_TOKEN")!;
    const databaseId = env(config, "FUSION_WORKSPACE_NOTION_DATABASE_ID")!;
    const fetchImpl = config.fetch ?? fetch;
    const json = asRecord(await fetchJson(fetchImpl, `https://api.notion.com/v1/databases/${encodeURIComponent(databaseId)}/query`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Notion-Version": "2022-06-28", "Content-Type": "application/json" },
      body: JSON.stringify({ page_size: 25 }),
    }));
    return asArray(json?.results).filter(isRecord).map((page) => {
      const id = asString(page.id) ?? "unknown";
      const properties = asRecord(page.properties) ?? {};
      const title = extractNotionTitle(properties) ?? `Notion page ${id}`;
      return {
        source: { provider: this.provider, externalId: id, label: "Notion" },
        title,
        summary: title,
        ...(asString(page.url) ? { sourceLink: asString(page.url) } : {}),
        sourceTimestamp: normalizeTimestamp(asString(page.last_edited_time) ?? asString(page.created_time), nowIso(config)),
        dedupeKey: `${this.provider}:${id}`,
        suggestedAction: "Review this Notion item and convert it manually if it should become Fusion work.",
        createdBy: "notion-adapter",
      };
    });
  }
}

function extractNotionTitle(properties: JsonRecord): string | undefined {
  for (const property of Object.values(properties).filter(isRecord)) {
    const title = asArray(property.title).filter(isRecord).map((part) => asString(asRecord(part.text)?.content) ?? asString(part.plain_text)).filter(Boolean).join("");
    if (title.trim()) return title.trim();
  }
  return undefined;
}

export function createWorkspaceSourceAdapters(): WorkspaceSourceAdapter[] {
  return [new SlackWorkspaceSourceAdapter(), new JiraWorkspaceSourceAdapter(), new NotionWorkspaceSourceAdapter()];
}

export function getWorkspaceSourceAdapter(provider: string, adapters = createWorkspaceSourceAdapters()): WorkspaceSourceAdapter | undefined {
  return adapters.find((adapter) => adapter.provider === provider);
}
