/* Export settings and file naming. No pixels here: the dimensions and the geometry
 * live in crop.js, so what is configured is what gets written. */
const Export = (() => {
  'use strict';

  const FORMATS = {
    jpeg: { mime: 'image/jpeg', extension: 'jpg', label: 'JPEG' },
    png: { mime: 'image/png', extension: 'png', label: 'PNG' },
    webp: { mime: 'image/webp', extension: 'webp', label: 'WebP' },
  };

  // maxSize 0 means "as big as the photo is".
  const MAX_SIZES = [
    { value: 1500, label: '1500 px' },
    { value: 2500, label: '2500 px' },
    { value: 3500, label: '3500 px' },
    { value: 0, label: 'Original' },
  ];

  const QUALITY_MIN = 0.8;
  const QUALITY_MAX = 1;
  const DEFAULTS = { format: 'jpeg', quality: 0.94, maxSize: 3500, suffix: '-flipbook' };

  const ILLEGAL = /[<>:"/\\|?*\u0000-\u001f]/g;

  function formatName(value) {
    const key = String(value === undefined || value === null ? '' : value).toLowerCase()
      .replace(/^image\//, '')
      .replace('jpg', 'jpeg');
    return FORMATS[key] ? key : null;
  }

  function sanitizeSuffix(value) {
    if (value === undefined || value === null) return DEFAULTS.suffix;
    return String(value).replace(ILLEGAL, '').replace(/[. ]+$/, '').slice(0, 40);
  }

  function normalize(options = {}) {
    const pick = (key) => (options[key] === undefined || options[key] === null ? DEFAULTS[key] : options[key]);

    const format = formatName(pick('format')) || DEFAULTS.format;

    let quality = Number(pick('quality'));
    if (quality > 1) quality /= 100; // the control is in percent
    if (!Number.isFinite(quality)) quality = DEFAULTS.quality;
    quality = Math.min(QUALITY_MAX, Math.max(QUALITY_MIN, quality));

    const rawMax = pick('maxSize');
    let maxSize = rawMax === 'original' ? 0 : Number(rawMax);
    if (!Number.isFinite(maxSize) || maxSize < 0) maxSize = DEFAULTS.maxSize;

    return { format, quality, maxSize, suffix: sanitizeSuffix(options.suffix) };
  }

  function baseName(name) {
    const cleaned = String(name === undefined || name === null ? '' : name)
      .replace(ILLEGAL, '')
      .replace(/\.[^.]{1,8}$/, '')
      .replace(/[. ]+$/, '')
      .trim();
    return (cleaned || 'photo').slice(0, 80);
  }

  /**
   * Collision-safe name for a batch. The taken set is updated in place and compared
   * case-insensitively, because on Windows photo.jpg and Photo.jpg are the same file.
   */
  function fileName(base, suffix, format, taken) {
    const fmt = FORMATS[formatName(format)] ? formatName(format) : DEFAULTS.format;
    const stem = `${baseName(base)}${sanitizeSuffix(suffix)}`;
    const extension = FORMATS[fmt].extension;
    let name = `${stem}.${extension}`;
    let attempt = 2;
    while (taken && taken.has(name.toLowerCase())) {
      name = `${stem}-${attempt}.${extension}`;
      attempt += 1;
    }
    if (taken) taken.add(name.toLowerCase());
    return name;
  }

  function qualityLabel(quality) {
    return `${Math.round(normalize({ quality }).quality * 100)}%`;
  }

  /** Which photos still need an export, so a retry only redoes what failed or changed. */
  function batch() {
    const done = new Map(); // photo key -> crop signature
    const failed = new Set();
    const skipped = new Set();

    return {
      mark(key, signature) {
        done.set(key, signature);
        failed.delete(key);
      },
      markFailed(key) {
        failed.add(key);
      },
      skip(key, on = true) {
        if (on) skipped.add(key);
        else skipped.delete(key);
        return skipped.has(key);
      },
      isSkipped: (key) => skipped.has(key),
      isFailed: (key) => failed.has(key),
      needs(key, signature) {
        if (skipped.has(key)) return false;
        if (failed.has(key)) return true;
        return done.get(key) !== signature;
      },
      summary() {
        return { exported: done.size, failed: failed.size, skipped: skipped.size };
      },
      clear() {
        done.clear();
        failed.clear();
        skipped.clear();
      },
    };
  }

  return { FORMATS, MAX_SIZES, QUALITY_MIN, QUALITY_MAX, DEFAULTS, normalize, baseName, fileName, qualityLabel, batch };
})();

if (typeof module === 'object' && module.exports) module.exports = Export;
