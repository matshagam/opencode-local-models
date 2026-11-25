import { define } from "@opencode/plugin/tui/plugin";
import { createSignal } from "solid-js";
import { openSync, existsSync, readFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { loadConfig } from "./config.js";
import { listModels } from "./models.js";
import {
  PS_ARGS,
  parseServers,
  probeHealth,
  probePort,
  serverForModel,
  serverDetail,
} from "./servers.js";
import { fitName, run, sameModel } from "./util.js";
import * as launchd from "./launchd.js";
import { collectAgents, formatAgentRow } from "./agents.js";
import { blockElement, fallbackElement, logElement } from "./ui.js";

const ERROR_TTL_MS = 10_000;
const TICK_MS = 1000;

export default define({
  id: "local-models",
  setup(ctx) {
    const config = loadConfig(ctx.options ?? {});
    const [snapshot, setSnapshot] = createSignal({
      servers: [],
      portBusy: false,
      checkedAt: null,
    });
    const [error, setError] = createSignal(null);
    const [agentGroups, setAgentGroups] = createSignal(new Map());
    // Свёрнутость строк агентов живёт в памяти: это состояния запуска, не настройка.
    const [expanded, setExpanded] = createSignal({});
    const [tick, setTick] = createSignal(0);
    const attempted = new Set();
    // Работа до старта плагина не показывается: после рестарта блок пуст.
    const since = Date.now();
    let errorTimer = null;

    const isExpanded = (key) => Boolean(expanded()[key]);
    const toggleExpanded = (key) =>
      setExpanded((map) => ({ ...map, [key]: !map[key] }));

    function fail(message) {
      setError(String(message));
      if (errorTimer) clearTimeout(errorTimer);
      errorTimer = setTimeout(() => setError(null), ERROR_TTL_MS);
    }

    // Свёрнутость переживает рестарты: storage.store — durable (не memory).
    let view;
    let setView;
    try {
      [view, setView] = ctx.storage.store("view", { initial: { open: true } });
    } catch {
      const [open, setOpen] = createSignal(true);
      view = { get open() { return open(); } };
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
        /* персист не критичен */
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
        const portBusy =
          servers.length === 0 && (await probePort(config.host, config.port));
        setSnapshot({ servers, portBusy, checkedAt: Date.now() });
        // Агенты только по запущенным моделям: у выгруженной работы нет.
        const groups = await collectAgents({
          ctx,
          serverNames: servers.map((server) => server.name),
          attempted,
          since,
        });
        setAgentGroups(groups);
      } catch (err) {
        fail(`опрос серверов: ${err?.message ?? err}`);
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
          /* уже мёртв */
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
          /* ignore */
        }
      }
      await collect();
    }

    async function unloadAll() {
      // Сначала снимаем launchd-агент, иначе KeepAlive поднимет процесс снова
      if (await launchd.agentLoaded(config.launchd.label)) {
        const result = await launchd.unload(config);
        if (!result.ok) fail(result.error);
      }
      const psOut = await run("ps", PS_ARGS);
      await stopServers(parseServers(psOut).map((server) => server.pid));
    }

    // Клик: запущена — выгружаем, не запущена — поднимаем.
    // launchd-агент (если plist указывает на эту модель) важнее spawn.
    async function toggleModel(model) {
      setError(null);
      const psOut = await run("ps", PS_ARGS);
      const servers = parseServers(psOut);
      const running = serverForModel(model, servers);
      const plist = launchd.plistInfo(config.launchd.plist);
      const managed = Boolean(plist && plist.modelPath === model.path);

      if (running) {
        if (managed) {
          const result = await launchd.unload(config);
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

      // Порт один: перед запуском гасим всё, что уже висит
      if (servers.length > 0) await stopServers(servers.map((server) => server.pid));

      if (managed) {
        const result = await launchd.load(config);
        if (!result.ok) fail(result.error);
      } else {
        // Иначе агент займёт порт
        if (await launchd.agentLoaded(config.launchd.label)) {
          await launchd.unload(config);
        }
        if (!existsSync(config.bin)) {
          fail(`нет llama-server: ${config.bin}`);
          return;
        }
        if (!existsSync(model.path)) {
          fail(`нет модели: ${model.path}`);
          return;
        }
        const liveDraft = servers.find((server) => server.draftPath)?.draftPath ?? null;
        const draftPath = liveDraft || plist?.draftPath || null;
        const draftArgs =
          draftPath && draftPath !== model.path ? ["--spec-draft-model", draftPath] : [];
        try {
          const out = openSync(config.logFile, "a");
          const child = spawn(
            config.bin,
            [
              "-m", model.path,
              "--alias", model.name,
              ...draftArgs,
              ...config.args,
              "--host", config.host,
              "--port", String(config.port),
            ],
            { detached: true, stdio: ["ignore", out, out] }
          );
          child.on("error", (err) => fail(`запуск: ${err?.message ?? err}`));
          child.unref();
        } catch (err) {
          fail(`запуск: ${err?.message ?? err}`);
          return;
        }
      }
      setTimeout(collect, 1500);
      setTimeout(collect, 4000);
    }

    function draftOwnerFor(file, servers) {
      return (
        servers.find(
          (server) => server.draftPath && String(server.draftPath).split("/").pop() === file
        ) ?? null
      );
    }

    // Строки агентов для модели: работа идёт только у запущенного сервера.
    function agentRowsFor(server) {
      const now = Date.now();
      const groups = agentGroups();
      const list =
        groups.get(server.name) ??
        groups.get(String(server.name).toLowerCase()) ??
        [];
      // Читаем tick, чтобы время и «дыхание» обновлялись между опросами.
      const currentTick = tick();
      return list.map((entry) =>
        formatAgentRow(entry, {
          now,
          tick: currentTick,
          expanded: isExpanded(entry.key),
        })
      );
    }

    function formatRows(input) {
      const snap = snapshot();
      const models = listModels(config.modelsDir);
      const rows = [];

      const server = input?.sessionID ? ctx.data.session.get(input.sessionID) : null;
      const activeModel = server?.model?.id ?? null;

      const plist = launchd.plistInfo(config.launchd.plist);
      const draftFiles = new Set(
        [
          ...snap.servers.map((s) => (s.draftPath ? String(s.draftPath).split("/").pop() : null)),
          plist?.draftPath ? String(plist.draftPath).split("/").pop() : null,
        ].filter(Boolean)
      );

      if (models.length === 0) {
        rows.push({ kind: "text", text: `нет моделей в ${config.modelsDir}`, tone: "muted" });
      }

      for (let i = 0; i < models.length; i++) {
        const model = models[i];
        const runningServer = serverForModel(model, snap.servers);
        const isDraft = draftFiles.has(model.file);
        const draftOwner = isDraft ? draftOwnerFor(model.file, snap.servers) : null;
        // Живёт внутри чужого процесса (speculative decoding) — своего сервера нет
        const nested = Boolean(draftOwner && !runningServer);
        // Стрелка смотрит на строку основной модели, в чей процесс встроен draft
        const ownerIndex = nested ? models.findIndex((m) => m.file === draftOwner.model) : -1;
        const marker = nested ? (ownerIndex !== -1 && ownerIndex < i ? "↑" : "↓") : "•";
        const isActive =
          runningServer &&
          (sameModel(activeModel, runningServer.name) || sameModel(activeModel, runningServer.model));

        rows.push({
          kind: "model",
          model,
          running: Boolean(runningServer),
          active: Boolean(isActive),
          nested,
          draftUp: Boolean(draftOwner),
          marker,
          name: fitName(model.name, config.nameMax),
          detail: runningServer ? serverDetail(runningServer) : nested ? null : "не запущена",
          agents: runningServer ? agentRowsFor(runningServer) : [],
        });
      }

      if (snap.portBusy) {
        rows.push({
          kind: "text",
          text: `порт :${config.port} занят другим процессом`,
          tone: "warn",
        });
      }

      const problem = error();
      if (problem) {
        rows.unshift({ kind: "text", text: `ошибка: ${problem}`, tone: "error" });
      }

      return rows;
    }

    function readLogLines(maxWidth) {
      try {
        const text = readFileSync(config.logFile, "utf8");
        return text
          .split("\n")
          .filter((line) => line.length > 0)
          .slice(-config.logLines)
          .map((line) =>
            line.length > maxWidth ? line.slice(0, maxWidth - 1) + "…" : line
          );
      } catch {
        return [`не удалось прочитать ${config.logFile}`];
      }
    }

    function showLog() {
      // Ширина окна заранее неизвестна: size "large" — доля экрана.
      // Оставляем запас на рамку и padding, чтобы строки не переносились.
      const width = Math.max(60, Math.floor((ctx.renderer?.width ?? 120) * 0.55) - 6);
      ctx.ui.dialog.show(() =>
        logElement({
          theme: ctx.theme,
          title: `log · ${config.logFile}`,
          lines: readLogLines(width),
        })
      );
      try {
        ctx.ui.dialog.set({ size: "large" });
      } catch {
        /* размер по умолчанию */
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
            onAgent: (key) => toggleExpanded(key),
            onView: (key) => {
              try {
                ctx.ui.router.navigate({ type: "session", sessionID: key });
              } catch (err) {
                fail(`переход в сессию: ${err?.message ?? err}`);
              }
            },
          });
        } catch (err) {
          // Молча исчезнувший блок хуже видимой ошибки: слои и тема могут
          // поменяться, и падение render убирает вклад целиком.
          return fallbackElement({
            theme: ctx.theme,
            title: config.title,
            message: `ошибка отрисовки: ${err?.message ?? err}`,
          });
        }
      },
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
            run: () => unloadAll(),
          },
          {
            id: "local-models.toggle",
            title: "Toggle local server block",
            description: "Collapse or expand the Local server sidebar block",
            group: "Session",
            palette: true,
            slash: { name: "toggle-local-server" },
            run: () => toggleOpen(),
          },
          {
            id: "local-models.log",
            title: "Show llama-server log",
            description: "Tail of the local llama-server log file",
            group: "Session",
            palette: true,
            slash: { name: "local-models-log" },
            run: () => showLog(),
          },
        ],
      }));
    } catch {
      /* клавиши недоступны — остаётся только отображение */
    }

    collect();
    const timer = setInterval(collect, config.refreshMs);
    const ticker = setInterval(() => setTick((value) => value + 1), TICK_MS);
    return () => {
      clearInterval(timer);
      clearInterval(ticker);
      if (errorTimer) clearTimeout(errorTimer);
    };
  },
});
