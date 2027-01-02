import { useCallback, useLayoutEffect, useRef, type MouseEvent } from 'react';
import { prefersReducedMotion } from '../../lib/motionPreference';

const glide = 'cubic-bezier(.32,.08,.18,1)';
const tucked = 'translate3d(-54%, -50%, 0) scale(.93)';
const dockCover = () => document.querySelector<HTMLElement>('[data-player-dock] img');

function flight(from: DOMRect | undefined, to: DOMRect, base: string) {
  if (!from?.width || !from.height) return 'translateY(16px) ' + base + ' scale(.92)';
  const dx = from.left + from.width / 2 - to.left - to.width / 2;
  const dy = from.top + from.height / 2 - to.top - to.height / 2;
  const scale = Math.min(from.width, from.height) / to.width;
  return `translate3d(${dx}px, ${dy}px, 0) ${base} scale(${scale})`;
}

// Keep one origin per level. Opening a track must not replace the wall tile we return to.
export function usePlayerTransition(open: boolean, layer: 'detail' | 'player' = 'player') {
  const stageRef = useRef<HTMLElement>(null);
  const origin = useRef<{ element: HTMLElement; rect: DOMRect } | null>(null);
  const closing = useRef(false);
  const finishTimer = useRef<number | null>(null);
  const running = useRef<Animation[]>([]);
  const detail = layer === 'detail';

  const clearTimer = useCallback(() => {
    if (finishTimer.current !== null) {
      window.clearTimeout(finishTimer.current);
      finishTimer.current = null;
    }
  }, []);

  const capture = useCallback((event: MouseEvent<HTMLElement>) => {
    if (open || prefersReducedMotion()) return;
    const target = event.target as Element;
    const control = target.closest<HTMLElement>('button, [role="button"], [data-player-dock]');
    const sleeve = target.closest('[data-album-detail]')?.querySelector<HTMLElement>('[data-album-sleeve]');
    const element = detail
      ? control?.querySelector('img') ?? control
      : (target.closest('[data-player-dock]')?.querySelector('img') ?? sleeve ?? control?.querySelector('img') ?? control);
    origin.current = element ? { element, rect: element.getBoundingClientRect() } : null;
  }, [detail, open]);

  const prepare = useCallback((exit: boolean) => {
    const stage = stageRef.current;
    const table = stage?.querySelector<HTMLElement>(detail ? '[data-album-sleeve]' : '[data-vinyl-mode]');
    if (!stage?.animate || !table || prefersReducedMotion()) return;
    const target = table.getBoundingClientRect();
    if (!target.width) return;
    const source = origin.current;
    const from = exit && source?.element.isConnected
      ? source.element.getBoundingClientRect()
      : (!exit && source?.rect) || dockCover()?.getBoundingClientRect();
    const base = getComputedStyle(table).transform;
    const small = flight(from, target, base === 'none' ? '' : base);
    const effects: Animation[] = [];
    const play = (element: HTMLElement, frames: Keyframe[], duration: number, delay = 0, easing = glide) => {
      const animation = element.animate(exit ? [...frames].reverse() : frames, {
        duration, delay, easing, fill: exit ? 'both' : 'backwards',
      });
      effects.push(animation);
      return animation;
    };

    // Only animate compositor-friendly properties (opacity, transform) so Android WebView
    // never drops frames or blanks out the sleeve/backdrop layer mid-transition.
    const fade = [{ opacity: 0 }, { opacity: 1 }];
    const background = stage.querySelector<HTMLElement>('[data-backdrop-style]');
    if (background) {
      play(background, fade, exit ? 240 : 320, exit ? 80 : 0, 'ease-out');
    }
    const controlDelay = detail ? (exit ? 0 : 180) : (exit ? 0 : 140);
    for (const item of stage.querySelectorAll<HTMLElement>(':scope > header, :scope > footer, [data-stage-caption], [data-album-tracks]')) {
      play(item, fade, exit ? 140 : 240, controlDelay, 'ease-out');
    }
    play(table, [{ transform: small }, { transform: base }],
      exit ? 320 : 420, exit && !detail ? 40 : 0, exit ? 'cubic-bezier(.4,0,.32,1)' : glide);

    // Keep the previous cover artwork visible while returning from a track to its album.
    const picture = source?.element.matches('[data-album-sleeve]')
      ? source.element.querySelector('img') : null;
    const face = table.querySelector<HTMLElement>('[data-sleeve-face]');
    if (exit && picture && face) {
      const previous = picture.cloneNode(false) as HTMLImageElement;
      previous.alt = '';
      previous.className = 'pointer-events-none absolute inset-0 z-10 h-full w-full rounded-[6px] object-cover';
      face.appendChild(previous);
      const blend = play(previous, [{ opacity: 1 }, { opacity: 0 }], 180, 140);
      blend.oncancel = () => previous.remove();
    }
    const disc = table.querySelector<HTMLElement>('[data-platter-slide]');
    const arm = table.querySelector<HTMLElement>('[data-tonearm]');
    if (table.dataset.vinylMode === 'true' && disc && arm) {
      const out = 'translate3d(0, -50%, 0) scale(1)';
      play(disc, exit ? [{ transform: tucked }, { transform: out }] : [
        { transform: tucked }, { transform: 'translate3d(1.2%, -50%, 0)', offset: .78 }, { transform: out },
      ], exit ? 200 : 420, exit ? 0 : 160);
      play(arm, [{ opacity: 0, transform: 'rotate(-14deg)' }, {}], exit ? 110 : 280, exit ? 0 : 320);
    }
    running.current.push(...effects);
    return effects;
  }, [detail]);

  useLayoutEffect(() => {
    if (!open) return;
    const source = origin.current?.element;
    const wall = source?.closest<HTMLElement>('.album-wall-row-left');
    const slot = wall ? source?.closest('button') : source?.matches('[data-album-sleeve]') ? source : null;
    const sleeve = detail && wall ? stageRef.current?.querySelector<HTMLElement>('[data-album-sleeve]') : null;
    if (sleeve && source instanceof HTMLImageElement && source.naturalWidth) {
      sleeve.style.backgroundImage = `url(${JSON.stringify(source.currentSrc || source.src)})`;
      sleeve.style.backgroundSize = 'cover';
      sleeve.style.backgroundPosition = 'center';
    }
    const motion = prepare(false);
    if (wall) wall.style.animationPlayState = 'paused';
    if (slot && motion) slot.style.visibility = 'hidden';
    return () => {
      clearTimer();
      if (sleeve) {
        sleeve.style.backgroundImage = '';
        sleeve.style.backgroundSize = '';
        sleeve.style.backgroundPosition = '';
      }
      if (slot && motion) slot.style.visibility = '';
      if (wall) wall.style.animationPlayState = '';
      for (const animation of running.current) animation.cancel();
      running.current = [];
      closing.current = false;
      origin.current = null;
    };
  }, [clearTimer, detail, open, prepare]);

  const dismiss = useCallback((done: () => void) => {
    if (closing.current) return;
    if (prefersReducedMotion()) return done();
    for (const animation of running.current) animation.cancel();
    running.current = [];
    const exit = prepare(true);
    if (!exit || exit.length === 0) return done();
    closing.current = true;

    let settled = false;
    const complete = () => {
      if (settled) return;
      settled = true;
      clearTimer();
      done();
    };

    const maxDuration = Math.max(
      ...exit.map((effect) => {
        const timing = effect.effect?.getComputedTiming();
        return Number(timing?.endTime ?? 0);
      }),
    );
    void Promise.allSettled(exit.map((effect) => effect.finished)).then(complete);
    // Safety guard so a paused WebView compositor can never leave the player stuck open.
    finishTimer.current = window.setTimeout(complete, Math.max(180, maxDuration + 120));
  }, [clearTimer, prepare]);

  return { stageRef, capture, dismiss };
}
