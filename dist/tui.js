// src/tui.js
import { define } from "@opencode/plugin/tui/plugin";
import { createSignal } from "solid-js";
import { openSync, existsSync, readFileSync as readFileSync2 } from "node:fs";
import { spawn } from "node:child_process";

// src/config.js
import { homedir } from "node:os";
import { join } from "node:path";

// src/util.js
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
    if (names.includes(tokens[i]) && tokens[i + 1]) return tokens[i + 1];
    for (const name of names) {
      if (tokens[i].startsWith(name + "=")) return tokens[i].slice(name.length + 1);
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
  if (typeof value !== "string" || value.length === 0) return value;
  if (value === "~") return home;
  if (value.startsWith("~/")) return `${home}/${value.slice(2)}`;
  return value;
}

// src/config.js
var HOME = homedir() || process.env.HOME || "";
var DEFAULTS = {
  modelsDir: join(HOME, "llm", "models"),
  bin: join(HOME, "llm", "bin", "llama-2.73.0", "llama-server"),
  host: "127.0.0.1",
  port: 1234,
  // -c 12288: на 16384 draft вытесняет основную модель (OOM на генерации)
  args: [
    "-c",
    "12288",
    "-ngl",
    "38",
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
  launchd: {
    label: "local.llm.llama-server",
    plist: join(HOME, "Library", "LaunchAgents", "local.llm.llama-server.plist")
  }
};
function pick(value, fallback) {
  return value === void 0 || value === null ? fallback : value;
}
function loadConfig(options = {}) {
  const launchd = { ...DEFAULTS.launchd, ...options.launchd ?? {} };
  const config = {
    modelsDir: expandHome(pick(options.modelsDir, DEFAULTS.modelsDir), HOME),
    bin: expandHome(pick(options.bin, DEFAULTS.bin), HOME),
    host: String(pick(options.host, DEFAULTS.host)),
    port: Number(pick(options.port, DEFAULTS.port)) || DEFAULTS.port,
    args: Array.isArray(options.args) ? options.args.map(String) : DEFAULTS.args,
    logFile: expandHome(pick(options.logFile, DEFAULTS.logFile), HOME),
    refreshMs: Math.max(1e3, Number(pick(options.refreshMs, DEFAULTS.refreshMs)) || DEFAULTS.refreshMs),
    sidebarWidth: Math.max(20, Number(pick(options.sidebarWidth, DEFAULTS.sidebarWidth)) || DEFAULTS.sidebarWidth),
    title: String(pick(options.title, DEFAULTS.title)),
    logLines: Math.max(5, Number(pick(options.logLines, DEFAULTS.logLines)) || DEFAULTS.logLines),
    launchd: {
      label: String(launchd.label),
      plist: expandHome(String(launchd.plist), HOME)
    }
  };
  config.nameMax = config.sidebarWidth - 4;
  return config;
}

// src/models.js
import { readdirSync } from "node:fs";
import { join as join2 } from "node:path";
function listModels(modelsDir) {
  try {
    return readdirSync(modelsDir).filter((file) => /\.gguf$/i.test(file)).sort().map((file) => ({
      file,
      path: join2(modelsDir, file),
      name: file.replace(/\.gguf$/i, "").replace(/[-_]Q\d.*$/i, "").toLowerCase()
    }));
  } catch {
    return [];
  }
}

// src/servers.js
import { connect } from "node:net";
var GIB = 1024 ** 3;
function psArgs() {
  if (process.platform === "linux") return ["-eo", "pid=,rss=,args="];
  return ["-axo", "pid=,rss=,command="];
}
function parseServers(psOut) {
  const servers = [];
  for (const line of String(psOut).split("\n")) {
    const match = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
    if (!match) continue;
    const cmd = match[3];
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
      rssGiB: Number(match[2]) * 1024 / GIB,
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
    if (res.status === 503) return "\u0437\u0430\u0433\u0440\u0443\u0437\u043A\u0430";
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
function serverForModel(model, servers) {
  return servers.find((server) => server.model === baseName(model.path)) || null;
}
function serverDetail(server) {
  const rss = server.rssGiB >= 1 ? `${server.rssGiB.toFixed(1)}G` : `${Math.round(server.rssGiB * 1024)}M`;
  return `${rss} \xB7 ${fmtCtx(server.ctx)} \xB7 :${server.port} \xB7 ${server.health}`;
}

// src/launchd.js
import { readFileSync } from "node:fs";
var UID = typeof process.getuid === "function" ? process.getuid() : 501;
function supported() {
  return process.platform === "darwin";
}
function plistInfo(plistPath) {
  try {
    const xml = readFileSync(plistPath, "utf8");
    const args = [...xml.matchAll(/<string>([\s\S]*?)<\/string>/g)].map((m) => m[1]);
    const modelPath = argOf(args, ["-m", "--model"]);
    if (!modelPath) return null;
    const draftPath = argOf(args, [
      "--spec-draft-model",
      "-md",
      "--model-draft",
      "--draft-model"
    ]);
    return { modelPath, draftPath: draftPath || null };
  } catch {
    return null;
  }
}
async function agentLoaded(label) {
  if (!supported()) return false;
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
  if (!supported()) return { ok: false, error: "launchd \u043D\u0435\u0434\u043E\u0441\u0442\u0443\u043F\u0435\u043D \u043D\u0430 \u044D\u0442\u043E\u0439 \u043F\u043B\u0430\u0442\u0444\u043E\u0440\u043C\u0435" };
  const { label, plist } = config.launchd;
  if (await agentLoaded(label)) {
    await run("launchctl", ["kickstart", "-k", `gui/${UID}/${label}`]);
  } else {
    await run("launchctl", ["bootstrap", `gui/${UID}`, plist]);
  }
  if (await waitFor(() => agentLoaded(label))) return { ok: true };
  return { ok: false, error: `\u043D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u0437\u0430\u0433\u0440\u0443\u0437\u0438\u0442\u044C \u0430\u0433\u0435\u043D\u0442 ${label}` };
}
async function unload(config) {
  if (!supported()) return { ok: false, error: "launchd \u043D\u0435\u0434\u043E\u0441\u0442\u0443\u043F\u0435\u043D \u043D\u0430 \u044D\u0442\u043E\u0439 \u043F\u043B\u0430\u0442\u0444\u043E\u0440\u043C\u0435" };
  const { label } = config.launchd;
  await run("launchctl", ["bootout", `gui/${UID}/${label}`]);
  if (await waitFor(async () => !await agentLoaded(label))) return { ok: true };
  return { ok: false, error: `\u0430\u0433\u0435\u043D\u0442 ${label} \u0432\u0441\u0451 \u0435\u0449\u0451 \u0437\u0430\u0433\u0440\u0443\u0436\u0435\u043D` };
}

// src/ui.js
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
  onRow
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
            fg: row.running || row.draftUp ? colors.success : colors.muted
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
    return jsx("box", {
      flexDirection: "column",
      gap: 0,
      onMouseDown: () => onRow(row.model),
      children: [
        nameRow,
        jsx("text", {
          children: ("  " + row.detail).replaceAll(" ", "\xA0"),
          fg: colors.muted
        })
      ]
    });
  });
  return jsx("box", {
    flexDirection: "column",
    gap: 0,
    children: [headerRow, ...body]
  });
}
function logElement({ theme, title, lines }) {
  const colors = palette(theme);
  const content = lines.length > 0 ? lines.map(
    (line) => jsx("text", {
      wrapMode: "none",
      children: line.replaceAll(" ", "\xA0") || "\xA0",
      fg: colors.muted
    })
  ) : [jsx("text", { children: "\u043B\u043E\u0433 \u043F\u0443\u0441\u0442", fg: colors.muted })];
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

// src/tui.js
var ERROR_TTL_MS = 1e4;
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
      view = { get open() {
        return open();
      } };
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
        const psOut = await run("ps", psArgs());
        const servers = parseServers(psOut);
        await Promise.all(
          servers.map(async (server) => {
            server.health = await probeHealth(server);
          })
        );
        const portBusy = servers.length === 0 && await probePort(config.host, config.port);
        setSnapshot({ servers, portBusy, checkedAt: Date.now() });
      } catch (err) {
        fail(`\u043E\u043F\u0440\u043E\u0441 \u0441\u0435\u0440\u0432\u0435\u0440\u043E\u0432: ${err?.message ?? err}`);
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
      if (supported() && await agentLoaded(config.launchd.label)) {
        const result = await unload(config);
        if (!result.ok) fail(result.error);
      }
      const psOut = await run("ps", psArgs());
      await stopServers(parseServers(psOut).map((server) => server.pid));
    }
    async function toggleModel(model) {
      setError(null);
      const psOut = await run("ps", psArgs());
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
      if (servers.length > 0) await stopServers(servers.map((server) => server.pid));
      if (managed) {
        const result = await load(config);
        if (!result.ok) fail(result.error);
      } else {
        if (supported() && await agentLoaded(config.launchd.label)) {
          await unload(config);
        }
        if (!existsSync(config.bin)) {
          fail(`\u043D\u0435\u0442 llama-server: ${config.bin}`);
          return;
        }
        if (!existsSync(model.path)) {
          fail(`\u043D\u0435\u0442 \u043C\u043E\u0434\u0435\u043B\u0438: ${model.path}`);
          return;
        }
        const liveDraft = servers.find((server) => server.draftPath)?.draftPath ?? null;
        const draftPath = liveDraft || plist?.draftPath || null;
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
          child.on("error", (err) => fail(`\u0437\u0430\u043F\u0443\u0441\u043A: ${err?.message ?? err}`));
          child.unref();
        } catch (err) {
          fail(`\u0437\u0430\u043F\u0443\u0441\u043A: ${err?.message ?? err}`);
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
    function formatRows(input) {
      const snap = snapshot();
      const models = listModels(config.modelsDir);
      const rows = [];
      const server = input?.sessionID ? ctx.data.session.get(input.sessionID) : null;
      const activeModel = server?.model?.id ?? null;
      const plist = plistInfo(config.launchd.plist);
      const draftFiles = new Set(
        [
          ...snap.servers.map((s) => s.draftPath ? String(s.draftPath).split("/").pop() : null),
          plist?.draftPath ? String(plist.draftPath).split("/").pop() : null
        ].filter(Boolean)
      );
      if (models.length === 0) {
        rows.push({ kind: "text", text: `\u043D\u0435\u0442 \u043C\u043E\u0434\u0435\u043B\u0435\u0439 \u0432 ${config.modelsDir}`, tone: "muted" });
      }
      for (let i = 0; i < models.length; i++) {
        const model = models[i];
        const runningServer = serverForModel(model, snap.servers);
        const isDraft = draftFiles.has(model.file);
        const draftOwner = isDraft ? draftOwnerFor(model.file, snap.servers) : null;
        const nested = Boolean(draftOwner && !runningServer);
        const ownerIndex = nested ? models.findIndex((m) => m.file === draftOwner.model) : -1;
        const marker = nested ? ownerIndex !== -1 && ownerIndex < i ? "\u2191" : "\u2193" : "\u2022";
        const isActive = runningServer && (sameModel(activeModel, runningServer.name) || sameModel(activeModel, runningServer.model));
        rows.push({
          kind: "model",
          model,
          running: Boolean(runningServer),
          active: Boolean(isActive),
          nested,
          draftUp: Boolean(draftOwner),
          marker,
          name: fitName(model.name, config.nameMax),
          detail: runningServer ? serverDetail(runningServer) : nested ? null : "\u043D\u0435 \u0437\u0430\u043F\u0443\u0449\u0435\u043D\u0430"
        });
      }
      if (snap.portBusy) {
        rows.push({
          kind: "text",
          text: `\u043F\u043E\u0440\u0442 :${config.port} \u0437\u0430\u043D\u044F\u0442 \u0434\u0440\u0443\u0433\u0438\u043C \u043F\u0440\u043E\u0446\u0435\u0441\u0441\u043E\u043C`,
          tone: "warn"
        });
      }
      const problem = error();
      if (problem) {
        rows.unshift({ kind: "text", text: `\u043E\u0448\u0438\u0431\u043A\u0430: ${problem}`, tone: "error" });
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
        return [`\u043D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u043F\u0440\u043E\u0447\u0438\u0442\u0430\u0442\u044C ${config.logFile}`];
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
        } catch (err) {
          rows = [{ kind: "text", text: `\u043E\u0448\u0438\u0431\u043A\u0430: ${err?.message ?? err}`, tone: "error" }];
        }
        return blockElement({
          config,
          theme: ctx.theme,
          open: isOpen(),
          rows,
          onToggle: toggleOpen,
          onRow: (model) => {
            toggleModel(model).catch((err) => fail(err?.message ?? err));
          }
        });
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
    return () => {
      clearInterval(timer);
      if (errorTimer) clearTimeout(errorTimer);
    };
  }
});
export {
  tui_default as default
};
