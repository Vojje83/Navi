// Geografiska hjälpfunktioner: avstånd, kurs och en "Path"-klass för att
// projicera positioner på en rutt (polylinje).

const R = 6371008.8; // jordradie i meter
const M_PER_DEG = 111195; // meter per breddgrad

export const rad = (d) => (d * Math.PI) / 180;
export const deg = (r) => (r * 180) / Math.PI;
export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const normDeg = (a) => ((a % 360) + 360) % 360;

/** Minsta vinkelskillnad 0..180 grader. */
export function angleDiff(a, b) {
  return Math.abs(((((a - b) % 360) + 540) % 360) - 180);
}

/** Interpolera vinkel längs kortaste vägen. */
export function lerpAngle(a, b, t) {
  const d = ((((b - a) % 360) + 540) % 360) - 180;
  return normDeg(a + d * t);
}

export function haversine(lat1, lon1, lat2, lon2) {
  const dLat = rad(lat2 - lat1);
  const dLon = rad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function bearing(lat1, lon1, lat2, lon2) {
  const p1 = rad(lat1);
  const p2 = rad(lat2);
  const dl = rad(lon2 - lon1);
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return normDeg(deg(Math.atan2(y, x)));
}

export function destination(lat, lon, brg, dist) {
  const d = dist / R;
  const b = rad(brg);
  const p1 = rad(lat);
  const l1 = rad(lon);
  const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(b));
  const l2 =
    l1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
  return [deg(p2), ((deg(l2) + 540) % 360) - 180];
}

/** Snabb (equirektangulär) avståndsberäkning, bra för korta sträckor. */
export function fastDist(lat1, lon1, lat2, lon2) {
  const kx = M_PER_DEG * Math.cos(rad((lat1 + lat2) / 2));
  const dx = (lon2 - lon1) * kx;
  const dy = (lat2 - lat1) * M_PER_DEG;
  return Math.hypot(dx, dy);
}

/** Dekoda Valhalla/Google "encoded polyline" (precision 6 som standard). */
export function decodePolyline(str, precision = 6) {
  const f = 10 ** precision;
  const out = [];
  let i = 0;
  let lat = 0;
  let lon = 0;
  while (i < str.length) {
    let b;
    let shift = 0;
    let res = 0;
    do {
      b = str.charCodeAt(i++) - 63;
      res |= (b & 31) << shift;
      shift += 5;
    } while (b >= 32);
    lat += res & 1 ? ~(res >> 1) : res >> 1;
    shift = 0;
    res = 0;
    do {
      b = str.charCodeAt(i++) - 63;
      res |= (b & 31) << shift;
      shift += 5;
    } while (b >= 32);
    lon += res & 1 ? ~(res >> 1) : res >> 1;
    out.push([lat / f, lon / f]);
  }
  return out;
}

/** En polylinje med kumulativa avstånd och projicering av punkter. */
export class Path {
  /** @param {Array<[number, number]>} pts [[lat, lon], ...] */
  constructor(pts) {
    this.pts = pts;
    const n = pts.length;
    this.cum = new Float64Array(n);
    for (let i = 1; i < n; i++) {
      this.cum[i] = this.cum[i - 1] + fastDist(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]);
    }
    this.length = n ? this.cum[n - 1] : 0;
  }

  /** Index för segmentet som innehåller sträckan s. */
  segAt(s) {
    const n = this.pts.length;
    if (n < 2) return 0;
    let lo = 0;
    let hi = n - 2;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.cum[mid] <= s) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  pointAt(s) {
    const n = this.pts.length;
    if (n === 1) return { lat: this.pts[0][0], lon: this.pts[0][1], idx: 0 };
    s = clamp(s, 0, this.length);
    const i = this.segAt(s);
    const a = this.pts[i];
    const b = this.pts[i + 1];
    const segLen = this.cum[i + 1] - this.cum[i];
    const t = segLen > 0 ? (s - this.cum[i]) / segLen : 0;
    return { lat: a[0] + (b[0] - a[0]) * t, lon: a[1] + (b[1] - a[1]) * t, idx: i };
  }

  /** Färdriktning vid s (tittar lite framåt för att jämna ut små segment). */
  bearingAt(s, look = 12) {
    const p0 = this.pointAt(s);
    const p1 = this.pointAt(Math.min(this.length, s + look));
    if (p1.lat !== p0.lat || p1.lon !== p0.lon) return bearing(p0.lat, p0.lon, p1.lat, p1.lon);
    // Vid rutten slut: titta bakåt i stället.
    const p2 = this.pointAt(Math.max(0, s - look));
    if (p2.lat === p0.lat && p2.lon === p0.lon) return 0;
    return bearing(p2.lat, p2.lon, p0.lat, p0.lon);
  }

  _scan(lat, lon, i0, i1) {
    const ky = M_PER_DEG;
    const kx = M_PER_DEG * Math.cos(rad(lat));
    let best = null;
    for (let i = i0; i <= i1; i++) {
      const a = this.pts[i];
      const b = this.pts[i + 1];
      const ax = (a[1] - lon) * kx;
      const ay = (a[0] - lat) * ky;
      const dx = (b[1] - a[1]) * kx;
      const dy = (b[0] - a[0]) * ky;
      const len2 = dx * dx + dy * dy;
      const t = len2 > 0 ? clamp(-(ax * dx + ay * dy) / len2, 0, 1) : 0;
      const px = ax + t * dx;
      const py = ay + t * dy;
      const d = Math.hypot(px, py);
      if (!best || d < best.dist) {
        best = { dist: d, idx: i, s: this.cum[i] + t * (this.cum[i + 1] - this.cum[i]) };
      }
    }
    return best;
  }

  /**
   * Hitta närmaste punkt på rutten.
   * @param {number|null} hint senast kända sträcka – begränsar sökningen (snabbare, undviker hopp)
   */
  locate(lat, lon, hint = null, back = 80, fwd = 1500) {
    const n = this.pts.length;
    if (n < 2) return { dist: 0, idx: 0, s: 0 };
    if (hint == null) return this._scan(lat, lon, 0, n - 2);
    const i0 = this.segAt(Math.max(0, hint - back));
    const i1 = this.segAt(Math.min(this.length, hint + fwd));
    const local = this._scan(lat, lon, i0, i1);
    if (local && local.dist <= 60) return local;
    const global = this._scan(lat, lon, 0, n - 2);
    return global && (!local || global.dist + 25 < local.dist) ? global : local;
  }
}
