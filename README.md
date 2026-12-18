# Flipbook Cropper

A tiny browser tool for cropping photos around a **center fold**: you drop photos in, line them up under a red 3 px guide that marks the exact middle of every crop, and download the result. No install, no account, no upload — the photos never leave your machine.

**Live:** https://kibotu.github.io/photo-flipbook-cropping/

## Features

- **Red center guide** — 3 px, always at the vertical middle of the crop, so the fold of a flipbook or photo box lands where you put it. On screen only, never baked into the exported photo. Toggle with the switch or `G`.
- **Cut-off warning** — optional check that reports when detail is clipped at the left, right, top or bottom edge of the crop. It never blocks an export, and it never reports the middle: the middle is the fold.
- **Aspect presets and custom sizes** — Free, 1:1, 4:5, 10 × 15 (2:3, default), 3:4, or type any width × height into **Custom**; only the ratio matters. The choice sticks across a reset and across the next photo in a batch.
- **Every crop is remembered per photo** — switch photos, resize the window, or re-drop the same folder and the framing comes back. Nothing is written to disk or to `localStorage`: the crops live in memory for the session only.
- **Undo and redo** — buttons or `Ctrl`/`Cmd` + `Z`, `Ctrl`/`Cmd` + `Shift` + `Z`. Up to 50 steps per photo.
- **Correct orientation** — a phone photo that stores its rotation in EXIF is displayed and exported upright, once, not twice. Browsers that already straighten the photo are detected instead of guessed.
- **Live output size** — crop dimensions in pixels plus the matching print size at 300 dpi.
- **Configurable export** — JPEG, PNG or WebP; quality 80–100 %; long edge 1500 / 2500 / 3500 px or the full crop; your own filename suffix (default `-flipbook`).
- **Batch export as one ZIP** — every photo you framed, in one download. Photos you marked *Skip* are left out, photos whose crop has not changed since the last export are not written again, and a failed photo is retried on the next press. The summary tells you what happened.
- **Any input path** — drag & drop, paste from the clipboard, or the file picker.
- **Desktop and mobile layout** — sidebar on wide screens, bottom panel on phones, touch-sized targets.
- **100 % self-contained** — Cropper.js is vendored in `vendor/`. No external requests after load; the page works offline and from a double-clicked `index.html`.

## How to use

1. Open the [live site](https://kibotu.github.io/photo-flipbook-cropping/) or serve it locally (see below).
2. Drop photos in, paste one, or press **Choose photos**.
3. Pick a ratio, or enter the opening of your frame under **Custom**.
4. Drag to position, scroll or pinch to zoom. Put whatever belongs on the fold along the red line.
5. **Download** (or `Enter`) for one photo. With more than one photo loaded, **Download all as ZIP** writes them all at once, and **Skip this photo** keeps one out of the batch.

The originals are never modified: the export is drawn from the file into a canvas and downloaded. Nothing is uploaded, and no image data is sent anywhere.

### Keyboard shortcuts

| Key | Action |
| --- | --- |
| `R` / `Shift+R` | Rotate right / left |
| `F` | Flip horizontally |
| `0` | Reset to the whole photo at the current ratio |
| `G` | Toggle the center guide |
| `+` / `-` | Zoom in / out |
| `Ctrl`/`Cmd` + `Z` | Undo |
| `Ctrl`/`Cmd` + `Shift` + `Z` | Redo |
| `Enter` / `Shift+Enter` | Download this photo / download all as ZIP |

## The center guide

The guide is a 3 px `div` overlaid at `top: 50%` of the crop box, `margin-top: -1.5px` so it sits on the exact middle pixel row of the crop, not next to it. It lives in the overlay layer only. The export builds its canvas straight from the crop region, so the line cannot leak into the saved file — what you see in the crop box is the photo, the line is just a reference.

## Run locally

There is no build step. Either open `index.html` directly in a browser, or serve the folder:

```bash
python -m http.server 5173
```

Then open http://127.0.0.1:5173. Any static file server works; keep `src/` next to `index.html`.

## Tests

The geometry, the crop memory, the EXIF reading, the export naming and the ZIP writer are tested with Node's built-in test runner. No dependencies, no build:

```bash
npm test        # or: node --test tests
```

The tests are deliberately about the parts where being wrong costs a ruined print: crop fractions round-tripping exactly, output dimensions, per-photo state surviving a re-drop, filename collisions on a case-insensitive filesystem, entry names that cannot escape the folder a ZIP extracts into, and orientation parsing against real EXIF blocks. `.github/workflows/test.yml` runs them on every push and pull request.

## Layout

```text
index.html                     markup and CSS
src/app.js                     the page: Cropper wiring, export pipeline, batch
src/crop.js                    crop state, geometry, presets, undo/redo
src/image.js                   EXIF orientation, image dimensions, cut-off detection
src/export.js                  export options and filenames
src/zip.js                     store-only ZIP writer
tests/*.test.js                node --test
vendor/cropper.min.js          Cropper.js 1.6.2
vendor/cropper.min.css         Cropper.js 1.6.2 styles
.github/workflows/deploy.yml   GitHub Pages deploy on push to main
.github/workflows/test.yml     node --test on push and pull request
LICENSE                        Apache License 2.0
```

`src/*.js` load as classic scripts, so the page works from `file://`. Each one also exports itself when `require()` is available, which is how the tests read them.

## Deploying

`.github/workflows/deploy.yml` publishes the site to GitHub Pages on every push to `main`: it copies `index.html`, `src/` and `vendor/` into `_site/` and uploads that folder through the official Pages actions. One-time setup per repo: **Settings → Pages → Build and deployment → Source: GitHub Actions**. No secrets, no build tooling, no `gh-pages` branch.

## What this tool is not

No face detection, no subject detection, no automatic composition, no cloud processing, no accounts, no analytics. Cropping a photo to a ratio is a solved problem; guessing what you wanted to keep is not, and a wrong guess wastes a print. If you want a square crop centered on a face, use a face detector — see below.

## Related: square-me

Looking to crop avatars or profile pictures instead? [square-me](https://github.com/kibotu/square-me) is a local command-line tool that detects faces with OpenCV's Haar cascade, centers a square crop on the face, and batch-processes whole folders. Rule of thumb: **square-me** when the subject is a face and you want a square automatically; **Flipbook Cropper** when you are framing a photo around a physical fold and want to see exactly where that line lands.

## Credits

[Cropper.js](https://fengyuanchen.github.io/cropperjs) v1.6.2 by Chen Fengyuan, MIT licensed. The vendored files keep their original license headers.

## License

Apache License 2.0 — see [LICENSE](LICENSE). The vendored Cropper.js files stay under their own MIT license.

## Support

If Flipbook Cropper saved you a few hours of nudging crops around in an image editor, consider buying me a coffee. ☕

<a href="https://www.buymeacoffee.com/kibotu" target="_blank"><img src="https://cdn.buymeacoffee.com/buttons/v2/default-yellow.png" alt="Buy Me A Coffee" height="45" width="160"></a>
