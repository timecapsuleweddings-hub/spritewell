// Screens, chrome, preview, and file dialogs. Drawing itself lives in editor.js.

import { createEditor } from "./editor.js";
import { hsvToRgb, rgbToHsv } from "./colors.js";
import { parsePaletteFile, toGpl, toHexFile } from "./palette-file.js";
import { canvasToBlob, frameCanvas, framesFromSheet, placedFrame, readImageFile, shareOrDownload, sheetCanvas } from "./png.js";
import { MAX_EDGE, MAX_FRAMES, clamp, hexToRgba, parseHexColor, rgbaToHex } from "./pixels.js";
import { createProject, frameFilename, paletteFilename, sheetFilename } from "./project.js";
import { deleteProject, listProjects, loadSavedColors, saveProject, saveSavedColors } from "./store.js";

const $ = (selector) => document.querySelector(selector);
const modal = $("#modal");
const editor = createEditor($("#view"), onEditorChange);

let screen = "home";
let dirty = false;
let saveTimer = 0;
let saveLabel = "Saved";
let frameSig = "";
let playing = false;
let playIndex = 0;
let playAcc = 0;
let playStamp = 0;
let previewDirty = true;

const CHROME_KEY = "spritewell-chrome";
const chromeState = {
  headerCollapsed: false,
  previewOpen: false,
};

function loadChrome() {
  try {
    const saved = JSON.parse(localStorage.getItem(CHROME_KEY) || "{}");
    for (const key of Object.keys(chromeState)) {
      if (typeof saved[key] === "boolean") chromeState[key] = saved[key];
    }
  } catch {
    // Keep the defaults when storage is unavailable.
  }
}

function saveChrome() {
  try {
    localStorage.setItem(CHROME_KEY, JSON.stringify(chromeState));
  } catch {
    // A private mode that blocks storage still keeps the choice for this visit.
  }
}

function applyChrome() {
  $("#panel-header")?.classList.toggle("is-collapsed", chromeState.headerCollapsed);
  $("#preview-dock")?.classList.toggle("is-open", chromeState.previewOpen);
  for (const button of document.querySelectorAll("[data-fold]")) {
    const collapsed = chromeState.headerCollapsed;
    button.setAttribute("aria-expanded", collapsed ? "false" : "true");
    button.setAttribute("aria-label", collapsed ? "Show header" : "Hide header");
  }
  $("#preview-toggle")?.setAttribute("aria-expanded", chromeState.previewOpen ? "true" : "false");
  $("#preview-toggle")?.setAttribute("aria-label", chromeState.previewOpen ? "Hide preview controls" : "Show preview controls");
  previewDirty = true;
  if (editor.project) requestAnimationFrame(() => editor.resize());
}

function syncViewport() {
  const viewport = window.visualViewport;
  const safeBottom = $("#safe-probe")?.getBoundingClientRect().height || 0;
  let top = 0;
  let height = window.innerHeight;
  let obscuredBottom = 0;
  if (viewport) {
    top = viewport.offsetTop;
    height = viewport.height;
    obscuredBottom = Math.max(0, window.innerHeight - viewport.offsetTop - viewport.height);
  }
  const forced = document.documentElement.dataset.bottomInset;
  const bottom = forced === undefined || forced === ""
    ? Math.max(safeBottom, obscuredBottom)
    : Number(forced);
  const root = document.documentElement.style;
  root.setProperty("--app-top", `${top}px`);
  root.setProperty("--app-height", `${Math.max(1, height)}px`);
  root.setProperty("--bottom-inset", `${Number.isFinite(bottom) ? bottom : 0}px`);
}

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value == null || value === false) continue;
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = value;
    else if (key.startsWith("on") && typeof value === "function") node.addEventListener(key.slice(2).toLowerCase(), value);
    else if (value === true) node.setAttribute(key, "");
    else node.setAttribute(key, String(value));
  }
  for (const child of [].concat(children)) {
    if (child == null || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

function toast(message, action) {
  const node = $("#toast");
  node.replaceChildren(document.createTextNode(message));
  if (action) {
    node.append(el("button", {
      type: "button",
      text: action.label,
      onclick: () => {
        node.hidden = true;
        clearTimeout(toast.timer);
        action.run();
      },
    }));
  }
  node.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => {
    node.hidden = true;
  }, action ? 5000 : 2400);
}

let savedColors = [];
let savedLoaded = false;
let savedLoad = null;
let undoSaved = null;
let promptSavedDelete = () => {};

function bindPress(node, { onTap, onLong }) {
  let timer = 0;
  let start = null;
  let held = false;
  node.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    held = false;
    start = { x: event.clientX, y: event.clientY };
    timer = window.setTimeout(() => {
      held = true;
      start = null;
      onLong?.();
    }, 480);
  }, { passive: false });
  node.addEventListener("pointermove", (event) => {
    if (!start) return;
    if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 12) {
      clearTimeout(timer);
      start = null;
    }
  });
  const finish = () => {
    clearTimeout(timer);
    if (start && !held) onTap?.();
    start = null;
  };
  node.addEventListener("pointerup", finish);
  node.addEventListener("pointercancel", () => {
    clearTimeout(timer);
    start = null;
  });
  node.addEventListener("contextmenu", (event) => event.preventDefault());
}

function age(timestamp) {
  const seconds = Math.max(0, Math.round((Date.now() - timestamp) / 1000));
  if (seconds < 10) return "just now";
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 36) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 14) return `${days}d ago`;
  return new Date(timestamp).toLocaleDateString();
}

function markDirty() {
  if (!editor.project) return;
  dirty = true;
  saveLabel = "Saving";
  paintStatus();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    void flush();
  }, 350);
}

async function flush() {
  if (!dirty || !editor.project) return;
  dirty = false;
  try {
    await saveProject(editor.project);
  } catch {
    dirty = true;
    saveLabel = "Not saved";
    paintStatus();
    toast("Could not save on this device");
    return;
  }
  if (dirty) {
    await flush();
    return;
  }
  saveLabel = "Saved";
  paintStatus();
}

async function show(next, { replace = false, historyMode = "push" } = {}) {
  if (screen === "editor" && next !== "editor") {
    playing = false;
    updatePlayButton();
    editor.settle();
    clearTimeout(saveTimer);
    await flush();
  }
  screen = next;
  for (const node of document.querySelectorAll(".screen")) {
    node.hidden = node.id !== `screen-${next}`;
  }
  const project = editor.project;
  document.title = next === "editor" && project ? `${project.name} · Spritewell` : "Spritewell";
  if (historyMode === "skip") return;
  const state = { screen: next };
  if (replace) history.replaceState(state, "");
  else history.pushState(state, "");
}

function paintThumb(canvas, frame, width, height, max) {
  canvas.width = width;
  canvas.height = height;
  canvas.getContext("2d").putImageData(new ImageData(frame, width, height), 0, 0);
  const scale = max / Math.max(width, height);
  canvas.style.width = `${Math.max(1, Math.round(width * scale))}px`;
  canvas.style.height = `${Math.max(1, Math.round(height * scale))}px`;
}

async function renderHome() {
  const list = $("#project-list");
  let projects = [];
  try {
    projects = await listProjects();
  } catch {
    list.replaceChildren(el("p", { class: "empty", text: "Could not read saved sprites on this device." }));
    return;
  }
  if (!projects.length) {
    list.replaceChildren(el("p", { class: "empty", text: "No sprites yet. New ones stay on this device." }));
    return;
  }
  list.replaceChildren();
  for (const project of projects) {
    const thumb = el("canvas");
    paintThumb(thumb, project.frames[0], project.width, project.height, 56);
    const count = project.frames.length === 1 ? "1 frame" : `${project.frames.length} frames`;
    list.append(el("article", { class: "project" }, [
      el("div", { class: "thumb-wrap" }, [thumb]),
      el("div", { class: "project-meta" }, [
        el("h3", { text: project.name }),
        el("p", { text: `${project.width}×${project.height} · ${count} · ${age(project.updatedAt)}` }),
      ]),
      el("div", { class: "project-actions" }, [
        el("button", { type: "button", class: "primary", text: "Open", onclick: () => openProject(project) }),
        el("button", { type: "button", text: "Rename", onclick: () => renameProject(project) }),
        el("button", { type: "button", text: "Delete", onclick: () => removeProject(project) }),
      ]),
    ]));
  }
}

async function openProject(project, { replace = false, save = false } = {}) {
  playing = false;
  playIndex = project.active || 0;
  playAcc = 0;
  frameSig = "";
  await show("editor", { replace });
  editor.setProject(project);
  editor.fit();
  refreshAll();
  if (save) markDirty();
}

async function renameProject(project) {
  const name = await askText("Rename sprite", project.name);
  if (!name || name === project.name) return;
  project.name = name;
  try {
    await saveProject(project);
  } catch {
    toast("Could not rename that sprite");
    return;
  }
  await renderHome();
}

async function removeProject(project) {
  const yes = await confirmSheet(`Delete “${project.name}”?`, "It is removed from this device.");
  if (!yes) return;
  try {
    await deleteProject(project.id);
  } catch {
    toast("Could not delete that sprite");
    return;
  }
  await renderHome();
}

function syncTemplates() {
  const width = $("#new-width").value;
  const height = $("#new-height").value;
  for (const button of document.querySelectorAll(".template")) {
    const on = button.dataset.w === String(width) && button.dataset.h === String(height);
    button.setAttribute("aria-pressed", on ? "true" : "false");
  }
}

function toolLabel() {
  const names = {
    pencil: "Pencil",
    eraser: "Eraser",
    fill: "Fill",
    picker: "Pick",
  };
  return names[editor.tool] || "Pencil";
}

function paintStatus() {
  const project = editor.project;
  const node = $("#status");
  if (!project || screen !== "editor") return;
  const frame = `${project.active + 1}/${project.frames.length}`;
  node.textContent = `${toolLabel()} · ${project.width}×${project.height} · frame ${frame} · ${saveLabel}`;
  const headerLabel = $("#header-label");
  if (headerLabel) headerLabel.textContent = project.name;
}

function paintRecents() {
  const project = editor.project;
  const row = $("#recent-row");
  if (!project || !row) return;
  const add = el("button", { type: "button", id: "add-color", "aria-label": "Add color", text: "+" });
  add.addEventListener("click", () => { void openColorMenu(); });
  const swatches = project.recent.slice(0, 5).map((color, index) => {
    const button = el("button", {
      type: "button",
      class: index === 0 ? "recent-swatch is-active" : "recent-swatch",
      "aria-label": index === 0 ? `Active color ${color}` : `Recent color ${color}`,
    });
    button.style.background = color;
    button.dataset.color = color;
    bindPress(button, {
      onTap: () => editor.setDrawingColor(color),
      onLong: () => { void saveColor(color); },
    });
    return button;
  });
  row.replaceChildren(add, ...swatches);
}

function refreshTools() {
  const project = editor.project;
  if (!project) return;
  for (const button of document.querySelectorAll("[data-tool]")) {
    button.setAttribute("aria-pressed", button.dataset.tool === editor.tool ? "true" : "false");
  }
  $("#undo").disabled = !editor.canUndo;
  $("#redo").disabled = !editor.canRedo;
}

function refreshPalette() {
  paintRecents();
}

function markPlayhead() {
  const buttons = $("#frame-strip").querySelectorAll(".thumb");
  buttons.forEach((button, index) => {
    button.classList.toggle("playhead", playing && index === playIndex);
  });
}

function buildFrameStrip() {
  const project = editor.project;
  const strip = $("#frame-strip");
  const left = strip.scrollLeft;
  strip.replaceChildren();
  project.frames.forEach((frame, index) => {
    const button = el("button", {
      type: "button",
      class: "thumb",
      "aria-label": `Frame ${index + 1}`,
      "aria-pressed": index === project.active ? "true" : "false",
      onclick: () => editor.selectFrame(index),
    });
    const canvas = el("canvas");
    paintThumb(canvas, frame, project.width, project.height, 32);
    button.append(canvas, el("span", { text: String(index + 1) }));
    strip.append(button);
  });
  strip.scrollLeft = left;
  markPlayhead();
  strip.querySelector('[aria-pressed="true"]')?.scrollIntoView({ inline: "nearest", block: "nearest" });
}

function paintActiveThumb() {
  const project = editor.project;
  const canvas = $("#frame-strip").querySelector('[aria-pressed="true"] canvas');
  if (!canvas) return;
  paintThumb(canvas, project.frames[project.active], project.width, project.height, 32);
}

function refreshFrames() {
  const project = editor.project;
  const sig = `${project.width}x${project.height}:${project.frames.length}:${project.active}`;
  if (sig !== frameSig) {
    frameSig = sig;
    buildFrameStrip();
  } else {
    paintActiveThumb();
    markPlayhead();
  }
  $("#frame-earlier").disabled = project.active === 0;
  $("#frame-later").disabled = project.active === project.frames.length - 1;
  $("#frame-add").disabled = project.frames.length >= MAX_FRAMES;
  $("#frame-copy").disabled = project.frames.length >= MAX_FRAMES;
  $("#frame-del").disabled = project.frames.length <= 1;
}

function syncPreviewControls() {
  const project = editor.project;
  $("#fps").value = String(project.fps);
  $("#fps-value").textContent = String(project.fps);
  $("#onion").setAttribute("aria-pressed", project.onion ? "true" : "false");
  for (const button of document.querySelectorAll("[data-scale]")) {
    button.setAttribute("aria-pressed", Number(button.dataset.scale) === project.previewScale ? "true" : "false");
  }
  updatePlayButton();
}

function refreshAll() {
  const project = editor.project;
  if (!project) return;
  if (document.activeElement !== $("#sprite-name")) $("#sprite-name").value = project.name;
  refreshTools();
  refreshPalette();
  refreshFrames();
  syncPreviewControls();
  paintStatus();
  previewDirty = true;
  document.title = `${project.name} · Spritewell`;
}

function onEditorChange(type) {
  if (!editor.project) return;
  if (type === "live") {
    paintActiveThumb();
    paintRecents();
    previewDirty = true;
    return;
  }
  if (type === "empty") {
    paintRecents();
    toast("That pixel is empty");
    return;
  }
  if (type === "tool") {
    refreshTools();
    paintStatus();
    return;
  }
  refreshAll();
  markDirty();
}

function updatePlayButton() {
  const button = $("#play");
  button.textContent = playing ? "Pause" : "Play";
  button.setAttribute("aria-label", playing ? "Pause preview" : "Play preview");
  button.setAttribute("aria-pressed", playing ? "true" : "false");
}

function togglePlay() {
  if (!editor.project) return;
  playing = !playing;
  if (playing) {
    playIndex = editor.project.active;
    playAcc = 0;
    playStamp = 0;
  }
  updatePlayButton();
  markPlayhead();
  previewDirty = true;
}

function drawPreview(index) {
  const project = editor.project;
  const scale = project.previewScale;
  const canvas = $("#preview");
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  let cssW = project.width * scale;
  let cssH = project.height * scale;
  const cap = chromeState.previewOpen ? 140 : 72;
  const fit = cap / Math.max(cssW, cssH, 1);
  if (fit < 1) {
    cssW *= fit;
    cssH *= fit;
  }
  canvas.style.width = `${Math.max(1, Math.round(cssW))}px`;
  canvas.style.height = `${Math.max(1, Math.round(cssH))}px`;
  canvas.width = Math.max(1, Math.round(cssW * dpr));
  canvas.height = Math.max(1, Math.round(cssH * dpr));
  const context = canvas.getContext("2d");
  context.setTransform(dpr, 0, 0, dpr, 0, 0);
  context.imageSmoothingEnabled = false;
  context.clearRect(0, 0, cssW, cssH);
  const source = frameCanvas(project.frames[index], project.width, project.height, 1);
  context.imageSmoothingEnabled = false;
  context.drawImage(source, 0, 0, cssW, cssH);
}

function tick(now) {
  requestAnimationFrame(tick);
  const project = editor.project;
  if (screen !== "editor" || !project) {
    playStamp = now;
    return;
  }
  if (playing) {
    if (!playStamp) playStamp = now;
    playAcc += now - playStamp;
    playStamp = now;
    const step = 1000 / project.fps;
    let moved = false;
    while (playAcc >= step) {
      playAcc -= step;
      playIndex = (playIndex + 1) % project.frames.length;
      moved = true;
      if (playAcc > 2000) playAcc = 0;
    }
    if (moved) {
      previewDirty = true;
      markPlayhead();
    }
  } else {
    playStamp = now;
  }
  if (!previewDirty) return;
  previewDirty = false;
  drawPreview(playing ? playIndex : project.active);
}

function openModal({ title, heading = true, cancel = "Cancel", build }) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      modal.removeEventListener("close", onClose);
      modal.removeAttribute("aria-label");
      if (modal.open) modal.close();
      resolve(value);
    };
    // close() delivers its event on a later turn. A sheet opened immediately
    // after another one would otherwise be closed by the previous event.
    const onClose = () => {
      if (modal.open) return;
      finish(null);
    };
    const body = el("div", { class: "sheet-body stack" });
    const form = el("form", { class: "sheet", onsubmit: (event) => event.preventDefault() }, [
      heading && title ? el("h2", { text: title }) : null,
      body,
    ]);
    if (!heading && title) modal.setAttribute("aria-label", title);
    build(body, finish);
    if (cancel) {
      form.append(el("button", { type: "button", class: "ghost", text: cancel, onclick: () => finish(null) }));
    }
    modal.replaceChildren(form);
    modal.addEventListener("close", onClose);
    modal.showModal();
  });
}

function confirmSheet(title, message) {
  return openModal({
    title,
    cancel: "Keep",
    build(body, finish) {
      body.append(
        el("p", { class: "hint", text: message }),
        el("button", { type: "button", class: "danger", text: "Delete", onclick: () => finish(true) }),
      );
    },
  });
}

function askText(title, value) {
  return openModal({
    title,
    build(body, finish) {
      const input = el("input", {
        type: "text",
        class: "text-input",
        value,
        maxlength: "40",
        autocomplete: "off",
        "aria-label": "Name",
      });
      body.append(
        input,
        el("button", {
          type: "button",
          class: "primary",
          text: "Save",
          onclick: () => finish(input.value.trim().slice(0, 40)),
        }),
      );
      queueMicrotask(() => {
        input.focus();
        input.select();
      });
    },
  });
}

async function persistSaved() {
  savedLoaded = true;
  try {
    await saveSavedColors(savedColors);
  } catch {
    toast("Could not store saved colors on this device");
  }
}

function ensureSaved() {
  if (savedLoaded) return Promise.resolve(savedColors);
  if (!savedLoad) {
    savedLoad = loadSavedColors().then((colors) => {
      if (!savedLoaded) savedColors = colors;
      savedLoaded = true;
      return savedColors;
    }).catch(() => {
      savedLoaded = true;
      return savedColors;
    });
  }
  return savedLoad;
}

function flashSaved(hex) {
  const node = document.querySelector(`#saved-grid [data-color="${hex}"]`);
  if (!node) return;
  node.classList.remove("is-flash");
  void node.offsetWidth;
  node.classList.add("is-flash");
}

async function saveColor(hex) {
  const color = parseHexColor(hex);
  if (!color) return;
  const existing = savedColors.indexOf(color);
  if (existing >= 0) {
    const grid = $("#saved-grid");
    if (grid && grid.hidden) {
      grid.hidden = false;
      $("#saved-toggle")?.setAttribute("aria-expanded", "true");
    }
    flashSaved(color);
    const recent = document.querySelector(`#recent-row [data-color="${color}"]`);
    if (recent) {
      recent.classList.remove("is-flash");
      void recent.offsetWidth;
      recent.classList.add("is-flash");
    }
    return;
  }
  savedColors.unshift(color);
  await persistSaved();
  renderSavedGrid();
  toast("Saved");
}

function renderSavedGrid(grid = $("#saved-grid")) {
  if (!grid) return;
  grid.replaceChildren();
  savedColors.forEach((color, index) => {
    const button = el("button", {
      type: "button",
      "aria-label": `Saved color ${color}`,
      "data-color": color,
    });
    button.style.background = color;
    bindPress(button, {
      onTap: () => {
        const current = savedColors.indexOf(color);
        if (current > 0) {
          savedColors.splice(current, 1);
          savedColors.unshift(color);
          void persistSaved();
          renderSavedGrid();
        }
        editor.setDrawingColor(color);
      },
      onLong: () => promptSavedDelete(index),
    });
    grid.append(button);
  });
}

async function openColorMenu() {
  await ensureSaved();
  const project = editor.project;
  if (!project) return Promise.resolve();
  const start = rgbToHsv(...hexToRgba(project.color).slice(0, 3));
  const hsv = { h: start.h, s: start.s, v: start.v };
  let gestureBase = null;
  let baselineColor = project.color;
  return openModal({
    title: "Color",
    heading: false,
    cancel: null,
    build(body, finish) {
      const wheel = el("canvas", { id: "color-wheel", width: "280", height: "280" });
      const slider = el("input", {
        id: "color-value",
        type: "range",
        min: "0",
        max: "100",
        step: "1",
        value: String(Math.round(hsv.v * 100)),
        "aria-label": "Brightness",
      });
      const hex = el("input", {
        type: "text",
        class: "text-input",
        value: project.color,
        maxlength: "7",
        autocapitalize: "off",
        spellcheck: "false",
        "aria-label": "Hex color",
      });
      const grid = el("div", { id: "saved-grid", class: "saved-grid", hidden: true });
      const deleteBar = el("div", { id: "saved-delete", class: "saved-delete", hidden: true });
      const restoreSaved = () => {
        if (!undoSaved) return;
        savedColors.splice(undoSaved.index, 0, undoSaved.color);
        undoSaved = null;
        deleteBar.hidden = true;
        void persistSaved();
        renderSavedGrid();
      };
      promptSavedDelete = (index) => {
        deleteBar.hidden = false;
        deleteBar.replaceChildren(el("button", {
          type: "button",
          class: "danger",
          text: "Delete",
          onclick: () => {
            const removed = savedColors[index];
            if (!removed) return;
            savedColors.splice(index, 1);
            undoSaved = { color: removed, index };
            void persistSaved();
            renderSavedGrid();
            deleteBar.replaceChildren(
              el("span", { text: "Deleted" }),
              el("button", { type: "button", text: "Undo", onclick: restoreSaved }),
            );
            toast("Deleted,", { label: "Undo", run: restoreSaved });
          },
        }));
      };
      const savedToggle = el("button", {
        type: "button",
        text: "Saved colors",
        "aria-expanded": "false",
        onclick: () => {
          const open = grid.hidden;
          grid.hidden = !open;
          savedToggle.setAttribute("aria-expanded", open ? "true" : "false");
          if (!open) deleteBar.hidden = true;
        },
      });

      function currentHex() {
        return rgbaToHex(...hsvToRgb(hsv.h, hsv.s, hsv.v));
      }

      function paintWheel() {
        const size = wheel.width;
        const context = wheel.getContext("2d");
        const image = context.createImageData(size, size);
        const center = (size - 1) / 2;
        const radius = size / 2 - 2;
        const pixels = image.data;
        for (let y = 0; y < size; y += 1) {
          for (let x = 0; x < size; x += 1) {
            const dx = x - center;
            const dy = y - center;
            const dist = Math.hypot(dx, dy);
            const index = (y * size + x) * 4;
            if (dist > radius) {
              pixels[index + 3] = 0;
              continue;
            }
            let hue = (Math.atan2(dy, dx) * 180) / Math.PI;
            if (hue < 0) hue += 360;
            const [r, g, b] = hsvToRgb(hue, dist / radius, hsv.v);
            pixels[index] = r;
            pixels[index + 1] = g;
            pixels[index + 2] = b;
            pixels[index + 3] = 255;
          }
        }
        context.putImageData(image, 0, 0);
        const markerX = center + Math.cos((hsv.h * Math.PI) / 180) * hsv.s * radius;
        const markerY = center + Math.sin((hsv.h * Math.PI) / 180) * hsv.s * radius;
        context.beginPath();
        context.arc(markerX, markerY, 8, 0, Math.PI * 2);
        context.strokeStyle = "#fff8ea";
        context.lineWidth = 3;
        context.stroke();
        context.beginPath();
        context.arc(markerX, markerY, 8, 0, Math.PI * 2);
        context.strokeStyle = "#1c140f";
        context.lineWidth = 1.5;
        context.stroke();
      }

      const chipNew = el("span");
      const chipOld = el("span");
      const loupe = el("div", { id: "color-loupe", hidden: true });

      function paintSlider() {
        const bright = rgbaToHex(...hsvToRgb(hsv.h, hsv.s, 1));
        slider.style.setProperty("--track", `linear-gradient(90deg, #000000, ${bright})`);
      }

      function paintCompare() {
        chipNew.style.background = currentHex();
        chipOld.style.background = baselineColor;
      }

      function showLoupe(event) {
        const box = modal.getBoundingClientRect();
        loupe.hidden = false;
        loupe.style.background = currentHex();
        loupe.style.left = `${event.clientX - box.left}px`;
        loupe.style.top = `${event.clientY - box.top}px`;
      }

      function hideLoupe() {
        loupe.hidden = true;
      }

      function applyLive(color, from) {
        const parsed = parseHexColor(color);
        if (!parsed) return;
        if (!gestureBase) gestureBase = editor.project.recent.slice();
        if (from !== "hex") hex.value = parsed;
        if (from === "hex") {
          const [r, g, b] = hexToRgba(parsed);
          const next = rgbToHsv(r, g, b);
          hsv.h = next.h;
          hsv.s = next.s;
          hsv.v = next.v;
        }
        if (from !== "slider") slider.value = String(Math.round(hsv.v * 100));
        paintWheel();
        paintSlider();
        paintCompare();
        editor.previewDrawingColor(parsed, gestureBase || editor.project.recent);
      }

      function colorAt(event) {
        const rect = wheel.getBoundingClientRect();
        const x = ((event.clientX - rect.left) / rect.width) * wheel.width;
        const y = ((event.clientY - rect.top) / rect.height) * wheel.height;
        const center = (wheel.width - 1) / 2;
        const radius = wheel.width / 2 - 2;
        const dx = x - center;
        const dy = y - center;
        let hue = (Math.atan2(dy, dx) * 180) / Math.PI;
        if (hue < 0) hue += 360;
        hsv.h = hue;
        hsv.s = Math.min(1, Math.hypot(dx, dy) / radius);
        applyLive(currentHex(), "wheel");
        showLoupe(event);
      }

      wheel.addEventListener("pointerdown", (event) => {
        event.preventDefault();
        baselineColor = editor.project.color;
        gestureBase = editor.project.recent.slice();
        wheel.setPointerCapture?.(event.pointerId);
        colorAt(event);
      }, { passive: false });
      wheel.addEventListener("pointermove", (event) => {
        if (!gestureBase || event.buttons === 0) return;
        colorAt(event);
      });
      const endGesture = () => {
        hideLoupe();
        if (!gestureBase) return;
        gestureBase = null;
        editor.commitColor();
      };
      wheel.addEventListener("pointerup", endGesture);
      wheel.addEventListener("pointercancel", endGesture);
      wheel.addEventListener("contextmenu", (event) => event.preventDefault());

      slider.addEventListener("pointerdown", () => {
        baselineColor = editor.project.color;
        gestureBase = editor.project.recent.slice();
      });
      slider.addEventListener("input", () => {
        hsv.v = Number(slider.value) / 100;
        applyLive(currentHex(), "slider");
      });
      slider.addEventListener("pointerup", endGesture);
      slider.addEventListener("change", endGesture);

      hex.addEventListener("input", () => {
        const parsed = parseHexColor(hex.value);
        if (!parsed) return;
        baselineColor = editor.project.color;
        gestureBase = editor.project.recent.slice();
        const [r, g, b] = hexToRgba(parsed);
        const next = rgbToHsv(r, g, b);
        hsv.h = next.h;
        hsv.s = next.s;
        hsv.v = next.v;
        applyLive(parsed, "hex");
        gestureBase = null;
        editor.commitColor();
      });

      body.append(
        el("div", { class: "wheel-wrap" }, [wheel]),
        el("div", { class: "compare-chip", role: "img", "aria-label": "New color on top, current color below" }, [chipNew, chipOld]),
        el("label", { class: "brightness", text: "Brightness" }, [slider]),
        hex,
        el("button", { type: "button", class: "ghost", text: "Done", onclick: () => finish(null) }),
        el("button", {
          type: "button",
          class: "primary",
          text: "Save current color",
          onclick: () => { void saveColor(editor.project.color); },
        }),
        savedToggle,
        grid,
        deleteBar,
        el("p", { class: "hint", text: "Saved colors are shared by every sprite on this device." }),
        el("button", {
          type: "button",
          text: "Import to Saved colors",
          onclick: () => { $("#pal-file").click(); },
        }),
        el("button", {
          type: "button",
          text: "Export Saved colors (.hex)",
          onclick: () => { void exportSaved("hex"); },
        }),
        el("button", {
          type: "button",
          text: "Export Saved colors (GPL)",
          onclick: () => { void exportSaved("gpl"); },
        }),
      );
      paintWheel();
      paintSlider();
      paintCompare();
      renderSavedGrid(grid);
      queueMicrotask(() => modal.append(loupe));
    },
  });
}

async function exportSaved(ext) {
  const text = ext === "gpl" ? toGpl(savedColors, "Saved colors") : toHexFile(savedColors);
  const filename = paletteFilename(editor.project, ext);
  const result = await shareText(text, filename);
  if (result !== "aborted") toast(result === "shared" ? `Shared ${filename}` : `Saved ${filename}`);
}

async function openExport() {
  const project = editor.project;
  let scale = 1;
  let frameBlob = null;
  let sheetBlob = null;
  let token = 0;
  await openModal({
    title: "Export PNG",
    build(body, finish) {
      const frameName = el("p", { class: "filename" });
      const sheetName = el("p", { class: "filename" });
      const hint = el("p", { class: "hint" });
      const frameButton = el("button", { type: "button", class: "primary", text: "Save this frame", disabled: true });
      const sheetButton = el("button", { type: "button", class: "primary", text: "Save sprite sheet", disabled: true });
      const scaleButtons = [1, 2, 3, 4].map((value) => el("button", {
        type: "button",
        text: `${value}×`,
        "aria-pressed": value === scale ? "true" : "false",
        onclick() {
          scale = value;
          for (const button of scaleButtons) {
            button.setAttribute("aria-pressed", button === this ? "true" : "false");
          }
          void rebuild();
        },
      }));

      async function rebuild() {
        const current = ++token;
        frameButton.disabled = true;
        sheetButton.disabled = true;
        frameName.textContent = frameFilename(project, project.active, scale);
        sheetName.textContent = sheetFilename(project, scale);
        const width = project.width * scale;
        const height = project.height * scale;
        const count = project.frames.length;
        const noun = count === 1 ? "frame" : "frames";
        hint.textContent = scale === 1
          ? `${count} ${noun} of ${project.width}×${project.height}, in a row, no padding. In Godot set Hframes to ${count}.`
          : `Each frame is ${width}×${height} pixels at ${scale}×. Nearest neighbor, no padding. Set Hframes to ${count}.`;
        const frame = await canvasToBlob(frameCanvas(project.frames[project.active], project.width, project.height, scale));
        const sheet = await canvasToBlob(sheetCanvas(project.frames, project.width, project.height, scale));
        if (current !== token) return;
        frameBlob = frame;
        sheetBlob = sheet;
        frameButton.disabled = false;
        sheetButton.disabled = false;
      }

      const share = (kind) => {
        const blob = kind === "frame" ? frameBlob : sheetBlob;
        if (!blob) return;
        const name = kind === "frame"
          ? frameFilename(project, project.active, scale)
          : sheetFilename(project, scale);
        finish("saved");
        void shareOrDownload(blob, name).then((result) => {
          if (result === "aborted") return;
          toast(result === "shared" ? `Shared ${name}` : `Saved ${name}`);
        });
      };
      frameButton.addEventListener("click", () => share("frame"));
      sheetButton.addEventListener("click", () => share("sheet"));

      body.append(
        el("p", { class: "hint", text: "Scale" }),
        el("div", { class: "scales", role: "group", "aria-label": "Export scale" }, scaleButtons),
        frameName,
        frameButton,
        sheetName,
        sheetButton,
        hint,
      );
      void rebuild();
    },
  });
}

function openImport(image) {
  const project = editor.project;
  let startW = project.width;
  let startH = project.height;
  if (image.width % startW !== 0 || image.height % startH !== 0) {
    if (image.width <= MAX_EDGE && image.height <= MAX_EDGE) {
      startW = image.width;
      startH = image.height;
    }
  }
  return openModal({
    title: "Import PNG",
    build(body, finish) {
      const width = el("input", { type: "number", min: "1", max: String(image.width), value: String(startW), inputmode: "numeric", "aria-label": "Frame width" });
      const height = el("input", { type: "number", min: "1", max: String(image.height), value: String(startH), inputmode: "numeric", "aria-label": "Frame height" });
      const info = el("p", { class: "hint" });
      const actions = el("div", { class: "stack" });
      const render = () => {
        const frameW = clamp(Math.round(Number(width.value)), 1, image.width);
        const frameH = clamp(Math.round(Number(height.value)), 1, image.height);
        const frames = frameW <= MAX_EDGE && frameH <= MAX_EDGE ? framesFromSheet(image, frameW, frameH) : null;
        const same = frameW === project.width && frameH === project.height;
        actions.replaceChildren();
        if (!frames) {
          const tooBig = frameW > MAX_EDGE || frameH > MAX_EDGE;
          const tooMany = image.width % frameW === 0 && image.height % frameH === 0;
          info.textContent = tooBig
            ? "Frame size can be at most 256."
            : tooMany
              ? "That slice is more than 128 frames."
              : "That frame size does not divide the image.";
        } else if (same && frames.length === 1) {
          info.textContent = `Matches this frame, ${frameW}×${frameH}.`;
          actions.append(actionButton("Replace this frame", () => finish({ type: "place" })));
          actions.append(actionButton("Add as a new frame", () => finish({ type: "append", frames })));
        } else if (same) {
          const cols = image.width / frameW;
          const rows = image.height / frameH;
          info.textContent = rows > 1
            ? `${frames.length} frames of ${frameW}×${frameH}, ${cols} across and ${rows} down.`
            : `${frames.length} frames of ${frameW}×${frameH}, left to right.`;
          actions.append(actionButton(`Replace with ${frames.length} frames`, () => finish({ type: "replace", frames })));
          actions.append(actionButton(`Append ${frames.length} frames`, () => finish({ type: "append", frames })));
        } else {
          info.textContent = `${frames.length} frames of ${frameW}×${frameH}. The canvas will resize.`;
          actions.append(actionButton(`Resize to ${frameW}×${frameH}`, () => finish({
            type: "resize",
            width: frameW,
            height: frameH,
            frames,
          })));
        }
        if (image.width !== project.width || image.height !== project.height) {
          actions.append(actionButton("Fit whole image on this frame", () => finish({ type: "fit" })));
        }
      };
      width.addEventListener("input", render);
      height.addEventListener("input", render);
      body.append(
        el("p", { class: "hint", text: `${image.width}×${image.height} image. Slice it by frame size, or fit it onto the current frame.` }),
        el("div", { class: "custom-size" }, [
          el("label", { text: "Frame width" }, [width]),
          el("label", { text: "Frame height" }, [height]),
        ]),
        info,
        actions,
      );
      render();
    },
  });
}

function actionButton(text, onclick) {
  return el("button", { type: "button", class: "primary", text, onclick });
}

async function applyImport(image, choice) {
  if (!choice) return;
  const project = editor.project;
  if (choice.type === "place" || choice.type === "fit") {
    const data = placedFrame(image, project.width, project.height);
    if (!editor.placeOnFrame(data)) toast("That frame already matches");
    else toast("Placed on this frame");
  } else if (choice.type === "replace") {
    editor.replaceFrames(choice.frames);
    toast(`Imported ${choice.frames.length} frames`);
  } else if (choice.type === "append") {
    if (!editor.appendFrames(choice.frames)) toast("A sprite can hold 128 frames");
    else toast(`Added ${choice.frames.length} frames`);
  } else if (choice.type === "resize") {
    editor.resizeDocument(choice.width, choice.height, choice.frames);
    toast(`Canvas is ${choice.width}×${choice.height}`);
  }
}

function shareText(text, filename) {
  const blob = new Blob([text], { type: "text/plain" });
  return shareOrDownload(blob, filename);
}

function bind() {
  $("#go-new").addEventListener("click", () => show("new"));
  $("#new-back").addEventListener("click", () => history.back());
  $("#back").addEventListener("click", () => history.back());

  for (const button of document.querySelectorAll(".template")) {
    button.addEventListener("click", () => {
      $("#new-width").value = button.dataset.w;
      $("#new-height").value = button.dataset.h;
      syncTemplates();
    });
  }
  $("#new-width").addEventListener("input", syncTemplates);
  $("#new-height").addEventListener("input", syncTemplates);

  $("#create-sprite").addEventListener("click", async () => {
    const width = Number($("#new-width").value);
    const height = Number($("#new-height").value);
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > MAX_EDGE || height > MAX_EDGE) {
      toast("Use a width and height from 1 to 256");
      return;
    }
    const name = $("#new-name").value.trim().slice(0, 40) || "sprite";
    const project = createProject({ name, width, height });
    await openProject(project, { replace: true, save: true });
  });

  const nameInput = $("#sprite-name");
  nameInput.addEventListener("input", () => {
    if (!editor.project) return;
    editor.project.name = nameInput.value;
    markDirty();
  });
  nameInput.addEventListener("change", () => {
    if (!editor.project) return;
    const name = nameInput.value.trim().slice(0, 40) || "sprite";
    nameInput.value = name;
    editor.project.name = name;
    markDirty();
    paintStatus();
  });

  $("#more").addEventListener("click", async () => {
    const project = editor.project;
    const action = await openModal({
      title: project?.name || "Sprite",
      build(body, finish) {
        const item = (text, id) => el("button", { type: "button", text, onclick: () => finish(id) });
        const fileItem = (text, inputId) => el("button", {
          type: "button",
          text,
          onclick: () => {
            // Open the picker in this tap, then close the sheet on the next turn
            // so the dialog does not swallow the file chooser.
            $(`#${inputId}`).click();
            setTimeout(() => finish(null), 0);
          },
        });
        body.append(
          item("Export PNG", "export"),
          fileItem("Import PNG", "png-file"),
          item("All sprites", "home"),
        );
      },
    });
    if (!action || !editor.project) return;
    if (action === "export") await openExport();
    else if (action === "home") history.back();
  });

  $("#png-file").addEventListener("change", async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !editor.project) return;
    let image;
    try {
      image = await readImageFile(file);
    } catch {
      toast("Could not read that image");
      return;
    }
    const choice = await openImport(image);
    await applyImport(image, choice);
  });

  $("#pal-file").addEventListener("change", async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !editor.project) return;
    const text = await file.text();
    const colors = parsePaletteFile(text, file.name);
    if (!colors.length) {
      toast("No colors found in that file");
      return;
    }
    for (const color of [...colors].reverse()) {
      if (!savedColors.includes(color)) savedColors.unshift(color);
    }
    await persistSaved();
    const grid = $("#saved-grid");
    if (grid) {
      grid.hidden = false;
      renderSavedGrid();
    }
    toast(`Imported ${colors.length} colors`);
  });

  for (const button of document.querySelectorAll("[data-tool]")) {
    button.addEventListener("click", () => editor.setTool(button.dataset.tool));
  }
  $("#undo").addEventListener("click", () => editor.undo());
  $("#redo").addEventListener("click", () => editor.redo());
  $("#fit").addEventListener("click", () => editor.fit());
  $("#onion").addEventListener("click", () => editor.toggleOnion());
  $("#play").addEventListener("click", togglePlay);
  $("#preview-toggle").addEventListener("click", () => {
    chromeState.previewOpen = !chromeState.previewOpen;
    saveChrome();
    applyChrome();
  });
  for (const button of document.querySelectorAll("[data-fold]")) {
    button.addEventListener("click", () => {
      const field = `${button.dataset.fold}Collapsed`;
      chromeState[field] = !chromeState[field];
      saveChrome();
      applyChrome();
    });
  }

  $("#fps").addEventListener("input", () => {
    if (!editor.project) return;
    const value = clamp(Number($("#fps").value), 1, 24);
    editor.project.fps = value;
    $("#fps-value").textContent = String(value);
    markDirty();
  });
  for (const button of document.querySelectorAll("[data-scale]")) {
    button.addEventListener("click", () => {
      if (!editor.project) return;
      editor.project.previewScale = Number(button.dataset.scale);
      syncPreviewControls();
      previewDirty = true;
      markDirty();
    });
  }

  $("#frame-add").addEventListener("click", () => {
    if (!editor.addFrame()) toast("A sprite can hold 128 frames");
  });
  $("#frame-copy").addEventListener("click", () => {
    if (!editor.duplicateFrame()) toast("A sprite can hold 128 frames");
  });
  $("#frame-del").addEventListener("click", () => editor.deleteFrame());
  $("#frame-earlier").addEventListener("click", () => editor.moveFrame(-1));
  $("#frame-later").addEventListener("click", () => editor.moveFrame(1));

  window.addEventListener("keydown", (event) => {
    if (screen !== "editor" || modal.open) return;
    if (event.target?.closest?.("input, textarea, button, a, select")) return;
    const key = event.key.toLowerCase();
    if ((event.ctrlKey || event.metaKey) && key === "z") {
      event.preventDefault();
      if (event.shiftKey) editor.redo();
      else editor.undo();
      return;
    }
    if ((event.ctrlKey || event.metaKey) && key === "y") {
      event.preventDefault();
      editor.redo();
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const tools = { b: "pencil", e: "eraser", f: "fill", i: "picker" };
    if (tools[key]) editor.setTool(tools[key]);
    else if (key === "[") editor.selectFrame(editor.project.active - 1);
    else if (key === "]") editor.selectFrame(editor.project.active + 1);
    else if (event.key === " ") {
      event.preventDefault();
      togglePlay();
    }
  });

  window.addEventListener("popstate", (event) => {
    const next = event.state?.screen || "home";
    void show(next, { historyMode: "skip" }).then(() => {
      if (next === "home") return renderHome();
      return undefined;
    });
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") void flush();
  });
  window.addEventListener("pagehide", () => {
    void flush();
  });
  document.addEventListener("contextmenu", (event) => {
    if (event.target.closest("input, textarea")) return;
    event.preventDefault();
  });
  modal.addEventListener("click", (event) => {
    if (event.target === modal) modal.close();
  });

  new ResizeObserver(() => editor.resize()).observe($("#stage"));
}

async function boot() {
  history.replaceState({ screen: "home" }, "");
  loadChrome();
  applyChrome();
  void ensureSaved();
  syncViewport();
  window.visualViewport?.addEventListener("resize", syncViewport);
  window.visualViewport?.addEventListener("scroll", syncViewport);
  window.addEventListener("resize", syncViewport);
  bind();
  requestAnimationFrame(tick);
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./sw.js", { scope: "./", updateViaCache: "none" }).catch(() => {});
  }
  if (new URLSearchParams(location.search).has("debug")) {
    window.__spritewell = {
      editor,
      flush,
      get playing() { return playing; },
      get saved() { return savedColors.slice(); },
    };
  }
  await renderHome();
}

void boot();
