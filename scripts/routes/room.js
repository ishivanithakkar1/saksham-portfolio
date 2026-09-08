/**
 * /rooms/:slug/ — A ROOM.
 *
 * A curated grouping: sixty words of curatorial text, then the works of that
 * room on the same centre line, at the same true scale, drawn by the same
 * `plate()` as everywhere else. A room is not a different design; it is a
 * shorter corridor with something said about it first.
 *
 * THE NOTES. data/catalogue.js is generated and carries one sentence per room,
 * which is a caption rather than a curatorial note, and it is not this unit's
 * file to edit. So the sixty-word notes live here, keyed by room slug, and a
 * room the studio adds later gets an honest composed note built from its own
 * data rather than a paragraph of invented biography. When the editorial source
 * (content/works.json) grows a `curatorialNote` field, this table should be
 * deleted and that field used instead.
 *
 * AN UNKNOWN SLUG IS A ROOM THAT DOES NOT EXIST — not a crash, and not an empty
 * page: the visitor is told plainly and given the rooms that do.
 */

import { rooms, roomBySlug, worksInRoom, works as allWorks } from '/data/catalogue.js';
import { html, raw } from '../lib/store.js';
import { formatDimensions } from '../lib/scale.js';
import { BASE_CURRENCY } from '../lib/pricing.js';
import { $, bag, announce } from '../core/dom.js';
import { priceLadder } from '../ui/wall-label.js';
import { stripMarkup, mountHang } from './works.js';

/* -------------------------------------------------------------------------
   The curatorial notes. Sixty words each, written to be read standing up.
   ---------------------------------------------------------------------- */
const NOTES = {
  drift: 'These began in a studio that flooded twice in one monsoon, and they have never quite dried out. Silt held in moving water; rain on a dark window at three in the morning. They are the largest things the studio has made, and they are meant to be stood in front of rather than looked at from the far side of a room.',

  strata: 'A horizon treated as a stack of accumulated time: bands laid down, pressed, then read back from the top like a core sample. The seams are where the interest is — one band refusing the one beneath it, or bleeding into it. Hung low, so that the argument between the third band and the fourth sits at eye height.',

  jali: 'A jali is a pierced stone screen. It holds a wall up and lets the afternoon through it at the same time, and each one is a decision about how much light a room is allowed to have. These take that grid and let it drift out of register, slowly, across the sheet. Best read from about a metre away.',

  bloom: 'Pigment meeting wet paper, and then left entirely alone. What the studio keeps is the tidemark: the hard edge where a wash stopped moving and dried, which no brush can be made to draw on purpose. Framed behind museum glass, because the paper is part of the work and close enough to see its tooth is close enough.',

  tally: 'Someone recording something over a long time, and the marks losing their accuracy as the count goes on. The most intimate room in the museum, and the only one hung as open editions rather than numbered ones. Read them close. From two metres away each is a grey field with a rhythm somewhere inside it, and nothing more.',
};

/**
 * A room with no written note still gets a truthful one, composed from the
 * catalogue: what it holds, at what scale, and what the studio said about it.
 */
function composedNote(room, list) {
  if (!list.length) {
    return `${room.name} is listed in the catalogue but nothing is hung in it at the `
      + 'moment. Every work the studio has is on the wall, with its price, in the corridor.';
  }
  const sizes = list.map((w) => Math.max(w.dimensionsCm.width, w.dimensionsCm.height));
  const smallest = Math.min(...sizes);
  const largest = Math.max(...sizes);
  const scale = smallest === largest
    ? `all of them ${Math.round(largest)}cm on the long edge`
    : `from ${Math.round(smallest)}cm to ${Math.round(largest)}cm on the long edge`;
  const years = [...new Set(list.map((w) => w.year))].sort();
  const span = years.length > 1 ? `${years[0]} to ${years[years.length - 1]}` : String(years[0] ?? '');
  return `${room.note || `${room.name} gathers ${list.length} works from the catalogue.`} `
    + `${list.length} work${list.length === 1 ? '' : 's'}, ${span ? `made ${span}, ` : ''}${scale}. `
    + `${room.scaleNote || 'Hung on the same line as everything else, at the size they actually are.'} `
    + 'No curatorial text has been written for this room yet; this is the catalogue speaking for itself.';
}

/* -------------------------------------------------------------------------
   The facts line — derived from the catalogue, never typed, so it cannot go
   stale when the works are re-rendered or re-priced.
   ---------------------------------------------------------------------- */
function factsMarkup(list, { currency, units = 'cm' }) {
  if (!list.length) return raw('');

  const sizes = list.map((w) => Math.max(w.dimensionsCm.width, w.dimensionsCm.height));
  const minLong = Math.min(...sizes);
  const maxLong = Math.max(...sizes);
  const smallest = list[sizes.indexOf(minLong)];
  const largest = list[sizes.indexOf(maxLong)];

  const available = list.filter((w) => w.original?.available);
  const cheapest = available.length
    ? available.reduce((a, b) => (a.original.minor <= b.original.minor ? a : b))
    : null;
  const from = cheapest ? priceLadder(cheapest, { currency }) : null;

  const editions = [...new Set(list.map((w) => (w.edition?.size == null ? 'open' : String(w.edition.size))))];
  const editionText = editions.length > 1
    ? 'Mixed editions'
    : (editions[0] === 'open' ? 'Open editions' : `Editions of ${editions[0]}`);

  const sizeText = minLong === maxLong
    ? formatDimensions(largest.dimensionsCm.width, largest.dimensionsCm.height, units)
    : `${formatDimensions(smallest.dimensionsCm.width, smallest.dimensionsCm.height, units)} to ${formatDimensions(largest.dimensionsCm.width, largest.dimensionsCm.height, units)}`;

  return html`<p class="room__facts">
    <span class="num">${list.length}</span> work${list.length === 1 ? '' : 's'}
    <span aria-hidden="true">·</span> <span class="num">${sizeText}</span>
    <span aria-hidden="true">·</span> ${editionText}
    <span aria-hidden="true">·</span> ${from && from.original.text
      ? html`originals from <span class="price">${from.original.text}</span>`
      : html`no original in this room is currently available`}
  </p>`;
}

/* -------------------------------------------------------------------------
   Markup
   ---------------------------------------------------------------------- */
function roomsIndexMarkup(currentSlug) {
  const items = rooms.map((r) => html`<li class="rooms-rail__item${r.slug === currentSlug ? ' is-current' : ''}">
    <a href="/rooms/${r.slug}/"${raw(r.slug === currentSlug ? ' aria-current="page"' : '')}>${r.name}</a>
    <span class="rooms-rail__count num" aria-hidden="true">${r.works?.length ?? worksInRoom(r.slug).length}</span>
  </li>`);

  return html`<nav class="rooms-rail" aria-label="Rooms">
    <h2 class="label rooms-rail__title">Rooms</h2>
    <ul class="rooms-rail__list">${items}</ul>
    <p class="rooms-rail__all"><a href="/works/">All ${allWorks.length} works, on one wall</a></p>
  </nav>`;
}

function missingRoomMarkup(slug) {
  return html`<section class="room room--missing">
    <p class="label room__eyebrow">Room not found</p>
    <h1 class="room__title">No room called “${slug}”</h1>
    <p class="prose">Nothing is hung under that name. It may have been a temporary hang
      that has since come down, or the address may have been mistyped. The rooms that do
      exist are below, and every work in the catalogue is on the wall with its price
      whichever way you come at it.</p>
    ${roomsIndexMarkup(null)}
  </section>`.value;
}

function roomMarkup(room, { currency, units }) {
  const list = worksInRoom(room.slug);
  const note = NOTES[room.slug] || composedNote(room, list);

  return html`<section class="room" data-room-view>
    <header class="room__head">
      <p class="label room__eyebrow">Room</p>
      <h1 class="room__title">${room.name}</h1>
      <p class="room__note prose">${note}</p>
      ${factsMarkup(list, { currency, units })}
    </header>

    <div class="room__wall">
      ${raw(stripMarkup(list, {
        view: 'corridor',
        currency,
        units,
        label: `${room.name}, in catalogue order`,
      }))}
    </div>

    ${roomsIndexMarkup(room.slug)}
  </section>`.value;
}

/* -------------------------------------------------------------------------
   The route
   ---------------------------------------------------------------------- */
export default {
  id: 'room',
  pattern: '/rooms/:slug/',
  room: 'gallery',

  title: (ctx) => {
    const room = roomBySlug(ctx.params.slug);
    return room ? room.name : 'Room not found';
  },

  description: (ctx) => {
    const room = roomBySlug(ctx.params.slug);
    if (!room) return 'That room does not exist. The rooms that do are listed here.';
    const list = worksInRoom(room.slug);
    const available = list.filter((w) => w.original?.available);
    const from = available.length
      ? priceLadder(available.reduce((a, b) => (a.original.minor <= b.original.minor ? a : b))).original.text
      : null;
    return `${room.name}: ${list.length} works by Saksham, hung at true scale.`
      + (from ? ` Originals from ${from}.` : '');
  },

  render(ctx) {
    const { currency = BASE_CURRENCY, units = 'cm' } = ctx.store.get();
    const room = roomBySlug(ctx.params.slug);
    return room ? roomMarkup(room, { currency, units }) : missingRoomMarkup(ctx.params.slug);
  },

  mount(root, ctx) {
    const room = roomBySlug(ctx.params.slug);
    if (!room) {
      announce(`No room called ${ctx.params.slug}. The ${rooms.length} rooms that exist are listed instead.`);
      return () => {};
    }

    const cleanup = bag();
    cleanup(mountHang(root, {
      store: ctx.store,
      rerender: () => {
        const wall = $('.room__wall', root);
        if (!wall) return;
        const { currency = BASE_CURRENCY, units = 'cm' } = ctx.store.get();
        wall.innerHTML = stripMarkup(worksInRoom(room.slug), {
          view: 'corridor', currency, units, label: `${room.name}, in catalogue order`,
        });
      },
    }));

    return () => cleanup.dispose();
  },
};
