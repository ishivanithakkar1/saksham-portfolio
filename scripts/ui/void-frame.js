/**
 * THE VOID FRAME — stating a size by drawing it.
 *
 * A commission brief that asks "what size?" with two number fields gets two
 * numbers back, and the buyer has no idea whether they are the right ones. Most
 * people cannot picture 110 × 85 cm. Everyone can picture a rectangle on a wall
 * next to a door they have walked through ten thousand times.
 *
 * So the brief opens on an empty hairline frame on a bare wall, and the size
 * requirement is captured as a gesture: drag the frame until it is the size the
 * space needs.
 *
 * ---------------------------------------------------------------------------
 * WHAT MAKES IT TRUE RATHER THAN DECORATIVE
 * ---------------------------------------------------------------------------
 *
 * SCALE. Everything inside the stage is measured through one local --cm, in
 * exactly the way tokens.css defines it for the rest of the museum. The stage
 * overrides --cm on itself — the same mechanism scale.js uses when a visitor
 * calibrates their wall — so that the frame, the doorway, the figure and the
 * scale bar are all in correct proportion to each other and to a real room. The
 * override is scoped to the stage and never touches the document.
 *
 * The wall is a real wall: the buyer says how wide theirs is, and the scale
 * follows from it. Widening the wall makes the frame smaller on screen, which
 * is the correct and slightly disconcerting truth about hanging a small work in
 * a large room. Their stored site-wide calibration, if they have set one, is
 * the default.
 *
 * THE HANG LINE. The frame's vertical centre sits on --centre-line, and the
 * floor is drawn 152cm below it — the museum standard hanging height, and the
 * same line every work on this site is centred on. That single decision is what
 * puts the doorway and the figure at believable heights without any of them
 * being fudged.
 *
 * RESIZE IS SYMMETRIC. Dragging an edge moves that edge under your pointer
 * exactly, and the opposite edge mirrors it, because the work stays centred on
 * the hang line and on the wall. It is what actually happens when you decide a
 * painting should be bigger.
 *
 * ---------------------------------------------------------------------------
 * KEYBOARD
 * ---------------------------------------------------------------------------
 *
 * Eight pointer handles are drawn. Two of them — the right edge and the bottom
 * edge — are also the keyboard interface, as a pair of `role="slider"` widgets
 * for width and height, following the APG slider pattern: arrows step, Shift or
 * PageUp/PageDown steps coarsely, Home and End go to the limits, and
 * aria-valuetext speaks the size in both units with a human comparison.
 *
 * The other six handles are removed from the tab order and hidden from
 * assistive technology, because they are exactly redundant: dragging the left
 * edge and dragging the right edge produce the identical size, and a corner is
 * the two sliders at once. Six extra stops that do nothing new is a worse
 * experience than two that do everything.
 */

import { el, on, bag, announce, rafThrottle, debounce } from '../core/dom.js';
import { cmToInches, inchesToCm } from '../lib/pricing.js';
import { chooseScaleBar, sizeComparison, loadCalibration, formatDimensions } from '../lib/scale.js';
import { MIN_CM, MAX_CM, RATIO_PRESETS, ratioById, orientationOf } from '../commerce/brief.js';

/** Museum hanging height: the centre of the work, in cm above the floor. */
const HANG_CM = 152;

/** Floor to ceiling for the drawn room. A generous domestic ceiling. */
const ROOM_HEIGHT_CM = 265;

/** The reference objects, at their real sizes. */
const DOOR_CM = { width: 82, height: 203 };
const FIGURE_CM = { width: 46, height: 170 };

/** Wall widths the buyer can choose between, in cm. */
const WALL_MIN_CM = 150;
const WALL_MAX_CM = 800;
const WALL_DEFAULT_CM = 360;

/** Padding kept between the frame and the edge of the stage, in px. */
const EDGE_PAD = 18;

/** Step sizes, in the unit currently on show. */
const STEPS_BY_UNIT = {
  cm: { fine: 1, coarse: 10 },
  in: { fine: 0.5, coarse: 5 },
};

/** The eight handles. `x`/`y` say which dimensions the handle drives. */
const HANDLES = [
  { id: 'nw', x: true, y: true, label: 'top left corner' },
  { id: 'n', x: false, y: true, label: 'top edge' },
  { id: 'ne', x: true, y: true, label: 'top right corner' },
  { id: 'e', x: true, y: false, label: 'right edge', slider: 'width' },
  { id: 'se', x: true, y: true, label: 'bottom right corner' },
  { id: 's', x: false, y: true, label: 'bottom edge', slider: 'height' },
  { id: 'sw', x: true, y: true, label: 'bottom left corner' },
  { id: 'w', x: true, y: false, label: 'left edge' },
];

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const round1 = (n) => Math.round(n * 10) / 10;

/** Display value for a cm measurement in the chosen unit. */
const toDisplay = (cm, unit) => (unit === 'in' ? round1(cmToInches(cm)) : Math.round(cm));
const fromDisplay = (value, unit) => (unit === 'in' ? inchesToCm(value) : value);

/**
 * Create the void.
 *
 * @param {HTMLElement} mountEl        container; its contents are replaced
 * @param {object} options
 * @param {number} options.widthCm
 * @param {number} options.heightCm
 * @param {string} [options.unit]      'cm' | 'in'
 * @param {string} [options.ratio]     a RATIO_PRESETS id
 * @param {number|null} [options.wallCm]
 * @param {Function} [options.onChange] (state, { commit }) => void
 * @param {string} [options.idPrefix]  so two voids on one page keep unique ids
 * @returns {{ destroy(): void, get(): object, set(patch): void, element: HTMLElement }}
 */
export function createVoidFrame(mountEl, options = {}) {
  const cleanup = bag();
  const uid = options.idPrefix || `void-${Math.random().toString(36).slice(2, 8)}`;

  const state = {
    widthCm: clamp(Number(options.widthCm) || 90, MIN_CM, MAX_CM),
    heightCm: clamp(Number(options.heightCm) || 70, MIN_CM, MAX_CM),
    unit: options.unit === 'in' ? 'in' : 'cm',
    ratio: RATIO_PRESETS.some((r) => r.id === options.ratio) ? options.ratio : 'free',
    wallCm: Number(options.wallCm) || loadCalibration().wallCm || WALL_DEFAULT_CM,
    showFigure: true,
    showDoor: true,
  };

  /** Recomputed on every stage resize; the drag maths depends on all of it. */
  let geom = { cm: 1, stageW: 0, stageH: 0, maxWidthCm: MAX_CM, maxHeightCm: MAX_CM, hangY: 0 };

  /** Set by destroy(). Anything still in flight has to check it. */
  let destroyed = false;

  const onChange = typeof options.onChange === 'function' ? options.onChange : () => {};

  /* ---------------------------------------------------------------------
     Markup
     ------------------------------------------------------------------ */

  const stage = el('div', {
    class: 'void-stage',
    dataset: { voidStage: '' },
  });

  const cove = el('div', { class: 'void-cove', 'aria-hidden': 'true' });

  const ground = el('div', { class: 'void-ground', 'aria-hidden': 'true' });

  const figure = el('div', { class: 'void-ref void-ref--figure', 'aria-hidden': 'true' });
  figure.innerHTML = FIGURE_SVG;

  const door = el('div', { class: 'void-ref void-ref--door', 'aria-hidden': 'true' });
  door.innerHTML = DOOR_SVG;

  ground.append(door, figure);

  const hangLine = el('div', { class: 'void-hangline', 'aria-hidden': 'true' });

  const frame = el('div', {
    class: 'void-frame',
    dataset: { voidFrame: '' },
    // A group, not role="img": an img's descendants are presentational, which
    // would take the two sliders inside it straight out of the accessibility
    // tree. The group carries the summary; the sliders carry the controls.
    role: 'group',
    'aria-label': 'The void: an empty frame at the size you have set.',
  });

  const inner = el('span', { class: 'void-frame__inner', 'aria-hidden': 'true' });
  const caption = el('span', { class: 'void-frame__caption mono', 'aria-hidden': 'true' });
  frame.append(inner, caption);

  const handleEls = new Map();
  for (const h of HANDLES) {
    const isSlider = Boolean(h.slider);
    const node = el('div', {
      class: `void-handle void-handle--${h.id}${isSlider ? ' void-handle--slider' : ''}`,
      dataset: { handle: h.id },
      tabindex: isSlider ? '0' : '-1',
      ...(isSlider
        ? {
          role: 'slider',
          id: `${uid}-${h.slider}`,
          'aria-orientation': h.slider === 'width' ? 'horizontal' : 'vertical',
          'aria-describedby': `${uid}-help`,
        }
        : { 'aria-hidden': 'true' }),
    });
    handleEls.set(h.id, node);
    frame.append(node);
  }

  const scaleBar = el('div', { class: 'void-scalebar', dataset: { voidRuler: '' }, 'aria-hidden': 'true' });

  stage.append(cove, ground, hangLine, frame, scaleBar);

  /* ---- the readout, and the instructions the sliders point at ---------- */

  const readout = el('p', { class: 'void-readout', dataset: { voidReadout: '' } });
  const readoutSize = el('span', { class: 'void-readout__size price' });
  const readoutAlt = el('span', { class: 'void-readout__alt mono' });
  const readoutComparison = el('span', { class: 'void-readout__comparison' });
  readout.append(readoutSize, readoutAlt, readoutComparison);

  const help = el('p', {
    class: 'void-help',
    id: `${uid}-help`,
  }, 'Arrow keys resize by one unit, Shift or Page Up and Page Down by ten, Home and End go to the smallest and largest that fit this wall. Dragging an edge moves it under your pointer; the opposite edge mirrors it, because the work stays centred on the hanging line.');

  /* ---- controls -------------------------------------------------------- */

  const unitField = radioFieldset({
    legend: 'Units',
    name: `${uid}-unit`,
    className: 'void-control void-control--units',
    options: [
      { value: 'cm', label: 'Centimetres' },
      { value: 'in', label: 'Inches' },
    ],
    value: state.unit,
  });

  const orientationField = radioFieldset({
    legend: 'Orientation',
    name: `${uid}-orientation`,
    className: 'void-control void-control--orientation',
    options: [
      { value: 'portrait', label: 'Portrait' },
      { value: 'landscape', label: 'Landscape' },
      { value: 'square', label: 'Square' },
    ],
    value: orientationOf(state.widthCm, state.heightCm),
  });

  const ratioField = radioFieldset({
    legend: 'Proportion',
    name: `${uid}-ratio`,
    className: 'void-control void-control--ratio',
    options: RATIO_PRESETS.map((r) => ({ value: r.id, label: r.label })),
    value: state.ratio,
    hint: 'Locking a proportion makes both dimensions move together.',
  });

  const wallInput = el('input', {
    type: 'range',
    id: `${uid}-wall`,
    min: String(WALL_MIN_CM),
    max: String(WALL_MAX_CM),
    step: '10',
    value: String(Math.round(state.wallCm)),
    class: 'void-wall__input',
  });
  const wallOutput = el('output', { class: 'void-wall__value mono', for: `${uid}-wall` });
  const wallField = el('div', { class: 'void-control void-control--wall' },
    el('label', { class: 'label', for: `${uid}-wall` }, 'Your wall'),
    wallInput,
    wallOutput,
    el('p', { class: 'void-control__hint' }, 'How wide is the wall this will hang on? Everything on the wall is drawn to that scale.'));

  const figureToggle = checkbox(`${uid}-figure`, 'Standing figure, 170 cm', state.showFigure);
  const doorToggle = checkbox(`${uid}-door`, 'Doorway, 203 cm', state.showDoor);
  const refField = el('fieldset', { class: 'void-control void-control--refs' },
    el('legend', { class: 'label' }, 'For reference'),
    figureToggle.wrapper,
    doorToggle.wrapper);

  const controls = el('div', { class: 'void-controls' },
    unitField.fieldset, orientationField.fieldset, ratioField.fieldset, wallField, refField);

  /* The download studio's ruler, in VOID mode, mounts here. See tryRuler(). */
  const rulerMount = el('div', { class: 'void-ruler', dataset: { voidRulerMount: '' } });

  const root = el('div', { class: 'void', dataset: { void: '' } },
    stage,
    el('div', { class: 'void-panel' }, readout, rulerMount, help, controls));

  mountEl.replaceChildren(root);

  /* ---------------------------------------------------------------------
     Geometry
     ------------------------------------------------------------------ */

  /**
   * Work out how many CSS pixels one real centimetre gets, from the stage's
   * measured size and the wall the buyer says they have.
   *
   * Both axes constrain it: the wall has to fit across, and floor to ceiling
   * has to fit down. The smaller wins, so the room is always wholly visible.
   */
  function measure() {
    const rect = stage.getBoundingClientRect();
    const stageW = rect.width;
    const stageH = rect.height;

    /**
     * A stage with no size is a stage that is not on screen - detached during a
     * teardown, inside a hidden step, or measured before the first layout. Its
     * measurements are all zero, and taking them at face value would compute a
     * maximum of MIN_CM and quietly collapse the size the buyer has already
     * chosen down to twelve centimetres. So an unmeasurable stage keeps the last
     * good geometry and changes nothing.
     */
    if (!(stageW > 40 && stageH > 40)) return geom;
    const cm = Math.max(0.35, Math.min(stageW / state.wallCm, stageH / ROOM_HEIGHT_CM));

    stage.style.setProperty('--cm', `${cm.toFixed(4)}px`);
    // The room's fixed dimensions, handed to CSS so the floor, the ceiling and
    // the reference objects are positioned from the same numbers as the maths.
    stage.style.setProperty('--hang-cm', String(HANG_CM));
    stage.style.setProperty('--room-h-cm', String(ROOM_HEIGHT_CM));
    stage.style.setProperty('--door-w-cm', String(DOOR_CM.width));
    stage.style.setProperty('--door-h-cm', String(DOOR_CM.height));
    stage.style.setProperty('--figure-w-cm', String(FIGURE_CM.width));
    stage.style.setProperty('--figure-h-cm', String(FIGURE_CM.height));

    // The hang line, measured rather than assumed: --centre-line is a viewport
    // unit and the stage is not always the whole viewport.
    const hangY = frameCentreY(rect);

    const maxWidthCm = clamp((stageW - EDGE_PAD * 2) / cm, MIN_CM, MAX_CM);
    const maxHeightCm = clamp((2 * (hangY - EDGE_PAD)) / cm, MIN_CM, MAX_CM);

    geom = { cm, stageW, stageH, maxWidthCm, maxHeightCm, hangY, rect };
    return geom;
  }

  /** Distance in px from the top of the stage to the hanging line. */
  function frameCentreY(rect) {
    const declared = parseFloat(getComputedStyle(hangLine).top);
    if (Number.isFinite(declared) && declared > 0 && declared < rect.height) return declared;
    return rect.height * 0.48;
  }

  /* ---------------------------------------------------------------------
     Applying state to the DOM
     ------------------------------------------------------------------ */

  const widthSlider = handleEls.get('e');
  const heightSlider = handleEls.get('s');

  function valueText() {
    const cmText = formatDimensions(state.widthCm, state.heightCm, 'cm');
    const inText = formatDimensions(state.widthCm, state.heightCm, 'in');
    return `${cmText}, ${inText}. ${sizeComparison(state.heightCm)}.`;
  }

  function paint() {
    frame.style.setProperty('--void-w', String(state.widthCm));
    frame.style.setProperty('--void-h', String(state.heightCm));

    const primary = state.unit === 'cm'
      ? formatDimensions(state.widthCm, state.heightCm, 'cm')
      : formatDimensions(state.widthCm, state.heightCm, 'in');
    const secondary = state.unit === 'cm'
      ? formatDimensions(state.widthCm, state.heightCm, 'in')
      : formatDimensions(state.widthCm, state.heightCm, 'cm');

    readoutSize.textContent = primary;
    readoutAlt.textContent = secondary;
    readoutComparison.textContent = sizeComparison(state.heightCm);
    caption.textContent = primary;

    frame.setAttribute('aria-label', `The void, an empty frame. ${valueText()}`);

    const unitLabel = state.unit === 'cm' ? 'centimetres' : 'inches';
    setSlider(widthSlider, {
      label: `Width in ${unitLabel}`,
      now: toDisplay(state.widthCm, state.unit),
      min: toDisplay(MIN_CM, state.unit),
      max: toDisplay(geom.maxWidthCm, state.unit),
      text: `Width ${toDisplay(state.widthCm, state.unit)} ${state.unit}. ${valueText()}`,
    });
    setSlider(heightSlider, {
      label: `Height in ${unitLabel}`,
      now: toDisplay(state.heightCm, state.unit),
      min: toDisplay(MIN_CM, state.unit),
      max: toDisplay(geom.maxHeightCm, state.unit),
      text: `Height ${toDisplay(state.heightCm, state.unit)} ${state.unit}. ${valueText()}`,
    });

    // Orientation radios follow the shape rather than dictating it.
    const orient = orientationOf(state.widthCm, state.heightCm);
    orientationField.set(orient);

    wallOutput.textContent = `${Math.round(state.wallCm)} cm · ${round1(state.wallCm / 100)} m`;
    figure.hidden = !state.showFigure;
    door.hidden = !state.showDoor;

    paintScaleBar();
  }

  function setSlider(node, { label, now, min, max, text }) {
    node.setAttribute('aria-label', label);
    node.setAttribute('aria-valuenow', String(now));
    node.setAttribute('aria-valuemin', String(min));
    node.setAttribute('aria-valuemax', String(max));
    node.setAttribute('aria-valuetext', text);
  }

  /* ---------------------------------------------------------------------
     The scale bar

     scripts/ui/ruler.js belongs to the download studio and is the right thing
     to show here, so it is asked for first. It is another unit's file and may
     not exist yet in this working tree, so the import is dynamic and its
     absence is not an error: the fallback below is a complete, correct scale
     bar built from the same chooseScaleBar() the ruler itself uses.
     ------------------------------------------------------------------ */

  let rulerInstance = null;
  let rulerMax = null;
  /** Guards the two-way binding: the ruler must not answer its own echo. */
  let syncing = false;

  async function tryRuler() {
    try {
      const mod = await import('./ruler.js');
      // The import is asynchronous, and a visitor can leave the step before it
      // resolves. Mounting a live control into a detached container - and then
      // letting it call back into a stage that no longer measures - is exactly
      // how a size gets silently rewritten.
      if (destroyed || typeof mod.createRuler !== 'function') return false;
      rulerInstance = mod.createRuler(rulerMount, {
        id: `${uid}-ruler`,
        mode: 'void',
        label: 'Width, measured on the ruler',
        minCm: MIN_CM,
        maxCm: geom.maxWidthCm,
        valueCm: state.widthCm,
        stepCm: 1,
        fineStepCm: 0.5,
        pageStepCm: 10,
        describe: (cm) => `Width ${Math.round(cm)} centimetres, ${round1(cmToInches(cm))} inches. The void is ${valueText()}`,
        bubble: (cm) => (state.unit === 'in' ? `${round1(cmToInches(cm))} in` : `${Math.round(cm)} cm`),
        onInput: (cm) => {
          if (syncing || destroyed) return;
          measure();
          setSize(cm, state.heightCm, { driver: 'width', quiet: true });
        },
        onChange: (cm) => {
          if (syncing || destroyed) return;
          measure();
          setSize(cm, state.heightCm, { commit: true, driver: 'width', quiet: true });
        },
      });
      rulerMax = geom.maxWidthCm;
      // The ruler carries its own ticks and its own honest statement of
      // magnification, which is strictly better than the corner bar. The bar
      // stays in the markup only as the fallback for a build without it.
      scaleBar.hidden = true;
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Keep the ruler and the frame showing one value.
   *
   * `silent` on the way in, so setting the ruler from the frame does not fire
   * onInput straight back at us; `syncing` as well, because update() re-clamps
   * and can emit on its own.
   */
  function paintScaleBar() {
    if (rulerInstance) {
      try {
        syncing = true;
        if (rulerMax !== geom.maxWidthCm) {
          rulerMax = geom.maxWidthCm;
          rulerInstance.update({ maxCm: geom.maxWidthCm, valueCm: state.widthCm });
        } else if (Math.abs(rulerInstance.value() - state.widthCm) > 0.05) {
          rulerInstance.set(state.widthCm, { silent: true });
        }
        return;
      } catch {
        rulerInstance = null;
        scaleBar.hidden = false;
      } finally {
        syncing = false;
      }
    }
    const bar = chooseScaleBar(geom.stageW || 400, stage);
    scaleBar.style.setProperty('--bar-cm', String(bar.cm));
    scaleBar.textContent = bar.label;
  }

  /* ---------------------------------------------------------------------
     Changing the size
     ------------------------------------------------------------------ */

  const announceSize = debounce(() => {
    announce(`Void set to ${valueText()}`);
  }, 500);
  cleanup(() => announceSize.cancel());

  /**
   * Apply a proposed size, honouring the ratio lock and the limits of the wall
   * in view, then repaint and tell the caller.
   */
  function setSize(nextW, nextH, { commit = false, driver = null, quiet = false } = {}) {
    if (destroyed) return;
    const lock = ratioById(state.ratio).ratio;
    let w = nextW;
    let h = nextH;

    if (lock) {
      if (driver === 'height') w = h * lock;
      else h = w / lock;
    }

    w = clamp(w, MIN_CM, geom.maxWidthCm);
    h = clamp(h, MIN_CM, geom.maxHeightCm);

    if (lock) {
      // Re-derive after clamping so the lock is never quietly broken; if the
      // ratio cannot fit the wall at all, width gives way rather than height,
      // because height is the constrained axis in every stage we draw.
      h = clamp(w / lock, MIN_CM, geom.maxHeightCm);
      w = clamp(h * lock, MIN_CM, geom.maxWidthCm);
    }

    const changed = Math.abs(w - state.widthCm) > 0.05 || Math.abs(h - state.heightCm) > 0.05;
    state.widthCm = Math.round(w * 10) / 10;
    state.heightCm = Math.round(h * 10) / 10;
    paint();
    if (changed || commit) {
      onChange(snapshot(), { commit });
      if (!quiet) announceSize();
    }
  }

  const paintThrottled = rafThrottle((w, h, driver) => setSize(w, h, { driver, quiet: true }));

  function snapshot() {
    return {
      widthCm: state.widthCm,
      heightCm: state.heightCm,
      unit: state.unit,
      ratio: state.ratio,
      wallCm: state.wallCm,
      orientation: orientationOf(state.widthCm, state.heightCm),
    };
  }

  /* ---------------------------------------------------------------------
     Pointer dragging
     ------------------------------------------------------------------ */

  let drag = null;

  function onPointerDown(event) {
    const node = event.target.closest('[data-handle]');
    if (!node || !frame.contains(node)) return;
    const spec = HANDLES.find((h) => h.id === node.dataset.handle);
    if (!spec) return;

    measure();
    const rect = frame.getBoundingClientRect();
    drag = {
      spec,
      node,
      cx: rect.left + rect.width / 2,
      cy: rect.top + rect.height / 2,
      pointerId: event.pointerId,
    };
    try { node.setPointerCapture(event.pointerId); } catch { /* capture is a nicety */ }
    stage.dataset.dragging = 'true';
    event.preventDefault();
  }

  function onPointerMove(event) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const { spec, cx, cy } = drag;
    const cm = geom.cm;

    // Half-dimensions, because the frame is centred: the edge you are holding
    // sits exactly under the pointer.
    const halfW = Math.abs(event.clientX - cx) / cm;
    const halfH = Math.abs(event.clientY - cy) / cm;

    const lock = ratioById(state.ratio).ratio;
    let w = spec.x ? halfW * 2 : state.widthCm;
    let h = spec.y ? halfH * 2 : state.heightCm;
    let driver = spec.x && !spec.y ? 'width' : (spec.y && !spec.x ? 'height' : null);

    if (lock && spec.x && spec.y) {
      // A corner under a ratio lock follows whichever axis the pointer has
      // pushed furthest, so the frame never fights the hand holding it.
      const fromX = halfW * 2;
      const fromY = halfH * 2 * lock;
      w = Math.max(fromX, fromY);
      driver = 'width';
    }

    paintThrottled(w, h, driver);
    event.preventDefault();
  }

  function endDrag(event) {
    if (!drag || (event && event.pointerId !== drag.pointerId)) return;
    try { drag.node.releasePointerCapture(drag.pointerId); } catch { /* already released */ }
    drag = null;
    delete stage.dataset.dragging;
    setSize(state.widthCm, state.heightCm, { commit: true });
  }

  cleanup(on(frame, 'pointerdown', onPointerDown));
  cleanup(on(frame, 'pointermove', onPointerMove));
  cleanup(on(frame, 'pointerup', endDrag));
  cleanup(on(frame, 'pointercancel', endDrag));

  /* ---------------------------------------------------------------------
     Keyboard
     ------------------------------------------------------------------ */

  function onKeyDown(event) {
    const node = event.target.closest('[data-handle]');
    if (!node) return;
    const spec = HANDLES.find((h) => h.id === node.dataset.handle);
    if (!spec || !spec.slider) return;

    const steps = STEPS_BY_UNIT[state.unit];
    const isWidth = spec.slider === 'width';
    const currentCm = isWidth ? state.widthCm : state.heightCm;
    const maxCm = isWidth ? geom.maxWidthCm : geom.maxHeightCm;
    const step = fromDisplay(event.shiftKey ? steps.coarse : steps.fine, state.unit);
    const coarse = fromDisplay(steps.coarse, state.unit);

    let next = null;
    switch (event.key) {
      case 'ArrowRight': case 'ArrowUp': next = currentCm + step; break;
      case 'ArrowLeft': case 'ArrowDown': next = currentCm - step; break;
      case 'PageUp': next = currentCm + coarse; break;
      case 'PageDown': next = currentCm - coarse; break;
      case 'Home': next = MIN_CM; break;
      case 'End': next = maxCm; break;
      default: return;
    }

    event.preventDefault();
    measure();
    if (isWidth) setSize(next, state.heightCm, { commit: true, driver: 'width', quiet: true });
    else setSize(state.widthCm, next, { commit: true, driver: 'height', quiet: true });
  }

  cleanup(on(frame, 'keydown', onKeyDown));

  /* ---------------------------------------------------------------------
     Controls
     ------------------------------------------------------------------ */

  cleanup(on(unitField.fieldset, 'change', () => {
    state.unit = unitField.value() === 'in' ? 'in' : 'cm';
    paint();
    onChange(snapshot(), { commit: true });
    announce(`Units are now ${state.unit === 'cm' ? 'centimetres' : 'inches'}. ${valueText()}`);
  }));

  cleanup(on(orientationField.fieldset, 'change', () => {
    const want = orientationField.value();
    measure();
    const long = Math.max(state.widthCm, state.heightCm);
    const short = Math.min(state.widthCm, state.heightCm);
    if (want === 'square') {
      const side = Math.min(short, geom.maxWidthCm, geom.maxHeightCm);
      state.ratio = 'square';
      ratioField.set('square');
      setSize(side, side, { commit: true, quiet: true });
    } else {
      if (state.ratio !== 'free') { state.ratio = 'free'; ratioField.set('free'); }
      // Turning a square into a portrait by swapping its sides does nothing, so
      // a square opens to 4:5 on the long edge it already has. Any other shape
      // keeps both of its dimensions and only changes which way up they are.
      const shortSide = Math.abs(long - short) < 0.6 ? Math.max(MIN_CM, round1(long * 0.8)) : short;
      if (want === 'portrait') setSize(shortSide, long, { commit: true, quiet: true });
      else setSize(long, shortSide, { commit: true, quiet: true });
    }
    announce(`${want}. ${valueText()}`);
  }));

  cleanup(on(ratioField.fieldset, 'change', () => {
    state.ratio = ratioField.value();
    measure();
    const lock = ratioById(state.ratio).ratio;
    if (lock) {
      // Preserve the area the buyer has already settled on, so locking a
      // proportion reshapes the void rather than resetting it.
      const area = state.widthCm * state.heightCm;
      const h = Math.sqrt(area / lock);
      setSize(h * lock, h, { commit: true, driver: 'height', quiet: true });
      announce(`Proportion locked to ${ratioById(state.ratio).label}. ${valueText()}`);
    } else {
      setSize(state.widthCm, state.heightCm, { commit: true, quiet: true });
      announce('Proportion unlocked. Width and height move independently.');
    }
  }));

  const onWall = () => {
    state.wallCm = clamp(Number(wallInput.value) || WALL_DEFAULT_CM, WALL_MIN_CM, WALL_MAX_CM);
    measure();
    setSize(state.widthCm, state.heightCm, { commit: true, quiet: true });
  };
  cleanup(on(wallInput, 'input', rafThrottle(onWall)));
  cleanup(on(wallInput, 'change', () => {
    onWall();
    announce(`Wall set to ${Math.round(state.wallCm)} centimetres across. The void is ${valueText()}`);
  }));

  cleanup(on(figureToggle.input, 'change', () => {
    state.showFigure = figureToggle.input.checked;
    paint();
  }));
  cleanup(on(doorToggle.input, 'change', () => {
    state.showDoor = doorToggle.input.checked;
    paint();
  }));

  /* ---------------------------------------------------------------------
     Resize
     ------------------------------------------------------------------ */

  const remeasure = rafThrottle(() => {
    measure();
    setSize(state.widthCm, state.heightCm, { quiet: true });
  });

  if (typeof ResizeObserver === 'function') {
    const ro = new ResizeObserver(remeasure);
    ro.observe(stage);
    cleanup(() => ro.disconnect());
  } else {
    cleanup(on(window, 'resize', remeasure));
  }

  /* ---------------------------------------------------------------------
     Go
     ------------------------------------------------------------------ */

  measure();
  paint();
  tryRuler().then((ok) => { if (ok) paintScaleBar(); });

  return {
    element: root,
    get: snapshot,
    set(patch = {}) {
      if (Number.isFinite(patch.wallCm)) {
        state.wallCm = clamp(patch.wallCm, WALL_MIN_CM, WALL_MAX_CM);
        wallInput.value = String(Math.round(state.wallCm));
      }
      if (typeof patch.unit === 'string') {
        state.unit = patch.unit === 'in' ? 'in' : 'cm';
        unitField.set(state.unit);
      }
      if (typeof patch.ratio === 'string' && RATIO_PRESETS.some((r) => r.id === patch.ratio)) {
        state.ratio = patch.ratio;
        ratioField.set(patch.ratio);
      }
      measure();
      setSize(
        Number.isFinite(patch.widthCm) ? patch.widthCm : state.widthCm,
        Number.isFinite(patch.heightCm) ? patch.heightCm : state.heightCm,
        { commit: false, quiet: true }
      );
    },
    focus() { widthSlider.focus(); },
    destroy() {
      destroyed = true;
      try { if (rulerInstance && typeof rulerInstance.destroy === 'function') rulerInstance.destroy(); } catch { /* nothing to undo */ }
      rulerInstance = null;
      cleanup.dispose();
      mountEl.replaceChildren();
    },
  };
}

/* -------------------------------------------------------------------------
   Small form helpers.

   Native radios and checkboxes inside a fieldset, rather than hand-rolled ARIA
   widgets. The browser already implements roving focus, group semantics and
   the label association correctly, and every custom reimplementation of that
   is a chance to get it wrong.
   ---------------------------------------------------------------------- */

function radioFieldset({ legend, name, options, value, className = '', hint = null }) {
  const inputs = [];
  const fieldset = el('fieldset', { class: `void-radios ${className}`.trim() });
  fieldset.append(el('legend', { class: 'label' }, legend));
  const list = el('div', { class: 'void-radios__list' });

  for (const opt of options) {
    const id = `${name}-${opt.value}`;
    const input = el('input', {
      type: 'radio', name, id, value: opt.value, checked: opt.value === value, class: 'void-radios__input',
    });
    inputs.push(input);
    list.append(el('div', { class: 'void-radios__item' }, input, el('label', { for: id, class: 'void-radios__label' }, opt.label)));
  }
  fieldset.append(list);
  if (hint) fieldset.append(el('p', { class: 'void-control__hint' }, hint));

  return {
    fieldset,
    value: () => (inputs.find((i) => i.checked) || {}).value || value,
    set: (v) => { inputs.forEach((i) => { i.checked = i.value === v; }); },
  };
}

function checkbox(id, label, checked) {
  const input = el('input', { type: 'checkbox', id, checked, class: 'void-check__input' });
  const wrapper = el('div', { class: 'void-check' }, input, el('label', { for: id, class: 'void-check__label' }, label));
  return { input, wrapper };
}

/* -------------------------------------------------------------------------
   The reference objects.

   Drawn in centimetre space: the viewBox is the object's real size in cm, and
   the element is sized with calc(var(--cm) * n), so the silhouettes are exactly
   as tall as they claim to be relative to the frame beside them.

   vector-effect keeps the outline a hairline at any scale rather than a stroke
   that fattens as the room is zoomed.
   ---------------------------------------------------------------------- */

const FIGURE_SVG = `
<svg viewBox="0 0 ${FIGURE_CM.width} ${FIGURE_CM.height}" role="presentation" focusable="false" preserveAspectRatio="xMidYMax meet">
  <g fill="none" stroke="currentColor" stroke-width="1" vector-effect="non-scaling-stroke" stroke-linejoin="round" stroke-linecap="round">
    <circle cx="23" cy="12" r="9"/>
    <path d="M23 21 L23 34"/>
    <path d="M9 40 C9 36 15 34 23 34 C31 34 37 36 37 40 L37 88 L31 88 L31 170 M15 88 L15 170 M9 40 L9 88 L15 88"/>
    <path d="M9 42 L4 84 M37 42 L42 84"/>
  </g>
</svg>`;

const DOOR_SVG = `
<svg viewBox="0 0 ${DOOR_CM.width} ${DOOR_CM.height}" role="presentation" focusable="false" preserveAspectRatio="xMidYMax meet">
  <g fill="none" stroke="currentColor" stroke-width="1" vector-effect="non-scaling-stroke">
    <rect x="0.5" y="0.5" width="${DOOR_CM.width - 1}" height="${DOOR_CM.height - 0.5}"/>
    <rect x="6" y="6" width="${DOOR_CM.width - 12}" height="${DOOR_CM.height - 12}"/>
    <circle cx="${DOOR_CM.width - 14}" cy="105" r="2.5"/>
  </g>
</svg>`;

export { HANG_CM, ROOM_HEIGHT_CM, WALL_MIN_CM, WALL_MAX_CM, WALL_DEFAULT_CM };
