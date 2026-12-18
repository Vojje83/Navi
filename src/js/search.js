// Platssökning (Nominatim), omvänd geokodning och sökning efter intressanta platser (POI).

import { CONFIG } from './config.js';
import { fastDist } from './geo.js';
import { overpass } from './overpass.js';

const SE = CONFIG.sweden;

function labelFrom(r) {
  const a = r.address || {};
  const road = a.road || a.pedestrian || a.footway || a.path || a.cycleway;
  let name = r.name || '';
  if (!name || name === road) name = [road, a.house_number].filter(Boolean).join(' ') || r.display_name.split(',')[0];
  else if (a.house_number && road) name = `${name}, ${road} ${a.house_number}`;
  const place = a.city || a.town || a.village || a.hamlet || a.suburb || a.municipality || '';
  const sub = [place, a.county && a.county !== place ? a.county : ''].filter(Boolean).join(', ');
  return { name, sub };
}

export async function searchPlaces(query, { near = null, signal } = {}) {
  const params = new URLSearchParams({
    q: query,
    format: 'jsonv2',
    countrycodes: 'se',
    limit: '8',
    addressdetails: '1',
    'accept-language': 'sv',
    viewbox: `${SE.west},${SE.north},${SE.east},${SE.south}`,
  });
  const res = await fetch(`${CONFIG.nominatim}/search?${params}`, { signal });
  if (!res.ok) throw new Error(`Sökningen misslyckades (${res.status})`);
  const data = await res.json();
  const out = [];
  for (const r of data) {
    const p = { ...labelFrom(r), lat: +r.lat, lon: +r.lon, kind: r.type };
    // Nominatim ger ibland dubbletter (t.ex. ort + område): hoppa över träffar med samma namn nära varandra.
    if (out.some((o) => o.name === p.name && o.sub === p.sub && fastDist(o.lat, o.lon, p.lat, p.lon) < 2000)) continue;
    out.push(p);
  }
  if (near) out.sort((a, b) => fastDist(near.lat, near.lon, a.lat, a.lon) - fastDist(near.lat, near.lon, b.lat, b.lon));
  return out;
}

export async function reverseGeocode(lat, lon, signal) {
  const params = new URLSearchParams({
    lat: lat.toFixed(6),
    lon: lon.toFixed(6),
    format: 'jsonv2',
    zoom: '18',
    addressdetails: '1',
    'accept-language': 'sv',
  });
  try {
    const res = await fetch(`${CONFIG.nominatim}/reverse?${params}`, { signal });
    if (!res.ok) throw new Error();
    const r = await res.json();
    if (r.error) throw new Error();
    return { ...labelFrom(r), lat, lon };
  } catch {
    return { name: 'Vald plats', sub: `${lat.toFixed(4)}, ${lon.toFixed(4)}`, lat, lon };
  }
}

export const POI_CATEGORIES = {
  fuel: { label: 'Bensin', filter: '["amenity"="fuel"]', fallbackQuery: 'bensinstation' },
  charging: { label: 'Laddning', filter: '["amenity"="charging_station"]', fallbackQuery: 'laddstation' },
  parking: { label: 'Parkering', filter: '["amenity"="parking"]["access"!="private"]', fallbackQuery: 'parkering' },
  food: { label: 'Mat', filter: '["amenity"~"restaurant|fast_food|cafe"]', fallbackQuery: 'restaurang' },
};

/** Hitta närmaste platser i en kategori runt en position. */
export async function findPois(catKey, center, { radius = 8000, signal } = {}) {
  const cat = POI_CATEGORIES[catKey];
  const q = `[out:json][timeout:20];nwr${cat.filter}(around:${radius},${center.lat},${center.lon});out center 40;`;
  try {
    const data = await overpass(q, { timeoutMs: 15000, signal });
    const out = data.elements
      .map((e) => {
        const lat = e.lat ?? e.center?.lat;
        const lon = e.lon ?? e.center?.lon;
        const t = e.tags || {};
        return {
          name: t.name || t.brand || t.operator || cat.label,
          sub: [t['addr:street'], t['addr:city']].filter(Boolean).join(', ') || cat.label,
          lat,
          lon,
          dist: fastDist(center.lat, center.lon, lat, lon),
        };
      })
      .filter((p) => p.lat != null)
      .sort((a, b) => a.dist - b.dist)
      .slice(0, 12);
    return out;
  } catch (err) {
    if (signal?.aborted) throw err;
    // Reserv: Nominatim med begränsat område.
    const d = radius / 111195;
    const params = new URLSearchParams({
      q: cat.fallbackQuery,
      format: 'jsonv2',
      countrycodes: 'se',
      limit: '12',
      bounded: '1',
      viewbox: `${center.lon - d * 1.8},${center.lat + d},${center.lon + d * 1.8},${center.lat - d}`,
      addressdetails: '1',
      'accept-language': 'sv',
    });
    const res = await fetch(`${CONFIG.nominatim}/search?${params}`, { signal });
    if (!res.ok) throw err;
    const data = await res.json();
    return data
      .map((r) => ({ ...labelFrom(r), lat: +r.lat, lon: +r.lon, dist: fastDist(center.lat, center.lon, +r.lat, +r.lon) }))
      .sort((a, b) => a.dist - b.dist);
  }
}
