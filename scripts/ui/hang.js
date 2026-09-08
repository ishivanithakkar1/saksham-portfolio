/**
 * THE HANG.
 *
 * One function renders a work as an object on a wall at true scale. Every other
 * view on this site — the corridor, the work page, the room, the price list,
 * the bench — hangs its pictures through `plate()`, which is why this file is
 * small, documented, and deliberately unopinionated about layout.
 *
 * =============================================================================
 * THE ARITHMETIC IS THE POINT
 * =============================================================================
 *
 * A plate writes the work's REAL SIZE into the DOM as two unitless custom
 * properties, and the stylesheet derives the box from them:
 *
 *     style="--work-w-cm:44;--work-h-cm:56"
 *
 *     inline-size: calc(var(--work-w-cm) * var(--cm))
 *     block-size:  calc(var(--work-h-cm) * var(--cm))
 *
 * Both the corridor and the work page compute the box from that IDENTICAL
 * expression, so a cross-view view-transition is arithmetically exact rather
 * than a smear: the two boxes are the same number of pixels before the morph
 * begins, and the browser only has to move the thing.
 *
 * Nothing here ever writes a pixel height. A 200cm canvas is four times taller
 * than a 50cm study because `--cm` says so and for no other reason.
 *
 * =============================================================================
 * WHAT A PLATE PROMISES
 * =============================================================================
 *
 *   - It is vertically centred on `--centre-line`, which never moves.
 *   - It is never faded in from zero and never animated in scale, rotation or
 *     parallax. It is ILLUMINATED: brightness and contrast rise as the file
 *     decodes, multiplied by `--stillness`, so at checkout there is no effect
 *     at all.
 *   - It carries a real contact shadow and a real cast shadow, because an
 *     object on a wall has both. This is the one place `box-shadow` is allowed.
 *   - It degrades to the work's own palette when the image file is missing,
 *     at the correct size, never to a broken-image icon.
 *   - Its alt text describes what the painting looks like.
 *
 * =============================================================================
 * COMPOSITION
 * =============================================================================
 *
 * `plate()` returns an HTML STRING, per the route contract. Route `render()`
 * functions are pure and return strings, so:
 *
 *     render(ctx) { return `<div class="corridor">${plate(work)}</div>`; }
 *
 * If you are composing with the `html` tagged template from lib/store.js, the
 * string would be escaped — use `plateFragment()` there instead, or wrap with
 * `raw()`:
 *
 *     html`<div class="corridor">${plateFragment(work)}</div>`
 *
 * `mount()` should call `mountPlates(root)` once and return its cleanup. That
 * is optional — a plate renders and illuminates correctly without it — but it
 * is what refines the scale bar to the measured width, prints the "continues
 * above" hairline on a work taller than the screen, and removes duplicate
 * view-transition names.
 */

import { html, raw, escapeHtml } from '../lib/store.js';
import { chooseScaleBar, sizeComparison, formatDimensions } from '../lib/scale.js';
import { rafThrottle } from '../core/dom.js';

/* ---------------------------------------------------------------------------
   Deploy base path.

   core/router.js owns `withBase`, but reading it from here would import the
   router into every prerender and static tool that only wants markup, and
   router.js touches `document` at module scope. This mirrors its behaviour
   exactly and returns '' where there is no document, which is the only
   difference. If router.js's base detection ever changes, change this with it.
   ------------------------------------------------------------------------ */
let cachedBase = null;
function siteBase() {
  if (cachedBase !== null) return cachedBase;
  if (typeof document === 'undefined') return '';   // not cached: no DOM yet
  const tag = document.querySelector('base[href]');
  if (!tag) return (cachedBase = '');
  try {
    const p = new URL(tag.href, location.origin).pathname;
    cachedBase = p.endsWith('/') ? p.slice(0, -1) : p;
  } catch {
    cachedBase = '';
  }
  return cachedBase;
}

/**
 * Absolute URL for an asset path out of the catalogue.
 *
 * The catalogue stores relative paths ('assets/artwork/…'). A relative URL on
 * the route /works/bloom-1/ would resolve to /works/bloom-1/assets/… and 404,
 * so every asset reference on this site is root-absolute plus the deploy base.
 */
export function assetUrl(path) {
  if (!path) return '';
  if (/^(?:[a-z]+:)?\/\//i.test(path) || path.startsWith('data:')) return path;
  return `${siteBase()}/${String(path).replace(/^\/+/, '')}`;
}

/**
 * The directory the responsive derivatives live in.
 *
 * `images.base` is 'assets/artwork/<slug>/' but each `formats[].file` is
 * already '<slug>/<slug>-640.avif', so joining them naively doubles the slug.
 * Files carrying their own directory resolve against the artwork root; bare
 * filenames resolve against the work's own folder.
 */
function resolveImageFile(work, file) {
  const base = work?.images?.base || 'assets/artwork/';
  if (!file) return '';
  if (file.includes('/')) return assetUrl(base.replace(/[^/]+\/$/, '') + file);
  return assetUrl(base + file);
}

/* ---------------------------------------------------------------------------
   Colour language, for alt text.

   "Abstract painting" is not alt text; it is a refusal to write alt text. The
   catalogue records each dominant colour's hue, chroma and lightness, which is
   enough to name it the way a person would name it standing in a room.

   THE NUMBERS ARE OKLCH, not HSL — chroma runs 0…~0.4 and lightness 0…1, and
   the hue wheel is a different wheel: 55° is a burnt orange here where in HSL it
   would be a yellow. The bands below are calibrated against the catalogue's own
   values, so naming them on an HSL wheel would produce confident nonsense.
   ------------------------------------------------------------------------ */

const HUE_NAMES = [
  [20, 'red'], [40, 'brick red'], [62, 'burnt orange'], [82, 'ochre'],
  [102, 'olive'], [132, 'olive green'], [162, 'green'], [190, 'sea green'],
  [216, 'teal'], [252, 'blue'], [282, 'indigo'], [312, 'violet'],
  [342, 'magenta'], [360, 'red'],
];

const LIGHTNESS_BANDS = [
  [0.15, 'near-black'], [0.32, 'deep'], [0.48, 'dark'], [0.65, 'mid-tone'],
  [0.80, 'light'], [0.92, 'pale'], [1.01, 'near-white'],
];

function bandFor(table, value) {
  for (const [limit, name] of table) if (value < limit) return name;
  return table[table.length - 1][1];
}

/**
 * Name one palette entry in plain words: "deep cool grey", "mid-tone burnt
 * orange", "pale warm grey". Exported because the palette route and the index
 * describe the same colours and must call them the same thing.
 */
export function describeColour(entry) {
  if (!entry) return '';
  const lightness = Number(entry.lightness) || 0;
  const chroma = Number(entry.chroma) || 0;
  const hue = ((Number(entry.hue) || 0) % 360 + 360) % 360;
  const light = bandFor(LIGHTNESS_BANDS, lightness);

  // Below this chroma a colour has a temperature, not a hue, and calling it
  // "dark blue" when a viewer would say "cool grey" is worse than saying less.
  if (chroma < 0.035) {
    const temperature = hue >= 20 && hue < 140 ? 'warm' : 'cool';
    return `${light} ${temperature} grey`;
  }

  // A dark, unsaturated orange is not an orange. It is a brown, and every
  // English speaker calls it one.
  if (hue >= 25 && hue < 95 && lightness < 0.50 && chroma < 0.13) {
    return `${light} brown`;
  }

  const name = bandFor(HUE_NAMES, hue);
  const intensity = chroma < 0.09 ? 'muted ' : '';
  return `${light} ${intensity}${name}`;
}

/**
 * The palette sentence: what a viewer would say the picture is made of.
 */
export function describePalette(work) {
  const palette = (work?.palette || []).slice(0, 4);
  if (palette.length === 0) return '';
  const names = palette.map(describeColour).filter(Boolean);
  if (names.length === 0) return '';
  if (names.length === 1) return `Almost entirely ${names[0]}.`;
  const rest = names.slice(1);
  const tail = rest.length === 1 ? rest[0] : `${rest.slice(0, -1).join(', ')} and ${rest[rest.length - 1]}`;
  return `Mostly ${names[0]}, with ${tail}.`;
}

/**
 * Editorial alt text.
 *
 * `mode: 'full'`   for a plate standing alone — names the work, its date, its
 *                  medium and its real size, then describes it.
 * `mode: 'visual'` for a plate sitting next to a wall label that already states
 *                  all of that — describes it only, so a screen-reader user
 *                  does not hear the title three times.
 *
 * The artist's own statement finishes the sentence. It is the most accurate
 * description of the work that exists and withholding it from a blind visitor
 * while printing it on the label for everyone else would be indefensible.
 */
export function describeWork(work, { mode = 'full' } = {}) {
  if (!work) return '';
  const parts = [];
  if (mode !== 'visual') {
    const dims = work.dimensionsCm
      ? `${round(work.dimensionsCm.width)} by ${round(work.dimensionsCm.height)} centimetres`
      : '';
    parts.push([work.title, work.year].filter(Boolean).join(', ') + '.');
    if (work.medium) parts.push(`${work.medium}${dims ? `, ${dims}` : ''}.`);
    else if (dims) parts.push(`${capitalise(dims)}.`);
  }
  const palette = describePalette(work);
  if (palette) parts.push(palette);
  if (work.statement) parts.push(endStop(work.statement));
  return parts.join(' ').trim();
}

const round = (n) => (n >= 100 ? Math.round(n) : Math.round(n * 10) / 10);
const capitalise = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const endStop = (s) => (/[.!?…]$/.test(s.trim()) ? s.trim() : `${s.trim()}.`);

/* ---------------------------------------------------------------------------
   The ground.

   When the image file has not been written yet — the catalogue is generated
   ahead of the artwork and ships as fixture data — the plate still occupies its
   true size and shows the work's own palette rather than a broken-image icon.
   A missing file is a missing file; it is not a reason to lie about how big
   the painting is.

   The hex values below come from the catalogue. They are DATA, not design
   tokens: the ban on colour literals outside tokens.css is about the house
   palette, and no artwork colour could live there.
   ------------------------------------------------------------------------ */

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

/** Safe CSS for the palette ground. Returns `{ solid, image }`, either blank. */
export function paletteGround(work) {
  const colours = (work?.palette || [])
    .map((p) => (typeof p?.hex === 'string' ? p.hex.trim() : ''))
    .filter((hex) => HEX.test(hex));

  if (colours.length === 0) return { solid: '', image: '' };
  if (colours.length === 1) return { solid: colours[0], image: '' };

  const stops = colours.slice(0, 4);
  const step = 100 / (stops.length - 1);
  const list = stops.map((hex, i) => `${hex} ${Math.round(i * step)}%`).join(', ');
  return { solid: stops[0], image: `linear-gradient(163deg, ${list})` };
}

/* ---------------------------------------------------------------------------
   Responsive sources
   ------------------------------------------------------------------------ */

const FORMAT_ORDER = [['avif', 'image/avif'], ['webp', 'image/webp']];

/**
 * Build the srcset/sizes/src for a work.
 *
 * `sizes` cannot read a custom property, so it cannot say
 * `calc(var(--work-w-cm) * var(--cm))`. It mirrors the PREFERRED term of the
 * `--cm` clamp in tokens.css instead — a viewport-relative length, which is
 * exactly what `sizes` is for — with a narrow-screen branch for the case where
 * the plate is wider than the phone it is being read on.
 *
 * Exported so the bench and the loupe can reuse the same set rather than
 * inventing a second, subtly different one.
 */
export function imageSources(work, { sizes = null, scaleFactor = 1 } = {}) {
  const formats = work?.images?.formats || {};
  const jpeg = Array.isArray(formats.jpeg) ? formats.jpeg : [];
  const widthCm = Number(work?.dimensionsCm?.width) || 0;
  const nominal = (widthCm * 0.34 * scaleFactor).toFixed(3);

  const sizesAttr = sizes || `(max-width: 40rem) 88vw, ${nominal}vh`;

  const setFor = (list) =>
    (Array.isArray(list) ? list : [])
      .filter((f) => f && f.file && f.width)
      .map((f) => `${resolveImageFile(work, f.file)} ${f.width}w`)
      .join(', ');

  // Fallback src: a mid-weight derivative, so a browser with no srcset support
  // gets something reasonable rather than the 2560 or the 320.
  const fallback =
    jpeg.find((f) => f.width === 1280) ||
    jpeg.find((f) => f.width === 960) ||
    jpeg[jpeg.length - 1];

  return {
    sizes: sizesAttr,
    sources: FORMAT_ORDER
      .map(([key, type]) => ({ type, srcset: setFor(formats[key]) }))
      .filter((s) => s.srcset),
    srcset: setFor(jpeg),
    src: fallback ? resolveImageFile(work, fallback.file) : assetUrl(work?.images?.full || ''),
    width: work?.pixels?.width || null,
    height: work?.pixels?.height || null,
  };
}

/* ---------------------------------------------------------------------------
   The scale bar
   ------------------------------------------------------------------------ */

const BAR_CANDIDATES = [1, 2, 5, 10, 20, 25, 50, 100, 150, 200, 300, 500];

/**
 * Choose a round number of centimetres for the scale bar, purely.
 *
 * This is arithmetically identical to `chooseScaleBar()` in lib/scale.js —
 * that one picks the largest candidate `c` where `c * cm <= availablePx * 0.42`,
 * and since `availablePx === widthCm * cm`, that is the largest `c <= widthCm *
 * 0.42`. The difference is that this one needs no DOM, so it can run inside a
 * route's pure `render()`. `mountPlates()` re-runs the real `chooseScaleBar()`
 * against the MEASURED width afterwards, which matters when a plate has been
 * clamped by a narrow viewport and the pure answer would be too long.
 */
export function scaleBarFor(work) {
  const widthCm = Number(work?.dimensionsCm?.width) || 0;
  const target = widthCm * 0.42;
  let best = BAR_CANDIDATES[0];
  for (const c of BAR_CANDIDATES) {
    if (c <= target) best = c;
    else break;
  }
  return { cm: best, label: best >= 100 ? `${best / 100}m` : `${best}cm` };
}

/** A valid CSS custom-ident for pairing a corridor plate with a wall plate. */
export function transitionNameFor(work) {
  const slug = String(work?.slug || '').toLowerCase().replace(/[^a-z0-9-]+/g, '-');
  return slug ? `w-${slug}` : '';
}

/* ---------------------------------------------------------------------------
   plate()
   ------------------------------------------------------------------------ */

/**
 * Render a work as an object on a wall.
 *
 * @param {object} work  a catalogue work
 * @param {object} [opts]
 * @param {boolean} [opts.priority=false]
 *        The entrance plate and the work-page hero. Loads eagerly at high fetch
 *        priority; everything else is lazy. At most two per page.
 * @param {boolean} [opts.scaleBar=true]
 *        The hairline of a round number of centimetres, its label, and the
 *        human size comparison.
 * @param {'hang'|'flow'} [opts.mode='hang']
 *        'hang' gives the plate a full-height band and centres it on
 *        `--centre-line`. 'flow' puts the work in normal document flow at true
 *        size, for a column that is doing its own vertical layout.
 * @param {number} [opts.scaleFactor=1]
 *        Multiplies `--cm` for this plate only. Relative truth between works is
 *        preserved; absolute truth is not. Only for index rows and thumbnails,
 *        and the view must say so.
 * @param {string|null} [opts.href=null]
 *        Wraps the picture in a link. The link's accessible name is the alt
 *        text, which is why no aria-label is added — an aria-label would
 *        replace the description rather than add to it.
 * @param {string|false} [opts.label=false]
 *        HTML for the figcaption: pass `wallLabel(work, …)` to hang the label
 *        with the work.
 * @param {string} [opts.alt] Override the generated alt text.
 * @param {'full'|'visual'} [opts.altMode]
 *        Defaults to 'visual' when a label is present, 'full' otherwise.
 * @param {boolean} [opts.viewTransition=true]
 * @param {string} [opts.class=''] Extra classes on the root.
 * @param {string} [opts.sizes] Override the `sizes` attribute.
 * @param {string} [opts.id] Root element id.
 * @returns {string} HTML
 */
export function plate(work, opts = {}) {
  if (!work || !work.dimensionsCm) return '';

  const {
    priority = false,
    scaleBar = true,
    mode = 'hang',
    scaleFactor = 1,
    href = null,
    label = false,
    viewTransition = true,
    sizes = null,
    id = '',
  } = opts;

  const widthCm = Number(work.dimensionsCm.width) || 0;
  const heightCm = Number(work.dimensionsCm.height) || 0;
  const img = imageSources(work, { sizes, scaleFactor });
  const ground = paletteGround(work);
  const bar = scaleBarFor(work);
  const altMode = opts.altMode || (label ? 'visual' : 'full');
  const alt = opts.alt != null ? opts.alt : describeWork(work, { mode: altMode });
  const vt = viewTransition ? transitionNameFor(work) : '';

  /* The root's inline style carries only measurements and the work's own
     palette. Everything expressive lives in hang.css. */
  const rootStyle = [
    `--work-w-cm:${widthCm}`,
    `--work-h-cm:${heightCm}`,
    scaleFactor !== 1 ? `--plate-scale:${scaleFactor}` : '',
    ground.solid ? `--plate-ground-solid:${ground.solid}` : '',
    ground.image ? `--plate-ground:${ground.image}` : '',
    `--bar-cm:${bar.cm}`,
  ].filter(Boolean).join(';');

  const picture = img.src || img.sources.length
    ? html`<picture class="plate__picture"
        >${img.sources.map((s) => raw(
          `<source type="${escapeHtml(s.type)}" srcset="${escapeHtml(s.srcset)}" sizes="${escapeHtml(img.sizes)}">`
        ))}<img class="plate__img"
          src="${img.src}"
          ${img.srcset ? raw(`srcset="${escapeHtml(img.srcset)}" sizes="${escapeHtml(img.sizes)}"`) : raw('')}
          ${img.width && img.height ? raw(`width="${img.width}" height="${img.height}"`) : raw('')}
          alt="${alt}"
          decoding="async"
          ${priority ? raw('loading="eager" fetchpriority="high"') : raw('loading="lazy"')}
        ></picture>`
    /* No derivative was ever written for this work. The plate keeps its true
       size and its palette, and the description still reaches a screen reader. */
    : html`<p class="plate__absent">${alt}</p>`;

  const linked = href
    ? html`<a class="plate__link" href="${href}">${picture}</a>`
    : picture;

  /* The label states the dimensions. A plate standing without one has to state
     them itself, or the scale bar is the only size information on the page. */
  const comparison = sizeComparison(heightCm);
  const comparisonLine = label
    ? `${capitalise(comparison)}.`
    : `${formatDimensions(widthCm, heightCm, 'cm')} — ${comparison}.`;

  /* Order in the rail: the crop hairline, then the scale bar directly beneath
     the work where it can be read against it, then the label. A scale reference
     three inches below the price list is a scale reference nobody uses. */
  const caption = (label || scaleBar)
    ? html`<figcaption class="plate__rail">
        <p class="plate__continues plate__continues--above" hidden aria-hidden="true">Continues above</p>
        ${scaleBar ? html`<div class="plate__scale">
          <div class="plate__scale-line">
            <span class="plate__scale-bar" aria-hidden="true"></span>
            <span class="plate__scale-label label" data-scale-label>${bar.label}</span>
          </div>
          <p class="plate__comparison">${comparisonLine}</p>
          <p class="plate__continues plate__continues--below" hidden aria-hidden="true">Continues below</p>
        </div>` : raw('')}
        ${label ? raw(String(label)) : raw('')}
      </figcaption>`
    : raw('');

  return html`<figure
      class="plate plate--${mode}${opts.class ? ` ${opts.class}` : ''}"
      ${id ? raw(`id="${escapeHtml(id)}"`) : raw('')}
      data-work="${work.slug}"
      data-hang
      ${img.src || img.sources.length ? raw('') : raw('data-image="absent"')}
      style="${rootStyle}"
    ><div class="plate__figure"${vt ? raw(` style="view-transition-name:${escapeHtml(vt)}"`) : raw('')}
      >${linked}</div>${caption}</figure>`.value;
}

/** `plate()` as a `raw()` fragment, for composing inside an html`` template. */
export function plateFragment(work, opts) {
  return raw(plate(work, opts));
}

/* ---------------------------------------------------------------------------
   Runtime: illumination, missing files, tall works, the measured scale bar.
   ------------------------------------------------------------------------ */

/**
 * The lights.
 *
 * `load` and `error` do not bubble, so this is a single capturing listener on
 * the document rather than one per image. It is installed at import time, which
 * is before any plate markup can exist, so no image can slip through between
 * being written and being watched — and it means a plate illuminates correctly
 * on a view that forgot to call `mountPlates()`.
 *
 * The dimming itself lives behind `@media (scripting: enabled)` in hang.css, so
 * a page without JavaScript shows the artwork at full brightness immediately
 * rather than permanently dimmed waiting for a flag that will never be set.
 */
function markPlate(img, state) {
  const root = img.closest('.plate');
  if (!root) return;
  if (state === 'error') {
    // The element stays in the document. Removing it would strip the alt text
    // from the accessibility tree and leave a wrapping link with no accessible
    // name; hang.css takes it to zero opacity instead, so the broken-image
    // glyph never paints and the description survives.
    root.dataset.image = 'absent';
  } else {
    root.dataset.loaded = '';
  }
}

function onMediaEvent(event) {
  const t = event.target;
  if (!(t instanceof HTMLImageElement) || !t.classList.contains('plate__img')) return;
  markPlate(t, event.type === 'error' ? 'error' : 'load');
}

let listenersInstalled = false;
function installMediaListeners() {
  if (listenersInstalled || typeof document === 'undefined') return;
  listenersInstalled = true;
  document.addEventListener('load', onMediaEvent, true);
  document.addEventListener('error', onMediaEvent, true);
}
installMediaListeners();

/** Catch images that finished before their listener, or before this module ran. */
function sweep(root) {
  for (const img of root.querySelectorAll('img.plate__img')) {
    if (!img.complete) continue;
    markPlate(img, img.naturalWidth === 0 ? 'error' : 'load');
  }
}

/**
 * A view-transition-name must be unique in the document; two elements sharing
 * one makes the browser skip the transition entirely and log a warning. A
 * corridor that lists the same work twice, or a work page with a hero and a
 * "more from this series" strip, would do exactly that. The first plate in
 * document order keeps the name.
 */
function dedupeTransitionNames(root) {
  const seen = new Set();
  for (const figure of root.querySelectorAll('.plate__figure[style*="view-transition-name"]')) {
    const name = figure.style.viewTransitionName;
    if (!name) continue;
    if (seen.has(name)) figure.style.viewTransitionName = 'none';
    else seen.add(name);
  }
}

/**
 * Wire up the plates inside `root`.
 *
 * Everything here is an enhancement of markup that is already correct:
 *
 *   - re-chooses the scale bar from the MEASURED plate width, using
 *     `chooseScaleBar()`, so a plate clamped by a narrow viewport does not
 *     carry a bar longer than itself;
 *   - reveals "continues above" / "continues below" on a work taller than the
 *     screen. Those hairlines start `hidden` in the markup, so a page with no
 *     JavaScript never claims something it has not measured;
 *   - removes duplicate view-transition names;
 *   - sweeps for images that decoded before the listener was attached.
 *
 * @returns {() => void} cleanup
 */
export function mountPlates(root = document, opts = {}) {
  if (!root || typeof document === 'undefined') return () => {};
  installMediaListeners();
  sweep(root);
  dedupeTransitionNames(root);

  const plates = Array.from(root.querySelectorAll('.plate'));
  if (plates.length === 0) return () => {};

  /* --- the measured scale bar -------------------------------------------

     `chooseScaleBar()` asks `currentCm()` how many pixels a centimetre is, and
     `currentCm()` reads --cm off an element with getComputedStyle. That works
     for a plain length, but --cm is an UNREGISTERED custom property holding a
     clamp() — and an unregistered custom property computes to its specified
     token stream, so what comes back is the literal string
     "clamp(0.18px, 0.34vh, 0.62px)" and the parseFloat inside currentCm falls
     through to its viewport heuristic. The heuristic can be several times out,
     and a scale bar chosen against the wrong scale is either invisible or
     longer than the painting.

     So the true figure is measured instead — the plate's rendered width divided
     by the work's real width in centimetres is, by definition, pixels per
     centimetre at whatever calibration is in force — and handed to
     `chooseScaleBar()` on a hidden probe element carrying it as a plain length.
     The library still chooses the round number; it is simply told the truth.

     The BAR ITSELF is never affected by any of this: its length is
     calc(var(--bar-cm) * var(--plate-cm)) in CSS, so it always measures exactly
     what its label says.                                                     */
  const probe = document.createElement('span');
  probe.hidden = true;
  probe.setAttribute('aria-hidden', 'true');
  document.body.append(probe);

  function refreshBars() {
    for (const p of plates) {
      const label = p.querySelector('[data-scale-label]');
      const figure = p.querySelector('.plate__figure');
      if (!label || !figure) continue;
      const available = figure.getBoundingClientRect().width;
      const widthCm = parseFloat(p.style.getPropertyValue('--work-w-cm'));
      if (!(available > 0) || !(widthCm > 0)) continue;
      probe.style.setProperty('--cm', `${available / widthCm}px`);
      const chosen = chooseScaleBar(available, probe);
      // Only write when the answer actually changed. A ResizeObserver that
      // writes a style on every callback can re-trigger itself, and the browser
      // reports that as an undelivered-notification loop in the console.
      if (label.textContent !== chosen.label) {
        p.style.setProperty('--bar-cm', String(chosen.cm));
        label.textContent = chosen.label;
      }
    }
  }

  /* --- works taller than the wall ---------------------------------------
     The wall is cropped, never the artwork. All this does is tell the truth
     about the crop: which way the work continues, and that the scale bar should
     follow the visitor down so they keep their reference. */
  function refreshOverflow() {
    const viewport = window.innerHeight || document.documentElement.clientHeight;
    for (const p of plates) {
      const figure = p.querySelector('.plate__figure');
      if (!figure) continue;
      const rect = figure.getBoundingClientRect();
      const tall = rect.height > viewport;
      if (tall !== ('tall' in p.dataset)) {
        if (tall) p.dataset.tall = '';
        else delete p.dataset.tall;
      }
      const above = p.querySelector('.plate__continues--above');
      const below = p.querySelector('.plate__continues--below');
      // A one-pixel tolerance: sub-pixel rounding must not make the caption
      // flicker on and off while the page is being scrolled.
      if (above) above.hidden = !(rect.top < -1 && rect.bottom > 0);
      if (below) below.hidden = !(rect.bottom > viewport + 1 && rect.top < viewport);
    }
  }

  const onScroll = rafThrottle(refreshOverflow);
  const onResize = rafThrottle(() => { refreshBars(); refreshOverflow(); });

  refreshBars();
  refreshOverflow();

  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onResize, { passive: true });

  let ro = null;
  if (typeof ResizeObserver === 'function') {
    // --cm is viewport-relative, so a plate's box changes without a resize
    // event whenever the visitor calibrates their wall.
    ro = new ResizeObserver(() => { refreshBars(); refreshOverflow(); });
    for (const p of plates) ro.observe(p);
  }

  if (opts.onReady) opts.onReady({ refreshBars, refreshOverflow });

  return () => {
    onScroll.cancel?.();
    onResize.cancel?.();
    window.removeEventListener('scroll', onScroll);
    window.removeEventListener('resize', onResize);
    ro?.disconnect();
    probe.remove();
  };
}

export default plate;
