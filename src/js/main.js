// Navi – huvudprogram: kopplar ihop karta, positionskälla, ruttning, vägledning och gränssnitt.

import { CONFIG } from './config.js';
import { settings as store, places } from './storage.js';
import { MapView } from './mapview.js';
import { requestRoutes, loadLimits, lookupLimit } from './routing.js';
import { Guidance } from './guidance.js';
import { Simulator } from './simulator.js';
import { BrowserGps, NativeGps, SerialGps } from './gps.js';
import { Voice, speakDistance } from './voice.js';
import { CameraService, CAMERA_LABEL, makeTestCameras } from './cameras.js';
import { searchPlaces, reverseGeocode, findPois, POI_CATEGORIES } from './search.js';
import { maneuverIcon, makeMapIcon } from './icons.js';
import { fmtDist, fmtDur, fmtClock, lowerFirst, isNight } from './format.js';
import { clamp, fastDist } from './geo.js';

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const S = store.load(); // inställningar
const voice = new Voice();
const cams = new CameraService();

const app = {
  fix: null,
  dest: null,
  routes: [],
  selected: 0,
  route: null,
  routeId: 0,
  guidance: null,
  nav: false,
  announced: new Set(),
  camStage: new Map(),
  rerouting: false,
  lastReroute: 0,
  lastOverBeep: 0,
  freeLimit: null,
  limitBusy: false,
  limitT: 0,
  limitPos: null,
  trip: null,
  wakeLock: null,
  camsWarned: false,
  refollowTimer: null,
};

const map = new MapView($('#map'), {
  onFollowChange: (f) => {
    $('#bRecenter').hidden = f;
    clearTimeout(app.refollowTimer);
    if (!f && S.autoRefollow && app.nav) app.refollowTimer = setTimeout(() => map.recenter(), 15000);
  },
  onContext: showContextMenu,
  onSelectRoute: (i) => selectRoute(i),
});

const sim = new Simulator((fix) => onFix(fix));
sim.onArrive = () => {};
// Positionskällor: enhetens GPS (Windows plats-tjänst i skrivbordsappen, annars webbläsarens) eller USB-GPS.
const deviceGps = window.naviNative?.hasWindowsLocation
  ? new NativeGps((fix) => onFix(fix), (st) => setGpsStatus(st))
  : new BrowserGps((fix) => onFix(fix), (st) => setGpsStatus(st));
const serialGps = new SerialGps((fix) => onFix(fix), (st) => setGpsStatus(st));
let activeGps = null;

// ====================================================================
// Position in
// ====================================================================

function onFix(fix) {
  const prev = app.fix;
  if (fix.source === 'gps' && fix.speed * 3.6 < 3) fix.heading = null; // kurs är opålitlig i stillastående
  app.fix = fix;
  const kmh = Math.max(0, fix.speed * 3.6);
  $('#spd').textContent = kmh < 1.5 ? '0' : String(Math.round(kmh));
  map.setPosition(fix);

  if (app.nav) {
    const t = app.trip;
    if (t.last) {
      const d = fastDist(t.last.lat, t.last.lon, fix.lat, fix.lon);
      if (d > 0.5 && d < 800) t.dist += d;
      t.elapsed += clamp((fix.ts - t.last.ts) / 1000, 0, 10) * (fix.source === 'sim' ? sim.warp : 1);
    }
    t.last = fix;
    t.max = Math.max(t.max, kmh);
    navTick(fix, kmh);
  } else {
    freeTick(fix, kmh);
  }
}

function setGpsStatus(st) {
  const chip = $('#gpsChip');
  if (S.source === 'sim') return;
  const label = activeGps?.label || 'GPS';
  const sats = st.sats ? ` · ${st.sats} sat` : '';
  chip.className = 'chip';
  if (st.state === 'ok') {
    chip.textContent = `● ${label} ±${Math.round(st.accuracy)} m${sats}`;
    chip.classList.add(st.accuracy > 60 ? 'warn' : 'ok');
  } else if (st.state === 'searching') {
    chip.textContent = `● ${label} söker…${sats}`;
    chip.classList.add('warn');
  } else {
    chip.textContent = st.state === 'denied' ? `● ${label} nekad` : `● ${label} saknas`;
    chip.classList.add('err');
    if (st.message && st.message !== app.lastGpsMsg) toast(st.message, 9000);
    app.lastGpsMsg = st.message;
  }
}

function applySourceUi(kind) {
  for (const k of ['sim', 'gps', 'serial']) document.body.classList.toggle(`src-${k}`, kind === k);
  document.querySelectorAll('#srcSeg button').forEach((b) => b.classList.toggle('on', b.dataset.src === kind));
  const chip = $('#gpsChip');
  chip.className = 'chip warn';
  chip.textContent = kind === 'sim' ? '● SIMULERING' : kind === 'serial' ? '● USB-GPS söker…' : '● GPS söker…';
}

async function stopGps() {
  const g = activeGps;
  activeGps = null;
  if (g) await g.stop();
}

async function setSource(kind) {
  const prev = S.source;
  if (app.nav) endNavigation();
  await stopGps();
  map.resetTrack();
  S.source = kind;
  if (kind !== 'serial') store.save(S); // USB-GPS måste väljas på nytt vid varje start
  applySourceUi(kind);
  app.lastGpsMsg = null;
  if (kind === 'sim') {
    const p = app.fix || CONFIG.defaultCenter;
    sim.setPosition(p.lat, p.lon, app.fix?.heading ?? 0);
    return;
  }
  sim.disable();
  app.freeLimit = null;
  if (kind === 'serial') {
    activeGps = serialGps;
    try {
      await serialGps.start(S.baud || 9600);
    } catch (err) {
      activeGps = null;
      toast(
        err.name === 'NotFoundError'
          ? 'Ingen GPS-mottagare vald (eller ingen hittades). Anslut den och försök igen.'
          : `Kunde inte öppna GPS-porten: ${err.message}`,
        7000,
      );
      return setSource(prev === 'serial' ? 'gps' : prev);
    }
  } else {
    activeGps = deviceGps;
    deviceGps.start();
  }
}

// ====================================================================
// Körning utan aktiv rutt: kameravarning + hastighetsgräns
// ====================================================================

function freeTick(fix, kmh) {
  const moving = fix.speed > 2;
  cams
    .ensureAround(fix.lat, fix.lon, { crossings: S.crossingAlerts })
    .then(() => refreshMapCams())
    .catch(() => {});
  const ahead = moving ? cams.ahead(fix.lat, fix.lon, fix.heading, 1500) : [];
  cameraTick(S.cameraAlerts ? ahead : [], kmh, app.freeLimit);
  updateLimitUi(app.freeLimit, kmh);
  map.setHint({ speedKmh: kmh, nextDist: 1e9 });

  if (moving) {
    const far = !app.limitPos || fastDist(app.limitPos.lat, app.limitPos.lon, fix.lat, fix.lon) > 200;
    if (!app.limitBusy && (far || Date.now() - app.limitT > 12000)) {
      app.limitBusy = true;
      app.limitT = Date.now();
      app.limitPos = { lat: fix.lat, lon: fix.lon };
      lookupLimit(fix.lat, fix.lon)
        .then((r) => (app.freeLimit = r.kmh))
        .catch(() => {})
        .finally(() => (app.limitBusy = false));
    }
  }
}

// ====================================================================
// Navigering
// ====================================================================

function navTick(fix, kmh) {
  const st = app.guidance.update(fix);
  app.lastState = st;
  map.setProgress(st.progress);
  map.setHint({ speedKmh: kmh, nextDist: st.nextDist });
  renderBanner(st);
  renderTrip(st);
  updateLimitUi(st.limit, kmh);
  cameraTick(S.cameraAlerts ? st.cameras : [], kmh, st.limit);
  announce(st, fix);

  if (st.arrived) arrive();
  else if (st.offRoute) reroute();
}

function renderBanner(st) {
  const m = st.next;
  $('#bIcon').innerHTML = maneuverIcon(m);
  $('#bDist').textContent = fmtDist(st.nextDist);
  const dest = m && (m.type === 4 || m.type === 5 || m.type === 6);
  $('#bStreet').textContent = dest ? 'Framme vid målet' : m?.street || m?.text || '';
  const sub = [m?.exitNo ? `Avfart ${m.exitNo}` : null, m?.toward ? `mot ${m.toward}` : null].filter(Boolean).join(' · ');
  $('#bSub').textContent = sub || (dest ? app.dest?.name || '' : m?.street ? m.text : '');

  const then = st.then;
  const show = then && st.thenDist - st.nextDist < 700 && then.type !== 4;
  $('#then').hidden = !show;
  if (show) {
    $('#thenIcon').innerHTML = maneuverIcon(then);
    $('#thenDist').textContent = fmtDist(st.thenDist - st.nextDist);
  }
}

function renderTrip(st) {
  $('#tEta').textContent = fmtClock(new Date(Date.now() + st.remainingTime * 1000));
  $('#tTime').textContent = fmtDur(st.remainingTime);
  $('#tDist').textContent = fmtDist(st.remainingDist);
}

function updateLimitUi(limit, kmh) {
  const el = $('#limit');
  el.classList.toggle('none', !limit);
  el.firstElementChild.textContent = limit || '–';
  const over = !!limit && kmh > limit + S.overspeedTol + 0.5;
  $('#speedo').classList.toggle('over', over);
  if (over && Date.now() - app.lastOverBeep > 9000) {
    app.lastOverBeep = Date.now();
    voice.beep('speed');
  }
}

const iconUrls = {};
function camIconUrl(kind) {
  if (!iconUrls[kind]) {
    const data = makeMapIcon(kind);
    const c = document.createElement('canvas');
    c.width = data.width;
    c.height = data.height;
    c.getContext('2d').putImageData(data, 0, 0);
    iconUrls[kind] = c.toDataURL();
  }
  return iconUrls[kind];
}

function cameraTick(list, kmh, roadLimit) {
  const el = $('#camAlert');
  const first = list.find((c) => c.cam.kind !== 'crossing' || S.crossingAlerts);
  if (!first) {
    el.hidden = true;
    return;
  }
  const { cam, dist } = first;
  const label = CAMERA_LABEL[cam.kind] || 'Kamera';
  const limit = cam.maxspeed ?? roadLimit;
  el.hidden = false;
  el.classList.toggle('near', dist < 350 && cam.kind !== 'crossing');
  if (el.dataset.kind !== cam.kind) {
    el.dataset.kind = cam.kind;
    $('#camIcon').innerHTML = `<img src="${camIconUrl(cam.kind)}" alt="" />`;
  }
  $('#camTitle').textContent = label;
  $('#camSub').textContent = limit && cam.kind !== 'crossing' ? `Gräns ${limit} km/h` : cam.kind === 'crossing' ? 'Var uppmärksam' : '';
  $('#camDist').textContent = fmtDist(dist);

  const stage = app.camStage.get(cam.id) || 0;
  const farD = kmh >= 80 ? 1200 : 700;
  if (stage < 1 && dist <= farD) {
    app.camStage.set(cam.id, 1);
    voice.speak(`${label} om ${speakDistance(dist)}`);
  }
  if (stage < 2 && dist <= 350) {
    app.camStage.set(cam.id, 2);
    voice.beep('warn');
    if (limit && kmh > limit + S.overspeedTol && cam.kind !== 'crossing') voice.speak(`Sänk farten till ${limit}`);
  }
}

function announce(st, fix) {
  const m = st.next;
  if (!m) return;
  const i = st.maneuverIndex + 1;
  const base = `${app.routeId}:${i}`;
  const v = Math.max(fix.speed, 3);
  const farD = clamp(v * 38, 450, 2000);
  const nearD = clamp(v * 9, 70, 260);
  const d = st.nextDist;
  const arrive = m.type === 4 || m.type === 5 || m.type === 6;
  if (d <= nearD && !app.announced.has(base + ':near')) {
    app.announced.add(base + ':near');
    app.announced.add(base + ':far');
    voice.beep('ping');
    voice.speak(arrive ? 'Du är framme vid målet' : m.pre, { interrupt: true });
  } else if (d <= farD && d > nearD + 120 && !app.announced.has(base + ':far') && st.current.length > farD * 0.8) {
    app.announced.add(base + ':far');
    if (!arrive) voice.speak(`Om ${speakDistance(d)}, ${lowerFirst(m.pre)}`);
  }
}

async function reroute() {
  const now = Date.now();
  if (app.rerouting || now - app.lastReroute < 8000 || !app.dest || !app.fix) return;
  app.rerouting = true;
  app.lastReroute = now;
  toast('Beräknar ny rutt…');
  voice.speak('Beräknar ny rutt', { interrupt: true });
  try {
    const fix = app.fix;
    const routes = await requestRoutes(
      { from: fix, to: app.dest, heading: fix.speed > 3 ? fix.heading : null, settings: S },
      undefined,
    );
    if (!app.nav) return;
    beginNavigation(routes[0], { reroute: true });
    toast('Ny rutt klar');
  } catch (err) {
    toast(`Kunde inte räkna om rutten: ${err.message}`);
  } finally {
    app.rerouting = false;
    app.lastReroute = Date.now();
  }
}

function beginNavigation(route, { reroute: isReroute = false } = {}) {
  voice.unlock();
  app.route = route;
  app.routeId++;
  app.guidance = new Guidance(route);
  app.nav = true;
  app.freeLimit = null;
  if (!isReroute) {
    app.announced.clear();
    app.camStage.clear();
    app.trip = { dist: 0, elapsed: 0, max: 0, last: null };
  }
  document.body.classList.add('navigating');
  $('#search').hidden = true;
  $('#routeCard').hidden = true;
  $('#trip').hidden = false;
  $('#banner').hidden = false;
  map.setRoutes([route], 0);
  map.setPin('dest', app.dest);
  map.setNavMode(true);
  map.recenter();

  const testCams = S.source === 'sim' && $('#simTestCams').checked;
  route.cameras = testCams ? makeTestCameras(route) : [];
  refreshMapCams(true);

  if (S.source === 'sim') {
    sim.setRoute(route);
    sim.start();
    $('#simPlay').textContent = '⏸ Pausa';
  }
  keepAwake(true);

  loadLimits(route).catch(() => {});
  cams
    .forRoute(route, { crossings: S.crossingAlerts })
    .then((list) => {
      if (app.route !== route) return;
      route.cameras = [...list, ...(testCams ? makeTestCameras(route) : [])].sort((a, b) => a.s - b.s);
      refreshMapCams(true);
      if (cams.status === 'offline' && !app.camsWarned) {
        app.camsWarned = true;
        toast('Fartkameradata kunde inte hämtas just nu (Overpass svarar inte).\nTestkameror finns i simulatorn.');
      }
    })
    .catch(() => {});

  if (!isReroute) voice.speak(`Starta färden. ${route.maneuvers[0]?.pre || ''}`, { interrupt: true });
}

function endNavigation({ keepSim = false } = {}) {
  app.nav = false;
  app.guidance = null;
  app.route = null;
  app.dest = null;
  app.routes = [];
  document.body.classList.remove('navigating');
  $('#search').hidden = false;
  $('#banner').hidden = true;
  $('#then').hidden = true;
  $('#trip').hidden = true;
  $('#routeCard').hidden = true;
  $('#camAlert').hidden = true;
  $('#q').value = '';
  map.setRoutes([]);
  map.setPin('dest', null);
  map.setNavMode(false);
  map.recenter();
  if (!keepSim) sim.clearRoute(); // vid ankomst får simulatorn bromsa in färdigt
  voice.cancel();
  keepAwake(false);
  refreshMapCams(true);
}

function arrive() {
  const t = app.trip;
  voice.speak('Du har anlänt till din destination', { interrupt: true });
  const avg = t.elapsed > 5 ? (t.dist / t.elapsed) * 3.6 : 0;
  const summary = `🏁 Du har anlänt!\n${fmtDist(t.dist)} på ${fmtDur(t.elapsed)} · snitt ${Math.round(avg)} km/h · max ${Math.round(t.max)} km/h`;
  endNavigation({ keepSim: true });
  toast(summary, 9000);
}

async function keepAwake(on) {
  try {
    if (window.naviNative?.keepAwake) return await window.naviNative.keepAwake(on);
    if (on && 'wakeLock' in navigator) app.wakeLock = await navigator.wakeLock.request('screen');
    else if (!on && app.wakeLock) {
      await app.wakeLock.release();
      app.wakeLock = null;
    }
  } catch {
    /* stöds inte / nekades */
  }
}

let lastCamCount = -1;
function refreshMapCams(force = false) {
  if (!force && !app.route && cams.byId.size === lastCamCount) return;
  lastCamCount = cams.byId.size;
  const list = [...cams.byId.values()];
  if (app.route) for (const c of app.route.cameras) if (c.cam.kind === 'test') list.push(c.cam);
  map.setCameras(list.filter((c) => c.kind !== 'crossing' || S.crossingAlerts));
}

// ====================================================================
// Ruttplanering
// ====================================================================

async function planTo(dest, { autoStart = false } = {}) {
  if (!app.fix) {
    toast('Väntar på position… Välj "Simulering" eller tillåt GPS.');
    return;
  }
  voice.unlock();
  app.dest = dest;
  app.routes = [];
  map.setPin('dest', dest);
  const card = $('#routeCard');
  card.hidden = false;
  $('#rcTitle').textContent = `Till ${dest.name}`;
  $('#rcList').innerHTML = '<div class="rc-loading">Beräknar rutt…</div>';
  $('#rcStart').disabled = true;
  try {
    const fix = app.fix;
    const routes = await requestRoutes(
      { from: fix, to: dest, heading: fix.speed > 3 ? fix.heading : null, settings: S },
      undefined,
    );
    if (app.dest !== dest) return;
    app.routes = routes;
    app.selected = 0;
    map.setRoutes(routes, 0);
    map.fitRoutes(routes, {
      top: 130,
      bottom: 250,
      left: window.innerWidth > 800 ? 440 : 40,
      right: window.innerWidth > 800 ? 100 : 40,
    });
    renderRouteCard();
    $('#rcStart').disabled = false;
    if (autoStart) beginNavigation(routes[0]);
  } catch (err) {
    $('#rcList').innerHTML = `<div class="rc-loading">${esc(err.message)}</div>`;
    map.setRoutes([]);
  }
}

function renderRouteCard() {
  $('#rcList').innerHTML = app.routes
    .map((r, i) => {
      const tags = [r.flags.toll ? 'Vägtull' : '', r.flags.ferry ? 'Färja' : ''].filter(Boolean);
      return `<button class="rc-item ${i === app.selected ? 'sel' : ''}" data-i="${i}">
        <b>${fmtDur(r.duration)}</b>
        <span class="sub">${fmtDist(r.distance)}${r.summary ? ` · via ${esc(r.summary)}` : ''}</span>
        ${tags.map((t) => `<span class="tag">${t}</span>`).join('')}
      </button>`;
    })
    .join('');
}

function selectRoute(i) {
  if (!app.routes[i] || app.nav) return;
  app.selected = i;
  map.setRoutes(app.routes, i);
  renderRouteCard();
}

function cancelPlan() {
  app.dest = null;
  app.routes = [];
  $('#routeCard').hidden = true;
  map.setRoutes([]);
  map.setPin('dest', null);
}

// ====================================================================
// Sök
// ====================================================================

let searchCtl = null;
let searchTimer = null;

function renderResults(items, { title = '', empty = 'Inga träffar' } = {}) {
  const box = $('#results');
  box.hidden = false;
  if (!items.length) {
    box.innerHTML = `<div class="empty">${esc(empty)}</div>`;
    return;
  }
  box.innerHTML =
    (title ? `<div class="head">${esc(title)}</div>` : '') +
    items
      .map(
        (p, i) => `<div class="res" role="button" tabindex="0" data-i="${i}">
          <div class="pin">📍</div>
          <div class="t"><b>${esc(p.name)}</b><span>${esc(p.sub || '')}</span></div>
          ${p.dist != null ? `<span class="dist">${fmtDist(p.dist)}</span>` : ''}
          <button class="star ${places.isFavorite(p) ? 'on' : ''}" data-star="${i}" title="Favorit">★</button>
        </div>`,
      )
      .join('');
  box._items = items;
}

function showSaved() {
  const favs = places.favorites();
  const rec = places.recents().filter((r) => !favs.some((f) => Math.abs(f.lat - r.lat) < 1e-4 && Math.abs(f.lon - r.lon) < 1e-4));
  const items = [...favs, ...rec];
  if (!items.length) {
    $('#results').hidden = true;
    return;
  }
  renderResults(items, { title: favs.length ? 'Favoriter & senaste' : 'Senaste' });
}

async function runSearch() {
  const q = $('#q').value.trim();
  if (q.length < 2) return showSaved();
  searchCtl?.abort();
  searchCtl = new AbortController();
  $('#results').hidden = false;
  $('#results').innerHTML = '<div class="empty">Söker…</div>';
  try {
    const items = await searchPlaces(q, { near: app.fix, signal: searchCtl.signal });
    renderResults(items, { empty: 'Inga träffar i Sverige' });
  } catch (err) {
    if (err.name !== 'AbortError') $('#results').innerHTML = `<div class="empty">${esc(err.message)}</div>`;
  }
}

async function runPoi(key) {
  if (!app.fix) return toast('Väntar på position…');
  searchCtl?.abort();
  searchCtl = new AbortController();
  $('#results').hidden = false;
  $('#results').innerHTML = `<div class="empty">Söker ${esc(POI_CATEGORIES[key].label.toLowerCase())} i närheten…</div>`;
  try {
    const items = await findPois(key, app.fix, { signal: searchCtl.signal });
    renderResults(items, { title: `${POI_CATEGORIES[key].label} nära dig`, empty: 'Hittade inget i närheten' });
  } catch (err) {
    if (err.name !== 'AbortError') $('#results').innerHTML = `<div class="empty">Sökningen misslyckades: ${esc(err.message)}</div>`;
  }
}

function selectPlace(p) {
  places.addRecent(p);
  $('#q').value = p.name;
  $('#qClear').hidden = false;
  $('#results').hidden = true;
  $('#q').blur();
  planTo(p);
}

// ====================================================================
// Kontextmeny, toast, inställningar
// ====================================================================

function showContextMenu({ lat, lon, x, y }) {
  const menu = $('#ctx');
  menu.innerHTML = `<div class="coords">${lat.toFixed(5)}, ${lon.toFixed(5)}</div>
    <button data-a="go">🏁 Åk hit</button>
    ${S.source === 'sim' ? '<button data-a="start">📍 Starta härifrån (simulering)</button>' : ''}
    <button data-a="fav">★ Spara som favorit</button>`;
  menu.hidden = false;
  const w = 240;
  menu.style.left = `${clamp(x, 8, window.innerWidth - w - 8)}px`;
  menu.style.top = `${clamp(y, 8, window.innerHeight - 190)}px`;
  menu._pos = { lat, lon };
}

let toastTimer = null;
function toast(msg, ms = 4500) {
  if (!msg) return;
  const el = $('#toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), ms);
}

function applyTheme() {
  const p = app.fix || CONFIG.defaultCenter;
  const night = S.theme === 'night' || (S.theme === 'auto' && isNight(p.lat, p.lon));
  document.body.classList.toggle('night', night);
  map.setNight(night);
}

function applySettings() {
  voice.enabled = S.voice;
  voice.volume = S.volume;
  map.tilt = S.tilt;
  map.northUp = S.northUp;
  $('#bVoice').textContent = S.voice ? '🔊' : '🔇';
  $('#bVoice').classList.toggle('off', !S.voice);
  $('#bTilt').classList.toggle('accent', S.tilt);
  $('#bTilt').textContent = S.tilt ? '3D' : '2D';
  applyTheme();
  store.save(S);
}

// ====================================================================
// Koppla ihop gränssnittet
// ====================================================================

function wireUi() {
  // Sök
  const q = $('#q');
  q.addEventListener('input', () => {
    $('#qClear').hidden = !q.value;
    clearTimeout(searchTimer);
    if (q.value.trim().length >= 3) searchTimer = setTimeout(runSearch, 750);
    else if (!q.value) showSaved();
  });
  q.addEventListener('focus', () => {
    if (!q.value.trim()) showSaved();
  });
  q.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      clearTimeout(searchTimer);
      runSearch();
    } else if (e.key === 'Escape') {
      $('#results').hidden = true;
      q.blur();
    }
  });
  $('#qClear').addEventListener('click', () => {
    q.value = '';
    $('#qClear').hidden = true;
    $('#results').hidden = true;
    cancelPlan();
    q.focus();
  });
  $('#chips').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-poi]');
    if (b) runPoi(b.dataset.poi);
  });
  $('#results').addEventListener('click', (e) => {
    const items = $('#results')._items || [];
    const star = e.target.closest('[data-star]');
    if (star) {
      e.stopPropagation();
      const p = items[+star.dataset.star];
      star.classList.toggle('on', places.toggleFavorite(p));
      return;
    }
    const row = e.target.closest('.res');
    if (row) selectPlace(items[+row.dataset.i]);
  });
  document.addEventListener('pointerdown', (e) => {
    if (!$('#search').contains(e.target)) $('#results').hidden = true;
    if (!$('#ctx').contains(e.target)) $('#ctx').hidden = true;
  });

  // Ruttkort
  $('#rcList').addEventListener('click', (e) => {
    const b = e.target.closest('.rc-item');
    if (b) selectRoute(+b.dataset.i);
  });
  $('#rcStart').addEventListener('click', () => app.routes[app.selected] && beginNavigation(app.routes[app.selected]));
  $('#rcCancel').addEventListener('click', () => {
    cancelPlan();
    $('#q').value = '';
    $('#qClear').hidden = true;
  });
  $('#tEnd').addEventListener('click', () => endNavigation());

  // Kontextmeny
  $('#ctx').addEventListener('click', async (e) => {
    const a = e.target.closest('button')?.dataset.a;
    if (!a) return;
    const pos = $('#ctx')._pos;
    $('#ctx').hidden = true;
    if (a === 'start') {
      if (app.nav) endNavigation();
      cancelPlan();
      map.resetTrack();
      sim.setPosition(pos.lat, pos.lon, 0);
      map.recenter();
      return;
    }
    const place = await reverseGeocode(pos.lat, pos.lon);
    if (a === 'go') {
      if (app.nav) endNavigation();
      selectPlace(place);
    } else if (a === 'fav') {
      const on = places.toggleFavorite(place);
      toast(on ? `★ ${place.name} sparad som favorit` : `${place.name} borttagen från favoriter`);
    }
  });

  // Kartkontroller
  $('#bRecenter').addEventListener('click', () => map.recenter());
  $('#bZoomIn').addEventListener('click', () => map.zoomBy(0.6));
  $('#bZoomOut').addEventListener('click', () => map.zoomBy(-0.6));
  $('#bTilt').addEventListener('click', () => {
    S.tilt = !S.tilt;
    applySettings();
  });
  $('#bTheme').addEventListener('click', () => {
    const order = ['auto', 'day', 'night'];
    S.theme = order[(order.indexOf(S.theme) + 1) % 3];
    applySettings();
    toast({ auto: 'Tema: automatiskt (solen)', day: 'Tema: dag', night: 'Tema: natt' }[S.theme], 1800);
  });
  $('#bVoice').addEventListener('click', () => {
    S.voice = !S.voice;
    voice.unlock();
    applySettings();
    if (S.voice) {
      voice.beep('ping');
      voice.speak('Röstguidning på');
      if (!voice.hasSwedishVoice) toast('Ingen svensk röst hittades i systemet – ljudsignaler används, men tal kan låta annorlunda.');
    }
  });

  // Simulator
  document.querySelectorAll('#srcSeg button').forEach((b) =>
    b.addEventListener('click', () => {
      // USB-GPS kan väljas igen för att byta port.
      if (b.dataset.src !== S.source || b.dataset.src === 'serial') setSource(b.dataset.src);
    }),
  );
  $('#demoBtn').addEventListener('click', async () => {
    voice.unlock();
    if (S.source !== 'sim') setSource('sim');
    if (app.nav) endNavigation();
    cancelPlan();
    const d = CONFIG.demo;
    map.resetTrack();
    sim.setPosition(d.from.lat, d.from.lon, 156);
    await new Promise((r) => setTimeout(r, 60)); // låt första fixen registreras
    $('#q').value = d.to.name;
    $('#qClear').hidden = false;
    planTo({ ...d.to, sub: 'Demoresa' }, { autoStart: true });
  });
  $('#simPlay').addEventListener('click', () => {
    if (sim.running) {
      sim.stop();
      $('#simPlay').textContent = '▶ Fortsätt';
    } else {
      sim.start();
      $('#simPlay').textContent = '⏸ Pausa';
    }
  });
  $('#warpSeg').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-warp]');
    if (!b) return;
    sim.warp = +b.dataset.warp;
    document.querySelectorAll('#warpSeg button').forEach((x) => x.classList.toggle('on', x === b));
  });
  $('#biasRange').addEventListener('input', (e) => {
    sim.bias = +e.target.value;
    $('#biasOut').textContent = sim.bias === 0 ? '±0 km/h' : `${sim.bias > 0 ? '+' : ''}${sim.bias} km/h`;
  });
  $('#simNoise').addEventListener('change', (e) => (sim.noise = e.target.checked));
  $('#simDetour').addEventListener('click', () => {
    if (!app.nav) return toast('Starta en rutt först.');
    sim.detour();
    toast('Bilen kör nu rakt fram – appen ska räkna om rutten.');
  });
  $('#simCollapse').addEventListener('click', () => {
    const c = $('#sim').classList.toggle('collapsed');
    $('#simCollapse').textContent = c ? '+' : '–';
  });

  // Inställningar
  const dlg = $('#settings');
  const bind = (id, key, kind = 'check') => {
    const el = $(id);
    if (kind === 'check') el.checked = !!S[key];
    else el.value = String(S[key]);
    el.addEventListener('change', () => {
      S[key] = kind === 'check' ? el.checked : kind === 'num' ? Number(el.value) : el.value;
      applySettings();
      if (key === 'crossingAlerts') refreshMapCams(true);
    });
  };
  bind('#sVoice', 'voice');
  bind('#sVolume', 'volume', 'num');
  bind('#sCamera', 'cameraAlerts');
  bind('#sCrossing', 'crossingAlerts');
  bind('#sTol', 'overspeedTol', 'num');
  bind('#sBaud', 'baud', 'num');
  bind('#sHighways', 'avoidHighways');
  bind('#sTolls', 'avoidTolls');
  bind('#sFerries', 'avoidFerries');
  bind('#sTheme', 'theme', 'str');
  bind('#sTilt', 'tilt');
  bind('#sNorth', 'northUp');
  bind('#sRefollow', 'autoRefollow');
  $('#bSettings').addEventListener('click', () => dlg.showModal());
}

// ====================================================================
// Start
// ====================================================================

async function boot() {
  try {
    await map.init(CONFIG.defaultCenter);
  } catch (err) {
    toast(`Kartan kunde inte startas: ${err.message}`, 10000);
    console.error(err);
    return;
  }
  // Första start: telefon och skrivbordsappen använder riktig GPS, vanlig webbläsare på dator börjar i testläge.
  if (!S.source || S.source === 'serial') {
    const phone = matchMedia('(pointer: coarse) and (hover: none)').matches; // telefon/surfplatta utan mus
    S.source = window.naviNative || phone ? 'gps' : 'sim';
  }
  $('#srcSerial').hidden = !('serial' in navigator);
  wireUi(); // först nu, så att inget klickas innan kartan är redo
  document.body.classList.remove('loading');
  applySettings();
  if (window.innerWidth < 760) {
    $('#sim').classList.add('collapsed'); // små skärmar: börja ihopfälld
    $('#simCollapse').textContent = '+';
  }
  setInterval(applyTheme, 60000);
  setSource(S.source);
  registerServiceWorker();
  window.addEventListener('beforeunload', () => keepAwake(false));
  // Skärmlåset släpps när fliken göms – ta det igen när appen visas.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && app.nav) keepAwake(true);
  });
  // Hjälp vid felsökning i konsolen.
  window.navi = { app, map, sim, cams, voice };
}

// PWA: gör appen installerbar och startbar utan nät (inte i skrivbordsappen, inte vid lokal utveckling).
function registerServiceWorker() {
  const dev = ['localhost', '127.0.0.1'].includes(location.hostname) && !location.search.includes('pwa');
  if (!('serviceWorker' in navigator) || !location.protocol.startsWith('http') || dev) return;
  navigator.serviceWorker.register('sw.js').catch((err) => console.warn('Service worker kunde inte registreras:', err));
}

boot();
