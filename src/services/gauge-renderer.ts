import { formatTemp, type TempUnit, type VisualStyle } from "../types.js";

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function toDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf8,${encodeURIComponent(svg)}`;
}

export function loadColor(percent: number | null | undefined, baseColor: string): string {
  if (percent === null || percent === undefined || !Number.isFinite(percent)) return "#5A6472";
  if (percent >= 88) return "#FF4D4F";
  if (percent >= 70) return "#FAAD14";
  return baseColor;
}

export function tempColor(tempC: number | null | undefined, baseColor: string): string {
  if (tempC === null || tempC === undefined || !Number.isFinite(tempC)) return "#8B95A5";
  if (tempC >= 82) return "#FF4D4F";
  if (tempC >= 68) return "#FAAD14";
  return baseColor;
}

export function tempToGaugePercent(tempC: number | null | undefined): number | null {
  if (tempC === null || tempC === undefined || !Number.isFinite(tempC)) return null;
  return Math.round(Math.max(0, Math.min(100, ((tempC - 20) / 80) * 100)));
}

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number): [number, number] {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return [cx + r * Math.cos(rad), cy + r * Math.sin(rad)];
}

function describeArc(cx: number, cy: number, r: number, startAngle: number, endAngle: number): string {
  const [sx, sy] = polarToCartesian(cx, cy, r, startAngle);
  const [ex, ey] = polarToCartesian(cx, cy, r, endAngle);
  const largeArc = endAngle - startAngle <= 180 ? 0 : 1;
  return `M ${sx.toFixed(2)} ${sy.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${ex.toFixed(2)} ${ey.toFixed(2)}`;
}

export interface MetricRenderOptions {
  label: string;
  primaryText: string;
  primaryFillPercent: number | null;
  primaryColor: string;
  primaryBarLabel: string;
  secondaryText: string;
  secondaryFillPercent: number | null;
  secondaryColor: string;
  secondaryBarLabel: string;
  accentColor: string;
  style: VisualStyle;
  history: number[];
}

export function renderMetricSvg(options: MetricRenderOptions): string {
  if (options.style === "graph") {
    return renderSparklineSvg(options);
  }
  if (options.style === "bars") {
    return renderDualBarsSvg(options);
  }
  return renderRingSvg(options);
}

function renderRingSvg(options: MetricRenderOptions): string {
  const label = escapeXml(options.label);
  const primaryText = escapeXml(options.primaryText);
  const secondaryText = escapeXml(options.secondaryText);
  const pct = options.primaryFillPercent;

  // 240-degree sweep from 240 deg to 480 deg
  const start = 240;
  const totalSweep = 240;
  const trackPath = describeArc(72, 72, 54, start, start + totalSweep);

  let valueArc = "";
  if (pct !== null && pct > 0) {
    const sweep = Math.max(4, (Math.min(100, pct) / 100) * totalSweep);
    const valPath = describeArc(72, 72, 54, start, start + sweep);
    valueArc = `<path d="${valPath}" fill="none" stroke="${options.primaryColor}" stroke-width="11" stroke-linecap="round"/>`;
  }

  const primaryFontSize = options.primaryText.length >= 5 ? 28 : options.primaryText.length === 4 ? 33 : 36;
  const secFontSize = options.secondaryText.length >= 7 ? 14 : 18;

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144" viewBox="0 0 144 144">
  <rect x="3" y="3" width="138" height="138" rx="18" fill="#0D1015" stroke="#262D38" stroke-width="2"/>
  <path d="${trackPath}" fill="none" stroke="#222936" stroke-width="11" stroke-linecap="round"/>
  ${valueArc}
  <text x="72" y="48" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="14" font-weight="800" fill="${options.accentColor}">${label}</text>
  <text x="72" y="86" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="${primaryFontSize}" font-weight="900" fill="#FFFFFF">${primaryText}</text>
  <rect x="24" y="104" width="96" height="27" rx="13.5" fill="#1B222E" stroke="#2C3546" stroke-width="1.5"/>
  <text x="72" y="123" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="${secFontSize}" font-weight="800" fill="${options.secondaryColor}">${secondaryText}</text>
</svg>`;

  return toDataUrl(svg);
}

function renderSparklineSvg(options: MetricRenderOptions): string {
  const label = escapeXml(options.label);
  const primaryText = escapeXml(options.primaryText);
  const secondaryText = escapeXml(options.secondaryText);
  const pct = options.primaryFillPercent ?? 0;

  const left = 12;
  const right = 132;
  const top = 74;
  const bottom = 129;
  const width = right - left;
  const height = bottom - top;

  const samples = options.history.length > 1 ? options.history : [pct, pct];
  const points = samples.map((val, idx) => {
    const x = left + (idx / Math.max(1, samples.length - 1)) * width;
    const y = bottom - (Math.max(0, Math.min(100, val)) / 100) * height;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });

  const polyline = points.join(" ");
  const areaPoints = `${left},${bottom} ${polyline} ${right},${bottom}`;
  const primaryFontSize = options.primaryText.length >= 5 ? 28 : 34;
  const secFontSize = options.secondaryText.length >= 7 ? 13 : 16;

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144" viewBox="0 0 144 144">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="${options.primaryColor}" stop-opacity="0.5"/>
      <stop offset="100%" stop-color="${options.primaryColor}" stop-opacity="0.04"/>
    </linearGradient>
  </defs>
  <rect x="3" y="3" width="138" height="138" rx="18" fill="#0D1015" stroke="#262D38" stroke-width="2"/>
  <text x="14" y="27" font-family="Segoe UI, Arial, sans-serif" font-size="14" font-weight="800" fill="${options.accentColor}">${label}</text>
  <text x="130" y="27" text-anchor="end" font-family="Segoe UI, Arial, sans-serif" font-size="${secFontSize}" font-weight="800" fill="${options.secondaryColor}">${secondaryText}</text>
  <text x="14" y="64" font-family="Segoe UI, Arial, sans-serif" font-size="${primaryFontSize}" font-weight="900" fill="#FFFFFF">${primaryText}</text>
  <line x1="${left}" y1="${top}" x2="${right}" y2="${top}" stroke="#202733" stroke-width="1"/>
  <line x1="${left}" y1="${top + height / 2}" x2="${right}" y2="${top + height / 2}" stroke="#202733" stroke-width="1"/>
  <line x1="${left}" y1="${bottom}" x2="${right}" y2="${bottom}" stroke="#2C3545" stroke-width="1"/>
  ${options.primaryFillPercent === null ? "" : `<polygon points="${areaPoints}" fill="url(#g)"/>
  <polyline points="${polyline}" fill="none" stroke="${options.primaryColor}" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>`}
</svg>`;

  return toDataUrl(svg);
}

function renderDualBarsSvg(options: MetricRenderOptions): string {
  const label = escapeXml(options.label);
  const primaryText = escapeXml(options.primaryText);
  const secondaryText = escapeXml(options.secondaryText);
  const pLabel = escapeXml(options.primaryBarLabel);
  const sLabel = escapeXml(options.secondaryBarLabel);

  const pWidth =
    options.primaryFillPercent !== null
      ? Math.round((Math.max(0, Math.min(100, options.primaryFillPercent)) / 100) * 116)
      : 0;
  const sWidth =
    options.secondaryFillPercent !== null
      ? Math.round((Math.max(0, Math.min(100, options.secondaryFillPercent)) / 100) * 116)
      : 0;

  const pFont = options.primaryText.length >= 5 ? 20 : 24;
  const sFont = options.secondaryText.length >= 7 ? 15 : 18;

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144" viewBox="0 0 144 144">
  <rect x="3" y="3" width="138" height="138" rx="18" fill="#0D1015" stroke="#262D38" stroke-width="2"/>
  <text x="72" y="25" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="14" font-weight="800" fill="${options.accentColor}">${label}</text>

  <text x="14" y="54" font-family="Segoe UI, Arial, sans-serif" font-size="11" font-weight="800" fill="#9AA5B4">${pLabel}</text>
  <text x="130" y="56" text-anchor="end" font-family="Segoe UI, Arial, sans-serif" font-size="${pFont}" font-weight="900" fill="#FFFFFF">${primaryText}</text>
  <rect x="14" y="63" width="116" height="14" rx="7" fill="#222936"/>
  <rect x="14" y="63" width="${pWidth}" height="14" rx="7" fill="${options.primaryColor}"/>

  <text x="14" y="102" font-family="Segoe UI, Arial, sans-serif" font-size="11" font-weight="800" fill="#9AA5B4">${sLabel}</text>
  <text x="130" y="103" text-anchor="end" font-family="Segoe UI, Arial, sans-serif" font-size="${sFont}" font-weight="800" fill="${options.secondaryColor}">${secondaryText}</text>
  <rect x="14" y="110" width="116" height="14" rx="7" fill="#222936"/>
  <rect x="14" y="110" width="${sWidth}" height="14" rx="7" fill="${options.secondaryColor}"/>
</svg>`;

  return toDataUrl(svg);
}

function overviewPercent(value: number | null | undefined): number | null {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  return Math.round(Math.max(0, Math.min(100, value)));
}

export function renderOverviewSvg(options: {
  cpuPercent: number | null;
  cpuTempC?: number | null;
  gpuPercent?: number | null;
  gpuTempC?: number | null;
  ramPercent: number | null;
  tempUnit: TempUnit;
}): string {
  const cpuPct = overviewPercent(options.cpuPercent);
  const gpuPct = overviewPercent(options.gpuPercent);
  const ramPct = overviewPercent(options.ramPercent);

  const cpuBar = cpuPct !== null ? Math.round((cpuPct / 100) * 116) : 0;
  const gpuBar = gpuPct !== null ? Math.round((gpuPct / 100) * 116) : 0;
  const ramBar = ramPct !== null ? Math.round((ramPct / 100) * 116) : 0;

  const cpuCol = loadColor(cpuPct, "#38BDF8");
  const gpuCol = gpuPct !== null ? loadColor(gpuPct, "#76B900") : "#5A6472";
  const ramCol = loadColor(ramPct, "#C084FC");

  const cpuTemp = escapeXml(formatTemp(options.cpuTempC, options.tempUnit));
  const gpuTemp = escapeXml(formatTemp(options.gpuTempC, options.tempUnit));
  const cpuPctText = cpuPct !== null ? `${cpuPct}%` : "--%";
  const gpuPctText = gpuPct !== null ? `${gpuPct}%` : "--%";
  const ramPctText = ramPct !== null ? `${ramPct}%` : "--%";

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144" viewBox="0 0 144 144">
  <rect x="3" y="3" width="138" height="138" rx="18" fill="#0D1015" stroke="#262D38" stroke-width="2"/>

  <text x="14" y="29" font-family="Segoe UI, Arial, sans-serif" font-size="13" font-weight="800" fill="#38BDF8">CPU</text>
  <text x="86" y="29" text-anchor="end" font-family="Segoe UI, Arial, sans-serif" font-size="14" font-weight="800" fill="#FFFFFF">${cpuPctText}</text>
  <text x="130" y="29" text-anchor="end" font-family="Segoe UI, Arial, sans-serif" font-size="13" font-weight="800" fill="${tempColor(options.cpuTempC, "#38BDF8")}">${cpuTemp}</text>
  <rect x="14" y="35" width="116" height="9" rx="4.5" fill="#222936"/>
  <rect x="14" y="35" width="${cpuBar}" height="9" rx="4.5" fill="${cpuCol}"/>

  <text x="14" y="72" font-family="Segoe UI, Arial, sans-serif" font-size="13" font-weight="800" fill="#76B900">GPU</text>
  <text x="86" y="72" text-anchor="end" font-family="Segoe UI, Arial, sans-serif" font-size="14" font-weight="800" fill="#FFFFFF">${gpuPctText}</text>
  <text x="130" y="72" text-anchor="end" font-family="Segoe UI, Arial, sans-serif" font-size="13" font-weight="800" fill="${tempColor(options.gpuTempC, "#76B900")}">${gpuTemp}</text>
  <rect x="14" y="78" width="116" height="9" rx="4.5" fill="#222936"/>
  <rect x="14" y="78" width="${gpuBar}" height="9" rx="4.5" fill="${gpuCol}"/>

  <text x="14" y="115" font-family="Segoe UI, Arial, sans-serif" font-size="13" font-weight="800" fill="#C084FC">RAM</text>
  <text x="130" y="115" text-anchor="end" font-family="Segoe UI, Arial, sans-serif" font-size="14" font-weight="800" fill="#FFFFFF">${ramPctText}</text>
  <rect x="14" y="121" width="116" height="9" rx="4.5" fill="#222936"/>
  <rect x="14" y="121" width="${ramBar}" height="9" rx="4.5" fill="${ramCol}"/>
</svg>`;

  return toDataUrl(svg);
}
