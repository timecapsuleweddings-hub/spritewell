// Lospec .hex (one RRGGBB per line) and GIMP .gpl palettes.

import { clamp, parseHexColor } from "./pixels.js";

export function toHexFile(colors) {
  return `${colors.map((color) => color.replace("#", "")).join("\n")}\n`;
}

export function toGpl(colors, name = "spritewell") {
  const lines = ["GIMP Palette", `Name: ${name}`, "Columns: 8", "#"];
  for (const color of colors) {
    const n = Number.parseInt(color.slice(1), 16);
    const r = (n >> 16) & 255;
    const g = (n >> 8) & 255;
    const b = n & 255;
    lines.push(`${String(r).padStart(3, " ")} ${String(g).padStart(3, " ")} ${String(b).padStart(3, " ")}	${color}`);
  }
  return `${lines.join("\n")}\n`;
}

export function parsePaletteFile(text, filename = "") {
  const body = String(text || "").replace(/^\uFEFF/, "");
  const lower = filename.toLowerCase();
  if (lower.endsWith(".gpl") || /^\s*GIMP Palette/i.test(body)) {
    return parseGpl(body);
  }
  return parseHexFile(body);
}

function parseHexFile(text) {
  const colors = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith(";") || line.startsWith("//")) continue;
    const color = parseHexColor(line);
    if (color) colors.push(color);
  }
  return colors;
}

function parseGpl(text) {
  const colors = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    if (/^(gimp palette|name:|columns:)/i.test(line)) continue;
    const match = line.match(/^(\d{1,3})\s+(\d{1,3})\s+(\d{1,3})(?:\s+.*)?$/);
    if (!match) continue;
    const r = clamp(Number(match[1]), 0, 255);
    const g = clamp(Number(match[2]), 0, 255);
    const b = clamp(Number(match[3]), 0, 255);
    colors.push(
      `#${r.toString(16).padStart(2, "0")}${g.toString(16).padStart(2, "0")}${b.toString(16).padStart(2, "0")}`,
    );
  }
  return colors;
}
