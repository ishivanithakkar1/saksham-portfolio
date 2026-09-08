/**
 * Bootstrap.
 *
 * Assembles the store, registers the routes, restores the visitor's settings and
 * starts the router. Nothing here knows anything about any particular view.
 */

import { createStore, persistenceAvailable } from './lib/store.js';
import { restoreCalibration } from './lib/scale.js';
import { createRouter, withBase } from './core/router.js';
import { $, on, announce } from './core/dom.js';
import { installStillness } from './core/stillness.js';
import { openIndex } from './ui/palette.js';

import entrance from './routes/entrance.js';
import works from './routes/works.js';
import work from './routes/work.js';
import bench from './routes/bench.js';
import catalogue from './routes/catalogue.js';
import room from './routes/room.js';
import artist from './routes/artist.js';
import commissions from './routes/commissions.js';
import brief from './routes/brief.js';
import collection from './routes/collection.js';
import consignment from './routes/consignment.js';
import accession from './routes/accession.js';
import provenance from './routes/provenance.js';
import licences from './routes/licences.js';
import colophon from './routes/colophon.js';
import legal from './routes/legal.js';
import proof from './routes/proof.js';
import notFound from './routes/not-found.js';

/* -------------------------------------------------------------------------
   Theme

   Applied before the first paint by the inline script in index.html would be
   ideal, but the inline critical CSS already handles the system preference, so
   the only job left is honouring an explicit stored choice.
   ---------------------------------------------------------------------- */
function applyTheme(theme) {
  const root = document.documentElement;
  if (theme === 'dark' || theme === 'light') root.dataset.theme = theme;
  else delete root.dataset.theme;
}

/* -------------------------------------------------------------------------
   Store
   ---------------------------------------------------------------------- */
export const store = createStore({
  cart: { lines: [] },
  orders: [],
  commissions: [],
  favourites: [],
  recentlyViewed: [],
  theme: null,            // null = follow the system
  currency: 'INR',
  units: 'cm',
  zone: 'domestic',
  seenLights: false,      // the house lights run once per session
}, {
  persistKeys: ['cart', 'orders', 'commissions', 'favourites', 'recentlyViewed', 'theme', 'currency', 'units', 'zone'],
  name: 'saksham',
});

/* -------------------------------------------------------------------------
   The collection count in the header
   ---------------------------------------------------------------------- */
function bindCollectionCount() {
  const count = $('[data-collection-count]');
  const label = $('[data-collection-label]');
  if (!count) return;
  store.subscribe(
    (s) => s.cart.lines.reduce((n, l) => n + (l.quantity ?? 1), 0),
    (n) => {
      count.textContent = String(n);
      count.hidden = n === 0;
      if (label) label.textContent = n === 0 ? ', empty' : `, ${n} item${n === 1 ? '' : 's'}`;
    },
    { immediate: true }
  );
}

/* -------------------------------------------------------------------------
   Routes

   Order matters: the first pattern that matches wins, so the more specific
   /works/:slug/print/ must be registered before /works/:slug/.
   ---------------------------------------------------------------------- */
const routes = [
  entrance,      // /
  works,         // /works/
  bench,         // /works/:slug/print/     <- before /works/:slug/
  work,          // /works/:slug/
  catalogue,     // /catalogue/
  room,          // /rooms/:slug/
  artist,        // /saksham/
  brief,         // /commissions/brief/     <- before /commissions/
  commissions,   // /commissions/
  collection,    // /collection/
  consignment,   // /consignment/
  accession,     // /accession/:ref/
  provenance,    // /provenance/
  licences,      // /licences/
  colophon,      // /colophon/
  proof,         // /proof/
  ...legal,      // /terms/, /privacy/, /shipping/
];

/* -------------------------------------------------------------------------
   Start
   ---------------------------------------------------------------------- */
function main() {
  if (store.get().currency === 'USD' || !store.get().currency) {
    store.set({ currency: 'INR' });
  }

  applyTheme(store.get().theme);
  store.subscribe((s) => s.theme, applyTheme);

  restoreCalibration();
  installStillness();
  bindCollectionCount();

  const outlet = $('#view');
  const router = createRouter({
    routes,
    outlet,
    store,
    notFound,
    onAfterNavigate: (match, ctx) => {
      // Remember what has been looked at, for the "recently viewed" rail. Capped
      // hard: this is persisted, and an unbounded list is the most likely thing
      // to exhaust the storage quota.
      if (match.route.id === 'work' && ctx.params.slug) {
        const seen = store.get().recentlyViewed.filter((s) => s !== ctx.params.slug);
        store.set({ recentlyViewed: [ctx.params.slug, ...seen].slice(0, 12) });
      }
    },
  });

  // The command palette, from anywhere.
  on(document, 'keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      openIndex({ store, router });
    }
  });
  on(document, 'click', '[data-open-index]', (e) => {
    e.preventDefault();
    openIndex({ store, router });
  });

  // Expose the router for views that need to navigate programmatically after an
  // action - completing checkout, following a search result.
  window.__router = router;

  router.start();

  if (!persistenceAvailable) {
    announce('Your browser is not saving site data, so the collection will be lost when you close this tab.');
    document.documentElement.dataset.noPersistence = 'true';
  }

  registerServiceWorker();
}

/**
 * Service worker.
 *
 * Registered after load so it never competes with the first render for
 * bandwidth. An update is offered rather than forced: reloading the page out
 * from under someone who is halfway through a commission brief would lose their
 * work.
 */
function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  if (location.protocol !== 'https:' && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') return;

  window.addEventListener('load', () => {
    navigator.serviceWorker.register(withBase('/sw.js')).then((reg) => {
      reg.addEventListener('updatefound', () => {
        const next = reg.installing;
        if (!next) return;
        next.addEventListener('statechange', () => {
          if (next.state === 'installed' && navigator.serviceWorker.controller) {
            document.dispatchEvent(new CustomEvent('sw:update-ready', { detail: { registration: reg } }));
          }
        });
      });
    }).catch(() => { /* offline support is a bonus, never a requirement */ });
  });
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', main);
else main();
