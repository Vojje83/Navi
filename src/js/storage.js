// Enkel lagring i localStorage (inställningar, favoriter, senaste mål, cache).

import { DEFAULT_SETTINGS } from './config.js';

const PREFIX = 'navi.';

function read(key, fallback) {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    return raw == null ? fallback : JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function write(key, value) {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
    return true;
  } catch {
    return false; // t.ex. fullt lager – ignorera
  }
}

export const settings = {
  load() {
    return { ...DEFAULT_SETTINGS, ...read('settings', {}) };
  },
  save(s) {
    write('settings', s);
  },
};

export const places = {
  favorites: () => read('favorites', []),
  recents: () => read('recents', []),
  isFavorite(p) {
    return places.favorites().some((f) => same(f, p));
  },
  toggleFavorite(p) {
    let favs = places.favorites();
    if (favs.some((f) => same(f, p))) favs = favs.filter((f) => !same(f, p));
    else favs.unshift(slim(p));
    write('favorites', favs.slice(0, 50));
    return places.isFavorite(p);
  },
  addRecent(p) {
    const list = places.recents().filter((r) => !same(r, p));
    list.unshift(slim(p));
    write('recents', list.slice(0, 12));
  },
  clearRecents() {
    write('recents', []);
  },
};

export const cache = {
  get(key, maxAgeMs) {
    const v = read('cache.' + key, null);
    if (!v || Date.now() - v.t > maxAgeMs) return null;
    return v.d;
  },
  set(key, data) {
    write('cache.' + key, { t: Date.now(), d: data });
  },
};

const slim = (p) => ({ name: p.name, sub: p.sub || '', lat: p.lat, lon: p.lon });
const same = (a, b) => Math.abs(a.lat - b.lat) < 1e-4 && Math.abs(a.lon - b.lon) < 1e-4;
