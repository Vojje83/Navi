// Röstguidning (Web Speech API, svensk röst om sådan finns) och varningsljud (WebAudio).

export class Voice {
  constructor() {
    this.enabled = true;
    this.volume = 0.9;
    this.ctx = null;
    this.voice = null;
    this.lastText = '';
    if ('speechSynthesis' in window) {
      const pick = () => {
        const vs = speechSynthesis.getVoices();
        this.voice = vs.find((v) => /^sv/i.test(v.lang)) || null;
      };
      pick();
      speechSynthesis.addEventListener?.('voiceschanged', pick);
    }
  }

  get hasSwedishVoice() {
    return !!this.voice;
  }

  /** Måste anropas från en användarhändelse (klick) för att ljud ska tillåtas. */
  unlock() {
    try {
      this.ctx ||= new (window.AudioContext || window.webkitAudioContext)();
      if (this.ctx.state === 'suspended') this.ctx.resume();
    } catch {
      /* inget ljud tillgängligt */
    }
  }

  speak(text, { interrupt = false } = {}) {
    this.lastText = text;
    if (!this.enabled || !('speechSynthesis' in window)) return;
    if (interrupt) speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'sv-SE';
    if (this.voice) u.voice = this.voice;
    u.volume = this.volume;
    u.rate = 1.03;
    speechSynthesis.speak(u);
  }

  /** Korta signaler: 'warn' (kamera), 'speed' (för hög fart), 'ping' (ny manöver). */
  beep(kind = 'warn') {
    if (!this.enabled || !this.ctx) return;
    const patterns = {
      warn: [[880, 0.12], [0, 0.06], [880, 0.12], [0, 0.06], [1175, 0.2]],
      speed: [[660, 0.1], [0, 0.05], [660, 0.1]],
      ping: [[988, 0.12]],
    };
    let t = this.ctx.currentTime + 0.02;
    for (const [freq, dur] of patterns[kind] || patterns.warn) {
      if (freq > 0) {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0, t);
        gain.gain.linearRampToValueAtTime(0.35 * this.volume, t + 0.01);
        gain.gain.linearRampToValueAtTime(0, t + dur);
        osc.connect(gain).connect(this.ctx.destination);
        osc.start(t);
        osc.stop(t + dur + 0.02);
      }
      t += dur;
    }
  }

  cancel() {
    if ('speechSynthesis' in window) speechSynthesis.cancel();
  }
}

/** Avstånd uttalat på svenska. */
export function speakDistance(m) {
  if (m < 1000) {
    const r = m < 150 ? Math.max(50, Math.round(m / 50) * 50) : Math.round(m / 100) * 100;
    return `${r} meter`;
  }
  const km = Math.round(m / 100) / 10;
  if (km === 1) return 'en kilometer';
  return `${String(km).replace('.', ',')} kilometer`;
}
