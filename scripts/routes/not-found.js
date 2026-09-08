/**
 * 404 - the empty wall.
 *
 * A museum does not apologise for a wall with nothing on it; it either hangs
 * something or it labels the gap. This page labels the gap, in exactly the form
 * every other work on the site uses: a plate drawn at a real size in real
 * centimetres, hung on the same centre line, with a wall label beside it. The
 * address that was asked for is quoted on the label where the medium would go.
 *
 * Registered as the router's `notFound` handler rather than in the route table,
 * but it carries the tail pattern so it satisfies the route contract and can be
 * matched directly if it ever is registered.
 */

import { html } from '../lib/store.js';

export default {
  id: 'not-found',
  pattern: '*',
  room: 'gallery',
  title: () => 'Empty wall',
  description: () =>
    'Nothing is hung at this address. The index, the price list and the entrance are one step away.',

  render(ctx) {
    // ctx.path is already base-stripped by the router. Falls back to the live
    // location only when a caller invents a context without one.
    const asked = ctx?.path || (typeof location !== 'undefined' ? location.pathname : '/');

    return html`
      <section class="empty-wall">
        <div class="empty-wall__plate" aria-hidden="true"></div>

        <div class="empty-wall__label">
          <p class="label">Wall label</p>
          <h1>Nothing is hung here</h1>
          <div class="prose">
            <p>
              The address you asked for is not one of ours, or the work that was at it has come
              down. Nothing is broken and nothing was lost. What is beside this label is a gap
              measuring 120 by 86 centimetres, drawn at the same true scale as every work on the
              site and hung on the same line, so you can see exactly how much wall is empty.
            </p>
          </div>
          <p class="empty-wall__path"><span class="label">Requested</span> ${asked}</p>
        </div>
      </section>

      <div class="pad">
        <nav class="offer-list" aria-label="Three ways on">
          <button type="button" data-open-index>
            <span class="offer-list__title">Open the index</span>
            <span class="offer-list__note">
              Every work, room and page, searchable by title, series, year or price.
              Also on <kbd>&#8984;K</kbd>.
            </span>
          </button>
          <a href="/catalogue/">
            <span class="offer-list__title">The price list</span>
            <span class="offer-list__note">
              The whole catalogue as one table: dimensions, edition, availability and price.
              Under fifteen seconds to a number.
            </span>
          </a>
          <a href="/">
            <span class="offer-list__title">The entrance</span>
            <span class="offer-list__note">
              Start again at the door, and choose between walking the wall and reading the list.
            </span>
          </a>
        </nav>
      </div>`.value;
  },
};
