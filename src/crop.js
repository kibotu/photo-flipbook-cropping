/* Crop state, crop geometry, presets and undo/redo.
 * Pure: no DOM, no Cropper. Loaded as a classic script (works when index.html is
 * opened straight from disk) and require()-able from node --test. */
const Crop = (() => {
  'use strict';

  const PRESET_VERSION = 1;

  const PRESETS = [
    { id: 'free', label: 'Free', ratio: 0, hint: 'Any shape' },
    { id: 'square', label: '1:1', ratio: 1, hint: 'Square' },
    { id: 'r45', label: '4:5', ratio: 4 / 5, hint: '4:5' },
    { id: 'print', label: '10 × 15', ratio: 2 / 3, hint: '2:3 · 10 × 15 cm' },
    { id: 'r34', label: '3:4', ratio: 3 / 4, hint: '3:4' },
  ];

  const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
  const finite = (n, fallback) => (Number.isFinite(n) ? n : fallback);

  function presetById(id) {
    return PRESETS.find((preset) => preset.id === id) || null;
  }

  function presetForRatio(ratio) {
    return PRESETS.find((preset) => preset.ratio !== 0 && Math.abs(preset.ratio - ratio) < 1e-9) || null;
  }

  function customPreset(width, height) {
    const w = Number(width);
    const h = Number(height);
    if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return null;
    return { id: 'custom', label: 'Custom', ratio: w / h, hint: `${w} : ${h}` };
  }

  /* ---------- Geometry ----------
   * A crop is always { x, y, w, h } as 0..1 fractions of the whole image after its
   * own rotation, never screen pixels. That is what makes state survive a resize
   * and what makes an export independent of the preview resolution. */

  function clampCrop(crop) {
    const w = clamp(finite(crop && crop.w, 0), 0, 1);
    const h = clamp(finite(crop && crop.h, 0), 0, 1);
    return {
      x: clamp(finite(crop && crop.x, 0), 0, 1 - w),
      y: clamp(finite(crop && crop.y, 0), 0, 1 - h),
      w,
      h,
    };
  }

  // Screen rect (container px) -> normalized crop.
  function cropFromBox(box, canvas) {
    if (!canvas || !canvas.width || !canvas.height) return null;
    return clampCrop({
      x: (box.left - canvas.left) / canvas.width,
      y: (box.top - canvas.top) / canvas.height,
      w: box.width / canvas.width,
      h: box.height / canvas.height,
    });
  }

  // Normalized crop -> screen rect (container px).
  function boxFromCrop(crop, canvas) {
    const c = clampCrop(crop);
    return {
      left: canvas.left + c.x * canvas.width,
      top: canvas.top + c.y * canvas.height,
      width: c.w * canvas.width,
      height: c.h * canvas.height,
    };
  }

  function scaleToFit(width, height, maxEdge) {
    let w = Math.max(1, Math.round(finite(width, 1)));
    let h = Math.max(1, Math.round(finite(height, 1)));
    const max = Number(maxEdge);
    if (Number.isFinite(max) && max > 0 && Math.max(w, h) > max) {
      const k = max / Math.max(w, h);
      w = Math.max(1, Math.round(w * k));
      h = Math.max(1, Math.round(h * k));
    }
    return { w, h };
  }

  /**
   * Everything the exporter needs to reproduce a crop from raw pixels: output size,
   * the scale from image px to output px, and the offset of the image centre from
   * the output centre. Mirrors Cropper's own draw order (scale, then rotate).
   */
  function cropPlan(crop, srcWidth, srcHeight, rotate, maxEdge) {
    const c = clampCrop(crop);
    if (c.w <= 0 || c.h <= 0 || srcWidth <= 0 || srcHeight <= 0) return null;
    const rotated = Math.abs(finite(rotate, 0) % 360) % 180 === 90;
    const fullW = rotated ? srcHeight : srcWidth;
    const fullH = rotated ? srcWidth : srcHeight;
    const out = scaleToFit(c.w * fullW, c.h * fullH, maxEdge);
    return {
      width: out.w,
      height: out.h,
      scale: out.w / (c.w * fullW),
      offsetX: (c.x + c.w / 2 - 0.5) * fullW,
      offsetY: (c.y + c.h / 2 - 0.5) * fullH,
      rotated,
    };
  }

  // The largest crop of `ratio` that fits the photo, centred. What a reset gives you.
  function centeredCrop(ratio, width, height) {
    if (!ratio || !(width > 0) || !(height > 0)) return { x: 0, y: 0, w: 1, h: 1 };
    const imageRatio = width / height;
    const w = ratio > imageRatio ? 1 : ratio / imageRatio;
    const h = ratio > imageRatio ? imageRatio / ratio : 1;
    return { x: (1 - w) / 2, y: (1 - h) / 2, w, h };
  }

  /* ---------- State ---------- */

  /**
   * What a crop *is*: the framed region, the turn, the mirror. Zoom is deliberately not
   * here: it moves the preview inside the frame, cannot change one exported pixel, and
   * Cropper is free to clamp it. Including it made undo re-apply the same frame.
   * Accepts either a saved state ({ crop, rotate, ... }) or a bare { x, y, w, h }.
   */
  function signature(state) {
    if (!state) return '';
    const box = state.crop || state;
    const n = (value, digits) => (Number.isFinite(value) ? value.toFixed(digits) : '');
    return [
      n(box.x, 4), n(box.y, 4), n(box.w, 4), n(box.h, 4),
      Math.round(finite(state.rotate, 0)),
      finite(state.scaleX, 1) < 0 ? -1 : 1, n(state.ratio, 6),
    ].join('|');
  }

  function fileKey(file) {
    const name = (file && file.name) || 'photo';
    return `${name}|${finite(file && file.size, 0)}|${finite(file && file.lastModified, 0)}`;
  }

  // Crop state per photo, so switching photos or resizing the window costs nothing.
  function store() {
    const saved = new Map();
    return {
      save(key, value) {
        saved.set(key, value);
        return value;
      },
      load: (key) => saved.get(key) || null,
      has: (key) => saved.has(key),
      forget: (key) => saved.delete(key),
      clear: () => saved.clear(),
      size: () => saved.size,
    };
  }

  /* ---------- History ----------
   * Transform states only, never image copies. Undo stops at the first state. */

  function history(limit = 50) {
    const stack = [];
    let cursor = -1;

    return {
      push(state) {
        if (!state) return false;
        if (cursor >= 0 && signature(stack[cursor]) === signature(state)) return false;
        stack.splice(cursor + 1);
        stack.push(state);
        if (stack.length > limit) stack.shift();
        cursor = stack.length - 1;
        return true;
      },
      // Write the frame the screen actually settled on into the slot the cursor points at.
      // Used after a restore: Cropper clamps what it is given, and a push would splice the
      // redo branch away instead of correcting the frame it just applied.
      replace(state) {
        if (cursor < 0 || !state) return false;
        if (signature(stack[cursor]) === signature(state)) return false;
        stack[cursor] = state;
        return true;
      },
      undo() {
        if (cursor <= 0) return null;
        cursor -= 1;
        return stack[cursor];
      },
      redo() {
        if (cursor >= stack.length - 1) return null;
        cursor += 1;
        return stack[cursor];
      },
      current: () => (cursor < 0 ? null : stack[cursor]),
      canUndo: () => cursor > 0,
      canRedo: () => cursor < stack.length - 1,
      size: () => stack.length,
      clear() {
        stack.length = 0;
        cursor = -1;
      },
    };
  }

  return {
    PRESET_VERSION,
    PRESETS,
    presetById,
    presetForRatio,
    customPreset,
    clampCrop,
    cropFromBox,
    boxFromCrop,
    scaleToFit,
    cropPlan,
    centeredCrop,
    signature,
    fileKey,
    store,
    history,
  };
})();

if (typeof module === 'object' && module.exports) module.exports = Crop;
