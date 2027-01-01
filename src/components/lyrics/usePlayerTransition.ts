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
  const frame = useRef(0);
  const enteringAt = useRef<number | null>(null);
  const running = useRef<Animation[]>([]);
  const detail = layer === 'detail';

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
      animation.pause();
      animation.currentTime = 0;
      effects.push(animation);
      return animation;
    };

    // Fade the scene around the moving cover, so it stays opaque from the first frame.
    const fade = [{ opacity: 0 }, { opacity: 1 }];
    const background = stage.querySelector<HTMLElement>('[data-backdrop-style]');
    if (background) {
      // Fade a separate solid backing on the stage itself. WebView can drop
      // the canvas layer for one frame when its opacity animation starts or ends.
      // Keep the backing opaque across both boundaries, transparent at the source.
      const solid = getComputedStyle(stage).backgroundColor;
      play(stage, [{ backgroundColor: 'transparent' }, { backgroundColor: solid }],
        exit ? 235 : 330, exit ? 165 : 15, 'ease-in-out');
      play(background, fade, exit ? 285 : 380, exit ? 115 : 15, 'ease-in-out');
    }
    for (const item of stage.querySelectorAll<HTMLElement>(':scope > header, :scope > footer, [data-stage-caption], [data-album-tracks]')) {
      play(item, fade, exit ? 160 : 285, exit ? 0 : 155);
    }
    play(table, [{ transform: small }, { transform: base }],
      exit ? 410 : 545, exit && !detail ? 85 : 0, exit ? 'cubic-bezier(.4,0,.32,1)' : glide);

    // A playlist cover and the selected recording may be completely different images.
    // Keep the original artwork on the moving sleeve until the track artwork takes over.
    const picture = source?.element.matches('[data-album-sleeve]')
      ? source.element.querySelector('img') : null;
    const face = table.querySelector<HTMLElement>('[data-sleeve-face]');
    // On entry the vinyl sleeve itself retains the album art while the
    // selected track decodes. Only the reverse flight needs an overlay.
    if (exit && picture && face) {
      const previous = picture.cloneNode(false) as HTMLImageElement;
      previous.alt = '';
      previous.className = 'pointer-events-none absolute inset-0 z-10 h-full w-full rounded-[6px] object-cover';
      face.appendChild(previous);
      const blend = play(previous, [{ opacity: 1 }, { opacity: 0 }], 210, 220);
      blend.oncancel = () => previous.remove();
    }
    const disc = table.querySelector<HTMLElement>('[data-platter-slide]');
    const arm = table.querySelector<HTMLElement>('[data-tonearm]');
    if (table.dataset.vinylMode === 'true' && disc && arm) {
      const out = 'translate3d(0, -50%, 0) scale(1)';
      play(disc, exit ? [{ transform: tucked }, { transform: out }] : [
        { transform: tucked }, { transform: 'translate3d(1.2%, -50%, 0)', offset: .78 }, { transform: out },
      ], exit ? 245 : 505, exit ? 0 : 230);
      play(arm, [{ opacity: 0, transform: 'rotate(-14deg)' }, {}], exit ? 130 : 340, exit ? 0 : 460);
    }
    running.current.push(...effects);
    return effects;
  }, [detail]);

  // WebView can resume different compositor layers at different points after
  // an idle gap. Keep the browser's keyframes and easing, but seek them from
  // one active frame clock. A quick back gesture retraces only the elapsed part.
  const run = useCallback((effects: Animation[], done?: () => void, reverseFrom?: number) => {
    cancelAnimationFrame(frame.current);
    const end = Math.max(...effects.map(effect => Number(effect.effect!.getComputedTiming().endTime)));
    let elapsed = reverseFrom ?? 0;
    if (!done) enteringAt.current = 0;
    let last: number | undefined;
    const step = (now: number) => {
      const delta = last === undefined ? 0 : Math.min(50, Math.max(0, now - last));
      last = now;
      elapsed = reverseFrom === undefined ? Math.min(end, elapsed + delta) : Math.max(0, elapsed - 2 * delta);
      for (const effect of effects) effect.currentTime = elapsed;
      if (!done) enteringAt.current = elapsed;
      if (reverseFrom === undefined ? elapsed >= end : elapsed <= 0) {
        enteringAt.current = null;
        if (done) done();
        else for (const effect of effects) effect.finish();
        return;
      }
      frame.current = requestAnimationFrame(step);
    };
    frame.current = requestAnimationFrame(step);
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    const source = origin.current?.element;
    const wall = source?.closest<HTMLElement>('.album-wall-row-left');
    const slot = wall ? source?.closest('button') : source?.matches('[data-album-sleeve]') ? source : null;
    // The wall and detail request different CDN sizes. Reuse the loaded
    // thumbnail under the new image before hiding the tile it came from.
    const sleeve = detail && wall ? stageRef.current?.querySelector<HTMLElement>('[data-album-sleeve]') : null;
    if (sleeve && source instanceof HTMLImageElement && source.naturalWidth) {
      sleeve.style.backgroundImage = `url(${JSON.stringify(source.currentSrc || source.src)})`;
      sleeve.style.backgroundSize = 'cover';
      sleeve.style.backgroundPosition = 'center';
    }
    const motion = prepare(false);
    if (motion) run(motion);
    // Hold the particular copy in the scrolling wall still for the reverse flight.
    if (wall) wall.style.animationPlayState = 'paused';
    if (slot && motion) slot.style.visibility = 'hidden';
    return () => {
      cancelAnimationFrame(frame.current);
      if (sleeve) {
        sleeve.style.backgroundImage = '';
        sleeve.style.backgroundSize = '';
        sleeve.style.backgroundPosition = '';
      }
      enteringAt.current = null;
      if (slot && motion) slot.style.visibility = '';
      if (wall) wall.style.animationPlayState = '';
      for (const animation of running.current) animation.cancel();
      running.current = [];
      closing.current = false;
      origin.current = null;
    };
  }, [open, prepare, run]);

  const dismiss = useCallback((done: () => void) => {
    if (closing.current) return;
    if (prefersReducedMotion()) return done();
    if (enteringAt.current !== null) {
      closing.current = true;
      run(running.current, done, enteringAt.current);
      return;
    }
    const exit = prepare(true);
    if (!exit) return done();
    closing.current = true;
    run(exit, done);
  }, [prepare, run]);

  return { stageRef, capture, dismiss };
}
