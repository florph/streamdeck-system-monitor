import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { PassThrough } from "node:stream";
import test from "node:test";
import { pathToFileURL } from "node:url";
import ts from "typescript";

const compiledRoot = path.resolve("test/.compiled");

function compile(relPath) {
  const source = readFileSync(relPath, "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    fileName: relPath,
  });
  const outPath = path.join(compiledRoot, relPath.replace(/\.ts$/, ".js"));
  mkdirSync(path.dirname(outPath), { recursive: true });
  writeFileSync(outPath, outputText);
  return outPath;
}

for (const file of [
  "src/types.ts",
  "src/services/snapshot.ts",
  "src/services/gpu.ts",
  "src/services/cpu-commands.ts",
  "src/services/settings-cache.ts",
  "src/services/gauge-renderer.ts",
  "src/services/telemetry-service.ts",
]) {
  compile(file);
}

function compiledUrl(relPath) {
  return pathToFileURL(path.join(compiledRoot, relPath)).href;
}

const snapshotModule = await import(compiledUrl("src/services/snapshot.js"));
const renderer = await import(compiledUrl("src/services/gauge-renderer.js"));
const commands = await import(compiledUrl("src/services/cpu-commands.js"));
const settings = await import(compiledUrl("src/services/settings-cache.js"));
const { TelemetryService } = await import(compiledUrl("src/services/telemetry-service.js"));

function decodeSvg(dataUrl) {
  return decodeURIComponent(dataUrl.replace("data:image/svg+xml;charset=utf8,", ""));
}

const validSnapshot = {
  ok: true,
  cpuPercent: 12,
  cpuTempC: 53,
  cpuTempSource: "hwinfo",
  ramPercent: 50,
  ramUsedGb: 16,
  ramTotalGb: 32,
  gpus: [{ id: "amd", name: "AMD Radeon", gpuPercent: 65, gpuTempC: 50, gpuVramPercent: 40 }],
};

test("overview failure rendering shows missing values instead of 0%", () => {
  const svg = decodeSvg(renderer.renderOverviewSvg({
    cpuPercent: null,
    cpuTempC: null,
    gpuPercent: null,
    gpuTempC: null,
    ramPercent: null,
    tempUnit: "C",
  }));
  assert.match(svg, />--%</);
  assert.equal((svg.match(/>--%</g) || []).length, 3);
  assert.doesNotMatch(svg, />0%</);
  const live = decodeSvg(renderer.renderOverviewSvg({
    cpuPercent: 12,
    cpuTempC: 53,
    gpuPercent: 65,
    gpuTempC: 50,
    ramPercent: 40,
    tempUnit: "C",
  }));
  assert.match(live, />12%</);
  assert.match(live, />65%</);
  assert.match(live, />40%</);
});

test("snapshot validation rejects incomplete objects and skips malformed JSON", () => {
  assert.equal(snapshotModule.parseSnapshotLine("{"), null);
  assert.equal(snapshotModule.parseSnapshot({ ok: true, cpuPercent: 1 }), null);
  assert.equal(snapshotModule.parseSnapshot({ ...validSnapshot, cpuTempSource: "board" }), null);
  assert.equal(snapshotModule.parseSnapshot({ ...validSnapshot, gpus: [{ name: "AMD" }] }), null);
  assert.deepEqual(snapshotModule.parseSnapshot(validSnapshot), validSnapshot);
  const stale = snapshotModule.staleSnapshot({ ...validSnapshot, cpuPercent: 88, ramPercent: 77 });
  assert.equal(stale.ok, false);
  assert.equal(stale.cpuPercent, 0);
  assert.equal(stale.ramPercent, 0);
  assert.deepEqual(stale.gpus, []);
});

test("CPU reader commands queue until stdin is writable", () => {
  const queue = new commands.CpuCommandQueue();
  queue.enqueue("start-cpu");
  queue.enqueue("start-cpu");
  queue.enqueue("install-cpu");
  const written = [];
  let writable = false;
  queue.flush((command) => {
    if (!writable) return false;
    written.push(command);
    return true;
  });
  assert.deepEqual(queue.peek(), ["start-cpu", "install-cpu"]);
  writable = true;
  queue.flush((command) => {
    written.push(command);
    return true;
  });
  assert.deepEqual(written, ["start-cpu", "install-cpu"]);
  assert.equal(queue.size, 0);
});

test("settings cache stores appear and update values without a live lookup", () => {
  const cache = new settings.SettingsCache();
  cache.set("key-1", { style: "ring" });
  cache.set("key-1", { style: "graph" });
  assert.deepEqual(cache.get("key-1"), { style: "graph" });
  cache.delete("key-1");
  assert.equal(cache.get("key-1"), undefined);
});

function fakeChild() {
  const child = new EventEmitter();
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.killed = false;
  child.kill = () => {
    if (child.killed) return true;
    child.killed = true;
    queueMicrotask(() => child.emit("exit", 1));
    return true;
  };
  return child;
}

async function waitFor(predicate, timeoutMs = 1000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("timed out");
}

test("telemetry watchdog marks stale data and restarts a silent helper", async () => {
  const children = [];
  const service = new TelemetryService({
    platform: "win32",
    helperPath: "SysMonitorHelper.exe",
    helperExists: () => true,
    spawnHelper: () => {
      const child = fakeChild();
      children.push(child);
      return child;
    },
    staleMs: 40,
    watchdogIntervalMs: 15,
    restartDelayMs: 20,
    log: { warn() {}, error() {} },
  });

  const unsubscribe = service.subscribe(() => {});
  await waitFor(() => children.length === 1);
  children[0].stdout.write(JSON.stringify(validSnapshot) + "\n");
  await waitFor(() => service.getLatest().ok === true);
  assert.equal(service.getLatest().cpuPercent, 12);

  children[0].stdout.write("{not json\n");
  children[0].stdout.write(JSON.stringify({ ok: true, cpuPercent: 99 }) + "\n");
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(service.getLatest().cpuPercent, 12);

  await waitFor(() => service.getLatest().ok === false, 500);
  assert.equal(service.getLatest().cpuPercent, 0);
  assert.equal(service.getLatest().ramPercent, 0);
  await waitFor(() => children.length === 2, 500);
  assert.equal(children[0].killed, true);

  children[1].stdout.write(JSON.stringify({ ...validSnapshot, cpuPercent: 33 }) + "\n");
  await waitFor(() => service.getLatest().cpuPercent === 33);
  unsubscribe();
  service.stop();
});

test("queued CPU commands flush after the helper restarts", async () => {
  const children = [];
  const service = new TelemetryService({
    platform: "win32",
    helperPath: "SysMonitorHelper.exe",
    helperExists: () => true,
    spawnHelper: () => {
      const child = fakeChild();
      children.push(child);
      return child;
    },
    staleMs: 1000,
    watchdogIntervalMs: 50,
    restartDelayMs: 20,
    log: { warn() {}, error() {} },
  });

  const unsubscribe = service.subscribe(() => {});
  await waitFor(() => children.length === 1);
  children[0].stdin.destroy();
  service.controlCpuReader("install-cpu");
  children[0].kill();
  await waitFor(() => children.length === 2, 500);

  const received = [];
  children[1].stdin.on("data", (chunk) => received.push(chunk.toString("utf8")));
  await waitFor(() => received.join("").includes("install-cpu\n"), 500);
  unsubscribe();
  service.stop();
});

test("backpressured stdin write does not send a CPU command twice", async () => {
  const children = [];
  const written = [];
  const service = new TelemetryService({
    platform: "win32",
    helperPath: "SysMonitorHelper.exe",
    helperExists: () => true,
    spawnHelper: () => {
      const child = fakeChild();
      const originalWrite = child.stdin.write.bind(child.stdin);
      child.stdin.write = (chunk, encoding, cb) => {
        written.push(String(chunk));
        originalWrite(chunk, encoding, cb);
        return false;
      };
      children.push(child);
      return child;
    },
    staleMs: 1000,
    watchdogIntervalMs: 50,
    restartDelayMs: 20,
    log: { warn() {}, error() {} },
  });

  const unsubscribe = service.subscribe(() => {});
  await waitFor(() => children.length === 1);
  service.controlCpuReader("start-cpu");
  children[0].stdin.emit("drain");
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.deepEqual(written, ["start-cpu\n"]);
  unsubscribe();
  service.stop();
});
