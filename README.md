# Flipbook Cropper

[![Tests](https://github.com/kibotu/photo-flipbook-cropping/actions/workflows/test.yml/badge.svg)](https://github.com/kibotu/photo-flipbook-cropping/actions/workflows/test.yml)
[![Deploy](https://github.com/kibotu/photo-flipbook-cropping/actions/workflows/deploy.yml/badge.svg)](https://github.com/kibotu/photo-flipbook-cropping/actions/workflows/deploy.yml)

Crop photos for a flip-book style photo box — the kind where each page folds down the middle. You drop photos in, frame them around a red guide that marks the exact centre of every crop, and download the result. No install, no account, no upload: the photos never leave your machine.

**Live:** https://kibotu.github.io/photo-flipbook-cropping/

On a phone the crop fills the top and the controls drop into a panel below:

<img src="docs/mobile.png" alt="The phone layout: the crop with the red fold guide across its middle, then aspect ratio chips, custom width and height, zoom, rotate, flip, reset, the guide and cut-off switches, undo and redo, and a Download button." width="300">

## Use it

1. Open the site, or serve the folder locally (see below).
2. Drop a folder's worth of photos in, paste one, or press **Choose photos**.
3. Pick a ratio — Free, 1:1, 4:5, 10 × 15 (2:3, the default), 3:4, or type any width × height under **Custom**. Only the ratio matters; the export is named after your photo, not after those numbers.
4. Drag to position, scroll or pinch to zoom. Put what belongs on the fold along the red line.
5. **Download** for one photo. With several loaded, **Download all as ZIP** writes them in one go, and **Skip this photo** keeps one out of the batch.

| Key | Action |
| --- | --- |
| `R` / `Shift+R` | Rotate right / left |
| `F` | Flip horizontally |
| `0` | Reset to the whole photo at the current ratio |
| `G` | Toggle the fold guide |
| `+` / `-` | Zoom in / out |
| `Ctrl`/`Cmd` + `Z` | Undo |
| `Ctrl`/`Cmd` + `Shift` + `Z` | Redo |
| `Enter` / `Shift+Enter` | Download this photo / download all |

## What you get

- **Export you control** — JPEG, PNG or WebP; quality 80–100 %; long edge 1500 / 2500 / 3500 px or the full crop; your own filename suffix, `-flipbook` by default. The panel shows the output in pixels and the matching print size at 300 dpi.
- **One ZIP for the whole batch** — photos already exported with an unchanged crop are not written again, a failed photo is retried on the next press, and the summary says what happened.
- **The fold line** — 3 px, pinned to the exact middle pixel row of the crop box (`top: 50%`, `margin-top: -1.5px`). Overlay only: the export is drawn straight from the crop region, so the line can never end up in the file.
- **Cut-off warning** — optional check that names the edges where detail is clipped. It never blocks an export, and it never reports the middle: the middle is the fold.

## How it behaves

- Originals are never modified: the file is read into a canvas and a new file is downloaded.
- Each photo's framing is remembered for the session: switch photos, resize the window, re-drop the same folder, and the crop comes back. Nothing is written to disk or to `localStorage`.
- A phone photo that stores its rotation in EXIF is displayed and exported upright once, not twice. Whether the browser already straightened it is measured, not guessed.
- Undo and redo go 50 steps deep per photo, and a restore rewrites its own frame instead of pushing a duplicate, so the redo branch survives an undo.

## Run it locally

No build step. Either open `index.html` in a browser — it works from `file://` and offline — or serve the folder:

```bash
python -m http.server 5173
```

Then open http://127.0.0.1:5173. Any static file server works; keep `src/` next to `index.html`.

## Tests

49 tests, Node's built-in runner, no dependencies:

```bash
npm test        # or: node --test
```

They cover the parts where being wrong costs a ruined print: crop fractions round-tripping exactly, output dimensions, per-photo state surviving a re-drop, filename collisions on a case-insensitive filesystem, ZIP entry names that cannot escape the folder they extract into, and orientation parsing against real EXIF blocks. `.github/workflows/test.yml` runs them on every push and pull request.

## Layout

```text
index.html                     markup and CSS
src/app.js                     the page: editor wiring, export pipeline, batch
src/crop.js                    crop state, geometry, presets, undo/redo
src/image.js                   EXIF orientation, dimensions, cut-off detection
src/export.js                  export options and filenames
src/zip.js                     store-only ZIP writer
tests/*.test.js                node --test
docs/mobile.png                the phone layout shown at the top
vendor/                        vendored cropping library, MIT
```

`src/*.js` also export themselves when `require()` is available, which is how the tests read them.

## Deploying

`.github/workflows/deploy.yml` publishes the site to GitHub Pages on every push to `main`: copy `index.html`, `src/` and `vendor/` into `_site/`, upload it through the official Pages actions. One-time setup: **Settings → Pages → Build and deployment → Source: GitHub Actions**. No secrets, no build tooling, no `gh-pages` branch.

## What this tool is not

No face or subject detection, no automatic composition, no cloud processing, no accounts, no analytics. Cropping to a ratio is solved; guessing what you wanted to keep is not, and a wrong guess wastes a print. If you want a square crop centred on a face, run a face detector instead — [square-me](https://github.com/kibotu/square-me) does exactly that from the command line.

## License

Apache License 2.0 — see [LICENSE](LICENSE). The vendored cropping library in `vendor/` stays under its own MIT license, and its files keep their original headers.

If this saved you a few hours of nudging crops around in an image editor, consider buying me a coffee. ☕

<a href="https://www.buymeacoffee.com/kibotu" target="_blank"><img src="https://cdn.buymeacoffee.com/buttons/v2/default-yellow.png" alt="Buy Me A Coffee" height="45" width="160"></a>
