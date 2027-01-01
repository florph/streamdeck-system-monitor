const cpuButton = document.getElementById("cpu-control");
const autoButton = document.getElementById("cpu-auto");
let cpuAction;
let cpuEnabled = false;
let cpuAutoStart = false;

function connectCpuControl(actionInfo) {
  cpuAction = JSON.parse(actionInfo).action;
}

function sendCpuCommand(type) {
  if (!cpuAction || ws?.readyState !== WebSocket.OPEN) return;
  cpuButton.disabled = autoButton.disabled = true;
  ws.send(JSON.stringify({ action: cpuAction, context: piUuid, event: "sendToPlugin", payload: { type } }));
}

cpuButton.addEventListener("click", () => sendCpuCommand(cpuEnabled ? "stop-cpu" : "start-cpu"));
autoButton.addEventListener("click", () => sendCpuCommand(cpuAutoStart ? "remove-cpu" : "install-cpu"));

function renderCpuSource(snapshot) {
  const source = document.getElementById("live-src");
  const hint = document.getElementById("temp-hint");
  const state = snapshot?.cpuReaderState ?? "off";
  const provider = { builtin: "Built-in", hwinfo: "HWiNFO", coretemp: "Core Temp" }[snapshot?.cpuTempSource];
  const available = snapshot?.ok && provider && Number.isFinite(snapshot.cpuTempC);
  source.textContent = available ? provider : "Unavailable";
  cpuEnabled = state === "active";
  cpuAutoStart = snapshot?.cpuAutoStart === true;
  cpuButton.disabled = autoButton.disabled = !snapshot?.ok || ["starting", "installing", "removing"].includes(state);
  cpuButton.textContent = cpuEnabled ? (cpuAutoStart ? "Stop for now" : "Stop reader") :
    state === "starting" ? "Starting…" : cpuAutoStart ? "Start now" : "Start once";
  autoButton.textContent = cpuAutoStart ? "Disable auto-start" : "Enable auto-start";
  document.getElementById("cpu-auto-hint").textContent = cpuAutoStart
    ? "Auto-start is on. The reader runs with Stream Deck. Disable auto-start to remove its Windows task and installed copy."
    : "Auto-start needs one administrator approval to install the CPU reader and register a Windows task. The reader uses the HAWK driver and stops when the plugin closes.";

  const messages = {
    starting: cpuAutoStart ? "Starting the installed reader…" : "Waiting for approval or the first CPU reading…",
    installing: "Setting up automatic startup…",
    removing: "Removing automatic startup…",
    account: "Setup requires the signed-in Windows account to be an administrator.",
    setupFailed: "Could not change auto-start. Check Windows Task Scheduler and administrator permissions.",
    declined: "Administrator approval was cancelled. You can try again.",
    unsupported: "No CPU sensor was found. This processor may be unsupported or Windows may have blocked the HAWK driver.",
    failed: cpuAutoStart ? "Automatic startup failed. Try Start now or disable and re-enable auto-start." :
      "The built-in reader stopped. Check Windows driver permissions and try again.",
  };
  const outdated = snapshot?.cpuReaderOutdated === true
    ? "The installed auto-start reader does not match this plugin version. Disable auto-start, then enable it again."
    : "";
  const sensor = available ? "CPU sensor · " + snapshot.cpuTempLabel : "";
  hint.textContent = [outdated, sensor, messages[state]].filter(Boolean).join(" — ") ||
    (cpuAutoStart ? "Reader paused until the next plugin launch." : "Use the built-in reader to show CPU temperature on all keys.");
}
