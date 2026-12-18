// Ikoner: manöverpilar (SVG) och kartikoner (canvas).

const stroke = 'stroke="currentColor" stroke-width="11" stroke-linecap="round" stroke-linejoin="round" fill="none"';

/** Pil som svänger `angle` grader (0 = rakt fram, 90 = höger, -90 = vänster). */
export function turnIcon(angle) {
  const a = (angle * Math.PI) / 180;
  const ux = Math.sin(a);
  const uy = -Math.cos(a);
  const px = Math.cos(a);
  const py = Math.sin(a);
  const bx = 50;
  const by = angle === 0 ? 24 : 52;
  const ex = bx + ux * 30;
  const ey = by + uy * 30;
  const tip = [ex + ux * 16, ey + uy * 16];
  const l = [ex - ux * 3 + px * 19, ey - uy * 3 + py * 19];
  const r = [ex - ux * 3 - px * 19, ey - uy * 3 - py * 19];
  const path = angle === 0 ? `M50 90 L50 ${by + 4}` : `M50 92 L50 ${by} L${ex} ${ey}`;
  return `<svg viewBox="0 0 100 100" aria-hidden="true"><path d="${path}" ${stroke}/><polygon points="${tip.join(',')} ${l.join(',')} ${r.join(',')}" fill="currentColor" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/></svg>`;
}

const uturn = `<svg viewBox="0 0 100 100" aria-hidden="true"><path d="M34 92 V42 a16 16 0 0 1 32 0 V62" ${stroke}/><polygon points="66,86 48,60 84,60" fill="currentColor" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/></svg>`;

const flag = `<svg viewBox="0 0 100 100" aria-hidden="true"><path d="M28 90 V12" ${stroke}/><path d="M28 14 H78 L64 34 L78 54 H28 Z" fill="currentColor" stroke="currentColor" stroke-width="4" stroke-linejoin="round"/></svg>`;

const ferry = `<svg viewBox="0 0 100 100" aria-hidden="true"><path d="M12 62 L22 80 H78 L88 62 Z M30 62 V40 H70 V62 M42 40 V26 H58 V40" ${stroke}/></svg>`;

function roundabout(exit) {
  const label = exit ? `<text x="50" y="57" text-anchor="middle" font-size="26" font-weight="800" fill="currentColor">${exit}</text>` : '';
  return `<svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="46" r="22" ${stroke} stroke-width="8"/><path d="M50 94 V70" ${stroke} stroke-width="8"/><path d="M68 30 L82 16" ${stroke} stroke-width="8"/><polygon points="90,8 66,14 84,32" fill="currentColor"/>${label}</svg>`;
}

// Valhalla-manövertyper -> riktning (grader).
const ANGLE = {
  0: 0, 1: 0, 2: 0, 3: 0, 7: 0, 8: 0, 9: 45, 10: 90, 11: 135, 14: -135, 15: -90, 16: -45,
  17: 0, 18: 40, 19: -40, 20: 40, 21: -40, 22: 0, 23: 22, 24: -22, 25: 0, 27: 0, 29: 0,
  30: 0, 31: 0, 32: 0, 33: 0, 34: 0, 35: 0, 36: 0, 37: 25, 38: -25,
};

export function maneuverIcon(m) {
  if (!m) return turnIcon(0);
  switch (m.type) {
    case 4:
    case 5:
    case 6:
      return flag;
    case 12:
    case 13:
      return uturn;
    case 26:
      return roundabout(m.roundaboutExit);
    case 28:
      return ferry;
    default:
      return turnIcon(ANGLE[m.type] ?? 0);
  }
}

/** Ikoner för kartan som ImageData. */
export function makeMapIcon(kind, size = 64) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const colors = { speed: '#e53935', section: '#f57c00', redlight: '#8e24aa', test: '#00897b', crossing: '#ffffff' };
  const cx = size / 2;
  const r = size / 2 - 5;

  g.fillStyle = 'rgba(0,0,0,0.28)';
  g.beginPath();
  g.arc(cx, cx + 2, r, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = colors[kind] || colors.speed;
  g.beginPath();
  g.arc(cx, cx, r, 0, Math.PI * 2);
  g.fill();
  g.lineWidth = 3.5;
  g.strokeStyle = kind === 'crossing' ? '#d32f2f' : '#ffffff';
  g.stroke();

  if (kind === 'crossing') {
    g.strokeStyle = '#d32f2f';
    g.lineWidth = 5;
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(cx - 11, cx - 11);
    g.lineTo(cx + 11, cx + 11);
    g.moveTo(cx + 11, cx - 11);
    g.lineTo(cx - 11, cx + 11);
    g.stroke();
  } else {
    // Kameraglyf
    g.fillStyle = '#fff';
    const w = size * 0.5;
    const h = size * 0.3;
    const x = cx - w / 2;
    const y = cx - h / 2 + 2;
    g.beginPath();
    g.roundRect(x, y, w, h, 4);
    g.fill();
    g.beginPath();
    g.roundRect(cx - 7, y - 6, 14, 8, 2);
    g.fill();
    g.fillStyle = colors[kind] || colors.speed;
    g.beginPath();
    g.arc(cx, y + h / 2, h * 0.3, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#fff';
    g.beginPath();
    g.arc(cx, y + h / 2, h * 0.14, 0, Math.PI * 2);
    g.fill();
    if (kind === 'test') {
      g.font = `bold ${size * 0.2}px sans-serif`;
      g.textAlign = 'center';
      g.fillText('TEST', cx, y + h + 11);
    }
  }
  return g.getImageData(0, 0, size, size);
}
