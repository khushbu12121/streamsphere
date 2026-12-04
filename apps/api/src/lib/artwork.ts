/**
 * Procedural, original poster/backdrop artwork (SVG) generated from a title. Used for seed content and
 * as a fallback when an editor has not uploaded artwork. Deterministic per slug, so it caches well.
 */
const PALETTES: [string, string, string][] = [
  ['#0f172a', '#e5484d', '#f5d0a9'], ['#111827', '#f59e0b', '#fde68a'], ['#0b1020', '#38bdf8', '#e0f2fe'],
  ['#14110f', '#d97706', '#fcd34d'], ['#0d1117', '#a78bfa', '#ede9fe'], ['#0a0f0d', '#34d399', '#d1fae5'],
  ['#170b10', '#f472b6', '#fce7f3'], ['#0c0a09', '#fb7185', '#ffe4e6'], ['#06121a', '#2dd4bf', '#ccfbf1'],
  ['#120d05', '#fbbf24', '#fef3c7'],
];

function hash(s: string) { let h = 2166136261; for (const ch of s) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
function rng(seed: number) { return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; }; }
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function wrap(title: string, max: number) {
  const words = title.split(/\s+/); const lines: string[] = []; let cur = '';
  for (const w of words) { if ((cur + ' ' + w).trim().length > max && cur) { lines.push(cur); cur = w; } else cur = (cur + ' ' + w).trim(); }
  if (cur) lines.push(cur);
  return lines.slice(0, 3);
}

export function artworkSvg(opts: { slug: string; title: string; kind: 'poster' | 'backdrop'; tagline?: string; tier?: string }) {
  const h = hash(opts.slug); const r = rng(h);
  const [bg, accent, light] = PALETTES[h % PALETTES.length];
  const [W, H] = opts.kind === 'poster' ? [400, 600] : [1280, 720];
  const shapes: string[] = [];
  const motif = h % 4;
  for (let i = 0; i < 7; i++) {
    const cx = r() * W, cy = r() * H * 0.8, rad = (0.15 + r() * 0.45) * W * (opts.kind === 'poster' ? 1 : 0.5);
    const op = (0.08 + r() * 0.25).toFixed(2);
    if (motif === 0) shapes.push(`<circle cx="${cx.toFixed(0)}" cy="${cy.toFixed(0)}" r="${rad.toFixed(0)}" fill="${i % 2 ? accent : light}" opacity="${op}"/>`);
    else if (motif === 1) shapes.push(`<rect x="${(cx - rad / 2).toFixed(0)}" y="${(cy - rad / 2).toFixed(0)}" width="${rad.toFixed(0)}" height="${(rad * 1.6).toFixed(0)}" transform="rotate(${(r() * 60 - 30).toFixed(0)} ${cx.toFixed(0)} ${cy.toFixed(0)})" fill="${i % 2 ? accent : light}" opacity="${op}"/>`);
    else if (motif === 2) shapes.push(`<path d="M0 ${(cy).toFixed(0)} Q ${(W / 2).toFixed(0)} ${(cy - rad).toFixed(0)} ${W} ${(cy + rad / 3).toFixed(0)} L ${W} ${H} L 0 ${H} Z" fill="${i % 2 ? accent : bg}" opacity="${op}"/>`);
    else shapes.push(`<polygon points="${cx.toFixed(0)},${(cy - rad).toFixed(0)} ${(cx + rad).toFixed(0)},${(cy + rad).toFixed(0)} ${(cx - rad).toFixed(0)},${(cy + rad).toFixed(0)}" fill="${i % 2 ? accent : light}" opacity="${op}"/>`);
  }
  const lines = wrap(opts.title.toUpperCase(), opts.kind === 'poster' ? 13 : 22);
  const fs = opts.kind === 'poster' ? 44 : 64;
  const baseY = opts.kind === 'poster' ? H - 70 - (lines.length - 1) * fs * 1.05 : H - 150 - (lines.length - 1) * fs * 1.05;
  const x = opts.kind === 'poster' ? 32 : 80;
  const text = lines.map((l, i) => `<text x="${x}" y="${(baseY + i * fs * 1.05).toFixed(0)}" font-family="Georgia, 'Times New Roman', serif" font-size="${fs}" font-weight="700" letter-spacing="1" fill="${light}">${esc(l)}</text>`).join('');
  const badge = '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${bg}" stop-opacity="0.2"/><stop offset="0.55" stop-color="${bg}" stop-opacity="0.55"/><stop offset="1" stop-color="${bg}" stop-opacity="0.97"/></linearGradient>
<radialGradient id="glow" cx="0.7" cy="0.25" r="0.8"><stop offset="0" stop-color="${accent}" stop-opacity="0.55"/><stop offset="1" stop-color="${bg}" stop-opacity="0"/></radialGradient></defs>
<rect width="${W}" height="${H}" fill="${bg}"/><rect width="${W}" height="${H}" fill="url(#glow)"/>${shapes.join('')}<rect width="${W}" height="${H}" fill="url(#g)"/>
${opts.kind === 'poster' ? `<rect x="${x}" y="${(baseY - fs - 14).toFixed(0)}" width="42" height="4" fill="${accent}"/>${text}${badge}
<text x="${x}" y="${(opts.kind === 'poster' ? H - 32 : H - 90)}" font-family="Helvetica, Arial, sans-serif" font-size="${opts.kind === 'poster' ? 13 : 20}" letter-spacing="3" fill="${light}" opacity="0.7">${esc((opts.tagline ?? 'A STREAMSPHERE PRESENTATION').toUpperCase().slice(0, 48))}</text>` : ''}</svg>`;
}
