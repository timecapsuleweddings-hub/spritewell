// PNG import/export. Smoothing stays off so scaled pixels stay square.
// The share sheet is used when the browser can send a file; otherwise a download.

import { scaleInto, sliceSheet } from "./pixels.js";

export function frameCanvas(frame, width, height, scale = 1) {
  const source = document.createElement("canvas");
  source.width = width;
  source.height = height;
  source.getContext("2d").putImageData(new ImageData(frame, width, height), 0, 0);
  if (scale === 1) return source;
  return scaleCanvas(source, width * scale, height * scale);
}

export function sheetCanvas(frames, width, height, scale = 1) {
  const out = document.createElement("canvas");
  out.width = width * scale * frames.length;
  out.height = height * scale;
  const ctx = out.getContext("2d");
  ctx.imageSmoothingEnabled = false;
  for (let i = 0; i < frames.length; i += 1) {
    const cell = frameCanvas(frames[i], width, height, 1);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(cell, i * width * scale, 0, width * scale, height * scale);
  }
  return out;
}

function scaleCanvas(source, width, height) {
  const out = document.createElement("canvas");
  out.width = width;
  out.height = height;
  const ctx = out.getContext("2d");
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(source, 0, 0, width, height);
  return out;
}

export function canvasToBlob(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("PNG export failed"));
    }, "image/png");
  });
}

export async function shareOrDownload(blob, filename) {
  const type = blob.type || "image/png";
  const file = new File([blob], filename, { type });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: filename });
      return "shared";
    } catch (error) {
      if (error?.name === "AbortError") return "aborted";
    }
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return "downloaded";
}

export function readImageFile(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const ctx = canvas.getContext("2d");
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(image, 0, 0);
      const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      resolve({ width: canvas.width, height: canvas.height, data: pixels.data });
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Could not read that image"));
    };
    image.src = url;
  });
}

export function placedFrame(image, width, height) {
  if (image.width === width && image.height === height) return image.data.slice();
  return scaleInto(image, width, height);
}

export function framesFromSheet(image, frameWidth, frameHeight) {
  return sliceSheet(image, frameWidth, frameHeight);
}
