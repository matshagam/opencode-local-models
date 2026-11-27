export type MemoryMode = "footprint" | "pressure";

export interface MemoryConfig {
  enabled: boolean;
  mode: MemoryMode;
  minAvailableBytes: number;
  headroomBytes: number;
  kvPerTokenBytes: number;
  purgeable: boolean;
  countSwap: boolean;
}

export interface LaunchdConfig {
  label: string;
  plist: string;
}

export interface PluginConfig {
  modelsDir: string;
  bin: string | null;
  host: string;
  port: number;
  args: string[];
  logFile: string;
  refreshMs: number;
  sidebarWidth: number;
  title: string;
  logLines: number;
  memory: MemoryConfig;
  launchd: LaunchdConfig;
  nameMax: number;
}

export interface PluginOptions {
  modelsDir?: unknown;
  bin?: unknown;
  host?: unknown;
  port?: unknown;
  args?: unknown;
  logFile?: unknown;
  refreshMs?: unknown;
  sidebarWidth?: unknown;
  title?: unknown;
  logLines?: unknown;
  memory?: Record<string, unknown>;
  launchd?: Record<string, unknown>;
}

export interface ModelInfo {
  file: string;
  path: string;
  name: string;
}

export interface ServerInfo {
  pid: number;
  rssGiB: number;
  name: string;
  model: string | null;
  draftPath: string | null;
  draft: string | null;
  host: string;
  port: number;
  ctx: number | null;
  health?: string;
}

export interface PlistInfo {
  modelPath: string;
  draftPath: string | null;
  ctx: number | null;
}

export type AgentStatus = "tool" | "thinking" | "done" | "idle";

export interface AgentEntry {
  key: string;
  modelName: string;
  role: string;
  status: AgentStatus;
  running: boolean;
  tokens: number | null;
  startedAt: number;
  endedAt: number | null;
  tool: string;
  updatedAt: number;
}

export interface AgentRow {
  key: string;
  running: boolean;
  summary: string;
}

export interface MemoryReading {
  available: number;
  swapFree: number;
}

export interface MemoryVerdict {
  ok: boolean;
  need: number;
  available: number;
}

export interface PressureVerdict {
  ok: boolean;
  pressure?: number | null;
  available: number;
  minAvailable?: number;
  reason?: "pressure" | "low";
}

export type RowTone = "base" | "muted" | "success" | "error" | "warn";

export interface TextRow {
  kind: "text";
  text: string;
  tone: RowTone;
}

export interface ModelRow {
  kind: "model";
  model: ModelInfo;
  running: boolean;
  active: boolean;
  nested: boolean;
  draftUp: boolean;
  notice: boolean;
  marker: string;
  name: string;
  detail: string | null;
  agents: AgentRow[];
}

export type BlockRow = TextRow | ModelRow;

export interface Snapshot {
  servers: ServerInfo[];
  portBusy: boolean;
  checkedAt: number | null;
}

export interface Notice {
  file: string;
  until: number;
}

export interface RateSample {
  task: unknown;
  decoded: number;
  at: number;
}
