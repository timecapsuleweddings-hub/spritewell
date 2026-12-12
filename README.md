# Spritewell

A small pixel-art editor for drawing 2D top-down sprites on a phone. It is a static site: no build step, no server. Projects stay on the device, and the app works offline after the first load.

## Run it locally

Modules and the service worker need a real origin, so open it through a local server rather than as a file.

```bash
python3 -m http.server 8080
```

Then visit http://localhost:8080 on your computer, or the same address from your phone if you pass `--bind 0.0.0.0`.

On a desktop the mouse draws, the wheel zooms, and a few keys are wired up: B pencil, E eraser, F fill, I eyedropper, S select, Space play/pause, Ctrl+Z undo, Ctrl+Shift+Z or Ctrl+Y redo. Holding the pointer still on the canvas fits the sprite.

## Put it on GitHub Pages

Paths are relative, so the site can live at `https://<user>.github.io/<repo>/`.

1. Push this repository to GitHub.
2. Settings → Pages → Build and deployment → Deploy from a branch.
3. Choose the branch and the root folder (`/`). `.nojekyll` is already here so Pages serves the files as they are.
4. Open the Pages URL once. After that it can be installed: in Android Chrome, menu → **Install app** or **Add to Home screen**.

The service worker caches the app shell. A later visit while online refreshes those files; offline, the cached copy opens.

## Features

- New-sprite sizes: 8×8, 16×16, 16×32, 32×32, 32×48, 48×48, 64×64, or a custom size up to 256.
- Touch drawing: pencil, eyedropper, eraser, flood fill, and select, plus undo and redo on one row. Select drags a rectangle and moves the opaque pixels inside it. Empty pixels stay where they are, and each move is one undo. Holding a finger still fits the sprite. One finger draws. Two fingers pinch-zoom and pan, and a second finger cancels the stroke instead of painting it. The pixel grid stays on.
- Each sprite keeps five recent colors. The leftmost button opens a color wheel; the other five are the colors you used last, and the first of those is the one you draw with. Saved colors are shared by every sprite on the device, with `.hex` and GPL import and export.
- Undo and redo.
- Frames sit on the bottom row, above the system navigation bar, with add, copy, delete, reorder, and onion skin. The animation preview is a small thumbnail on the canvas that loops at 1–24 FPS; tap it for play, FPS, and 1×/2×/4×.
- The header folds to a slim bar, and that choice is remembered. The color row is always the six swatches.
- Export the current frame as a PNG, or every frame as a horizontal sprite sheet. The filename includes the real frame size and count, for example `walk_16x32_4f.png`. Export is 1× unless you pick 2×, 3×, or 4× (nearest neighbor). On Android Chrome this uses the share sheet when the browser allows a file share, and a download otherwise.
- Import a PNG onto the current frame, or slice a sprite sheet by frame size (left to right, then top to bottom, no padding).
- Projects autosave to IndexedDB. The home screen lists them so you can reopen, rename, or delete.
- Transparent pixels. The checkerboard is only a preview; PNG export keeps real transparency. Canvas smoothing is off everywhere.

In Godot 4, import the sheet and add it to an `AnimatedSprite2D` SpriteFrames animation (or set a `Sprite2D`'s Hframes to the frame count and Vframes to the row count). Use the Nearest filter. The numbers in the filename match the image: `16x32` is the size of one frame, `4f` is how many frames are packed in the file.
