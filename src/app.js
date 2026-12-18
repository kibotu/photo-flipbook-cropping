/* The browser half: the editor, the export pipeline and the batch.
 * Decisions live in crop.js, image.js, export.js and zip.js; this file only wires them to the page. */
(() => {
  'use strict';

  const $ = (selector) => document.querySelector(selector);
  const els = {
    file: $('#file'), stage: $('#stage'), photo: $('#photo'), panel: $('#panel'),
    empty: $('#empty'), drop: $('#drop'), meta: $('#fileMeta'), metaName: $('#metaName'),
    metaCount: $('#metaCount'), newBtn: $('#newBtn'), aspects: $('#aspects'),
    customSize: $('#customSize'), customW: $('#customW'), customH: $('#customH'),
    ratioHint: $('#ratioHint'), zoom: $('#zoom'), zoomVal: $('#zoomVal'),
    zoomIn: $('#zoomIn'), zoomOut: $('#zoomOut'), rotL: $('#rotL'), rotR: $('#rotR'),
    flip: $('#flip'), reset: $('#reset'), guideToggle: $('#guideToggle'),
    riskToggle: $('#riskToggle'), riskNote: $('#riskNote'),
    format: $('#format'), maxSize: $('#maxSize'), quality: $('#quality'), qualityVal: $('#qualityVal'),
    suffix: $('#suffix'), exportHint: $('#exportHint'),
    outSize: $('#outSize'), outPrint: $('#outPrint'),
    download: $('#download'), downloadLabel: $('#downloadLabel'),
    downloadAll: $('#downloadAll'), zipLabel: $('#zipLabel'),
    undo: $('#undo'), redo: $('#redo'), next: $('#next'), skip: $('#skip'),
    toast: $('#toast'), hint: $('#stageHint'),
  };

  // Classic scripts share one global scope: `const Crop` in crop.js is reachable as a
  // bare name but deliberately not as window.Crop, so the guard must not look at window.
  if (typeof Cropper !== 'function' || typeof Crop !== 'object' || typeof Imaging !== 'object' || typeof Export !== 'object' || typeof Zip !== 'object') {
    els.drop.querySelector('p').textContent = 'The scripts did not load. Keep the src folder next to index.html.';
    return;
  }

  const ZOOM_MIN = 0.05;
  const ZOOM_MAX = 2;
  const PREVIEW_EDGE = 256; // the cut-off check works on a small sample, not on the original

  const state = {
    queue: [], index: 0, key: null, url: null,
    cropper: null, guide: null,
    preset: Crop.presetById('print'),
    crops: Crop.store(), // crop state per photo
    headers: new Map(), // photo key -> { orientation, dimensions }, read once per photo
    history: Crop.history(), // undo/redo for the photo on screen
    batch: Export.batch(), // what still needs an export
    options: Export.normalize(),
    browserNormalizes: null, // measured once: does this browser apply EXIF orientation itself?
    busy: false, applying: false, resizing: false, cancelled: false,
  };

  let toastTimer = 0;
  let hintTimer = 0;
  let pushTimer = 0;
  let applyTimer = 0;
  let riskTimer = 0;
  let resizeTimer = 0;
  let outRaf = 0;
  let outTimer = 0;

  /* ---------- Small helpers ---------- */

  function toast(message) {
    els.toast.textContent = message;
    els.toast.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => els.toast.classList.remove('is-on'), 4200);
  }

  function saveBlob(blob, filename) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  function fillSlider(input) {
    const min = Number(input.min);
    const max = Number(input.max);
    const ratio = max > min ? (Number(input.value) - min) / (max - min) : 0;
    input.style.setProperty('--fill', `${(Math.max(0, Math.min(1, ratio)) * 100).toFixed(1)}%`);
  }

  const option = (label, value) => {
    const element = document.createElement('option');
    element.value = value;
    element.textContent = label;
    return element;
  };

  /* ---------- Export settings ---------- */

  function initExportControls() {
    els.format.replaceChildren(...Object.entries(Export.FORMATS).map(([value, info]) => option(info.label, value)));
    els.maxSize.replaceChildren(...Export.MAX_SIZES.map((size) => option(size.label, String(size.value))));
    els.format.value = state.options.format;
    els.maxSize.value = String(state.options.maxSize);
    els.quality.value = String(Math.round(state.options.quality * 100));
    els.suffix.value = state.options.suffix;
    readExportControls();
  }

  function readExportControls() {
    state.options = Export.normalize({
      format: els.format.value,
      quality: els.quality.value,
      maxSize: els.maxSize.value,
      suffix: els.suffix.value,
    });
    els.qualityVal.textContent = `${els.quality.value}%`;
    fillSlider(els.quality);
    els.exportHint.textContent = [
      Export.FORMATS[state.options.format].label,
      Export.qualityLabel(state.options.quality),
      state.options.maxSize ? `long edge ${state.options.maxSize} px` : 'full size',
    ].join(' · ');
    els.downloadLabel.textContent = `Download ${Export.FORMATS[state.options.format].label}`;
    if (!state.busy) els.zipLabel.textContent = 'Download all as ZIP';
    scheduleOutput();
  }

  /* ---------- Presets ---------- */

  function initPresets() {
    els.aspects.replaceChildren(...Crop.PRESETS.map((preset) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'chip';
      chip.dataset.id = preset.id;
      chip.textContent = preset.label;
      return chip;
    }));
    paintPreset();
  }

  function paintPreset() {
    Array.from(els.aspects.children).forEach((chip) => {
      chip.classList.toggle('is-active', chip.dataset.id === state.preset.id);
    });
    els.customSize.classList.toggle('is-active', state.preset.id === 'custom');
    els.ratioHint.textContent = state.preset.hint;
  }

  function setPreset(preset) {
    if (!preset) return;
    state.preset = preset;
    paintPreset();
    if (state.cropper) {
      state.cropper.setAspectRatio(preset.ratio);
      pushCurrent();
    }
    scheduleOutput();
  }

  function applyCustomSize() {
    const preset = Crop.customPreset(els.customW.value, els.customH.value);
    if (preset) setPreset(preset);
  }

  /* ---------- Cropper ---------- */

  function naturalSize() {
    const data = state.cropper && state.cropper.getImageData();
    if (!data || !data.naturalWidth || !data.naturalHeight) return null;
    return { width: data.naturalWidth, height: data.naturalHeight };
  }

  function currentState() {
    if (!state.cropper) return null;
    const canvas = state.cropper.getCanvasData();
    const box = state.cropper.getCropBoxData();
    const crop = Crop.cropFromBox(box, canvas);
    if (!crop) return null;
    const data = state.cropper.getImageData();
    return {
      crop,
      zoom: canvas.naturalWidth ? canvas.width / canvas.naturalWidth : 1,
      rotate: data.rotate || 0,
      scaleX: data.scaleX || 1,
      ratio: state.preset.ratio,
      presetId: state.preset.id,
    };
  }

  // Export settings are part of the identity of an export: change the format or the
  // size cap and every photo becomes stale, which is what pressing ZIP again is for.
  function signatureFor(saved) {
    const o = state.options;
    return `${Crop.signature(saved)}|${o.format}|${o.quality}|${o.maxSize}|${o.suffix}`;
  }

  function saveCrop() {
    const saved = currentState();
    if (saved && state.key) state.crops.save(state.key, saved);
    return saved;
  }

  function pushCurrent() {
    if (state.resizing || state.applying) return;
    const saved = saveCrop();
    if (state.history.push(saved)) refreshHistory();
  }

  // Dragging fires a crop event per move. One push per 350 ms keeps undo useful.
  function schedulePush() {
    if (pushTimer) return;
    pushTimer = setTimeout(() => {
      pushTimer = 0;
      pushCurrent();
    }, 350);
  }

  // Cropper clamps the zoom it is given, so a crop box placed against the *requested*
  // canvas lands a fraction off. Anchor the canvas on the framed region first, centred in
  // the stage, then put the crop box over it: the frame then reproduces exactly.
  function placeCrop(crop) {
    const cropper = state.cropper;
    const container = cropper.getContainerData();
    const canvas = cropper.getCanvasData();
    const boxWidth = crop.w * canvas.width;
    const boxHeight = crop.h * canvas.height;
    const left = (container.width - boxWidth) / 2 - crop.x * canvas.width;
    const top = (container.height - boxHeight) / 2 - crop.y * canvas.height;
    cropper.setCanvasData({ left, top, width: canvas.width, height: canvas.height });
    const placed = cropper.getCanvasData();
    cropper.setCropBoxData({
      left: (container.width - crop.w * placed.width) / 2,
      top: (container.height - crop.h * placed.height) / 2,
      width: crop.w * placed.width,
      height: crop.h * placed.height,
    });
  }

  function applyState(saved) {
    if (!state.cropper || !saved) return;
    // Cropper answers a restore with crop events on the frames after it. Swallow them, then
    // record the frame that actually landed; otherwise undo re-applies the same picture and
    // the redo branch disappears.
    // shortcut: a fixed 250 ms window. Upgrade to counting Cropper's events if a slow
    // browser still lets one through.
    state.applying = true;
    clearTimeout(applyTimer);
    applyTimer = setTimeout(() => {
      state.applying = false;
      const settled = saveCrop();
      if (settled && state.history.replace(settled)) refreshHistory();
    }, 250);

    const preset = Crop.presetById(saved.presetId) || Crop.presetForRatio(saved.ratio) || state.preset;
    state.preset = preset;
    paintPreset();
    state.cropper.setAspectRatio(preset.ratio);
    state.cropper.rotateTo(saved.rotate || 0);
    state.cropper.scaleX(saved.scaleX || 1);
    state.cropper.zoomTo(saved.zoom || 1);
    placeCrop(saved.crop);
    syncZoom();
    scheduleOutput();
    scheduleRiskCheck();
  }

  function createCropper() {
    const saved = state.crops.load(state.key);
    state.cropper = new Cropper(els.photo, {
      viewMode: 1,
      dragMode: 'move',
      aspectRatio: state.preset.ratio,
      autoCropArea: 1,
      background: false,
      guides: false,
      center: false,
      highlight: false,
      cropBoxMovable: true,
      cropBoxResizable: true,
      toggleDragModeOnDblclick: false,
      // Every browser on the target list applies EXIF orientation by itself. Cropping
      // with it as well would rotate the photo twice, so it is only enabled when a
      // measurement proved this browser does not do it.
      checkOrientation: state.browserNormalizes === false,
      ready() {
        state.guide = document.createElement('div');
        state.guide.className = 'center-guide';
        state.guide.setAttribute('aria-hidden', 'true');
        state.cropper.cropBox.prepend(state.guide);
        applyGuide();
        if (saved) applyState(saved);
        const fresh = saveCrop();
        state.history.clear();
        state.history.push(fresh);
        syncZoom();
        updateOutput();
        refreshHistory();
        refreshActions();
        refreshSkip();
      },
      cropend() { pushCurrent(); },
      crop() { schedulePush(); scheduleOutput(); scheduleRiskCheck(); },
      zoom() { pushCurrent(); syncZoom(); scheduleRiskCheck(); scheduleOutput(); },
    });
  }

  function applyGuide() {
    if (state.guide) state.guide.style.display = els.guideToggle.checked ? '' : 'none';
  }

  function syncZoom(ratio) {
    if (!state.cropper) return;
    if (ratio == null) {
      const canvas = state.cropper.getCanvasData();
      ratio = canvas.naturalWidth ? canvas.width / canvas.naturalWidth : 1;
    }
    els.zoom.value = String(ratio);
    els.zoomVal.textContent = `${Math.round(ratio * 100)}%`;
    fillSlider(els.zoom);
  }

  function zoomBy(factor) {
    if (!state.cropper) return;
    const canvas = state.cropper.getCanvasData();
    const ratio = canvas.naturalWidth ? canvas.width / canvas.naturalWidth : 1;
    state.cropper.zoomTo(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, ratio * factor)));
  }

  function transform(apply, label) {
    if (!state.cropper) return;
    apply(state.cropper);
    pushCurrent();
    syncZoom();
    scheduleOutput();
    scheduleRiskCheck();
    if (label) els.toast.textContent = label;
  }

  function resetCrop() {
    if (!state.cropper) return;
    const natural = naturalSize();
    state.cropper.reset();
    state.cropper.setAspectRatio(state.preset.ratio);
    // Reset means "the whole photo at this ratio", not "whatever Cropper defaults to".
    if (natural && state.preset.ratio) placeCrop(Crop.centeredCrop(state.preset.ratio, natural.width, natural.height));
    pushCurrent();
    syncZoom();
    scheduleOutput();
    scheduleRiskCheck();
  }

  /* ---------- Output size ---------- */

  function scheduleOutput() {
    if (outRaf) return;
    outRaf = requestAnimationFrame(() => {
      outRaf = 0;
      updateOutput();
      // Rotate and zoom finish resizing the crop box a beat after the call, so the first
      // reading is often one frame behind. Read once more when it has settled.
      clearTimeout(outTimer);
      outTimer = setTimeout(updateOutput, 200);
    });
  }

  function updateOutput() {
    const saved = currentState();
    const natural = naturalSize();
    const plan = saved && natural && Crop.cropPlan(saved.crop, natural.width, natural.height, saved.rotate, state.options.maxSize);
    if (!plan) {
      els.outSize.textContent = '—';
      els.outPrint.textContent = '';
      return;
    }
    els.outSize.textContent = `${plan.width} × ${plan.height} px`;
    els.outPrint.textContent = `${(plan.width / 300 * 2.54).toFixed(1)} × ${(plan.height / 300 * 2.54).toFixed(1)} cm at 300 dpi`;
  }

  /* ---------- Cut-off check ---------- */

  function scheduleRiskCheck() {
    if (riskTimer) return;
    riskTimer = setTimeout(() => {
      riskTimer = 0;
      checkRisk();
    }, 250);
  }

  function checkRisk() {
    if (!els.riskToggle.checked || !state.cropper || !state.cropper.cropped) {
      els.riskNote.hidden = true;
      return;
    }
    let sample;
    try {
      sample = state.cropper.getCroppedCanvas({ maxWidth: PREVIEW_EDGE, maxHeight: PREVIEW_EDGE, fillColor: '#ffffff' });
    } catch (error) {
      return;
    }
    if (!sample || !sample.width || !sample.height) return;
    try {
      const pixels = sample.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, sample.width, sample.height);
      const risk = Imaging.edgeRisk(pixels.data, sample.width, sample.height);
      if (!risk.edges.length) {
        els.riskNote.hidden = true;
        return;
      }
      els.riskNote.hidden = false;
      els.riskNote.textContent = `Detail is cut off at the ${risk.edges.join(' and ')} edge. The red line in the middle is the fold.`;
    } catch (error) {
      els.riskNote.hidden = true; // a canvas we may not read is not a reason to break the editor
    }
  }

  /* ---------- Undo and redo ---------- */

  function stepHistory(step) {
    const saved = step();
    if (saved) applyState(saved);
    refreshHistory();
  }

  function refreshHistory() {
    els.undo.disabled = !state.cropper || !state.history.canUndo() || state.busy;
    els.redo.disabled = !state.cropper || !state.history.canRedo() || state.busy;
  }

  /* ---------- Decoding ---------- */

  // shortcut: EXIF and the dimensions live at the start of a JPEG; reading 256 KB once
  // per photo, instead of the whole file per export, keeps a 100-photo batch in bounded memory.
  async function headerOf(file) {
    const key = Crop.fileKey(file);
    if (!state.headers.has(key)) {
      const bytes = new Uint8Array(await file.slice(0, 256 * 1024).arrayBuffer());
      state.headers.set(key, { orientation: Imaging.readOrientation(bytes), dimensions: Imaging.readDimensions(bytes) });
    }
    return state.headers.get(key);
  }

  async function naturalSizeOfFile(file) {
    const header = await headerOf(file);
    const size = header.dimensions;
    if (!size) return null;
    return header.orientation >= 5 ? { width: size.height, height: size.width } : size;
  }

  // The pixels an export is built from: corrected for orientation, whatever this browser does.
  async function decode(file) {
    const orientation = (await headerOf(file)).orientation;
    let source;
    let release = () => {};
    if (typeof createImageBitmap === 'function') {
      source = await createImageBitmap(file);
      release = () => source.close && source.close();
    } else {
      const url = URL.createObjectURL(file);
      release = () => URL.revokeObjectURL(url);
      try {
        source = await new Promise((resolve, reject) => {
          const img = new Image();
          img.onload = () => resolve(img);
          img.onerror = () => reject(new Error('This browser cannot open that photo.'));
          img.src = url;
        });
      } catch (error) {
        release();
        throw error;
      }
    }

    let width = source.width || source.naturalWidth;
    let height = source.height || source.naturalHeight;
    if (Imaging.needsManualOrientation(orientation, state.browserNormalizes !== false)) {
      const t = Imaging.orientationTransform(orientation, width, height);
      const canvas = document.createElement('canvas');
      canvas.width = t.width;
      canvas.height = t.height;
      canvas.getContext('2d').setTransform(t.a, t.b, t.c, t.d, t.e, t.f);
      canvas.getContext('2d').drawImage(source, 0, 0);
      release();
      return { source: canvas, width: t.width, height: t.height, release: () => {} };
    }
    return { source, width, height, release };
  }

  /* ---------- Rendering the crop ----------
   * The same geometry Cropper uses for its own export, taken from the saved crop
   * instead of the screen: same pixels for the photo on screen and for the ZIP. */
  function renderCrop(image, saved) {
    const plan = Crop.cropPlan(saved.crop, image.width, image.height, saved.rotate, state.options.maxSize);
    if (!plan) return null;
    const canvas = document.createElement('canvas');
    canvas.width = plan.width;
    canvas.height = plan.height;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff'; // JPEG has no alpha: an uncovered pixel would come out black
    ctx.fillRect(0, 0, plan.width, plan.height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.save();
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.translate(-plan.offsetX * plan.scale, -plan.offsetY * plan.scale);
    ctx.rotate((saved.rotate || 0) * Math.PI / 180);
    ctx.scale((saved.scaleX || 1) * plan.scale, plan.scale);
    ctx.drawImage(image.source, -image.width / 2, -image.height / 2, image.width, image.height);
    ctx.restore();
    return canvas;
  }

  function encode(canvas) {
    const mime = Export.FORMATS[state.options.format].mime;
    return new Promise((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (!blob) reject(new Error('This browser could not encode the photo.'));
        else if (blob.type && blob.type !== mime) reject(new Error(`${Export.FORMATS[state.options.format].label} is not supported here. Pick JPEG or PNG.`));
        else resolve(blob);
      }, mime, state.options.quality);
    });
  }

  /* ---------- Export ---------- */

  function setBusy(on) {
    state.busy = on;
    if (!on) els.zipLabel.textContent = 'Download all as ZIP';
    [els.rotL, els.rotR, els.flip, els.reset, els.zoomIn, els.zoomOut, els.next, els.skip, els.downloadAll].forEach((el) => {
      el.disabled = on || el.hidden;
    });
    Array.from(els.aspects.children).forEach((chip) => { chip.disabled = on; });
    els.download.disabled = on || !state.cropper;
    refreshHistory();
  }

  async function downloadOne() {
    if (!state.cropper || state.busy) return;
    const saved = saveCrop();
    const file = state.queue[state.index];
    if (!saved || !file) {
      toast('The crop is empty.');
      return;
    }
    setBusy(true);
    let image = null;
    try {
      image = await decode(file);
      const canvas = renderCrop(image, saved);
      if (!canvas) throw new Error('The crop is empty.');
      saveBlob(await encode(canvas), Export.fileName(file.name, state.options.suffix, state.options.format, new Set()));
      state.batch.mark(state.key, signatureFor(saved));
      toast(`Saved · ${canvas.width} × ${canvas.height} px`);
    } catch (error) {
      state.batch.markFailed(state.key);
      toast(error.message || 'Export failed. Try a smaller crop or another photo.');
    } finally {
      if (image) image.release();
      setBusy(false);
      refreshActions();
    }
  }

  async function downloadAll() {
    if (state.busy) {
      state.cancelled = true;
      els.zipLabel.textContent = 'Stopping…';
      return;
    }
    saveCrop();
    setBusy(true);
    state.cancelled = false;

    const taken = new Set();
    const entries = [];
    const counts = { saved: 0, failed: 0, skipped: 0, unchanged: 0 };

    for (let i = 0; i < state.queue.length && !state.cancelled; i += 1) {
      const file = state.queue[i];
      const key = Crop.fileKey(file);
      if (state.batch.isSkipped(key)) {
        counts.skipped += 1;
        continue;
      }
      els.zipLabel.textContent = `Exporting ${i + 1} of ${state.queue.length}…`;
      try {
        const saved = state.crops.load(key) || await defaultStateFor(file);
        if (!saved) throw new Error('no crop');
        const signature = signatureFor(saved);
        if (!state.batch.needs(key, signature)) {
          counts.unchanged += 1;
          continue;
        }
        const image = await decode(file);
        try {
          const canvas = renderCrop(image, saved);
          if (!canvas) throw new Error('empty crop');
          entries.push({
            name: Export.fileName(file.name, state.options.suffix, state.options.format, taken),
            data: await encode(canvas),
          });
          state.batch.mark(key, signature);
          counts.saved += 1;
        } finally {
          image.release();
        }
      } catch (error) {
        state.batch.markFailed(key);
        counts.failed += 1;
      }
    }

    if (entries.length) {
      try {
        saveBlob(await Zip.create(entries), 'photos.zip');
      } catch (error) {
        toast('The ZIP could not be written. Download the photos one by one instead.');
      }
    }
    toast(summaryLine(counts, state.cancelled));
    setBusy(false);
    refreshActions();
    refreshSkip();
  }

  function summaryLine(counts, cancelled) {
    const parts = [];
    if (counts.saved) parts.push(`${counts.saved} saved`);
    if (counts.unchanged) parts.push(`${counts.unchanged} already up to date`);
    if (counts.skipped) parts.push(`${counts.skipped} skipped`);
    if (counts.failed) parts.push(`${counts.failed} failed — press again to retry them`);
    const line = parts.join(' · ') || 'Nothing to export.';
    return cancelled ? `Stopped. ${line}` : line;
  }

  // A photo nobody framed gets the centred crop of the current ratio.
  async function defaultStateFor(file) {
    const size = await naturalSizeOfFile(file).catch(() => null);
    if (!size) return null;
    return {
      crop: Crop.centeredCrop(state.preset.ratio, size.width, size.height),
      zoom: 1, rotate: 0, scaleX: 1,
      ratio: state.preset.ratio, presetId: state.preset.id,
    };
  }

  /* ---------- Photos ---------- */

  function handleFiles(fileList, append) {
    const files = Array.from(fileList || []).filter((file) =>
      (file.type && file.type.startsWith('image/')) || /\.(jpe?g|png|webp|gif|bmp|avif|heic|heif|tiff?)$/i.test(file.name)
    );
    if (!files.length) {
      toast('That does not look like an image.');
      return;
    }
    if (append && state.queue.length) {
      saveCrop();
      state.queue = state.queue.concat(files);
    } else {
      if (state.cropper) {
        saveCrop();
        state.cropper.destroy();
        state.cropper = null;
        state.guide = null;
      }
      state.queue = files;
      state.index = 0;
    }
    loadCurrent();
  }

  function showEditor(file) {
    els.meta.hidden = false;
    els.metaName.textContent = file.name;
    els.empty.hidden = true;
    els.stage.hidden = false;
    els.panel.hidden = false;
    els.newBtn.hidden = false;
    els.downloadAll.hidden = state.queue.length < 2;
    document.body.classList.add('has-photo');
    els.hint.classList.remove('is-off');
    clearTimeout(hintTimer);
    hintTimer = setTimeout(() => els.hint.classList.add('is-off'), 4500);
    refreshActions();
    refreshSkip();
  }

  function showEmpty() {
    els.empty.hidden = false;
    els.stage.hidden = true;
    els.panel.hidden = true;
    els.meta.hidden = true;
    els.newBtn.hidden = true;
    els.downloadAll.hidden = true;
    els.skip.hidden = true;
    document.body.classList.remove('has-photo');
    els.riskNote.hidden = true;
  }

  function countText() {
    return state.queue.length > 1 ? ` · ${state.index + 1} / ${state.queue.length}` : '';
  }

  function refreshActions() {
    els.download.disabled = !state.cropper || state.busy;
    const total = state.queue.length;
    els.next.hidden = total < 2 || state.busy;
    if (total > 1) {
      els.next.textContent = state.index < total - 1 ? `Next photo · ${state.index + 2} of ${total}` : 'Choose more photos';
    }
    els.zipLabel.textContent = state.busy ? els.zipLabel.textContent : 'Download all as ZIP';
    refreshHistory();
  }

  function refreshSkip() {
    const skipped = state.key && state.batch.isSkipped(state.key);
    els.skip.hidden = !state.cropper || state.busy;
    els.skip.textContent = skipped ? 'Include this photo again' : 'Skip this photo';
    els.metaCount.textContent = countText() + (skipped ? ' · skipped' : '');
  }

  async function loadCurrent() {
    const file = state.queue[state.index];
    if (!file) return;

    if (state.cropper) {
      saveCrop();
      state.cropper.destroy();
      state.cropper = null;
      state.guide = null;
    }
    if (state.url) URL.revokeObjectURL(state.url);
    state.url = URL.createObjectURL(file);
    state.key = Crop.fileKey(file);
    state.history.clear();
    els.riskNote.hidden = true;

    showEditor(file);

    let fileSize = null;
    let orientation = null;
    try {
      const header = await headerOf(file);
      orientation = header.orientation;
      fileSize = header.dimensions;
    } catch (error) {
      // A header we cannot read is not a reason to refuse the photo.
    }

    try {
      await new Promise((resolve, reject) => {
        els.photo.onload = () => { els.photo.onload = null; els.photo.onerror = null; resolve(); };
        els.photo.onerror = () => { els.photo.onload = null; els.photo.onerror = null; reject(new Error('decode')); };
        els.photo.src = state.url;
      });
    } catch (error) {
      toast('Could not open that photo. If it is HEIC, save it as JPG first.');
      if (!state.cropper) showEmpty();
      return;
    }

    // Measure who applies EXIF orientation: a quarter turn in the file that shows up
    // swapped on screen means the browser already did it.
    const measured = Imaging.normalizationObserved(fileSize, { width: els.photo.naturalWidth, height: els.photo.naturalHeight }, orientation);
    if (measured !== null) state.browserNormalizes = measured;

    createCropper();
  }

  function nextPhoto() {
    if (state.index < state.queue.length - 1) {
      state.index += 1;
      loadCurrent();
    } else {
      els.file.click();
    }
  }

  function loadPhotoAt(index) {
    state.index = index;
    loadCurrent();
  }

  /* ---------- Events ---------- */

  els.file.addEventListener('change', () => {
    handleFiles(els.file.files, state.queue.length > 0);
    els.file.value = '';
  });

  els.newBtn.addEventListener('click', () => {
    state.queue = [];
    state.index = 0;
    els.file.click();
  });
  els.next.addEventListener('click', nextPhoto);
  els.download.addEventListener('click', downloadOne);
  els.downloadAll.addEventListener('click', downloadAll);
  els.skip.addEventListener('click', () => {
    if (!state.key) return;
    state.batch.skip(state.key, !state.batch.isSkipped(state.key));
    refreshSkip();
  });
  els.undo.addEventListener('click', () => stepHistory(() => state.history.undo()));
  els.redo.addEventListener('click', () => stepHistory(() => state.history.redo()));

  els.stage.addEventListener('pointerdown', () => {
    clearTimeout(hintTimer);
    els.hint.classList.add('is-off');
  });

  els.aspects.addEventListener('click', (event) => {
    const chip = event.target.closest('.chip');
    if (chip) setPreset(Crop.presetById(chip.dataset.id));
  });

  els.customW.addEventListener('input', applyCustomSize);
  els.customH.addEventListener('input', applyCustomSize);

  els.zoom.addEventListener('input', () => {
    if (state.cropper) state.cropper.zoomTo(Number(els.zoom.value));
  });
  els.zoomIn.addEventListener('click', () => zoomBy(1.2));
  els.zoomOut.addEventListener('click', () => zoomBy(1 / 1.2));
  els.rotL.addEventListener('click', () => transform((cropper) => cropper.rotate(-90)));
  els.rotR.addEventListener('click', () => transform((cropper) => cropper.rotate(90)));
  els.flip.addEventListener('click', () => transform((cropper) => cropper.scaleX(state.cropper.getImageData().scaleX === -1 ? 1 : -1)));
  els.reset.addEventListener('click', resetCrop);
  els.guideToggle.addEventListener('change', applyGuide);
  els.riskToggle.addEventListener('change', () => {
    if (els.riskToggle.checked) scheduleRiskCheck();
    else els.riskNote.hidden = true;
  });

  [els.format, els.maxSize].forEach((select) => select.addEventListener('change', readExportControls));
  els.quality.addEventListener('input', readExportControls);
  els.suffix.addEventListener('input', readExportControls);

  // The panel grows when a photo loads, which shrinks the stage on a phone. Cropper re-reads
  // its container on a window resize only, so its box goes stale and ends up behind the panel.
  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(() => {
      if (state.cropper && !state.resizing) state.cropper.resize();
    }).observe(els.stage);
  }

  window.addEventListener('resize', () => {
    state.resizing = true;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      state.resizing = false;
      if (!state.cropper) return;
      const saved = state.crops.load(state.key) || state.history.current();
      if (saved) applyState(saved);
      scheduleOutput();
      refreshHistory();
    }, 250);
  });

  let dragDepth = 0;
  window.addEventListener('dragenter', (event) => {
    if (!Array.from(event.dataTransfer ? event.dataTransfer.types : []).includes('Files')) return;
    event.preventDefault();
    dragDepth += 1;
    document.body.classList.add('is-dragging');
  });
  window.addEventListener('dragover', (event) => {
    if (event.dataTransfer) event.preventDefault();
  });
  window.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) document.body.classList.remove('is-dragging');
  });
  window.addEventListener('drop', (event) => {
    event.preventDefault();
    dragDepth = 0;
    document.body.classList.remove('is-dragging');
    if (event.dataTransfer && event.dataTransfer.files.length) handleFiles(event.dataTransfer.files, state.queue.length > 0);
  });

  window.addEventListener('paste', (event) => {
    const files = Array.from((event.clipboardData && event.clipboardData.files) || []);
    if (files.length) {
      event.preventDefault();
      handleFiles(files, state.queue.length > 0);
    }
  });

  window.addEventListener('keydown', (event) => {
    if (!state.cropper || event.defaultPrevented) return;
    const target = event.target;
    if (target && target.closest && target.closest('input, textarea, select, button')) return;

    const key = event.key.toLowerCase();
    const undoCombo = (event.ctrlKey || event.metaKey) && key === 'z' && !event.shiftKey;
    const redoCombo = ((event.ctrlKey || event.metaKey) && key === 'z' && event.shiftKey) || ((event.ctrlKey || event.metaKey) && key === 'y');
    if (undoCombo) { event.preventDefault(); stepHistory(() => state.history.undo()); return; }
    if (redoCombo) { event.preventDefault(); stepHistory(() => state.history.redo()); return; }

    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (key === 'r') transform((cropper) => cropper.rotate(event.shiftKey ? -90 : 90));
    else if (key === 'f') transform((cropper) => cropper.scaleX(cropper.getImageData().scaleX === -1 ? 1 : -1));
    else if (key === '0') resetCrop();
    else if (key === 'g') {
      els.guideToggle.checked = !els.guideToggle.checked;
      applyGuide();
    } else if (key === '+' || key === '=') zoomBy(1.15);
    else if (key === '-' || key === '_') zoomBy(1 / 1.15);
    else if (event.key === 'Enter') {
      event.preventDefault();
      if (event.shiftKey) downloadAll();
      else downloadOne();
    }
  });

  /* ---------- Start ---------- */

  initPresets();
  initExportControls();
  showEmpty();
})();
