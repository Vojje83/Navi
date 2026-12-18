// Fartkameror och andra varningspunkter från OpenStreetMap (via Overpass).
// Data hämtas i kartrutor (tiles) om 0,5° x 1°, cachas i 7 dagar och faller tillbaka på en
// medföljande fil (src/data/cameras-se.json, se scripts/update-cameras.mjs) om Overpass inte svarar.

import { CONFIG } from './config.js';
import { angleDiff, bearing, fastDist } from './geo.js';
import { overpass } from './overpass.js';
import { cache } from './storage.js';

const CARDINAL = { N: 0, NNE: 22, NE: 45, ENE: 67, E: 90, ESE: 112, SE: 135, SSE: 157, S: 180, SSW: 202, SW: 225, WSW: 247, W: 270, WNW: 292, NW: 315, NNW: 337 };
const CACHE_MS = 7 * 24 * 3600 * 1000;
const TILE_LAT = 0.5;
const TILE_LON = 1;

export const CAMERA_LABEL = {
  speed: 'Fartkamera',
  section: 'Sträckmätning',
  redlight: 'Rödljuskamera',
  crossing: 'Järnvägsövergång',
  test: 'Testkamera',
};

function parseDirection(t) {
  const raw = t.direction ?? t['camera:direction'];
  if (raw == null) return null;
  const n = Number(raw);
  if (Number.isFinite(n)) return ((n % 360) + 360) % 360;
  return CARDINAL[String(raw).toUpperCase()] ?? null; // "forward"/"backward" kan inte tolkas
}

export function normalize(e) {
  const t = e.tags || {};
  let kind = 'speed';
  if (t.railway === 'level_crossing') kind = 'crossing';
  else if (t.enforcement === 'traffic_signals') kind = 'redlight';
  else if (t.enforcement === 'average_speed' || t.speed_camera === 'section') kind = 'section';
  const ms = parseInt(t.maxspeed, 10);
  return {
    id: `n${e.id}`,
    lat: e.lat,
    lon: e.lon,
    kind,
    maxspeed: Number.isFinite(ms) ? ms : null,
    direction: parseDirection(t),
  };
}

const pack = (c) => [c.id, c.lat, c.lon, c.kind, c.maxspeed, c.direction];
const unpack = (a) => ({ id: a[0], lat: a[1], lon: a[2], kind: a[3], maxspeed: a[4], direction: a[5] });

export class CameraService {
  constructor() {
    this.byId = new Map();
    this.bundled = null;
    this.tiles = new Map(); // nyckel -> 'ok' | tidpunkt för senaste misslyckande
    this.inflight = new Map();
    this.status = 'idle'; // idle | ok | offline
  }

  _add(list) {
    for (const c of list) this.byId.set(c.id, c);
  }

  async _loadBundled() {
    if (this.bundled) return this.bundled;
    try {
      const res = await fetch(CONFIG.bundledCameras);
      if (!res.ok) throw new Error();
      this.bundled = (await res.json()).map(unpack);
    } catch {
      this.bundled = [];
    }
    return this.bundled;
  }

  /** Ladda en kartruta. Returnerar true om data finns (nätet, cache eller medföljande fil). */
  loadTile(ty, tx, { crossings = false } = {}) {
    const key = `${ty}:${tx}:${crossings ? 1 : 0}`;
    const state = this.tiles.get(key);
    if (state === 'ok') return Promise.resolve(true);
    if (typeof state === 'number' && Date.now() - state < 60000) return Promise.resolve(false);
    if (this.inflight.has(key)) return this.inflight.get(key);

    const p = (async () => {
      const box = { s: ty * TILE_LAT, n: (ty + 1) * TILE_LAT, w: tx * TILE_LON, e: (tx + 1) * TILE_LON };
      const ckey = `cam.t.${ty}.${tx}.${crossings ? 'x' : ''}`;
      const cached = cache.get(ckey, CACHE_MS);
      if (cached) {
        this._add(cached.map(unpack));
        this.tiles.set(key, 'ok');
        return true;
      }
      const bb = `${box.s},${box.w},${box.n},${box.e}`;
      const q =
        `[out:json][timeout:25];(` +
        `node["highway"="speed_camera"](${bb});` +
        `node["enforcement"~"^(maxspeed|average_speed|traffic_signals)$"](${bb});` +
        (crossings ? `node["railway"="level_crossing"](${bb});` : '') +
        `);out body qt;`;
      try {
        const data = await overpass(q, { timeoutMs: 15000 });
        const list = data.elements.filter((x) => x.type === 'node').map(normalize);
        cache.set(ckey, list.map(pack));
        this._add(list);
        this.tiles.set(key, 'ok');
        return true;
      } catch (err) {
        const bundled = await this._loadBundled();
        if (bundled.length) {
          this._add(bundled.filter((c) => c.lat >= box.s && c.lat < box.n && c.lon >= box.w && c.lon < box.e && (crossings || c.kind !== 'crossing')));
          this.tiles.set(key, 'ok');
          return true;
        }
        console.warn('Fartkameror: kunde inte hämta ruta', key, err.message);
        this.tiles.set(key, Date.now());
        return false;
      } finally {
        this.inflight.delete(key);
      }
    })();
    this.inflight.set(key, p);
    return p;
  }

  async _loadTiles(keys, opts) {
    const queue = [...keys];
    let failed = 0;
    const worker = async () => {
      while (queue.length) {
        const [ty, tx] = queue.pop();
        if (!(await this.loadTile(ty, tx, opts))) failed++;
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    this.status = failed ? 'offline' : 'ok';
    return failed;
  }

  /** Alla kameror som ligger längs rutten (≤ ~35 m från vägen och rätt körriktning). */
  async forRoute(route, { crossings = false } = {}) {
    const tiles = new Map();
    const path = route.path;
    for (let s = 0; s <= path.length + 500; s += 500) {
      const p = path.pointAt(Math.min(s, path.length));
      const ty = Math.floor(p.lat / TILE_LAT);
      const tx = Math.floor(p.lon / TILE_LON);
      tiles.set(`${ty}:${tx}`, [ty, tx]);
    }
    await this._loadTiles(tiles.values(), { crossings });
    return matchRoute(route, [...this.byId.values()].filter((c) => crossings || c.kind !== 'crossing'));
  }

  /** Läs in kameror runt en position (körning utan rutt). */
  async ensureAround(lat, lon, { crossings = false } = {}) {
    const ty = Math.floor(lat / TILE_LAT);
    const tx = Math.floor(lon / TILE_LON);
    const keys = [[ty, tx]];
    // Närmar vi oss en kant (~10 km) laddar vi även grannrutan.
    const fy = lat / TILE_LAT - ty;
    const fx = lon / TILE_LON - tx;
    const my = 0.1 / TILE_LAT;
    const mx = 0.14 / TILE_LON;
    if (fy < my) keys.push([ty - 1, tx]);
    if (fy > 1 - my) keys.push([ty + 1, tx]);
    if (fx < mx) keys.push([ty, tx - 1]);
    if (fx > 1 - mx) keys.push([ty, tx + 1]);
    const need = keys.filter(([a, b]) => this.tiles.get(`${a}:${b}:${crossings ? 1 : 0}`) !== 'ok');
    if (need.length) await this._loadTiles(need, { crossings });
  }

  /** Kameror framför bilen (utan rutt). */
  ahead(lat, lon, heading, maxDist = 1500) {
    const out = [];
    for (const cam of this.byId.values()) {
      if (cam.kind === 'test') continue;
      if (Math.abs(cam.lat - lat) > 0.025) continue; // snabb förfiltrering
      const d = fastDist(lat, lon, cam.lat, cam.lon);
      if (d > maxDist) continue;
      if (heading != null) {
        if (d > 30 && angleDiff(bearing(lat, lon, cam.lat, cam.lon), heading) > 35) continue;
        if (cam.direction != null && angleDiff(cam.direction, heading) > 100) continue;
      }
      out.push({ cam, dist: d });
    }
    return out.sort((a, b) => a.dist - b.dist);
  }
}

export function matchRoute(route, cams) {
  // Grovt rutnät över rutten för att snabbt sålla bort kameror långt från vägen.
  const cells = new Set();
  const cell = (lat, lon) => `${Math.floor(lat / 0.003)},${Math.floor(lon / 0.006)}`;
  const mark = (lat, lon) => {
    const cy = Math.floor(lat / 0.003);
    const cx = Math.floor(lon / 0.006);
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) cells.add(`${cy + dy},${cx + dx}`);
  };
  const path = route.path;
  for (let s = 0; s <= path.length; s += 120) {
    const p = path.pointAt(s);
    mark(p.lat, p.lon);
  }
  const end = path.pointAt(path.length);
  mark(end.lat, end.lon);

  const out = [];
  for (const cam of cams) {
    if (!cells.has(cell(cam.lat, cam.lon))) continue;
    const loc = path.locate(cam.lat, cam.lon, null);
    if (!loc || loc.dist > 35) continue;
    if (cam.direction != null && angleDiff(path.bearingAt(loc.s), cam.direction) > 100) continue;
    out.push({ cam, s: loc.s });
  }
  return out.sort((a, b) => a.s - b.s);
}

/** Syntetiska kameror för att kunna testa varningarna i simulatorn. */
export function makeTestCameras(route) {
  return [0.18, 0.42, 0.7].map((f, i) => {
    const s = route.path.length * f;
    const p = route.path.pointAt(s);
    return {
      cam: { id: `test-${i + 1}`, lat: p.lat, lon: p.lon, kind: 'test', maxspeed: null, direction: null },
      s,
    };
  });
}
