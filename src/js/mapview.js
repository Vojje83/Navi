// Kartvy: MapLibre GL JS med OpenFreeMap-vektorkartor (OpenStreetMap-data).
// Hanterar rutt, kameraikoner, bilmarkör, mjuk kamerafölj, dag-/nattläge.

import { CONFIG } from './config.js';
import { clamp, lerpAngle } from './geo.js';
import { makeMapIcon } from './icons.js';

const maplibregl = window.maplibregl;
const CAM_KINDS = ['speed', 'section', 'redlight', 'crossing', 'test'];

// ---------- Nattstil: omräkning av alla färger i kartstilen ----------

function parseColor(str) {
  let m;
  if ((m = /^#([0-9a-f]{3,8})$/i.exec(str))) {
    let h = m[1];
    if (h.length === 3 || h.length === 4) h = [...h].map((c) => c + c).join('');
    const r = parseInt(h.slice(0, 2), 16) / 255;
    const g = parseInt(h.slice(2, 4), 16) / 255;
    const b = parseInt(h.slice(4, 6), 16) / 255;
    const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
    return { ...rgbToHsl(r, g, b), a };
  }
  if ((m = /^rgba?\(([^)]+)\)$/i.exec(str))) {
    const p = m[1].split(',').map((x) => parseFloat(x));
    return { ...rgbToHsl(p[0] / 255, p[1] / 255, p[2] / 255), a: p[3] ?? 1 };
  }
  if ((m = /^hsla?\(([^)]+)\)$/i.exec(str))) {
    const p = m[1].split(',').map((x) => parseFloat(x));
    return { h: p[0], s: p[1] / 100, l: p[2] / 100, a: p[3] ?? 1 };
  }
  return null;
}

function rgbToHsl(r, g, b) {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
  }
  return { h, s, l };
}

const COLOR_RE = /^(#[0-9a-f]{3,8}|rgba?\(|hsla?\()/i;

function nightColor(str) {
  const c = parseColor(str);
  if (!c) return str;
  const l = 0.05 + 0.85 * Math.pow(1 - c.l, 1.3);
  return `hsla(${c.h.toFixed(0)},${(c.s * 78).toFixed(0)}%,${(l * 100).toFixed(1)}%,${c.a})`;
}

function mapColors(v) {
  if (typeof v === 'string') return COLOR_RE.test(v) ? nightColor(v) : v;
  if (Array.isArray(v)) return v.map(mapColors);
  return v;
}

function toNightStyle(style) {
  const s = structuredClone(style);
  for (const layer of s.layers) {
    if (layer.type === 'raster') {
      layer.paint = { ...(layer.paint || {}), 'raster-brightness-max': 0.18, 'raster-saturation': -0.5 };
      continue;
    }
    if (!layer.paint) continue;
    for (const k of Object.keys(layer.paint)) {
      if (/color$/.test(k)) layer.paint[k] = mapColors(layer.paint[k]);
    }
  }
  return s;
}

function fallbackStyle() {
  return {
    version: 8,
    glyphs: CONFIG.glyphsUrl,
    sources: {
      osm: { type: 'raster', tiles: [CONFIG.rasterTiles], tileSize: 256, maxzoom: 19, attribution: '© OpenStreetMap-bidragsgivare' },
    },
    layers: [{ id: 'osm', type: 'raster', source: 'osm' }],
  };
}

// ---------- Kartvyn ----------

export class MapView {
  /**
   * @param {HTMLElement} container
   * @param {{onFollowChange?:(f:boolean)=>void, onContext?:(p:{lat:number,lon:number,x:number,y:number})=>void, onSelectRoute?:(i:number)=>void}} handlers
   */
  constructor(container, handlers = {}) {
    this.container = container;
    this.h = handlers;
    this.night = false;
    this.follow = true;
    this.tilt = true;
    this.northUp = false;
    this.navMode = false;
    this.zoomOffset = 0;
    this.hint = { speedKmh: 0, nextDist: 1e9 };
    this.target = null;
    this.cur = null;
    this.data = { main: null, alts: [], cams: [] };
    this.progress = 0;
    this._lastGradient = -1;
    this._lastGradientT = 0;
    this.markers = {};
  }

  async init(center) {
    try {
      const res = await fetch(CONFIG.styleUrl);
      if (!res.ok) throw new Error(String(res.status));
      this.styleJson = await res.json();
    } catch (err) {
      console.warn('Kunde inte hämta vektorstil, använder rasterkarta:', err.message);
      this.styleJson = fallbackStyle();
    }
    const map = (this.map = new maplibregl.Map({
      container: this.container,
      style: this._styleFor(false),
      center: [center.lon, center.lat],
      zoom: 13,
      maxPitch: 75,
      attributionControl: false,
      dragRotate: true,
      pitchWithRotate: true,
    }));
    map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-right');
    map.on('style.load', () => this._installLayers());
    await new Promise((res) => map.once('load', res));

    // Användaren tar över kameran?
    const leave = (e) => {
      if (e.originalEvent && this.follow) this.setFollow(false);
    };
    map.on('dragstart', leave);
    map.on('rotatestart', leave);
    map.on('pitchstart', leave);
    map.on('zoomstart', (e) => {
      if (e.originalEvent && e.originalEvent.type?.startsWith('touch') && this.follow) this.setFollow(false);
    });
    // Mushjul justerar zoom-förskjutningen medan kameran följer bilen.
    map.on('wheel', (e) => {
      if (!this.follow) return;
      e.preventDefault();
      this.zoomOffset = clamp(this.zoomOffset - e.originalEvent.deltaY * 0.0025, -4, 3);
    });
    map.on('contextmenu', (e) => this.h.onContext?.({ lat: e.lngLat.lat, lon: e.lngLat.lng, x: e.point.x, y: e.point.y }));
    map.on('click', 'alts', (e) => {
      const f = e.features?.[0];
      if (f) this.h.onSelectRoute?.(f.properties.idx);
    });
    map.on('mouseenter', 'alts', () => (map.getCanvas().style.cursor = 'pointer'));
    map.on('mouseleave', 'alts', () => (map.getCanvas().style.cursor = ''));

    // Långtryck på pekskärm = samma som högerklick.
    let pressTimer = null;
    const cancel = () => clearTimeout(pressTimer);
    map.on('touchstart', (e) => {
      cancel();
      if (e.points.length !== 1) return;
      pressTimer = setTimeout(
        () => this.h.onContext?.({ lat: e.lngLat.lat, lon: e.lngLat.lng, x: e.point.x, y: e.point.y }),
        650,
      );
    });
    ['touchend', 'touchmove', 'touchcancel', 'dragstart'].forEach((ev) => map.on(ev, cancel));

    this._createCarMarker();
    this._lt = performance.now();
    requestAnimationFrame((t) => this._frame(t));
    return map;
  }

  _styleFor(night) {
    return night ? toNightStyle(this.styleJson) : this.styleJson;
  }

  setNight(night) {
    if (night === this.night) return;
    this.night = night;
    this.container.classList.toggle('night', night);
    this.map.setStyle(this._styleFor(night), { diff: false });
  }

  // ---------- Lager ----------

  _installLayers() {
    const map = this.map;
    const font = [CONFIG.fontBold];
    for (const k of CAM_KINDS) {
      if (!map.hasImage('cam-' + k)) map.addImage('cam-' + k, makeMapIcon(k), { pixelRatio: 2 });
    }
    const empty = { type: 'FeatureCollection', features: [] };
    map.addSource('alts', { type: 'geojson', data: empty });
    map.addSource('main', { type: 'geojson', data: empty, lineMetrics: true });
    map.addSource('cams', { type: 'geojson', data: empty });

    const width = ['interpolate', ['linear'], ['zoom'], 7, 3, 12, 7, 16, 12, 19, 18];
    const casing = ['interpolate', ['linear'], ['zoom'], 7, 5, 12, 11, 16, 17, 19, 25];
    map.addLayer({
      id: 'alts-casing',
      type: 'line',
      source: 'alts',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#ffffff', 'line-width': casing, 'line-opacity': 0.8 },
    });
    map.addLayer({
      id: 'alts',
      type: 'line',
      source: 'alts',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#7a90a8', 'line-width': width },
    });
    map.addLayer({
      id: 'main-casing',
      type: 'line',
      source: 'main',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#0b3d91', 'line-width': casing },
    });
    map.addLayer({
      id: 'main',
      type: 'line',
      source: 'main',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-width': width, 'line-gradient': this._gradient(this.progress) },
    });
    map.addLayer({
      id: 'cams',
      type: 'symbol',
      source: 'cams',
      layout: {
        'icon-image': ['concat', 'cam-', ['get', 'kind']],
        'icon-size': ['interpolate', ['linear'], ['zoom'], 8, 0.45, 13, 0.7, 17, 1],
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
        'text-field': ['get', 'label'],
        'text-font': font,
        'text-size': 12,
        'text-offset': [0, 1.9],
        'text-optional': true,
        'text-allow-overlap': false,
      },
      paint: { 'text-color': this.night ? '#ffffff' : '#222222', 'text-halo-color': this.night ? '#000000' : '#ffffff', 'text-halo-width': 1.6 },
    });
    this._applyData();
  }

  _gradient(p) {
    const ahead = '#2f7df6';
    const passed = 'rgba(120,140,170,0.65)';
    if (p <= 0.0004) return ['interpolate', ['linear'], ['line-progress'], 0, ahead, 1, ahead];
    if (p >= 0.9995) return ['interpolate', ['linear'], ['line-progress'], 0, passed, 1, passed];
    return ['interpolate', ['linear'], ['line-progress'], 0, passed, p, passed, p + 0.0004, ahead, 1, ahead];
  }

  _applyData() {
    const map = this.map;
    if (!map.getSource('main')) return;
    const line = (pts, props = {}) => ({
      type: 'Feature',
      properties: props,
      geometry: { type: 'LineString', coordinates: pts.map((p) => [p[1], p[0]]) },
    });
    map.getSource('main').setData({
      type: 'FeatureCollection',
      features: this.data.main ? [line(this.data.main)] : [],
    });
    map.getSource('alts').setData({
      type: 'FeatureCollection',
      features: this.data.alts.map((a) => line(a.pts, { idx: a.idx })),
    });
    map.getSource('cams').setData({
      type: 'FeatureCollection',
      features: this.data.cams.map((c) => ({
        type: 'Feature',
        properties: { kind: c.kind, label: c.maxspeed ? String(c.maxspeed) : '' },
        geometry: { type: 'Point', coordinates: [c.lon, c.lat] },
      })),
    });
    if (map.getLayer('main')) map.setPaintProperty('main', 'line-gradient', this._gradient(this.progress));
  }

  /** Visa rutter; `selected` är index i `routes`. */
  setRoutes(routes, selected = 0) {
    if (!routes || !routes.length) {
      this.data.main = null;
      this.data.alts = [];
    } else {
      this.data.main = routes[selected].points;
      this.data.alts = routes.map((r, idx) => ({ pts: r.points, idx })).filter((a) => a.idx !== selected);
    }
    this.progress = 0;
    this._lastGradient = -1;
    this._applyData();
  }

  setProgress(p) {
    const now = performance.now();
    if (Math.abs(p - this._lastGradient) < 0.0003 || now - this._lastGradientT < 800) return;
    this._lastGradient = p;
    this._lastGradientT = now;
    this.progress = p;
    if (this.map.getLayer('main')) this.map.setPaintProperty('main', 'line-gradient', this._gradient(p));
  }

  setCameras(list) {
    this.data.cams = list;
    this._applyData();
  }

  fitRoutes(routes, { top = 120, bottom = 160, left = 60, right = 60 } = {}) {
    this.map.jumpTo({ padding: { top: 0, bottom: 0, left: 0, right: 0 } });
    const b = new maplibregl.LngLatBounds();
    for (const r of routes) for (const p of r.points) b.extend([p[1], p[0]]);
    this.setFollow(false);
    this.map.fitBounds(b, { padding: { top, bottom, left, right }, duration: 800, maxZoom: 16, pitch: 0, bearing: 0 });
  }

  flyTo(lat, lon, zoom = 15) {
    this.setFollow(false);
    this.map.jumpTo({ padding: { top: 0, bottom: 0, left: 0, right: 0 } });
    this.map.flyTo({ center: [lon, lat], zoom, pitch: 0, bearing: 0, duration: 900 });
  }

  // ---------- Markörer ----------

  _createCarMarker() {
    const el = document.createElement('div');
    el.className = 'car-marker';
    el.innerHTML =
      '<svg viewBox="0 0 48 48"><circle cx="24" cy="24" r="21" fill="#1a73e8" stroke="#fff" stroke-width="3"/><path d="M24 9 L35 35 L24 29 L13 35 Z" fill="#fff"/></svg>';
    this.car = new maplibregl.Marker({ element: el, rotationAlignment: 'map', pitchAlignment: 'map' })
      .setLngLat([CONFIG.defaultCenter.lon, CONFIG.defaultCenter.lat])
      .addTo(this.map);
    this.carEl = el;
  }

  setPin(name, pos, cls = 'pin') {
    this.markers[name]?.remove();
    delete this.markers[name];
    if (!pos) return;
    const el = document.createElement('div');
    el.className = cls;
    if (cls === 'pin') el.innerHTML = '<svg viewBox="0 0 32 44"><path d="M16 1C8 1 2 7 2 15c0 11 14 28 14 28s14-17 14-28C30 7 24 1 16 1z" fill="#e53935" stroke="#fff" stroke-width="2.5"/><circle cx="16" cy="15" r="5.5" fill="#fff"/></svg>';
    this.markers[name] = new maplibregl.Marker({ element: el, anchor: cls === 'pin' ? 'bottom' : 'center' })
      .setLngLat([pos.lon, pos.lat])
      .addTo(this.map);
  }

  // ---------- Kamera / position ----------

  setFollow(on) {
    if (this.follow === on) return;
    this.follow = on;
    if (on) this.zoomOffset = 0;
    this.h.onFollowChange?.(on);
  }

  recenter() {
    this.zoomOffset = 0;
    if (this.cur) {
      this.cur.zoom = this.map.getZoom();
      this.cur.pitch = this.map.getPitch();
      this.cur.camBearing = this.map.getBearing();
    }
    this.setFollow(true);
  }

  /** Glöm tidigare position (t.ex. vid byte av källa) så att nästa fix hoppar direkt dit. */
  resetTrack() {
    this.target = null;
    this.cur = null;
  }

  setNavMode(on) {
    this.navMode = on;
    this.zoomOffset = 0;
  }

  setHint(h) {
    this.hint = h;
  }

  zoomBy(delta) {
    if (this.follow) this.zoomOffset = clamp(this.zoomOffset + delta, -4, 3);
    else this.map.easeTo({ zoom: this.map.getZoom() + delta, duration: 250 });
  }

  /** Ny position från GPS/simulator. */
  setPosition(fix) {
    const now = performance.now();
    const heading = fix.heading ?? this.target?.heading ?? 0;
    let vlat = 0;
    let vlon = 0;
    if (this.target) {
      const dt = (now - this.target.t) / 1000;
      if (dt > 0.08 && dt < 3) {
        vlat = (fix.lat - this.target.rawLat) / dt;
        vlon = (fix.lon - this.target.rawLon) / dt;
        vlat = this.target.vlat * 0.4 + vlat * 0.6;
        vlon = this.target.vlon * 0.4 + vlon * 0.6;
      }
    }
    this.target = { rawLat: fix.lat, rawLon: fix.lon, lat: fix.lat, lon: fix.lon, vlat, vlon, heading, t: now };
    if (!this.cur) {
      const m = this.map;
      this.cur = {
        lat: fix.lat,
        lon: fix.lon,
        bearing: heading,
        camBearing: heading,
        zoom: m.getZoom(),
        pitch: m.getPitch(),
      };
    }
  }

  _frame(t) {
    requestAnimationFrame((tt) => this._frame(tt));
    const dt = clamp((t - this._lt) / 1000, 0, 0.1);
    this._lt = t;
    const tg = this.target;
    const c = this.cur;
    if (!tg || !c || dt === 0) return;

    const age = clamp((performance.now() - tg.t) / 1000, 0, 1.2);
    const kp = 1 - Math.exp(-dt / 0.12);
    c.lat += (tg.lat + tg.vlat * age - c.lat) * kp;
    c.lon += (tg.lon + tg.vlon * age - c.lon) * kp;
    c.bearing = lerpAngle(c.bearing, tg.heading, 1 - Math.exp(-dt / 0.35));

    this.car.setLngLat([c.lon, c.lat]);
    this.car.setRotation(c.bearing);

    if (!this.follow) return;
    const navLook = this.navMode;
    const pitchT = navLook && this.tilt ? 58 : 0;
    let zoomT;
    if (navLook) {
      const { speedKmh, nextDist } = this.hint;
      zoomT = 17.4 - (clamp(speedKmh, 0, 130) / 130) * 2.9;
      if (nextDist < 300 && speedKmh < 90) zoomT += (1 - nextDist / 300) * 0.9;
    } else {
      zoomT = 15.5;
    }
    zoomT += this.zoomOffset;
    c.zoom += (zoomT - c.zoom) * (1 - Math.exp(-dt / 0.9));
    c.pitch += (pitchT - c.pitch) * (1 - Math.exp(-dt / 0.6));
    const bearingT = this.northUp || !navLook ? 0 : c.bearing;
    c.camBearing = lerpAngle(c.camBearing, bearingT, 1 - Math.exp(-dt / 0.5));
    const H = this.container.clientHeight;
    const top = Math.round(H * (navLook ? (c.pitch > 10 ? 0.36 : 0.22) : 0));
    this.map.jumpTo({
      center: [c.lon, c.lat],
      zoom: c.zoom,
      pitch: c.pitch,
      bearing: c.camBearing,
      padding: { top, bottom: 0, left: 0, right: 0 },
    });
  }
}
