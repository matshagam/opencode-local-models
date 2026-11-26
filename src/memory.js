import { statSync } from "node:fs";
import { run } from "./util.js";

const GIB = 1024 ** 3;
const MIB = 1024 ** 2;

// vm_stat: "Pages free:   13204." — значение с точкой на конце.
export function parseVmStat(text) {
  const pages = {};
  for (const line of String(text ?? "").split("\n")) {
    const match = /^([^:]+):\s+(\d+)/.exec(line.trim());
    if (!match) continue;
    pages[match[1].trim().replace(/^"|"$/g, "")] = Number(match[2]);
  }
  return pages;
}

// vm.swapusage: "total = 5120.00M  used = 3501.00M  free = 1619.00M  (encrypted)"
export function parseSwapFree(text) {
  const match = /free\s*=\s*([\d.]+)\s*([KMG])/i.exec(String(text ?? ""));
  if (!match) return null;
  const unit = { K: 1024, M: MIB, G: GIB }[match[2].toUpperCase()];
  return Math.round(Number(match[1]) * unit);
}

// Свободная память: free + inactive + speculative (+ purgeable, если включено).
// Wired и active не трогаем: система их не отдаст без свопа.
export function availableBytes({ pages, pageSize, purgeable = true }) {
  const names = ["Pages free", "Pages inactive", "Pages speculative"];
  if (purgeable) names.push("Pages purgeable");
  const count = names.reduce((sum, name) => sum + (Number(pages?.[name]) || 0), 0);
  return count * (Number(pageSize) || 0);
}

export function formatBytes(bytes) {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value <= 0) return "0G";
  if (value >= GIB) return `${(value / GIB).toFixed(1)}G`;
  return `${Math.max(1, Math.round(value / MIB))}M`;
}

export function fileSize(path) {
  try {
    return statSync(path).size;
  } catch {
    return 0;
  }
}

export function estimateNeed({ modelBytes = 0, draftBytes = 0, headroomBytes = 0 }) {
  return Math.max(0, modelBytes) + Math.max(0, draftBytes) + Math.max(0, headroomBytes);
}

// KV-кэш: консервативные 64 KB на токен. Точное значение зависит от
// архитектуры (block_count, head_count_kv, key_length) и квантования,
// но запас в эту сторону безопаснее: 30B при -c 12288 даёт 0.60G против 0.75G.
export const KV_BYTES_PER_TOKEN = 64 * 1024;

export function estimateKvBytes(ctx, perToken = KV_BYTES_PER_TOKEN) {
  const tokens = Number(ctx);
  const rate = Number(perToken);
  if (!Number.isFinite(tokens) || tokens <= 0) return 0;
  if (!Number.isFinite(rate) || rate <= 0) return 0;
  return Math.round(tokens * rate);
}

export function estimateFootprint({ modelBytes = 0, draftBytes = 0, ctx = 0, headroomBytes = 0, kvPerToken }) {
  return estimateNeed({ modelBytes, draftBytes, headroomBytes }) + estimateKvBytes(ctx, kvPerToken);
}

// Снимок памяти или null, если прочитать не удалось (тогда запуск не блокируем).
export async function readMemory({ purgeable = true } = {}) {
  const [vmStat, pageSizeRaw, swapRaw] = await Promise.all([
    run("vm_stat", []),
    run("sysctl", ["-n", "hw.pagesize"]),
    run("sysctl", ["-n", "vm.swapusage"]),
  ]);
  if (!vmStat.trim()) return null;
  const pageSize = Number(String(pageSizeRaw).trim());
  if (!Number.isFinite(pageSize) || pageSize <= 0) return null;
  const pages = parseVmStat(vmStat);
  if (Object.keys(pages).length === 0) return null;
  return {
    available: availableBytes({ pages, pageSize, purgeable }),
    swapFree: parseSwapFree(swapRaw) ?? 0,
  };
}

export function checkMemory({ need, available, minAvailable = 0 }) {
  return {
    ok: available >= Math.max(need, minAvailable),
    need,
    available,
  };
}

// kern.memorystatus_vm_pressure_level: 1 = normal, 2 = warning, 4 = critical.
export const PRESSURE_WARNING = 2;

export async function readPressure() {
  const raw = await run("sysctl", ["-n", "kern.memorystatus_vm_pressure_level"]);
  const value = Number(String(raw ?? "").trim());
  return Number.isFinite(value) && value > 0 ? value : null;
}

// Давление памяти честнее размера файла: macOS сжимает и свопит страницы,
// а веса модели читаются mmap'ом и не обязаны все лежать в RAM.
export function checkPressure({ pressure, available, minAvailable = 0 }) {
  if (pressure !== null && pressure !== undefined && pressure >= PRESSURE_WARNING) {
    return { ok: false, reason: "pressure", pressure, available };
  }
  if (available < minAvailable) {
    return { ok: false, reason: "low", available, minAvailable };
  }
  return { ok: true, pressure, available };
}
