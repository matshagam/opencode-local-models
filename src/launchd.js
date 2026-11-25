import { readFileSync } from "node:fs";
import { argOf, run } from "./util.js";

const UID = typeof process.getuid === "function" ? process.getuid() : 501;

export function supported() {
  return process.platform === "darwin";
}

// Разбор plist как текста: нам нужны только аргументы запуска.
export function plistInfo(plistPath) {
  try {
    const xml = readFileSync(plistPath, "utf8");
    const args = [...xml.matchAll(/<string>([\s\S]*?)<\/string>/g)].map((m) => m[1]);
    const modelPath = argOf(args, ["-m", "--model"]);
    if (!modelPath) return null;
    const draftPath = argOf(args, [
      "--spec-draft-model",
      "-md",
      "--model-draft",
      "--draft-model",
    ]);
    return { modelPath, draftPath: draftPath || null };
  } catch {
    return null;
  }
}

export async function agentLoaded(label) {
  if (!supported()) return false;
  const out = await run("launchctl", ["list"]);
  return out.includes(label);
}

// launchctl меняет состояние асинхронно: сразу после bootstrap/bootout
// ответ ещё старый, поэтому ждём фактического перехода.
async function waitFor(predicate, timeoutMs = 2500, stepMs = 150) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return true;
    await new Promise((resolve) => setTimeout(resolve, stepMs));
  }
  return predicate();
}

export async function load(config) {
  if (!supported()) return { ok: false, error: "launchd недоступен на этой платформе" };
  const { label, plist } = config.launchd;
  if (await agentLoaded(label)) {
    await run("launchctl", ["kickstart", "-k", `gui/${UID}/${label}`]);
  } else {
    await run("launchctl", ["bootstrap", `gui/${UID}`, plist]);
  }
  if (await waitFor(() => agentLoaded(label))) return { ok: true };
  return { ok: false, error: `не удалось загрузить агент ${label}` };
}

export async function unload(config) {
  if (!supported()) return { ok: false, error: "launchd недоступен на этой платформе" };
  const { label } = config.launchd;
  await run("launchctl", ["bootout", `gui/${UID}/${label}`]);
  if (await waitFor(async () => !(await agentLoaded(label)))) return { ok: true };
  return { ok: false, error: `агент ${label} всё ещё загружен` };
}
