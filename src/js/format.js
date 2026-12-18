// Formatering på svenska + enkel solstånds-beräkning för automatiskt nattläge.

import { deg, rad } from './geo.js';

export function fmtDist(m) {
  if (m == null || Number.isNaN(m)) return '–';
  if (m < 1000) {
    const r = m < 100 ? Math.round(m / 10) * 10 : Math.round(m / 50) * 50;
    return `${Math.max(0, r)} m`;
  }
  const km = m / 1000;
  return km < 10 ? `${km.toFixed(1).replace('.', ',')} km` : `${Math.round(km)} km`;
}

export function fmtDur(sec) {
  const min = Math.round(sec / 60);
  if (min < 1) return '<1 min';
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

export function fmtClock(date) {
  return date.toLocaleTimeString('sv-SE', { hour: '2-digit', minute: '2-digit' });
}

export const lowerFirst = (s) => (s ? s[0].toLowerCase() + s.slice(1) : s);

/** Är det natt (solen mer än ~4° under horisonten)? Enkel approximation, räcker för temabyte. */
export function isNight(lat, lon, date = new Date()) {
  const start = Date.UTC(date.getUTCFullYear(), 0, 0);
  const dayOfYear = Math.floor((date.getTime() - start) / 86400000);
  const decl = rad(-23.44) * Math.cos(rad((360 / 365) * (dayOfYear + 10)));
  const utcHours = date.getUTCHours() + date.getUTCMinutes() / 60;
  const solarTime = utcHours + lon / 15;
  const hourAngle = rad((solarTime - 12) * 15);
  const sinElev = Math.sin(rad(lat)) * Math.sin(decl) + Math.cos(rad(lat)) * Math.cos(decl) * Math.cos(hourAngle);
  return deg(Math.asin(sinElev)) < -4;
}
