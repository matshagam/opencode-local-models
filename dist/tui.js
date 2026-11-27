// src/tui.ts
import { define } from "@opencode/plugin/tui/plugin";
import { createSignal } from "solid-js";
import { openSync, existsSync as existsSync2, readFileSync as readFileSync2 } from "node:fs";
import { spawn } from "node:child_process";

// src/config.ts
import { homedir } from "node:os";
import { existsSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";

// src/util.ts
import { execFile } from "node:child_process";
function run(cmd, args, timeout = 4e3) {
  return new Promise((resolve) => {
    execFile(cmd, args, { maxBuffer: 8 * 1024 * 1024, timeout }, (err, out) => {
      resolve(err ? "" : String(out));
    });
  });
}
function argOf(tokens, names) {
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token === void 0) continue;
    if (names.includes(token) && tokens[i + 1]) return tokens[i + 1] ?? null;
    for (const name of names) {
      if (token.startsWith(name + "=")) return token.slice(name.length + 1);
    }
  }
  return null;
}
function baseName(path) {
  const file = String(path ?? "").split("/").pop() || "";
  return file.replace(/\.gguf$/i, "");
}
function sameModel(a, b) {
  if (!a || !b) return false;
  const norm = (value) => String(value).toLowerCase().replace(/\.gguf$/, "");
  return norm(a) === norm(b) || norm(a).includes(norm(b)) || norm(b).includes(norm(a));
}
function fmtCtx(ctx) {
  if (!ctx || !Number.isFinite(ctx)) return "ctx ?";
  if (ctx >= 1024) return `ctx ${Math.round(ctx / 1024)}k`;
  return `ctx ${ctx}`;
}
function fitName(name, max) {
  if (name.length <= max) return name;
  return name.slice(0, max - 1) + "\u2026";
}
function expandHome(value, home) {
  if (typeof value !== "string" || value.length === 0) return String(value ?? "");
  if (value === "~") return home;
  if (value.startsWith("~/")) return `${home}/${value.slice(2)}`;
  return value;
}

// src/config.ts
var HOME = homedir() || process.env.HOME || "";
var GIB = 1024 ** 3;
var DEFAULTS = {
  modelsDir: join(HOME, "llm", "models"),
  // null — искать llama-server самому: ~/llm/bin/<версия>, PATH, Homebrew.
  bin: null,
  host: "127.0.0.1",
  port: 1234,
  // -c 12288: на 16384 draft вытесняет основную модель (OOM на генерации)
  args: [
    "-c",
    "12288",
    // 99 = все слои на GPU: верно для любой карты, llama.cpp обрежет по модели.
    "-ngl",
    "99",
    "-fa",
    "on",
    "-np",
    "1",
    "-ctk",
    "q8_0",
    "-ctv",
    "q8_0",
    "--jinja"
  ],
  logFile: join(HOME, "llm", "llama-server.log"),
  refreshMs: 5e3,
  sidebarWidth: 40,
  title: "Local server",
  logLines: 40,
  // Перед запуском проверяем, выдержит ли система ещё одну модель.
  // "footprint" — файл модели + draft + KV по ctx + запас против свободной
  // памяти; "pressure" — только давление памяти и нижний порог.
  memory: {
    enabled: true,
    mode: "footprint",
    minAvailableGb: 2,
    headroomGb: 1,
    kvPerTokenKb: 64,
    purgeable: true,
    countSwap: false
  },
  launchd: {
    label: "local.llm.llama-server",
    plist: join(HOME, "Library", "LaunchAgents", "local.llm.llama-server.plist")
  }
};
function pick(value, fallback) {
  return value === void 0 || value === null ? fallback : value;
}
function newestFirst(a, b) {
  const left = String(a).match(/\d+/g)?.map(Number) ?? [];
  const right = String(b).match(/\d+/g)?.map(Number) ?? [];
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const diff = (right[i] ?? -1) - (left[i] ?? -1);
    if (diff !== 0) return diff;
  }
  return String(b).localeCompare(String(a));
}
function findServerBin({
  home = HOME,
  pathEnv = process.env.PATH ?? "",
  exists = existsSync,
  readdir = readdirSync
} = {}) {
  const binRoot = join(home, "llm", "bin");
  let versions = [];
  try {
    versions = readdir(binRoot).sort(newestFirst);
  } catch {
    versions = [];
  }
  for (const version of versions) {
    const candidate = join(binRoot, version, "llama-server");
    if (exists(candidate)) return candidate;
  }
  for (const dir of pathEnv.split(":")) {
    if (!dir) continue;
    const candidate = join(dir, "llama-server");
    if (exists(candidate)) return candidate;
  }
  for (const candidate of [
    "/opt/homebrew/bin/llama-server",
    "/usr/local/bin/llama-server"
  ]) {
    if (exists(candidate)) return candidate;
  }
  return null;
}
function loadConfig(options = {}) {
  const launchd = { ...DEFAULTS.launchd, ...options.launchd ?? {} };
  const memory = { ...DEFAULTS.memory, ...options.memory ?? {} };
  const modelsDir = expandHome(pick(options.modelsDir, DEFAULTS.modelsDir), HOME);
  const plistCandidates = [
    expandHome(String(launchd.plist), HOME),
    join(dirname(modelsDir), `${launchd.label}.plist`)
  ];
  const sidebarWidth = Math.max(
    20,
    Number(pick(options.sidebarWidth, DEFAULTS.sidebarWidth)) || DEFAULTS.sidebarWidth
  );
  return {
    modelsDir,
    bin: options.bin ? expandHome(String(options.bin), HOME) : findServerBin(),
    host: String(pick(options.host, DEFAULTS.host)),
    port: Number(pick(options.port, DEFAULTS.port)) || DEFAULTS.port,
    args: Array.isArray(options.args) ? options.args.map(String) : DEFAULTS.args,
    logFile: expandHome(pick(options.logFile, DEFAULTS.logFile), HOME),
    refreshMs: Math.max(
      1e3,
      Number(pick(options.refreshMs, DEFAULTS.refreshMs)) || DEFAULTS.refreshMs
    ),
    sidebarWidth,
    title: String(pick(options.title, DEFAULTS.title)),
    logLines: Math.max(
      5,
      Number(pick(options.logLines, DEFAULTS.logLines)) || DEFAULTS.logLines
    ),
    memory: {
      enabled: memory.enabled !== false,
      // Прежний "size" — это footprint без KV; отдельного режима не держим.
      mode: memory.mode === "pressure" ? "pressure" : "footprint",
      minAvailableBytes: Math.max(0, Number(pick(memory.minAvailableGb, DEFAULTS.memory.minAvailableGb)) || 0) * GIB,
      headroomBytes: Math.max(0, Number(pick(memory.headroomGb, DEFAULTS.memory.headroomGb)) || 0) * GIB,
      kvPerTokenBytes: Math.max(0, Number(pick(memory.kvPerTokenKb, DEFAULTS.memory.kvPerTokenKb)) || 0) * 1024,
      purgeable: memory.purgeable !== false,
      countSwap: memory.countSwap === true
    },
    launchd: {
      label: String(launchd.label),
      plist: plistCandidates.find((path) => existsSync(path)) ?? plistCandidates[0] ?? ""
    },
    // Имя модели не должно вылезать за пределы блока: 2 колонки отступа плюс
    // маркер и промежуток после него.
    nameMax: sidebarWidth - 4
  };
}

// src/models.ts
import { readdirSync as readdirSync2 } from "node:fs";
import { join as join2 } from "node:path";
function listModels(modelsDir) {
  try {
    return readdirSync2(modelsDir).filter((file) => /\.gguf$/i.test(file)).sort().map((file) => ({
      file,
      path: join2(modelsDir, file),
      name: file.replace(/\.gguf$/i, "").replace(/[-_]Q\d.*$/i, "").toLowerCase()
    }));
  } catch {
    return [];
  }
}

// src/servers.ts
import { connect } from "node:net";
var GIB2 = 1024 ** 3;
var PS_ARGS = ["-axo", "pid=,rss=,command="];
function parseServers(psOut) {
  const servers = [];
  for (const line of String(psOut).split("\n")) {
    const match = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
    if (!match) continue;
    const cmd = match[3] ?? "";
    if (!/(^|\s|\/)llama-server(\s|$)/.test(cmd)) continue;
    const tokens = cmd.split(/\s+/);
    const modelPath = argOf(tokens, ["-m", "--model"]);
    const alias = argOf(tokens, ["--alias"]);
    const port = Number(argOf(tokens, ["--port"]) || 8080);
    const host = argOf(tokens, ["--host"]) || "127.0.0.1";
    const ctxRaw = argOf(tokens, ["-c", "--ctx-size", "-ctx"]);
    const draftPath = argOf(tokens, [
      "--spec-draft-model",
      "-md",
      "--model-draft",
      "--draft-model"
    ]);
    servers.push({
      pid: Number(match[1]),
      rssGiB: Number(match[2]) * 1024 / GIB2,
      name: alias || baseName(modelPath || "model"),
      model: modelPath ? baseName(modelPath) : null,
      draftPath: draftPath || null,
      draft: draftPath ? baseName(draftPath) : null,
      host,
      port,
      ctx: ctxRaw ? Number(ctxRaw) : null
    });
  }
  return servers;
}
async function probeHealth(server, timeoutMs = 900) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`http://${server.host}:${server.port}/health`, {
      signal: controller.signal
    });
    if (res.ok) return "ready";
    if (res.status === 503) return "loading";
    return `http ${res.status}`;
  } catch {
    return "no answer";
  } finally {
    clearTimeout(timer);
  }
}
function probePort(host, port, timeoutMs = 600) {
  return new Promise((resolve) => {
    const socket = connect({ host, port });
    const done = (value) => {
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
  });
}
function slotDecoded(slot) {
  const block = slot;
  const nextToken = block?.next_token;
  const entry = Array.isArray(nextToken) ? nextToken[0] : nextToken;
  return Number(entry?.n_decoded ?? 0);
}
function serverForModel(model, servers) {
  return servers.find((server) => server.model === baseName(model.path)) || null;
}
function serverDetail(server) {
  const rss = server.rssGiB >= 1 ? `${server.rssGiB.toFixed(1)}G` : `${Math.round(server.rssGiB * 1024)}M`;
  return `${rss} \xB7 ${fmtCtx(server.ctx)} \xB7 :${server.port} \xB7 ${server.health}`;
}

// src/memory.ts
import { statSync } from "node:fs";
var GIB3 = 1024 ** 3;
var MIB = 1024 ** 2;
function parseVmStat(text) {
  const pages = {};
  for (const line of String(text ?? "").split("\n")) {
    const match = /^([^:]+):\s+(\d+)/.exec(line.trim());
    if (!match) continue;
    const name = (match[1] ?? "").trim().replace(/^"|"$/g, "");
    pages[name] = Number(match[2]);
  }
  return pages;
}
function parseSwapFree(text) {
  const match = /free\s*=\s*([\d.]+)\s*([KMG])/i.exec(String(text ?? ""));
  if (!match) return null;
  const unit = { K: 1024, M: MIB, G: GIB3 }[(match[2] ?? "").toUpperCase()];
  if (!unit) return null;
  return Math.round(Number(match[1]) * unit);
}
function availableBytes({
  pages,
  pageSize,
  purgeable = true
}) {
  const names = ["Pages free", "Pages inactive", "Pages speculative"];
  if (purgeable) names.push("Pages purgeable");
  const count = names.reduce((sum, name) => sum + (Number(pages?.[name]) || 0), 0);
  return count * (Number(pageSize) || 0);
}
function formatBytes(bytes) {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value <= 0) return "0G";
  if (value >= GIB3) return `${(value / GIB3).toFixed(1)}G`;
  return `${Math.max(1, Math.round(value / MIB))}M`;
}
function fileSize(path) {
  try {
    return statSync(path).size;
  } catch {
    return 0;
  }
}
function estimateNeed({
  modelBytes = 0,
  draftBytes = 0,
  headroomBytes = 0
}) {
  return Math.max(0, modelBytes) + Math.max(0, draftBytes) + Math.max(0, headroomBytes);
}
var KV_BYTES_PER_TOKEN = 64 * 1024;
function estimateKvBytes(ctx, perToken = KV_BYTES_PER_TOKEN) {
  const tokens = Number(ctx);
  const rate = Number(perToken);
  if (!Number.isFinite(tokens) || tokens <= 0) return 0;
  if (!Number.isFinite(rate) || rate <= 0) return 0;
  return Math.round(tokens * rate);
}
function estimateFootprint({
  modelBytes = 0,
  draftBytes = 0,
  ctx = 0,
  headroomBytes = 0,
  kvPerToken
}) {
  return estimateNeed({ modelBytes, draftBytes, headroomBytes }) + estimateKvBytes(ctx, kvPerToken);
}
async function readMemory({
  purgeable = true
} = {}) {
  const [vmStat, pageSizeRaw, swapRaw] = await Promise.all([
    run("vm_stat", []),
    run("sysctl", ["-n", "hw.pagesize"]),
    run("sysctl", ["-n", "vm.swapusage"])
  ]);
  if (!vmStat.trim()) return null;
  const pageSize = Number(String(pageSizeRaw).trim());
  if (!Number.isFinite(pageSize) || pageSize <= 0) return null;
  const pages = parseVmStat(vmStat);
  if (Object.keys(pages).length === 0) return null;
  return {
    available: availableBytes({ pages, pageSize, purgeable }),
    swapFree: parseSwapFree(swapRaw) ?? 0
  };
}
function checkMemory({
  need,
  available,
  minAvailable = 0
}) {
  return {
    ok: available >= Math.max(need, minAvailable),
    need,
    available
  };
}
var PRESSURE_WARNING = 2;
async function readPressure() {
  const raw = await run("sysctl", ["-n", "kern.memorystatus_vm_pressure_level"]);
  const value = Number(String(raw ?? "").trim());
  return Number.isFinite(value) && value > 0 ? value : null;
}
function checkPressure({
  pressure,
  available,
  minAvailable = 0
}) {
  if (pressure !== null && pressure !== void 0 && pressure >= PRESSURE_WARNING) {
    return { ok: false, reason: "pressure", pressure, available };
  }
  if (available < minAvailable) {
    return { ok: false, reason: "low", available, minAvailable };
  }
  return { ok: true, pressure, available };
}

// src/launchd.ts
import { readFileSync } from "node:fs";
var UID = process.getuid?.() ?? 0;
function plistInfo(plistPath) {
  try {
    const xml = readFileSync(plistPath, "utf8");
    const args = [...xml.matchAll(/<string>([\s\S]*?)<\/string>/g)].map(
      (match) => match[1] ?? ""
    );
    const modelPath = argOf(args, ["-m", "--model"]);
    if (!modelPath) return null;
    const draftPath = argOf(args, [
      "--spec-draft-model",
      "-md",
      "--model-draft",
      "--draft-model"
    ]);
    const ctxRaw = argOf(args, ["-c", "--ctx-size", "-ctx"]);
    return {
      modelPath,
      draftPath: draftPath || null,
      ctx: ctxRaw ? Number(ctxRaw) : null
    };
  } catch {
    return null;
  }
}
async function agentLoaded(label) {
  const out = await run("launchctl", ["list"]);
  return out.includes(label);
}
async function waitFor(predicate, timeoutMs = 2500, stepMs = 150) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return true;
    await new Promise((resolve) => setTimeout(resolve, stepMs));
  }
  return predicate();
}
async function load(config) {
  const { label, plist } = config.launchd;
  if (await agentLoaded(label)) {
    await run("launchctl", ["kickstart", "-k", `gui/${UID}/${label}`]);
  } else {
    await run("launchctl", ["bootstrap", `gui/${UID}`, plist]);
  }
  if (await waitFor(() => agentLoaded(label))) return { ok: true };
  return { ok: false, error: `failed to load agent ${label}` };
}
async function unload(config) {
  const { label } = config.launchd;
  await run("launchctl", ["bootout", `gui/${UID}/${label}`]);
  if (await waitFor(async () => !await agentLoaded(label), 8e3)) return { ok: true };
  return { ok: false, error: `agent ${label} is still loaded` };
}

// src/agents.ts
var DOT = "\u2022";
var ROLE_MAX = 10;
var SEEN_LIMIT = 1;
function fit(value, max) {
  const text = String(value ?? "");
  return text.length > max ? `${text.slice(0, max - 1)}~` : text;
}
function roleOf(session) {
  const fromTitle = (session.title ?? "").match(/\(@([^\s()]+)\s+subagent\)\s*$/)?.[1];
  return fit(fromTitle ?? session.agent ?? "agent", ROLE_MAX);
}
function toolOf(part) {
  return part?.name ?? "";
}
function tokensOf(message) {
  if (!message) return null;
  const usage = message.tokens;
  if (!usage || !((usage.output ?? 0) > 0)) return null;
  return (usage.input ?? 0) + (usage.output ?? 0) + (usage.reasoning ?? 0) + (usage.cache?.read ?? 0) + (usage.cache?.write ?? 0);
}
function formatTokens(value) {
  if (value === null || value === void 0) return "-";
  if (value >= 1e6) return `${Math.round(value / 1e6)}m`;
  if (value >= 1e3) return `${Math.round(value / 1e3)}k`;
  return String(value);
}
function formatRate(tps) {
  if (tps === null || tps === void 0 || !Number.isFinite(tps) || tps < 0) return null;
  if (tps >= 1e3) return `${(tps / 1e3).toFixed(1)}k t/s`;
  return `${Math.round(tps)} t/s`;
}
function formatDuration(ms) {
  if (ms === null || ms === void 0 || !Number.isFinite(ms) || ms < 0) return "-";
  const total = Math.floor(ms / 1e3);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total % 3600 / 60);
  const seconds = total % 60;
  if (hours > 0) return `${hours}h${String(minutes).padStart(2, "0")}m`;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}
function blinking(tick) {
  return Math.abs(Math.floor(tick)) % 2 === 0 ? DOT : " ";
}
function lastAssistant(messages) {
  return messages.findLast((message) => message.type === "assistant") ?? null;
}
function toolState(assistant) {
  const tools = (assistant?.content ?? []).filter((part) => part.type === "tool");
  const current = tools.findLast(
    (part) => part.state?.status === "running" || part.state?.status === "streaming"
  );
  if (current) return { label: "tool", part: current };
  const last = tools.findLast(() => true);
  if (last) return { label: "tool", part: last };
  return { label: null, part: null };
}
function statusOf(assistant, running) {
  if (running) {
    const hasRunningTool = (assistant?.content ?? []).some(
      (part) => part.type === "tool" && (part.state?.status === "running" || part.state?.status === "streaming")
    );
    return hasRunningTool ? "tool" : "thinking";
  }
  if (assistant?.finish) return "done";
  return "idle";
}
function modelNameOf(session, assistant) {
  const id = assistant?.model?.id ?? session.model?.id ?? "";
  return String(id).split("/").pop().toLowerCase();
}
function sameName(value, candidates) {
  if (!value) return null;
  return candidates.find((name) => name.toLowerCase() === value) ?? null;
}
async function collectAgents({
  ctx,
  serverNames,
  attempted,
  since
}) {
  const groups = /* @__PURE__ */ new Map();
  let sessions;
  try {
    sessions = ctx.data.session.list();
  } catch {
    return groups;
  }
  try {
    const listed = await ctx.client.session.list({});
    for (const session of listed?.data ?? []) {
      if (ctx.data.session.get(session.id)) continue;
      if (attempted.has(session.id)) continue;
      attempted.add(session.id);
      ctx.data.session.sync(session.id).catch(() => {
      });
    }
    sessions = ctx.data.session.list();
  } catch {
  }
  for (const session of sessions) {
    let running = false;
    try {
      running = ctx.data.session.status(session.id) === "running";
    } catch {
      running = false;
    }
    let messages = [];
    try {
      messages = ctx.data.session.message.list(session.id);
    } catch {
      messages = [];
    }
    if (messages.length === 0 && running) {
      try {
        await ctx.data.session.message.sync(session.id);
        messages = ctx.data.session.message.list(session.id);
      } catch {
      }
    }
    const updatedAt = session.time?.updated ?? 0;
    if (!running && updatedAt < since) continue;
    const assistant = lastAssistant(messages);
    const modelName = sameName(modelNameOf(session, assistant), serverNames);
    if (!modelName) continue;
    const tool = toolState(assistant);
    const status = statusOf(assistant, running);
    const startedAt = session.time?.created ?? assistant?.time?.created ?? Date.now();
    const endedAt = running ? null : assistant?.time?.completed ?? assistant?.time?.created ?? session.time?.updated ?? null;
    const entry = {
      key: session.id,
      modelName,
      role: roleOf(session),
      status,
      running,
      tokens: tokensOf(assistant),
      startedAt,
      endedAt,
      tool: toolOf(tool.part),
      updatedAt: updatedAt || startedAt
    };
    const list = groups.get(modelName) ?? [];
    list.push(entry);
    groups.set(modelName, list);
  }
  for (const [name, list] of groups) {
    list.sort((a, b) => {
      if (a.running !== b.running) return a.running ? -1 : 1;
      return b.updatedAt - a.updatedAt;
    });
    groups.set(name, list.slice(0, SEEN_LIMIT));
  }
  return groups;
}
var STATUS_MAX = 8;
function statusLabel(entry) {
  if (entry.status === "tool") return fit(entry.tool || "tool", STATUS_MAX);
  if (entry.status === "thinking") return "think";
  return entry.status;
}
function formatAgentRow(entry, { now, tps = null }) {
  const duration = formatDuration(
    (entry.running ? now : entry.endedAt ?? now) - entry.startedAt
  );
  const rate = entry.running ? formatRate(tps) : null;
  return {
    key: entry.key,
    running: entry.running,
    summary: `[${entry.role}] ${statusLabel(entry)} ${rate ?? formatTokens(entry.tokens)} ${duration}`
  };
}

// src/ui.ts
import { jsx } from "@opentui/solid/jsx-runtime";
function palette(theme = {}) {
  return {
    base: theme.text?.base ?? "#ffffff",
    muted: theme.text?.muted ?? "#9a9a9a",
    success: theme.text?.feedback?.success?.base ?? "#98c379",
    error: theme.text?.feedback?.error?.base ?? "#e06c75",
    warn: theme.text?.feedback?.warning?.base ?? "#e5c07b",
    border: theme.border?.base ?? theme.text?.muted ?? "#9a9a9a",
    background: theme.background?.raised?.base ?? theme.background?.base ?? "#1e1e1e"
  };
}
function blockElement({
  config,
  theme,
  open,
  rows,
  onToggle,
  onRow,
  onView
}) {
  const colors = palette(theme);
  const headerRow = jsx("box", {
    flexDirection: "row",
    gap: 1,
    onMouseDown: () => onToggle(),
    children: [
      jsx("text", { children: open ? "\u25BC" : "\u25B6", fg: colors.base }),
      jsx("text", { children: jsx("b", { children: config.title }), fg: colors.base })
    ]
  });
  if (!open) {
    return jsx("box", {
      flexDirection: "column",
      gap: 0,
      children: [headerRow]
    });
  }
  const body = rows.map((row) => {
    if (row.kind !== "model") {
      return jsx("text", {
        children: String(row.text).replaceAll(" ", "\xA0"),
        fg: colors[row.tone] ?? colors.base
      });
    }
    const nameRow = jsx("box", {
      flexDirection: "row",
      gap: 1,
      children: [
        jsx("text", {
          children: row.marker,
          style: {
            fg: row.notice ? colors.error : row.running || row.draftUp ? colors.success : colors.muted
          }
        }),
        jsx("text", {
          children: row.name.replaceAll(" ", "\xA0"),
          fg: colors.base
        })
      ]
    });
    if (row.nested) {
      return jsx("box", {
        flexDirection: "column",
        gap: 0,
        children: [nameRow]
      });
    }
    const modelPart = jsx("box", {
      flexDirection: "column",
      gap: 0,
      onMouseDown: () => onRow(row.model),
      children: [
        nameRow,
        jsx("text", {
          wrapMode: "none",
          children: ("  " + (row.detail ?? "")).replaceAll(" ", "\xA0"),
          fg: colors.muted
        })
      ]
    });
    const agentParts = (row.agents ?? []).map(
      (agent) => jsx("box", {
        flexDirection: "row",
        justifyContent: "space-between",
        width: "100%",
        gap: 0,
        children: [
          jsx("text", {
            wrapMode: "none",
            children: ("  " + agent.summary).replaceAll(" ", "\xA0"),
            fg: colors.muted
          }),
          // [view] открывает сессию, как в виджете Agents.
          jsx("box", {
            flexDirection: "row",
            gap: 0,
            onMouseDown: () => onView?.(agent.key),
            children: [
              jsx("text", { wrapMode: "none", children: "[view]", fg: colors.muted })
            ]
          })
        ]
      })
    );
    return jsx("box", {
      flexDirection: "column",
      gap: 0,
      children: [modelPart, ...agentParts]
    });
  });
  return jsx("box", {
    flexDirection: "column",
    gap: 0,
    children: [headerRow, ...body]
  });
}
function fallbackElement({
  theme,
  title,
  message
}) {
  const colors = palette(theme);
  return jsx("box", {
    flexDirection: "column",
    gap: 0,
    children: [
      jsx("text", { children: jsx("b", { children: title }), fg: colors.base }),
      jsx("text", {
        wrapMode: "none",
        children: String(message).replaceAll(" ", "\xA0"),
        fg: colors.error
      })
    ]
  });
}
function logElement({
  theme,
  title,
  lines
}) {
  const colors = palette(theme);
  const content = lines.length > 0 ? lines.map(
    (line) => jsx("text", {
      wrapMode: "none",
      children: line.replaceAll(" ", "\xA0") || "\xA0",
      fg: colors.muted
    })
  ) : [jsx("text", { children: "log is empty", fg: colors.muted })];
  return jsx("box", {
    flexDirection: "column",
    gap: 0,
    border: true,
    borderStyle: "rounded",
    borderColor: colors.border,
    backgroundColor: colors.background,
    paddingX: 1,
    paddingY: 1,
    children: [
      jsx("text", { children: jsx("b", { children: title }), fg: colors.base }),
      jsx("box", { height: 1 }),
      ...content
    ]
  });
}

// src/tui.ts
var ERROR_TTL_MS = 1e4;
var TICK_MS = 400;
var MEMORY_NOTICE_MS = 5e3;
var CONFIRM_ECHO_MS = 400;
var tui_default = define({
  id: "local-models",
  setup(ctx) {
    const config = loadConfig(ctx.options ?? {});
    const [snapshot, setSnapshot] = createSignal({
      servers: [],
      portBusy: false,
      checkedAt: null
    });
    const [error, setError] = createSignal(null);
    const [agentGroups, setAgentGroups] = createSignal(/* @__PURE__ */ new Map());
    const [tick, setTick] = createSignal(0);
    const [throughput, setThroughput] = createSignal(null);
    const [notice, setNotice] = createSignal(null);
    const attempted = /* @__PURE__ */ new Set();
    let bypassNext = false;
    const since = Date.now();
    let errorTimer = null;
    function fail(message) {
      setError(String(message));
      if (errorTimer) clearTimeout(errorTimer);
      errorTimer = setTimeout(() => setError(null), ERROR_TTL_MS);
    }
    let view;
    let setView;
    try {
      [view, setView] = ctx.storage.store("view", { initial: { open: true } });
    } catch {
      const [open, setOpen] = createSignal(true);
      view = {
        get open() {
          return open();
        }
      };
      setView = (mutation) => {
        const draft = { open: open() };
        mutation(draft);
        setOpen(draft.open);
      };
    }
    const isOpen = () => Boolean(view.open);
    const toggleOpen = () => {
      try {
        void setView((draft) => {
          draft.open = !draft.open;
        });
      } catch {
      }
    };
    async function collect() {
      try {
        const psOut = await run("ps", PS_ARGS);
        const servers = parseServers(psOut);
        await Promise.all(
          servers.map(async (server) => {
            server.health = await probeHealth(server);
          })
        );
        const portBusy = servers.length === 0 && await probePort(config.host, config.port);
        setSnapshot({ servers, portBusy, checkedAt: Date.now() });
        const groups = await collectAgents({
          ctx,
          serverNames: servers.map((server) => server.name),
          attempted,
          since
        });
        setAgentGroups(groups);
      } catch (err) {
        fail(`server poll: ${err?.message ?? err}`);
      }
    }
    function alive(pid) {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    }
    async function stopServers(pids) {
      if (pids.length === 0) return;
      for (const pid of pids) {
        try {
          process.kill(pid, "SIGTERM");
        } catch {
        }
      }
      const deadline = Date.now() + 2500;
      while (Date.now() < deadline) {
        if (pids.every((pid) => !alive(pid))) break;
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      for (const pid of pids) {
        if (!alive(pid)) continue;
        try {
          process.kill(pid, "SIGKILL");
        } catch {
        }
      }
      await collect();
    }
    async function unloadAll() {
      if (await agentLoaded(config.launchd.label)) {
        const result = await unload(config);
        if (!result.ok) fail(result.error);
      }
      const psOut = await run("ps", PS_ARGS);
      await stopServers(parseServers(psOut).map((server) => server.pid));
    }
    function toast(input) {
      const api = ctx.ui?.toast;
      if (!api) return false;
      try {
        if (typeof api === "function") api(input);
        else if (typeof api.show === "function") api.show(input);
        else return false;
        return true;
      } catch {
        return false;
      }
    }
    function armBypass() {
      bypassNext = true;
      toast({
        variant: "warning",
        title: config.title,
        message: "Next start skips the memory check",
        duration: MEMORY_NOTICE_MS
      });
    }
    let confirming = false;
    async function askStartAnyway(message) {
      const dialog = ctx.ui?.dialog;
      if (!dialog || typeof dialog.confirm !== "function") return null;
      if (confirming) return null;
      const open = () => {
        const started = Date.now();
        return dialog.confirm({
          title: config.title,
          message,
          label: { confirm: "Yes", cancel: "No" }
        }).then((answer) => ({ answer, elapsed: Date.now() - started }));
      };
      confirming = true;
      try {
        const first = await open();
        if (first.answer === void 0 && first.elapsed < CONFIRM_ECHO_MS) {
          const second = await open();
          if (second.answer === void 0) return null;
          return second.answer === true;
        }
        return first.answer === true;
      } catch {
        return null;
      } finally {
        confirming = false;
      }
    }
    function ctxFor(servers, plist) {
      const live = servers.find((server) => Number(server.ctx) > 0);
      if (live) return Number(live.ctx);
      const fromArgs = argOf(config.args, ["-c", "--ctx-size", "-ctx"]);
      if (fromArgs) return Number(fromArgs);
      return plist?.ctx ?? null;
    }
    async function memoryGuard(model, draftPath, ctxSize) {
      if (!config.memory.enabled) return true;
      if (bypassNext) {
        bypassNext = false;
        toast({
          variant: "warning",
          title: config.title,
          message: "Starting without the memory check",
          duration: MEMORY_NOTICE_MS
        });
        return true;
      }
      const mem = await readMemory({ purgeable: config.memory.purgeable });
      if (!mem) return true;
      const available = mem.available + (config.memory.countSwap ? mem.swapFree : 0);
      let ok;
      let message;
      if (config.memory.mode === "pressure") {
        const verdict = checkPressure({
          pressure: await readPressure(),
          available,
          minAvailable: config.memory.minAvailableBytes
        });
        ok = verdict.ok;
        message = verdict.reason === "pressure" ? `Low memory: system under pressure, ${formatBytes(available)} free` : `Low memory: ${formatBytes(available)} free, ${formatBytes(config.memory.minAvailableBytes)} required`;
      } else {
        const verdict = checkMemory({
          need: estimateFootprint({
            modelBytes: fileSize(model.path),
            draftBytes: draftPath && draftPath !== model.path ? fileSize(draftPath) : 0,
            ctx: ctxSize ?? 0,
            headroomBytes: config.memory.headroomBytes,
            kvPerToken: config.memory.kvPerTokenBytes
          }),
          available
        });
        ok = verdict.ok;
        message = `Not enough memory: need ${formatBytes(verdict.need)}, ${formatBytes(verdict.available)} free`;
      }
      if (ok) return true;
      const answer = await askStartAnyway(`${message}. Start anyway?`);
      if (answer === true) {
        toast({
          variant: "warning",
          title: config.title,
          message: "Starting without the memory check",
          duration: MEMORY_NOTICE_MS
        });
        return true;
      }
      setNotice({ file: model.file, until: Date.now() + MEMORY_NOTICE_MS });
      if (answer === null && !toast({ variant: "error", title: config.title, message, duration: MEMORY_NOTICE_MS })) {
        fail(message);
      }
      return false;
    }
    async function toggleModel(model) {
      setError(null);
      const psOut = await run("ps", PS_ARGS);
      const servers = parseServers(psOut);
      const running = serverForModel(model, servers);
      const plist = plistInfo(config.launchd.plist);
      const managed = Boolean(plist && plist.modelPath === model.path);
      if (running) {
        if (managed) {
          const result = await unload(config);
          if (!result.ok) {
            fail(result.error);
            await stopServers([running.pid]);
          }
        } else {
          await stopServers([running.pid]);
        }
        setTimeout(collect, 1500);
        return;
      }
      const liveDraft = servers.find((server) => server.draftPath)?.draftPath ?? null;
      const draftPath = liveDraft || plist?.draftPath || null;
      if (!await memoryGuard(model, draftPath, ctxFor(servers, plist))) return;
      if (servers.length > 0) await stopServers(servers.map((server) => server.pid));
      if (managed) {
        const result = await load(config);
        if (!result.ok) fail(result.error);
      } else {
        if (await agentLoaded(config.launchd.label)) {
          await unload(config);
        }
        if (!config.bin || !existsSync2(config.bin)) {
          fail(
            config.bin ? `llama-server not found: ${config.bin}` : "llama-server not found: set bin or add it to PATH"
          );
          return;
        }
        if (!existsSync2(model.path)) {
          fail(`model not found: ${model.path}`);
          return;
        }
        const draftArgs = draftPath && draftPath !== model.path ? ["--spec-draft-model", draftPath] : [];
        try {
          const out = openSync(config.logFile, "a");
          const child = spawn(
            config.bin,
            [
              "-m",
              model.path,
              "--alias",
              model.name,
              ...draftArgs,
              ...config.args,
              "--host",
              config.host,
              "--port",
              String(config.port)
            ],
            { detached: true, stdio: ["ignore", out, out] }
          );
          child.on("error", (err) => fail(`start: ${err?.message ?? err}`));
          child.unref();
        } catch (err) {
          fail(`start: ${err?.message ?? err}`);
          return;
        }
      }
      setTimeout(collect, 1500);
      setTimeout(collect, 4e3);
    }
    function draftOwnerFor(file, servers) {
      return servers.find(
        (server) => server.draftPath && String(server.draftPath).split("/").pop() === file
      ) ?? null;
    }
    let rateSamples = [];
    let sampling = false;
    async function sampleThroughput() {
      if (sampling) return;
      const runningAgents = [...agentGroups().values()].some(
        (list) => list.some((entry) => entry.running)
      );
      const server = snapshot().servers.find(
        (item) => item.health === "ready" && item.port
      );
      if (!server || !runningAgents) {
        rateSamples = [];
        setThroughput(null);
        return;
      }
      sampling = true;
      try {
        const url = `http://${server.host || config.host}:${server.port}/slots`;
        const init = {};
        if (typeof AbortSignal?.timeout === "function") {
          init.signal = AbortSignal.timeout(1500);
        }
        const res = await fetch(url, init);
        if (!res.ok) throw new Error(String(res.status));
        const slots = await res.json();
        const slot = Array.isArray(slots) ? slots.find((item) => item.is_processing) : null;
        if (!slot) {
          rateSamples = [];
          setThroughput(0);
          return;
        }
        const at = Date.now();
        const task = slot.id_task ?? null;
        const decoded = slotDecoded(slot);
        rateSamples.push({ task, decoded, at });
        rateSamples = rateSamples.filter(
          (item) => item.task === task && at - item.at <= 2500
        );
        const first = rateSamples[0];
        if (!first) return;
        const seconds = (at - first.at) / 1e3;
        if (rateSamples.length < 2 || seconds < 0.5) return;
        setThroughput(Math.max(0, (decoded - first.decoded) / seconds));
      } catch {
        rateSamples = [];
        setThroughput(null);
      } finally {
        sampling = false;
      }
    }
    function agentRowsFor(server) {
      const now = Date.now();
      const groups = agentGroups();
      const list = groups.get(server.name) ?? groups.get(String(server.name).toLowerCase()) ?? [];
      return list.map((entry) => formatAgentRow(entry, { now, tps: throughput() }));
    }
    function formatRows(input) {
      const snap = snapshot();
      const models = listModels(config.modelsDir);
      const rows = [];
      const session = input?.sessionID ? ctx.data.session.get(input.sessionID) : null;
      const activeModel = session?.model?.id ?? null;
      const plist = plistInfo(config.launchd.plist);
      const draftFiles = new Set(
        [
          ...snap.servers.map(
            (s) => s.draftPath ? String(s.draftPath).split("/").pop() : null
          ),
          plist?.draftPath ? String(plist.draftPath).split("/").pop() : null
        ].filter((value) => Boolean(value))
      );
      if (models.length === 0) {
        rows.push({ kind: "text", text: `no models in ${config.modelsDir}`, tone: "muted" });
      }
      for (let i = 0; i < models.length; i++) {
        const model = models[i];
        if (!model) continue;
        const runningServer = serverForModel(model, snap.servers);
        const isDraft = draftFiles.has(model.file);
        const draftOwner = isDraft ? draftOwnerFor(model.file, snap.servers) : null;
        const nested = Boolean(draftOwner && !runningServer);
        const ownerIndex = nested ? models.findIndex((m) => m.file === draftOwner?.model) : -1;
        const marker = nested ? ownerIndex !== -1 && ownerIndex < i ? "\u2191" : "\u2193" : "\u2022";
        const isActive = runningServer && (sameModel(activeModel, runningServer.name) || sameModel(activeModel, runningServer.model));
        const agents = runningServer ? agentRowsFor(runningServer) : [];
        const busy = agents.some((agent) => agent.running);
        const memoryNotice = notice();
        const flagged = Boolean(
          memoryNotice && memoryNotice.file === model.file && memoryNotice.until > Date.now()
        );
        const row = {
          kind: "model",
          model,
          running: Boolean(runningServer),
          active: Boolean(isActive),
          nested,
          draftUp: Boolean(draftOwner),
          notice: flagged,
          marker: busy || flagged ? blinking(tick()) : marker,
          name: fitName(model.name, config.nameMax),
          detail: runningServer ? serverDetail(runningServer) : nested ? null : "not running",
          agents
        };
        rows.push(row);
      }
      if (snap.portBusy) {
        const row = {
          kind: "text",
          text: `port :${config.port} is busy`,
          tone: "warn"
        };
        rows.push(row);
      }
      const problem = error();
      if (problem) {
        rows.unshift({ kind: "text", text: `error: ${problem}`, tone: "error" });
      }
      return rows;
    }
    function readLogLines(maxWidth) {
      try {
        const text = readFileSync2(config.logFile, "utf8");
        return text.split("\n").filter((line) => line.length > 0).slice(-config.logLines).map(
          (line) => line.length > maxWidth ? line.slice(0, maxWidth - 1) + "\u2026" : line
        );
      } catch {
        return [`cannot read ${config.logFile}`];
      }
    }
    function showLog() {
      const width = Math.max(60, Math.floor((ctx.renderer?.width ?? 120) * 0.55) - 6);
      ctx.ui.dialog.show(
        () => logElement({
          theme: ctx.theme,
          title: `log \xB7 ${config.logFile}`,
          lines: readLogLines(width)
        })
      );
      try {
        ctx.ui.dialog.set({ size: "large" });
      } catch {
      }
    }
    ctx.ui.slot({
      append: "sidebar.content",
      render: (input) => {
        let rows;
        try {
          rows = formatRows(input);
          return blockElement({
            config,
            theme: ctx.theme,
            open: isOpen(),
            rows,
            onToggle: toggleOpen,
            onRow: (model) => {
              toggleModel(model).catch((err) => fail(err?.message ?? err));
            },
            onView: (key) => {
              try {
                ctx.ui.router.navigate({ type: "session", sessionID: key });
              } catch (err) {
                fail(`open session: ${err?.message ?? err}`);
              }
            }
          });
        } catch (err) {
          return fallbackElement({
            theme: ctx.theme,
            title: config.title,
            message: `render error: ${err?.message ?? err}`
          });
        }
      }
    });
    try {
      ctx.keymap.layer(() => ({
        mode: "global",
        commands: [
          {
            id: "local-models.unload",
            title: "Unload local models",
            description: "Stop every running llama-server process",
            group: "Session",
            palette: true,
            slash: { name: "unload-models" },
            run: () => unloadAll()
          },
          {
            id: "local-models.start-anyway",
            title: "Start local model without memory check",
            description: "Skip the memory guard for the next model start",
            group: "Session",
            palette: true,
            slash: { name: "start-anyway-local-model" },
            run: () => armBypass()
          },
          {
            id: "local-models.toggle",
            title: "Toggle local server block",
            description: "Collapse or expand the Local server sidebar block",
            group: "Session",
            palette: true,
            slash: { name: "toggle-local-server" },
            run: () => toggleOpen()
          },
          {
            id: "local-models.log",
            title: "Show llama-server log",
            description: "Tail of the local llama-server log file",
            group: "Session",
            palette: true,
            slash: { name: "local-models-log" },
            run: () => showLog()
          }
        ]
      }));
    } catch {
    }
    collect();
    const timer = setInterval(collect, config.refreshMs);
    const ticker = setInterval(() => {
      setTick((value) => value + 1);
      void sampleThroughput();
    }, TICK_MS);
    return () => {
      clearInterval(timer);
      clearInterval(ticker);
      if (errorTimer) clearTimeout(errorTimer);
    };
  }
});
export {
  tui_default as default
};
