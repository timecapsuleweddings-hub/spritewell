// A project is one sprite: shared frame size, a list of RGBA frames, and a palette.

import { MAX_EDGE, blankFrame, clamp, parseHexColor } from "./pixels.js";

export const DEFAULT_PALETTE = [
  "#1c140f",
  "#3c2920",
  "#6d4632",
  "#a56a43",
  "#d59a6a",
  "#f0d2ae",
  "#f6f1e6",
  "#cfc3b0",
  "#8e8476",
  "#4e4740",
  "#7f1f24",
  "#c44832",
  "#e07a32",
  "#f0b43a",
  "#f3e28a",
  "#b6d15a",
  "#6ea23a",
  "#3d6b32",
  "#244a38",
  "#2f6f78",
  "#3e93c8",
  "#1d4668",
  "#6a4e96",
  "#c46b8a",
  "#8d5a3c",
  "#d7dbe0",
];

const SCALES = new Set([1, 2, 4]);

export function uid() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  return `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function createProject({ name = "sprite", width = 16, height = 32 } = {}) {
  const now = Date.now();
  const w = clamp(Math.round(width), 1, MAX_EDGE);
  const h = clamp(Math.round(height), 1, MAX_EDGE);
  return normalizeProject({
    id: uid(),
    name,
    width: w,
    height: h,
    frames: [blankFrame(w, h)],
    active: 0,
    palette: DEFAULT_PALETTE.slice(),
    recent: [],
    color: DEFAULT_PALETTE[0],
    swatch: 0,
    grid: true,
    onion: false,
    fps: 8,
    previewScale: 2,
    createdAt: now,
    updatedAt: now,
  });
}

export function normalizeProject(raw) {
  const width = clamp(Math.round(Number(raw?.width) || 16), 1, MAX_EDGE);
  const height = clamp(Math.round(Number(raw?.height) || 16), 1, MAX_EDGE);
  const expected = width * height * 4;
  const frames = [];
  for (const frame of raw?.frames || []) {
    const src = frame instanceof Uint8ClampedArray ? frame : new Uint8ClampedArray(frame);
    if (src.length !== expected) continue;
    frames.push(src);
  }
  if (!frames.length) frames.push(blankFrame(width, height));

  const palette = [];
  for (const color of raw?.palette || []) {
    const hex = parseHexColor(color);
    if (hex) palette.push(hex);
  }
  if (!palette.length) palette.push(...DEFAULT_PALETTE);

  const recent = [];
  for (const color of raw?.recent || []) {
    const hex = parseHexColor(color);
    if (hex && !recent.includes(hex)) recent.push(hex);
    if (recent.length === 8) break;
  }

  let color = parseHexColor(raw?.color) || palette[0];
  let swatch = Number.isInteger(raw?.swatch) ? raw.swatch : palette.indexOf(color);
  if (swatch < -1 || swatch >= palette.length) swatch = palette.indexOf(color);
  if (swatch < 0) swatch = -1;

  const scale = SCALES.has(raw?.previewScale) ? raw.previewScale : 2;
  const now = Date.now();
  const name = String(raw?.name || "").trim().slice(0, 40) || "sprite";

  return {
    id: typeof raw?.id === "string" && raw.id ? raw.id : uid(),
    name,
    width,
    height,
    frames,
    active: clamp(Math.round(Number(raw?.active) || 0), 0, frames.length - 1),
    palette,
    recent,
    color,
    swatch,
    grid: raw?.grid !== false,
    onion: raw?.onion === true,
    fps: clamp(Math.round(Number(raw?.fps) || 8), 1, 24),
    previewScale: scale,
    createdAt: Number(raw?.createdAt) || now,
    updatedAt: Number(raw?.updatedAt) || now,
  };
}

export function cloneProject(project) {
  return {
    ...project,
    frames: project.frames.map((frame) => frame.slice()),
    palette: project.palette.slice(),
    recent: project.recent.slice(),
  };
}

export function fileStem(name) {
  const stem = String(name || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return stem || "sprite";
}

export function frameFilename(project, frameIndex, scale = 1) {
  const w = project.width * scale;
  const h = project.height * scale;
  return `${fileStem(project.name)}_${w}x${h}_f${frameIndex + 1}.png`;
}

export function sheetFilename(project, scale = 1) {
  const w = project.width * scale;
  const h = project.height * scale;
  return `${fileStem(project.name)}_${w}x${h}_${project.frames.length}f.png`;
}

export function paletteFilename(project, ext) {
  return `${fileStem(project.name)}.${ext}`;
}
