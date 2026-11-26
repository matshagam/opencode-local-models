import { loadConfig } from "../src/config.js";
import { strict as assert } from "node:assert/strict";
import { test } from "node:test";

test("loadConfig default", () => {
  const config = loadConfig({});
  assert.deepStrictEqual(config.memory, {
    enabled: true,
    mode: "footprint",
    minAvailableBytes: 2 * 1024 ** 3,
    headroomBytes: 1024 ** 3,
    kvPerTokenBytes: 64 * 1024,
    purgeable: true,
    countSwap: false,
  });
});

test("loadConfig legacy size mode maps to footprint", () => {
  const config = loadConfig({ memory: { mode: "size" } });
  assert.strictEqual(config.memory.mode, "footprint");
  assert.strictEqual(config.memory.enabled, true);
  assert.strictEqual(config.memory.minAvailableBytes, 2 * 1024 ** 3);
  assert.strictEqual(config.memory.headroomBytes, 1024 ** 3);
  assert.strictEqual(config.memory.kvPerTokenBytes, 64 * 1024);
  assert.strictEqual(config.memory.purgeable, true);
  assert.strictEqual(config.memory.countSwap, false);
});

test("loadConfig memory mode invalid", () => {
  const config = loadConfig({ memory: { mode: "nonsense" } });
  assert.strictEqual(config.memory.mode, "footprint");
});

test("loadConfig memory mode pressure stays", () => {
  const config = loadConfig({ memory: { mode: "pressure" } });
  assert.strictEqual(config.memory.mode, "pressure");
});

test("loadConfig memory with minAvailableGb and headroomGb", () => {
  const config = loadConfig({
    memory: {
      minAvailableGb: 4,
      headroomGb: 0.5,
      kvPerTokenKb: 32,
      countSwap: true,
      purgeable: false,
    },
  });
  assert.strictEqual(config.memory.minAvailableBytes, 4 * 1024 ** 3);
  assert.strictEqual(config.memory.headroomBytes, 0.5 * 1024 ** 3);
  assert.strictEqual(config.memory.kvPerTokenBytes, 32 * 1024);
  assert.strictEqual(config.memory.countSwap, true);
  assert.strictEqual(config.memory.purgeable, false);
});

test("loadConfig nameMax and sidebarWidth relation", () => {
  const config = loadConfig({});
  assert.strictEqual(config.nameMax, config.sidebarWidth - 4);
});