/**
 * THE LOUPE — a 1:1 magnifier over the work.
 *
 * A thumbnail tells a buyer nothing about what will arrive. The loupe shows the
 * actual delivered pixels at the size they are choosing, at 1:1, so the decision
 * is made on evidence rather than on a promise about "archival quality".
 *
 * TWO KINDS OF 1:1, and the difference matters:
 *
 *   PIXEL 1:1     one pixel of the file you receive occupies one CSS pixel of
 *                 your screen. Always available. Caption: "1:1 pixels".
 *
 *   PHYSICAL 1:1  the detail on screen is the same physical size as it will be
 *                 on the print. Only possible once the visitor has calibrated
 *                 their screen against a bank card (screenDpi() in lib/scale.js),
 *                 because otherwise the browser has no idea how large its own
 *                 pixels are. Caption: "1:1 — this is exactly how large this
 *                 detail will be on your print."
 *
 * HONESTY. The source is a public preview file, not the master. When the chosen
 * delivered size is larger than the preview, the loupe says so instead of
 * showing an interpolated view and calling it 1:1.
 *
 * ---------------------------------------------------------------------------
 * API
 * ---------------------------------------------------------------------------
 *
 *   const loupe = createLoupe(mountElement, {
 *     id,
 *     sources: ['/assets/.../x-full.jpg', ...],  // tried in order
 *     label,                                     // accessible name
 *     alt,                                       // what the work looks like
 *   });
 *
 *   loupe.setTarget({ deliveredLong, printLongMm })   // px, and mm if physical
 *   loupe.ready                                       // Promise<boolean>
 *   loupe.image()                                     // HTMLImageElement | null
 *   loupe.destroy()
 */

import { el, announce, rafThrottle, num } from '../core/dom.js';
import { screenDpi } from '../lib/scale.js';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

let seq = 0;

/**
 * Load the first source that decodes. Returns null when none do — which is the
 * expected state while the catalogue is still fixture data and no image files
 * exist on disk.
 */
export function loadFirstImage(sources, { signal } = {}) {
  return new Promise((resolve) => {
    let i = 0;
    const tryNext = () => {
      if (signal?.aborted) { resolve(null); return; }
      if (i >= sources.length) { resolve(null); return; }
      const url = sources[i++];
      const img = new Image();
      img.decoding = 'async';
      // Same-origin assets; declared so a future CDN move does not silently
      // taint the canvas and kill the studio.
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        if (signal?.aborted) { resolve(null); return; }
        if (img.naturalWidth > 0) resolve(img); else tryNext();
      };
      img.onerror = tryNext;
      img.src = url;
    };
    tryNext();
  });
}

export function createLoupe(mount, options = {}) {
  const id = options.id || `loupe-${++seq}`;
  const cfg = {
    sources: [],
    label: 'Detail at actual size',
    alt: '',
    deliveredLong: 2000,
    printLongMm: null,
    ...options,
  };

  let img = null;
  let centre = { x: 0.5, y: 0.5 };
  let mode = 'pixel';           // 'pixel' | 'physical'
  let dragging = false;
  let last = null;
  let destroyed = false;

  const canvas = el('canvas', { class: 'loupe__canvas' });
  const ctx = canvas.getContext('2d', { alpha: false });

  const stage = el(
    'div',
    {
      class: 'loupe__stage',
      tabindex: '0',
      role: 'group',
      'aria-label': cfg.label,
      'aria-describedby': `${id}-help`,
    },
    canvas,
    el('span', { class: 'loupe__crosshair', 'aria-hidden': 'true' })
  );

  const navRect = el('span', { class: 'loupe__nav-rect', 'aria-hidden': 'true' });
  const navImg = el('span', { class: 'loupe__nav-image', 'aria-hidden': 'true' });
  const nav = el(
    'button',
    {
      type: 'button',
      class: 'loupe__nav',
      'aria-label': 'Whole work — click to move the detail view',
    },
    navImg,
    navRect
  );

  const caption = el('p', { class: 'loupe__caption' });
  const detail = el('p', { class: 'loupe__detail label', id: `${id}-help` });
  const position = el('p', {
    class: 'loupe__position label',
    'aria-live': 'polite',
    'aria-atomic': 'true',
  });

  const toggle = el(
    'button',
    { type: 'button', class: 'loupe__toggle label', 'aria-pressed': 'false', hidden: true },
    'Show at print size'
  );

  const unavailable = el(
    'div',
    { class: 'loupe__unavailable', hidden: true },
    el('p', { class: 'label' }, 'Preview unavailable'),
    el(
      'p',
      { class: 'prose' },
      'The image file for this work is not on the server yet, so there is nothing to magnify. ' +
      'Sizes and prices below are unaffected.'
    )
  );

  const root = el(
    'figure',
    { class: 'loupe', id },
    el('div', { class: 'loupe__frame' }, stage, nav, unavailable),
    el('figcaption', { class: 'loupe__caption-block' }, caption, detail, position, toggle)
  );

  mount.append(root);

  // ---------------------------------------------------------------------
  // Geometry
  // ---------------------------------------------------------------------
  function sourceLong() {
    if (!img) return 0;
    return Math.max(img.naturalWidth, img.naturalHeight);
  }

  /** How many source pixels one CSS pixel of the stage should cover. */
  function sourcePerCssPx() {
    if (!img) return 1;
    const sLong = sourceLong();
    if (mode === 'physical' && cfg.printLongMm) {
      const dpi = screenDpi();
      if (dpi) {
        const pxPerMm = dpi / 25.4;
        return (sLong / cfg.printLongMm) / pxPerMm;
      }
    }
    return sLong / Math.max(1, cfg.deliveredLong);
  }

  function render() {
    if (!img || destroyed) return;
    const cssW = stage.clientWidth;
    const cssH = stage.clientHeight;
    if (cssW <= 0 || cssH <= 0) return;

    const dpr = Math.min(3, window.devicePixelRatio || 1);
    const backW = Math.round(cssW * dpr);
    const backH = Math.round(cssH * dpr);
    if (canvas.width !== backW || canvas.height !== backH) {
      canvas.width = backW;
      canvas.height = backH;
      canvas.style.width = `${cssW}px`;
      canvas.style.height = `${cssH}px`;
    }

    const per = sourcePerCssPx();
    let sw = cssW * per;
    let sh = cssH * per;

    // If the requested window is bigger than the image, show all of it rather
    // than inventing edges.
    sw = Math.min(sw, img.naturalWidth);
    sh = Math.min(sh, img.naturalHeight);

    const sx = clamp(centre.x * img.naturalWidth - sw / 2, 0, img.naturalWidth - sw);
    const sy = clamp(centre.y * img.naturalHeight - sh / 2, 0, img.naturalHeight - sh);

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.clearRect(0, 0, backW, backH);
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, backW, backH);

    // Navigator rectangle.
    navRect.style.left = `${(sx / img.naturalWidth) * 100}%`;
    navRect.style.top = `${(sy / img.naturalHeight) * 100}%`;
    navRect.style.width = `${(sw / img.naturalWidth) * 100}%`;
    navRect.style.height = `${(sh / img.naturalHeight) * 100}%`;

    updateCaption(sw, sh);
  }

  const scheduleRender = rafThrottle(render);

  function regionName() {
    const col = centre.x < 0.34 ? 'left' : centre.x > 0.66 ? 'right' : 'centre';
    const row = centre.y < 0.34 ? 'upper' : centre.y > 0.66 ? 'lower' : 'middle';
    if (row === 'middle' && col === 'centre') return 'the centre';
    if (col === 'centre') return `the ${row} centre`;
    return `the ${row} ${col}`;
  }

  function updateCaption(sw, sh) {
    const per = sourcePerCssPx();
    const deliveredAcross = Math.round(stage.clientWidth);
    const oversampled = cfg.deliveredLong > sourceLong();

    if (mode === 'physical') {
      caption.textContent =
        '1:1 — this is exactly how large this detail will be on your print.';
    } else {
      caption.textContent = '1:1 pixels.';
    }

    const bits = [];
    if (mode === 'pixel') {
      bits.push(`One pixel of the file you receive, one pixel of your screen`);
      bits.push(`${num(deliveredAcross)} of ${num(cfg.deliveredLong)} pixels across`);
    } else {
      bits.push(`Measured against your calibrated screen`);
    }
    if (oversampled) {
      bits.push(
        `shown from a ${num(sourceLong())} pixel preview, so the delivered file carries more detail than this`
      );
    }
    bits.push('drag, or use the arrow keys, to move around the work');
    detail.textContent = `${bits.join(' · ')}.`;

    void sw; void sh; void per;
  }

  function announcePosition() {
    position.textContent = `Detail at ${regionName()} of the work.`;
  }

  // ---------------------------------------------------------------------
  // Interaction
  // ---------------------------------------------------------------------
  function move(dxCss, dyCss) {
    if (!img) return;
    const per = sourcePerCssPx();
    centre.x = clamp(centre.x - (dxCss * per) / img.naturalWidth, 0, 1);
    centre.y = clamp(centre.y - (dyCss * per) / img.naturalHeight, 0, 1);
    scheduleRender();
  }

  function onPointerDown(e) {
    if (!img) return;
    dragging = true;
    last = { x: e.clientX, y: e.clientY };
    stage.dataset.dragging = 'true';
    try { stage.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
    e.preventDefault();
  }

  function onPointerMove(e) {
    if (!dragging || !last) return;
    move(e.clientX - last.x, e.clientY - last.y);
    last = { x: e.clientX, y: e.clientY };
  }

  function onPointerUp(e) {
    if (!dragging) return;
    dragging = false;
    last = null;
    delete stage.dataset.dragging;
    try { stage.releasePointerCapture(e.pointerId); } catch { /* already released */ }
    announcePosition();
  }

  function onKeyDown(e) {
    if (!img) return;
    const big = e.shiftKey ? 4 : 1;
    const stepCss = 48 * big;
    let handled = true;
    switch (e.key) {
      case 'ArrowLeft': move(stepCss, 0); break;
      case 'ArrowRight': move(-stepCss, 0); break;
      case 'ArrowUp': move(0, stepCss); break;
      case 'ArrowDown': move(0, -stepCss); break;
      case 'Home': centre = { x: 0.5, y: 0.5 }; scheduleRender(); break;
      case 'PageUp': move(0, stepCss * 4); break;
      case 'PageDown': move(0, -stepCss * 4); break;
      default: handled = false;
    }
    if (handled) { e.preventDefault(); announcePosition(); }
  }

  function onNavClick(e) {
    if (!img) return;
    const rect = nav.getBoundingClientRect();
    centre.x = clamp((e.clientX - rect.left) / rect.width, 0, 1);
    centre.y = clamp((e.clientY - rect.top) / rect.height, 0, 1);
    scheduleRender();
    announcePosition();
  }

  function onToggle() {
    mode = mode === 'physical' ? 'pixel' : 'physical';
    toggle.setAttribute('aria-pressed', String(mode === 'physical'));
    toggle.textContent = mode === 'physical' ? 'Show at pixel size' : 'Show at print size';
    scheduleRender();
    announce(
      mode === 'physical'
        ? 'Detail shown at print size, measured against your calibrated screen.'
        : 'Detail shown at one file pixel per screen pixel.'
    );
  }

  stage.addEventListener('pointerdown', onPointerDown);
  stage.addEventListener('pointermove', onPointerMove);
  stage.addEventListener('pointerup', onPointerUp);
  stage.addEventListener('pointercancel', onPointerUp);
  stage.addEventListener('keydown', onKeyDown);
  nav.addEventListener('click', onNavClick);
  toggle.addEventListener('click', onToggle);

  let observer = null;
  if (typeof ResizeObserver === 'function') {
    observer = new ResizeObserver(scheduleRender);
    observer.observe(stage);
  } else {
    window.addEventListener('resize', scheduleRender);
  }

  // ---------------------------------------------------------------------
  // Load
  // ---------------------------------------------------------------------
  const ready = loadFirstImage(cfg.sources, { signal: cfg.signal }).then((loaded) => {
    if (destroyed) return false;
    if (!loaded) {
      unavailable.hidden = false;
      stage.hidden = true;
      nav.hidden = true;
      caption.textContent = 'No preview file for this work yet.';
      detail.textContent = '';
      root.dataset.state = 'unavailable';
      return false;
    }
    img = loaded;
    // `img.src` is the browser's own resolved, percent-encoded URL; only the
    // quote that closes the css url() needs neutralising.
    navImg.style.backgroundImage = `url("${loaded.src.replace(/"/g, '%22')}")`;
    nav.setAttribute(
      'aria-label',
      cfg.alt ? `Whole work: ${cfg.alt} Click to move the detail view.` : 'Whole work — click to move the detail view'
    );
    root.dataset.state = 'ready';
    refreshToggleVisibility();
    render();
    announcePosition();
    return true;
  });

  function refreshToggleVisibility() {
    const canPhysical = Boolean(screenDpi()) && Boolean(cfg.printLongMm);
    toggle.hidden = !canPhysical;
    if (!canPhysical && mode === 'physical') {
      mode = 'pixel';
      toggle.setAttribute('aria-pressed', 'false');
      toggle.textContent = 'Show at print size';
    }
  }

  return {
    element: root,
    ready,
    image: () => img,

    /**
     * @param {object} target
     * @param {number} [target.deliveredLong]  long edge, in delivered pixels
     * @param {number|null} [target.printLongMm] long edge of the physical print
     */
    setTarget(target = {}) {
      if (Number.isFinite(target.deliveredLong) && target.deliveredLong > 0) {
        cfg.deliveredLong = Math.round(target.deliveredLong);
      }
      if ('printLongMm' in target) cfg.printLongMm = target.printLongMm;
      refreshToggleVisibility();
      scheduleRender();
    },

    destroy() {
      destroyed = true;
      scheduleRender.cancel();
      observer?.disconnect();
      window.removeEventListener('resize', scheduleRender);
      stage.removeEventListener('pointerdown', onPointerDown);
      stage.removeEventListener('pointermove', onPointerMove);
      stage.removeEventListener('pointerup', onPointerUp);
      stage.removeEventListener('pointercancel', onPointerUp);
      stage.removeEventListener('keydown', onKeyDown);
      nav.removeEventListener('click', onNavClick);
      toggle.removeEventListener('click', onToggle);
      root.remove();
    },
  };
}
