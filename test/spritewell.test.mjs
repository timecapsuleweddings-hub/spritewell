import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { createHistory } from "../js/history.js";
import { parsePaletteFile, toGpl, toHexFile } from "../js/palette-file.js";
import { DEFAULT_RECENTS, frequentColors, promoteRecent } from "../js/colors.js";
import {
  floodFill,
  hexToRgba,
  linePoints,
  parseHexColor,
  rectPoints,
  scaleInto,
  setPixel,
  sliceSheet,
} from "../js/pixels.js";
import {
  createProject,
  fileStem,
  frameFilename,
  normalizeProject,
  sheetFilename,
} from "../js/project.js";

test("hex colors accept short and long forms", () => {
  assert.equal(parseHexColor("#e2a23a"), "#e2a23a");
  assert.equal(parseHexColor("ABC"), "#aabbcc");
  assert.equal(parseHexColor("nope"), null);
});

test("lines include both ends", () => {
  assert.deepEqual(linePoints(0, 0, 3, 0), [[0, 0], [1, 0], [2, 0], [3, 0]]);
  assert.deepEqual(linePoints(2, 2, 2, 2), [[2, 2]]);
  const diagonal = linePoints(0, 0, 2, 2);
  assert.deepEqual(diagonal[0], [0, 0]);
  assert.deepEqual(diagonal.at(-1), [2, 2]);
});

test("rectangles outline or fill", () => {
  const outline = rectPoints(0, 0, 2, 2, false);
  assert.equal(outline.length, 8);
  assert.equal(outline.some(([x, y]) => x === 1 && y === 1), false);
  assert.equal(rectPoints(0, 0, 2, 2, true).length, 9);
});

test("flood fill stays inside a wall", () => {
  const data = new Uint8ClampedArray(5 * 5 * 4);
  for (let y = 0; y < 5; y += 1) setPixel(data, 5, 5, 2, y, [0, 0, 0, 255]);
  const red = [200, 30, 30, 255];
  assert.equal(floodFill(data, 5, 5, 0, 0, red), true);
  assert.deepEqual([...data.slice(0, 4)], red);
  assert.equal(data[(0 * 5 + 4) * 4 + 3], 0);
  assert.equal(data[(0 * 5 + 2) * 4], 0);
  assert.equal(floodFill(data, 5, 5, 0, 0, red), false);
});

test("nearest-neighbor scale and sheet slicing", () => {
  const source = { width: 2, height: 1, data: new Uint8ClampedArray([1, 2, 3, 255, 4, 5, 6, 255]) };
  const scaled = scaleInto(source, 4, 2);
  assert.equal(scaled.length, 32);
  assert.equal(scaled[0], 1);
  assert.equal(scaled[4], 1);
  assert.equal(scaled[8], 4);

  const sheet = { width: 4, height: 2, data: new Uint8ClampedArray(4 * 2 * 4) };
  for (let i = 0; i < 8; i += 1) sheet.data[i] = 9;
  const frames = sliceSheet(sheet, 2, 2);
  assert.equal(frames.length, 2);
  assert.equal(frames[0][0], 9);
  assert.equal(frames[1][0], 0);
  assert.equal(sliceSheet(sheet, 3, 2), null);
});

test("palette files round-trip", () => {
  const colors = ["#1c140f", "#e2a23a", "#f6f0e6"];
  assert.deepEqual(parsePaletteFile(toHexFile(colors), "lantern.hex"), colors);
  assert.deepEqual(parsePaletteFile("# comment\n\nabc\n; skip\n"), ["#aabbcc"]);
  const gpl = toGpl(colors, "Lantern");
  assert.match(gpl, /^GIMP Palette/);
  assert.deepEqual(parsePaletteFile(gpl, "lantern.gpl"), colors);
  assert.deepEqual(parsePaletteFile("GIMP Palette\nName: x\n#\n  1   2   3\tink\n"), ["#010203"]);
});

test("filenames carry frame size and count", () => {
  const project = createProject({ name: "Walk Cycle!", width: 16, height: 32 });
  project.frames.push(project.frames[0].slice(), project.frames[0].slice(), project.frames[0].slice());
  assert.equal(fileStem(project.name), "walk_cycle");
  assert.equal(sheetFilename({ ...project, name: "walk" }, 1), "walk_16x32_4f.png");
  assert.equal(frameFilename({ ...project, name: "walk" }, 2, 1), "walk_16x32_f3.png");
  assert.equal(sheetFilename({ ...project, name: "walk" }, 2), "walk_32x64_4f.png");
});

test("recent colors move to the front without duplicates", () => {
  const start = ["#000000", "#ffffff", "#e23d28", "#3d8c3a", "#2f6fdb"];
  assert.deepEqual(promoteRecent(start, "#3d8c3a"), ["#3d8c3a", "#000000", "#ffffff", "#e23d28", "#2f6fdb"]);
  assert.equal(promoteRecent(start, "#112233").length, 5);
  assert.equal(promoteRecent(start, "#112233")[0], "#112233");
  assert.equal(promoteRecent(start, "#112233").includes("#2f6fdb"), false);
});

test("sprites without recents seed from opaque pixels", () => {
  const frame = new Uint8ClampedArray(2 * 2 * 4);
  frame.set([0, 0, 0, 0, 255, 0, 0, 255, 255, 0, 0, 255, 0, 0, 255, 255]);
  assert.deepEqual(frequentColors([frame]), ["#ff0000", "#0000ff"]);
  const seeded = normalizeProject({ width: 2, height: 2, frames: [frame], recent: [] });
  assert.equal(seeded.recent[0], "#ff0000");
  assert.equal(seeded.color, "#ff0000");
  assert.equal(seeded.recent.length, 5);
  const blank = normalizeProject({ width: 2, height: 2, frames: [new Uint8ClampedArray(16)] });
  assert.deepEqual(blank.recent, DEFAULT_RECENTS);
  assert.equal(blank.color, "#000000");
});

test("projects drop corrupt frames and clamp playback", () => {
  const project = normalizeProject({
    name: "  ",
    width: 2,
    height: 2,
    frames: [new Uint8ClampedArray(8), new Uint8ClampedArray(16)],
    fps: 99,
    previewScale: 3,
    active: 9,
  });
  assert.equal(project.name, "sprite");
  assert.equal(project.frames.length, 1);
  assert.equal(project.frames[0].length, 16);
  assert.equal(project.fps, 24);
  assert.equal(project.previewScale, 2);
  assert.equal(project.active, 0);
  assert.equal(hexToRgba(project.color)[3], 255);
});

test("the phone chrome is one tool row above a frames bar", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const editor = html.slice(html.indexOf('id="screen-editor"'), html.indexOf('id="toast"'));
  const tools = [...editor.matchAll(/data-tool="([^"]+)"/g)].map((match) => match[1]);
  assert.deepEqual(tools, ["pencil", "picker", "eraser", "fill"]);
  const fit = editor.indexOf('id="fit"');
  const undo = editor.indexOf('id="undo"');
  const redo = editor.indexOf('id="redo"');
  assert.ok(fit < undo && undo < redo);
  assert.ok(editor.indexOf('id="recent-row"') < editor.indexOf('class="tools"'));
  assert.ok(editor.indexOf('class="tools"') < editor.indexOf('id="panel-frames"'));
  assert.ok(editor.indexOf('id="frame-del"') < editor.indexOf('id="onion"'));
  assert.equal(editor.includes('data-fold="palette"'), false);
  assert.equal(editor.includes('data-fold="frames"'), false);
  assert.equal(editor.includes('id="focus"'), false);
  assert.equal(editor.includes('id="shape-fill"'), false);
  assert.equal(editor.includes(">Grid<"), false);
  const drawing = readFileSync(new URL("../js/editor.js", import.meta.url), "utf8");
  assert.equal(drawing.includes("toggleGrid"), false);
  assert.equal(drawing.includes("setFilled"), false);
  assert.equal(drawing.includes("rectPoints"), false);
  const main = readFileSync(new URL("../js/main.js", import.meta.url), "utf8");
  assert.match(main, /hsvToRgb\(hue, dist \/ radius, hsv\.v\)/);
  assert.match(main, /linear-gradient\(90deg, #000000/);
  assert.match(main, /id: "color-loupe"/);
  const menu = main.slice(main.indexOf("async function openColorMenu"), main.indexOf("async function exportSaved"));
  assert.match(menu, /heading: false/);
  assert.match(menu, /cancel: null/);
  const laidOut = menu.slice(menu.indexOf("body.append"));
  const order = ["wheel-wrap", "compare-chip", "brightness", 'text: "Done"', "Save current color", "Saved colors"];
  let at = 0;
  for (const part of order) {
    const next = laidOut.indexOf(part, at);
    assert.ok(next > at, part);
    at = next;
  }
});

test("undo and redo swap direction and clear the other stack", () => {
  const history = createHistory(2);
  history.push("a");
  history.push("b");
  history.push("c");
  assert.deepEqual(history.undo(), { entry: "c", dir: "before" });
  history.push("d");
  assert.equal(history.canRedo, false);
  assert.equal(history.undo().entry, "d");
  assert.equal(history.redo().entry, "d");
});
