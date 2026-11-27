import { define } from "@opencode/plugin/tui/plugin";
import type {
  TuiPluginContext,
  TuiSlotInput,
  TuiToastInput,
} from "@opencode/plugin/tui/plugin";
import { createSignal } from "solid-js";
import { openSync, existsSync, readFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { loadConfig } from "./config.ts";
import { listModels } from "./models.ts";
import {
  PS_ARGS,
  parseServers,
  probeHealth,
  probePort,
  serverForModel,
  serverDetail,
  slotDecoded,
} from "./servers.ts";
import { argOf, fitName, run, sameModel } from "./util.ts";
import {
  checkMemory,
  checkPressure,
  estimateFootprint,
  fileSize,
  formatBytes,
  readMemory,
  readPressure,
} from "./memory.ts";
import * as launchd from "./launchd.ts";
import { collectAgents, formatAgentRow, blinking } from "./agents.ts";
import { blockElement, fallbackElement, logElement } from "./ui.ts";
import type {
  AgentEntry,
  AgentRow,
  BlockRow,
  ModelInfo,
  ModelRow,
  Notice,
  PlistInfo,
  RateSample,
  ServerInfo,
  Snapshot,
  TextRow,
} from "./types.ts";

const ERROR_TTL_MS = 10_000;
const TICK_MS = 400;
const MEMORY_NOTICE_MS = 5_000;
// Диалог, закрытый без выбора в первые доли секунды, — эхо того же клика
// (mouseup/backdrop), а не ответ: показываем его повторно.
const CONFIRM_ECHO_MS = 400;

export default define({
  id: "local-models",
  setup(ctx: TuiPluginContext) {
    const config = loadConfig(ctx.options ?? {});
    const [snapshot, setSnapshot] = createSignal<Snapshot>({
      servers: [],
      portBusy: false,
      checkedAt: null,
    });
    const [error, setError] = createSignal<string | null>(null);
    const [agentGroups, setAgentGroups] = createSignal<Map<string, AgentEntry[]>>(new Map());
    const [tick, setTick] = createSignal(0);
    // Живая скорость генерации для running-строки агента.
    const [throughput, setThroughput] = createSignal<number | null>(null);
    // Нехватка памяти: красный мигающий маркер на 5 с у конкретной модели.
    const [notice, setNotice] = createSignal<Notice | null>(null);
    const attempted = new Set<string>();
    // Разовая команда «запустить всё равно»: действует на одну попытку старта.
    let bypassNext = false;
    // Работа до старта плагина не показывается: после рестарта блок пуст.
    const since = Date.now();
    let errorTimer: ReturnType<typeof setTimeout> | null = null;

    function fail(message: unknown): void {
      setError(String(message));
      if (errorTimer) clearTimeout(errorTimer);
      errorTimer = setTimeout(() => setError(null), ERROR_TTL_MS);
    }

    // Свёрнутость переживает рестарты: storage.store — durable (не memory).
    let view: { open: boolean };
    let setView: (mutation: (draft: { open: boolean }) => void) => unknown;
    try {
      [view, setView] = ctx.storage.store("view", { initial: { open: true } });
    } catch {
      const [open, setOpen] = createSignal(true);
      view = {
        get open() {
          return open();
        },
      };
      setView = (mutation) => {
        const draft = { open: open() };
        mutation(draft);
        setOpen(draft.open);
      };
    }
    const isOpen = (): boolean => Boolean(view.open);
    const toggleOpen = (): void => {
      try {
        void setView((draft) => {
          draft.open = !draft.open;
        });
      } catch {
        /* персист не критичен */
      }
    };

    async function collect(): Promise<void> {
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
        fail(`server poll: ${(err as Error)?.message ?? err}`);
      }
    }

    function alive(pid: number): boolean {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    }

    async function stopServers(pids: number[]): Promise<void> {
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

    async function unloadAll(): Promise<void> {
      // Сначала снимаем launchd-агент, иначе KeepAlive поднимет процесс снова
      if (await launchd.agentLoaded(config.launchd.label)) {
        const result = await launchd.unload(config);
        if (!result.ok) fail(result.error);
      }
      const psOut = await run("ps", PS_ARGS);
      await stopServers(parseServers(psOut).map((server) => server.pid));
    }

    // В рантайме toast — стек с .show(), в типах — функция: поддерживаем оба.
    function toast(input: TuiToastInput): boolean {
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

    function armBypass(): void {
      bypassNext = true;
      toast({
        variant: "warning",
        title: config.title,
        message: "Next start skips the memory check",
        duration: MEMORY_NOTICE_MS,
      });
    }

    // Toast не умеет кнопок, поэтому вопрос «всё равно запустить?» — модальный
    // диалог с Yes/No. null — диалог недоступен (или уже открыт), тогда
    // остаётся прежний toast с цифрами.
    let confirming = false;
    async function askStartAnyway(message: string): Promise<boolean | null> {
      const dialog = ctx.ui?.dialog;
      if (!dialog || typeof dialog.confirm !== "function") return null;
      if (confirming) return null;
      const open = (): Promise<{ answer: boolean | undefined; elapsed: number }> => {
        const started = Date.now();
        return dialog
          .confirm({
            title: config.title,
            message,
            label: { confirm: "Yes", cancel: "No" },
          })
          .then((answer) => ({ answer, elapsed: Date.now() - started }));
      };
      confirming = true;
      try {
        const first = await open();
        if (first.answer === undefined && first.elapsed < CONFIRM_ECHO_MS) {
          const second = await open();
          if (second.answer === undefined) return null;
          return second.answer === true;
        }
        return first.answer === true;
      } catch {
        return null;
      } finally {
        confirming = false;
      }
    }

    // Какой ctx будет у процесса: живой сервер, затем config.args, затем плист.
    function ctxFor(servers: ServerInfo[], plist: PlistInfo | null): number | null {
      const live = servers.find((server) => Number(server.ctx) > 0);
      if (live) return Number(live.ctx);
      const fromArgs = argOf(config.args, ["-c", "--ctx-size", "-ctx"]);
      if (fromArgs) return Number(fromArgs);
      return plist?.ctx ?? null;
    }

    // Перед запуском: выдержит ли система ещё одну модель.
    // footprint — файл модели + draft + KV по ctx + запас против свободной
    // памяти; pressure — только давление памяти и нижний порог.
    // Не читается — пропускаем (fail-open): сломанный парсер не должен
    // блокировать запуск.
    async function memoryGuard(
      model: ModelInfo,
      draftPath: string | null,
      ctxSize: number | null
    ): Promise<boolean> {
      if (!config.memory.enabled) return true;
      if (bypassNext) {
        bypassNext = false;
        toast({
          variant: "warning",
          title: config.title,
          message: "Starting without the memory check",
          duration: MEMORY_NOTICE_MS,
        });
        return true;
      }

      const mem = await readMemory({ purgeable: config.memory.purgeable });
      if (!mem) return true;
      const available = mem.available + (config.memory.countSwap ? mem.swapFree : 0);

      let ok: boolean;
      let message: string;
      if (config.memory.mode === "pressure") {
        const verdict = checkPressure({
          pressure: await readPressure(),
          available,
          minAvailable: config.memory.minAvailableBytes,
        });
        ok = verdict.ok;
        message =
          verdict.reason === "pressure"
            ? `Low memory: system under pressure, ${formatBytes(available)} free`
            : `Low memory: ${formatBytes(available)} free, ${formatBytes(config.memory.minAvailableBytes)} required`;
      } else {
        const verdict = checkMemory({
          need: estimateFootprint({
            modelBytes: fileSize(model.path),
            draftBytes:
              draftPath && draftPath !== model.path ? fileSize(draftPath) : 0,
            ctx: ctxSize ?? 0,
            headroomBytes: config.memory.headroomBytes,
            kvPerToken: config.memory.kvPerTokenBytes,
          }),
          available,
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
          duration: MEMORY_NOTICE_MS,
        });
        return true;
      }

      // Отказ: красный мигающий маркер у модели. Если диалог был показан,
      // пользователь уже видел цифры и ответил «No» — toast не дублируем.
      setNotice({ file: model.file, until: Date.now() + MEMORY_NOTICE_MS });
      if (
        answer === null &&
        !toast({ variant: "error", title: config.title, message, duration: MEMORY_NOTICE_MS })
      ) {
        fail(message);
      }
      return false;
    }

    // Клик: запущена — выгружаем, не запущена — поднимаем.
    // launchd-агент (если plist указывает на эту модель) важнее spawn.
    async function toggleModel(model: ModelInfo): Promise<void> {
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

      // Выгружать проще, чем запускать: проверка только на старте и до того,
      // как гасим уже работающие модели.
      const liveDraft = servers.find((server) => server.draftPath)?.draftPath ?? null;
      const draftPath = liveDraft || plist?.draftPath || null;
      if (!(await memoryGuard(model, draftPath, ctxFor(servers, plist)))) return;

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
        if (!config.bin || !existsSync(config.bin)) {
          fail(
            config.bin
              ? `llama-server not found: ${config.bin}`
              : "llama-server not found: set bin or add it to PATH"
          );
          return;
        }
        if (!existsSync(model.path)) {
          fail(`model not found: ${model.path}`);
          return;
        }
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
          child.on("error", (err) => fail(`start: ${err?.message ?? err}`));
          child.unref();
        } catch (err) {
          fail(`start: ${(err as Error)?.message ?? err}`);
          return;
        }
      }
      setTimeout(collect, 1500);
      setTimeout(collect, 4000);
    }

    function draftOwnerFor(file: string, servers: ServerInfo[]): ServerInfo | null {
      return (
        servers.find(
          (server) =>
            server.draftPath && String(server.draftPath).split("/").pop() === file
        ) ?? null
      );
    }

    // Живая скорость из llama-server /slots: n_decoded растёт на ходу.
    // Окно ~2 с сглаживает рывки, смена задачи сбрасывает выборку.
    let rateSamples: RateSample[] = [];
    let sampling = false;
    async function sampleThroughput(): Promise<void> {
      if (sampling) return;
      const runningAgents = [...agentGroups().values()].some((list) =>
        list.some((entry) => entry.running)
      );
      const server = snapshot().servers.find(
        (item) => item.health === "ready" && item.port
      );
      // /slots опрашиваем только когда кому-то реально нужна скорость.
      if (!server || !runningAgents) {
        rateSamples = [];
        setThroughput(null);
        return;
      }
      sampling = true;
      try {
        const url = `http://${server.host || config.host}:${server.port}/slots`;
        const init: { signal?: AbortSignal } = {};
        // AbortSignal.timeout есть не во всех рантаймах хоста.
        if (typeof AbortSignal?.timeout === "function") {
          init.signal = AbortSignal.timeout(1500);
        }
        const res = await fetch(url, init);
        if (!res.ok) throw new Error(String(res.status));
        const slots = (await res.json()) as unknown;
        const slot = Array.isArray(slots)
          ? (
              slots as Array<{ is_processing?: boolean; id_task?: unknown }>
            ).find((item) => item.is_processing)
          : null;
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
        const seconds = (at - first.at) / 1000;
        if (rateSamples.length < 2 || seconds < 0.5) return;
        setThroughput(Math.max(0, (decoded - first.decoded) / seconds));
      } catch {
        rateSamples = [];
        setThroughput(null);
      } finally {
        sampling = false;
      }
    }

    // Строки агентов для модели: работа идёт только у запущенного сервера.
    function agentRowsFor(server: ServerInfo): AgentRow[] {
      const now = Date.now();
      const groups = agentGroups();
      const list =
        groups.get(server.name) ??
        groups.get(String(server.name).toLowerCase()) ??
        [];
      return list.map((entry) => formatAgentRow(entry, { now, tps: throughput() }));
    }

    function formatRows(input: TuiSlotInput | undefined): BlockRow[] {
      const snap = snapshot();
      const models = listModels(config.modelsDir);
      const rows: BlockRow[] = [];

      const session = input?.sessionID ? ctx.data.session.get(input.sessionID) : null;
      const activeModel = session?.model?.id ?? null;

      const plist = launchd.plistInfo(config.launchd.plist);
      const draftFiles = new Set(
        [
          ...snap.servers.map((s) =>
            s.draftPath ? String(s.draftPath).split("/").pop() : null
          ),
          plist?.draftPath ? String(plist.draftPath).split("/").pop() : null,
        ].filter((value): value is string => Boolean(value))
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
        // Живёт внутри чужого процесса (speculative decoding) — своего сервера нет
        const nested = Boolean(draftOwner && !runningServer);
        // Стрелка смотрит на строку основной модели, в чей процесс встроен draft
        const ownerIndex = nested
          ? models.findIndex((m) => m.file === draftOwner?.model)
          : -1;
        const marker = nested ? (ownerIndex !== -1 && ownerIndex < i ? "↑" : "↓") : "•";
        const isActive =
          runningServer &&
          (sameModel(activeModel, runningServer.name) ||
            sameModel(activeModel, runningServer.model));

        // Пока на модели идёт задача, её кружок мигает. Красный мигающий —
        // 5 с после отказа в памяти.
        const agents = runningServer ? agentRowsFor(runningServer) : [];
        const busy = agents.some((agent) => agent.running);
        const memoryNotice = notice();
        const flagged = Boolean(
          memoryNotice &&
            memoryNotice.file === model.file &&
            memoryNotice.until > Date.now()
        );

        const row: ModelRow = {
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
          agents,
        };
        rows.push(row);
      }

      if (snap.portBusy) {
        const row: TextRow = {
          kind: "text",
          text: `port :${config.port} is busy`,
          tone: "warn",
        };
        rows.push(row);
      }

      const problem = error();
      if (problem) {
        rows.unshift({ kind: "text", text: `error: ${problem}`, tone: "error" });
      }

      return rows;
    }

    function readLogLines(maxWidth: number): string[] {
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
        return [`cannot read ${config.logFile}`];
      }
    }

    function showLog(): void {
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
        let rows: BlockRow[];
        try {
          rows = formatRows(input);
          return blockElement({
            config,
            theme: ctx.theme,
            open: isOpen(),
            rows,
            onToggle: toggleOpen,
            onRow: (model) => {
              toggleModel(model).catch((err) => fail((err as Error)?.message ?? err));
            },
            onView: (key) => {
              try {
                ctx.ui.router.navigate({ type: "session", sessionID: key });
              } catch (err) {
                fail(`open session: ${(err as Error)?.message ?? err}`);
              }
            },
          });
        } catch (err) {
          // Молча исчезнувший блок хуже видимой ошибки: слои и тема могут
          // поменяться, и падение render убирает вклад целиком.
          return fallbackElement({
            theme: ctx.theme,
            title: config.title,
            message: `render error: ${(err as Error)?.message ?? err}`,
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
            id: "local-models.start-anyway",
            title: "Start local model without memory check",
            description: "Skip the memory guard for the next model start",
            group: "Session",
            palette: true,
            slash: { name: "start-anyway-local-model" },
            run: () => armBypass(),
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
    const ticker = setInterval(() => {
      setTick((value) => value + 1);
      void sampleThroughput();
    }, TICK_MS);
    return () => {
      clearInterval(timer);
      clearInterval(ticker);
      if (errorTimer) clearTimeout(errorTimer);
    };
  },
});
