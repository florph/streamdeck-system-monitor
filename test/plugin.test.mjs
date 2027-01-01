import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const pluginRoot = path.resolve("com.sysmonitor.gauges.sdPlugin");

test("manifest.json is valid and all referenced files exist", () => {
  const manifestPath = path.join(pluginRoot, "manifest.json");
  assert.ok(existsSync(manifestPath));

  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  assert.equal(manifest.SDKVersion, 2);
  assert.equal(manifest.UUID, "com.sysmonitor.gauges");
  assert.equal(manifest.Actions.length, 4);

  const checkAsset = (relPath) => {
    const direct = path.join(pluginRoot, relPath);
    const svg = path.join(pluginRoot, `${relPath}.svg`);
    const png = path.join(pluginRoot, `${relPath}.png`);
    assert.ok(existsSync(direct) || existsSync(svg) || existsSync(png), `Missing asset: ${relPath}`);
  };

  checkAsset(manifest.CodePath);
  assert.equal(manifest.Category, manifest.Name);
  for (const [suffix, size] of [["", 256], ["@2x", 512]]) {
    const icon = readFileSync(path.join(pluginRoot, manifest.Icon + suffix + ".png"));
    assert.equal(icon.toString("hex", 0, 8), "89504e470d0a1a0a");
    assert.equal(icon.readUInt32BE(16), size);
    assert.equal(icon.readUInt32BE(20), size);
  }
  checkAsset(manifest.CategoryIcon);

  for (const action of manifest.Actions) {
    checkAsset(action.Icon);
    checkAsset(action.PropertyInspectorPath);
    for (const state of action.States) {
      checkAsset(state.Image);
    }
  }

  assert.ok(existsSync(path.join(pluginRoot, "bin", "SysMonitorHelper.exe")));
  assert.ok(existsSync(path.join(pluginRoot, "bin", "SysMonitorCpu.exe")));
  assert.ok(existsSync(path.join(pluginRoot, "package.json")));
});

test("dist/com.sysmonitor.gauges.streamDeckPlugin archive exists and is a valid ZIP", () => {
  const archivePath = path.resolve("dist/com.sysmonitor.gauges.streamDeckPlugin");
  assert.ok(existsSync(archivePath));
  const buf = readFileSync(archivePath);
  assert.equal(buf[0], 0x50);
  assert.equal(buf[1], 0x4b);
  assert.equal(buf[2], 0x03);
  assert.equal(buf[3], 0x04);
  assert.ok(buf.length > 100_000);
});

async function inspector(panel, kind, settings = {}) {
  const { runInNewContext } = await import("node:vm");
  const html = readFileSync(path.join(pluginRoot, "ui", panel + ".html"), "utf8");
  const elements = new Map([...html.matchAll(/id="([^"]+)"/g)].map(([, id]) =>
    [id, { addEventListener(type, fn) { this[type] = fn; }, value: "", replaceChildren(...options) { this.options = options; } }]));
  const window = {};
  let socket;
  const sent = [];
  const context = {
    window,
    Option: class { constructor(label, value) { this.label = label; this.value = value; } },
    document: { getElementById: id => elements.get(id) },
    WebSocket: class {
      static OPEN = 1;
      readyState = 1;
      constructor() { socket = this; }
      send(message) { sent.push(JSON.parse(message)); }
    },
  };
  for (const [, src, inline] of html.matchAll(/<script(?: src="([^"]+)")?>([\s\S]*?)<\/script>/g)) {
    runInNewContext(src ? readFileSync(path.join(pluginRoot, "ui", src), "utf8") : inline, context);
  }
  const action = "com.sysmonitor.gauges." + kind;
  window.connectElgatoStreamDeckSocket(1234, "test", "register", "{}", JSON.stringify({ action, payload: { settings } }));
  const send = snapshot => socket.onmessage({ data: JSON.stringify({
    event: "sendToPropertyInspector", payload: { type: "telemetry", snapshot },
  }) });
  return { elements, action, sent, send };
}

for (const panel of ["metric", "overview"]) {
  test(`${panel} inspector shows the CPU sensor and clears it when unavailable`, async () => {
    const { elements, action, sent, send } = await inspector(panel, panel === "metric" ? "cpu" : "overview");
    const sample = { ok: true, cpuPercent: 12, ramPercent: 50, ramTotalGb: 32, ramUsedGb: 16 };
    send({ ...sample, cpuTempC: 53, cpuTempSource: "hwinfo", cpuTempLabel: "CPU Package" });
    assert.equal(elements.get("live-src").textContent, "HWiNFO");
    assert.match(elements.get("temp-hint").textContent, /CPU Package/);
    if (panel === "metric") assert.match(elements.get("live-cpu").textContent, /53°C/);
    send({ ...sample, cpuTempSource: "unavailable" });
    assert.equal(elements.get("live-src").textContent, "Unavailable");
    assert.match(elements.get("temp-hint").textContent, /built-in reader/);
    const auto = elements.get("cpu-auto");
    assert.equal(auto.textContent, "Enable auto-start");
    const button = elements.get("cpu-control");
    assert.equal(sent.length, 0);
    button.click();
    assert.deepEqual(sent.pop(), { action, context: "test", event: "sendToPlugin", payload: { type: "start-cpu" } });
    send({ ...sample, cpuReaderState: "starting" });
    assert.equal(button.disabled, true);
    send({ ...sample, cpuReaderState: "declined" });
    assert.match(elements.get("temp-hint").textContent, /cancelled/);
    assert.equal(button.disabled, false);
    send({ ...sample, cpuReaderState: "active", cpuTempC: 64, cpuTempSource: "builtin", cpuTempLabel: "Core (Tctl/Tdie)" });
    assert.equal(elements.get("live-src").textContent, "Built-in");
    assert.match(elements.get("temp-hint").textContent, /Tctl/);
    button.click();
    assert.equal(sent.pop().payload.type, "stop-cpu");
    send({ ...sample, cpuReaderState: "unsupported" });
    assert.equal(elements.get("live-src").textContent, "Unavailable");
    assert.match(elements.get("temp-hint").textContent, /No CPU sensor/);
    if (panel === "metric") assert.equal(elements.get("live-cpu").textContent, "12% · --°");
    send({ ...sample, cpuTempC: 61, cpuTempSource: "coretemp", cpuTempLabel: "Hottest core" });
    assert.equal(elements.get("live-src").textContent, "Core Temp");
    if (panel === "metric") assert.match(elements.get("live-cpu").textContent, /61°C/);
    auto.click();
    assert.deepEqual(sent.pop(), { action, context: "test", event: "sendToPlugin", payload: { type: "install-cpu" } });
    send({ ...sample, cpuReaderState: "installing" });
    assert.equal(auto.disabled, true);
    assert.equal(button.disabled, true);
    send({ ...sample, cpuAutoStart: true, cpuReaderState: "active", cpuTempSource: "builtin", cpuTempC: 54, cpuTempLabel: "CPU Package" });
    assert.equal(auto.textContent, "Disable auto-start");
    assert.equal(button.textContent, "Stop for now");
    assert.equal(sent.length, 0);
    send({ ...sample, cpuAutoStart: true, cpuReaderState: "failed" });
    assert.match(elements.get("temp-hint").textContent, /Automatic startup failed/);
    assert.equal(sent.length, 0);
    auto.click();
    assert.equal(sent.pop().payload.type, "remove-cpu");
    send({ ...sample, cpuAutoStart: false, cpuReaderState: "off" });
    assert.equal(auto.textContent, "Enable auto-start");
    send({ ...sample, cpuAutoStart: true, cpuReaderOutdated: true, cpuReaderState: "active", cpuTempSource: "builtin", cpuTempC: 54, cpuTempLabel: "CPU Package" });
    assert.match(elements.get("temp-hint").textContent, /Disable auto-start, then enable it again/);
  });
}

for (const panel of ["metric", "overview"]) {
  test(panel + " selects AMD or Intel and preserves a missing card", async () => {
    const { elements, sent, send } = await inspector(panel, panel === "metric" ? "gpu" : "overview",
      { gpuId: "intel", tempUnit: "F", style: "ring" });
    const amd = { id: "amd", name: "AMD Radeon", gpuPercent: 65, gpuTempC: 50, gpuVramPercent: 42 };
    const intel = { id: "intel", name: "Intel Arc", gpuPercent: 0 };
    const sample = { ok: true, cpuPercent: 24, ramPercent: 25, ramUsedGb: 4, ramTotalGb: 16 };
    const select = elements.get("gpu-id");
    const hint = elements.get("gpu-hint");
    const live = elements.get("live-gpu");
    send({ ...sample, gpus: [amd, intel] });
    assert.equal(elements.get("gpu-row").hidden, false);
    assert.deepEqual(select.options.map(o => o.value), ["", "amd", "intel"]);
    assert.equal(select.value, "intel");
    assert.match(hint.textContent, /Intel Arc.*Temperature unavailable/);
    if (live) assert.equal(live.textContent, "0% · --°");
    send({ ...sample, gpus: [amd] });
    assert.equal(select.value, "intel");
    assert.match(hint.textContent, /Saved GPU unavailable/);
    if (live) assert.equal(live.textContent, "--% · --°");
    assert.equal(sent.length, 0);
    select.value = "amd";
    select.change();
    assert.deepEqual(sent.pop(), { event: "setSettings", context: "test", payload: {
      gpuId: "amd", tempUnit: "F", style: "ring",
    } });
    assert.equal(hint.textContent, "AMD Radeon · VRAM 42%");
    if (live) assert.equal(live.textContent, "65% · 122°F · 42% VRAM");
    select.value = "";
    select.change();
    send({ ...sample, gpus: [intel, amd] });
    assert.match(hint.textContent, /Intel Arc/);
  });
}

test("GPU graphs and selection follow device IDs, even when ordering changes", async () => {
  const { default: ts } = await import("typescript");
  const source = readFileSync("src/services/gpu.ts", "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  });
  const { GpuHistory, selectGpu } = await import("data:text/javascript," + encodeURIComponent(outputText));
  const history = new GpuHistory();
  const a = { id: "amd", gpuPercent: 42, gpuTempC: 60 };
  const b = { id: "intel", gpuPercent: 0 };
  const sample = { ok: true, gpus: [a, b] };
  history.update(sample);
  assert.equal(selectGpu(sample), a);
  assert.equal(selectGpu(sample, "intel"), b);
  assert.equal(selectGpu(sample, "removed"), undefined);
  assert.equal(selectGpu({ ...sample, ok: false }, "amd"), undefined);
  assert.deepEqual(history.get(a, "temperature"), [50]);
  assert.deepEqual(history.get(b, "temperature"), []);
  history.update({ ok: true, gpus: [b, { ...a, gpuPercent: 59, gpuTempC: null }] });
  assert.deepEqual(history.get(a, "load"), [42, 59]);
  assert.deepEqual(history.get(a, "temperature"), []);
  assert.deepEqual(history.get(b, "load"), [0, 0]);
  history.update({ ok: true, gpus: [b] });
  assert.deepEqual(history.get(a, "load"), []);
});

test("release includes the project licence, bundled notices and corresponding module sources", async () => {
  const { Uint8ArrayReader, Uint8ArrayWriter, ZipReader } = await import("@zip.js/zip.js");
  const { createHash } = await import("node:crypto");
  const filename = "com.sysmonitor.gauges.streamDeckPlugin";
  const data = readFileSync(path.join("dist", filename));
  const digest = createHash("sha256").update(data).digest("hex");
  assert.equal(readFileSync("dist/SHA256SUMS.txt", "utf8").trim(), digest + "  " + filename);
  const reader = new ZipReader(new Uint8ArrayReader(data));
  const files = new Map((await reader.getEntries()).map(entry => [entry.filename, entry]));
  async function unpack(name) {
    const entry = files.get(path.basename(pluginRoot) + "/" + name);
    assert.ok(entry, "Missing release file " + name);
    return Buffer.from(await entry.getData(new Uint8ArrayWriter()));
  }
  const license = readFileSync("LICENSE");
  assert.match(license.toString(), /^MIT License/);
  assert.deepEqual(await unpack("LICENSE.txt"), license);
  const notices = await unpack("THIRD-PARTY-NOTICES.txt");
  assert.deepEqual(notices, readFileSync(path.join(pluginRoot, "THIRD-PARTY-NOTICES.txt")));
  const lock = JSON.parse(readFileSync("native/SysMonitorCpu/packages.lock.json", "utf8"));
  for (const [name, info] of Object.entries(Object.values(lock.dependencies)[0])) {
    if (name === "LibreHardwareMonitorLib" || name.startsWith("BlackSharp.")) {
      assert.ok(notices.toString().includes(info.resolved), "Review source notices for " + name);
    }
  }
  for (const name of ["PawnIO-LGPL-2.1.txt", "dotnet-libraries.txt", "PawnIO.Modules-0.2.11-source.zip"]) {
    assert.deepEqual(await unpack("licenses/" + name), readFileSync(path.join(pluginRoot, "licenses", name)));
  }
  const sources = new ZipReader(new Uint8ArrayReader(await unpack("licenses/PawnIO.Modules-0.2.11-source.zip")));
  const names = (await sources.getEntries()).map(e => e.filename);
  assert.equal(names.filter(name => name.endsWith(".p")).length, 14);
  for (const name of ["COPYING", "include/pawnio.inc", ".github/workflows/ci.yml"]) assert.ok(names.includes(name));
  await sources.close();
  await reader.close();
});
