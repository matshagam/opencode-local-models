import { homedir } from "node:os";
import { existsSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { expandHome } from "./util.ts";
import type { PluginConfig, PluginOptions } from "./types.ts";

const HOME = homedir() || process.env.HOME || "";
const GIB = 1024 ** 3;

export const DEFAULTS = {
  modelsDir: join(HOME, "llm", "models"),
  // null — искать llama-server самому: ~/llm/bin/<версия>, PATH, Homebrew.
  bin: null,
  host: "127.0.0.1",
  port: 1234,
  // -c 12288: на 16384 draft вытесняет основную модель (OOM на генерации)
  args: [
    "-c", "12288",
    // 99 = все слои на GPU: верно для любой карты, llama.cpp обрежет по модели.
    "-ngl", "99",
    "-fa", "on",
    "-np", "1",
    "-ctk", "q8_0",
    "-ctv", "q8_0",
    "--jinja",
  ],
  logFile: join(HOME, "llm", "llama-server.log"),
  refreshMs: 5000,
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
    countSwap: false,
  },
  launchd: {
    label: "local.llm.llama-server",
    plist: join(HOME, "Library", "LaunchAgents", "local.llm.llama-server.plist"),
  },
};

function pick<T>(value: T | undefined | null, fallback: T): T {
  return value === undefined || value === null ? fallback : value;
}

// Версии каталогов вида "llama-2.73.0": сравниваем по числам, а не по строке,
// иначе "2.9" окажется новее "2.73".
function newestFirst(a: string, b: string): number {
  const left = String(a).match(/\d+/g)?.map(Number) ?? [];
  const right = String(b).match(/\d+/g)?.map(Number) ?? [];
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const diff = (right[i] ?? -1) - (left[i] ?? -1);
    if (diff !== 0) return diff;
  }
  return String(b).localeCompare(String(a));
}

// Порядок поиска: ~/llm/bin/<версия> (свежая первой), затем PATH, затем
// Homebrew. Явный options.bin всегда главнее.
export function findServerBin({
  home = HOME,
  pathEnv = process.env.PATH ?? "",
  exists = existsSync,
  readdir = readdirSync,
}: {
  home?: string;
  pathEnv?: string;
  exists?: (path: string) => boolean;
  readdir?: (path: string) => string[];
} = {}): string | null {
  const binRoot = join(home, "llm", "bin");
  let versions: string[] = [];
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
    "/usr/local/bin/llama-server",
  ]) {
    if (exists(candidate)) return candidate;
  }
  return null;
}

export function loadConfig(options: PluginOptions = {}): PluginConfig {
  const launchd = { ...DEFAULTS.launchd, ...(options.launchd ?? {}) };
  const memory = { ...DEFAULTS.memory, ...(options.memory ?? {}) };
  const modelsDir = expandHome(pick(options.modelsDir, DEFAULTS.modelsDir), HOME);
  // Плист может лежать рядом с моделями (ручной запуск), а не в LaunchAgents.
  const plistCandidates = [
    expandHome(String(launchd.plist), HOME),
    join(dirname(modelsDir), `${launchd.label}.plist`),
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
      1000,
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
      minAvailableBytes:
        Math.max(0, Number(pick(memory.minAvailableGb, DEFAULTS.memory.minAvailableGb)) || 0) *
        GIB,
      headroomBytes:
        Math.max(0, Number(pick(memory.headroomGb, DEFAULTS.memory.headroomGb)) || 0) * GIB,
      kvPerTokenBytes:
        Math.max(0, Number(pick(memory.kvPerTokenKb, DEFAULTS.memory.kvPerTokenKb)) || 0) *
        1024,
      purgeable: memory.purgeable !== false,
      countSwap: memory.countSwap === true,
    },
    launchd: {
      label: String(launchd.label),
      plist: plistCandidates.find((path) => existsSync(path)) ?? plistCandidates[0] ?? "",
    },
    // Имя модели не должно вылезать за пределы блока: 2 колонки отступа плюс
    // маркер и промежуток после него.
    nameMax: sidebarWidth - 4,
  };
}
