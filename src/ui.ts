import { jsx } from "@opentui/solid/jsx-runtime";
import type { TuiTheme } from "@opencode/plugin/tui/plugin";
import type {
  BlockRow,
  ModelInfo,
  PluginConfig,
} from "./types.ts";

export interface Palette {
  base: string;
  muted: string;
  success: string;
  error: string;
  warn: string;
  border: string;
  background: string;
}

export function palette(theme: TuiTheme = {}): Palette {
  return {
    base: theme.text?.base ?? "#ffffff",
    muted: theme.text?.muted ?? "#9a9a9a",
    success: theme.text?.feedback?.success?.base ?? "#98c379",
    error: theme.text?.feedback?.error?.base ?? "#e06c75",
    warn: theme.text?.feedback?.warning?.base ?? "#e5c07b",
    border: theme.border?.base ?? theme.text?.muted ?? "#9a9a9a",
    background:
      theme.background?.raised?.base ?? theme.background?.base ?? "#1e1e1e",
  };
}

// Без явного fg OpenTUI рисует текст цветом фона, поэтому цвета берём из темы.
export function blockElement({
  config,
  theme,
  open,
  rows,
  onToggle,
  onRow,
  onView,
}: {
  config: PluginConfig;
  theme: TuiTheme;
  open: boolean;
  rows: BlockRow[];
  onToggle: () => void;
  onRow: (model: ModelInfo) => void;
  onView?: (key: string) => void;
}): unknown {
  const colors = palette(theme);

  const headerRow = jsx("box", {
    flexDirection: "row",
    gap: 1,
    onMouseDown: () => onToggle(),
    children: [
      jsx("text", { children: open ? "▼" : "▶", fg: colors.base }),
      jsx("text", { children: jsx("b", { children: config.title }), fg: colors.base }),
    ],
  });

  if (!open) {
    return jsx("box", {
      flexDirection: "column",
      gap: 0,
      children: [headerRow],
    });
  }

  const body = rows.map((row) => {
    if (row.kind !== "model") {
      return jsx("text", {
        children: String(row.text).replaceAll(" ", "\u00A0"),
        fg: colors[row.tone] ?? colors.base,
      });
    }

    const nameRow = jsx("box", {
      flexDirection: "row",
      gap: 1,
      children: [
        jsx("text", {
          children: row.marker,
          style: {
            fg: row.notice
              ? colors.error
              : row.running || row.draftUp
                ? colors.success
                : colors.muted,
          },
        }),
        jsx("text", {
          children: row.name.replaceAll(" ", "\u00A0"),
          fg: colors.base,
        }),
      ],
    });

    // Draft внутри чужого процесса: своей статистики нет, клик не нужен
    if (row.nested) {
      return jsx("box", {
        flexDirection: "column",
        gap: 0,
        children: [nameRow],
      });
    }

    // Клик по модели живёт на своей части, чтобы не срабатывать на строках
    // агентов под деталями: это соседние боксы, а не вложенные обработчики.
    const modelPart = jsx("box", {
      flexDirection: "column",
      gap: 0,
      onMouseDown: () => onRow(row.model),
      children: [
        nameRow,
        jsx("text", {
          wrapMode: "none",
          children: ("  " + (row.detail ?? "")).replaceAll(" ", "\u00A0"),
          fg: colors.muted,
        }),
      ],
    });

    // Строка агента: статус слева, [view] прибит к правому краю.
    const agentParts = (row.agents ?? []).map((agent) =>
      jsx("box", {
        flexDirection: "row",
        justifyContent: "space-between",
        width: "100%",
        gap: 0,
        children: [
          jsx("text", {
            wrapMode: "none",
            children: ("  " + agent.summary).replaceAll(" ", "\u00A0"),
            fg: colors.muted,
          }),
          // [view] открывает сессию, как в виджете Agents.
          jsx("box", {
            flexDirection: "row",
            gap: 0,
            onMouseDown: () => onView?.(agent.key),
            children: [
              jsx("text", { wrapMode: "none", children: "[view]", fg: colors.muted }),
            ],
          }),
        ],
      })
    );

    return jsx("box", {
      flexDirection: "column",
      gap: 0,
      children: [modelPart, ...agentParts],
    });
  });

  return jsx("box", {
    flexDirection: "column",
    gap: 0,
    children: [headerRow, ...body],
  });
}

export function fallbackElement({
  theme,
  title,
  message,
}: {
  theme: TuiTheme;
  title: string;
  message: string;
}): unknown {
  const colors = palette(theme);
  return jsx("box", {
    flexDirection: "column",
    gap: 0,
    children: [
      jsx("text", { children: jsx("b", { children: title }), fg: colors.base }),
      jsx("text", {
        wrapMode: "none",
        children: String(message).replaceAll(" ", "\u00A0"),
        fg: colors.error,
      }),
    ],
  });
}

export function logElement({
  theme,
  title,
  lines,
}: {
  theme: TuiTheme;
  title: string;
  lines: string[];
}): unknown {
  const colors = palette(theme);
  const content =
    lines.length > 0
      ? lines.map((line) =>
          jsx("text", {
            wrapMode: "none",
            children: line.replaceAll(" ", "\u00A0") || "\u00A0",
            fg: colors.muted,
          })
        )
      : [jsx("text", { children: "log is empty", fg: colors.muted })];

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
      ...content,
    ],
  });
}
