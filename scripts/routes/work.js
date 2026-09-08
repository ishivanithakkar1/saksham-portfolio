/**
 * THE WALL — /works/:slug/
 *
 * One work, alone, hung on the centre line, with the wall label in the right
 * rail. The most important page on the site: it is where a buyer decides.
 *
 * WHAT THIS FILE IS AND IS NOT
 *
 * It is a COMPOSITION, not a component. The artwork is drawn by `plate()` from
 * ui/hang.js and the label by `wallLabel()` from ui/wall-label.js, because a
 * work must be exactly the same object on this page as it is in the corridor —
 * same true-scale arithmetic, same illumination, same ladder, same words. A
 * second implementation of either would be a second set of prices, and two sets
 * of prices is how a gallery loses a buyer's trust.
 *
 * What this route owns is everything that is only true of a work standing
 * alone: the structured data, the provenance line, the wall text, the walk
 * along the wall, the acquisition, and the detail view.
 *
 * PRICE AT REST. The full ladder — Original / Edition from / Licence from —
 * comes back inside render()'s string, formatted, before any interaction.
 * mount() re-formats those same figures into another currency and does not, at
 * any point, reveal one.
 *
 * MOTION. Nothing on this page moves the artwork. The plate is illuminated by
 * hang.css (brightness and contrast, multiplied by --stillness); the detail
 * view appears without a transition, because a work must never be scaled or
 * faded into place.
 */

import { works, workBySlug, roomBySlug } from '../../data/catalogue.js';
import { BASE_CURRENCY, CURRENCIES, formatMoney, convert, cmToInches } from '../lib/pricing.js';
import { formatDimensions, loadCalibration, fitsWall } from '../lib/scale.js';
import { html, raw } from '../lib/store.js';
import { $, $$, el, on, bag, announce, debounce, rafThrottle } from '../core/dom.js';

import { plate, mountPlates, describeWork, assetUrl } from '../ui/hang.js';
import { wallLabel, mountWallLabels, priceLadder, editionStatement } from '../ui/wall-label.js';

/* =========================================================================
   Small helpers
   ====================================================================== */

const currencyOf = (state) => (CURRENCIES[state?.currency] ? state.currency : BASE_CURRENCY);
const unitsOf = (state) => (state?.units === 'in' ? 'in' : 'cm');

function money(minor, currency) {
  if (!Number.isFinite(minor)) return null;
  const code = CURRENCIES[currency] ? currency : BASE_CURRENCY;
  return formatMoney(code === BASE_CURRENCY ? minor : convert(minor, code), code);
}

const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'];
const ordinal = (n) => ORDINALS[n - 1] || `${n}th`;

const COUNT_WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const countWord = (n) => COUNT_WORDS[n] ?? String(n);

/** Where this work sits in its series, and how many keep it company. */
function seriesPlacement(work) {
  const room = roomBySlug(work.seriesId);
  const slugs = room?.works?.length
    ? room.works
    : works.filter((w) => w.seriesId === work.seriesId).map((w) => w.slug);
  return { room, index: slugs.indexOf(work.slug) + 1, total: slugs.length };
}

/** The works either side of this one, in catalogue order — the order of the wall. */
function neighbours(work) {
  const i = works.findIndex((w) => w.slug === work.slug);
  return {
    prev: i > 0 ? works[i - 1] : null,
    next: i >= 0 && i < works.length - 1 ? works[i + 1] : null,
  };
}

/**
 * Materials and care, written from the medium rather than boilerplated.
 * A buyer spending five figures is entitled to know what arrives and how to
 * keep it, and "archival quality" is not an answer to either question.
 */
function materialsNote(work) {
  const medium = String(work.medium || '');
  const gsm = /(\d+)\s*gsm/i.exec(medium);
  const long = Math.max(work.dimensionsCm.width, work.dimensionsCm.height);

  if (/cotton rag|paper/i.test(medium)) {
    return `Pigment on ${gsm ? `${gsm[1]}gsm` : 'archival'} cotton rag — acid free, unbuffered, rated beyond a century under normal indoor light. Every sheet keeps a 4cm unprinted margin on all four sides, so it can be handled and hinged without anything touching the image. ${
      long > 60
        ? 'At this size the sheet travels rolled in a 100mm tube and wants a day flat under weight before it is framed.'
        : 'At this size the sheet ships flat between acid-free boards.'
    } Frame it behind museum glass or acrylic and keep it off a wall that takes direct sun.`;
  }

  if (/canvas/i.test(medium)) {
    return `Cotton canvas stretched over a 38mm kiln-dried pine bar, sized and grounded by hand, with the painting continued round the sides so it can hang unframed. It ships stretched, wired and crated. Dust it with a dry brush and nothing else, and keep it off a wall shared with a bathroom or an outside face.`;
  }

  return `${medium}. It ships insured in a crate built to its own dimensions, with hanging fixings and a condition photograph taken the day it left the studio.`;
}

/** Escape a JSON-LD payload so nothing inside it can close the script element. */
function jsonLdBlock(data) {
  const json = JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
  return raw(`<script type="application/ld+json">${json}</script>`);
}

const majorString = (minor) => (minor / 100).toFixed(2);

/* =========================================================================
   Structured data.

   A wall label a machine can read. Every figure is quoted in the base currency,
   because that is what the checkout actually charges; publishing a converted
   figure here would publish a price the studio will not honour.
   ====================================================================== */

function structuredData(work) {
  const ladder = priceLadder(work, { currency: BASE_CURRENCY });
  const path = `/works/${work.slug}/`;
  const seller = { '@type': 'Person', name: 'Saksham' };
  const offers = [];

  if (ladder.original.minor) {
    offers.push({
      '@type': 'Offer',
      name: 'Original work',
      price: majorString(ladder.original.minor),
      priceCurrency: BASE_CURRENCY,
      availability: ladder.original.available ? 'https://schema.org/InStock' : 'https://schema.org/SoldOut',
      itemCondition: 'https://schema.org/NewCondition',
      eligibleQuantity: { '@type': 'QuantitativeValue', value: 1, unitText: 'unique work' },
      url: path,
      seller,
    });
  }

  if (ladder.edition.minor != null && !ladder.edition.soldOut) {
    offers.push({
      '@type': 'AggregateOffer',
      name: 'Editioned prints',
      lowPrice: majorString(ladder.edition.minor),
      priceCurrency: BASE_CURRENCY,
      availability: 'https://schema.org/InStock',
      offerCount: ladder.edition.remaining == null ? undefined : ladder.edition.remaining,
      url: `${path}print/`,
      seller,
    });
  }

  if (ladder.licence.minor != null) {
    offers.push({
      '@type': 'Offer',
      name: 'Digital licence',
      price: majorString(ladder.licence.minor),
      priceCurrency: BASE_CURRENCY,
      availability: 'https://schema.org/InStock',
      category: 'Digital licence',
      url: `${path}print/`,
      seller,
    });
  }

  const data = {
    '@context': 'https://schema.org',
    '@type': 'VisualArtwork',
    name: work.title,
    url: path,
    dateCreated: String(work.year),
    artform: 'Painting',
    artMedium: work.medium,
    artworkSurface: /canvas/i.test(work.medium) ? 'Canvas' : 'Cotton rag paper',
    abstract: work.statement || undefined,
    description: describeWork(work, { mode: 'full' }),
    creator: seller,
    isPartOf: { '@type': 'CreativeWorkSeries', name: work.seriesName, url: `/rooms/${work.seriesId}/` },
    width: { '@type': 'QuantitativeValue', value: work.dimensionsCm.width, unitCode: 'CMT' },
    height: { '@type': 'QuantitativeValue', value: work.dimensionsCm.height, unitCode: 'CMT' },
    image: assetUrl(work.images?.full || '') || undefined,
  };

  if (offers.length === 1) data.offers = offers[0];
  else if (offers.length > 1) data.offers = offers;

  return data;
}

/* =========================================================================
   The rail: label, actions, provenance.
   ====================================================================== */

function railBlock(work, { currency, units }) {
  return html`
    <div class="wall__label-host" data-label-host>${
      raw(wallLabel(work, {
        variant: 'label',
        headingLevel: 1,
        actions: false,      // the wall writes its own; wallLabel's "Acquire"
        units,               // links to this very page, which is where we are
        currency,
        class: 'wall-label--hung',
      }))
    }</div>

    <div class="wall__rail-extra">
      <div class="wall__actions">
        ${work.original?.available
          ? html`<button type="button" class="wall__action wall__action--primary" data-acquire>
              Add the original to your collection
            </button>`
          : html`<a class="wall__action wall__action--primary" href="/commissions/">
              Commission something like it
            </a>`}
        <p class="wall__held" data-held hidden>
          The original is in your collection.
          <a href="/collection/">Go to the collection</a>
        </p>
        <a class="wall__action" href="/works/${work.slug}/print/">Editions and files</a>
        <button type="button" class="wall__action" data-open-closer>Look closer</button>
      </div>

      <p class="wall__provenance">${raw(provenanceText(work))}</p>
    </div>
  `.value;
}

function provenanceText(work) {
  const edition = editionStatement(work);
  const size = work.edition?.size ?? null;

  const remaining = edition.remaining;

  const first = size === null
    ? 'The painting is unique. The edition drawn from it is open, so prints are made to order and numbered in the sequence they are issued.'
    : size === 1
      ? 'Unique. There is one painting and one print, and no more will be made.'
      : remaining === 0
        ? `The painting is unique. The edition of ${size} prints drawn from it is complete, and no further impressions will be made.`
        : `The painting is unique. The edition drawn from it runs to ${size} prints, numbered and signed in pencil in the lower margin; ${remaining} ${remaining === 1 ? 'is' : 'are'} still to be had.`;

  return html`${first}
    Whatever you buy leaves the studio with a signed certificate of accession:
    a single sheet stating the work’s reference, its exact dimensions, the date
    it was made, the number issued, and the date it left. It is what a future
    buyer will ask you for.
    <a href="/provenance/">A certificate can be checked against the studio record.</a>`.value;
}

/* =========================================================================
   render
   ====================================================================== */

function absent(slug) {
  const query = String(slug || '').toLowerCase();
  const near = works
    .map((w) => {
      const s = w.slug.toLowerCase();
      let score = 0;
      if (query.length >= 3 && s.startsWith(query.slice(0, 3))) score += 2;
      if (query && (s.includes(query) || query.includes(s))) score += 3;
      if (query && w.seriesId && query.includes(w.seriesId)) score += 2;
      return { work: w, score };
    })
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map((r) => r.work);

  return html`
    <article class="wall wall--absent">
      <h1 class="title wall__absent-title">This work is not in the catalogue</h1>
      <div class="prose">
        <p>Nothing is catalogued under <span class="mono">${slug || '(no reference)'}</span>.
          Either the address has a character out of place, or the work has been
          withdrawn from the wall and its page taken down with it.</p>
        <p>There are ${countWord(works.length)} works on the wall, and every one
          of them is priced on its label.</p>
      </div>

      ${near.length
        ? html`<div class="wall__absent-near">
            <h2 class="label">Did you mean</h2>
            <ul class="wall__absent-list">
              ${near.map((w) => html`<li>
                <a href="/works/${w.slug}/">${w.title}</a>
                <span class="wall__absent-meta">${w.seriesName}, ${w.year}, ${formatDimensions(w.dimensionsCm.width, w.dimensionsCm.height, 'cm')}</span>
              </li>`)}
            </ul>
          </div>`
        : raw('')}

      <p class="wall__absent-actions">
        <a class="wall__action wall__action--primary" href="/works/">Walk the wall</a>
        <a class="wall__action" href="/catalogue/">Price list</a>
      </p>
    </article>
  `.value;
}

function render(ctx) {
  const work = workBySlug(ctx.params.slug);
  if (!work) return absent(ctx.params.slug);

  const state = ctx.store?.get?.() ?? {};
  const currency = currencyOf(state);
  const units = unitsOf(state);

  const placement = seriesPlacement(work);
  const { prev, next } = neighbours(work);
  const visual = describeWork(work, { mode: 'visual' });
  const editionSize = work.edition?.size ?? null;

  return html`
    <article class="wall" data-work="${work.slug}">
      ${jsonLdBlock(structuredData(work))}

      <div class="wall__stage">
        <div class="wall__hang">
          ${raw(plate(work, {
            priority: true,      // the one eager image on this page
            mode: 'hang',        // centred on --centre-line, which never moves
            scaleBar: true,      // the round-number hairline and the comparison
            altMode: 'visual',   // the label beside it already states the facts
            class: 'wall__plate',
          }))}
        </div>

        <aside class="wall__rail" aria-label="Wall label">
          ${raw(railBlock(work, { currency, units }))}
        </aside>
      </div>

      <div class="wall__text">
        <section class="wall__text-block">
          <h2 class="label">The work</h2>
          <div class="prose">
            <p>${work.statement || placement.room?.note || ''}</p>
            <p>${visual}</p>
            ${work.note ? html`<p>${work.note}</p>` : raw('')}
          </div>
        </section>

        <section class="wall__text-block">
          <h2 class="label">In the series</h2>
          <div class="prose">
            <p>The ${ordinal(placement.index || 1)} of ${countWord(placement.total || 1)}
              works in <a href="/rooms/${work.seriesId}/">${work.seriesName}</a>.
              ${placement.room?.note || ''}</p>
            ${placement.room?.scaleNote ? html`<p>${placement.room.scaleNote}</p>` : raw('')}
          </div>
        </section>

        <section class="wall__text-block">
          <h2 class="label">Materials and care</h2>
          <div class="prose">
            <p>${materialsNote(work)}</p>
            <p>Prints come off the same file this page is showing you —
              <span class="num">${work.pixels.width}</span> ×
              <span class="num">${work.pixels.height}</span> pixels,
              <span class="num">${work.megapixels}</span> megapixels.
              ${editionSize == null
                ? 'The edition is open, so the price does not move as copies are issued.'
                : `As the edition of ${editionSize} is taken up the price rises, and the number still to be had is on the label.`}</p>
          </div>
        </section>
      </div>

      <nav class="wall__walk" aria-label="Along the wall">
        ${prev
          ? html`<a class="wall__walk-link wall__walk-link--prev" href="/works/${prev.slug}/">
              <span class="label">Previous</span>
              <span class="wall__walk-title">${prev.title}</span>
              <span class="wall__walk-meta num">${formatDimensions(prev.dimensionsCm.width, prev.dimensionsCm.height, units)}</span>
            </a>`
          : html`<p class="wall__walk-link wall__walk-link--end">
              <span class="label">Previous</span>
              <span class="wall__walk-title">The wall starts here</span>
            </p>`}

        <a class="wall__walk-link wall__walk-link--index" href="/works/">
          <span class="label">All works</span>
          <span class="wall__walk-title">${countWord(works.length)} on the wall</span>
        </a>

        ${next
          ? html`<a class="wall__walk-link wall__walk-link--next" href="/works/${next.slug}/">
              <span class="label">Next</span>
              <span class="wall__walk-title">${next.title}</span>
              <span class="wall__walk-meta num">${formatDimensions(next.dimensionsCm.width, next.dimensionsCm.height, units)}</span>
            </a>`
          : html`<p class="wall__walk-link wall__walk-link--end">
              <span class="label">Next</span>
              <span class="wall__walk-title">The wall ends here</span>
            </p>`}
      </nav>

      <dialog class="closer" data-closer aria-labelledby="closer-title" aria-describedby="closer-help">
        <div class="closer__bar">
          <h2 class="closer__title label" id="closer-title">${work.title} — detail</h2>
          <div class="closer__tools">
            <button type="button" class="closer__btn" data-zoom="out" aria-label="Zoom out">−</button>
            <span class="closer__level mono" data-zoom-level aria-hidden="true">100%</span>
            <button type="button" class="closer__btn" data-zoom="in" aria-label="Zoom in">+</button>
            <button type="button" class="closer__btn" data-zoom="reset">Fit</button>
            <button type="button" class="closer__btn closer__btn--close" data-close-closer>Close</button>
          </div>
        </div>

        <div class="closer__stage" data-stage tabindex="0" role="group"
             aria-label="Detail of ${work.title}. Drag to move, or use the arrow keys."
             aria-describedby="closer-help">
          <img class="closer__img" data-closer-img alt=""
               width="${work.pixels.width}" height="${work.pixels.height}" hidden>
          <p class="closer__status" data-closer-status>Opening the full photograph.</p>
        </div>

        <p class="closer__help label" id="closer-help">
          Drag, or use the arrow keys, to move across the work. Plus and minus
          zoom; <kbd>0</kbd> fits it back into the frame; <kbd>Esc</kbd> closes.
        </p>
        <p class="visually-hidden">${describeWork(work, { mode: 'full' })}</p>
      </dialog>
    </article>
  `.value;
}

/* =========================================================================
   mount
   ====================================================================== */

function mount(root, ctx) {
  const off = bag();
  const work = workBySlug(ctx.params.slug);
  if (!work) return off.dispose;

  /* ---- the shared components' own runtimes ----------------------------- */
  // The measured scale bar, the "continues above/below" hairlines, and the
  // illumination sweep for files that decoded before the listener attached.
  off(mountPlates(root));
  // Currency. Every figure is already correct in USD; this only re-formats.
  off(mountWallLabels(root, { store: ctx.store }));

  /* ---- "look closer", over the work itself -----------------------------
     Injected rather than rendered, because it is inert without JavaScript and
     an affordance that cannot do anything is worse than none. The rail's
     button is in the markup for the same reason it is safe there: the rail is
     where a visitor looks for controls, and the whole view is script-rendered
     anyway.                                                                */
  const figure = $('.plate__figure', root);
  if (figure) {
    const trigger = el('button', {
      type: 'button',
      class: 'wall__closer',
      'data-open-closer': '',
    },
    el('span', { class: 'wall__closer-text label' }, 'Look closer'),
    el('span', { class: 'visually-hidden' }, ` at ${work.title}`));
    figure.append(trigger);
    off(() => trigger.remove());
  }

  /* ---- the visitor's own wall ------------------------------------------
     Only if they have calibrated one. Never a prompt, never a gate — a fact
     when the museum happens to know it.                                    */
  const { wallCm } = loadCalibration();
  if (wallCm) {
    const verdict = fitsWall(work.dimensionsCm.width, work.dimensionsCm.height, wallCm);
    const comparison = $('.plate__comparison', root);
    if (verdict && comparison) {
      const share = Math.round((work.dimensionsCm.width / wallCm) * 100);
      const line = el('span', { class: 'wall__fits' },
        verdict.fits
          ? ` On your ${wallCm}cm wall it takes about ${share}% of the width.`
          : ` It is ${verdict.overflowCm}cm wider than your ${wallCm}cm wall leaves room for.`);
      comparison.append(line);
      off(() => line.remove());
    }
  }

  /* ---- units ------------------------------------------------------------
     wallLabel prints both unit systems always; `units` only decides which is
     stated first, so this re-render changes emphasis, never information.   */
  const labelHost = $('[data-label-host]', root);
  off(ctx.store.subscribe(unitsOf, (units) => {
    if (!labelHost) return;
    const hadFocus = labelHost.contains(document.activeElement);
    labelHost.innerHTML = wallLabel(work, {
      variant: 'label',
      headingLevel: 1,
      actions: false,
      units,
      currency: currencyOf(ctx.store.get()),
      class: 'wall-label--hung',
    });
    if (hadFocus) $('h1', labelHost)?.focus?.();
    announce(`Dimensions now shown in ${units === 'in' ? 'inches' : 'centimetres'} first.`);
  }));

  /* ---- acquisition ------------------------------------------------------ */
  const lineId = `original:${work.slug}`;
  const held = () => (ctx.store.get().cart?.lines || []).some((l) => l.id === lineId);

  function syncCollection() {
    const button = $('[data-acquire]', root);
    const note = $('[data-held]', root);
    const isHeld = held();
    if (note) note.hidden = !isHeld;
    if (button) {
      button.hidden = isHeld;
      button.disabled = isHeld;
    }
  }
  syncCollection();
  off(ctx.store.subscribe((s) => (s.cart?.lines || []).length, syncCollection));

  off(on(root, 'click', '[data-acquire]', (event) => {
    event.preventDefault();
    if (!work.original?.available || held()) return;

    const minor = Number(work.original.minor);
    if (!Number.isInteger(minor)) {
      announce('This work is priced on request. Please write to the studio.', 'assertive');
      return;
    }

    const areaCm2 = work.dimensionsCm.width * work.dimensionsCm.height;
    ctx.store.set((s) => ({
      cart: {
        ...s.cart,
        lines: [...(s.cart?.lines || []), {
          id: lineId,
          kind: 'original',
          title: `${work.title} — original`,
          minor,
          quantity: 1,
          // Sheet, backing board and crate. calculateShipping reads the inches
          // to decide whether this is a parcel or freight, so they are real.
          weightGrams: Math.round(areaCm2 * 0.09) + 900,
          widthInches: Number(cmToInches(work.dimensionsCm.width).toFixed(2)),
          heightInches: Number(cmToInches(work.dimensionsCm.height).toFixed(2)),
          slug: work.slug,
          meta: {
            seriesName: work.seriesName,
            year: work.year,
            dimensionsCm: { ...work.dimensionsCm },
            unique: true,
          },
        }],
      },
    }));

    announce(`${work.title}, the original, added to your collection. ${money(minor, currencyOf(ctx.store.get()))}.`);
  }));

  /* ---- the detail view -------------------------------------------------- */
  off(mountCloser(root, work));

  return off.dispose;
}

/* =========================================================================
   THE DETAIL VIEW — "look closer".

   A native <dialog> opened with showModal(), which gives the focus trap, the
   inert background and Escape for nothing. Focus restoration is done explicitly
   anyway, because that is the half most often missing.

   Panning is one code path for mouse, pen and touch (pointer events), plus
   two-finger pinch and the arrow keys. The full photograph is requested the
   first time the dialog opens and never on page load.

   Named `closer`, not `loupe`: ui/loupe.js already owns that word for the
   bench's 1:1 pixel magnifier, and two components sharing a class prefix is how
   one stylesheet silently redecorates another.
   ====================================================================== */

function mountCloser(root, work) {
  const off = bag();
  const dialog = $('[data-closer]', root);
  const stage = $('[data-stage]', root);
  const img = $('[data-closer-img]', root);
  const status = $('[data-closer-status]', root);
  const levelOut = $('[data-zoom-level]', root);
  if (!dialog || !stage || !img) return off.dispose;

  const fullSrc = assetUrl(work.images?.full || '');
  const aspect = (work.pixels?.width || 1) / (work.pixels?.height || 1);

  const MIN_SCALE = 1;
  let maxScale = 4;
  let scale = 1;
  let tx = 0;
  let ty = 0;
  let requested = false;
  let opener = null;
  let releaseTrap = null;

  /** The box the image occupies at scale 1, given object-fit: contain. */
  function fitted() {
    const box = stage.getBoundingClientRect();
    let w = box.width;
    let h = box.width / aspect;
    if (h > box.height) { h = box.height; w = box.height * aspect; }
    return { w, h, boxW: box.width, boxH: box.height };
  }

  function paint() {
    const { w, h, boxW, boxH } = fitted();
    const maxX = Math.max(0, (w * scale - boxW) / 2);
    const maxY = Math.max(0, (h * scale - boxH) / 2);
    tx = Math.min(maxX, Math.max(-maxX, tx));
    ty = Math.min(maxY, Math.max(-maxY, ty));
    img.style.transform = `translate(${tx.toFixed(1)}px, ${ty.toFixed(1)}px) scale(${scale.toFixed(3)})`;
    if (levelOut) levelOut.textContent = `${Math.round(scale * 100)}%`;
  }

  const speak = debounce(() => announce(`Detail at ${Math.round(scale * 100)} per cent.`), 400);
  off(() => speak.cancel());

  /** Zoom about a point in stage coordinates measured from the stage centre. */
  function zoomTo(next, px = 0, py = 0) {
    const target = Math.min(maxScale, Math.max(MIN_SCALE, next));
    if (Math.abs(target - scale) < 0.0005) return;
    const ratio = target / scale;
    tx = px - (px - tx) * ratio;
    ty = py - (py - ty) * ratio;
    scale = target;
    paint();
    speak();
  }

  function reset() {
    scale = MIN_SCALE;
    tx = 0;
    ty = 0;
    paint();
  }

  function fail(message) {
    img.hidden = true;
    if (!status) return;
    status.hidden = false;
    status.textContent = message
      || 'The full photograph of this work has not been added to the catalogue yet. Its dimensions and its price on the label are correct; there is simply no picture here to enlarge.';
  }

  /** Requested on first open. Never on page load. */
  function loadFull() {
    if (requested) return;
    requested = true;
    if (!fullSrc) { fail('There is no full photograph of this work on file yet.'); return; }
    if (status) { status.hidden = false; status.textContent = 'Loading the full photograph.'; }

    img.addEventListener('load', () => {
      if (img.naturalWidth === 0) { fail(); return; }
      img.hidden = false;
      if (status) status.hidden = true;
      const { w } = fitted();
      maxScale = Math.min(8, Math.max(2, w > 0 ? img.naturalWidth / w : 4));
      reset();
    }, { once: true });

    img.addEventListener('error', () => fail(), { once: true });
    img.src = fullSrc;
  }

  /* ---- open and close --------------------------------------------------- */
  function open(trigger) {
    opener = trigger instanceof HTMLElement ? trigger : null;
    document.body.classList.add('is-closer-open');
    if (typeof dialog.showModal === 'function') {
      dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
      dialog.setAttribute('role', 'dialog');
      dialog.setAttribute('aria-modal', 'true');
      releaseTrap = trapFocusSafely(dialog);
    }
    loadFull();
    reset();
    stage.focus({ preventScroll: true });
    announce(`Detail view of ${work.title} opened.`);
  }

  function close() {
    if (typeof dialog.close === 'function' && dialog.open) dialog.close();
    else dialog.removeAttribute('open');
    // Called here rather than left to the `close` event, which the UA queues as
    // a task: the scroll lock and the focus restoration must not be one turn of
    // the event loop behind the dialog disappearing. The `close` listener below
    // still catches the paths that do not come through here.
    afterClose();
  }

  /**
   * Idempotent, because it is reachable four ways: this close(), the UA's own
   * `close` event, the Escape key, and unmount.
   */
  function afterClose() {
    document.body.classList.remove('is-closer-open');
    if (releaseTrap) { releaseTrap(); releaseTrap = null; }
    if (opener && document.contains(opener)) opener.focus();
    opener = null;
  }

  off(on(root, 'click', '[data-open-closer]', (event, target) => {
    event.preventDefault();
    open(target);
  }));
  off(on(dialog, 'click', '[data-close-closer]', (event) => {
    event.preventDefault();
    close();
  }));
  off(on(dialog, 'close', afterClose));

  /**
   * Escape.
   *
   * A native modal dialog already closes on Escape, and this looks redundant.
   * It is not: the UA's handling fires only for real user input, so without it
   * the fallback path has no Escape at all and no test can ever prove the
   * shortcut works. close() is a no-op on a dialog that is already shut, so the
   * two paths cannot fight.
   */
  off(on(dialog, 'keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    close();
  }));

  /* ---- zoom controls ---------------------------------------------------- */
  off(on(dialog, 'click', '[data-zoom]', (event, target) => {
    event.preventDefault();
    const which = target.getAttribute('data-zoom');
    if (which === 'in') zoomTo(scale * 1.5);
    else if (which === 'out') zoomTo(scale / 1.5);
    else reset();
    stage.focus({ preventScroll: true });
  }));

  /* ---- keyboard --------------------------------------------------------- */
  off(on(stage, 'keydown', (event) => {
    const step = event.shiftKey ? 160 : 48;
    switch (event.key) {
      case 'ArrowLeft': tx += step; break;
      case 'ArrowRight': tx -= step; break;
      case 'ArrowUp': ty += step; break;
      case 'ArrowDown': ty -= step; break;
      case '+': case '=': event.preventDefault(); zoomTo(scale * 1.5); return;
      case '-': case '_': event.preventDefault(); zoomTo(scale / 1.5); return;
      case '0': case 'Home': event.preventDefault(); reset(); return;
      default: return;
    }
    event.preventDefault();
    paint();
  }));

  /* ---- pointer: drag to pan, two fingers to zoom ------------------------ */
  const pointers = new Map();
  let pinch = null;

  const spread = () => {
    const [a, b] = [...pointers.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };

  off(on(stage, 'pointerdown', (event) => {
    if (img.hidden) return;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    stage.setPointerCapture?.(event.pointerId);
    stage.classList.add('is-dragging');
    if (pointers.size === 2) pinch = { spread: spread(), scale };
  }));

  const commit = rafThrottle(() => paint());

  off(on(stage, 'pointermove', (event) => {
    const previous = pointers.get(event.pointerId);
    if (!previous) return;
    const next = { x: event.clientX, y: event.clientY };
    if (pointers.size === 1) {
      tx += next.x - previous.x;
      ty += next.y - previous.y;
    }
    pointers.set(event.pointerId, next);
    if (pointers.size === 2 && pinch && pinch.spread > 0) {
      zoomTo(pinch.scale * (spread() / pinch.spread));
    }
    event.preventDefault();
    commit();
  }));

  const release = (event) => {
    pointers.delete(event.pointerId);
    try { stage.releasePointerCapture?.(event.pointerId); } catch { /* already released */ }
    if (pointers.size < 2) pinch = null;
    if (pointers.size === 0) stage.classList.remove('is-dragging');
  };
  off(on(stage, 'pointerup', release));
  off(on(stage, 'pointercancel', release));

  /* ---- wheel ------------------------------------------------------------ */
  const onWheel = (event) => {
    if (img.hidden) return;
    event.preventDefault();
    const box = stage.getBoundingClientRect();
    zoomTo(
      scale * (event.deltaY < 0 ? 1.12 : 1 / 1.12),
      event.clientX - (box.left + box.width / 2),
      event.clientY - (box.top + box.height / 2)
    );
  };
  stage.addEventListener('wheel', onWheel, { passive: false });
  off(() => stage.removeEventListener('wheel', onWheel));

  const onResize = rafThrottle(paint);
  window.addEventListener('resize', onResize);
  off(() => window.removeEventListener('resize', onResize));

  off(() => {
    if (dialog.open) { try { dialog.close(); } catch { dialog.removeAttribute('open'); } }
    document.body.classList.remove('is-closer-open');
    if (releaseTrap) releaseTrap();
  });

  paint();
  return off.dispose;
}

/**
 * Focus trap for the no-native-dialog path only. Local and defensive: a browser
 * without showModal() should still get a usable dialog rather than an exception
 * on open.
 */
function trapFocusSafely(container) {
  const previous = document.activeElement;
  const SELECTOR = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
  const items = () => $$(SELECTOR, container).filter((n) => !n.hidden && n.offsetParent !== null);

  // Escape is handled once, on the dialog itself, for both paths.
  const onKey = (event) => {
    if (event.key !== 'Tab') return;
    const list = items();
    if (!list.length) { event.preventDefault(); return; }
    const first = list[0];
    const last = list[list.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  };

  container.addEventListener('keydown', onKey);
  return () => {
    container.removeEventListener('keydown', onKey);
    if (previous instanceof HTMLElement && document.contains(previous)) previous.focus();
  };
}

/* =========================================================================
   The route
   ====================================================================== */

export default {
  id: 'work',
  pattern: '/works/:slug/',
  room: 'gallery',

  title: (ctx) => workBySlug(ctx.params.slug)?.title || 'Not in the catalogue',

  description: (ctx) => {
    const work = workBySlug(ctx.params.slug);
    if (!work) return 'No work is catalogued at this address.';
    const ladder = priceLadder(work, { currency: BASE_CURRENCY });
    const dims = formatDimensions(work.dimensionsCm.width, work.dimensionsCm.height, 'cm');
    const original = ladder.original.available && ladder.original.text ? ` Original ${ladder.original.text}.` : '';
    const edition = ladder.edition.text ? ` Editions from ${ladder.edition.text}.` : '';
    return `${work.title}, ${work.year}. ${work.medium}, ${dims}.${original}${edition}`;
  },

  render,
  mount,
};
