// Локальные типы TUI-API OpenCode 2.4.1. Пакет @opencode-ai/plugin 1.4.17
// описывает другой (устаревший) API: ui.DialogConfirm/ui.dialog.replace и
// keybind вместо реальных ui.dialog.confirm и keymap.layer. Держим только то,
// что плагин действительно использует, и сверяем с рантаймом.

declare module "@opencode/plugin/tui/plugin" {
  export interface TuiToastInput {
    variant?: "info" | "success" | "warning" | "error";
    title?: string;
    message: string;
    duration?: number;
  }

  export interface TuiThemeTextFeedback {
    success?: { base?: string };
    error?: { base?: string };
    warning?: { base?: string };
  }

  export interface TuiTheme {
    text?: {
      base?: string;
      muted?: string;
      feedback?: TuiThemeTextFeedback;
    };
    border?: { base?: string };
    background?: { base?: string; raised?: { base?: string } };
  }

  export interface TuiSessionInfo {
    id: string;
    title?: string;
    agent?: string;
    model?: { id?: string } | null;
    time?: { created?: number; updated?: number };
  }

  export interface TuiToolPart {
    type: string;
    name?: string;
    state?: { status?: string };
  }

  export interface TuiMessage {
    type: string;
    finish?: unknown;
    content?: TuiToolPart[];
    tokens?: {
      input?: number;
      output?: number;
      reasoning?: number;
      cache?: { read?: number; write?: number };
    };
    model?: { id?: string };
    time?: { created?: number; completed?: number };
  }

  export interface TuiSessionMessages {
    list(sessionID: string): TuiMessage[];
    sync(sessionID: string): Promise<unknown>;
  }

  export interface TuiSessionData {
    list(): TuiSessionInfo[];
    get(sessionID: string): TuiSessionInfo | undefined;
    status(sessionID: string): string;
    sync(sessionID: string): Promise<unknown>;
    message: TuiSessionMessages;
  }

  export interface TuiClient {
    session: {
      list(input: Record<string, unknown>): Promise<{ data?: TuiSessionInfo[] }>;
    };
  }

  export interface TuiDialogConfirmInput {
    title: string;
    message: string;
    label?: { confirm?: string; cancel?: string };
  }

  export interface TuiDialog {
    confirm(input: TuiDialogConfirmInput): Promise<boolean | undefined>;
    show(render: () => unknown, onClose?: () => void): void;
    set(input: { size?: "medium" | "large" | "xlarge" }): void;
    clear(): void;
  }

  export interface TuiSlotInput {
    sessionID?: string;
  }

  export interface TuiUi {
    toast: ((input: TuiToastInput) => void) | { show(input: TuiToastInput): void };
    dialog: TuiDialog;
    slot(input: {
      append: "sidebar.content";
      render: (input: TuiSlotInput) => unknown;
    }): unknown;
    router: { navigate(input: { type: string; sessionID: string }): void };
  }

  export interface TuiKeymapCommand {
    id: string;
    title: string;
    description?: string;
    group?: string;
    palette?: boolean;
    slash?: { name: string };
    run: () => unknown;
  }

  export interface TuiKeymapLayer {
    mode: "global" | "modal";
    commands: TuiKeymapCommand[];
  }

  export interface TuiStorage {
    store<T extends object>(
      key: string,
      options: { initial: T }
    ): [T, (mutation: (draft: T) => void) => unknown];
  }

  export interface TuiRenderer {
    width?: number;
  }

  export interface TuiPluginContext {
    options?: Record<string, unknown>;
    theme: TuiTheme;
    data: { session: TuiSessionData };
    client: TuiClient;
    ui: TuiUi;
    keymap: { layer(factory: () => TuiKeymapLayer): unknown };
    storage: TuiStorage;
    renderer?: TuiRenderer;
  }

  export interface TuiPluginDefinition {
    id: string;
    setup(ctx: TuiPluginContext): (() => void) | void;
  }

  export function define(input: TuiPluginDefinition): unknown;
}

declare module "@opentui/solid/jsx-runtime" {
  export type JsxElement = unknown;
  export function jsx(
    type: string | ((props: Record<string, unknown>) => JsxElement),
    props: Record<string, unknown>,
    key?: unknown
  ): JsxElement;
}

declare module "solid-js" {
  export type Accessor<T> = () => T;
  export type Setter<T> = (value: T | ((previous: T) => T)) => T;
  export function createSignal<T>(value: T): [Accessor<T>, Setter<T>];
}
