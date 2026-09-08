/**
 * THE RULER — size is chosen on a centimetre ruler, never a dropdown.
 *
 * A dropdown of sizes tells you the names of sizes. A ruler tells you how big
 * the thing is. Since the whole museum is drawn through `--cm` — the number of
 * CSS pixels one real centimetre of artwork occupies — the ruler is drawn
 * through the same arithmetic, and states its own magnification honestly
 * whenever it cannot be at 1:1 with the wall.
 *
 * ---------------------------------------------------------------------------
 * FOUR HANDLE MODES
 * ---------------------------------------------------------------------------
 *
 *   'original'   The handle is FIXED. A unique work has exactly one size, and
 *                pretending otherwise would be a lie told by a control. The
 *                handle is still focusable and still announces the size; it
 *                simply refuses to move, and says why.
 *
 *   'print'      MAGNETIC DETENTS at the sizes actually offered. Dragging
 *                between two detents is allowed and shows an em-dash instead of
 *                a price, because there is no such print and therefore no such
 *                price. Releasing always lands on a detent. This is the only
 *                place on the site that uses `--ease-detent`.
 *
 *   'licence'    CONTINUOUS. Any size between the minimum and the master. The
 *                price recomputes on every value.
 *
 *   'void'       Free-form, no detents, no upper anchor in the catalogue. Used
 *                by the commission brief, where the size is whatever the client
 *                asks for.
 *
 * ---------------------------------------------------------------------------
 * SCALE
 * ---------------------------------------------------------------------------
 *
 * The ruler's own scale is `trackWidth / (maxCm - minCm)` — it always fills the
 * space it is given, so a tick at 40cm is genuinely at 40/150ths of the track.
 * That scale is then compared with the museum's `--cm` and the ratio is printed
 * under the ruler: "true scale", "shown at 9.4× true scale", or "shown at
 * 1:2.1". The ruler is never silently magnified.
 *
 * ---------------------------------------------------------------------------
 * ACCESSIBILITY
 * ---------------------------------------------------------------------------
 *
 * The handle is a `role="slider"` with aria-valuemin / -valuemax / -valuenow in
 * centimetres and an aria-valuetext supplied by the host, which is expected to
 * read as a sentence: "40 by 50 centimetres, giclée print, 249 dollars".
 *
 *   Arrow keys      one detent (print) or one step (continuous)
 *   Shift + arrow   one fine step
 *   PageUp/Down     a coarse jump
 *   Home / End      the ends of the range
 *
 * Pointer input uses Pointer Events with setPointerCapture, so a drag survives
 * leaving the track, and works identically with mouse, pen and touch. The track
 * carries `touch-action: none` (in bench.css) so a touch drag sizes the work
 * rather than scrolling the page.
 *
 * ---------------------------------------------------------------------------
 * API
 * ---------------------------------------------------------------------------
 *
 *   const ruler = createRuler(mountElement, {
 *     id,                        // string, used to build element ids
 *     mode,                      // 'original' | 'print' | 'licence' | 'void'
 *     label,                     // accessible name for the slider
 *     minCm, maxCm, valueCm,
 *     detents,                   // [{ cm, label, id?, note?, disabled? }]
 *     stepCm, fineStepCm, pageStepCm,
 *     snapPx,                    // magnetic radius, default 18
 *     lockedReason,              // 'original' mode: why it will not move
 *     describe(cm, detent),      // -> aria-valuetext (REQUIRED for a real name)
 *     bubble(cm, detent),        // -> short text shown at the handle
 *     onInput(cm, detent),       // every change, including mid-drag
 *     onChange(cm, detent),      // settled value only (always a detent in print)
 *   });
 *
 *   ruler.value()                current value in centimetres
 *   ruler.detent()               the detent it is resting on, or null
 *   ruler.set(cm, opts)          { silent, snap, animate }
 *   ruler.update(patch)          re-configure mode / range / detents / value
 *   ruler.refresh()              re-measure and redraw (after a layout change)
 *   ruler.element                the root element
 *   ruler.destroy()
 */

import { el, announce, rafThrottle } from '../core/dom.js';
import { currentCm } from '../lib/scale.js';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/**
 * Measure the real value of `--cm`, in CSS pixels, by laying out a hundred of
 * them.
 *
 * `currentCm()` in lib/scale.js reads the property with getComputedStyle and
 * parses the result. That works for a plain length, but `--cm` is authored as
 * `clamp(0.18px, 0.34vh, 0.62px)` and is NOT registered with `@property`, so an
 * unregistered custom property comes back as its literal token stream —
 * "clamp(0.18px, 0.34vh, 0.62px)" — which parseFloat reads as 0.18 or NaN
 * depending on the engine. The value used for LAYOUT is the resolved one, and
 * measuring is the only way to see it.
 *
 * This matters here more than anywhere: a ruler that states its own
 * magnification against the wrong number is stating a falsehood, and the whole
 * point of the ruler is that the number under it is true. Registering `--cm`
 * with `@property` in tokens.css would make `currentCm()` correct and this
 * function redundant; it falls back to `currentCm()` if the probe cannot lay
 * out, so it degrades to today's behaviour rather than to zero.
 */
export function measureCm(host = document.body) {
  if (!host || !host.appendChild) return currentCm();
  const probe = document.createElement('div');
  probe.setAttribute('aria-hidden', 'true');
  probe.style.cssText =
    'position:absolute;left:-9999px;top:0;height:0;width:calc(100 * var(--cm));' +
    'pointer-events:none;visibility:hidden;';
  host.appendChild(probe);
  const px = probe.getBoundingClientRect().width / 100;
  probe.remove();
  return px > 0 ? px : currentCm();
}

/** Tick spacings a person actually reads. Anything else looks like a mistake. */
const MINOR_STEPS = [0.5, 1, 2, 5, 10, 20, 25, 50, 100, 200];
const MAJOR_STEPS = [1, 2, 5, 10, 20, 25, 50, 100, 200, 500, 1000];

/** Minimum pixels between minor ticks before they read as a solid grey block. */
const MIN_TICK_PX = 6;
/** Minimum pixels between labelled ticks before the numbers collide. */
const MIN_LABEL_PX = 52;

let seq = 0;

export function createRuler(mount, options = {}) {
  const id = options.id || `ruler-${++seq}`;

  const cfg = {
    mode: 'licence',
    label: 'Size',
    minCm: 1,
    maxCm: 100,
    valueCm: null,
    detents: [],
    stepCm: 1,
    fineStepCm: 0.1,
    pageStepCm: 10,
    snapPx: 18,
    lockedReason: '',
    describe: null,
    bubble: null,
    onInput: null,
    onChange: null,
    ...options,
  };

  let value = clamp(
    Number.isFinite(cfg.valueCm) ? cfg.valueCm : cfg.minCm,
    cfg.minCm,
    cfg.maxCm
  );
  let restingDetent = null;
  let trackPx = 0;
  let dragging = false;
  let lockNoticeAt = 0;

  // ---------------------------------------------------------------------
  // Markup
  // ---------------------------------------------------------------------
  const scaleEl = el('div', { class: 'ruler__scale', 'aria-hidden': 'true' });
  const detentEl = el('div', { class: 'ruler__detents', 'aria-hidden': 'true' });
  const fillEl = el('div', { class: 'ruler__fill', 'aria-hidden': 'true' });
  const bubbleEl = el('span', { class: 'ruler__bubble' });

  const handleEl = el(
    'div',
    {
      class: 'ruler__handle',
      role: 'slider',
      tabindex: '0',
      id: `${id}-handle`,
      'aria-label': cfg.label,
      'aria-orientation': 'horizontal',
    },
    el('span', { class: 'ruler__blade', 'aria-hidden': 'true' }),
    bubbleEl
  );

  const trackEl = el(
    'div',
    { class: 'ruler__track', id: `${id}-track` },
    fillEl,
    detentEl,
    handleEl
  );

  const noteEl = el('p', { class: 'ruler__note label', id: `${id}-note` });

  const root = el(
    'div',
    { class: 'ruler', 'data-mode': cfg.mode, id },
    scaleEl,
    trackEl,
    noteEl
  );

  handleEl.setAttribute('aria-describedby', `${id}-note`);
  mount.append(root);

  // ---------------------------------------------------------------------
  // Geometry
  // ---------------------------------------------------------------------
  const range = () => Math.max(0.0001, cfg.maxCm - cfg.minCm);
  const fraction = (cm) => (cm - cfg.minCm) / range();
  const cmAt = (fr) => cfg.minCm + fr * range();
  const pxPerCm = () => (trackPx > 0 ? trackPx / range() : 0);

  function measure() {
    trackPx = trackEl.clientWidth || 0;
  }

  /**
   * Honest magnification. `--cm` is the museum's own scale; if the ruler cannot
   * be drawn at it, the difference is stated rather than hidden.
   */
  function scaleNote() {
    const museum = measureCm(root.ownerDocument?.body || document.body);
    const here = pxPerCm();
    if (!(museum > 0) || !(here > 0)) return '';
    const ratio = here / museum;
    if (ratio > 0.95 && ratio < 1.05) return 'Ruler at true scale';
    if (ratio >= 1.05) return `Ruler shown at ${ratio.toFixed(1)}× true scale`;
    return `Ruler shown at 1:${(1 / ratio).toFixed(1)}`;
  }

  // ---------------------------------------------------------------------
  // Detents
  // ---------------------------------------------------------------------
  const enabledDetents = () => cfg.detents.filter((d) => !d.disabled);

  function nearestDetent(cm) {
    const list = enabledDetents();
    if (list.length === 0) return null;
    let best = list[0];
    let bestGap = Math.abs(list[0].cm - cm);
    for (const d of list) {
      const gap = Math.abs(d.cm - cm);
      if (gap < bestGap) { best = d; bestGap = gap; }
    }
    return best;
  }

  /** The detent the handle is actually resting on, within the magnetic radius. */
  function magneticDetent(cm) {
    const d = nearestDetent(cm);
    if (!d) return null;
    const px = pxPerCm();
    if (px <= 0) return d;
    return Math.abs(d.cm - cm) * px <= cfg.snapPx ? d : null;
  }

  function detentIndex(d) {
    const list = enabledDetents();
    return d ? list.findIndex((x) => x.cm === d.cm && x.id === d.id) : -1;
  }

  // ---------------------------------------------------------------------
  // Drawing
  // ---------------------------------------------------------------------
  function chooseSteps() {
    const px = pxPerCm();
    const span = range();
    const minor =
      MINOR_STEPS.find((s) => s * px >= MIN_TICK_PX) ??
      MINOR_STEPS[MINOR_STEPS.length - 1];
    const major =
      MAJOR_STEPS.find((s) => s >= minor * 2 && s * px >= MIN_LABEL_PX) ??
      Math.max(minor * 5, span);
    return { minor, major };
  }

  function drawScale() {
    if (trackPx <= 0) { scaleEl.replaceChildren(); return; }
    const { minor, major } = chooseSteps();
    const nodes = [];
    const start = Math.ceil(cfg.minCm / minor) * minor;
    // A hard cap: past a couple of hundred ticks the extra marks convey nothing
    // and the DOM cost is real on a phone.
    const count = Math.min(400, Math.floor((cfg.maxCm - start) / minor) + 1);

    for (let i = 0; i < count; i++) {
      const cm = start + i * minor;
      if (cm > cfg.maxCm + 1e-9) break;
      // Floating error accumulates over hundreds of additions; round to the
      // tenth of a millimetre, which is finer than anything measurable here.
      const at = Math.round(cm * 10000) / 10000;
      const isMajor = Math.abs(at / major - Math.round(at / major)) < 1e-6;
      const tick = el('span', {
        class: isMajor ? 'ruler__tick ruler__tick--major' : 'ruler__tick',
        style: { left: `${fraction(at) * 100}%` },
      });
      nodes.push(tick);
      if (isMajor) {
        nodes.push(
          el(
            'span',
            {
              class: 'ruler__tick-label num',
              style: { left: `${fraction(at) * 100}%` },
            },
            at >= 100 ? `${Math.round(at) / 100}m` : `${Math.round(at * 10) / 10}`
          )
        );
      }
    }
    scaleEl.replaceChildren(...nodes);
    noteEl.textContent = composeNote();
  }

  function composeNote() {
    const parts = [];
    const s = scaleNote();
    if (s) parts.push(s);
    if (cfg.mode === 'original' && cfg.lockedReason) parts.push(cfg.lockedReason);
    else if (cfg.mode === 'print') parts.push('Arrow keys step between the sizes offered');
    else if (cfg.mode === 'licence' || cfg.mode === 'void') {
      parts.push('Arrow keys ±1cm, shift for ±1mm, Page for ±10cm');
    }
    return parts.join(' · ');
  }

  function drawDetents() {
    if (cfg.mode !== 'print' || cfg.detents.length === 0) {
      detentEl.replaceChildren();
      return;
    }
    const px = pxPerCm();
    // Label as many detents as will fit without the labels touching.
    let lastLabelPx = -Infinity;
    const nodes = [];
    for (const d of cfg.detents) {
      if (d.cm < cfg.minCm - 1e-6 || d.cm > cfg.maxCm + 1e-6) continue;
      const fr = fraction(d.cm);
      const atPx = fr * trackPx;
      nodes.push(
        el('span', {
          class: 'ruler__detent',
          'data-disabled': d.disabled ? 'true' : null,
          'data-current': restingDetent && restingDetent.id === d.id ? 'true' : null,
          style: { left: `${fr * 100}%` },
        })
      );
      if (d.label && atPx - lastLabelPx >= 44) {
        lastLabelPx = atPx;
        nodes.push(
          el(
            'span',
            {
              class: 'ruler__detent-label num',
              'data-disabled': d.disabled ? 'true' : null,
              style: { left: `${fr * 100}%` },
            },
            d.label
          )
        );
      }
    }
    void px;
    detentEl.replaceChildren(...nodes);
  }

  function drawHandle() {
    const fr = clamp(fraction(value), 0, 1);
    handleEl.style.left = `${fr * 100}%`;
    fillEl.style.width = `${fr * 100}%`;
    handleEl.dataset.edge = fr < 0.08 ? 'start' : fr > 0.92 ? 'end' : '';

    handleEl.setAttribute('aria-valuemin', String(round1(cfg.minCm)));
    handleEl.setAttribute('aria-valuemax', String(round1(cfg.maxCm)));
    handleEl.setAttribute('aria-valuenow', String(round1(value)));
    const text = cfg.describe ? cfg.describe(value, restingDetent) : `${round1(value)} centimetres`;
    handleEl.setAttribute('aria-valuetext', text);

    bubbleEl.textContent = cfg.bubble
      ? cfg.bubble(value, restingDetent)
      : `${round1(value)} cm`;

    root.dataset.between =
      cfg.mode === 'print' && !restingDetent ? 'true' : 'false';

    // A locked handle stays focusable and stays announced; aria-disabled says it
    // will not move, which is exactly true, where `disabled` would remove it
    // from the tab order and take the size away from a keyboard reader too.
    if (cfg.mode === 'original') handleEl.setAttribute('aria-disabled', 'true');
    else handleEl.removeAttribute('aria-disabled');
  }

  const round1 = (n) => Math.round(n * 10) / 10;

  function draw() {
    drawScale();
    drawDetents();
    drawHandle();
  }

  // ---------------------------------------------------------------------
  // Value
  // ---------------------------------------------------------------------
  /**
   * @param {number} cm
   * @param {object} [opts]
   * @param {boolean} [opts.silent]   do not call onInput/onChange
   * @param {boolean} [opts.snap]     force a snap to the nearest detent
   * @param {boolean} [opts.settle]   also fire onChange
   * @param {boolean} [opts.animate]  transition the handle with --ease-detent
   */
  function setValue(cm, opts = {}) {
    let next = clamp(Number(cm), cfg.minCm, cfg.maxCm);
    if (!Number.isFinite(next)) return value;

    if (cfg.mode === 'print') {
      const target = opts.snap ? nearestDetent(next) : magneticDetent(next);
      if (target) {
        if (opts.animate && Math.abs(target.cm - next) * pxPerCm() > 1) {
          animateSnap();
        }
        next = target.cm;
        restingDetent = target;
      } else {
        restingDetent = null;
      }
    } else if (cfg.mode === 'original') {
      next = clamp(cfg.valueCm ?? value, cfg.minCm, cfg.maxCm);
      restingDetent = null;
    } else {
      restingDetent = null;
    }

    const changed = next !== value;
    value = next;
    drawHandle();
    if (cfg.mode === 'print') drawDetents();

    if (!opts.silent && (changed || opts.force)) cfg.onInput?.(value, restingDetent);
    if (!opts.silent && opts.settle) cfg.onChange?.(value, restingDetent);
    return value;
  }

  let snapTimer = null;
  function animateSnap() {
    handleEl.dataset.snapping = 'true';
    fillEl.dataset.snapping = 'true';
    clearTimeout(snapTimer);
    snapTimer = setTimeout(() => {
      delete handleEl.dataset.snapping;
      delete fillEl.dataset.snapping;
    }, 320);
  }

  // ---------------------------------------------------------------------
  // Pointer
  // ---------------------------------------------------------------------
  const applyPointer = rafThrottle((clientX) => {
    const rect = trackEl.getBoundingClientRect();
    if (rect.width <= 0) return;
    const fr = clamp((clientX - rect.left) / rect.width, 0, 1);
    setValue(cmAt(fr));
  });

  function onPointerDown(e) {
    if (cfg.mode === 'original') {
      noticeLock();
      return;
    }
    if (e.button != null && e.button !== 0) return;
    dragging = true;
    root.dataset.dragging = 'true';
    try { trackEl.setPointerCapture(e.pointerId); } catch { /* pen removed mid-press */ }
    handleEl.focus({ preventScroll: true });
    measure();
    applyPointer(e.clientX);
    e.preventDefault();
  }

  function onPointerMove(e) {
    if (!dragging) return;
    applyPointer(e.clientX);
  }

  function onPointerUp(e) {
    if (!dragging) return;
    dragging = false;
    delete root.dataset.dragging;
    try { trackEl.releasePointerCapture(e.pointerId); } catch { /* already released */ }
    applyPointer.cancel();
    const rect = trackEl.getBoundingClientRect();
    const fr = rect.width > 0 ? clamp((e.clientX - rect.left) / rect.width, 0, 1) : fraction(value);
    setValue(cmAt(fr), { snap: cfg.mode === 'print', settle: true, animate: true, force: true });
  }

  // ---------------------------------------------------------------------
  // Keyboard
  // ---------------------------------------------------------------------
  function noticeLock() {
    const now = Date.now();
    if (now - lockNoticeAt < 1200) return;
    lockNoticeAt = now;
    if (cfg.lockedReason) announce(cfg.lockedReason);
  }

  function stepBy(direction, e) {
    if (cfg.mode === 'print') {
      const list = enabledDetents();
      if (list.length === 0) return;
      const current = restingDetent || nearestDetent(value);
      let idx = detentIndex(current);
      if (idx < 0) idx = 0;
      const next = clamp(idx + direction, 0, list.length - 1);
      setValue(list[next].cm, { snap: true, settle: true, animate: true, force: true });
      return;
    }
    const amount = e.shiftKey ? cfg.fineStepCm : cfg.stepCm;
    setValue(value + direction * amount, { settle: true, force: true });
  }

  function pageBy(direction) {
    if (cfg.mode === 'print') {
      const list = enabledDetents();
      if (list.length === 0) return;
      const current = restingDetent || nearestDetent(value);
      let idx = detentIndex(current);
      if (idx < 0) idx = 0;
      const next = clamp(idx + direction * 3, 0, list.length - 1);
      setValue(list[next].cm, { snap: true, settle: true, animate: true, force: true });
      return;
    }
    setValue(value + direction * cfg.pageStepCm, { settle: true, force: true });
  }

  function onKeyDown(e) {
    const keys = [
      'ArrowRight', 'ArrowUp', 'ArrowLeft', 'ArrowDown',
      'PageUp', 'PageDown', 'Home', 'End',
    ];
    if (!keys.includes(e.key)) return;

    if (cfg.mode === 'original') {
      e.preventDefault();
      noticeLock();
      return;
    }
    e.preventDefault();

    switch (e.key) {
      case 'ArrowRight':
      case 'ArrowUp':
        stepBy(1, e);
        break;
      case 'ArrowLeft':
      case 'ArrowDown':
        stepBy(-1, e);
        break;
      case 'PageUp':
        pageBy(1);
        break;
      case 'PageDown':
        pageBy(-1);
        break;
      case 'Home':
        setValue(cfg.mode === 'print' ? (enabledDetents()[0]?.cm ?? cfg.minCm) : cfg.minCm,
          { snap: cfg.mode === 'print', settle: true, animate: true, force: true });
        break;
      case 'End': {
        const list = enabledDetents();
        setValue(cfg.mode === 'print' ? (list[list.length - 1]?.cm ?? cfg.maxCm) : cfg.maxCm,
          { snap: cfg.mode === 'print', settle: true, animate: true, force: true });
        break;
      }
      default:
        break;
    }
  }

  trackEl.addEventListener('pointerdown', onPointerDown);
  trackEl.addEventListener('pointermove', onPointerMove);
  trackEl.addEventListener('pointerup', onPointerUp);
  trackEl.addEventListener('pointercancel', onPointerUp);
  handleEl.addEventListener('keydown', onKeyDown);
  // A click on the handle must not also be read as a track click.
  handleEl.addEventListener('pointerdown', (e) => e.stopPropagation());
  handleEl.addEventListener('dragstart', (e) => e.preventDefault());

  // ---------------------------------------------------------------------
  // Resize
  // ---------------------------------------------------------------------
  const redraw = rafThrottle(() => { measure(); draw(); });
  let observer = null;
  if (typeof ResizeObserver === 'function') {
    observer = new ResizeObserver(redraw);
    observer.observe(trackEl);
  } else {
    window.addEventListener('resize', redraw);
  }

  measure();
  if (cfg.mode === 'print') {
    const d = magneticDetent(value) || nearestDetent(value);
    if (d) { value = d.cm; restingDetent = d; }
  }
  draw();

  // ---------------------------------------------------------------------
  // Public handle
  // ---------------------------------------------------------------------
  return {
    element: root,
    handle: handleEl,
    value: () => value,
    detent: () => restingDetent,
    mode: () => cfg.mode,
    set: (cm, opts) => setValue(cm, opts),
    focus: () => handleEl.focus(),

    /**
     * Re-configure in place. Any of mode, label, minCm, maxCm, detents,
     * valueCm, lockedReason, describe, bubble may be supplied; the value is
     * re-clamped and re-snapped and the ruler is redrawn.
     */
    update(patch = {}) {
      Object.assign(cfg, patch);
      root.dataset.mode = cfg.mode;
      handleEl.setAttribute('aria-label', cfg.label);
      if (cfg.mode === 'original') handleEl.setAttribute('aria-disabled', 'true');
      else handleEl.removeAttribute('aria-disabled');
      measure();
      const target = Object.prototype.hasOwnProperty.call(patch, 'valueCm')
        ? patch.valueCm
        : value;
      value = clamp(Number(target), cfg.minCm, cfg.maxCm);
      if (cfg.mode === 'print') {
        const d = nearestDetent(value);
        if (d) { value = d.cm; restingDetent = d; } else restingDetent = null;
      } else {
        restingDetent = null;
      }
      draw();
      return value;
    },

    refresh() { measure(); draw(); },

    destroy() {
      clearTimeout(snapTimer);
      applyPointer.cancel();
      redraw.cancel();
      observer?.disconnect();
      window.removeEventListener('resize', redraw);
      trackEl.removeEventListener('pointerdown', onPointerDown);
      trackEl.removeEventListener('pointermove', onPointerMove);
      trackEl.removeEventListener('pointerup', onPointerUp);
      trackEl.removeEventListener('pointercancel', onPointerUp);
      handleEl.removeEventListener('keydown', onKeyDown);
      root.remove();
    },
  };
}

/**
 * Build the detent list for a print, from the sizes a material can actually
 * produce and the work's own proportion.
 *
 * Prints are made to the proportion of the work, not cropped to a paper size,
 * so the offered sizes are a ladder on the LONG edge and the short edge follows.
 * Sizes past the material's maximum are included but marked disabled, with the
 * reason, rather than quietly removed — a buyer who wanted the big one deserves
 * to be told which material can make it.
 *
 * @param {number} aspect        width / height of the work
 * @param {number} maxLongInches the material's limit
 * @param {number[]} [ladderInches]
 * @returns {Array<{id,cm,inches,label,widthIn,heightIn,disabled,note}>}
 */
export function printDetents(aspect, maxLongInches, ladderInches = [8, 10, 12, 16, 20, 24, 30, 36, 44, 52, 60]) {
  const portrait = aspect < 1;
  return ladderInches.map((long) => {
    const short = long * (portrait ? aspect : 1 / aspect);
    const widthIn = portrait ? short : long;
    const heightIn = portrait ? long : short;
    const disabled = long > maxLongInches;
    return {
      id: `s${long}`,
      inches: long,
      cm: long * 2.54,
      widthIn,
      heightIn,
      label: `${long}″`,
      disabled,
      note: disabled ? `Past this material's ${maxLongInches}″ limit.` : null,
    };
  });
}
