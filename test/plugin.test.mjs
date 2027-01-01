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

for (const panel of ["metric", "overview"]) {
  test(`${panel} inspector shows the CPU sensor and clears it when unavailable`, async () => {
    const { runInNewContext } = await import("node:vm");
    const html = readFileSync(path.join(pluginRoot, "ui", panel + ".html"), "utf8");
    const elements = new Map([...html.matchAll(/id="([^"]+)"/g)].map(([, id]) =>
      [id, { addEventListener(type, fn) { this[type] = fn; }, value: "" }]));
    const window = {};
    let socket;
    const sent = [];
    const context = {
      window,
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
    const action = "com.sysmonitor.gauges." + (panel === "metric" ? "cpu" : "overview");
    window.connectElgatoStreamDeckSocket(1234, "test", "register", "{}", JSON.stringify({ action }));
    const send = snapshot => socket.onmessage({ data: JSON.stringify({
      event: "sendToPropertyInspector", payload: { type: "telemetry", snapshot },
    }) });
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
  });
}
