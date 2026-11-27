import test from "node:test";
import assert from "node:assert/strict";
import {
  parseServers,
  serverDetail,
  serverForModel,
  slotDecoded,
} from "../src/servers.ts";

// Фикстура повторяет вывод `ps -axo pid=,rss=,command=`: rss в килобайтах.
const PS_OUT = `  2990 11185456 /Users/me/llm/bin/llama-server -m /Users/me/llm/models/Qwen3-Coder-30B-A3B-Instruct-Q3_K_L.gguf --alias qwen3-coder-30b-a3b-instruct -c 12288 --spec-draft-model /Users/me/llm/models/Qwen3-0.6B-Q8_0.gguf --host 127.0.0.1 --port 1234
   111     2048 node server.js
   222     4096 /opt/homebrew/bin/opencode
  1234     2048 /opt/homebrew/bin/llama-server -m /models/Llama-3.2-3B-Instruct.gguf
  3333     1024 /opt/homebrew/bin/llama-server2 -m /models/Not-A-Server.gguf
  4444     2048 /opt/homebrew/bin/llama-server -m /models/Mistral-7B.gguf --ctx-size=4096 --port=1235`;

const FULL_LINE = PS_OUT.split("\n")[0] ?? "";

test("parseServers reads a fully specified server", () => {
  const [server] = parseServers(FULL_LINE);
  assert.ok(server);
  assert.equal(server.pid, 2990);
  // 11185456 KiB = 10.666 GiB
  assert.ok(Math.abs(server.rssGiB - 10.666) < 0.01, `rss ${server.rssGiB}`);
  assert.equal(server.name, "qwen3-coder-30b-a3b-instruct");
  assert.equal(server.model, "Qwen3-Coder-30B-A3B-Instruct-Q3_K_L");
  assert.equal(server.draft, "Qwen3-0.6B-Q8_0");
  assert.equal(server.draftPath, "/Users/me/llm/models/Qwen3-0.6B-Q8_0.gguf");
  assert.equal(server.host, "127.0.0.1");
  assert.equal(server.port, 1234);
  assert.equal(server.ctx, 12288);
});

test("parseServers ignores everything that is not a llama-server process", () => {
  const servers = parseServers(PS_OUT);
  assert.deepEqual(
    servers.map((server) => server.pid),
    [2990, 1234, 4444]
  );
});

test("parseServers falls back to defaults", () => {
  const [server] = parseServers(
    "  1234     2048 /opt/homebrew/bin/llama-server -m /models/Llama-3.2-3B-Instruct.gguf"
  );
  assert.ok(server);
  assert.equal(server.port, 8080);
  assert.equal(server.host, "127.0.0.1");
  assert.equal(server.ctx, null);
  assert.equal(server.draft, null);
  // без --alias имя берётся из файла модели, без .gguf
  assert.equal(server.name, "Llama-3.2-3B-Instruct");
  assert.equal(server.model, "Llama-3.2-3B-Instruct");
});

test("parseServers understands the --flag=value form", () => {
  const [server] = parseServers(PS_OUT.split("\n")[5] ?? "");
  assert.ok(server);
  assert.equal(server.ctx, 4096);
  assert.equal(server.port, 1235);
});

test("parseServers returns an empty list for empty input", () => {
  assert.deepEqual(parseServers(""), []);
});

test("serverForModel matches by model file name", () => {
  const servers = parseServers(PS_OUT);
  const found = serverForModel(
    { path: "/elsewhere/Qwen3-Coder-30B-A3B-Instruct-Q3_K_L.gguf" },
    servers
  );
  assert.equal(found?.pid, 2990);
  assert.equal(serverForModel({ path: "/models/Other.gguf" }, servers), null);
});

test("serverDetail formats size, ctx, port and health", () => {
  const detail = serverDetail({
    rssGiB: 10.666,
    ctx: 12288,
    port: 1234,
    health: "ready",
  });
  assert.equal(detail, "10.7G · ctx 12k · :1234 · ready");
});

test("serverDetail uses megabytes below one gigabyte", () => {
  const detail = serverDetail({
    rssGiB: 0.5,
    ctx: null,
    port: 8080,
    health: "loading",
  });
  assert.equal(detail, "512M · ctx ? · :8080 · loading");
});

test("slotDecoded reads n_decoded from the next_token array", () => {
  // Так этот счётчик отдаёт llama.cpp: next_token — массив.
  assert.equal(
    slotDecoded({ next_token: [{ has_next_token: true, n_decoded: 294 }] }),
    294
  );
});

test("slotDecoded still accepts the object form", () => {
  assert.equal(slotDecoded({ next_token: { n_decoded: 12 } }), 12);
});

test("slotDecoded returns 0 for an idle or empty slot", () => {
  assert.equal(slotDecoded({ next_token: [] }), 0);
  assert.equal(slotDecoded({ next_token: [{ n_decoded: 0 }] }), 0);
  assert.equal(slotDecoded({}), 0);
  assert.equal(slotDecoded(undefined), 0);
});
