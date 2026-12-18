// Vägledningsmotorn: tar emot positioner och räknar ut var på rutten man är,
// nästa manöver, återstående sträcka/tid, hastighetsgräns, kameror framåt och avvikelse från rutten.

import { CONFIG } from './config.js';

export class Guidance {
  /** @param {import('./routing.js').Route} route */
  constructor(route) {
    this.route = route;
    this.hint = null; // senast kända sträcka längs rutten
    this.offSince = null;
    this.arrived = false;
  }

  /**
   * @param {{lat:number, lon:number, speed:number, accuracy?:number, ts:number}} fix  (speed i m/s)
   */
  update(fix) {
    const route = this.route;
    const path = route.path;
    const loc = path.locate(fix.lat, fix.lon, this.hint, 80, Math.max(500, (fix.speed || 0) * 10));
    const tol = Math.max(CONFIG.offRouteMeters, (fix.accuracy || 0) * 1.3);
    const off = loc.dist > tol;
    if (off) {
      if (this.offSince == null) this.offSince = fix.ts;
    } else {
      this.offSince = null;
      this.hint = loc.s;
    }
    const offRoute = off && fix.ts - this.offSince >= 2500;

    const s = this.hint ?? loc.s;
    const remainingDist = Math.max(0, path.length - s);
    const idx = route.maneuverIndexAt(s);
    const next = route.maneuvers[idx + 1] || null;
    const then = route.maneuvers[idx + 2] || null;

    if (remainingDist <= CONFIG.arriveMeters || (remainingDist < 60 && (fix.speed || 0) < 1.5)) this.arrived = true;

    const cams = route.cameras
      .filter((c) => c.s - s > -15 && c.s - s < CONFIG.cameraLookahead)
      .slice(0, 4)
      .map((c) => ({ cam: c.cam, dist: Math.max(0, c.s - s) }));

    return {
      s,
      crossTrack: loc.dist,
      offRoute,
      arrived: this.arrived,
      maneuverIndex: idx,
      current: route.maneuvers[idx],
      next,
      nextDist: next ? Math.max(0, next.s - s) : remainingDist,
      then,
      thenDist: then ? Math.max(0, then.s - s) : null,
      remainingDist,
      remainingTime: Math.max(0, route.totalTime - route.timeAt(s)),
      limit: route.limitAt(s),
      cameras: cams,
      progress: route.distance ? s / path.length : 0,
    };
  }
}
