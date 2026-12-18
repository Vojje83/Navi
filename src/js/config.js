// Konfiguration: alla externa tjänster är öppna/fria och kan bytas ut här
// (eller via Inställningar -> Avancerat) om du kör egna servrar.

export const CONFIG = {
  appName: 'Navi',
  version: '0.1.0',

  // Vektorkartor baserade på OpenStreetMap (gratis, ingen nyckel).
  styleUrl: 'https://tiles.openfreemap.org/styles/liberty',
  glyphsUrl: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
  fontBold: 'Noto Sans Bold',
  rasterTiles: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', // reserv

  // Ruttberäkning (Valhalla). Byt till egen server för tung användning.
  valhalla: 'https://valhalla1.openstreetmap.de',

  // Adresssökning (Nominatim). Max 1 anrop/sekund enligt deras policy.
  nominatim: 'https://nominatim.openstreetmap.org',

  // Fartkameror m.m. hämtas från OpenStreetMap via Overpass (flera speglar).
  overpass: [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
    'https://overpass.private.coffee/api/interpreter',
  ],
  // Valfri förgenererad fil (se scripts/update-cameras.mjs) som används om Overpass inte svarar.
  bundledCameras: 'data/cameras-se.json',

  // Startposition (Stockholm) och Sverige-avgränsning för sökning.
  defaultCenter: { lat: 59.3326, lon: 18.0649 },
  sweden: { west: 10.9, south: 55.3, east: 24.2, north: 69.1 },

  demo: {
    from: { name: 'Stockholms centralstation', lat: 59.33027, lon: 18.05812 },
    to: { name: 'Uppsala centralstation', lat: 59.85801, lon: 17.64674 },
  },

  // Tröskelvärden för vägledning.
  offRouteMeters: 45,
  arriveMeters: 25,
  cameraLookahead: 3000, // m
};

export const DEFAULT_SETTINGS = {
  source: null, // 'sim' | 'gps' – väljs vid första start (telefon/skrivbordsapp: gps, dator i webbläsare: sim)
  baud: 9600, // USB-GPS
  voice: true,
  volume: 0.9,
  overspeedTol: 0, // km/h över gränsen innan varning
  cameraAlerts: true,
  crossingAlerts: false,
  avoidHighways: false,
  avoidTolls: false,
  avoidFerries: false,
  theme: 'auto', // 'auto' | 'day' | 'night'
  tilt: true,
  northUp: false,
  autoRefollow: true,
};
