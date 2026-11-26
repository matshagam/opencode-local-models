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
- `•` grey + `не запущена` — not running, click to load
- `↓` / `↑` — draft model embedded in another model's process; no own stats,
  no click. The arrow points at the owner row.

Under a running model the block shows one row for the session working on it
now, or the most recent one: `[role]`, status, tokens and duration, with `[view]` at the
right edge to open that session. While a task runs, the model's own dot blinks
every 400 ms. The text uses the same muted color as the rest of the details.

Status is the tool name while a tool call runs (`shell`, `read`, …), `think`
while the model streams, `done` when the last answer finished, `idle`
otherwise.

Work that happened before the plugin started is not shown: after a TUI restart
the block is empty until a new task begins. When no session uses the model,
nothing is added.

The detail line ends with the `/health` state: `ready`, `загрузка` (llama.cpp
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

All options are optional; defaults target a macOS setup with llama.cpp in
`~/llm`.

```json
{
  "plugins": [
    {
      "package": "@matshagam/opencode-local-models",
      "options": {
        "modelsDir": "~/llm/models",
        "bin": "~/llm/bin/llama-2.73.0/llama-server",
        "host": "127.0.0.1",
        "port": 1234,
        "args": ["-c", "12288", "-ngl", "38", "-fa", "on", "-np", "1", "--jinja"],
        "logFile": "~/llm/llama-server.log",
        "refreshMs": 5000,
        "sidebarWidth": 40,
        "title": "Local server",
        "memory": {
          "enabled": true,
          "mode": "pressure",
          "minAvailableGb": 2,
          "headroomGb": 1,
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
| `bin` | `~/llm/bin/llama-2.73.0/llama-server` | `llama-server` binary |
| `host` | `127.0.0.1` | Host for `/health` |
| `port` | `1234` | llama.cpp server port |
| `args` | `-c 12288 -ngl 38 -fa on -np 1 -ctk q8_0 -ctv q8_0 --jinja` | Extra args for spawned servers |
| `logFile` | `~/llm/llama-server.log` | Log file, `/local-models-log` shows its tail |
| `refreshMs` | `5000` | Poll interval |
| `sidebarWidth` | `40` | Sidebar width in columns (name truncation) |
| `title` | `Local server` | Block title |
| `memory.enabled` | `true` | Check free memory before starting a model |
| `memory.mode` | `pressure` | `pressure`: refuse under memory pressure or below the floor; `size`: compare with the model and draft files |
| `memory.minAvailableGb` | `2` | Minimum free memory for `pressure` mode |
| `memory.headroomGb` | `1` | Extra space required on top of the model and draft files (`size` mode) |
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

## How start/stop works

- Before a start, memory is checked. Free memory is `vm_stat` free + inactive
  + speculative (plus purgeable when enabled) multiplied by the page size; swap
  is added only with `countSwap`.
  - `pressure` (default): refuse when
    `kern.memorystatus_vm_pressure_level >= 2` or free memory is below
    `minAvailableGb`. This is the honest signal on macOS: weights are mmap'ed
    and the system compresses and swaps, so a 13.6G model runs fine with 11G
    free even though the file never fully fits.
  - `size`: refuse when free memory is less than
    `model.gguf + draft.gguf + headroom`.
- On a refusal the model does not start, already running servers are left
  alone, the marker left of the name blinks red for 5 s and a toast shows the
  numbers (`Мало памяти: свободно 1.8G, минимум 2.0G`). Unloading is never
  blocked, and a failed `vm_stat`/`sysctl` read lets the start proceed.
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

```sh
npm install
npm test           # node --test: memory parser and thresholds
npm run build      # esbuild -> dist/tui.js
```

`dist/tui.js` is the plugin entry point (`./tui` export). `solid-js`,
`@opencode/*` and `@opentui/*` stay external: the host provides them.

## License

MIT
