// Ruttberäkning via Valhalla (öppen källkod, OpenStreetMap-data).
// Ger svenska körinstruktioner. Hastighetsgränser hämtas efteråt med trace_attributes.

import { CONFIG } from './config.js';
import { Path, decodePolyline } from './geo.js';

/** Standardfart (km/h) per vägklass – används av simulatorn när gräns saknas. */
export const CLASS_DEFAULT_KMH = {
  motorway: 110,
  trunk: 90,
  primary: 70,
  secondary: 60,
  tertiary: 50,
  unclassified: 50,
  residential: 40,
  service_other: 30,
};

export class Route {
  constructor({ points, maneuvers, distance, duration, flags, summary }) {
    this.points = points;
    this.path = new Path(points);
    this.maneuvers = maneuvers;
    this.distance = this.path.length || distance;
    this.duration = duration;
    this.flags = flags;
    this.summary = summary;
    this.limits = []; // [{from, to, kmh, cls}] sorted by distance along route
    this.limitsReady = false;
    this.cameras = []; // [{cam, s}] påverkande kameror längs rutten

    // Kumulativ tid per manöver för ETA-beräkning.
    let t = 0;
    for (const m of maneuvers) {
      m.t0 = t;
      t += m.time;
    }
    this.totalTime = t || duration;
  }

  /** Sträcka i meter från start där manöver i inträffar. */
  maneuverIndexAt(s) {
    const ms = this.maneuvers;
    let lo = 0;
    let hi = ms.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (ms[mid].s <= s) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  /** Återstående-tid-hjälpare: tid (s) från start till sträckan s. */
  timeAt(s) {
    const i = this.maneuverIndexAt(s);
    const m = this.maneuvers[i];
    const next = this.maneuvers[i + 1];
    const end = next ? next.s : this.path.length;
    const span = Math.max(1, end - m.s);
    return m.t0 + Math.min(1, Math.max(0, (s - m.s) / span)) * m.time;
  }

  limitSegmentAt(s) {
    const L = this.limits;
    if (!L.length) return null;
    let lo = 0;
    let hi = L.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (L[mid].from <= s) lo = mid;
      else hi = mid - 1;
    }
    return L[lo].from <= s + 1 && s <= L[lo].to + 1 ? L[lo] : null;
  }

  limitAt(s) {
    const seg = this.limitSegmentAt(s);
    return seg && seg.kmh ? seg.kmh : null;
  }

  /** Fart (km/h) att köra i simulatorn: skyltad gräns, annars schablon för vägklassen. */
  simKmhAt(s) {
    const seg = this.limitSegmentAt(s);
    if (seg?.kmh) return seg.kmh;
    return CLASS_DEFAULT_KMH[seg?.cls] ?? 50;
  }
}

async function post(path, body, signal) {
  const res = await fetch(CONFIG.valhalla + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) {
    let msg = `${res.status}`;
    try {
      const j = await res.json();
      msg = j.error || j.status_message || msg;
    } catch {
      /* ignore */
    }
    throw new Error(`Ruttjänsten svarade: ${msg}`);
  }
  return res.json();
}

function buildRoute(trip) {
  const leg = trip.legs[0];
  const points = decodePolyline(leg.shape, 6);
  const path = new Path(points);
  const maneuvers = leg.maneuvers.map((m) => ({
    type: m.type,
    text: m.instruction,
    pre: m.verbal_pre_transition_instruction || m.instruction,
    alert: m.verbal_transition_alert_instruction || '',
    post: m.verbal_post_transition_instruction || '',
    street: m.street_names?.[0] || null,
    toward: (m.sign?.exit_toward_elements || []).map((e) => e.text).slice(0, 2).join(' / ') || null,
    exitNo: (m.sign?.exit_number_elements || []).map((e) => e.text)[0] || null,
    roundaboutExit: m.roundabout_exit_count ?? null,
    s: path.cum[Math.min(m.begin_shape_index, points.length - 1)],
    length: m.length * 1000,
    time: m.time,
  }));

  // "Via"-text: vägen man kör längst på.
  const byName = new Map();
  for (const m of maneuvers) {
    if (m.street) byName.set(m.street, (byName.get(m.street) || 0) + m.length);
  }
  const via = [...byName.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || '';

  return new Route({
    points,
    maneuvers,
    distance: trip.summary.length * 1000,
    duration: trip.summary.time,
    flags: {
      toll: !!trip.summary.has_toll,
      highway: !!trip.summary.has_highway,
      ferry: !!trip.summary.has_ferry,
    },
    summary: via,
  });
}

/**
 * Beräkna en eller flera rutter.
 * @param {{from:{lat,lon}, to:{lat,lon}, heading?:number|null, settings:object}} q
 */
export async function requestRoutes({ from, to, heading = null, settings }, signal) {
  const start = { lat: from.lat, lon: from.lon, type: 'break' };
  if (heading != null) {
    start.heading = Math.round(heading);
    start.heading_tolerance = 60;
  }
  const body = {
    locations: [start, { lat: to.lat, lon: to.lon, type: 'break' }],
    costing: 'auto',
    costing_options: {
      auto: {
        use_highways: settings.avoidHighways ? 0 : 1,
        use_tolls: settings.avoidTolls ? 0 : 0.5,
        use_ferry: settings.avoidFerries ? 0 : 0.5,
      },
    },
    directions_options: { language: 'sv-SE', units: 'kilometers' },
    alternates: 2,
  };
  const data = await post('/route', body, signal);
  const trips = [data.trip, ...(data.alternates || []).map((a) => a.trip)].filter(Boolean);
  const routes = trips.map(buildRoute);
  // Snabbast först.
  routes.sort((a, b) => a.duration - b.duration);
  return routes;
}

/** Hämta hastighetsgränser längs rutten (fyller route.limits). Kastar inte vid fel. */
export async function loadLimits(route, signal) {
  const pts = route.points;
  const CH = 1500;
  const jobs = [];
  for (let start = 0; start < pts.length - 1; start += CH - 1) {
    jobs.push(start);
  }
  const results = [];
  let next = 0;
  async function worker() {
    while (next < jobs.length) {
      const start = jobs[next++];
      const slice = pts.slice(start, Math.min(pts.length, start + CH));
      try {
        const data = await post(
          '/trace_attributes',
          {
            shape: slice.map((p) => ({ lat: p[0], lon: p[1] })),
            costing: 'auto',
            shape_match: 'edge_walk',
            filters: {
              attributes: [
                'edge.speed_limit',
                'edge.road_class',
                'edge.begin_shape_index',
                'edge.end_shape_index',
              ],
              action: 'include',
            },
          },
          signal,
        );
        for (const e of data.edges || []) {
          results.push({
            from: route.path.cum[start + e.begin_shape_index],
            to: route.path.cum[Math.min(pts.length - 1, start + e.end_shape_index)],
            kmh: typeof e.speed_limit === 'number' && e.speed_limit > 0 ? e.speed_limit : null,
            cls: e.road_class || null,
          });
        }
      } catch (err) {
        if (err.name === 'AbortError') throw err;
        console.warn('Hastighetsgränser saknas för del av rutten:', err.message);
      }
    }
  }
  await Promise.all([worker(), worker(), worker()]);
  results.sort((a, b) => a.from - b.from);

  // Slå ihop intilliggande identiska segment och fyll luckor.
  const merged = [];
  for (const r of results) {
    const last = merged[merged.length - 1];
    if (last && last.kmh === r.kmh && last.cls === r.cls && r.from - last.to < 5) last.to = Math.max(last.to, r.to);
    else if (last && r.from < last.to) merged.push({ ...r, from: last.to });
    else merged.push({ ...r });
  }
  // Se till att segmenten täcker hela rutten utan luckor (för enkel uppslagning).
  for (let i = 0; i < merged.length - 1; i++) merged[i].to = merged[i + 1].from;
  route.limits = merged;
  route.limitsReady = true;
  return merged;
}

/** Hastighetsgräns på en enskild position (för körning utan rutt). */
export async function lookupLimit(lat, lon, signal) {
  const data = await post(
    '/locate',
    { locations: [{ lat, lon }], costing: 'auto', verbose: true },
    signal,
  );
  const edges = data?.[0]?.edges || [];
  if (!edges.length) return { kmh: null, name: null };
  const e = edges.slice().sort((a, b) => a.distance - b.distance)[0];
  const kmh = e.edge_info?.speed_limit;
  return { kmh: typeof kmh === 'number' && kmh > 0 ? kmh : null, name: e.edge_info?.names?.[0] || null };
}
