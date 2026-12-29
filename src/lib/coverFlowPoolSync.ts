import type { AlbumCard } from '../types/music';
import { buildFallbackCoverSvgDataUri, getVerifiedArtworkSrc } from './artworkDeckCache';
import { getOptimizedArtworkUrl } from './artworkUrl';

export const MAX_VISIBLE_OFFSET = 8;
export const MAX_REFLECT_OFFSET = 3;

const OFFSET_SLOTS = [
  { tx: 0, rotateY: 0, scale: 1, opacity: 1 },
  { tx: 0.72, rotateY: -46, scale: 0.88, opacity: 0.92 },
  { tx: 0.98, rotateY: -50, scale: 0.82, opacity: 0.8 },
  { tx: 1.24, rotateY: -53, scale: 0.76, opacity: 0.66 },
  { tx: 1.49, rotateY: -55, scale: 0.71, opacity: 0.52 },
  { tx: 1.74, rotateY: -56, scale: 0.66, opacity: 0.39 },
  { tx: 1.98, rotateY: -57, scale: 0.61, opacity: 0.27 },
  { tx: 2.22, rotateY: -58, scale: 0.57, opacity: 0.17 },
  { tx: 2.46, rotateY: -59, scale: 0.53, opacity: 0.09 },
] as const;

export interface CardGeometry {
  tx: number;
  rotateY: number;
  scale: number;
  opacity: number;
  zIndex: number;
  visible: boolean;
}

export function wrapCardOffset(rawOffset: number, count: number): number {
  if (count < 9) {
    return rawOffset;
  }
  const half = count / 2;
  let wrapped = ((rawOffset % count) + count) % count;
  if (wrapped > half) {
    wrapped -= count;
  }
  return wrapped;
}

export function getCardGeometry(effectiveOffset: number, cardCount = 20): CardGeometry {
  const abs = Math.abs(effectiveOffset);
  const maxVisibleRadius =
    cardCount >= 9 ? Math.min(MAX_VISIBLE_OFFSET, cardCount / 2 - 0.55) : MAX_VISIBLE_OFFSET;
  if (!Number.isFinite(abs) || abs > maxVisibleRadius + 0.45) {
    const sign = effectiveOffset >= 0 ? 1 : -1;
    return {
      tx: sign * 2.7,
      rotateY: sign * -60,
      scale: 0.48,
      opacity: 0,
      zIndex: 0,
      visible: false,
    };
  }

  const sign = effectiveOffset === 0 ? 0 : effectiveOffset > 0 ? 1 : -1;
  const clamped = Math.min(abs, MAX_VISIBLE_OFFSET);
  const lowIdx = Math.floor(clamped);
  const highIdx = Math.min(lowIdx + 1, MAX_VISIBLE_OFFSET);
  const frac = clamped - lowIdx;

  const low = OFFSET_SLOTS[lowIdx];
  const high = OFFSET_SLOTS[highIdx];
  const lerp = (a: number, b: number) => a + (b - a) * frac;

  const tx = sign * lerp(low.tx, high.tx);
  const rotateY = sign * lerp(low.rotateY, high.rotateY);
  const scale = lerp(low.scale, high.scale);
  let opacity = lerp(low.opacity, high.opacity);
  if (abs > maxVisibleRadius - 0.8) {
    const fadeFactor = Math.max(0, Math.min(1, (maxVisibleRadius + 0.45 - abs) / 1.25));
    opacity *= fadeFactor;
  }
  const zIndex = Math.max(1, 200 - Math.round(abs * 24));

  return { tx, rotateY, scale, opacity, zIndex, visible: opacity > 0.01 };
}

export function buildCardTransform(
  geometry: { tx: number; rotateY: number; scale: number },
  cardSizePx = 0,
): string {
  if (cardSizePx > 0) {
    const txPx = geometry.tx * cardSizePx;
    const tyPx = (1 - geometry.scale) * 0.5 * cardSizePx;
    return `perspective(1280px) translate3d(${txPx.toFixed(2)}px, ${tyPx.toFixed(2)}px, 0px) rotateY(${geometry.rotateY.toFixed(2)}deg) scale(${geometry.scale.toFixed(4)})`;
  }
  return `perspective(1280px) translate3d(calc(${geometry.tx.toFixed(4)} * var(--card-size)), calc((1 - ${geometry.scale.toFixed(4)}) * 0.5 * var(--card-size)), 0px) rotateY(${geometry.rotateY.toFixed(2)}deg) scale(${geometry.scale.toFixed(4)})`;
}

export interface PoolSyncParams {
  poolSize: number;
  radius: number;
  pos: number;
  safeIndex: number;
  cards: AlbumCard[];
  cardSizePx: number;
  isReflection: boolean;
  slotEls: Array<HTMLImageElement | null>;
  slotToCard: Int32Array;
  cardToSlot: Map<number, number>;
  slotSrcCache: string[];
}

export function syncSingleLeafPool({
  poolSize,
  radius,
  pos,
  safeIndex,
  cards,
  cardSizePx,
  isReflection,
  slotEls,
  slotToCard,
  cardToSlot,
  slotSrcCache,
}: PoolSyncParams): void {
  const count = cards.length;
  if (count === 0) return;

  const centerSlot =
    count >= 9
      ? ((Math.round(pos) % count) + count) % count
      : Math.min(Math.max(0, Math.round(pos)), count - 1);

  const desiredSet = new Set<number>();
  const desiredList: number[] = [];
  if (count < 9) {
    const minI = Math.max(0, centerSlot - radius);
    const maxI = Math.min(count - 1, centerSlot + radius);
    for (let i = minI; i <= maxI; i += 1) {
      desiredSet.add(i);
      desiredList.push(i);
    }
  } else {
    for (let d = -radius; d <= radius; d += 1) {
      const idx = (((centerSlot + d) % count) + count) % count;
      if (!desiredSet.has(idx)) {
        desiredSet.add(idx);
        desiredList.push(idx);
      }
    }
  }

  // Pass 1: Release slots leaving the active pigeonhole window (strictly off-screen)
  for (let s = 0; s < poolSize; s += 1) {
    const prevIdx = slotToCard[s];
    if (prevIdx >= 0 && !desiredSet.has(prevIdx)) {
      cardToSlot.delete(prevIdx);
      slotToCard[s] = -1;
      const el = slotEls[s];
      if (el) {
        el.style.visibility = 'hidden';
        el.style.opacity = '0';
        if (!isReflection) {
          el.style.pointerEvents = 'none';
          if (el.tabIndex !== -1) el.tabIndex = -1;
          if (el.hasAttribute('role')) el.removeAttribute('role');
          if (el.hasAttribute('aria-label')) el.removeAttribute('aria-label');
        }
      }
    }
  }

  // Pass 2: Assign free slots to entering card indices without touching existing in-view slots
  for (let i = 0; i < desiredList.length; i += 1) {
    const cardIdx = desiredList[i];
    if (cardToSlot.has(cardIdx)) continue;
    let freeSlot = -1;
    for (let s = 0; s < poolSize; s += 1) {
      if (slotToCard[s] === -1) {
        freeSlot = s;
        break;
      }
    }
    if (freeSlot === -1) break;
    slotToCard[freeSlot] = cardIdx;
    cardToSlot.set(cardIdx, freeSlot);

    const el = slotEls[freeSlot];
    const card = cards[cardIdx];
    if (el && card) {
      const fallbackSvg = buildFallbackCoverSvgDataUri(card.dominantColor, card.title);
      const optThumb = getOptimizedArtworkUrl(card.artwork, 300);
      const nextSrc = (optThumb ? getVerifiedArtworkSrc(optThumb) ?? optThumb : '') || fallbackSvg;
      if (!el.getAttribute('src') || slotSrcCache[freeSlot] !== nextSrc) {
        slotSrcCache[freeSlot] = nextSrc;
        el.onerror = () => {
          if (slotSrcCache[freeSlot] !== fallbackSvg) {
            slotSrcCache[freeSlot] = fallbackSvg;
            el.src = fallbackSvg;
          }
        };
        el.src = nextSrc;
      }
      if (!isReflection) {
        el.alt = card.title;
      }
    }
  }

  // Pass 3: Write pure pixel transforms & visibility directly on pooled <img> leaves
  for (let i = 0; i < desiredList.length; i += 1) {
    const cardIdx = desiredList[i];
    const s = cardToSlot.get(cardIdx);
    if (s === undefined) continue;
    const el = slotEls[s];
    const card = cards[cardIdx];
    if (!el || !card) continue;

    const offset = wrapCardOffset(cardIdx - pos, count);
    const geo = getCardGeometry(offset, count);
    const absOffset = Math.abs(offset);
    let visible = geo.visible;
    let outOpacity = geo.opacity;
    if (isReflection) {
      visible = geo.visible && absOffset <= MAX_REFLECT_OFFSET + 0.45;
      if (visible && absOffset > MAX_REFLECT_OFFSET - 0.4) {
        const reflectFade = Math.max(0, Math.min(1, (MAX_REFLECT_OFFSET + 0.45 - absOffset) / 0.85));
        outOpacity *= reflectFade;
        visible = outOpacity > 0.01;
      }
    }

    el.style.transform = buildCardTransform(geo, cardSizePx);
    el.style.zIndex = String(geo.zIndex);
    el.style.opacity = visible ? outOpacity.toFixed(3) : '0';
    el.style.visibility = visible ? 'visible' : 'hidden';

    if (!isReflection) {
      el.style.pointerEvents = visible ? 'auto' : 'none';
      const isFlank = visible && cardIdx !== safeIndex;
      const wantedTab = isFlank ? 0 : -1;
      if (el.tabIndex !== wantedTab) {
        el.tabIndex = wantedTab;
      }
      if (isFlank) {
        const label = `切换到 ${card.title}`;
        if (el.getAttribute('aria-label') !== label) {
          el.setAttribute('aria-label', label);
        }
        if (el.getAttribute('role') !== 'button') {
          el.setAttribute('role', 'button');
        }
      } else {
        if (el.hasAttribute('aria-label')) el.removeAttribute('aria-label');
        if (el.hasAttribute('role')) el.removeAttribute('role');
      }
    }
  }
}
