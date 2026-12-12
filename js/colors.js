// Recent colors are five slots on the sprite. Slot 1 is always the drawing color.

import { parseHexColor, rgbaToHex } from "./pixels.js";

export const RECENT_COUNT = 5;

export const DEFAULT_RECENTS = ["#000000", "#ffffff", "#e23d28", "#3d8c3a", "#2f6fdb"];

export function promoteRecent(recent, hex) {
  const color = parseHexColor(hex);
  const next = [];
  if (color) next.push(color);
  for (const item of recent || []) {
    const parsed = typeof item === "string" ? parseHexColor(item) : null;
    if (parsed && !next.includes(parsed)) next.push(parsed);
  }
  for (const fallback of DEFAULT_RECENTS) {
    if (next.length >= RECENT_COUNT) break;
    if (!next.includes(fallback)) next.push(fallback);
  }
  return next.slice(0, RECENT_COUNT);
}

export function frequentColors(frames, limit = RECENT_COUNT) {
  const counts = new Map();
  for (const frame of frames || []) {
    if (!frame) continue;
    for (let i = 0; i < frame.length; i += 4) {
      if (frame[i + 3] === 0) continue;
      const hex = rgbaToHex(frame[i], frame[i + 1], frame[i + 2]);
      counts.set(hex, (counts.get(hex) || 0) + 1);
    }
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .slice(0, limit)
    .map(([hex]) => hex);
}

export function resolveRecents(rawRecent, frames, rawColor) {
  const given = [];
  for (const color of rawRecent || []) {
    const hex = parseHexColor(color);
    if (hex && !given.includes(hex)) given.push(hex);
  }
  let recent;
  let seeded = false;
  if (given.length) {
    recent = given.slice(0, RECENT_COUNT);
  } else {
    seeded = true;
    const found = frequentColors(frames, RECENT_COUNT);
    recent = found.length ? found.slice() : DEFAULT_RECENTS.slice();
  }
  for (const color of DEFAULT_RECENTS) {
    if (recent.length >= RECENT_COUNT) break;
    if (!recent.includes(color)) recent.push(color);
  }
  recent = recent.slice(0, RECENT_COUNT);
  if (seeded) return { recent, color: recent[0] };
  return { recent: promoteRecent(recent, parseHexColor(rawColor) || recent[0]), color: null };
}

export function hsvToRgb(h, s, v) {
  const hue = ((h % 360) + 360) % 360;
  const c = v * s;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = v - c;
  let r = 0;
  let g = 0;
  let b = 0;
  if (hue < 60) [r, g, b] = [c, x, 0];
  else if (hue < 120) [r, g, b] = [x, c, 0];
  else if (hue < 180) [r, g, b] = [0, c, x];
  else if (hue < 240) [r, g, b] = [0, x, c];
  else if (hue < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return [
    Math.round((r + m) * 255),
    Math.round((g + m) * 255),
    Math.round((b + m) * 255),
  ];
}

export function rgbToHsv(r, g, b) {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;
  let h = 0;
  if (delta !== 0) {
    if (max === rn) h = ((gn - bn) / delta) % 6;
    else if (max === gn) h = (bn - rn) / delta + 2;
    else h = (rn - gn) / delta + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s: max === 0 ? 0 : delta / max, v: max };
}
