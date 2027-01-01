import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, statSync } from "node:fs";
import path from "node:path";

const pluginDirName = "com.sysmonitor.gauges.sdPlugin";
const distDir = path.resolve("dist");
const outFile = path.join(distDir, "com.sysmonitor.gauges.streamDeckPlugin");

const requiredFiles = [
  path.join(pluginDirName, "bin", "SysMonitorCpu.exe"),
  path.join(pluginDirName, "THIRD-PARTY-NOTICES.txt"),
  path.join(pluginDirName, "manifest.json"),
  path.join(pluginDirName, "package.json"),
  path.join(pluginDirName, "bin", "plugin.js"),
  path.join(pluginDirName, "bin", "SysMonitorHelper.exe"),
];

for (const file of requiredFiles) {
  if (!existsSync(file)) {
    console.error(`Missing required build artifact: ${file}`);
    process.exit(1);
  }
}

mkdirSync(distDir, { recursive: true });
execFileSync(process.execPath, [
  path.resolve("node_modules/@elgato/cli/bin/streamdeck.mjs"),
  "pack", pluginDirName, "--output", distDir, "--force",
], { stdio: "inherit" });

const sizeMb = (statSync(outFile).size / (1024 * 1024)).toFixed(2);
console.log(`Packaged ${outFile} (${sizeMb} MB)`);
