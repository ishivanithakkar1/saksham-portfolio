/**
 * /catalogue/ — THE PRICE LIST.
 *
 * The fast lane. Everything the corridor does slowly and at true scale, this
 * page does in one dense table at 13px in the mono face, with no romance
 * anywhere in it. A visitor who arrives wanting to know what something costs
 * should have the number inside fifteen seconds without scrolling past a single
 * photograph.
 *
 * THE THREE RULES, AS THEY APPLY HERE
 *
 *   PRICE AT REST. Every price on this page is in the markup returned by
 *   render(). Nothing is behind a click, a hover, a disclosure or a fetch. The
 *   filters and the sort re-order rows that were already priced; they never
 *   reveal a price that was hidden.
 *
 *   ONE ROW PER SALEABLE THING. A work is not one product, it is three: the
 *   original, the edition print, and the digital licence. A price list that
 *   collapses those into a single "from" figure is hiding two prices, so each
 *   gets its own row, and the Format column says which is which.
 *
 *   THE TABLE IS A TABLE. A real <table> with a <caption>, header cells scoped
 *   in both directions, and a reading order that makes sense read aloud:
 *   reference, work, series, year, format, material, size, price. Sorting is
 *   done with real buttons inside the header cells and reported with aria-sort.
 *
 * WHAT THE FIGURES MEAN
 *   Original   the catalogue price, when the work has not been placed.
 *   Print      the smallest edition print offered — 12 inches on the long edge,
 *              giclée on cotton rag, unframed. Larger sizes, other materials and
 *              framing are priced in the supplement tables below, and exactly on
 *              the bench.
 *   Licence    the smallest paid digital licence — the 1600px web file, personal
 *              tier. The watermarked preview is free and is not a row here
 *              because a free file is not a price.
 *
 * All arithmetic comes from lib/pricing.js. Nothing on this page invents a
 * number.
 */

import { works as ALL_WORKS } from '../../data/catalogue.js';
import { html, raw } from '../lib/store.js';
import {
  formatMoney, convert, CURRENCIES, BASE_CURRENCY,
  PRINT_MATERIALS, FRAME_OPTIONS, MOUNT_OPTIONS,
  pricePrint, inchesToCm,
} from '../lib/pricing.js';
import {
  workPriceLadder, printInchesFor,
  PRINT_FROM_LONG_EDGE_IN, PRINT_FROM_MATERIAL,
} from '../core/search.js';
import { formatDimensions, loadCalibration, fitsWall } from '../lib/scale.js';
import { $, $$, on, bag, announce } from '../core/dom.js';

// ---------------------------------------------------------------------------
// Bands
//
// Bands are declared in the base currency's minor units and in centimetres,
// because they are editorial decisions about how buyers actually think, not
// arithmetic. Their labels are formatted into the visitor's display currency at
// render time.
// ---------------------------------------------------------------------------

const PRICE_BANDS = [
  { id: 'under-500', min: 0, max: 49999, label: (c) => `Under ${money(50000, c)}` },
  { id: '500-2000', min: 50000, max: 199999, label: (c) => `${money(50000, c)} to ${money(200000, c)}` },
  { id: '2000-10000', min: 200000, max: 999999, label: (c) => `${money(200000, c)} to ${money(1000000, c)}` },
  { id: 'over-10000', min: 1000000, max: Infinity, label: (c) => `${money(1000000, c)} and above` },
];

const SIZE_BANDS = [
  { id: 'to-50', max: 50, label: 'Up to 50 cm' },
  { id: '50-100', min: 50, max: 100, label: '50 to 100 cm' },
  { id: '100-180', min: 100, max: 180, label: '100 to 180 cm' },
  { id: 'over-180', min: 180, max: Infinity, label: 'Over 180 cm' },
];

const AVAILABILITY = [
  { id: 'any', label: 'Any' },
  { id: 'original', label: 'Original available' },
  { id: 'placed', label: 'Original placed' },
  { id: 'limited', label: 'Limited edition open' },
  { id: 'open-edition', label: 'Open edition' },
];

const FORMATS = [
  { id: 'all', label: 'All formats' },
  { id: 'original', label: 'Originals' },
  { id: 'print', label: 'Edition prints' },
  { id: 'licence', label: 'Digital licences' },
];

/** Column order is the reading order. Only these eight can be sorted. */
const COLUMNS = [
  { id: 'ref', label: 'Ref.', sortable: true, numeric: false },
  { id: 'work', label: 'Work', sortable: true, numeric: false },
  { id: 'series', label: 'Series', sortable: true, numeric: false },
  { id: 'year', label: 'Year', sortable: true, numeric: true },
  { id: 'format', label: 'Format', sortable: true, numeric: false },
  { id: 'material', label: 'Material or finish', sortable: true, numeric: false },
  { id: 'size', label: 'Size', sortable: true, numeric: true },
  { id: 'price', label: 'Price', sortable: true, numeric: true },
  { id: 'bench', label: 'Bench', sortable: false, numeric: false },
];

const FORMAT_ORDER = { original: 0, print: 1, licence: 2 };
const FORMAT_LABEL = { original: 'Original', print: 'Edition print', licence: 'Digital licence' };

// ---------------------------------------------------------------------------
// Money and measure
// ---------------------------------------------------------------------------

/** Every price on the page goes through here. Base minor units in, string out. */
function money(baseMinor, currency = BASE_CURRENCY) {
  if (baseMinor == null) return '—';
  const target = CURRENCIES[currency] ? currency : BASE_CURRENCY;
  return formatMoney(target === BASE_CURRENCY ? baseMinor : convert(baseMinor, target), target);
}

const longEdgeCm = (work) => Math.max(work.dimensionsCm.width, work.dimensionsCm.height);

// ---------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------

/**
 * Build the saleable rows for one work.
 *
 * `sortSize` is deliberately the ORIGINAL's long edge on all three rows, so that
 * sorting by size keeps a work's rows together and answers the question the
 * column is really being asked: how big is the thing. The Size cell itself
 * always states the size of the row's own object — the sheet for a print, the
 * pixel dimensions for a file.
 */
function rowsForWork(work) {
  const ladder = workPriceLadder(work);
  const base = {
    workSlug: work.slug,
    work,
    title: work.title,
    series: work.seriesName,
    year: work.year,
    href: `/works/${work.slug}/`,
    bench: `/works/${work.slug}/print/`,
    sortSize: longEdgeCm(work),
  };

  const rows = [];

  rows.push({
    ...base,
    key: `${work.slug}:original`,
    format: 'original',
    material: work.medium,
    size: { kind: 'cm', width: work.dimensionsCm.width, height: work.dimensionsCm.height },
    minor: ladder.original.minor,
    status: ladder.original.available ? null : 'Placed',
    statusNote: ladder.original.available
      ? null
      : `In a private collection${ladder.original.acquiredYear ? ` since ${ladder.original.acquiredYear}` : ''}.`,
  });

  const editionText = work.edition.size == null
    ? 'open edition'
    : `edition of ${work.edition.size}, ${work.edition.size - work.edition.sold} remaining`;
  const printInches = ladder.print.inches || printInchesFor(work, PRINT_FROM_LONG_EDGE_IN);
  rows.push({
    ...base,
    key: `${work.slug}:print`,
    format: 'print',
    material: `${PRINT_MATERIALS[PRINT_FROM_MATERIAL].name}, unframed — ${editionText}`,
    size: { kind: 'in', width: printInches.width, height: printInches.height },
    minor: ladder.print.soldOut ? null : ladder.print.minor,
    status: ladder.print.soldOut ? 'Edition complete' : null,
    statusNote: ladder.print.soldOut ? 'Every print in this edition has been sold.' : null,
  });

  const preset = ladder.licence.preset;
  rows.push({
    ...base,
    key: `${work.slug}:licence`,
    format: 'licence',
    material: 'Personal licence, JPEG',
    size: preset
      ? { kind: 'px', width: preset.width, height: preset.height, printAt300: preset.printAt300 }
      : null,
    minor: ladder.licence.minor,
    status: ladder.licence.minor == null ? 'No file' : null,
    statusNote: ladder.licence.minor == null ? 'No master file has been made for this work yet.' : null,
  });

  return rows;
}

/** Every row on the site, built once per module load. Pure data. */
const ALL_ROWS = ALL_WORKS.flatMap(rowsForWork);

const SERIES_OPTIONS = (() => {
  const seen = new Map();
  for (const w of ALL_WORKS) if (!seen.has(w.seriesId)) seen.set(w.seriesId, w.seriesName);
  return Array.from(seen, ([id, name]) => ({ id, name }));
})();

// ---------------------------------------------------------------------------
// Filter state, read from and written back to the query string
// ---------------------------------------------------------------------------

const DEFAULTS = { series: 'all', avail: 'any', band: 'any', size: 'any', format: 'all', fits: false, sort: 'work', dir: 'asc' };

function readState(query) {
  const get = (k) => (query && typeof query.get === 'function' ? query.get(k) : null);
  const oneOf = (value, allowed, fallback) => (allowed.includes(value) ? value : fallback);
  return {
    series: oneOf(get('series'), ['all', ...SERIES_OPTIONS.map((s) => s.id)], DEFAULTS.series),
    avail: oneOf(get('avail'), AVAILABILITY.map((a) => a.id), DEFAULTS.avail),
    band: oneOf(get('band'), ['any', ...PRICE_BANDS.map((b) => b.id)], DEFAULTS.band),
    size: oneOf(get('size'), ['any', ...SIZE_BANDS.map((b) => b.id)], DEFAULTS.size),
    format: oneOf(get('format'), FORMATS.map((f) => f.id), DEFAULTS.format),
    fits: get('fits') === '1',
    sort: oneOf(get('sort'), COLUMNS.filter((c) => c.sortable).map((c) => c.id), DEFAULTS.sort),
    dir: oneOf(get('dir'), ['asc', 'desc'], DEFAULTS.dir),
  };
}

/** Only non-default values are written, so a clean list has a clean URL. */
function stateToQuery(state) {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(state)) {
    if (k === 'fits') { if (v) params.set('fits', '1'); continue; }
    if (v !== DEFAULTS[k]) params.set(k, String(v));
  }
  const s = params.toString();
  return s ? `?${s}` : '';
}

const isDefaultState = (s) => Object.keys(DEFAULTS).every((k) => s[k] === DEFAULTS[k]);

// ---------------------------------------------------------------------------
// Filtering and sorting
// ---------------------------------------------------------------------------

function matchesAvailability(work, avail) {
  switch (avail) {
    case 'original': return work.original.available === true;
    case 'placed': return work.original.available === false;
    case 'limited': return work.edition.size != null && work.edition.sold < work.edition.size;
    case 'open-edition': return work.edition.size == null;
    default: return true;
  }
}

function matchesSizeBand(work, bandId) {
  if (bandId === 'any') return true;
  const band = SIZE_BANDS.find((b) => b.id === bandId);
  if (!band) return true;
  const edge = longEdgeCm(work);
  return edge > (band.min ?? -Infinity) && edge <= (band.max ?? Infinity);
}

function matchesPriceBand(row, bandId) {
  if (bandId === 'any') return true;
  const band = PRICE_BANDS.find((b) => b.id === bandId);
  if (!band) return true;
  // A row with no price is not in any price band. It is not "cheap".
  if (row.minor == null) return false;
  return row.minor >= band.min && row.minor <= band.max;
}

function applyFilters(state, wallCm) {
  return ALL_ROWS.filter((row) => {
    if (state.format !== 'all' && row.format !== state.format) return false;
    if (state.series !== 'all' && row.work.seriesId !== state.series) return false;
    if (!matchesAvailability(row.work, state.avail)) return false;
    if (!matchesSizeBand(row.work, state.size)) return false;
    if (!matchesPriceBand(row, state.band)) return false;
    if (state.fits && wallCm) {
      const verdict = fitsWall(row.work.dimensionsCm.width, row.work.dimensionsCm.height, wallCm);
      if (!verdict || !verdict.fits) return false;
    }
    return true;
  });
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

function sortKey(row, column) {
  switch (column) {
    case 'ref': return row.workSlug;
    case 'work': return row.title;
    case 'series': return row.series;
    case 'year': return row.year;
    case 'format': return FORMAT_ORDER[row.format];
    case 'material': return row.material;
    case 'size': return row.sortSize;
    case 'price': return row.minor;
    default: return 0;
  }
}

/**
 * Sort, stably.
 *
 * Rows carry their pre-filter index, and that index is the final tiebreak, so
 * two works at the same price always appear in the same order — sorting twice by
 * the same column can never shuffle equal rows. Rows without a price sort last
 * in BOTH directions: an absent price is not a small one, and burying "Placed"
 * at the top of an ascending price list would be a lie of arrangement.
 */
function sortRows(rows, column, dir) {
  const sign = dir === 'desc' ? -1 : 1;
  const indexed = rows.map((row, i) => ({ row, i }));
  indexed.sort((a, b) => {
    const ka = sortKey(a.row, column);
    const kb = sortKey(b.row, column);
    const na = ka == null;
    const nb = kb == null;
    if (na || nb) {
      if (na && nb) return a.i - b.i;
      return na ? 1 : -1;
    }
    let cmp;
    if (typeof ka === 'number' && typeof kb === 'number') cmp = ka - kb;
    else cmp = collator.compare(String(ka), String(kb));
    if (cmp !== 0) return cmp * sign;
    return a.i - b.i;
  });
  return indexed.map((x) => x.row);
}

// ---------------------------------------------------------------------------
// Cells
// ---------------------------------------------------------------------------

function sizeCell(row, units) {
  if (!row.size) return html`<span class="ledger__muted">—</span>`;
  if (row.size.kind === 'cm') {
    const primary = formatDimensions(row.size.width, row.size.height, units);
    const other = formatDimensions(row.size.width, row.size.height, units === 'in' ? 'cm' : 'in');
    return html`${primary} <span class="ledger__alt">${other}</span>`;
  }
  if (row.size.kind === 'in') {
    const cmW = inchesToCm(row.size.width);
    const cmH = inchesToCm(row.size.height);
    const primary = formatDimensions(cmW, cmH, units);
    const other = formatDimensions(cmW, cmH, units === 'in' ? 'cm' : 'in');
    return html`${primary} <span class="ledger__alt">${other}</span>`;
  }
  return html`${row.size.width} × ${row.size.height} px
    <span class="ledger__alt">${row.size.printAt300}&#8243; at 300 dpi</span>`;
}

function priceCell(row, currency) {
  if (row.minor == null) {
    return html`<span class="ledger__status">${row.status || 'Not for sale'}</span>
      <span class="visually-hidden">. ${row.statusNote || ''}</span>`;
  }
  return html`<span class="price ledger__price">${money(row.minor, currency)}</span>`;
}

function rowMarkup(row, { currency, units }) {
  return html`<tr data-slug="${row.workSlug}" data-format="${row.format}">
    <th scope="row" class="ledger__ref mono">${row.workSlug}</th>
    <td class="ledger__work"><a href="${row.href}">${row.title}</a></td>
    <td>${row.series}</td>
    <td class="num">${row.year}</td>
    <td>${FORMAT_LABEL[row.format]}</td>
    <td class="ledger__material">${row.material}</td>
    <td class="ledger__size">${sizeCell(row, units)}</td>
    <td class="ledger__pricecell">${priceCell(row, currency)}</td>
    <td class="ledger__link"><a href="${row.bench}">Bench<span class="visually-hidden"> — configure ${row.title}</span></a></td>
  </tr>`;
}

function bodyMarkup(rows, opts) {
  if (rows.length === 0) {
    return html`<tr class="ledger__empty">
      <td colspan="${COLUMNS.length}">Nothing in the catalogue matches those filters. Clear one and try again.</td>
    </tr>`;
  }
  return raw(rows.map((r) => rowMarkup(r, opts).value).join(''));
}

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------

function summaryText(rows, state, currency) {
  if (rows.length === 0) return 'No lines match. Clear a filter to see the rest of the catalogue.';
  const workCount = new Set(rows.map((r) => r.workSlug)).size;
  const priced = rows.map((r) => r.minor).filter((m) => m != null);
  const range = priced.length
    ? `${money(Math.min(...priced), currency)} to ${money(Math.max(...priced), currency)}`
    : 'no priced lines';
  const filters = describeFilters(state, currency);
  return `${rows.length} line${rows.length === 1 ? '' : 's'} across ${workCount} work${workCount === 1 ? '' : 's'}. `
    + `Prices from ${range}.${filters ? ` Filtered by ${filters}.` : ''}`;
}

function describeFilters(state, currency) {
  const parts = [];
  if (state.format !== 'all') parts.push(FORMATS.find((f) => f.id === state.format).label.toLowerCase());
  if (state.series !== 'all') parts.push(SERIES_OPTIONS.find((s) => s.id === state.series).name);
  if (state.avail !== 'any') parts.push(AVAILABILITY.find((a) => a.id === state.avail).label.toLowerCase());
  if (state.band !== 'any') parts.push(PRICE_BANDS.find((b) => b.id === state.band).label(currency).toLowerCase());
  if (state.size !== 'any') parts.push(SIZE_BANDS.find((b) => b.id === state.size).label.toLowerCase());
  if (state.fits) parts.push('fits your wall');
  return parts.join(', ');
}

// ---------------------------------------------------------------------------
// The supplement tables
//
// The main table quotes the entry price for a print. These say what every other
// material, size and frame costs, so that no price on this page requires a
// click to see. The reference sheet is stated in the caption rather than
// implied, because a price per square inch is meaningless without one.
// ---------------------------------------------------------------------------

const REFERENCE_SIZES = [
  { longIn: 12, label: '30 cm' },
  { longIn: 20, label: '51 cm' },
  { longIn: 30, label: '76 cm' },
];
const REFERENCE_ASPECT = 0.8;   // a 4:5 sheet, the house proportion

function referenceSheet(longIn) {
  return { widthInches: Number((longIn * REFERENCE_ASPECT).toFixed(2)), heightInches: longIn };
}

function quietPrice(opts, currency) {
  try {
    const p = pricePrint(opts);
    return p.soldOut ? '—' : money(p.minor, currency);
  } catch {
    // Past the size the process can produce. Saying so is more useful than a gap.
    return 'n/a';
  }
}

function materialsTable(currency) {
  const rows = Object.values(PRINT_MATERIALS).map((m) => html`<tr>
    <th scope="row">${m.name}</th>
    ${REFERENCE_SIZES.map((s) => html`<td class="ledger__pricecell"><span class="price">${quietPrice({
      ...referenceSheet(s.longIn), material: m.id, frame: 'none', mount: 'none',
    }, currency)}</span></td>`)}
    <td class="num">${m.maxLongInches}&#8243; (${Math.round(inchesToCm(m.maxLongInches))} cm)</td>
    <td class="ledger__material">${m.blurb}</td>
  </tr>`);

  return html`<table class="ledger ledger--supplement">
    <caption>
      Materials, unframed, priced on a 4:5 sheet at three long edges.
      A print of a work that is squarer or taller costs a little more or less,
      because material is priced by area; the bench states the exact figure for
      the size you choose.
    </caption>
    <thead>
      <tr>
        <th scope="col">Material</th>
        ${REFERENCE_SIZES.map((s) => html`<th scope="col">${s.label} long edge</th>`)}
        <th scope="col">Largest</th>
        <th scope="col">Description</th>
      </tr>
    </thead>
    <tbody>${rows}</tbody>
  </table>`;
}

function framesTable(currency) {
  const rows = Object.values(FRAME_OPTIONS).map((f) => {
    // The float frame is built around a stretcher, so it is only made for canvas.
    const material = f.id === 'float' ? 'canvas' : 'giclee';
    return html`<tr>
      <th scope="row">${f.name}</th>
      <td>${material === 'canvas' ? 'Stretched canvas' : 'Giclée on cotton rag'}</td>
      ${REFERENCE_SIZES.map((s) => html`<td class="ledger__pricecell"><span class="price">${quietPrice({
        ...referenceSheet(s.longIn), material, frame: f.id, mount: 'none',
      }, currency)}</span></td>`)}
      <td class="ledger__material">${f.blurb}</td>
    </tr>`;
  });

  const mounts = Object.values(MOUNT_OPTIONS).map((mo) => {
    const price = quietPrice({
      ...referenceSheet(20), material: 'giclee', frame: 'natural', mount: mo.id,
    }, currency);
    return `${mo.name.toLowerCase()} ${price}`;
  }).join(', ');

  return html`<table class="ledger ledger--supplement">
    <caption>
      Framed prints, complete. These are total prices, not supplements — the
      figure includes the print, the frame and museum glazing.
      A mount widens the frame: on a 51 cm giclée in natural oak, ${mounts}.
    </caption>
    <thead>
      <tr>
        <th scope="col">Frame</th>
        <th scope="col">Made on</th>
        ${REFERENCE_SIZES.map((s) => html`<th scope="col">${s.label} long edge</th>`)}
        <th scope="col">Description</th>
      </tr>
    </thead>
    <tbody>${rows}</tbody>
  </table>`;
}

// ---------------------------------------------------------------------------
// The filter bar
// ---------------------------------------------------------------------------

function select(id, label, options, value) {
  return html`<p class="filters__field">
    <label class="label" for="${id}">${label}</label>
    <select id="${id}" name="${id}" data-filter="${id}">
      ${options.map((o) => html`<option value="${o.value}"${raw(o.value === value ? ' selected' : '')}>${o.label}</option>`)}
    </select>
  </p>`;
}

function filterBar(state, currency) {
  return html`<form class="filters" data-filters aria-labelledby="filters-heading">
    <h2 class="visually-hidden" id="filters-heading">Filter the price list</h2>

    ${select('format', 'Format', FORMATS.map((f) => ({ value: f.id, label: f.label })), state.format)}
    ${select('series', 'Series', [{ value: 'all', label: 'All series' }, ...SERIES_OPTIONS.map((s) => ({ value: s.id, label: s.name }))], state.series)}
    ${select('avail', 'Availability', AVAILABILITY.map((a) => ({ value: a.id, label: a.label })), state.avail)}
    ${select('band', 'Price', [{ value: 'any', label: 'Any price' }, ...PRICE_BANDS.map((b) => ({ value: b.id, label: b.label(currency) }))], state.band)}
    ${select('size', 'Original size', [{ value: 'any', label: 'Any size' }, ...SIZE_BANDS.map((b) => ({ value: b.id, label: b.label }))], state.size)}

    <p class="filters__field filters__field--check" data-wall-field hidden>
      <label for="fits">
        <input type="checkbox" id="fits" data-filter="fits"${raw(state.fits ? ' checked' : '')}>
        <span class="label">Fits my wall<span data-wall-note></span></span>
      </label>
    </p>

    <p class="filters__field filters__field--action">
      <button type="button" class="filters__reset" data-reset${raw(isDefaultState(state) ? ' disabled' : '')}>Clear filters</button>
    </p>
  </form>`;
}

// ---------------------------------------------------------------------------
// The table head
// ---------------------------------------------------------------------------

const ARIA_SORT = { asc: 'ascending', desc: 'descending' };

const arrowFor = (state, id) => (state.sort !== id ? '↕' : state.dir === 'asc' ? '↑' : '↓');

/**
 * What the button says beyond its column name.
 *
 * A sortable header has to convey two different things — the order the table is
 * IN, and what activating the button will DO. aria-sort on the th carries the
 * first for screen readers that support it; this hidden sentence carries both,
 * so the control is never ambiguous when read aloud out of context.
 */
function sortNote(state, id) {
  const active = state.sort === id;
  const next = active && state.dir === 'asc' ? 'descending' : 'ascending';
  return `${active ? `, sorted ${ARIA_SORT[state.dir]}` : ''}. Sort ${next}.`;
}

function headMarkup(state) {
  return html`<tr>${COLUMNS.map((col) => {
    if (!col.sortable) return html`<th scope="col" class="ledger__col-${col.id}">${col.label}</th>`;
    const active = state.sort === col.id;
    return html`<th scope="col" class="ledger__col-${col.id}" aria-sort="${active ? ARIA_SORT[state.dir] : 'none'}" data-col="${col.id}">
      <button type="button" data-sort="${col.id}">
        <span>${col.label}</span>
        <span class="ledger__arrow" data-sort-arrow aria-hidden="true">${arrowFor(state, col.id)}</span>
        <span class="visually-hidden" data-sort-note>${sortNote(state, col.id)}</span>
      </button>
    </th>`;
  })}</tr>`;
}

/**
 * Update the header in place rather than re-rendering it.
 *
 * Replacing the header markup would destroy the button the visitor just pressed
 * and drop keyboard focus to the top of the document. Writing three attributes
 * is both cheaper and the only version that keeps focus where the user put it.
 */
function updateHead(thead, state) {
  if (!thead) return;
  for (const th of $$('th[data-col]', thead)) {
    const id = th.dataset.col;
    const active = state.sort === id;
    th.setAttribute('aria-sort', active ? ARIA_SORT[state.dir] : 'none');
    const arrow = $('[data-sort-arrow]', th);
    if (arrow) arrow.textContent = arrowFor(state, id);
    const note = $('[data-sort-note]', th);
    if (note) note.textContent = sortNote(state, id);
  }
}

// ---------------------------------------------------------------------------
// The route
// ---------------------------------------------------------------------------

export default {
  id: 'catalogue',
  pattern: '/catalogue/',
  room: 'catalogue',
  title: 'Price list',
  description: 'The complete catalogue as a table: every work, every format, every price stated at rest. Sortable and filterable by series, availability, price and size.',

  render(ctx) {
    const store = ctx.store;
    const settings = store ? store.get() : {};
    const currency = CURRENCIES[settings.currency] ? settings.currency : BASE_CURRENCY;
    const units = settings.units === 'in' ? 'in' : 'cm';

    // Reading stored calibration is a guarded, side-effect-free read that
    // returns nulls anywhere localStorage is absent, so it is safe here. The
    // wall control is rendered hidden regardless and only revealed by mount(),
    // which keeps this function's output identical in every environment.
    const state = readState(ctx.query);
    const rows = sortRows(applyFilters(state, null), state.sort, state.dir);

    return html`<section class="catalogue" data-catalogue>
      <header class="catalogue__head">
        <p class="label">Price list</p>
        <h1 class="title catalogue__title">The whole catalogue, priced</h1>
        <p class="prose catalogue__lede">
          Twenty works, three ways to own each one. Every figure below is the
          current price, stated in full; nothing here needs to be clicked to
          reveal a number. The corridor is at
          <a href="/works/">Walk the wall</a> if you would rather see the work
          first, at the size it actually is.
        </p>
        ${currency !== BASE_CURRENCY ? html`<p class="prose catalogue__note">
          Prices are shown in ${CURRENCIES[currency].code} at an indicative rate.
          The studio charges in ${CURRENCIES[BASE_CURRENCY].code}; the figure
          your bank settles will differ slightly.
        </p>` : ''}
      </header>

      ${filterBar(state, currency)}

      <p class="catalogue__summary" data-summary role="status">${summaryText(rows, state, currency)}</p>

      <div class="scroll-x catalogue__scroll" role="region" aria-labelledby="ledger-caption" tabindex="0">
        <table class="ledger" data-table>
          <caption id="ledger-caption" class="ledger__caption">
            The complete price list. One line for each thing that can be bought:
            the original, the smallest edition print
            (${PRINT_FROM_LONG_EDGE_IN}&#8243; on the long edge, giclée, unframed)
            and the smallest paid digital licence (1600 px, personal). Sorting by
            size uses the original's long edge, so a work's three lines stay
            together. Larger prints, other materials and framing are priced in
            the two tables below and exactly on each work's bench.
          </caption>
          <thead>${headMarkup(state)}</thead>
          <tbody data-rows>${bodyMarkup(rows, { currency, units })}</tbody>
        </table>
      </div>

      <section class="catalogue__supplements" aria-labelledby="supplements-heading">
        <h2 class="catalogue__h2" id="supplements-heading">Materials, sizes and framing</h2>
        <p class="prose">
          Print prices are made of a setup cost and a cost per square inch, then
          snapped to the house price ladder, which is why the figures land on
          round numbers rather than on the arithmetic exactly. The tables below
          are worked examples at three sizes; the bench prices the size you
          actually want.
        </p>
        <div class="scroll-x" role="region" aria-label="Print materials and sizes" tabindex="0">
          ${materialsTable(currency)}
        </div>
        <div class="scroll-x" role="region" aria-label="Framed print prices" tabindex="0">
          ${framesTable(currency)}
        </div>
        <p class="prose catalogue__footnote">
          Originals are sold unframed and are crated for shipping. Edition prints
          are made to order and take two to three weeks. Digital licences are
          delivered immediately; what each licence permits is set out under
          <a href="/licences/">Licences</a>.
        </p>
      </section>
    </section>`.value;
  },

  mount(root, ctx) {
    const cleanup = bag();
    const store = ctx.store;
    let state = readState(ctx.query);

    const table = $('[data-table]', root);
    const tbody = $('[data-rows]', root);
    const thead = table ? table.tHead : null;
    const summary = $('[data-summary]', root);
    const form = $('[data-filters]', root);
    const wallField = $('[data-wall-field]', root);
    const resetButton = $('[data-reset]', root);
    if (!table || !tbody || !form) return cleanup.dispose;

    const settings = () => (store ? store.get() : {});
    const currency = () => (CURRENCIES[settings().currency] ? settings().currency : BASE_CURRENCY);
    const units = () => (settings().units === 'in' ? 'in' : 'cm');

    // --- the wall filter, revealed only if the visitor has already calibrated
    let wallCm = null;
    try { wallCm = loadCalibration().wallCm; } catch { wallCm = null; }
    if (wallCm && wallField) {
      wallField.hidden = false;
      const note = $('[data-wall-note]', wallField);
      if (note) note.textContent = ` (${Math.round(wallCm)} cm)`;
    } else if (state.fits) {
      // A URL asking for the wall filter without a calibration behind it would
      // silently hide everything. Drop it rather than show an empty table.
      state = { ...state, fits: false };
    }

    function currentRows() {
      return sortRows(applyFilters(state, wallCm), state.sort, state.dir);
    }

    function paint({ announceSort = null } = {}) {
      const rows = currentRows();
      const opts = { currency: currency(), units: units() };
      tbody.innerHTML = bodyMarkup(rows, opts).value;
      updateHead(thead, state);

      const text = summaryText(rows, state, opts.currency);
      // role="status" on the summary announces the count change by itself, so
      // announce() is used only for the sort, which does not change the count.
      if (summary) summary.textContent = text;
      if (announceSort) announce(announceSort);

      if (resetButton) resetButton.disabled = isDefaultState(state);

      // replaceState, not the router: the filters are a view of this page, not a
      // new destination, so Back should leave the catalogue rather than undo a
      // dropdown. A reload or a shared link still restores the exact view,
      // because render() reads the same query string.
      const url = `${location.pathname}${stateToQuery(state)}`;
      try { history.replaceState(history.state, '', url); } catch { /* a locked history, e.g. file:// */ }
    }

    // --- filters
    cleanup(on(form, 'submit', (e) => e.preventDefault()));

    cleanup(on(form, 'change', '[data-filter]', (event, control) => {
      const key = control.dataset.filter;
      const value = control.type === 'checkbox' ? control.checked : control.value;
      state = { ...state, [key]: value };
      paint();
    }));

    if (resetButton) {
      cleanup(on(resetButton, 'click', () => {
        state = { ...DEFAULTS };
        $$('[data-filter]', form).forEach((control) => {
          if (control.type === 'checkbox') control.checked = false;
          else control.value = DEFAULTS[control.dataset.filter];
        });
        // No announce() here: the summary is a live region and clearing the
        // filters changes it, so the count is already spoken once.
        paint();
      }));
    }

    // --- sorting. Delegated on the table, because the header is re-rendered.
    cleanup(on(table, 'click', '[data-sort]', (event, button) => {
      const column = button.dataset.sort;
      const dir = state.sort === column && state.dir === 'asc' ? 'desc' : 'asc';
      state = { ...state, sort: column, dir };
      const label = COLUMNS.find((c) => c.id === column)?.label ?? column;
      paint({ announceSort: `Sorted by ${label}, ${ARIA_SORT[dir]}.` });
    }));

    // --- currency and units follow the visitor's settings without a reload
    if (store) {
      cleanup(store.subscribe(
        (s) => `${s.currency}|${s.units}`,
        () => paint(),
      ));
    }

    // If the wall filter was dropped, or a query parameter was out of range, the
    // markup from render() may not match the state. One paint settles it.
    paint();

    return cleanup.dispose;
  },
};
