// Hämtar alla fartkameror (m.m.) i Sverige från OpenStreetMap via Overpass och sparar dem i
// src/data/cameras-se.json. Appen använder filen som reserv när Overpass inte svarar.
//
// Kör:  npm run update:cameras
//
// Var snäll mot de publika servrarna: kör inte oftare än någon gång i månaden.

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = resolve(dirname(fileURLToPath(import.meta.url)), '../src/data/cameras-se.json');
const MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];
// Ärlig identifiering enligt Overpass användarvillkor.
const USER_AGENT = 'Navi-camera-updater/0.1 (open-source navigation app; see repository README)';

const QUERY = `[out:json][timeout:120];
area["ISO3166-1"="SE"][admin_level=2]->.se;
(
  node["highway"="speed_camera"](area.se);
  node["enforcement"~"^(maxspeed|average_speed|traffic_signals)$"](area.se);
  node["railway"="level_crossing"](area.se);
);
out body qt;`;

const CARDINAL = { N: 0, NNE: 22, NE: 45, ENE: 67, E: 90, ESE: 112, SE: 135, SSE: 157, S: 180, SSW: 202, SW: 225, WSW: 247, W: 270, WNW: 292, NW: 315, NNW: 337 };

function direction(t) {
  const raw = t.direction ?? t['camera:direction'];
  if (raw == null) return null;
  const n = Number(raw);
  if (Number.isFinite(n)) return ((n % 360) + 360) % 360;
  return CARDINAL[String(raw).toUpperCase()] ?? null;
}

function pack(e) {
  const t = e.tags || {};
  let kind = 'speed';
  if (t.railway === 'level_crossing') kind = 'crossing';
  else if (t.enforcement === 'traffic_signals') kind = 'redlight';
  else if (t.enforcement === 'average_speed' || t.speed_camera === 'section') kind = 'section';
  const ms = parseInt(t.maxspeed, 10);
  // Samma format som appen läser: [id, lat, lon, kind, maxspeed, direction]
  return [`n${e.id}`, e.lat, e.lon, kind, Number.isFinite(ms) ? ms : null, direction(t)];
}

let lastErr;
for (let attempt = 1; attempt <= 6; attempt++) {
  for (const url of MIRRORS) {
    try {
      console.log(`Försök ${attempt}: ${url}`);
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': USER_AGENT },
        body: 'data=' + encodeURIComponent(QUERY),
        signal: AbortSignal.timeout(180000),
      });
      const text = await res.text();
      if (!res.ok || text.trimStart().startsWith('<')) throw new Error(`HTTP ${res.status}`);
      const data = JSON.parse(text);
      const list = data.elements.filter((e) => e.type === 'node').map(pack);
      await mkdir(dirname(OUT), { recursive: true });
      await writeFile(OUT, JSON.stringify(list));
      console.log(`Sparade ${list.length} punkter i ${OUT}`);
      process.exit(0);
    } catch (err) {
      lastErr = err;
      console.warn(`  misslyckades: ${err.message}`);
    }
  }
  const wait = attempt * 20;
  console.log(`Väntar ${wait} s innan nästa försök…`);
  await new Promise((r) => setTimeout(r, wait * 1000));
}
console.error('Kunde inte hämta data:', lastErr?.message);
process.exit(1);
