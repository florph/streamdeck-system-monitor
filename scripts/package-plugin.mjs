import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, statSync, writeFileSync, readFileSync } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

const pluginDirName = "com.sysmonitor.gauges.sdPlugin";
const distDir = path.resolve("dist");
const outFile = path.join(distDir, "com.sysmonitor.gauges.streamDeckPlugin");

copyFileSync("LICENSE", path.join(pluginDirName, "LICENSE.txt"));

const requiredFiles = [
  path.join(pluginDirName, "licenses", "PawnIO.Modules-0.2.11-source.zip"),
  path.join(pluginDirName, "licenses", "PawnIO-LGPL-2.1.txt"),
  path.join(pluginDirName, "licenses", "dotnet-libraries.txt"),
  path.join(pluginDirName, "bin", "MonoPosixHelper.dll"),
  path.join(pluginDirName, "bin", "libMonoPosixHelper.dll"),
  path.join(pluginDirName, "ui", "gpu-source.js"),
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

const checksum = createHash("sha256").update(readFileSync(outFile)).digest("hex");
writeFileSync(path.join(distDir, "SHA256SUMS.txt"), `${checksum}  ${path.basename(outFile)}\n`);

const sizeMb = (statSync(outFile).size / (1024 * 1024)).toFixed(2);
console.log(`Packaged ${outFile} (${sizeMb} MB)`);
