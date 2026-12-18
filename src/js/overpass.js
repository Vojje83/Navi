// Minimal Overpass-klient med flera speglar och tidsgräns.
// De publika Overpass-servrarna är ibland överbelastade – därför provas flera i tur och ordning.

import { CONFIG } from './config.js';

let preferred = 0;

export async function overpass(query, { timeoutMs = 25000, signal } = {}) {
  const mirrors = CONFIG.overpass;
  let lastErr = null;
  for (let k = 0; k < mirrors.length; k++) {
    const idx = (preferred + k) % mirrors.length;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    const onAbort = () => ctrl.abort();
    signal?.addEventListener('abort', onAbort);
    try {
      const res = await fetch(mirrors[idx], {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'data=' + encodeURIComponent(query),
        signal: ctrl.signal,
      });
      if (!res.ok) throw new Error(`Overpass ${res.status}`);
      const text = await res.text();
      if (text.trimStart().startsWith('<')) throw new Error('Overpass svarade med fel'); // HTML-felsida
      const json = JSON.parse(text);
      preferred = idx;
      return json;
    } catch (err) {
      if (signal?.aborted) throw err;
      lastErr = err;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  }
  throw lastErr || new Error('Overpass otillgänglig');
}
