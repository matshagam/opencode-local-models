import test from "node:test";
import assert from "node:assert/strict";
import { formatAgentRow, formatRate } from "../src/agents.ts";
import type { AgentEntry } from "../src/types.ts";

const NOW = 1_800_000_000_000;

function entry(overrides: Partial<AgentEntry> = {}): AgentEntry {
  return {
    key: "ses_test",
    modelName: "qwen3-coder-30b-a3b-instruct",
    role: "fixer",
    status: "thinking",
    running: true,
    tokens: null,
    startedAt: NOW - 78_000,
    endedAt: null,
    tool: "",
    updatedAt: NOW,
    ...overrides,
  };
}

test("formatRate prints per-second values", () => {
  assert.equal(formatRate(42.4), "42 t/s");
  assert.equal(formatRate(0), "0 t/s");
  assert.equal(formatRate(1250), "1.3k t/s");
  assert.equal(formatRate(null), null);
  assert.equal(formatRate(Number.NaN), null);
  assert.equal(formatRate(-3), null);
});

test("running row shows live speed instead of tokens", () => {
  const row = formatAgentRow(entry({ tokens: 5200 }), { now: NOW, tps: 42.4 });
  assert.equal(row.summary, "[fixer] think 42 t/s 01:18");
});

test("running row falls back to tokens when speed is unknown", () => {
  const row = formatAgentRow(entry({ tokens: 5200 }), { now: NOW, tps: null });
  assert.equal(row.summary, "[fixer] think 5k 01:18");
});

test("finished row ignores speed and shows tokens", () => {
  const row = formatAgentRow(
    entry({ running: false, status: "done", tokens: 5200, endedAt: NOW }),
    { now: NOW, tps: 99 }
  );
  assert.equal(row.summary, "[fixer] done 5k 01:18");
});

test("tool status shows the tool name", () => {
  const row = formatAgentRow(entry({ status: "tool", tool: "shell" }), { now: NOW, tps: null });
  assert.equal(row.summary, "[fixer] shell - 01:18");
});
