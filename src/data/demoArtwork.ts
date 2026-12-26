export interface CoverArtworkOptions {
  id: string;
  primary: string;
  secondary: string;
  accent: string;
  label: string;
  sublabel: string;
  motif: 'sun' | 'rings' | 'waves' | 'prism' | 'eclipse' | 'bars' | 'arc' | 'horizon';
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function renderMotif(motif: CoverArtworkOptions['motif'], accent: string, secondary: string): string {
  switch (motif) {
    case 'sun':
      return `<circle cx="300" cy="248" r="118" fill="${accent}" opacity="0.88"/>
        <circle cx="300" cy="248" r="168" fill="none" stroke="rgba(255,255,255,0.22)" stroke-width="1.5"/>
        <rect x="0" y="340" width="600" height="260" fill="${secondary}" opacity="0.58"/>
        <path d="M90 364 H510 M130 390 H470 M170 416 H430" stroke="rgba(255,255,255,0.34)" stroke-width="2"/>`;
    case 'rings':
      return `<circle cx="300" cy="265" r="166" fill="none" stroke="${accent}" stroke-width="34" opacity="0.62"/>
        <circle cx="300" cy="265" r="108" fill="none" stroke="rgba(255,255,255,0.34)" stroke-width="2"/>
        <circle cx="300" cy="265" r="54" fill="${secondary}" opacity="0.92"/>`;
    case 'waves':
      return `<path d="M0 290 C130 220 260 360 400 280 C490 230 540 250 600 270 L600 600 L0 600 Z" fill="${accent}" opacity="0.46"/>
        <path d="M0 350 C140 290 290 410 430 340 C510 300 560 320 600 336 L600 600 L0 600 Z" fill="${secondary}" opacity="0.65"/>
        <circle cx="420" cy="170" r="58" fill="rgba(255,255,255,0.22)"/>`;
    case 'prism':
      return `<polygon points="300,118 470,398 130,398" fill="${accent}" opacity="0.56" stroke="rgba(255,255,255,0.4)" stroke-width="2"/>
        <polygon points="300,164 416,374 184,374" fill="${secondary}" opacity="0.5"/>
        <line x1="70" y1="264" x2="530" y2="264" stroke="rgba(255,255,255,0.28)" stroke-width="1.5"/>`;
    case 'eclipse':
      return `<circle cx="300" cy="256" r="126" fill="${accent}" opacity="0.42"/>
        <circle cx="316" cy="248" r="102" fill="#0B0C10" stroke="rgba(255,255,255,0.28)" stroke-width="1.5"/>
        <circle cx="300" cy="256" r="168" fill="none" stroke="rgba(255,255,255,0.12)" stroke-width="1"/>`;
    case 'bars':
      return `<rect x="130" y="210" width="42" height="190" rx="21" fill="${accent}" opacity="0.82"/>
        <rect x="206" y="148" width="42" height="252" rx="21" fill="rgba(255,255,255,0.48)"/>
        <rect x="282" y="186" width="42" height="214" rx="21" fill="${accent}" opacity="0.65"/>
        <rect x="358" y="128" width="42" height="272" rx="21" fill="${secondary}" opacity="0.9"/>
        <rect x="434" y="232" width="42" height="168" rx="21" fill="rgba(255,255,255,0.28)"/>`;
    case 'arc':
      return `<path d="M120 390 A180 180 0 0 1 480 390" fill="none" stroke="${accent}" stroke-width="26" stroke-linecap="round" opacity="0.72"/>
        <path d="M172 390 A128 128 0 0 1 428 390" fill="none" stroke="rgba(255,255,255,0.36)" stroke-width="4" stroke-linecap="round"/>
        <circle cx="300" cy="390" r="24" fill="${secondary}"/>`;
    case 'horizon':
      return `<rect x="0" y="294" width="600" height="306" fill="${secondary}" opacity="0.68"/>
        <circle cx="300" cy="294" r="110" fill="${accent}" opacity="0.76"/>
        <line x1="60" y1="294" x2="540" y2="294" stroke="rgba(255,255,255,0.52)" stroke-width="2"/>
        <line x1="120" y1="334" x2="480" y2="334" stroke="rgba(255,255,255,0.2)" stroke-width="1.5"/>`;
  }
}

export function createCoverSvgDataUri(opts: CoverArtworkOptions): string {
  const safeId = escapeXml(opts.id);
  const label = escapeXml(opts.label);
  const sublabel = escapeXml(opts.sublabel);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 600" width="600" height="600">
  <defs>
    <linearGradient id="bg-${safeId}" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${opts.primary}"/>
      <stop offset="100%" stop-color="${opts.secondary}"/>
    </linearGradient>
    <radialGradient id="sheen-${safeId}" cx="28%" cy="18%" r="72%">
      <stop offset="0%" stop-color="rgba(255,255,255,0.28)"/>
      <stop offset="55%" stop-color="rgba(255,255,255,0.03)"/>
      <stop offset="100%" stop-color="rgba(0,0,0,0.42)"/>
    </radialGradient>
  </defs>
  <rect width="600" height="600" fill="url(#bg-${safeId})"/>
  ${renderMotif(opts.motif, opts.accent, opts.secondary)}
  <rect width="600" height="600" fill="url(#sheen-${safeId})"/>
  <rect x="28" y="28" width="544" height="544" rx="22" fill="none" stroke="rgba(255,255,255,0.2)" stroke-width="1.5"/>
  <text x="52" y="502" fill="rgba(255,255,255,0.96)" font-family="-apple-system, BlinkMacSystemFont, 'SF Pro Display', sans-serif" font-size="38" font-weight="700" letter-spacing="1">${label}</text>
  <text x="54" y="538" fill="rgba(255,255,255,0.72)" font-family="-apple-system, BlinkMacSystemFont, 'SF Pro Text', sans-serif" font-size="18" font-weight="500" letter-spacing="2.4">${sublabel}</text>
</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export const LOCAL_FALLBACK_ARTWORK = createCoverSvgDataUri({
  id: 'local-library',
  primary: '#2E3138',
  secondary: '#121318',
  accent: '#64748B',
  label: '本地曲库',
  sublabel: 'LOCAL COLLECTION',
  motif: 'eclipse',
});
