// Tolk för NMEA 0183 (det textformat som USB-GPS-mottagare skickar).
// Vi använder RMC (position, fart, kurs) och GGA (antal satelliter, noggrannhet).

const KNOT = 0.514444; // m/s per knop

export function checksumOk(line) {
  const m = /^\$(.*)\*([0-9A-Fa-f]{2})$/.exec(line);
  if (!m) return false;
  let c = 0;
  for (let i = 0; i < m[1].length; i++) c ^= m[1].charCodeAt(i);
  return c === parseInt(m[2], 16);
}

/** "ddmm.mmmm" + N/S/E/W -> decimalgrader. */
export function toDegrees(value, hemi) {
  const dot = value.indexOf('.');
  const degLen = (dot < 0 ? value.length : dot) - 2;
  if (degLen < 1) return NaN;
  const deg = parseInt(value.slice(0, degLen), 10) + parseFloat(value.slice(degLen)) / 60;
  return hemi === 'S' || hemi === 'W' ? -deg : deg;
}

export class NmeaParser {
  constructor() {
    this.sats = null;
    this.hdop = null;
  }

  /**
   * Mata in en rad. Returnerar
   *  - { type: 'fix', lat, lon, speed, course, accuracy, sats }  när en giltig position finns
   *  - { type: 'nofix', sats }                                    när mottagaren saknar position
   *  - null                                                       för övriga rader
   */
  feed(raw) {
    const line = raw.trim();
    if (!checksumOk(line)) return null;
    const f = line.slice(1, line.indexOf('*')).split(',');
    const id = f[0].slice(-3);
    if (id === 'GGA') {
      this.sats = parseInt(f[7], 10);
      if (Number.isNaN(this.sats)) this.sats = null;
      const h = parseFloat(f[8]);
      this.hdop = Number.isFinite(h) ? h : null;
      return null;
    }
    if (id === 'RMC') {
      if (f[2] !== 'A') return { type: 'nofix', sats: this.sats };
      const lat = toDegrees(f[3], f[4]);
      const lon = toDegrees(f[5], f[6]);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
      const course = f[8] === '' || f[8] === undefined ? null : parseFloat(f[8]);
      return {
        type: 'fix',
        lat,
        lon,
        speed: (parseFloat(f[7]) || 0) * KNOT,
        course: Number.isFinite(course) ? course : null,
        accuracy: this.hdop ? Math.max(3, this.hdop * 5) : 10,
        sats: this.sats,
      };
    }
    return null;
  }
}
