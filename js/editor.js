// Drawing surface.
// One finger paints. Two fingers zoom and pan, and never leave a stroke behind.
// A finger that stays still fits the sprite. Zoom snaps so each sprite pixel
// lands on whole device pixels.

import { promoteRecent } from "./colors.js";
import { createHistory } from "./history.js";
import {
  MAX_COLORS,
  MAX_FRAMES,
  blankFrame,
  clamp,
  floodFill,
  getPixel,
  hexToRgba,
  linePoints,
  moveSelection,
  opaqueBounds,
  parseHexColor,
  rgbaToHex,
  samePixels,
  setPixel,
} from "./pixels.js";

const ERASER = [0, 0, 0, 0];
const HISTORY_LIMIT = 40;

export function createEditor(canvas, onChange) {
  const ctx = () => canvas.getContext("2d");
  const history = createHistory(HISTORY_LIMIT);
  const pointers = new Map();
  const scratch = document.createElement("canvas");

  let project = null;
  let tool = "pencil";
  let zoom = 8;
  let panX = 0;
  let panY = 0;
  let dpr = 1;
  let viewTouched = false;
  let checker = null;

  let stroke = null;
  let drawing = false;
  let gesturing = false;
  let blockDraw = false;
  let gesture = null;
  let selection = null;
  let selectGesture = null;
  let ants = 0;
  let antsTimer = 0;
  let holdTimer = 0;
  let holdOrigin = null;
  let holdConsumed = false;

  function emit(type) {
    onChange?.(type);
  }

  function paint() {
    if (!project) return;
    syncCanvasSize();
    const context = ctx();
    const rect = canvas.getBoundingClientRect();
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.imageSmoothingEnabled = false;
    context.clearRect(0, 0, rect.width, rect.height);

    const origin = spriteOrigin(rect);
    context.save();
    context.beginPath();
    context.rect(origin.x, origin.y, origin.dw, origin.dh);
    context.clip();
    context.fillStyle = pattern(context);
    context.fillRect(origin.x, origin.y, origin.dw, origin.dh);

    if (project.onion && project.active > 0) {
      context.globalAlpha = 0.4;
      context.imageSmoothingEnabled = false;
      context.drawImage(blit(project.frames[project.active - 1]), origin.x, origin.y, origin.dw, origin.dh);
      context.globalAlpha = 1;
    }
    context.imageSmoothingEnabled = false;
    context.drawImage(blit(project.frames[project.active]), origin.x, origin.y, origin.dw, origin.dh);
    context.restore();

    strokeBorder(context, origin);
    if (zoom >= 4) strokeGrid(context, origin);
    strokeSelection(context, origin);
  }

  function syncCanvasSize() {
    const rect = canvas.getBoundingClientRect();
    const raw = globalThis.devicePixelRatio || 1;
    const longest = Math.max(rect.width, rect.height, 1);
    dpr = Math.min(raw, 4096 / longest);
    const width = Math.max(1, Math.round(rect.width * dpr));
    const height = Math.max(1, Math.round(rect.height * dpr));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
  }

  function pattern(context) {
    if (checker) return checker;
    const tile = document.createElement("canvas");
    tile.width = 16;
    tile.height = 16;
    const g = tile.getContext("2d");
    g.fillStyle = "#d7cdbf";
    g.fillRect(0, 0, 16, 16);
    g.fillStyle = "#b7ad9f";
    g.fillRect(0, 0, 8, 8);
    g.fillRect(8, 8, 8, 8);
    checker = context.createPattern(tile, "repeat");
    return checker;
  }

  function blit(data) {
    const { width, height } = project;
    if (scratch.width !== width || scratch.height !== height) {
      scratch.width = width;
      scratch.height = height;
    }
    // drawImage immediately after blit; the scratch canvas is shared.
    scratch.getContext("2d").putImageData(new ImageData(data, width, height), 0, 0);
    return scratch;
  }

  function spriteOrigin(rect) {
    const dw = project.width * zoom;
    const dh = project.height * zoom;
    const x = rect.width / 2 + panX - dw / 2;
    const y = rect.height / 2 + panY - dh / 2;
    return {
      x: Math.round(x * dpr) / dpr,
      y: Math.round(y * dpr) / dpr,
      dw,
      dh,
    };
  }

  function strokeBorder(context, origin) {
    const t = 1 / dpr;
    context.fillStyle = "rgba(226, 162, 58, 0.85)";
    context.fillRect(origin.x - t, origin.y - t, origin.dw + t * 2, t);
    context.fillRect(origin.x - t, origin.y + origin.dh, origin.dw + t * 2, t);
    context.fillRect(origin.x - t, origin.y, t, origin.dh);
    context.fillRect(origin.x + origin.dw, origin.y, t, origin.dh);
  }

  function strokeGrid(context, origin) {
    context.fillStyle = "rgba(28, 20, 15, 0.45)";
    const t = 1 / dpr;
    for (let x = 1; x < project.width; x += 1) {
      context.fillRect(Math.round((origin.x + x * zoom) * dpr) / dpr, origin.y, t, origin.dh);
    }
    for (let y = 1; y < project.height; y += 1) {
      context.fillRect(origin.x, Math.round((origin.y + y * zoom) * dpr) / dpr, origin.dw, t);
    }
  }

  function shownRect() {
    if (!selection) return null;
    return {
      x: selection.x + (selection.floating ? selection.dx : 0),
      y: selection.y + (selection.floating ? selection.dy : 0),
      w: selection.w,
      h: selection.h,
    };
  }

  function strokeSelection(context, origin) {
    const rect = selection && selection.index === project.active ? shownRect() : null;
    if (!rect) return;
    const left = origin.x + rect.x * zoom;
    const top = origin.y + rect.y * zoom;
    const dw = rect.w * zoom;
    const dh = rect.h * zoom;
    const dash = Math.max(3, zoom * 0.45);
    context.save();
    context.beginPath();
    context.rect(origin.x, origin.y, origin.dw, origin.dh);
    context.clip();
    context.setLineDash([dash, dash]);
    context.lineWidth = Math.max(1, Math.min(2, zoom / 8));
    const inset = context.lineWidth;
    const rw = Math.max(0, dw - inset);
    const rh = Math.max(0, dh - inset);
    context.lineDashOffset = -ants;
    context.strokeStyle = "#fff8ea";
    context.strokeRect(left + inset / 2, top + inset / 2, rw, rh);
    context.lineDashOffset = -ants + dash;
    context.strokeStyle = "#1c140f";
    context.strokeRect(left + inset / 2, top + inset / 2, rw, rh);
    context.restore();
  }

  function ensureAnts() {
    if (antsTimer || !selection) return;
    const id = globalThis.setInterval(() => {
      if (!selection) {
        stopAnts();
        return;
      }
      ants = (ants + 1) % 16;
      paint();
    }, 90);
    if (id && typeof id.unref === "function") id.unref();
    antsTimer = id;
  }

  function stopAnts() {
    if (antsTimer) globalThis.clearInterval(antsTimer);
    antsTimer = 0;
  }

  function locate(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const origin = spriteOrigin(rect);
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    return {
      px: Math.floor((x - origin.x) / zoom),
      py: Math.floor((y - origin.y) / zoom),
    };
  }

  function pixelCenter(px, py) {
    const rect = canvas.getBoundingClientRect();
    const origin = spriteOrigin(rect);
    return {
      x: rect.left + origin.x + (px + 0.5) * zoom,
      y: rect.top + origin.y + (py + 0.5) * zoom,
    };
  }

  function snapZoom(value) {
    const device = Math.max(1, Math.round(value * dpr));
    return device / dpr;
  }

  function zoomBounds() {
    const rect = canvas.getBoundingClientRect();
    const fit = Math.min(
      Math.max(1, rect.width - 32) / project.width,
      Math.max(1, rect.height - 32) / project.height,
    );
    return { min: Math.min(fit, 1), max: 64 };
  }

  function clampPan(px, py, z, rect) {
    const dw = project.width * z;
    const dh = project.height * z;
    const margin = Math.min(48, rect.width / 4, rect.height / 4);
    const maxX = rect.width / 2 + dw / 2 - margin;
    const minX = margin - rect.width / 2 - dw / 2;
    const maxY = rect.height / 2 + dh / 2 - margin;
    const minY = margin - rect.height / 2 - dh / 2;
    return {
      x: clamp(px, Math.min(minX, maxX), Math.max(minX, maxX)),
      y: clamp(py, Math.min(minY, maxY), Math.max(minY, maxY)),
    };
  }

  function fit() {
    if (!project) return;
    syncCanvasSize();
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return;
    const availW = Math.max(1, rect.width - 32);
    const availH = Math.max(1, rect.height - 32);
    let next = snapZoom(Math.min(availW / project.width, availH / project.height));
    while (
      next > 1 / dpr &&
      (project.width * next > availW + 0.5 || project.height * next > availH + 0.5)
    ) {
      const device = Math.round(next * dpr) - 1;
      if (device < 1) break;
      next = device / dpr;
    }
    zoom = next;
    panX = 0;
    panY = 0;
    viewTouched = false;
    paint();
  }

  function resize() {
    if (!project) return;
    if (!viewTouched) fit();
    else paint();
  }

  function zoomAt(clientX, clientY, nextZoom) {
    if (!project) return;
    const rect = canvas.getBoundingClientRect();
    const bounds = zoomBounds();
    const next = snapZoom(clamp(nextZoom, bounds.min, bounds.max));
    const localX = (clientX - rect.left - rect.width / 2 - panX) / zoom + project.width / 2;
    const localY = (clientY - rect.top - rect.height / 2 - panY) / zoom + project.height / 2;
    let nextPanX = clientX - rect.left - rect.width / 2 - (localX - project.width / 2) * next;
    let nextPanY = clientY - rect.top - rect.height / 2 - (localY - project.height / 2) * next;
    const panned = clampPan(nextPanX, nextPanY, next, rect);
    panX = panned.x;
    panY = panned.y;
    zoom = next;
    viewTouched = true;
    paint();
  }

  function ink() {
    return tool === "eraser" ? ERASER : hexToRgba(project.color);
  }

  function rememberColor() {
    if (!project || tool === "eraser") return;
    project.recent = promoteRecent(project.recent, project.color);
    project.color = project.recent[0];
  }

  function previewDrawingColor(hex, base) {
    if (!parseHexColor(hex)) return false;
    const recent = promoteRecent(base || project.recent, hex);
    if (!recent.length) return false;
    project.recent = recent;
    project.color = recent[0];
    emit("live");
    return true;
  }

  function commitColor() {
    if (!project) return;
    emit("change");
  }

  function plot(data, x, y, color) {
    return setPixel(data, project.width, project.height, x, y, color);
  }

  function clipRect(rect) {
    const x0 = Math.max(0, rect.x);
    const y0 = Math.max(0, rect.y);
    const x1 = Math.min(project.width, rect.x + rect.w);
    const y1 = Math.min(project.height, rect.y + rect.h);
    if (x1 <= x0 || y1 <= y0) return null;
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }

  function hitSelection(px, py) {
    const rect = shownRect();
    if (!rect || selection.index !== project.active) return false;
    return px >= rect.x && py >= rect.y && px < rect.x + rect.w && py < rect.y + rect.h;
  }

  function finishMove() {
    if (!selection?.before) return false;
    const after = project.frames[selection.index];
    const changed = selection.floating && !samePixels(selection.before, after);
    const index = selection.index;
    const before = selection.before;
    const dropped = clipRect({
      x: selection.x + selection.dx,
      y: selection.y + selection.dy,
      w: selection.w,
      h: selection.h,
    });
    if (dropped) {
      selection = {
        index,
        ...dropped,
        floating: false,
        dx: 0,
        dy: 0,
        before: null,
      };
      ensureAnts();
    } else {
      selection = null;
      stopAnts();
    }
    if (changed) {
      history.push({
        kind: "pixels",
        index,
        before,
        after: after.slice(),
      });
    }
    return changed;
  }

  function dropSelection(commit) {
    let changed = false;
    if (selection?.floating && selection.before) {
      if (commit) changed = finishMove();
      else project.frames[selection.index] = selection.before.slice();
    }
    selectGesture = null;
    selection = null;
    stopAnts();
    return changed;
  }

  function abortSelectGesture() {
    if (!selectGesture) return;
    if (selectGesture.kind === "move" && selectGesture.before && selection) {
      project.frames[selection.index] = selectGesture.before.slice();
      selection.floating = false;
      selection.dx = 0;
      selection.dy = 0;
      selection.before = null;
    } else if (selectGesture.kind === "new") {
      selection = selectGesture.previous || null;
    }
    selectGesture = null;
    if (selection) ensureAnts();
    else stopAnts();
    paint();
    emit("live");
  }

  function startSelect(point) {
    if (selection && selection.index !== project.active) dropSelection(true);
    if (selection && hitSelection(point.px, point.py)) {
      selectGesture = {
        kind: "move",
        ax: point.px,
        ay: point.py,
        before: project.frames[project.active].slice(),
      };
      selection.dx = 0;
      selection.dy = 0;
      selection.floating = false;
      selection.before = selectGesture.before;
      return;
    }
    selectGesture = {
      kind: "new",
      ax: point.px,
      ay: point.py,
      previous: selection,
    };
  }

  function moveSelect(point) {
    if (!selectGesture) return;
    if (selectGesture.kind === "move") {
      const dx = point.px - selectGesture.ax;
      const dy = point.py - selectGesture.ay;
      selection.dx = dx;
      selection.dy = dy;
      selection.floating = dx !== 0 || dy !== 0;
      project.frames[selection.index] = selection.floating
        ? moveSelection(selectGesture.before, project.width, project.height, selection, dx, dy)
        : selectGesture.before.slice();
      paint();
      emit("live");
      return;
    }
    if (point.px === selectGesture.ax && point.py === selectGesture.ay) return;
    const rect = clipRect({
      x: Math.min(selectGesture.ax, point.px),
      y: Math.min(selectGesture.ay, point.py),
      w: Math.abs(point.px - selectGesture.ax) + 1,
      h: Math.abs(point.py - selectGesture.ay) + 1,
    });
    if (!rect) return;
    selection = {
      index: project.active,
      ...rect,
      floating: false,
      dx: 0,
      dy: 0,
      before: null,
    };
    selectGesture.previous = null;
    ensureAnts();
    paint();
  }

  function adoptSelection() {
    if (!selection) return;
    const bounds = opaqueBounds(
      project.frames[selection.index],
      project.width,
      project.height,
      selection,
    );
    if (!bounds) {
      selection = null;
      stopAnts();
      return;
    }
    selection = {
      index: selection.index,
      ...bounds,
      floating: false,
      dx: 0,
      dy: 0,
      before: null,
    };
    ensureAnts();
  }

  function endSelect() {
    const gesture = selectGesture;
    selectGesture = null;
    if (!gesture) return;
    if (gesture.kind === "move") {
      if (selection?.floating) {
        const changed = finishMove();
        paint();
        emit(changed ? "change" : "live");
      } else if (selection) {
        selection.before = null;
        selection.dx = 0;
        selection.dy = 0;
      }
      return;
    }
    const dragged = selection && selection !== gesture.previous;
    if (dragged) {
      adoptSelection();
      paint();
      return;
    }
    if (gesture.previous) {
      selection = null;
      stopAnts();
      paint();
      return;
    }
    if (
      gesture.ax >= 0 && gesture.ay >= 0
      && gesture.ax < project.width && gesture.ay < project.height
    ) {
      selection = {
        index: project.active,
        x: gesture.ax,
        y: gesture.ay,
        w: 1,
        h: 1,
        floating: false,
        dx: 0,
        dy: 0,
        before: null,
      };
      adoptSelection();
    }
    paint();
  }

  function startDraw(point) {
    if (tool === "select") {
      startSelect(point);
      return;
    }
    const index = project.active;
    stroke = {
      index,
      before: project.frames[index].slice(),
      color: project.color,
      swatch: project.swatch,
      recent: project.recent.slice(),
      x: point.px,
      y: point.py,
      tool,
      picked: null,
    };
    if (tool === "pencil" || tool === "eraser") {
      plot(project.frames[index], point.px, point.py, ink());
      paint();
      emit("live");
    } else if (tool === "fill") {
      const changed = floodFill(project.frames[index], project.width, project.height, point.px, point.py, ink());
      paint();
      if (changed) emit("live");
      else {
        stroke = null;
        drawing = false;
      }
    } else if (tool === "picker") {
      previewPick(point.px, point.py);
    }
  }

  function moveDraw(point) {
    if (tool === "select") {
      moveSelect(point);
      return;
    }
    if (!stroke) return;
    if (stroke.tool === "pencil" || stroke.tool === "eraser") {
      const color = stroke.tool === "eraser" ? ERASER : hexToRgba(project.color);
      const frame = project.frames[stroke.index];
      for (const [x, y] of linePoints(stroke.x, stroke.y, point.px, point.py)) {
        plot(frame, x, y, color);
      }
      stroke.x = point.px;
      stroke.y = point.py;
      paint();
      emit("live");
    } else if (stroke.tool === "picker") {
      previewPick(point.px, point.py);
    }
  }

  function previewPick(x, y) {
    const pixel = getPixel(project.frames[stroke.index], project.width, project.height, x, y);
    if (!pixel || pixel[3] === 0) return;
    stroke.picked = rgbaToHex(pixel[0], pixel[1], pixel[2]);
    project.recent = promoteRecent(stroke.recent, stroke.picked);
    project.color = project.recent[0];
    emit("live");
  }

  function endDraw() {
    if (tool === "select") {
      endSelect();
      drawing = false;
      return;
    }
    if (!stroke) {
      drawing = false;
      return;
    }
    if (stroke.tool === "picker") {
      const picked = stroke.picked;
      const color = stroke.color;
      const recent = stroke.recent;
      stroke = null;
      drawing = false;
      if (!picked) {
        project.color = color;
        project.recent = recent.slice();
        emit("empty");
        return;
      }
      rememberColor();
      emit("change");
      return;
    }
    const changed = commitPixels();
    drawing = false;
    paint();
    if (changed) emit("change");
  }

  function commitPixels() {
    if (!stroke) return false;
    const after = project.frames[stroke.index];
    const changed = !samePixels(stroke.before, after);
    if (changed) {
      history.push({
        kind: "pixels",
        index: stroke.index,
        before: stroke.before,
        after: after.slice(),
      });
      if (stroke.tool !== "eraser") rememberColor();
    }
    stroke = null;
    return changed;
  }

  function cancelDraw() {
    if (stroke) {
      project.frames[stroke.index] = stroke.before;
      project.color = stroke.color;
      project.recent = stroke.recent.slice();
      project.swatch = stroke.swatch;
    }
    stroke = null;
    drawing = false;
    paint();
    emit("live");
  }

  function snapshotDoc() {
    return {
      width: project.width,
      height: project.height,
      frames: project.frames.map((frame) => frame.slice()),
      active: project.active,
    };
  }

  function snapshotPalette() {
    return {
      palette: project.palette.slice(),
      recent: project.recent.slice(),
      color: project.color,
      swatch: project.swatch,
    };
  }

  function commitDoc(before) {
    history.push({ kind: "doc", before, after: snapshotDoc() });
  }

  function commitPalette(before) {
    history.push({ kind: "palette", before, after: snapshotPalette() });
  }

  function applyEntry(entry, dir) {
    const snap = entry[dir];
    if (entry.kind === "pixels") {
      project.frames[entry.index] = snap.slice();
      project.active = entry.index;
      return;
    }
    if (entry.kind === "doc") {
      const sizeChanged = project.width !== snap.width || project.height !== snap.height;
      project.width = snap.width;
      project.height = snap.height;
      project.frames = snap.frames.map((frame) => frame.slice());
      project.active = snap.active;
      if (sizeChanged) fit();
      return;
    }
    project.palette = snap.palette.slice();
    project.recent = snap.recent.slice();
    project.color = snap.color;
    project.swatch = snap.swatch;
  }

  function undo() {
    if (selectGesture || selection?.floating) {
      abortSelectGesture();
      if (stroke || drawing) cancelDraw();
      return false;
    }
    cancelDraw();
    selection = null;
    stopAnts();
    const step = history.undo();
    if (!step) return false;
    applyEntry(step.entry, step.dir);
    paint();
    emit("change");
    return true;
  }

  function redo() {
    if (selectGesture || selection?.floating) {
      abortSelectGesture();
      return false;
    }
    cancelDraw();
    selection = null;
    stopAnts();
    const step = history.redo();
    if (!step) return false;
    applyEntry(step.entry, step.dir);
    paint();
    emit("change");
    return true;
  }

  function beginDocEdit() {
    cancelDraw();
    return snapshotDoc();
  }

  function selectFrame(index) {
    if (!project) return;
    const next = clamp(index, 0, project.frames.length - 1);
    if (next === project.active) return;
    dropSelection(true);
    cancelDraw();
    project.active = next;
    paint();
    emit("change");
  }

  function addFrame() {
    if (project.frames.length >= MAX_FRAMES) return false;
    const before = beginDocEdit();
    const frame = blankFrame(project.width, project.height);
    project.frames.splice(project.active + 1, 0, frame);
    project.active += 1;
    commitDoc(before);
    paint();
    emit("change");
    return true;
  }

  function duplicateFrame() {
    if (project.frames.length >= MAX_FRAMES) return false;
    const before = beginDocEdit();
    project.frames.splice(project.active + 1, 0, project.frames[project.active].slice());
    project.active += 1;
    commitDoc(before);
    paint();
    emit("change");
    return true;
  }

  function deleteFrame() {
    if (project.frames.length <= 1) return false;
    const before = beginDocEdit();
    project.frames.splice(project.active, 1);
    project.active = Math.min(project.active, project.frames.length - 1);
    commitDoc(before);
    paint();
    emit("change");
    return true;
  }

  function moveFrame(dir) {
    const from = project.active;
    const to = from + dir;
    if (to < 0 || to >= project.frames.length) return false;
    const before = beginDocEdit();
    const [frame] = project.frames.splice(from, 1);
    project.frames.splice(to, 0, frame);
    project.active = to;
    commitDoc(before);
    paint();
    emit("change");
    return true;
  }

  function replaceFrames(frames) {
    if (!frames?.length || frames.length > MAX_FRAMES) return false;
    const before = beginDocEdit();
    project.frames = frames.map((frame) => frame.slice());
    project.active = 0;
    commitDoc(before);
    paint();
    emit("change");
    return true;
  }

  function appendFrames(frames) {
    if (!frames?.length) return false;
    if (project.frames.length + frames.length > MAX_FRAMES) return false;
    const before = beginDocEdit();
    const start = project.frames.length;
    for (const frame of frames) project.frames.push(frame.slice());
    project.active = start;
    commitDoc(before);
    paint();
    emit("change");
    return true;
  }

  function placeOnFrame(data) {
    if (!data || data.length !== project.width * project.height * 4) return false;
    cancelDraw();
    const before = project.frames[project.active].slice();
    if (samePixels(before, data)) return false;
    project.frames[project.active] = data.slice();
    history.push({
      kind: "pixels",
      index: project.active,
      before,
      after: data.slice(),
    });
    paint();
    emit("change");
    return true;
  }

  function resizeDocument(width, height, frames) {
    const before = beginDocEdit();
    project.width = width;
    project.height = height;
    project.frames = frames.map((frame) => frame.slice());
    project.active = 0;
    commitDoc(before);
    viewTouched = false;
    fit();
    emit("change");
    return true;
  }

  function selectSwatch(index) {
    if (index < 0 || index >= project.palette.length) return;
    project.swatch = index;
    project.color = project.palette[index];
    emit("change");
  }

  function setDrawingColor(hex) {
    if (!previewDrawingColor(hex, project.recent)) return false;
    emit("change");
    return true;
  }

  function addSwatch(hex) {
    const color = parseHexColor(hex);
    if (!color || project.palette.length >= MAX_COLORS) return false;
    const before = snapshotPalette();
    project.palette.push(color);
    project.swatch = project.palette.length - 1;
    project.color = color;
    commitPalette(before);
    emit("change");
    return true;
  }

  function updateSwatch(index, hex) {
    const color = parseHexColor(hex);
    if (!color || index < 0 || index >= project.palette.length) return false;
    const before = snapshotPalette();
    project.palette[index] = color;
    project.swatch = index;
    project.color = color;
    commitPalette(before);
    emit("change");
    return true;
  }

  function deleteSwatch(index) {
    if (project.palette.length <= 1 || index < 0 || index >= project.palette.length) return false;
    const before = snapshotPalette();
    project.palette.splice(index, 1);
    const next = Math.min(index, project.palette.length - 1);
    project.swatch = next;
    project.color = project.palette[next];
    commitPalette(before);
    emit("change");
    return true;
  }

  function importPalette(colors) {
    const next = [];
    for (const color of colors) {
      const hex = parseHexColor(color);
      if (hex) next.push(hex);
      if (next.length === MAX_COLORS) break;
    }
    if (!next.length) return 0;
    const before = snapshotPalette();
    project.palette = next;
    project.swatch = 0;
    project.color = next[0];
    commitPalette(before);
    emit("change");
    return next.length;
  }

  function toggleOnion() {
    project.onion = !project.onion;
    paint();
    emit("change");
  }

  function setTool(next) {
    if (!["pencil", "eraser", "fill", "picker", "select"].includes(next)) return;
    if (next === tool) return;
    if (drawing) cancelDraw();
    const changed = tool === "select" ? dropSelection(true) : false;
    tool = next;
    if (changed) emit("change");
    emit("tool");
  }

  function setProject(next) {
    settle();
    project = next;
    history.clear();
    tool = "pencil";
    viewTouched = false;
    paint();
  }

  function settle() {
    clearHold();
    holdConsumed = false;
    if (drawing || stroke) cancelDraw();
    abortSelectGesture();
    selection = null;
    stopAnts();
    pointers.clear();
    gesturing = false;
    blockDraw = false;
    gesture = null;
  }

  function clearHold() {
    if (holdTimer) globalThis.clearTimeout(holdTimer);
    holdTimer = 0;
    holdOrigin = null;
  }

  function pulseFit() {
    fit();
    try {
      if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") navigator.vibrate(12);
    } catch {
      // A browser can refuse vibration outside a gesture.
    }
    if (!canvas.classList) return;
    canvas.classList.remove("is-fit-pulse");
    void canvas.offsetWidth;
    canvas.classList.add("is-fit-pulse");
  }

  function fireHold() {
    holdTimer = 0;
    if (!holdOrigin || pointers.size !== 1 || gesturing) return;
    holdConsumed = true;
    if (stroke || drawing) cancelDraw();
    abortSelectGesture();
    drawing = false;
    pulseFit();
  }

  function armHold(event) {
    clearHold();
    holdOrigin = { x: event.clientX, y: event.clientY };
    holdTimer = globalThis.setTimeout(fireHold, 500);
  }

  function onPointerDown(event) {
    if (!project || (event.pointerType === "mouse" && event.button !== 0)) return;
    event.preventDefault();
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic events and a few mobile browsers throw if the pointer is already gone.
    }
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.size >= 2) {
      clearHold();
      if (drawing || stroke) cancelDraw();
      abortSelectGesture();
      blockDraw = true;
      gesturing = true;
      gesture = gestureSnapshot();
      return;
    }
    if (blockDraw) return;
    drawing = true;
    armHold(event);
    startDraw(locate(event.clientX, event.clientY));
  }

  function onPointerMove(event) {
    if (!pointers.has(event.pointerId)) return;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (gesturing && pointers.size >= 2) {
      applyGesture();
      return;
    }
    if (holdConsumed) return;
    if (holdOrigin) {
      const dx = event.clientX - holdOrigin.x;
      const dy = event.clientY - holdOrigin.y;
      if (dx * dx + dy * dy > 36) clearHold();
    }
    if (!drawing || pointers.size !== 1) return;
    let samples = [event];
    try {
      const extra = event.getCoalescedEvents?.();
      if (extra?.length) samples = extra;
    } catch {
      samples = [event];
    }
    for (const sample of samples) moveDraw(locate(sample.clientX, sample.clientY));
  }

  function onPointerUp(event) {
    if (!pointers.has(event.pointerId)) return;
    pointers.delete(event.pointerId);
    if (pointers.size < 2) {
      gesturing = false;
      gesture = null;
    }
    if (pointers.size === 0) {
      const consumed = holdConsumed;
      clearHold();
      holdConsumed = false;
      if (consumed) drawing = false;
      else if (drawing) endDraw();
      blockDraw = false;
    }
  }

  function gestureSnapshot() {
    const [a, b] = [...pointers.values()];
    const rect = canvas.getBoundingClientRect();
    const midX = (a.x + b.x) / 2;
    const midY = (a.y + b.y) / 2;
    return {
      dist: Math.max(1, Math.hypot(b.x - a.x, b.y - a.y)),
      localX: (midX - rect.left - rect.width / 2 - panX) / zoom + project.width / 2,
      localY: (midY - rect.top - rect.height / 2 - panY) / zoom + project.height / 2,
      zoom,
    };
  }

  function applyGesture() {
    const [a, b] = [...pointers.values()];
    const rect = canvas.getBoundingClientRect();
    const midX = (a.x + b.x) / 2;
    const midY = (a.y + b.y) / 2;
    const dist = Math.max(1, Math.hypot(b.x - a.x, b.y - a.y));
    const bounds = zoomBounds();
    const next = snapZoom(clamp(gesture.zoom * (dist / gesture.dist), bounds.min, bounds.max));
    let nextPanX = midX - rect.left - rect.width / 2 - (gesture.localX - project.width / 2) * next;
    let nextPanY = midY - rect.top - rect.height / 2 - (gesture.localY - project.height / 2) * next;
    const panned = clampPan(nextPanX, nextPanY, next, rect);
    panX = panned.x;
    panY = panned.y;
    zoom = next;
    viewTouched = true;
    paint();
  }

  canvas.addEventListener("pointerdown", onPointerDown, { passive: false });
  canvas.addEventListener("pointermove", onPointerMove, { passive: false });
  canvas.addEventListener("pointerup", onPointerUp);
  canvas.addEventListener("pointercancel", onPointerUp);
  canvas.addEventListener("contextmenu", (event) => event.preventDefault());
  canvas.addEventListener(
    "wheel",
    (event) => {
      if (!project) return;
      event.preventDefault();
      const factor = event.deltaY < 0 ? 1.12 : 1 / 1.12;
      zoomAt(event.clientX, event.clientY, zoom * factor);
    },
    { passive: false },
  );

  return {
    get project() {
      return project;
    },
    get tool() {
      return tool;
    },
    get canUndo() {
      return history.canUndo;
    },
    get canRedo() {
      return history.canRedo;
    },
    setProject,
    setTool,
    toggleOnion,
    undo,
    redo,
    fit,
    resize,
    settle,
    selectFrame,
    addFrame,
    duplicateFrame,
    deleteFrame,
    moveFrame,
    replaceFrames,
    appendFrames,
    placeOnFrame,
    resizeDocument,
    selectSwatch,
    setDrawingColor,
    previewDrawingColor,
    commitColor,
    addSwatch,
    updateSwatch,
    deleteSwatch,
    importPalette,
    paint,
    pixelCenter,
  };
}
