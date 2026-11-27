import test from "node:test";
import assert from "node:assert/strict";
import {
  availableBytes,
  checkMemory,
  checkPressure,
  estimateFootprint,
  estimateKvBytes,
  estimateNeed,
  formatBytes,
  parseSwapFree,
  parseVmStat,
} from "../src/memory.ts";

const VM_STAT = `Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free:                                    13204.
Pages active:                                 288424.
Pages inactive:                               284290.
Pages speculative:                              2693.
Pages throttled:                                   0.
Pages wired down:                             198954.
Pages purgeable:                               38372.
"Translation faults":                      278461671.
Pages copy-on-write:                         5582441.
Pages zero filled:                         192990415.
Pages reactivated:                          79184415.
`;

test("parseVmStat reads page counters", () => {
  const pages = parseVmStat(VM_STAT);
  assert.equal(pages["Pages free"], 13204);
  assert.equal(pages["Pages inactive"], 284290);
  assert.equal(pages["Pages purgeable"], 38372);
  assert.equal(pages["Pages active"], 288424);
  assert.equal(pages["Translation faults"], 278461671);
});

test("availableBytes sums reclaimable pages", () => {
  const pages = parseVmStat(VM_STAT);
  const pageSize = 16384;
  const withPurgeable = availableBytes({ pages, pageSize });
  const withoutPurgeable = availableBytes({ pages, pageSize, purgeable: false });
  assert.equal(withPurgeable, (13204 + 284290 + 2693 + 38372) * pageSize);
  assert.equal(withPurgeable - withoutPurgeable, 38372 * pageSize);
});

test("parseSwapFree understands vm.swapusage units", () => {
  assert.equal(
    parseSwapFree("total = 5120.00M  used = 3501.00M  free = 1619.00M  (encrypted)"),
    1619 * 1024 ** 2
  );
  assert.equal(parseSwapFree("total = 2.00G  used = 0.50G  free = 1.50G"), 1.5 * 1024 ** 3);
  assert.equal(parseSwapFree("garbage"), null);
});

test("estimateNeed adds model, draft and headroom", () => {
  assert.equal(
    estimateNeed({ modelBytes: 10, draftBytes: 2, headroomBytes: 1 }),
    13
  );
  assert.equal(estimateNeed({ modelBytes: 10, headroomBytes: 0 }), 10);
  assert.equal(estimateNeed({ modelBytes: -5, draftBytes: -5 }), 0);
});

test("checkMemory refuses a model that does not fit", () => {
  const need = estimateNeed({
    modelBytes: 14583005504,
    draftBytes: 639447744,
    headroomBytes: 1024 ** 3,
  });
  const available = (13204 + 284290 + 2693 + 38372) * 16384;
  assert.equal(checkMemory({ need, available }).ok, false);
  assert.equal(checkMemory({ need, available: need }).ok, true);
});

test("formatBytes prints gigabytes and megabytes", () => {
  assert.equal(formatBytes(15.18 * 1024 ** 3), "15.2G");
  assert.equal(formatBytes(639447744), "610M");
  assert.equal(formatBytes(0), "0G");
  assert.equal(formatBytes(null), "0G");
});

test("checkPressure allows a normal system with enough free memory", () => {
  const verdict = checkPressure({ pressure: 1, available: 11 * 1024 ** 3, minAvailable: 2 * 1024 ** 3 });
  assert.equal(verdict.ok, true);
});

test("checkPressure refuses under pressure or below the floor", () => {
  const under = checkPressure({ pressure: 2, available: 11 * 1024 ** 3, minAvailable: 2 * 1024 ** 3 });
  assert.equal(under.ok, false);
  assert.equal(under.reason, "pressure");

  const low = checkPressure({ pressure: 1, available: 1024 ** 3, minAvailable: 2 * 1024 ** 3 });
  assert.equal(low.ok, false);
  assert.equal(low.reason, "low");

  // Давление не прочиталось — решает только минимум свободной памяти.
  const unknown = checkPressure({ pressure: null, available: 11 * 1024 ** 3, minAvailable: 2 * 1024 ** 3 });
  assert.equal(unknown.ok, true);
});

test("estimateKvBytes uses 64 KB per token by default", () => {
  assert.equal(estimateKvBytes(12288), 12288 * 64 * 1024);
  assert.equal(estimateKvBytes(0), 0);
  assert.equal(estimateKvBytes(null), 0);
  assert.equal(estimateKvBytes(1024, 2048), 1024 * 2048);
});

test("estimateFootprint adds model, draft, KV and headroom", () => {
  const footprint = estimateFootprint({
    modelBytes: 14583005504,
    draftBytes: 639447744,
    ctx: 12288,
    headroomBytes: 1024 ** 3,
  });
  assert.equal(footprint, 14583005504 + 639447744 + 12288 * 64 * 1024 + 1024 ** 3);
  // 30B на этой машине не помещается в ~11G свободных.
  assert.equal(checkMemory({ need: footprint, available: 11 * 1024 ** 3 }).ok, false);
  // Нет ctx — KV не добавляется, решение только по файлам.
  assert.equal(
    estimateFootprint({ modelBytes: 100, headroomBytes: 1, ctx: null }),
    101
  );
});
