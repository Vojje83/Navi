// Positionskällor för riktig GPS:
//  - BrowserGps: webbläsarens Geolocation API
//  - NativeGps:  Windows plats-tjänst via skrivbordsappen (Electron)
//  - SerialGps:  USB-GPS / Bluetooth-GPS som skickar NMEA över en serieport (Web Serial)

import { bearing, fastDist } from './geo.js';
import { NmeaParser } from './nmea.js';

/** Räknar ut fart och kurs från förflyttningen om enheten inte levererar dem. */
class FixBuilder {
  constructor() {
    this.prev = null;
  }

  reset() {
    this.prev = null;
  }

  build({ lat, lon, accuracy, speed, heading, ts }) {
    if (this.prev) {
      const dt = (ts - this.prev.ts) / 1000;
      const dist = fastDist(this.prev.lat, this.prev.lon, lat, lon);
      if (dt > 0.2) {
        if (speed == null || Number.isNaN(speed)) speed = dist / dt;
        if ((heading == null || Number.isNaN(heading)) && dist > 4) {
          heading = bearing(this.prev.lat, this.prev.lon, lat, lon);
        }
      }
    }
    this.prev = { lat, lon, ts };
    return {
      lat,
      lon,
      speed: speed ?? 0,
      heading: heading == null || Number.isNaN(heading) ? null : heading,
      accuracy,
      ts: Date.now(),
      source: 'gps',
    };
  }
}

export class BrowserGps {
  /**
   * @param {(fix:object)=>void} onFix
   * @param {(status:{state:string, message?:string, accuracy?:number})=>void} onStatus
   */
  constructor(onFix, onStatus) {
    this.onFix = onFix;
    this.onStatus = onStatus;
    this.watchId = null;
    this.builder = new FixBuilder();
    this.label = 'GPS';
  }

  get supported() {
    return 'geolocation' in navigator;
  }

  start() {
    if (!this.supported) {
      this.onStatus({ state: 'error', message: 'Enheten saknar stöd för positionering.' });
      return;
    }
    this.onStatus({ state: 'searching' });
    this.watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const c = pos.coords;
        this.onStatus({ state: 'ok', accuracy: c.accuracy });
        this.onFix(
          this.builder.build({
            lat: c.latitude,
            lon: c.longitude,
            accuracy: c.accuracy,
            speed: c.speed,
            heading: c.heading,
            ts: pos.timestamp || Date.now(),
          }),
        );
      },
      (err) => {
        const denied = err.code === 1;
        this.onStatus({
          state: denied ? 'denied' : 'error',
          message: denied
            ? 'Platsåtkomst nekades. Tillåt plats för sidan/appen i inställningarna.'
            : 'Ingen GPS-signal just nu.',
        });
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 },
    );
  }

  stop() {
    if (this.watchId != null) navigator.geolocation.clearWatch(this.watchId);
    this.watchId = null;
    this.builder.reset();
  }
}

/** Windows plats-tjänst (kräver skrivbordsappen). Använder en GPS-mottagare om Windows har en, annars Wi-Fi. */
export class NativeGps {
  constructor(onFix, onStatus) {
    this.onFix = onFix;
    this.onStatus = onStatus;
    this.builder = new FixBuilder();
    this.offs = [];
    this.lastStatus = null;
    this.label = 'GPS';
  }

  start() {
    const native = window.naviNative;
    this.builder.reset();
    this.lastStatus = null;
    this._status('searching');
    this.offs = [
      native.onLocation((d) => {
        this.lastStatus = 'ok';
        this.onStatus({ state: 'ok', accuracy: d.accuracy ?? 50 });
        this.onFix(
          this.builder.build({
            lat: d.lat,
            lon: d.lon,
            accuracy: d.accuracy ?? 50,
            speed: d.speed,
            heading: d.course,
            ts: d.ts || Date.now(),
          }),
        );
      }),
      native.onLocationStatus((s) => this._status(s.status, s.message)),
    ];
    native.startLocation();
  }

  _status(code, message) {
    if (code === this.lastStatus) return; // PowerShell upprepar statusen – visa bara ändringar
    this.lastStatus = code;
    const msgs = {
      denied:
        'Windows nekar platsåtkomst. Slå på: Inställningar → Sekretess och säkerhet → Plats → "Låt skrivbordsappar komma åt din plats".',
      disabled: 'Platstjänster är avstängda i Windows (Inställningar → Sekretess och säkerhet → Plats).',
      unsupported: 'Windows plats-tjänst finns bara i Windows. Använd USB-GPS eller testläget.',
      error: message || 'Kunde inte läsa platsen.',
    };
    if (code === 'searching') this.onStatus({ state: 'searching' });
    else this.onStatus({ state: code === 'denied' ? 'denied' : 'error', message: msgs[code] || msgs.error });
  }

  stop() {
    this.offs.forEach((off) => off());
    this.offs = [];
    window.naviNative?.stopLocation();
  }
}

/** USB-/Bluetooth-GPS med NMEA över serieport. Läser satellitdata direkt från mottagaren. */
export class SerialGps {
  constructor(onFix, onStatus) {
    this.onFix = onFix;
    this.onStatus = onStatus;
    this.parser = new NmeaParser();
    this.builder = new FixBuilder();
    this.port = null;
    this.reader = null;
    this.running = false;
    this.label = 'USB-GPS';
    this.watchdog = null;
    this.lastFixAt = 0;
  }

  get supported() {
    return 'serial' in navigator;
  }

  /** Visar portväljaren (måste anropas från ett klick). Kastar fel om användaren avbryter. */
  async start(baudRate = 9600) {
    await this.stop();
    this.onStatus({ state: 'searching' });
    const port = await navigator.serial.requestPort();
    await port.open({ baudRate });
    this.port = port;
    this.running = true;
    this.builder.reset();
    this.lastFixAt = 0;
    this.watchdog = setInterval(() => {
      if (this.running && Date.now() - this.lastFixAt > 5000) this.onStatus({ state: 'searching', sats: this.parser.sats });
    }, 2000);
    this._readLoop();
  }

  async _readLoop() {
    const decoder = new TextDecoder();
    let buf = '';
    while (this.running && this.port?.readable) {
      this.reader = this.port.readable.getReader();
      try {
        for (;;) {
          const { value, done } = await this.reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          let i;
          while ((i = buf.indexOf('\n')) >= 0) {
            this._line(buf.slice(0, i));
            buf = buf.slice(i + 1);
          }
          if (buf.length > 4000) buf = '';
        }
      } catch (err) {
        if (this.running) this.onStatus({ state: 'error', message: `GPS-porten avbröts: ${err.message}` });
        break;
      } finally {
        this.reader.releaseLock();
      }
    }
  }

  _line(line) {
    const r = this.parser.feed(line);
    if (!r) return;
    if (r.type === 'nofix') {
      this.onStatus({ state: 'searching', sats: r.sats });
      return;
    }
    this.lastFixAt = Date.now();
    this.onStatus({ state: 'ok', accuracy: r.accuracy, sats: r.sats });
    this.onFix(
      this.builder.build({
        lat: r.lat,
        lon: r.lon,
        accuracy: r.accuracy,
        speed: r.speed,
        heading: r.speed > 1 ? r.course : null,
        ts: Date.now(),
      }),
    );
  }

  async stop() {
    this.running = false;
    clearInterval(this.watchdog);
    try {
      await this.reader?.cancel();
    } catch {
      /* redan stängd */
    }
    await new Promise((r) => setTimeout(r, 60));
    try {
      await this.port?.close();
    } catch {
      /* redan stängd */
    }
    this.port = null;
    this.reader = null;
  }
}
