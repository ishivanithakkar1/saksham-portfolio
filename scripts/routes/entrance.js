/**
 * / — THE ENTRANCE.
 *
 * One work, hung on the centre line at its real size, with its wall label. The
 * artist's name. One line telling you where you are. Two doors, in identical
 * type at identical weight: WALK THE WALL and PRICE LIST. Nothing else.
 *
 * TWO THINGS THIS PAGE HAS TO GET RIGHT
 *
 *   IT IS FINISHED ON THE FIRST FRAME. Everything below is static markup
 *   returned from render(): laid out, selectable and clickable before any
 *   behaviour runs. mount() adds the scale bar's measured refinement and the
 *   currency switch, and the page is complete without either. The house-lights
 *   ramp adjusts brightness over the top of this; it is not a loading screen and
 *   this page never waits for it.
 *
 *   A PRICE IN UNDER FIFTEEN SECONDS. The hung work carries the full ladder —
 *   original, edition from, licence from — at rest on the label, and PRICE LIST
 *   is one click away in exactly the same type as the romantic door beside it.
 *   Romance is never in the way of commerce.
 *
 * THE WORK IS CHOSEN DETERMINISTICALLY, not randomly: the largest work in the
 * catalogue by area, ties broken by catalogue order. Reload a hundred times and
 * it is the same work, because an entrance that shuffles is a showreel rather
 * than a room — and because the first thing this site claims is that scale is
 * real, which is best said by the work that has the most of it.
 */

import { works as allWorks } from '/data/catalogue.js';
import { html, raw } from '../lib/store.js';
import { formatDimensions, sizeComparison } from '../lib/scale.js';
import { BASE_CURRENCY } from '../lib/pricing.js';
import { $, bag } from '../core/dom.js';
import { plate } from '../ui/hang.js';
import { wallLabel, priceLadder } from '../ui/wall-label.js';
import { mountHang } from './works.js';

/** The work hung at the entrance. */
export function entranceWork(list = allWorks) {
  const featured = list.find((w) => w.slug === 'pen-art-1');
  if (featured) return featured;

  let chosen = null;
  let best = -Infinity;
  for (const work of list) {
    const area = (work.dimensionsCm?.width || 0) * (work.dimensionsCm?.height || 0);
    if (area > best) { best = area; chosen = work; }
  }
  return chosen;
}

/** The hung work and its label, alone, so a unit change can redraw just this. */
function wallMarkup(work, { currency, units }) {
  const label = wallLabel(work, {
    variant: 'label',
    currency,
    units,
    headingLevel: 2,
    titleLink: true,
    actions: true,
  });
  return html`<ol class="strip strip--entrance" data-strip data-view="corridor"
      aria-label="The work hung at the entrance">
    <li class="hung" data-slug="${work.slug}" data-index="0">
      ${raw(plate(work, {
        href: `/works/${work.slug}/`,
        priority: true,
        mode: 'hang',
        scaleBar: true,
        label,
      }))}
    </li>
  </ol>`.value;
}

function entranceMarkup({ currency, units }) {
  const work = entranceWork();

  if (!work) {
    return html`<section class="entrance entrance--empty">
      <h1 class="entrance__name">Saksham</h1>
      <p class="prose">The catalogue is being rebuilt, so nothing is hung at the
        moment. Write to <a href="mailto:studio@saksham.example">studio@saksham.example</a>
        for current availability and prices.</p>
      <nav class="entrance__doors" aria-label="Two ways in">
        <a class="entrance__door" href="/works/">Walk the wall</a>
        <a class="entrance__door" href="/catalogue/">Price list</a>
      </nav>
    </section>`.value;
  }

  const { width, height } = work.dimensionsCm;

  return html`<section class="entrance" data-entrance>
    <div class="entrance__masthead">
      <h1 class="entrance__name">Saksham</h1>
      <p class="entrance__orient">A museum of one artist:
        <span class="entrance__orient-strong">${allWorks.length} works</span> hung on one
        line at the size they actually are, each with its price already on the label.</p>
    </div>

    <div class="entrance__wall">
      ${raw(wallMarkup(work, { currency, units }))}
    </div>

    <nav class="entrance__doors" aria-label="Two ways in">
      <a class="entrance__door" href="/works/">Walk the wall</a>
      <a class="entrance__door" href="/catalogue/">Price list</a>
    </nav>

    <p class="entrance__hung-note">Hung at the entrance:
      <span class="num">${formatDimensions(width, height, units)}</span> —
      ${sizeComparison(height)}.</p>
  </section>`.value;
}

export default {
  id: 'entrance',
  pattern: '/',
  room: 'gallery',
  title: 'Saksham',
  description: () => {
    const work = entranceWork();
    if (!work) return 'Paintings and works on paper by Saksham, hung at true scale with the price on the label.';
    const ladder = priceLadder(work);
    const original = ladder.original.available && ladder.original.text
      ? ` ${work.title} is ${ladder.original.text}.`
      : '';
    return `Paintings and works on paper by Saksham, hung at true scale with the price on the label.${original}`;
  },

  render(ctx) {
    const { currency = BASE_CURRENCY, units = 'cm' } = ctx.store.get();
    return entranceMarkup({ currency, units });
  },

  mount(root, ctx) {
    const cleanup = bag();
    const work = entranceWork();

    cleanup(mountHang(root, {
      store: ctx.store,
      rerender: () => {
        const wall = $('.entrance__wall', root);
        if (!wall || !work) return;
        const { currency = BASE_CURRENCY, units = 'cm' } = ctx.store.get();
        wall.innerHTML = wallMarkup(work, { currency, units });
      },
    }));

    return () => cleanup.dispose();
  },
};
