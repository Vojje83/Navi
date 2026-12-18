// GPS-simulator: kör längs en beräknad rutt med realistisk hastighetsprofil
// (följer hastighetsgränser, bromsar för kurvor och svängar, stannar vid målet)
// och skickar ut "GPS-fix" precis som en riktig mottagare.

import { bearing, clamp, destination, normDeg, rad } from './geo.js';

const A_ACC = 1.8; // m/s²
const A_DEC = 3.0;
const A_BRAKE = 2.2; // planerad inbromsning inför kurvor
const A_LAT = 2.2; // max sidoacceleration i kurvor
const TICK_MS = 250;

export class Simulator {
  constructor(onFix) {
    this.onFix = onFix;
    this.route = null;
    this.pos = { lat: 0, lon: 0, heading: 0 };
    this.s = 0;
    this.v = 0;
    this.running = false;
    this.warp = 1;
    this.bias = 0; // km/h över/under skyltad gräns
    this.noise = false;
    this.free = null; // {heading} när bilen kör rakt fram (avvikelse)
    this.timer = null;
    this.lastTick = 0;
    this.profile = null;
    this.onArrive = null;
    this.enabled = false; // skickar bara positioner när simulering är vald som källa
  }

  /** Stäng av simulatorn helt (när riktig GPS används). Inga positioner skickas längre. */
  disable() {
    this.stop();
    this.route = null;
    this.free = null;
    this.v = 0;
    this.enabled = false;
  }

  setPosition(lat, lon, heading = 0) {
    this.enabled = true;
    this.pos = { lat, lon, heading };
    this.route = null;
    this.free = null;
    this.s = 0;
    this.v = 0;
    this._emit();
  }

  /** Börja följa en (ny) rutt från dess startpunkt. Behåller aktuell fart. */
  setRoute(route) {
    this.route = route;
    this.free = null;
    this.s = 0;
    this._buildProfile();
    const p = route.path.pointAt(0);
    this.pos = { lat: p.lat, lon: p.lon, heading: route.path.bearingAt(0) };
  }

  clearRoute() {
    this.route = null;
    this.free = null;
    this.stop();
    this.v = 0;
    this._emit(); // visa 0 km/h direkt
  }

  _buildProfile() {
    const path = this.route.path;
    const n = path.pts.length;
    const v = new Float64Array(n).fill(40);
    // Kurvbegränsning: v = sqrt(a_lat / krökning).
    for (let i = 1; i < n - 1; i++) {
      const a = path.pts[i - 1];
      const b = path.pts[i];
      const c = path.pts[i + 1];
      const l1 = path.cum[i] - path.cum[i - 1];
      const l2 = path.cum[i + 1] - path.cum[i];
      if (l1 < 0.5 || l2 < 0.5) continue;
      let dth = Math.abs(bearing(a[0], a[1], b[0], b[1]) - bearing(b[0], b[1], c[0], c[1]));
      if (dth > 180) dth = 360 - dth;
      if (dth < 3) continue;
      const kappa = rad(dth) / ((l1 + l2) / 2);
      v[i] = Math.min(v[i], Math.max(2.5, Math.sqrt(A_LAT / kappa)));
    }
    v[n - 1] = 0;
    // Bakåtpass: hinn bromsa i tid.
    for (let i = n - 2; i >= 0; i--) {
      const ds = path.cum[i + 1] - path.cum[i];
      v[i] = Math.min(v[i], Math.sqrt(v[i + 1] * v[i + 1] + 2 * A_BRAKE * ds));
    }
    this.profile = v;
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.lastTick = performance.now();
    this.timer = setInterval(() => this._tick(), TICK_MS);
  }

  stop() {
    this.running = false;
    clearInterval(this.timer);
    this.timer = null;
  }

  /** Kör rakt fram (som om man missade en sväng) tills en ny rutt sätts. */
  detour() {
    if (!this.route) return;
    // Sväng 90° bort från rutten så att avvikelsen blir tydlig.
    this.free = { heading: normDeg(this.pos.heading + 90) };
    this.route = null;
  }

  _targetSpeed() {
    if (!this.route) return this.free ? Math.max(this.v, 8) : 0;
    const path = this.route.path;
    const i = path.segAt(this.s);
    const a = this.profile[i];
    const b = this.profile[i + 1];
    const seg = path.cum[i + 1] - path.cum[i];
    const t = seg > 0 ? (this.s - path.cum[i]) / seg : 0;
    const curveBrake = a + (b - a) * clamp(t, 0, 1); // kurvor + inbromsning inför dem + stopp i mål
    const wanted = Math.max(2, this.route.simKmhAt(this.s) / 3.6 + this.bias / 3.6);
    return Math.min(curveBrake, wanted);
  }

  _tick() {
    const now = performance.now();
    let dt = ((now - this.lastTick) / 1000) * this.warp;
    this.lastTick = now;
    // Dela upp i delsteg så att fysiken är stabil även vid hög tidsacceleration.
    while (dt > 0) {
      const h = Math.min(dt, 0.25);
      dt -= h;
      this._step(h);
    }
    this._emit();
    if (this.route && this.s >= this.route.path.length - 0.5 && this.v < 0.3) {
      this.stop();
      this.onArrive?.();
    }
  }

  _step(h) {
    const target = this._targetSpeed();
    const dv = target - this.v;
    this.v += clamp(dv, -A_DEC * h, A_ACC * h);
    if (this.v < 0) this.v = 0;
    const ds = this.v * h;
    if (this.route) {
      this.s = Math.min(this.route.path.length, this.s + ds);
      const p = this.route.path.pointAt(this.s);
      this.pos = { lat: p.lat, lon: p.lon, heading: this.route.path.bearingAt(this.s) };
    } else if (this.free) {
      const [lat, lon] = destination(this.pos.lat, this.pos.lon, this.free.heading, ds);
      this.pos = { lat, lon, heading: this.free.heading };
    }
  }

  _emit() {
    if (!this.enabled) return;
    let { lat, lon } = this.pos;
    if (this.noise) {
      const g = () => (Math.random() + Math.random() + Math.random() - 1.5) * 2.4;
      [lat, lon] = destination(lat, lon, Math.random() * 360, Math.abs(g()) * 2.2);
    }
    this.onFix({
      lat,
      lon,
      speed: this.v,
      heading: this.pos.heading,
      accuracy: this.noise ? 6 : 3,
      ts: Date.now(),
      source: 'sim',
    });
  }
}
