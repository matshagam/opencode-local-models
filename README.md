# opencode-local-models

OpenCode TUI sidebar plugin for local **llama.cpp** models.

Shows every `.gguf` in a models directory, whether its `llama-server` is
running, memory/context/port/health, and lets you load or unload a model with a
click. Speculative-decoding draft models are detected from the live process
arguments and shown as nested (arrow → main model) instead of a separate server.

## Sidebar

```
▼ Local server
• qwen3-coder-30b-a3b-instruct
  9.8G · ctx 12k · :1234 · ready
  [fixer] shell 5k 00:29           [view]
↓ qwen3-0.6b
```

- `•` green + details — server running
- `•` grey + `not running` — idle, click to load
- `↓` / `↑` — draft model embedded in another model's process; no own stats,
  no click. The arrow points at the owner row.

Under a running model the block shows one row for the session working on it
now, or the most recent one: `[role]`, status, tokens and duration, with `[view]` at the
right edge to open that session. While a step is running the token counter is
replaced by live generation speed (`[fixer] think 42 t/s 01:18`), read from
`/slots` (`n_decoded` delta over a ~2 s window); once the step finishes it goes
back to tokens (`5k`). Speed is only requested while an agent is running on a
ready local server. While a task runs, the model's own dot blinks every 400 ms.
The text uses the same muted color as the rest of the details.

Status is the tool name while a tool call runs (`shell`, `read`, …), `think`
while the model streams, `done` when the last answer finished, `idle`
otherwise.

Work that happened before the plugin started is not shown: after a TUI restart
the block is empty until a new task begins. When no session uses the model,
nothing is added.

The detail line ends with the `/health` state: `ready`, `loading` (llama.cpp
answers 503 while the model is being mapped into memory), `http <code>` or
`no answer`.

## Requirements

- macOS (the plugin uses `ps -axo` and `launchctl`; the agent plist is read
  from `launchd.plist` or, if absent, from next to `modelsDir`)
- `llama-server` from llama.cpp and at least one `.gguf`

## Install

```sh
opencode plugin add @matshagam/opencode-local-models
```

Or pin it in `~/.config/opencode/cli.json`:

```json
{
  "plugins": [
    { "package": "@matshagam/opencode-local-models", "options": { "refreshMs": 5000 } }
  ]
}
```

TUI plugins are loaded from `cli.json`, not `opencode.jsonc`; a new TUI process
is required. Before publishing, the same file can point at the checkout:
`{ "package": "file:///Users/you/Documents/opencode-local-models" }`.

## Options

All options are optional; the defaults target macOS. `bin` is found
automatically: `~/llm/bin/<version>/llama-server` (newest version first), then
`PATH`, then Homebrew (`/opt/homebrew/bin`, `/usr/local/bin`). Set `bin`
explicitly to override the search.

```json
{
  "plugins": [
    {
      "package": "@matshagam/opencode-local-models",
      "options": {
        "modelsDir": "~/llm/models",
        "host": "127.0.0.1",
        "port": 1234,
        "args": ["-c", "12288", "-ngl", "99", "-fa", "on", "-np", "1", "--jinja"],
        "logFile": "~/llm/llama-server.log",
        "refreshMs": 5000,
        "sidebarWidth": 40,
        "title": "Local server",
        "memory": {
          "enabled": true,
          "mode": "footprint",
          "minAvailableGb": 2,
          "headroomGb": 1,
          "kvPerTokenKb": 64,
          "purgeable": true,
          "countSwap": false
        },
        "launchd": {
          "label": "local.llm.llama-server",
          "plist": "~/Library/LaunchAgents/local.llm.llama-server.plist"
        }
      }
    }
  ]
}
```

| Option | Default | Meaning |
| --- | --- | --- |
| `modelsDir` | `~/llm/models` | Directory scanned for `*.gguf` |
| `bin` | auto | `llama-server` binary: `~/llm/bin/*/llama-server` (newest), then `PATH`, then Homebrew |
| `host` | `127.0.0.1` | Host for `/health` |
| `port` | `1234` | llama.cpp server port |
| `args` | `-c 12288 -ngl 99 -fa on -np 1 -ctk q8_0 -ctv q8_0 --jinja` | Extra args for spawned servers |
| `logFile` | `~/llm/llama-server.log` | Log file, `/local-models-log` shows its tail |
| `refreshMs` | `5000` | Poll interval |
| `sidebarWidth` | `40` | Sidebar width in columns (name truncation) |
| `title` | `Local server` | Block title |
| `memory.enabled` | `true` | Check free memory before starting a model |
| `memory.mode` | `footprint` | `footprint`: model + draft + KV + headroom must fit; `pressure`: refuse only under memory pressure or below the floor |
| `memory.minAvailableGb` | `2` | Minimum free memory for `pressure` mode |
| `memory.headroomGb` | `1` | Extra space required on top of the model, draft and KV (`footprint` mode) |
| `memory.kvPerTokenKb` | `64` | Conservative KV-cache estimate per token (30B q8_0 is ~51 KB) |
| `memory.purgeable` | `true` | Count `Pages purgeable` as available |
| `memory.countSwap` | `false` | Add free swap to the available memory |
| `launchd.label` | `local.llm.llama-server` | launchd agent label |
| `launchd.plist` | `~/Library/LaunchAgents/local.llm.llama-server.plist` | Agent plist; falls back to `<modelsDir>/../<label>.plist` |

## Commands

| Slash command | Action |
| --- | --- |
| `/unload-models` | Stop every running `llama-server` |
| `/toggle-local-server` | Collapse or expand the block |
| `/local-models-log` | Show the tail of the server log |
| `/start-anyway-local-model` | Skip the memory guard for the next start |

## How start/stop works

- Before a start, memory is checked. Free memory is `vm_stat` free + inactive
  + speculative (plus purgeable when enabled) multiplied by the page size; swap
  is added only with `countSwap`.
  - `footprint` (default): refuse when free memory is less than
    `model.gguf + draft.gguf + 64 KB × ctx + headroom`. Weights are mapped
    whole and end up wired in GPU/unified memory, so the file size is the
    honest estimate; `wired` on an 18G Mac reaches ~13.7G with a 30B model.
    The KV term is a conservative constant, not a GGUF parse (exact for this
    30B at ctx 12288 is 0.60G vs 0.75G estimated).
  - `pressure`: refuse when `kern.memorystatus_vm_pressure_level >= 2` or free
    memory is below `minAvailableGb`. Coarse: pressure is 1 right up to the
    moment a large batch runs out of contiguous GPU memory.
  - The legacy `size` value maps to `footprint`.
- On a refusal a modal dialog shows the numbers (`Not enough memory: need
  15.9G, 11.0G free`, or `Low memory: 1.8G free, 2.0G required` in `pressure`
  mode) and asks `Start anyway?` with **Yes / No**. Yes starts the model
  without the check; No leaves it stopped and blinks the marker left of the
  name red for 5 s. A dialog dismissed by the same click that opened it (within
  400 ms, before any choice) is shown again, so the first dismissal is not
  mistaken for an answer. If the dialog API is unavailable, the same text
  appears as an error toast instead. Unloading is never blocked,
  `/start-anyway-local-model` skips the guard once, and a failed
  `vm_stat`/`sysctl` read lets the start proceed.
- The plist is `launchd.plist` when it exists, otherwise `<modelsDir>/../<label>.plist`.
  A plist kept next to the models therefore still supplies the draft model and
  the extra args.
- If a launchd agent's plist points at the clicked model, the plugin manages
  that agent: `launchctl bootstrap` / `kickstart -k` to load, `bootout` to
  unload. This avoids `KeepAlive` restarting a killed process.
- Every other model is started with `spawn(..., { detached: true })` using
  `bin`, `args` and a draft model from the live process or the plist. Logs go
  to `logFile`.
- Unload sends `SIGTERM`, waits 2.5 s, then `SIGKILL`.
- `launchctl` reports state asynchronously, so load/unload poll until the agent
  is really present or really gone.

## Development

Source is TypeScript. The host API is declared locally in
`src/opencode.d.ts`: the published `@opencode-ai/plugin` types describe an older
runtime (`ui.DialogConfirm`, `ui.dialog.replace`, `keybind`) than the one the
plugin actually runs on (`ui.dialog.confirm`, `keymap.layer`), so they are not
used. `node --test` runs the `.ts` tests directly (Node strips types, >= 22.18).

```sh
npm install
npm run typecheck  # tsc --noEmit for src and tests
npm test           # node --test test/*.test.ts
npm run build      # esbuild src/tui.ts -> dist/tui.js
```

`dist/tui.js` is the plugin entry point (`./tui` export). `solid-js`,
`@opencode/*` and `@opentui/*` stay external: the host provides them.

## License

MIT
