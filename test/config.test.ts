import { findServerBin, loadConfig } from "../src/config.ts";
import { strict as assert } from "node:assert/strict";
import { test } from "node:test";
import { homedir } from "node:os";
import { join } from "node:path";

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
test("findServerBin picks the newest version under ~/llm/bin", () => {
  const found = findServerBin({
    home: "/Users/me",
    pathEnv: "/usr/bin",
    readdir: () => ["llama-2.9", "llama-2.10", "llama-2.73.0"],
    exists: (path) => path.endsWith("/llama-server"),
  });
  // 2.73 > 2.10 > 2.9 по числам; строковая сортировка дала бы 2.9
  assert.equal(found, "/Users/me/llm/bin/llama-2.73.0/llama-server");
});

test("findServerBin falls back to PATH", () => {
  const found = findServerBin({
    home: "/Users/me",
    pathEnv: "/usr/bin:/usr/local/bin",
    readdir: () => {
      throw new Error("ENOENT");
    },
    exists: (path) => path === "/usr/local/bin/llama-server",
  });
  assert.equal(found, "/usr/local/bin/llama-server");
});

test("findServerBin falls back to Homebrew", () => {
  const found = findServerBin({
    home: "/Users/me",
    pathEnv: "",
    readdir: () => [],
    exists: (path) => path === "/opt/homebrew/bin/llama-server",
  });
  assert.equal(found, "/opt/homebrew/bin/llama-server");
});

test("findServerBin returns null when nothing is found", () => {
  const found = findServerBin({
    home: "/Users/me",
    pathEnv: "",
    readdir: () => [],
    exists: () => false,
  });
  assert.equal(found, null);
});

test("loadConfig keeps an explicit bin", () => {
  const config = loadConfig({ bin: "~/custom/llama-server" });
  assert.equal(config.bin, join(homedir(), "custom", "llama-server"));
});

test("loadConfig auto-detects bin when it is not set", () => {
  const config = loadConfig({});
  assert.ok(config.bin === null || config.bin.endsWith("/llama-server"));
});

test("loadConfig default args offload every layer", () => {
  const config = loadConfig({});
  const index = config.args.indexOf("-ngl");
  assert.equal(config.args[index + 1], "99");
});
