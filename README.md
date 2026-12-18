# Photobox Cropper

A tiny browser tool for cropping photos to fit a photobox / flipbook frame. You drop photos in, line them up under a red 3 px guide that marks the exact middle of the crop, and download JPGs. No install, no account, no upload — the photos never leave your machine.

**Live:** https://kibotu.github.io/photo-flipbook-cropping/

## Features

- **Red center guide** — 3 px tall, always at the vertical middle of the crop. Shown on screen only; never saved into the exported photo. Toggle with the switch or `G`.
- **Aspect presets and custom sizes** — Free, 1:1, 4:5, 10×15 (2:3, default), 3:4, or type any width × height into **Custom** (e.g. `1163 × 945`) and the crop box locks to that ratio automatically. The chosen ratio sticks across reset and across the next photo in a batch.
- **Zoom & transform** — slider, zoom buttons, scroll / pinch, rotate ±90°, flip, reset.
- **Live output size** — crop dimensions in pixels plus the matching print size at 300 dpi.
- **Predictable export** — JPEG at 94% quality, long edge capped at 3500 px, saved as `<original-name>-photobox.jpg`.
- **Batch friendly** — drop a folder's worth of photos, process one after another with **Next photo**.
- **Any input path** — drag & drop, paste from the clipboard, or the file picker.
- **Desktop and mobile** — sidebar on wide screens, bottom panel on phones, touch sized targets.
- **100% self-contained** — Cropper.js is vendored in `vendor/`. The page makes zero external requests after load and works offline.

## How to use

1. Open the [live site](https://kibotu.github.io/photo-flipbook-cropping/) or serve it locally (see below).
2. Drop photos onto the page, paste one, or press **Choose photos**.
3. Pick an aspect ratio, or enter your frame's opening under **Custom** — any unit works, only the ratio matters. The default, **10×15**, is 2:3.
4. Drag the photo to position it, scroll or pinch to zoom. Put whatever belongs on the flipbook's fold along the red line — it always marks the exact vertical center of the crop.
5. Press **Download JPG** (or `Enter`). The file lands as `<original-name>-photobox.jpg`.

### Run locally

There is no build step. Either open `index.html` directly in a browser, or serve the folder:

```bash
python -m http.server 5173
```

Then open http://127.0.0.1:5173. Any static file server works.

### Keyboard shortcuts

| Key | Action |
| --- | --- |
| `R` / `Shift+R` | Rotate right / left |
| `F` | Flip horizontally |
| `0` | Reset crop |
| `G` | Toggle the center guide |
| `Enter` | Download JPG |
| `+` / `-` | Zoom in / out |

## The center guide

The guide is a 3 px `div` overlaid at `top: 50%` of the crop box, `margin-top: -1.5px` so it sits on the exact middle pixel row of the crop, not next to it. It lives in the overlay layer only. The export builds its canvas straight from the crop region, so the line can't leak into the saved JPG — what you see in the crop box is the photo, the line is just a reference.

## Deploying

`.github/workflows/deploy.yml` publishes the site to GitHub Pages on every push to `main`:

1. Checks out the repo.
2. Copies `index.html` and `vendor/` into `_site/`.
3. Uploads that folder as the Pages artifact and deploys it through the official Pages actions.

One-time setup per repo: **Settings → Pages → Build and deployment → Source: GitHub Actions**. Nothing else is needed — no secrets, no build tooling, no `gh-pages` branch.

## Related: square-me

Looking to crop avatars or profile pictures instead? [square-me](https://github.com/kibotu/square-me) is a local command-line tool that detects faces with OpenCV's Haar cascade, centers a square crop on the face, and batch-processes whole folders (`./run.sh ./photos`). It currently targets macOS with `uv`.

Rule of thumb: **square-me** when the subject is a face and you want a square automatically; **Photobox Cropper** when you're framing a photo around a physical reference line and want to see exactly where that line lands.

## Project layout

```text
index.html                     markup, CSS and app logic (vanilla JS)
vendor/cropper.min.js          Cropper.js 1.6.2
vendor/cropper.min.css         Cropper.js 1.6.2 styles
.github/workflows/deploy.yml   GitHub Pages deploy on push to main
LICENSE                        Apache License 2.0
```

That's the whole app. No package manager, no bundler, no framework.

## Credits

- [Cropper.js](https://fengyuanchen.github.io/cropperjs) v1.6.2 by Chen Fengyuan, MIT licensed. The vendored files keep their original license headers.

## License

Apache License 2.0 — see [LICENSE](LICENSE). The vendored Cropper.js files stay under their own MIT license.

## Support

If Photobox Cropper saved you a few hours of nudging crops around in an image editor (or a few megabytes of bloat), consider buying me a coffee. ☕

<a href="https://www.buymeacoffee.com/" target="_blank"><img src="https://cdn.buymeacoffee.com/buttons/v2/default-yellow.png" alt="Buy Me A Coffee" height="45" width="160"></a>
