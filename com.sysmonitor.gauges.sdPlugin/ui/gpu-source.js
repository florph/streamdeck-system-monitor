const gpuSelect = document.getElementById("gpu-id");
const gpuRow = document.getElementById("gpu-row");
const gpuHint = document.getElementById("gpu-hint");
let gpuOptions;
let lastGpuSnapshot;

function connectGpuSelector(action) {
  gpuRow.hidden = !["com.sysmonitor.gauges.gpu", "com.sysmonitor.gauges.overview"].includes(action);
}

function renderGpuSource(snapshot) {
  lastGpuSnapshot = snapshot;
  const devices = snapshot?.ok ? snapshot.gpus ?? [] : [];
  const id = gpuRow.hidden ? "" : settings.gpuId || "";
  const selected = id ? devices.find(d => d.id === id) : devices[0];
  if (!gpuRow.hidden) {
    const options = [["Automatic", ""]];
    for (const device of devices) {
      const duplicate = devices.some(other => other !== device && other.name === device.name);
      options.push([duplicate ? device.name + " · " + device.id.split("-").slice(3).join("-") : device.name, device.id]);
    }
    if (id && !selected) options.push(["Saved GPU unavailable", id]);
    const signature = JSON.stringify(options);
    if (gpuOptions !== signature) {
      gpuSelect.replaceChildren(...options.map(([label, value]) => new Option(label, value)));
      gpuOptions = signature;
    }
    gpuSelect.value = id;
    gpuHint.textContent = !snapshot?.ok ? "Waiting for GPU data…" :
      !selected ? (id ? "Saved GPU unavailable. Select another GPU or Automatic." : "No supported GPU detected.") :
      selected.name + (selected.gpuTempC == null ? " · Temperature unavailable" : "") +
      (selected.gpuPercent == null ? " · Usage unavailable" : "") +
      (selected.gpuVramPercent == null ? "" : " · VRAM " + Math.round(selected.gpuVramPercent) + "%");
  }
  const live = document.getElementById("live-gpu");
  if (live) {
    const pct = selected?.gpuPercent == null ? "--%" : Math.round(selected.gpuPercent) + "%";
    const vram = selected?.gpuVramPercent == null ? "" : " · " + Math.round(selected.gpuVramPercent) + "% VRAM";
    live.textContent = pct + " · " + formatGpuTemp(selected?.gpuTempC) + vram;
  }
}

function formatGpuTemp(temp) {
  if (!Number.isFinite(temp)) return "--°";
  return settings.tempUnit === "F" ? Math.round(temp * 1.8 + 32) + "°F" : Math.round(temp) + "°C";
}

gpuSelect.addEventListener("change", () => {
  settings = { ...settings, gpuId: gpuSelect.value };
  if (ws?.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ event: "setSettings", context: piUuid, payload: settings }));
  }
  renderGpuSource(lastGpuSnapshot);
});
