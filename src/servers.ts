import { connect } from "node:net";
import { baseName, argOf, fmtCtx } from "./util.ts";
import type { ServerInfo } from "./types.ts";

const GIB = 1024 ** 3;

// Только macOS: флаги ps и launchctl завязаны на Darwin.
export const PS_ARGS = ["-axo", "pid=,rss=,command="];

export function parseServers(psOut: string): ServerInfo[] {
  const servers: ServerInfo[] = [];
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
      "--draft-model",
    ]);

    servers.push({
      pid: Number(match[1]),
      rssGiB: (Number(match[2]) * 1024) / GIB,
      name: alias || baseName(modelPath || "model"),
      model: modelPath ? baseName(modelPath) : null,
      draftPath: draftPath || null,
      draft: draftPath ? baseName(draftPath) : null,
      host,
      port,
      ctx: ctxRaw ? Number(ctxRaw) : null,
    });
  }
  return servers;
}

export async function probeHealth(
  server: ServerInfo,
  timeoutMs = 900
): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`http://${server.host}:${server.port}/health`, {
      signal: controller.signal,
    });
    if (res.ok) return "ready";
    // llama.cpp отвечает 503, пока модель грузится в память
    if (res.status === 503) return "loading";
    return `http ${res.status}`;
  } catch {
    return "no answer";
  } finally {
    clearTimeout(timer);
  }
}

// Порт слушается кем-то, но llama-server в списке процессов нет.
export function probePort(
  host: string,
  port: number,
  timeoutMs = 600
): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host, port });
    const done = (value: boolean) => {
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
  });
}

// llama.cpp отдаёт next_token массивом (обычно из одного элемента);
// поддерживаем и объект, если формат поменяется.
export function slotDecoded(slot: unknown): number {
  const block = slot as { next_token?: unknown } | null | undefined;
  const nextToken = block?.next_token;
  const entry = (
    Array.isArray(nextToken) ? nextToken[0] : nextToken
  ) as { n_decoded?: unknown } | undefined;
  return Number(entry?.n_decoded ?? 0);
}

export function serverForModel(
  model: { path: string },
  servers: ServerInfo[]
): ServerInfo | null {
  return servers.find((server) => server.model === baseName(model.path)) || null;
}

export function serverDetail(
  server: Pick<ServerInfo, "rssGiB" | "ctx" | "port" | "health">
): string {
  const rss =
    server.rssGiB >= 1
      ? `${server.rssGiB.toFixed(1)}G`
      : `${Math.round(server.rssGiB * 1024)}M`;
  return `${rss} · ${fmtCtx(server.ctx)} · :${server.port} · ${server.health}`;
}
