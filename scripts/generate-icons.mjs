import { Resvg } from "@resvg/resvg-js";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const outDir = path.resolve("com.sysmonitor.gauges.sdPlugin/imgs");
mkdirSync(outDir, { recursive: true });

const icons = {
  "plugin-icon.svg": `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">
  <rect width="256" height="256" rx="44" fill="#101318"/>
  <rect x="10" y="10" width="236" height="236" rx="36" fill="none" stroke="#38BDF8" stroke-width="8"/>
  <path d="M 62 184 A 78 78 0 1 1 194 184" fill="none" stroke="#222833" stroke-width="18" stroke-linecap="round"/>
  <path d="M 62 184 A 78 78 0 0 1 178 78" fill="none" stroke="#38BDF8" stroke-width="18" stroke-linecap="round"/>
  <path d="M 178 78 A 78 78 0 0 1 200 156" fill="none" stroke="#76B900" stroke-width="18" stroke-linecap="round"/>
  <circle cx="128" cy="138" r="14" fill="#F4F7FB"/>
  <line x1="128" y1="138" x2="176" y2="96" stroke="#F4F7FB" stroke-width="10" stroke-linecap="round"/>
</svg>`,

  "category-icon.svg": `<svg xmlns="http://www.w3.org/2000/svg" width="56" height="56" viewBox="0 0 56 56">
  <path d="M 12 40 A 18 18 0 1 1 44 40" fill="none" stroke="#FFFFFF" stroke-width="4" stroke-linecap="round"/>
  <line x1="28" y1="30" x2="39" y2="20" stroke="#FFFFFF" stroke-width="4" stroke-linecap="round"/>
  <circle cx="28" cy="30" r="3.5" fill="#FFFFFF"/>
</svg>`,

  "action-cpu.svg": `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40">
  <rect x="11" y="11" width="18" height="18" rx="3" fill="none" stroke="#FFFFFF" stroke-width="2.6"/>
  <rect x="16" y="16" width="8" height="8" rx="1" fill="#FFFFFF"/>
  <path d="M15 6v5M20 6v5M25 6v5M15 29v5M20 29v5M25 29v5M6 15h5M6 20h5M6 25h5M29 15h5M29 20h5M29 25h5" stroke="#FFFFFF" stroke-width="2" stroke-linecap="round"/>
</svg>`,

  "action-gpu.svg": `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40">
  <rect x="6" y="11" width="28" height="18" rx="3" fill="none" stroke="#FFFFFF" stroke-width="2.6"/>
  <circle cx="15" cy="20" r="4.5" fill="none" stroke="#FFFFFF" stroke-width="2.2"/>
  <circle cx="26" cy="20" r="4.5" fill="none" stroke="#FFFFFF" stroke-width="2.2"/>
</svg>`,

  "action-ram.svg": `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40">
  <rect x="6" y="12" width="28" height="14" rx="2.5" fill="none" stroke="#FFFFFF" stroke-width="2.6"/>
  <rect x="10" y="16" width="5" height="6" fill="#FFFFFF"/>
  <rect x="17.5" y="16" width="5" height="6" fill="#FFFFFF"/>
  <rect x="25" y="16" width="5" height="6" fill="#FFFFFF"/>
  <path d="M10 26v4M15 26v4M20 26v4M25 26v4M30 26v4" stroke="#FFFFFF" stroke-width="2" stroke-linecap="round"/>
</svg>`,

  "action-overview.svg": `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40">
  <rect x="7" y="9" width="26" height="5" rx="2.5" fill="#FFFFFF"/>
  <rect x="7" y="17.5" width="20" height="5" rx="2.5" fill="#FFFFFF"/>
  <rect x="7" y="26" width="23" height="5" rx="2.5" fill="#FFFFFF"/>
</svg>`,

  "key-cpu.svg": `<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144" viewBox="0 0 144 144">
  <rect x="4" y="4" width="136" height="136" rx="18" fill="#101318" stroke="#38BDF8" stroke-width="3"/>
  <text x="72" y="64" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="22" font-weight="800" fill="#38BDF8">CPU</text>
  <text x="72" y="94" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="14" font-weight="600" fill="#9AA5B4">% · TEMP</text>
</svg>`,

  "key-gpu.svg": `<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144" viewBox="0 0 144 144">
  <rect x="4" y="4" width="136" height="136" rx="18" fill="#101318" stroke="#76B900" stroke-width="3"/>
  <text x="72" y="64" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="22" font-weight="800" fill="#76B900">GPU</text>
  <text x="72" y="94" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="14" font-weight="600" fill="#9AA5B4">% · TEMP</text>
</svg>`,

  "key-ram.svg": `<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144" viewBox="0 0 144 144">
  <rect x="4" y="4" width="136" height="136" rx="18" fill="#101318" stroke="#C084FC" stroke-width="3"/>
  <text x="72" y="64" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="22" font-weight="800" fill="#C084FC">RAM</text>
  <text x="72" y="94" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="14" font-weight="600" fill="#9AA5B4">USAGE %</text>
</svg>`,

  "key-overview.svg": `<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144" viewBox="0 0 144 144">
  <rect x="4" y="4" width="136" height="136" rx="18" fill="#101318" stroke="#252B36" stroke-width="3"/>
  <text x="72" y="64" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="18" font-weight="800" fill="#F4F7FB">SYSTEM</text>
  <text x="72" y="92" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="13" font-weight="700" fill="#38BDF8">CPU · GPU · RAM</text>
</svg>`,
};

for (const [filename, content] of Object.entries(icons)) {
  if (filename === "plugin-icon.svg") {
    for (const [suffix, width] of [["", 256], ["@2x", 512]]) {
      const icon = new Resvg(content, { fitTo: { mode: "width", value: width } });
      writeFileSync(path.join(outDir, "plugin-icon" + suffix + ".png"), icon.render().asPng());
    }
    continue;
  }
  writeFileSync(path.join(outDir, filename), content, "utf8");
}

console.log(`Generated plugin PNGs and action SVGs in ${outDir}`);
