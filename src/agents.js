// Данные о работе агентов по локальной модели. Источник тот же, что у
// виджета Agents: ctx.data.session (список сессий, их статус и сообщения).

// Мигающий кружок как у строки модели: видно, что работа идёт.
const DOT = "•";
const ROLE_MAX = 10;
// Одна строка на модель: текущая работа или последняя задача.
const SEEN_LIMIT = 1;

function fit(value, max) {
  const text = String(value ?? "");
  return text.length > max ? `${text.slice(0, max - 1)}~` : text;
}

// Роль: суффикс "(@fixer subagent)" в заголовке либо поле agent.
export function roleOf(session) {
  const fromTitle = (session.title ?? "").match(/\(@([^\s()]+)\s+subagent\)\s*$/)?.[1];
  return fit(fromTitle ?? session.agent ?? "agent", ROLE_MAX);
}

// Текущий или последний использованный инструмент: только имя.
export function toolOf(part) {
  return part?.name ?? "";
}

function tokensOf(message) {
  if (!message) return null;
  const usage = message.tokens;
  if (!usage || !(usage.output > 0)) return null;
  return (
    (usage.input ?? 0) +
    (usage.output ?? 0) +
    (usage.reasoning ?? 0) +
    (usage.cache?.read ?? 0) +
    (usage.cache?.write ?? 0)
  );
}

export function formatTokens(value) {
  if (value === null || value === undefined) return "-";
  if (value >= 1e6) return `${Math.round(value / 1e6)}m`;
  if (value >= 1000) return `${Math.round(value / 1000)}k`;
  return String(value);
}

// Скорость генерации для running-строки: "42 t/s", крупные значения — "1.2k t/s".
export function formatRate(tps) {
  if (tps === null || tps === undefined || !Number.isFinite(tps) || tps < 0) return null;
  if (tps >= 1000) return `${(tps / 1000).toFixed(1)}k t/s`;
  return `${Math.round(tps)} t/s`;
}

export function formatDuration(ms) {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) return "-";
  const total = Math.floor(ms / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (hours > 0) return `${hours}h${String(minutes).padStart(2, "0")}m`;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

export function blinking(tick) {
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

// Статус как в виджете Agents: tool / thinking / done / idle.
function statusOf(session, assistant, running) {
  if (running) {
    const hasRunningTool = (assistant?.content ?? []).some(
      (part) =>
        part.type === "tool" &&
        (part.state?.status === "running" || part.state?.status === "streaming")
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

// Собирает строки агентов, сгруппированные по имени модели.
// serverNames — имена запущенных локальных моделей (alias из --alias).
// since — время старта плагина: работа до него не показывается, поэтому после
// рестарта TUI блок пуст, пока не начнётся новая задача.
export async function collectAgents({ ctx, serverNames, attempted, since }) {
  const groups = new Map();
  let sessions;
  try {
    sessions = ctx.data.session.list();
  } catch {
    return groups;
  }

  // Дочери-субагенты могут отсутствовать в кэше: один раз просим синк.
  try {
    const listed = await ctx.client.session.list({});
    for (const session of listed?.data ?? []) {
      if (ctx.data.session.get(session.id)) continue;
      if (attempted.has(session.id)) continue;
      attempted.add(session.id);
      ctx.data.session.sync(session.id).catch(() => {});
    }
    sessions = ctx.data.session.list();
  } catch {
    /* клиент недоступен — работаем с тем, что есть */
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
        /* без сообщений покажем только роль */
      }
    }
    const updatedAt = session.time?.updated ?? 0;
    if (!running && updatedAt < since) continue;

    const assistant = lastAssistant(messages);
    const modelName = sameName(modelNameOf(session, assistant), serverNames);
    if (!modelName) continue;

    const tool = toolState(assistant);
    const status = statusOf(session, assistant, running);
    const startedAt = session.time?.created ?? assistant?.time?.created ?? Date.now();
    const endedAt = running
      ? null
      : (assistant?.time?.completed ?? assistant?.time?.created ?? session.time?.updated ?? null);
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
      updatedAt: updatedAt || startedAt,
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

const STATUS_MAX = 8;

// Для tool показываем имя инструмента: "shell", "read", "edit".
function statusLabel(entry) {
  if (entry.status === "tool") return fit(entry.tool || "tool", STATUS_MAX);
  if (entry.status === "thinking") return "think";
  return entry.status;
}

// Строка агента для сайдбара: "[fixer] think 00:29" или, пока шаг идёт,
// "[fixer] think 42 t/s 00:29": в running-строке место токенов занимает
// живая скорость генерации, потому что токенов у незавершённого шага ещё нет.
export function formatAgentRow(entry, { now, tps = null }) {
  const duration = formatDuration((entry.running ? now : (entry.endedAt ?? now)) - entry.startedAt);
  const rate = entry.running ? formatRate(tps) : null;
  return {
    key: entry.key,
    running: entry.running,
    summary: `[${entry.role}] ${statusLabel(entry)} ${rate ?? formatTokens(entry.tokens)} ${duration}`,
  };
}
