/**
 * THE PRINT BENCH — /works/:slug/print/
 *
 * Three products share one bench, because a buyer standing in front of a work
 * is deciding between them, not navigating a shop:
 *
 *   ORIGINAL   one of one, one size, one price.
 *   PRINT      an edition, made to the work's own proportion, priced by
 *              material, size, framing and how much of the edition is left.
 *   FILE       the download studio: any resolution up to the master, priced by
 *              delivered pixels and licence tier.
 *
 * ---------------------------------------------------------------------------
 * PRICE AT REST
 * ---------------------------------------------------------------------------
 * The full ladder — Original / Edition from / Licence from — is written into
 * the markup by `render()`, which is a pure function. Every figure on this page
 * is present before a single line of JavaScript has run and before the visitor
 * has touched anything. Interaction refines the price; it never reveals it.
 *
 * ---------------------------------------------------------------------------
 * THE THREE LINKED INPUTS, AND WHY THEY CANNOT OSCILLATE
 * ---------------------------------------------------------------------------
 * The download studio shows pixels, physical size and dpi together. Three
 * numbers, two degrees of freedom — so two of them are the model and the third
 * is always derived:
 *
 *     MODEL:    longPx (integer)   dpi (integer)
 *     DERIVED:  physical long edge = longPx / dpi inches
 *
 * Each edit writes exactly one model field:
 *
 *     edit PIXELS    ->  longPx = the typed value        (dpi held)
 *     edit SIZE      ->  longPx = round(inches * dpi)    (dpi held)
 *     edit DPI       ->  dpi = the typed value           (longPx held)
 *     drag the RULER ->  longPx = round(cm / 2.54 * dpi) (dpi held)
 *
 * Because physical size is never stored, a rounded display value can never be
 * read back into the model, which is the only way a linked-input group can
 * oscillate. Rounding happens in `formatCm` at the moment of writing to the
 * DOM and nowhere else.
 *
 * Two further rules make the fields calm to type in:
 *   - the field being edited is not rewritten while it has focus (`skip`), so
 *     the caret never jumps mid-number;
 *   - the ruler is not written back when the ruler is the thing being dragged,
 *     for the same reason.
 *
 * Editing dpi holds the pixels, so it re-labels the same file rather than
 * silently changing what is being bought. The price cannot move when you change
 * dpi, and the UI says so.
 *
 * ---------------------------------------------------------------------------
 * WHAT A STATIC SITE CANNOT DO, SAID PLAINLY
 * ---------------------------------------------------------------------------
 * Everything here is computed in the browser from a file the browser already
 * downloaded. That means a determined visitor can obtain the source file
 * without paying, and no amount of client-side code changes that. The studio
 * says so once, quietly, next to the download, and the watermark on the free
 * tier is real rather than decorative.
 */

import { workBySlug } from '/data/catalogue.js';

import {
  PRINT_MATERIALS, FRAME_OPTIONS, MOUNT_OPTIONS, LICENCE_TIERS,
  pricePrint, priceLicence, printQuality, formatMoney, convert,
  CURRENCIES, BASE_CURRENCY, inchesToCm, cmToInches,
} from '../lib/pricing.js';

import { estimateBytes } from '../lib/resample.js';
import { html, escapeHtml, raw } from '../lib/store.js';
import { $, $$, el, on, bag, announce, debounce, num } from '../core/dom.js';
import { withBase } from '../core/router.js';
import { currentCm, chooseScaleBar, sizeComparison, formatDimensions } from '../lib/scale.js';

import { createRuler, printDetents, measureCm } from '../ui/ruler.js';
import { createLoupe, loadFirstImage } from '../ui/loupe.js';
import { createProof, createResampleClient } from '../ui/proof.js';

const CM_PER_IN = 2.54;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** The smallest file worth calling a licence rather than a thumbnail. */
const MIN_LICENCE_LONG_PX = 320;

/** One decimal, and no pointless ".0" — 9.4 stays 9.4, 12.0 becomes 12. */
const trim = (n) => String(Math.round(n * 10) / 10);
const DPI_MIN = 72;
const DPI_MAX = 720;

// ===========================================================================
// Editorial helpers
// ===========================================================================

/**
 * Name a colour from its hex, for alt text.
 *
 * "Abstract painting" is not a description, it is a category. Someone who
 * cannot see the work is owed the same two facts a sighted visitor gets in the
 * first second: what it is doing, and what colours it is doing it in. The
 * artist's own statement supplies the first; this supplies the second, from the
 * palette the catalogue extracted from the actual pixels.
 */
export function colourName(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
  if (!m) return 'neutral';
  const n = parseInt(m[1], 16);
  const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  let h = 0;
  if (d !== 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h = (h * 60 + 360) % 360;
  }

  const value =
    l < 0.14 ? 'near-black' :
      l < 0.3 ? 'deep' :
        l < 0.46 ? 'dark' :
          l < 0.62 ? 'mid' :
            l < 0.78 ? 'soft' :
              l < 0.92 ? 'pale' : 'near-white';

  if (s < 0.08) {
    if (l < 0.14) return 'near-black grey';
    if (l > 0.92) return 'near-white';
    return `${value} grey`;
  }

  const hue =
    h < 14 ? 'red' :
      h < 34 ? 'burnt orange' :
        h < 48 ? 'ochre' :
          h < 66 ? 'yellow' :
            h < 90 ? 'olive' :
              h < 150 ? 'green' :
                h < 186 ? 'teal' :
                  h < 210 ? 'slate blue' :
                    h < 250 ? 'blue' :
                      h < 285 ? 'violet' :
                        h < 330 ? 'magenta' : 'crimson';

  const muted = s < 0.22 ? 'muted ' : '';
  return `${value} ${muted}${hue}`.replace('mid muted ', 'muted ').replace('mid ', '');
}

/** A full alt text for the work: what it does, then what it is made of. */
export function describeWork(work) {
  const names = (work.palette || [])
    .slice(0, 4)
    .map((p) => colourName(p.hex))
    .filter((v, i, a) => a.indexOf(v) === i);

  const statement = work.statement ? `${work.statement.replace(/\.?$/, '.')} ` : '';
  if (names.length === 0) return `${work.title}. ${statement}`.trim();

  const ground = names[0];
  const rest = names.slice(1);
  const restText =
    rest.length === 0 ? ''
      : rest.length === 1 ? ` carrying ${rest[0]}`
        : ` carrying ${rest.slice(0, -1).join(', ')} and ${rest[rest.length - 1]}`;

  return `${work.title}. ${statement}A ${ground} ground${restText}.`;
}

// ===========================================================================
// Money
// ===========================================================================

function moneyFn(currency) {
  const code = CURRENCIES[currency] ? currency : BASE_CURRENCY;
  return (minor) => {
    if (minor == null) return '—';
    return code === BASE_CURRENCY ? formatMoney(minor) : formatMoney(convert(minor, code), code);
  };
}

// ===========================================================================
// Sizing
// ===========================================================================

function geometry(work) {
  const px = work.pixels || { width: 4050, height: 5400 };
  const masterLong = Math.max(px.width, px.height);
  const masterShort = Math.min(px.width, px.height);
  const landscape = px.width >= px.height;
  return {
    masterLong,
    masterShort,
    landscape,
    /** Full pixel dimensions for a given long edge. */
    at(longPx) {
      const shortPx = Math.max(1, Math.round((longPx * masterShort) / masterLong));
      return landscape ? { w: Math.round(longPx), h: shortPx } : { w: shortPx, h: Math.round(longPx) };
    },
    /** Physical dimensions in inches for a given long edge in inches. */
    inches(longIn) {
      const shortIn = (longIn * masterShort) / masterLong;
      return landscape
        ? { w: longIn, h: shortIn }
        : { w: shortIn, h: longIn };
    },
  };
}

/**
 * The biggest sources available, biggest first — `loadFirstImage` takes the
 * first that decodes, so the order IS the preference. The 16-bit master PNG is
 * last because it is 60MB; it is only reached when the full-resolution JPEG is
 * missing.
 */
function fullSources(work) {
  const out = [];
  if (work.images?.full) out.push(withBase(`/${work.images.full}`));
  if (work.images?.master) out.push(withBase(`/${work.images.master}`));
  const jpeg = [...(work.images?.formats?.jpeg || [])].sort((a, b) => b.width - a.width);
  for (const f of jpeg) out.push(withBase(`/assets/artwork/${f.file}`));
  return out;
}

/**
 * A print is made to the proportion of the WORK, so it is derived from the
 * catalogue's physical dimensions rather than from the pixel file, whose aspect
 * can differ by a fraction of a per cent after cropping. Used by both the pure
 * `render()` and the live panel, so the price at rest and the price after a
 * drag are computed the same way.
 */
export function printInchesFor(dimensionsCm, longIn) {
  const aspect = dimensionsCm.width / dimensionsCm.height;
  const short = longIn * (aspect < 1 ? aspect : 1 / aspect);
  return aspect < 1 ? { w: short, h: longIn } : { w: longIn, h: short };
}

/** A small variant for the true-scale plate, which is only a few centimetres wide. */
function plateSource(work) {
  const jpeg = [...(work.images?.formats?.jpeg || [])].sort((a, b) => a.width - b.width);
  const pick = jpeg.find((f) => f.width >= 640) || jpeg[jpeg.length - 1];
  if (pick) return withBase(`/assets/artwork/${pick.file}`);
  return work.images?.full ? withBase(`/${work.images.full}`) : '';
}

/**
 * Sources for the loupe and the proof: the biggest JPEG that is still a
 * reasonable download. The full-resolution file is 17MB and nobody should pay
 * that to look at a thumbnail-sized decision.
 */
function previewSources(work) {
  const jpeg = (work.images?.formats?.jpeg || [])
    .filter((f) => f.width <= 2560)
    .sort((a, b) => b.width - a.width);
  // Two candidates, not seven. Each miss is a real 404 in the console and a
  // real round trip on a slow connection, and the second is only there in case
  // the largest variant was never written.
  const picks = [jpeg[0], jpeg.find((f) => f.width <= 1280)].filter(Boolean);
  const out = [...new Set(picks.map((f) => withBase(`/assets/artwork/${f.file}`)))];
  if (work.images?.full) out.push(withBase(`/${work.images.full}`));
  return out;
}

// ===========================================================================
// Markup
// ===========================================================================

function radioList({ name, items, checked }) {
  return raw(items.map((it) => html`
    <label class="option${it.disabled ? ' option--unavailable' : ''}">
      <input type="radio" name="${name}" value="${it.id}"
        ${raw(it.id === checked ? 'checked' : '')}
        ${raw(it.disabled ? 'disabled' : '')}>
      <span class="option__body">
        <span class="option__name">${it.name}</span>
        ${it.price ? html`<span class="option__price num">${it.price}</span>` : ''}
        ${it.blurb ? html`<span class="option__blurb">${it.blurb}</span>` : ''}
        ${it.limit ? html`<span class="option__limit label">${it.limit}</span>` : ''}
      </span>
    </label>`.value).join(''));
}

/** The human silhouette, drawn in centimetres so it stands beside the work. */
const HUMAN_SVG = raw(`
<svg class="bench__human" viewBox="0 0 44 170" role="img"
     aria-label="A person 170 centimetres tall, for scale" focusable="false"
     preserveAspectRatio="xMidYMax meet">
  <circle cx="22" cy="11" r="8.5"/>
  <rect x="12" y="22" width="20" height="48"/>
  <rect x="5" y="25" width="5" height="41"/>
  <rect x="34" y="25" width="5" height="41"/>
  <rect x="13" y="70" width="7.5" height="100"/>
  <rect x="23.5" y="70" width="7.5" height="100"/>
</svg>`);

export default {
  id: 'bench',
  pattern: '/works/:slug/print/',
  room: 'bench',

  title: (ctx) => {
    const work = workBySlug(ctx.params.slug);
    return work ? `${work.title} — print bench` : 'Print bench';
  },

  description: (ctx) => {
    const work = workBySlug(ctx.params.slug);
    if (!work) return 'Choose a size for a print or a licensed file.';
    return `Choose a size for ${work.title}: the original, a print on the ruler, or a licensed file at any resolution up to the master. Prices stated at every size.`;
  },

  render(ctx) {
    const work = workBySlug(ctx.params.slug);
    if (!work) {
      return html`
        <section class="bench bench--missing">
          <h1 class="title">No such work</h1>
          <p class="prose">There is nothing in the catalogue under “${ctx.params.slug}”.</p>
          <p class="prose"><a href="${withBase('/works/')}">Walk the wall</a> ·
             <a href="${withBase('/catalogue/')}">Price list</a></p>
        </section>`.value;
    }

    const money = moneyFn(ctx.store?.get?.().currency || BASE_CURRENCY);
    const geo = geometry(work);
    const dims = work.dimensionsCm;
    const alt = describeWork(work);

    // -- the ladder, computed at rest ---------------------------------
    const startMaterial = 'giclee';
    const startInches = 12;
    const startDims = printInchesFor(dims, startInches);
    let editionFrom = null;
    try {
      const p = pricePrint({
        widthInches: startDims.w, heightInches: startDims.h,
        material: startMaterial, frame: 'none', mount: 'none',
        sold: work.edition?.sold ?? 0, editionSize: work.edition?.size ?? null,
      });
      editionFrom = p.soldOut ? null : p.minor;
    } catch { editionFrom = null; }

    const startLicencePx = geo.at(1600);
    const licenceFrom = priceLicence(startLicencePx.w, startLicencePx.h, 'personal').minor;

    const original = work.original || { available: false, minor: null };

    // -- initial state for each panel ---------------------------------
    const initialPrint = (() => {
      try {
        return pricePrint({
          widthInches: startDims.w, heightInches: startDims.h,
          material: startMaterial, frame: 'none', mount: 'none',
          sold: work.edition?.sold ?? 0, editionSize: work.edition?.size ?? null,
        });
      } catch { return null; }
    })();

    const editionSize = work.edition?.size ?? null;
    const editionSold = work.edition?.sold ?? 0;
    const remaining = editionSize == null ? null : editionSize - editionSold;

    const tabs = [
      { id: 'original', name: 'Original' },
      { id: 'print', name: 'Print' },
      { id: 'file', name: 'File' },
    ];
    const requested = (ctx.query?.get('buy') || '').toLowerCase();
    const active = tabs.some((t) => t.id === requested) ? requested : 'print';

    const materials = Object.values(PRINT_MATERIALS).map((m) => ({
      id: m.id,
      name: m.name,
      blurb: m.blurb,
      limit: `Up to ${m.maxLongInches}″ on the long edge`,
    }));

    const frames = Object.values(FRAME_OPTIONS).map((f) => ({
      id: f.id,
      name: f.name,
      blurb: f.blurb,
      disabled: f.id === 'float' && startMaterial !== 'canvas',
      limit: f.id === 'float' ? 'Stretched canvas only' : null,
    }));

    const mounts = Object.values(MOUNT_OPTIONS).map((m) => ({
      id: m.id,
      name: m.name,
      blurb: m.inches ? `${m.inches}″ of board on every side` : 'The print goes straight to the frame rebate',
      disabled: m.id !== 'none',   // no frame is chosen yet
      limit: m.id !== 'none' ? 'Needs a frame' : null,
    }));

    const tiers = Object.values(LICENCE_TIERS).map((t) => ({
      id: t.id,
      name: t.name,
      blurb: t.summary,
      price: t.id === 'preview' ? 'Free' : null,
    }));

    const formats = [
      { id: 'jpeg', name: 'JPEG', blurb: 'Universal. Smallest file at a given quality.' },
      { id: 'png', name: 'PNG', blurb: 'Lossless, much larger. For further editing.' },
      { id: 'webp', name: 'WebP', blurb: 'Smaller than JPEG at the same quality.' },
      { id: 'avif', name: 'AVIF', blurb: 'Smallest of all. Not every browser can write it.' },
    ];

    return html`
<article class="bench" data-bench data-slug="${work.slug}"
         style="--work-w:${dims.width}; --work-h:${dims.height}">

  <header class="bench__head">
    <p class="label">Print bench</p>
    <h1 class="title bench__title">${work.title}</h1>
    <p class="bench__meta label">
      ${work.seriesName} · ${work.year} · ${work.medium} ·
      <span data-dimension>${formatDimensions(dims.width, dims.height, 'cm')}</span>
    </p>
    <p class="bench__links">
      <a href="${withBase(`/works/${work.slug}/`)}">Back to the wall</a> ·
      <a href="${withBase('/licences/')}">What the licences allow</a>
    </p>
  </header>

  <!-- The full ladder, in the markup, before anything is clicked. -->
  <dl class="bench__ladder" aria-label="Price list for this work">
    <div class="bench__ladder-item">
      <dt class="label">Original</dt>
      <dd class="price">${original.available && original.minor != null ? money(original.minor) : '—'}</dd>
      <dd class="label">${original.available
        ? html`One of one · ${formatDimensions(dims.width, dims.height, 'cm')}`
        : html`Not available${original.acquiredYear ? html` · acquired ${original.acquiredYear}` : ''}`}</dd>
    </div>
    <div class="bench__ladder-item">
      <dt class="label">Edition from</dt>
      <dd class="price">${editionFrom == null ? '—' : money(editionFrom)}</dd>
      <dd class="label">${editionSize == null
        ? 'Open edition · giclée at 12″'
        : remaining <= 0
          ? `Edition of ${editionSize} · sold out`
          : `Edition of ${editionSize} · ${remaining} remaining`}</dd>
    </div>
    <div class="bench__ladder-item">
      <dt class="label">Licence from</dt>
      <dd class="price">${money(licenceFrom)}</dd>
      <dd class="label">Personal · 1600px · free watermarked preview</dd>
    </div>
  </dl>

  <div class="bench__body">

    <!-- ============ the view ============ -->
    <section class="bench__view" aria-label="The work at true scale">
      <div class="bench__stage">
        <div class="bench__hang">
          ${HUMAN_SVG}
          <figure class="bench__plate" data-plate
                  style="--w:${dims.width}; --h:${dims.height}">
            <img class="bench__plate-img" data-plate-img
                 ${raw(plateSource(work) ? `src="${escapeHtml(plateSource(work))}"` : '')}
                 alt="${alt}"
                 width="${work.pixels?.width || 0}" height="${work.pixels?.height || 0}"
                 decoding="async" loading="eager">
            <figcaption class="visually-hidden" data-plate-caption>
              Shown at ${formatDimensions(dims.width, dims.height, 'cm')}
            </figcaption>
          </figure>
        </div>
        <p class="bench__scalebar" data-scalebar aria-hidden="true"><span></span><b class="label"></b></p>
        <p class="bench__size label" data-size-readout>
          ${formatDimensions(dims.width, dims.height, 'cm')} —
          ${sizeComparison(dims.height)}
        </p>
      </div>

      <div data-loupe-mount></div>
    </section>

    <!-- ============ the choice ============ -->
    <section class="bench__buy" aria-label="Choose what to buy">
      <div class="tabs" role="tablist" aria-label="Original, print or file">
        ${raw(tabs.map((t) => html`
          <button type="button" role="tab" class="tabs__tab"
                  id="tab-${t.id}" data-tab="${t.id}"
                  aria-controls="panel-${t.id}"
                  aria-selected="${t.id === active ? 'true' : 'false'}"
                  tabindex="${t.id === active ? '0' : '-1'}">${t.name}</button>`.value).join(''))}
      </div>

      <!-- ---------- ORIGINAL ---------- -->
      <div role="tabpanel" id="panel-original" aria-labelledby="tab-original"
           class="panel" data-panel="original" ${raw(active === 'original' ? '' : 'hidden')}>
        <p class="prose">${work.statement || ''}</p>

        <div data-ruler-original></div>

        <div class="stat">
          <p class="label">Price</p>
          <p class="price price--lead">${original.available && original.minor != null ? money(original.minor) : 'Not for sale'}</p>
          <p class="label">${original.available
            ? html`${work.medium} · ${formatDimensions(dims.width, dims.height, 'cm')} · one of one`
            : html`This work has left the studio${original.acquiredYear ? html` (${original.acquiredYear})` : ''}. A print or a licensed file is still available.`}</p>
        </div>

        ${original.available && original.minor != null ? html`
          <button type="button" class="cta" data-add-original>Add the original to your collection</button>
          <p class="fineprint label">Ships crated and insured. Shipping is calculated in your collection.</p>
        ` : html`
          <p class="fineprint label">
            <a href="${withBase('/commissions/')}">Commission something new</a>, or take the print tab.
          </p>`}
      </div>

      <!-- ---------- PRINT ---------- -->
      <div role="tabpanel" id="panel-print" aria-labelledby="tab-print"
           class="panel" data-panel="print" ${raw(active === 'print' ? '' : 'hidden')}>

        <p class="label" data-edition-line>${editionSize == null
          ? 'Open edition — printed to order, not numbered.'
          : remaining <= 0
            ? `Edition of ${editionSize} — sold out.`
            : `Edition of ${editionSize} — ${remaining} remaining. The price rises as the edition closes.`}</p>

        <fieldset class="field">
          <legend class="label">Material</legend>
          ${radioList({ name: 'bench-material', items: materials, checked: startMaterial })}
        </fieldset>

        <div class="field">
          <p class="label" id="print-ruler-label">Size — drag to a marked size</p>
          <div data-ruler-print></div>
        </div>

        <fieldset class="field">
          <legend class="label">Frame</legend>
          ${radioList({ name: 'bench-frame', items: frames, checked: 'none' })}
        </fieldset>

        <fieldset class="field">
          <legend class="label">Mount</legend>
          ${radioList({ name: 'bench-mount', items: mounts, checked: 'none' })}
        </fieldset>

        <p class="alert" role="alert" data-print-error hidden></p>

        <div class="stat">
          <p class="label">Price</p>
          <p class="price price--lead" data-print-price>${initialPrint && !initialPrint.soldOut ? money(initialPrint.minor) : '—'}</p>
          <p class="label" data-print-summary>${initialPrint && !initialPrint.soldOut
            ? html`${PRINT_MATERIALS[startMaterial].name} · ${startDims.w.toFixed(1)} × ${startDims.h.toFixed(1)} in · unframed`
            : 'Sold out'}</p>
          <dl class="breakdown" data-print-breakdown>
            ${initialPrint && !initialPrint.soldOut ? html`
              <div><dt>Print</dt><dd class="num">${money(initialPrint.breakdown.printMinor)}</dd></div>
              <div><dt>Mount</dt><dd class="num">${money(initialPrint.breakdown.mountMinor)}</dd></div>
              <div><dt>Frame</dt><dd class="num">${money(initialPrint.breakdown.frameMinor)}</dd></div>
              <div><dt>Edition scarcity</dt><dd class="num">×${initialPrint.breakdown.scarcityMultiplier}</dd></div>
            ` : ''}
          </dl>
        </div>

        <button type="button" class="cta" data-add-print
          ${raw(initialPrint && !initialPrint.soldOut ? '' : 'disabled')}>Add this print to your collection</button>
        <p class="fineprint label" data-print-ship>Made to order in 5 to 9 working days.</p>
      </div>

      <!-- ---------- FILE ---------- -->
      <div role="tabpanel" id="panel-file" aria-labelledby="tab-file"
           class="panel" data-panel="file" ${raw(active === 'file' ? '' : 'hidden')}>

        <fieldset class="field">
          <legend class="label">Licence</legend>
          ${radioList({ name: 'bench-tier', items: tiers, checked: 'personal' })}
          <div class="terms" data-tier-terms>
            <p class="label">Personal — what you may do</p>
            <ul class="terms__list">
              ${raw(LICENCE_TIERS.personal.terms.map((t) => html`<li>${t}</li>`.value).join(''))}
            </ul>
          </div>
        </fieldset>

        <div class="field">
          <p class="label">Size — continuous, up to the master</p>
          <div data-ruler-licence></div>
        </div>

        <div class="field linked" role="group" aria-labelledby="linked-label"
             aria-describedby="linked-help">
          <p class="label" id="linked-label">Pixels, print size and density</p>
          <div class="linked__row">
            <label class="linked__item">
              <span class="label">Pixels, long edge</span>
              <input type="number" class="num" data-input-px inputmode="numeric"
                     min="${MIN_LICENCE_LONG_PX}" max="${geo.masterLong}" step="1"
                     value="${geo.at(1600)[geo.landscape ? 'w' : 'h']}">
            </label>
            <label class="linked__item">
              <span class="label">Print size, long edge (cm)</span>
              <input type="number" class="num" data-input-cm inputmode="decimal"
                     min="1" step="0.1" value="${(1600 / 300 * CM_PER_IN).toFixed(1)}">
            </label>
            <label class="linked__item">
              <span class="label">Density (dpi)</span>
              <input type="number" class="num" data-input-dpi inputmode="numeric"
                     min="${DPI_MIN}" max="${DPI_MAX}" step="1" value="300">
            </label>
          </div>
          <p class="fineprint label" id="linked-help">
            Pixels and density are what is stored; the print size follows from them.
            Changing the density re-labels the same file — it does not change the
            pixels you receive, and it does not change the price.
          </p>
          <p class="quality" data-quality>300 dpi. Gallery standard. Sharp at any viewing distance.</p>
        </div>

        <fieldset class="field">
          <legend class="label">Format</legend>
          ${radioList({ name: 'bench-format', items: formats, checked: 'jpeg' })}
          <label class="slider" data-quality-wrap>
            <span class="label">Encoder quality <b class="num" data-quality-value>86</b></span>
            <input type="range" min="40" max="100" step="1" value="86" data-quality-slider
                   aria-describedby="quality-help">
          </label>
          <p class="fineprint label" id="quality-help">
            Above about 92 the file grows much faster than it improves.
          </p>
          <p class="estimate label" data-estimate>Estimated file size —</p>
        </fieldset>

        <div class="stat">
          <p class="label">Price</p>
          <p class="price price--lead" data-licence-price>${money(licenceFrom)}</p>
          <p class="label" data-licence-summary>Personal · 1600 px long edge · JPEG</p>
        </div>

        <button type="button" class="cta" data-add-licence>Add this file to your collection</button>

        <section class="studio" aria-labelledby="studio-heading">
          <h2 class="label" id="studio-heading">Render it</h2>
          <p class="prose">
            The file is produced here, in this browser, by the same resampler that
            makes the delivered file. Nothing is uploaded and nothing is fetched.
          </p>
          <div class="studio__actions">
            <button type="button" class="cta cta--quiet" data-render>Prepare the file</button>
            <button type="button" class="cta cta--quiet" data-cancel hidden>Cancel</button>
            <a class="cta cta--quiet" data-download hidden download>Download</a>
          </div>
          <ol class="stages" data-stages></ol>
          <p class="studio__status label" role="status" aria-live="polite" data-render-status></p>
          <p class="fineprint prose" data-honesty>
            A site with no server cannot withhold a file: everything above is made
            from an image your browser has already downloaded. The free tier here
            really is watermarked — the pixels are altered, not just the label —
            and the licensed file is delivered after purchase. A real deployment
            must render and serve that file from a server that has checked the
            order.
          </p>
        </section>

        <section class="proof-block" aria-labelledby="proof-heading">
          <h2 class="label" id="proof-heading">The same crop, reduced two ways</h2>
          <div data-proof-mount></div>
        </section>
      </div>
    </section>
  </div>
</article>`.value;
  },

  // =========================================================================
  // mount
  // =========================================================================
  mount(root, ctx) {
    const work = workBySlug(ctx.params.slug);
    if (!work) return () => {};

    const cleanup = bag();
    const store = ctx.store;
    const money = moneyFn(store?.get?.().currency || BASE_CURRENCY);
    const geo = geometry(work);
    const dims = work.dimensionsCm;
    const alt = describeWork(work);
    const editionSize = work.edition?.size ?? null;
    const editionSold = work.edition?.sold ?? 0;

    const container = $('[data-bench]', root);
    if (!container) return () => {};

    // ------------------------------------------------------------------
    // State
    // ------------------------------------------------------------------
    let tab = $('[role="tab"][aria-selected="true"]', root)?.dataset.tab || 'print';

    const print = { material: 'giclee', frame: 'none', mount: 'none', longIn: 12 };
    const file = {
      tier: 'personal',
      longPx: geo.at(1600)[geo.landscape ? 'w' : 'h'],
      dpi: 300,
      format: 'jpeg',
      quality: 86,
      complexity: 1,
    };

    let sourceImage = null;
    let downloadUrl = null;
    let renderJobId = null;
    let rendering = false;

    const client = createResampleClient();
    cleanup(() => client.terminate());

    // ------------------------------------------------------------------
    // Elements
    // ------------------------------------------------------------------
    const plate = $('[data-plate]', root);
    const plateImg = $('[data-plate-img]', root);
    const plateCaption = $('[data-plate-caption]', root);
    const sizeReadout = $('[data-size-readout]', root);
    const scaleBar = $('[data-scalebar]', root);
    const dimensionLine = $('[data-dimension]', root);

    const printPriceEl = $('[data-print-price]', root);
    const printSummaryEl = $('[data-print-summary]', root);
    const printBreakdownEl = $('[data-print-breakdown]', root);
    const printErrorEl = $('[data-print-error]', root);
    const printShipEl = $('[data-print-ship]', root);
    const addPrintBtn = $('[data-add-print]', root);

    const tierTermsEl = $('[data-tier-terms]', root);
    const pxInput = $('[data-input-px]', root);
    const cmInput = $('[data-input-cm]', root);
    const dpiInput = $('[data-input-dpi]', root);
    const qualityEl = $('[data-quality]', root);
    const qualityWrap = $('[data-quality-wrap]', root);
    const qualitySlider = $('[data-quality-slider]', root);
    const qualityValue = $('[data-quality-value]', root);
    const estimateEl = $('[data-estimate]', root);
    const licencePriceEl = $('[data-licence-price]', root);
    const licenceSummaryEl = $('[data-licence-summary]', root);
    const addLicenceBtn = $('[data-add-licence]', root);

    const renderBtn = $('[data-render]', root);
    const cancelBtn = $('[data-cancel]', root);
    const downloadLink = $('[data-download]', root);
    const stagesEl = $('[data-stages]', root);
    const renderStatus = $('[data-render-status]', root);

    // A missing image file must degrade, not break.
    if (plateImg) {
      const onImgError = () => { plate?.setAttribute('data-image', 'missing'); };
      plateImg.addEventListener('error', onImgError);
      cleanup(() => plateImg.removeEventListener('error', onImgError));
      if (!plateImg.getAttribute('src')) onImgError();
      // A palette wash stands in for the plate while, or instead of, the file.
      const wash = (work.palette || []).slice(0, 3).map((p) => p.hex);
      if (wash.length >= 2) {
        plate.style.setProperty('--wash-a', wash[0]);
        plate.style.setProperty('--wash-b', wash[1]);
        plate.style.setProperty('--wash-c', wash[2] || wash[1]);
      }
    }

    // ------------------------------------------------------------------
    // Derived sizes
    // ------------------------------------------------------------------
    const printInches = (longIn) => printInchesFor(dims, longIn);
    const printDims = () => printInches(print.longIn);
    const fileDims = () => geo.at(file.longPx);
    const fileLongCm = () => (file.longPx / file.dpi) * CM_PER_IN;

    function activeSizeCm() {
      if (tab === 'original') return { w: dims.width, h: dims.height };
      if (tab === 'print') {
        const d = printDims();
        return { w: inchesToCm(d.w), h: inchesToCm(d.h) };
      }
      const px = fileDims();
      return {
        w: (px.w / file.dpi) * CM_PER_IN,
        h: (px.h / file.dpi) * CM_PER_IN,
      };
    }

    // ------------------------------------------------------------------
    // The view: plate, scale bar, readout
    // ------------------------------------------------------------------
    function paintView() {
      const size = activeSizeCm();
      plate.style.setProperty('--w', String(size.w));
      plate.style.setProperty('--h', String(size.h));
      const text = formatDimensions(size.w, size.h, 'cm');
      if (plateCaption) plateCaption.textContent = `Shown at ${text}`;
      if (dimensionLine) dimensionLine.textContent = formatDimensions(dims.width, dims.height, 'cm');
      if (sizeReadout) {
        sizeReadout.textContent = `${text} — ${sizeComparison(size.h)}`;
      }
      paintScaleBar();
    }

    function paintScaleBar() {
      if (!scaleBar) return;
      const available = scaleBar.clientWidth || 240;
      // chooseScaleBar picks the round figure a person actually thinks in, using
      // its own reading of --cm. That reading is currently the unresolved clamp
      // (see measureCm in ui/ruler.js), so the width handed to it is scaled by
      // the ratio between what it reads and what the page lays out. The
      // correction is exactly 1 — a no-op — the moment currentCm() resolves,
      // so this cannot drift out of step with the rest of the museum.
      const real = measureCm();
      const reported = currentCm();
      const bar = chooseScaleBar(reported > 0 && real > 0 ? available * (reported / real) : available);
      const rule = scaleBar.querySelector('span');
      const label = scaleBar.querySelector('b');
      if (rule) rule.style.width = `${Math.max(1, bar.cm * real)}px`;
      if (label) label.textContent = bar.label;
    }

    // ------------------------------------------------------------------
    // Loupe
    // ------------------------------------------------------------------
    const loupe = createLoupe($('[data-loupe-mount]', root), {
      id: `loupe-${work.slug}`,
      sources: previewSources(work),
      label: `Detail of ${work.title} at actual size`,
      alt,
      deliveredLong: file.longPx,
      printLongMm: null,
      signal: ctx.signal,
    });
    cleanup(() => loupe.destroy());

    loupe.ready.then((ok) => {
      if (ctx.signal.aborted) return;
      sourceImage = ok ? loupe.image() : null;
      if (proof) proof.setImage(sourceImage);
      if (!ok) {
        renderBtn.disabled = true;
        renderStatus.textContent =
          'There is no image file for this work on the server yet, so nothing can be rendered here. Sizes and prices are unaffected.';
      }
    });

    function updateLoupeTarget() {
      const size = activeSizeCm();
      if (tab === 'file') {
        loupe.setTarget({ deliveredLong: file.longPx, printLongMm: Math.max(size.w, size.h) * 10 });
      } else if (tab === 'print') {
        const d = printDims();
        const longIn = Math.max(d.w, d.h);
        loupe.setTarget({ deliveredLong: Math.round(longIn * 300), printLongMm: longIn * 25.4 });
      } else {
        loupe.setTarget({
          deliveredLong: geo.masterLong,
          printLongMm: Math.max(dims.width, dims.height) * 10,
        });
      }
    }

    // ------------------------------------------------------------------
    // Proof (built when the file tab is first opened)
    // ------------------------------------------------------------------
    let proof = null;
    function ensureProof() {
      if (proof) return proof;
      const mountEl = $('[data-proof-mount]', root);
      if (!mountEl) return null;
      const px = fileDims();
      proof = createProof(mountEl, {
        id: `proof-${work.slug}`,
        image: sourceImage,
        client,
        dstW: px.w,
        dstH: px.h,
        onMetrics: (m) => {
          if (Number.isFinite(m.complexity)) {
            file.complexity = m.complexity;
            paintEstimate();
          }
        },
      });
      cleanup(() => proof?.destroy());
      return proof;
    }

    // ==================================================================
    // ORIGINAL
    // ==================================================================
    const originalRuler = createRuler($('[data-ruler-original]', root), {
      id: `ruler-original-${work.slug}`,
      mode: 'original',
      label: `Size of ${work.title}`,
      minCm: 0,
      maxCm: Math.max(dims.width, dims.height) * 1.35,
      valueCm: Math.max(dims.width, dims.height),
      lockedReason: 'Fixed — a unique work has one size.',
      describe: () =>
        `${Math.round(dims.width)} by ${Math.round(dims.height)} centimetres, ${work.medium}, ` +
        `${work.original?.available && work.original?.minor != null ? money(work.original.minor) : 'not for sale'}.`,
      bubble: () => formatDimensions(dims.width, dims.height, 'cm'),
    });
    cleanup(() => originalRuler.destroy());

    // ==================================================================
    // PRINT
    // ==================================================================
    function currentDetents() {
      const m = PRINT_MATERIALS[print.material];
      return printDetents(dims.width / dims.height, m.maxLongInches);
    }

    function printPrice() {
      const d = printDims();
      try {
        const p = pricePrint({
          widthInches: d.w, heightInches: d.h,
          material: print.material, frame: print.frame, mount: print.mount,
          sold: editionSold, editionSize,
        });
        return { ok: true, ...p };
      } catch (err) {
        return { ok: false, error: err.message };
      }
    }

    const printRuler = createRuler($('[data-ruler-print]', root), {
      id: `ruler-print-${work.slug}`,
      mode: 'print',
      label: 'Print size',
      minCm: 6 * CM_PER_IN,
      maxCm: 64 * CM_PER_IN,
      valueCm: print.longIn * CM_PER_IN,
      detents: currentDetents(),
      describe: (cm, detent) => {
        if (!detent) return 'Between sizes — no price. Release on a marked size.';
        const d = printInches(detent.inches);
        const p = (() => {
          try {
            const r = pricePrint({
              widthInches: d.w, heightInches: d.h,
              material: print.material, frame: print.frame, mount: print.mount,
              sold: editionSold, editionSize,
            });
            return r.soldOut ? 'sold out' : money(r.minor);
          } catch (err) { return 'unavailable'; }
        })();
        return `${trim(inchesToCm(d.w))} by ${trim(inchesToCm(d.h))} centimetres, ` +
          `${trim(d.w)} by ${trim(d.h)} inches, ` +
          `${PRINT_MATERIALS[print.material].name}, ${p}.`;
      },
      bubble: (cm, detent) => {
        if (!detent) return '—';
        const d = printInches(detent.inches);
        return `${trim(d.w)} × ${trim(d.h)} in · ${trim(inchesToCm(d.w))} × ${trim(inchesToCm(d.h))} cm`;
      },
      onInput: (cm, detent) => {
        if (detent) print.longIn = detent.inches;
        paintPrint({ between: !detent });
      },
      onChange: (cm, detent) => {
        if (detent) print.longIn = detent.inches;
        paintPrint();
        announcePrint();
      },
    });
    cleanup(() => printRuler.destroy());

    const announcePrint = debounce(() => {
      const r = printPrice();
      if (!r.ok) { announce(r.error, 'assertive'); return; }
      const d = printDims();
      announce(
        r.soldOut
          ? `${work.title}, edition sold out.`
          : `${trim(d.w)} by ${trim(d.h)} inches, ${PRINT_MATERIALS[print.material].name}, ${money(r.minor)}.`
      );
    }, 650);
    cleanup(() => announcePrint.cancel());

    function paintPrint({ between = false } = {}) {
      const d = printDims();

      if (between) {
        printPriceEl.textContent = '—';
        printSummaryEl.textContent = 'Between sizes. Release on a marked size for a price.';
        printBreakdownEl.replaceChildren();
        addPrintBtn.disabled = true;
        printErrorEl.hidden = true;
        paintView();
        updateLoupeTarget();
        return;
      }

      const r = printPrice();
      if (!r.ok) {
        printErrorEl.hidden = false;
        printErrorEl.textContent = r.error;
        printPriceEl.textContent = '—';
        printSummaryEl.textContent = 'This combination cannot be made.';
        printBreakdownEl.replaceChildren();
        addPrintBtn.disabled = true;
        return;
      }
      printErrorEl.hidden = true;

      if (r.soldOut) {
        printPriceEl.textContent = '—';
        printSummaryEl.textContent = `Edition of ${editionSize} — sold out. The original and a licensed file remain.`;
        printBreakdownEl.replaceChildren();
        addPrintBtn.disabled = true;
        return;
      }

      printPriceEl.textContent = money(r.minor);
      const frameName = FRAME_OPTIONS[print.frame].name.toLowerCase();
      const mountName = print.mount === 'none' ? '' : `, ${MOUNT_OPTIONS[print.mount].name.toLowerCase()}`;
      printSummaryEl.textContent =
        `${PRINT_MATERIALS[print.material].name} · ${d.w.toFixed(1)} × ${d.h.toFixed(1)} in · ` +
        `${formatDimensions(inchesToCm(d.w), inchesToCm(d.h), 'cm')} · ${frameName}${mountName}`;

      const rows = [
        ['Print', money(r.breakdown.printMinor)],
        ['Mount', money(r.breakdown.mountMinor)],
        ['Frame', money(r.breakdown.frameMinor)],
        ['Edition scarcity', `×${r.breakdown.scarcityMultiplier}`],
      ];
      printBreakdownEl.replaceChildren(
        ...rows.map(([k, v]) =>
          el('div', {}, el('dt', {}, k), el('dd', { class: 'num' }, v)))
      );

      printShipEl.textContent =
        `Finished size ${r.outerInches.width}″ × ${r.outerInches.height}″ · about ${(r.weightGrams / 1000).toFixed(1)}kg packed · made to order in 5 to 9 working days.`;

      addPrintBtn.disabled = false;
      paintView();
      updateLoupeTarget();
    }

    /** Frame and mount availability follow the material and each other. */
    function reconcilePrintOptions({ announceChange = false } = {}) {
      const isCanvas = print.material === 'canvas';
      for (const input of $$('input[name="bench-frame"]', root)) {
        const isFloat = input.value === 'float';
        input.disabled = isFloat && !isCanvas;
        input.closest('.option')?.classList.toggle('option--unavailable', input.disabled);
      }
      if (print.frame === 'float' && !isCanvas) {
        print.frame = 'natural';
        const next = $('input[name="bench-frame"][value="natural"]', root);
        if (next) next.checked = true;
        if (announceChange) {
          announce('A float frame is only available on stretched canvas. Switched to natural oak.', 'assertive');
        }
      }

      const framed = print.frame !== 'none';
      for (const input of $$('input[name="bench-mount"]', root)) {
        const needsFrame = input.value !== 'none';
        input.disabled = needsFrame && !framed;
        input.closest('.option')?.classList.toggle('option--unavailable', input.disabled);
      }
      if (!framed && print.mount !== 'none') {
        print.mount = 'none';
        const next = $('input[name="bench-mount"][value="none"]', root);
        if (next) next.checked = true;
        if (announceChange) announce('A mount needs a frame to sit in. Mount removed.', 'assertive');
      }

      // The material's maximum can be smaller than the current size.
      const detents = currentDetents();
      const enabled = detents.filter((d) => !d.disabled);
      const max = enabled.length ? enabled[enabled.length - 1] : detents[0];
      if (print.longIn > max.inches) {
        print.longIn = max.inches;
        if (announceChange) {
          announce(
            `${PRINT_MATERIALS[print.material].name} is made up to ${max.inches} inches; size reduced.`,
            'assertive'
          );
        }
      }
      printRuler.update({ detents, valueCm: print.longIn * CM_PER_IN });
    }

    cleanup(on(root, 'change', 'input[name="bench-material"]', (e) => {
      print.material = e.target.value;
      reconcilePrintOptions({ announceChange: true });
      paintPrint();
      announcePrint();
    }));

    cleanup(on(root, 'change', 'input[name="bench-frame"]', (e) => {
      print.frame = e.target.value;
      reconcilePrintOptions({ announceChange: true });
      paintPrint();
      announcePrint();
    }));

    cleanup(on(root, 'change', 'input[name="bench-mount"]', (e) => {
      print.mount = e.target.value;
      reconcilePrintOptions({ announceChange: true });
      paintPrint();
      announcePrint();
    }));

    // ==================================================================
    // FILE — the download studio
    // ==================================================================
    function tierMaxLongPx() {
      const t = LICENCE_TIERS[file.tier];
      return t.maxLongEdge ? Math.min(t.maxLongEdge, geo.masterLong) : geo.masterLong;
    }

    function licencePrice() {
      const px = fileDims();
      return priceLicence(px.w, px.h, file.tier);
    }

    const licenceRuler = createRuler($('[data-ruler-licence]', root), {
      id: `ruler-licence-${work.slug}`,
      mode: 'licence',
      label: 'File size, as a print at the chosen density',
      minCm: (MIN_LICENCE_LONG_PX / file.dpi) * CM_PER_IN,
      maxCm: (tierMaxLongPx() / file.dpi) * CM_PER_IN,
      valueCm: fileLongCm(),
      stepCm: 1,
      fineStepCm: 0.1,
      pageStepCm: 10,
      describe: (cm) => {
        const px = Math.round((cm / CM_PER_IN) * file.dpi);
        const d = geo.at(px);
        const p = priceLicence(d.w, d.h, file.tier);
        return `${num(d.w)} by ${num(d.h)} pixels, ` +
          `${cm.toFixed(1)} centimetres on the long edge at ${file.dpi} dpi, ` +
          `${LICENCE_TIERS[file.tier].name} licence, ` +
          `${p.minor === 0 ? 'free' : money(p.minor)}.`;
      },
      bubble: (cm) => {
        const px = Math.round((cm / CM_PER_IN) * file.dpi);
        return `${num(px)} px · ${cm.toFixed(1)} cm`;
      },
      onInput: (cm) => {
        setFile({ longPx: Math.round((cm / CM_PER_IN) * file.dpi) }, 'ruler');
      },
      onChange: () => announceLicence(),
    });
    cleanup(() => licenceRuler.destroy());

    const announceLicence = debounce(() => {
      const px = fileDims();
      const p = priceLicence(px.w, px.h, file.tier);
      announce(
        `${num(px.w)} by ${num(px.h)} pixels, ${LICENCE_TIERS[file.tier].name} licence, ` +
        `${p.minor === 0 ? 'free, watermarked' : money(p.minor)}.`
      );
    }, 650);
    cleanup(() => announceLicence.cancel());

    const formatCm = (cm) => (cm >= 100 ? cm.toFixed(0) : cm.toFixed(1));

    /** The range the licence ruler was last built for; see paintFile. */
    let rulerRange = {
      min: (MIN_LICENCE_LONG_PX / file.dpi) * CM_PER_IN,
      max: (tierMaxLongPx() / file.dpi) * CM_PER_IN,
    };

    /**
     * The one place the model is written. `source` names the control that made
     * the edit, and that control is not written back to — which is what keeps
     * the caret still and the ruler from fighting its own rounding.
     */
    function setFile(patch, source) {
      Object.assign(file, patch);

      const maxPx = tierMaxLongPx();
      file.dpi = Math.round(clamp(file.dpi, DPI_MIN, DPI_MAX));
      file.longPx = Math.round(clamp(file.longPx, MIN_LICENCE_LONG_PX, maxPx));

      paintFile(source);
    }

    function paintFile(source) {
      const px = fileDims();
      const longCm = fileLongCm();
      const maxPx = tierMaxLongPx();

      // -- the three linked fields ------------------------------------
      if (source !== 'px' && document.activeElement !== pxInput) {
        pxInput.value = String(file.longPx);
      }
      pxInput.max = String(maxPx);
      if (source !== 'cm' && document.activeElement !== cmInput) {
        cmInput.value = formatCm(longCm);
      }
      cmInput.max = formatCm((maxPx / file.dpi) * CM_PER_IN);
      if (source !== 'dpi' && document.activeElement !== dpiInput) {
        dpiInput.value = String(file.dpi);
      }

      // -- the ruler ---------------------------------------------------
      // `update` redraws the whole scale — up to four hundred tick elements and
      // a layout probe for the magnification note. That is the right cost when
      // the RANGE moves (a new density, a tier cap) and the wrong cost on every
      // keystroke in the pixel field, so the common case only moves the handle.
      if (source !== 'ruler') {
        const minCm = (MIN_LICENCE_LONG_PX / file.dpi) * CM_PER_IN;
        const maxCm = (maxPx / file.dpi) * CM_PER_IN;
        if (minCm !== rulerRange.min || maxCm !== rulerRange.max) {
          rulerRange = { min: minCm, max: maxCm };
          licenceRuler.update({ minCm, maxCm, valueCm: longCm });
        } else {
          licenceRuler.set(longCm, { silent: true });
        }
      }

      // -- quality verdict ---------------------------------------------
      const longIn = file.longPx / file.dpi;
      const q = printQuality(file.longPx, longIn);
      qualityEl.textContent = `${Math.round(q.dpi)} dpi. ${q.note}`;
      qualityEl.dataset.grade = q.grade;

      // -- price -------------------------------------------------------
      const p = priceLicence(px.w, px.h, file.tier);
      licencePriceEl.textContent = p.minor === 0 ? 'Free' : money(p.minor);
      licenceSummaryEl.textContent =
        `${LICENCE_TIERS[file.tier].name} · ${num(px.w)} × ${num(px.h)} px · ` +
        `${p.megapixels.toFixed(1)} MP · ${file.format.toUpperCase()}` +
        (file.tier === 'preview' ? ' · watermarked' : '');

      addLicenceBtn.disabled = false;
      addLicenceBtn.textContent = p.minor === 0
        ? 'Add the free watermarked preview to your collection'
        : 'Add this file to your collection';

      paintEstimate();
      paintView();
      updateLoupeTarget();
      if (proof) proof.setTarget({ dstW: px.w, dstH: px.h });

      // Any change invalidates a file already rendered from other settings.
      clearDownload();
    }

    function paintEstimate() {
      const px = fileDims();
      const bytes = estimateBytes(px.w, px.h, file.format, file.quality / 100, file.complexity);
      estimateEl.textContent =
        `Estimated file size ${formatBytes(bytes)} — an estimate from the pixel count and how much detail this work carries. ` +
        `The real figure replaces it when the file is rendered.`;
    }

    function formatBytes(b) {
      if (b < 1024) return `${b} B`;
      if (b < 1024 * 1024) return `${(b / 1024).toFixed(0)} kB`;
      return `${(b / 1024 / 1024).toFixed(1)} MB`;
    }

    // -- linked inputs -------------------------------------------------
    function readNumber(input) {
      const v = Number(input.value);
      return Number.isFinite(v) ? v : null;
    }

    cleanup(on(root, 'input', '[data-input-px]', () => {
      const v = readNumber(pxInput);
      if (v == null || v < 1) return;
      setFile({ longPx: Math.round(v) }, 'px');
      announceLicence();
    }));
    cleanup(on(root, 'change', '[data-input-px]', () => {
      const v = readNumber(pxInput);
      setFile({ longPx: v == null || v < 1 ? file.longPx : Math.round(v) }, null);
    }));

    cleanup(on(root, 'input', '[data-input-cm]', () => {
      const v = readNumber(cmInput);
      if (v == null || v <= 0) return;
      setFile({ longPx: Math.round((v / CM_PER_IN) * file.dpi) }, 'cm');
      announceLicence();
    }));
    cleanup(on(root, 'change', '[data-input-cm]', () => {
      const v = readNumber(cmInput);
      setFile({ longPx: v == null || v <= 0 ? file.longPx : Math.round((v / CM_PER_IN) * file.dpi) }, null);
    }));

    // Density holds the pixels: the same file, re-labelled.
    cleanup(on(root, 'input', '[data-input-dpi]', () => {
      const v = readNumber(dpiInput);
      if (v == null || v < DPI_MIN || v > DPI_MAX) return;
      setFile({ dpi: Math.round(v) }, 'dpi');
    }));
    cleanup(on(root, 'change', '[data-input-dpi]', () => {
      const v = readNumber(dpiInput);
      setFile({ dpi: v == null ? file.dpi : Math.round(v) }, null);
    }));

    // -- tier ----------------------------------------------------------
    cleanup(on(root, 'change', 'input[name="bench-tier"]', (e) => {
      file.tier = e.target.value;
      const t = LICENCE_TIERS[file.tier];
      tierTermsEl.replaceChildren(
        el('p', { class: 'label' }, `${t.name} — what you may do`),
        el('ul', { class: 'terms__list' }, ...t.terms.map((line) => el('li', {}, line))),
        t.maxLongEdge
          ? el('p', { class: 'fineprint label' },
            `Capped at ${num(t.maxLongEdge)} pixels on the long edge.`)
          : null
      );
      setFile({}, null);
      announceLicence();
    }));

    // -- format and quality ---------------------------------------------
    cleanup(on(root, 'change', 'input[name="bench-format"]', (e) => {
      file.format = e.target.value;
      qualityWrap.hidden = file.format === 'png';
      paintFile(null);
    }));

    cleanup(on(root, 'input', '[data-quality-slider]', () => {
      file.quality = Number(qualitySlider.value);
      qualityValue.textContent = String(file.quality);
      paintEstimate();
      clearDownload();
    }));

    // ------------------------------------------------------------------
    // Encoder support. Asked once, honestly, rather than assumed.
    // ------------------------------------------------------------------
    (async () => {
      const probe = document.createElement('canvas');
      probe.width = probe.height = 2;
      const can = (mime) => new Promise((res) => {
        try { probe.toBlob((b) => res(Boolean(b) && b.type === mime), mime, 0.8); }
        catch { res(false); }
      });
      const supported = {
        webp: await can('image/webp'),
        avif: await can('image/avif'),
      };
      if (ctx.signal.aborted) return;
      for (const key of ['webp', 'avif']) {
        const input = $(`input[name="bench-format"][value="${key}"]`, root);
        if (!input || supported[key]) continue;
        input.disabled = true;
        const option = input.closest('.option');
        option?.classList.add('option--unavailable');
        const limit = el('span', { class: 'option__limit label' },
          'This browser cannot write this format. A server would.');
        option?.querySelector('.option__body')?.append(limit);
      }
    })();

    // ------------------------------------------------------------------
    // Rendering
    // ------------------------------------------------------------------
    const STAGES = [
      { at: 0, key: 'decode', name: 'Decoding to linear light' },
      { at: 0.1, key: 'pass1', name: 'First pass' },
      { at: 0.42, key: 'pass2', name: 'Second pass' },
      { at: 0.75, key: 'sharpen', name: 'Restoring acuity' },
      { at: 0.85, key: 'encode8', name: 'Back to 8-bit, with dither' },
      { at: 1, key: 'file', name: 'Writing the file' },
    ];

    function stageDetail(key, src, dst) {
      const scale = Math.min(dst.w / src.w, dst.h / src.h);
      const sharpen = scale < 0.95 ? Math.min(0.55, (1 - scale) * 0.7) : 0;
      // resampleLinear does the axis that shrinks most first; for a proportional
      // reduction the ratios are equal and it takes the horizontal pass first.
      const horizontalFirst = (dst.w / src.w) <= (dst.h / src.h);
      switch (key) {
        case 'decode': return `${num(src.w)} × ${num(src.h)} pixels, sRGB decoded through a 256-entry table`;
        case 'pass1': return horizontalFirst
          ? `horizontal — ${num(src.w)} columns to ${num(dst.w)}, over ${num(src.h)} rows`
          : `vertical — ${num(src.h)} rows to ${num(dst.h)}, over ${num(src.w)} columns`;
        case 'pass2': return horizontalFirst
          ? `vertical — ${num(src.h)} rows to ${num(dst.h)}, over ${num(dst.w)} columns`
          : `horizontal — ${num(src.w)} columns to ${num(dst.w)}, over ${num(dst.h)} rows`;
        case 'sharpen': return sharpen > 0
          ? `unsharp mask at ${(sharpen * 100).toFixed(0)}%, scaled to a ${(1 / scale).toFixed(1)}× reduction`
          : 'not needed — nothing was reduced';
        case 'encode8': return `${num(dst.w)} × ${num(dst.h)} back to sRGB bytes`;
        case 'file': return `${file.format.toUpperCase()}${file.format === 'png' ? '' : ` at quality ${file.quality}`}`;
        default: return '';
      }
    }

    function buildStages(src, dst) {
      stagesEl.replaceChildren(
        ...STAGES.map((s) =>
          el('li', { class: 'stages__item', 'data-stage': s.key, 'data-state': 'waiting' },
            el('span', { class: 'stages__mark', 'aria-hidden': 'true' }),
            el('span', { class: 'stages__name' }, s.name),
            el('span', { class: 'stages__detail label' }, stageDetail(s.key, src, dst))))
      );
    }

    function markStages(runningIndex) {
      const items = $$('.stages__item', stagesEl);
      items.forEach((li, i) => {
        li.dataset.state = i < runningIndex ? 'done' : i === runningIndex ? 'running' : 'waiting';
      });
    }

    function finishStages() {
      for (const li of $$('.stages__item', stagesEl)) li.dataset.state = 'done';
    }

    function clearDownload() {
      if (downloadUrl) { URL.revokeObjectURL(downloadUrl); downloadUrl = null; }
      if (downloadLink) {
        downloadLink.hidden = true;
        downloadLink.removeAttribute('href');
      }
    }
    cleanup(clearDownload);

    /**
     * Paint the watermark on the free tier.
     *
     * REAL PIXELS, not a CSS overlay: the file that leaves this page carries it,
     * and a screenshot of the page would not. That is the difference between a
     * watermark and a label.
     *
     * The two inks come from --fg and --paper, so no colour is invented here,
     * but which of the pair is used for the text is decided by MEASURING them
     * rather than by trusting their names. Those tokens swap places between the
     * light and dark palettes, and a file is not a page: it must look the same
     * whichever theme the visitor happened to be using when they made it. So the
     * darker of the two always draws the letterform and the lighter always draws
     * the halo, which also guarantees the mark survives on top of any part of
     * any painting.
     */
    function inkPair() {
      const styles = getComputedStyle(document.documentElement);
      const parse = (v) => {
        const m = /^#?([0-9a-f]{6})$/i.exec(String(v || '').trim());
        if (!m) return null;
        const n = parseInt(m[1], 16);
        const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
        return { css: `#${m[1]}`, lum: 0.2126 * r + 0.7152 * g + 0.0722 * b };
      };
      const a = parse(styles.getPropertyValue('--fg'));
      const b = parse(styles.getPropertyValue('--paper'));
      if (!a || !b) return { dark: 'rgb(24,22,20)', light: 'rgb(246,244,240)' };
      return a.lum <= b.lum ? { dark: a.css, light: b.css } : { dark: b.css, light: a.css };
    }

    function watermark(canvas) {
      const c = canvas.getContext('2d');
      const w = canvas.width, h = canvas.height;
      const { dark, light } = inkPair();
      const family = getComputedStyle(document.documentElement)
        .getPropertyValue('--font-ui').trim() || 'sans-serif';

      const size = Math.round(clamp(Math.min(w, h) / 15, 13, 72));
      const text = 'SAKSHAM · PREVIEW · NOT LICENSED';

      c.save();
      c.font = `600 ${size}px ${family}`;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      // Tile from the measured width rather than a guessed multiple, so the mark
      // covers a postage stamp and a 5000-pixel master equally well.
      const textWidth = c.measureText(text).width || size * 14;
      const xStep = textWidth + size * 2.5;
      const yStep = size * 3.4;
      const reach = Math.hypot(w, h) / 2 + Math.max(xStep, yStep);

      c.translate(w / 2, h / 2);
      c.rotate(-Math.PI / 6);
      c.lineWidth = Math.max(1.5, size / 7);
      c.lineJoin = 'round';
      c.strokeStyle = light;
      c.fillStyle = dark;
      let row = 0;
      for (let y = -reach; y <= reach; y += yStep, row++) {
        // Brick-bond offset: an aligned grid can be cropped out between columns.
        const offset = (row % 2) * (xStep / 2);
        for (let x = -reach + offset; x <= reach; x += xStep) {
          c.globalAlpha = 0.32;
          c.strokeText(text, x, y);
          c.globalAlpha = 0.42;
          c.fillText(text, x, y);
        }
      }
      c.restore();

      // A solid bar as well, so a careless crop cannot remove the notice.
      c.save();
      const barH = Math.max(20, Math.round(h * 0.05));
      c.globalAlpha = 0.9;
      c.fillStyle = dark;
      c.fillRect(0, h - barH, w, barH);
      c.globalAlpha = 1;
      c.fillStyle = light;
      c.font = `600 ${Math.round(barH * 0.46)}px ${family}`;
      c.textAlign = 'left';
      c.textBaseline = 'middle';
      c.fillText(
        `${work.title} — watermarked preview, not licensed for use`,
        Math.round(barH * 0.4), h - barH / 2
      );
      c.restore();
    }

    /** The source the render is made from: the largest file we can reasonably get. */
    async function renderSource(targetLong) {
      // The preview already in memory is enough whenever it is not smaller than
      // the target; otherwise fetch the full-resolution JPEG.
      if (sourceImage && Math.max(sourceImage.naturalWidth, sourceImage.naturalHeight) >= targetLong) {
        return { img: sourceImage, upscaling: false };
      }
      const bigger = await loadFirstImage(fullSources(work), { signal: ctx.signal });
      if (bigger) {
        const long = Math.max(bigger.naturalWidth, bigger.naturalHeight);
        return { img: bigger, upscaling: long < targetLong };
      }
      if (sourceImage) {
        return {
          img: sourceImage,
          upscaling: Math.max(sourceImage.naturalWidth, sourceImage.naturalHeight) < targetLong,
        };
      }
      return { img: null, upscaling: false };
    }

    async function doRender() {
      if (rendering) return;
      const px = fileDims();
      rendering = true;
      renderBtn.disabled = true;
      cancelBtn.hidden = false;
      clearDownload();
      renderStatus.textContent = 'Fetching the source file…';

      try {
        const { img, upscaling } = await renderSource(Math.max(px.w, px.h));
        if (ctx.signal.aborted) return;
        if (!img) {
          renderStatus.textContent =
            'There is no image file for this work on the server, so nothing can be rendered.';
          return;
        }

        const src = { w: img.naturalWidth, h: img.naturalHeight };
        buildStages(src, { w: px.w, h: px.h });
        markStages(0);

        if (!(await client.probe())) {
          renderStatus.textContent =
            'This browser cannot run the renderer on a background thread, so the page will be unresponsive for a few seconds. Nothing is wrong.';
        }

        // Read the source pixels at native resolution.
        const scratch = document.createElement('canvas');
        scratch.width = src.w;
        scratch.height = src.h;
        const sctx = scratch.getContext('2d', { willReadFrequently: true });
        sctx.drawImage(img, 0, 0);
        const data = sctx.getImageData(0, 0, src.w, src.h);

        const started = performance.now();
        const result = await client.resample({
          pixels: data.data,
          srcW: src.w, srcH: src.h,
          dstW: px.w, dstH: px.h,
          options: {},
          onId: (jid) => { renderJobId = jid; cancelBtn.disabled = jid == null; },
          onProgress: (v) => {
            let running = 0;
            for (let i = 0; i < STAGES.length; i++) if (STAGES[i].at <= v + 1e-6) running = i;
            markStages(running);
          },
        });
        if (ctx.signal.aborted) return;

        markStages(STAGES.length - 1);
        renderStatus.textContent = `Resampled in ${Math.round(result.ms)} ms. Encoding…`;

        // Paint the result and encode it.
        const out = document.createElement('canvas');
        out.width = result.width;
        out.height = result.height;
        const octx = out.getContext('2d');
        const imageData = octx.createImageData(result.width, result.height);
        imageData.data.set(result.pixels);
        octx.putImageData(imageData, 0, 0);

        // WATERMARK UNTIL PURCHASE - and the emphasis is on "until", not on
        // "preview".
        //
        // This used to read `if (file.tier === 'preview')`, which watermarked
        // only the free tier. Anyone could therefore pick the extended
        // commercial licence at full resolution, press Render, and download a
        // clean file without paying - while /licences/ told them, in as many
        // words, that "everything this site renders for you before a licence is
        // recorded carries a visible watermark". The page was making a promise
        // the code did not keep, which is worse than not making it.
        //
        // Now the mark comes off only when a paid order in this browser records
        // this work, at this tier, at a size at least as large as the one being
        // rendered. Everything else - free tier, unpurchased paid tiers, a
        // bigger size than was bought - carries it.
        //
        // This is a client-side check and it is honest about what that means: it
        // is a courtesy to a buyer who has paid, not a lock. A static site
        // cannot gate a download, /licences/ says so plainly, and the real fix
        // is a signed expiring URL issued by a payment webhook against private
        // storage. What this does guarantee is that the site no longer hands out
        // an unmarked commercial file to someone who has not been through the
        // checkout at all.
        const licensed = hasRecordedLicence(ctx.store, work.slug, file.tier, px.w, px.h);
        const isPreview = file.tier === 'preview' || !licensed;
        if (isPreview) watermark(out);

        const mime = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', avif: 'image/avif' }[file.format];
        const blob = await new Promise((res) => out.toBlob(res, mime, file.quality / 100));
        if (ctx.signal.aborted) return;
        if (!blob) {
          renderStatus.textContent = 'This browser refused to encode that format. Choose another.';
          return;
        }

        finishStages();
        downloadUrl = URL.createObjectURL(blob);
        const ext = blob.type.split('/')[1] || file.format;
        downloadLink.href = downloadUrl;
        downloadLink.download =
          `${work.slug}-${px.w}x${px.h}${isPreview ? '-preview-watermarked' : ''}.${ext === 'jpeg' ? 'jpg' : ext}`;
        downloadLink.hidden = false;
        downloadLink.textContent = `Download ${formatBytes(blob.size)}`;

        const wrongFormat = blob.type !== mime;
        estimateEl.textContent =
          `Rendered file ${formatBytes(blob.size)} — the real figure, not an estimate.`;

        const notes = [
          `${num(src.w)} × ${num(src.h)} reduced to ${num(px.w)} × ${num(px.h)} in ${Math.round(result.ms)} ms`,
        ];
        if (result.onMainThread) notes.push('computed on the main thread');
        if (upscaling) {
          notes.push(
            `the largest file on this server is ${num(Math.max(src.w, src.h))} pixels, so this render enlarges rather than reduces`
          );
        }
        if (wrongFormat) notes.push(`this browser wrote ${blob.type} instead of ${mime}`);
        if (isPreview) notes.push('watermarked, as the free tier is');
        renderStatus.textContent = `${notes.join(' · ')}.`;
        announce(`File ready, ${formatBytes(blob.size)}.`);
      } catch (err) {
        if (ctx.signal.aborted) return;
        if (err && err.cancelled) {
          renderStatus.textContent = 'Cancelled. Nothing was written.';
          for (const li of $$('.stages__item', stagesEl)) {
            if (li.dataset.state === 'running') li.dataset.state = 'waiting';
          }
        } else {
          renderStatus.textContent = `The render failed: ${err?.message || err}`;
        }
      } finally {
        rendering = false;
        renderJobId = null;
        renderBtn.disabled = false;
        cancelBtn.hidden = true;
      }
    }

    cleanup(on(root, 'click', '[data-render]', () => { doRender(); }));
    cleanup(on(root, 'click', '[data-cancel]', () => {
      if (renderJobId != null) {
        client.cancel(renderJobId);
        renderStatus.textContent = 'Cancelling — the renderer stops between passes.';
      } else {
        renderStatus.textContent =
          'This render is running on the main thread and cannot be interrupted. It will finish shortly.';
      }
    }));

    // ==================================================================
    // Collection
    // ==================================================================
    function addLine(line, { unique = false } = {}) {
      const cart = store.get().cart;
      const lines = cart.lines.slice();
      const at = lines.findIndex((l) => l.id === line.id);
      if (at >= 0) {
        if (unique) {
          announce(`${line.title} is already in your collection.`);
          return;
        }
        lines[at] = { ...lines[at], quantity: (lines[at].quantity ?? 1) + 1 };
      } else {
        lines.push(line);
      }
      store.set({ cart: { ...cart, lines } });
      announce(`${line.title} added to your collection, ${line.minor === 0 ? 'free' : money(line.minor)}.`);
    }

    cleanup(on(root, 'click', '[data-add-original]', () => {
      const o = work.original;
      if (!o?.available || o.minor == null) return;
      addLine({
        id: `original:${work.slug}`,
        kind: 'original',
        title: `${work.title} — original`,
        minor: o.minor,
        quantity: 1,
        weightGrams: Math.round(dims.width * dims.height * 0.9 + 2500),
        widthInches: cmToInches(dims.width),
        heightInches: cmToInches(dims.height),
        slug: work.slug,
        meta: { medium: work.medium, year: work.year, dimensionsCm: dims },
      }, { unique: true });
    }));

    cleanup(on(root, 'click', '[data-add-print]', () => {
      const r = printPrice();
      if (!r.ok || r.soldOut) return;
      const d = printDims();
      addLine({
        id: `print:${work.slug}:${print.material}:${print.longIn}:${print.frame}:${print.mount}`,
        kind: 'print',
        title: `${work.title} — ${PRINT_MATERIALS[print.material].name}, ${trim(d.w)}×${trim(d.h)} in`,
        minor: r.minor,
        quantity: 1,
        weightGrams: r.weightGrams,
        widthInches: r.outerInches.width,
        heightInches: r.outerInches.height,
        slug: work.slug,
        meta: {
          material: print.material, frame: print.frame, mount: print.mount,
          editionSize, sold: editionSold,
        },
      });
    }));

    cleanup(on(root, 'click', '[data-add-licence]', () => {
      const px = fileDims();
      const p = priceLicence(px.w, px.h, file.tier);
      addLine({
        id: `licence:${work.slug}:${file.tier}:${px.w}x${px.h}:${file.format}`,
        kind: 'licence',
        title: `${work.title} — ${LICENCE_TIERS[file.tier].name} licence, ${num(px.w)}×${num(px.h)} px`,
        minor: p.minor,
        quantity: 1,
        slug: work.slug,
        meta: {
          tier: file.tier, width: px.w, height: px.h,
          format: file.format, dpi: file.dpi, quality: file.quality,
          megapixels: Number(p.megapixels.toFixed(2)),
        },
      }, { unique: true });
    }));

    // ==================================================================
    // Tabs
    // ==================================================================
    const tabButtons = $$('[role="tab"]', root);

    function selectTab(next, { focus = false } = {}) {
      if (!tabButtons.some((b) => b.dataset.tab === next)) return;
      tab = next;
      for (const button of tabButtons) {
        const on_ = button.dataset.tab === next;
        button.setAttribute('aria-selected', String(on_));
        button.tabIndex = on_ ? 0 : -1;
        if (on_ && focus) button.focus();
      }
      for (const panel of $$('[role="tabpanel"]', root)) {
        panel.hidden = panel.dataset.panel !== next;
      }

      // Keep the URL honest so a chosen tab can be linked and reloaded.
      const url = new URL(location.href);
      url.searchParams.set('buy', next);
      history.replaceState(history.state, '', url.pathname + url.search);

      if (next === 'file') {
        const p = ensureProof();
        const px = fileDims();
        p?.setTarget({ dstW: px.w, dstH: px.h });
        if (sourceImage) p?.setImage(sourceImage);
      }
      paintView();
      updateLoupeTarget();
    }

    cleanup(on(root, 'click', '[role="tab"]', (e, target) => {
      selectTab(target.dataset.tab);
    }));

    cleanup(on(root, 'keydown', '[role="tab"]', (e, target) => {
      const i = tabButtons.indexOf(target);
      if (i < 0) return;
      let next = null;
      switch (e.key) {
        case 'ArrowRight': next = tabButtons[(i + 1) % tabButtons.length]; break;
        case 'ArrowLeft': next = tabButtons[(i - 1 + tabButtons.length) % tabButtons.length]; break;
        case 'Home': next = tabButtons[0]; break;
        case 'End': next = tabButtons[tabButtons.length - 1]; break;
        default: return;
      }
      e.preventDefault();
      selectTab(next.dataset.tab, { focus: true });
    }));

    // ==================================================================
    // Start
    // ==================================================================
    reconcilePrintOptions();
    paintPrint();
    paintFile(null);
    if (tab === 'file') ensureProof();
    paintView();
    updateLoupeTarget();

    const onResize = () => { paintScaleBar(); };
    window.addEventListener('resize', onResize, { passive: true });
    cleanup(() => window.removeEventListener('resize', onResize));

    // Keep the true-scale plate correct if the visitor calibrates their wall
    // while the bench is open: --cm changes and the scale bar must follow.
    const mo = new MutationObserver(() => paintScaleBar());
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'data-calibrated'] });
    cleanup(() => mo.disconnect());

    return cleanup.dispose;
  },
};

/**
 * Has this browser recorded a PAID order containing this licence?
 *
 * Matches on work, tier, and a purchased size at least as large as the one being
 * asked for, so buying the 1600px personal licence does not silently unlock the
 * full-resolution extended one.
 *
 * Deliberately conservative: anything it cannot verify is treated as unlicensed,
 * and the file is watermarked. Being wrong in that direction inconveniences a
 * buyer who can still fetch their file from the accession record; being wrong in
 * the other direction gives away a commercial licence.
 */
function hasRecordedLicence(store, slug, tier, width, height) {
  if (!store || tier === 'preview') return false;
  const orders = store.get?.().orders;
  if (!Array.isArray(orders)) return false;
  const PAID = new Set(['paid', 'inProduction', 'shipped', 'delivered']);
  return orders.some((order) => {
    if (!order || !PAID.has(order.status) || !Array.isArray(order.lines)) return false;
    return order.lines.some((line) => {
      if (!line || line.kind !== 'licence' || line.slug !== slug) return false;
      const m = line.meta || {};
      if (m.tier !== tier) return false;
      return Number(m.width) >= width && Number(m.height) >= height;
    });
  });
}
