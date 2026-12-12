// Pixel buffers are tightly packed RGBA, one byte per channel.
// Coordinates are sprite pixels, origin at the top left.

export const MAX_EDGE = 256;
export const MAX_FRAMES = 128;
export const MAX_COLORS = 256;

export function clamp(n, min, max) {
  return Math.min(max, Math.max(min, n));
}

export function blankFrame(width, height) {
  return new Uint8ClampedArray(width * height * 4);
}

export function parseHexColor(input) {
  if (typeof input !== "string") return null;
  let hex = input.trim();
  if (hex.startsWith("#")) hex = hex.slice(1);
  if (hex.length === 3) {
    hex = hex.split("").map((ch) => ch + ch).join("");
  }
  if (!/^[0-9a-fA-F]{6}$/.test(hex)) return null;
  return `#${hex.toLowerCase()}`;
}

export function hexToRgba(hex) {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 255];
}

export function rgbaToHex(r, g, b) {
  const byte = (v) => clamp(v, 0, 255).toString(16).padStart(2, "0");
  return `#${byte(r)}${byte(g)}${byte(b)}`;
}

export function setPixel(data, width, height, x, y, rgba) {
  if (x < 0 || y < 0 || x >= width || y >= height) return false;
  const i = (y * width + x) * 4;
  const [r, g, b, a] = rgba;
  if (data[i] === r && data[i + 1] === g && data[i + 2] === b && data[i + 3] === a) {
    return false;
  }
  data[i] = r;
  data[i + 1] = g;
  data[i + 2] = b;
  data[i + 3] = a;
  return true;
}

export function getPixel(data, width, height, x, y) {
  if (x < 0 || y < 0 || x >= width || y >= height) return null;
  const i = (y * width + x) * 4;
  return [data[i], data[i + 1], data[i + 2], data[i + 3]];
}

// Tight box around opaque pixels inside rect, or null when the rect is empty.
export function opaqueBounds(data, width, height, rect) {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  const x0 = Math.max(0, rect.x);
  const y0 = Math.max(0, rect.y);
  const x1 = Math.min(width, rect.x + rect.w);
  const y1 = Math.min(height, rect.y + rect.h);
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      if (data[(y * width + x) * 4 + 3] === 0) continue;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < 0) return null;
  return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

// Lift opaque pixels and stamp them at dx/dy. Transparent cells stay out of the move,
// and cells that leave the frame are dropped.
export function moveSelection(data, width, height, rect, dx, dy) {
  const out = new Uint8ClampedArray(data);
  const x0 = rect.x;
  const y0 = rect.y;
  const x1 = rect.x + rect.w;
  const y1 = rect.y + rect.h;
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      if (x < 0 || y < 0 || x >= width || y >= height) continue;
      const s = (y * width + x) * 4;
      if (data[s + 3] === 0) continue;
      out[s] = 0;
      out[s + 1] = 0;
      out[s + 2] = 0;
      out[s + 3] = 0;
    }
  }
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      if (x < 0 || y < 0 || x >= width || y >= height) continue;
      const s = (y * width + x) * 4;
      if (data[s + 3] === 0) continue;
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      const d = (ny * width + nx) * 4;
      out[d] = data[s];
      out[d + 1] = data[s + 1];
      out[d + 2] = data[s + 2];
      out[d + 3] = data[s + 3];
    }
  }
  return out;
}

export function samePixels(a, b) {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

// Bresenham, inclusive of both ends.
export function linePoints(x0, y0, x1, y1) {
  const points = [];
  let x = x0;
  let y = y0;
  const dx = Math.abs(x1 - x0);
  const dy = Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx - dy;
  for (;;) {
    points.push([x, y]);
    if (x === x1 && y === y1) break;
    const e2 = 2 * err;
    if (e2 > -dy) {
      err -= dy;
      x += sx;
    }
    if (e2 < dx) {
      err += dx;
      y += sy;
    }
  }
  return points;
}

export function rectPoints(x0, y0, x1, y1, filled) {
  const left = Math.min(x0, x1);
  const right = Math.max(x0, x1);
  const top = Math.min(y0, y1);
  const bottom = Math.max(y0, y1);
  const points = [];
  for (let y = top; y <= bottom; y += 1) {
    for (let x = left; x <= right; x += 1) {
      if (filled || y === top || y === bottom || x === left || x === right) {
        points.push([x, y]);
      }
    }
  }
  return points;
}

// 4-connected flood fill. Returns true when any pixel changes.
export function floodFill(data, width, height, x, y, rgba) {
  if (x < 0 || y < 0 || x >= width || y >= height) return false;
  const start = y * width + x;
  const si = start * 4;
  const tr = data[si];
  const tg = data[si + 1];
  const tb = data[si + 2];
  const ta = data[si + 3];
  const [r, g, b, a] = rgba;
  if (tr === r && tg === g && tb === b && ta === a) return false;

  const seen = new Uint8Array(width * height);
  const stack = [start];
  seen[start] = 1;
  let changed = false;

  while (stack.length) {
    const p = stack.pop();
    const i = p * 4;
    if (data[i] !== tr || data[i + 1] !== tg || data[i + 2] !== tb || data[i + 3] !== ta) {
      continue;
    }
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = a;
    changed = true;
    const px = p % width;
    const py = (p - px) / width;
    if (px + 1 < width) push(p + 1);
    if (px > 0) push(p - 1);
    if (py + 1 < height) push(p + width);
    if (py > 0) push(p - width);
  }

  return changed;

  function push(index) {
    if (seen[index]) return;
    seen[index] = 1;
    stack.push(index);
  }
}

export function scaleInto(source, destWidth, destHeight) {
  const dest = new Uint8ClampedArray(destWidth * destHeight * 4);
  const { width, height, data } = source;
  for (let y = 0; y < destHeight; y += 1) {
    const sy = Math.min(height - 1, Math.floor((y * height) / destHeight));
    for (let x = 0; x < destWidth; x += 1) {
      const sx = Math.min(width - 1, Math.floor((x * width) / destWidth));
      const si = (sy * width + sx) * 4;
      const di = (y * destWidth + x) * 4;
      dest[di] = data[si];
      dest[di + 1] = data[si + 1];
      dest[di + 2] = data[si + 2];
      dest[di + 3] = data[si + 3];
    }
  }
  return dest;
}

// Row-major slices. Null when the frame size does not divide the image.
export function sliceSheet(source, frameWidth, frameHeight) {
  const { width, height, data } = source;
  if (frameWidth < 1 || frameHeight < 1) return null;
  if (width % frameWidth !== 0 || height % frameHeight !== 0) return null;
  const cols = width / frameWidth;
  const rows = height / frameHeight;
  if (cols * rows > MAX_FRAMES) return null;
  const frames = [];
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const frame = new Uint8ClampedArray(frameWidth * frameHeight * 4);
      for (let y = 0; y < frameHeight; y += 1) {
        const src = ((row * frameHeight + y) * width + col * frameWidth) * 4;
        const dst = y * frameWidth * 4;
        frame.set(data.subarray(src, src + frameWidth * 4), dst);
      }
      frames.push(frame);
    }
  }
  return frames;
}
