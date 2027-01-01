import { useCallback, useLayoutEffect, useRef, type MouseEvent } from 'react';

const easeOut = 'cubic-bezier(.22,.78,.2,1)';
const tucked = 'translate3d(-54%, -50%, 0) scale(.93)';
const reduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const dockCover = () => document.querySelector<HTMLElement>('[data-player-dock] img');

function flight(from: DOMRect | undefined, to: DOMRect, base: string) {
  if (!from?.width || !from.height) return 'translateY(16px) ' + base + ' scale(.92)';
  const dx = from.left + from.width / 2 - to.left - to.width / 2;
  const dy = from.top + from.height / 2 - to.top - to.height / 2;
  const scale = Math.min(from.width, from.height) / to.width;
  return `translate3d(${dx}px, ${dy}px, 0) ${base} scale(${scale})`;
}

export function usePlayerTransition(open: boolean) {
  const stageRef = useRef<HTMLElement>(null);
  const origin = useRef<{ element: Element; rect: DOMRect } | null>(null);
  const closing = useRef(false);
  const running = useRef<Animation[]>([]);

  // Capture before a search result or queue row can unmount in the click handler.
  const capture = useCallback((event: MouseEvent<HTMLElement>) => {
    if (open || reduced()) return;
    const target = event.target as Element;
    const control = target.closest('button, [role="button"], [data-player-dock]');
    const element = control?.querySelector('img') ??
      target.closest('[data-album-detail]')?.querySelector('[data-album-sleeve]') ?? control;
    origin.current = element ? { element, rect: element.getBoundingClientRect() } : null;
  }, [open]);

  const animate = useCallback((exit: boolean) => {
    const stage = stageRef.current;
    const table = stage?.querySelector<HTMLElement>('[data-vinyl-mode]');
    if (!stage?.animate || !table || reduced()) return;
    const target = table.getBoundingClientRect();
    if (!target.width) return;
    const source = origin.current;
    const from = exit && source?.element.isConnected
      ? source.element.getBoundingClientRect()
      : (!exit && source?.rect) || dockCover()?.getBoundingClientRect();
    const base = getComputedStyle(table).transform;
    const small = flight(from, target, base === 'none' ? '' : base);
    const timing = (duration: number, delay = 0, easing = easeOut): KeyframeAnimationOptions =>
      ({ duration, delay, easing, fill: exit ? 'both' : 'backwards' });
    const play = (element: HTMLElement, frames: Keyframe[], options: KeyframeAnimationOptions) => {
      const animation = element.animate(frames, options);
      running.current.push(animation);
      return animation;
    };

    // Move the actual sleeve; the platter keeps its own independent spin and playback state.
    const fade = play(stage, exit ? [{ opacity: 1 }, { opacity: 0 }] : [{ opacity: 0 }, { opacity: 1 }],
      exit ? timing(185, 185, 'ease-in') : timing(180));
    play(table, exit ? [{ transform: base }, { transform: small }] : [{ transform: small }, { transform: base }],
      exit ? timing(300, 70, 'cubic-bezier(.45,0,.4,1)') : timing(475));
    const caption = stage.querySelector<HTMLElement>('[data-stage-caption]');
    if (caption) {
      play(caption, exit ? [{ opacity: 1 }, { opacity: 0 }] : [{ opacity: 0 }, { opacity: 1 }],
        exit ? timing(90) : timing(210, 215));
    }
    const disc = table.querySelector<HTMLElement>('[data-platter-slide]');
    const arm = table.querySelector<HTMLElement>('[data-tonearm]');
    if (table.dataset.vinylMode === 'true' && disc && arm) {
      const out = 'translate3d(0, -50%, 0) scale(1)';
      play(disc, exit ? [{ transform: out }, { transform: tucked }] : [
        { transform: tucked }, { transform: 'translate3d(1.2%, -50%, 0)', offset: .78 }, { transform: out },
      ], exit ? timing(220) : timing(510, 195, 'cubic-bezier(.36,.18,.24,1)'));
      const lifted = { opacity: 0, transform: 'rotate(-14deg)' };
      play(arm, exit ? [{}, lifted] : [lifted, {}], exit ? timing(115) : timing(340, 435));
    }
    return fade;
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    animate(false);
    return () => {
      for (const animation of running.current) animation.cancel();
      running.current = [];
      closing.current = false;
      origin.current = null;
    };
  }, [animate, open]);

  const dismiss = useCallback((done: () => void) => {
    if (closing.current) return;
    // An immediate back gesture reverses the in-flight movement from the displayed frame.
    const active = running.current.filter(animation => animation.playState === 'running');
    if (active.length) {
      closing.current = true;
      for (const animation of running.current) {
        animation.currentTime = Math.min(Number(animation.currentTime), Number(animation.effect?.getComputedTiming().endTime));
        animation.playbackRate = -2;
        animation.play();
      }
      void Promise.allSettled(running.current.map(animation => animation.finished)).then(() => {
        if (closing.current) done();
      });
      return;
    }
    const fade = animate(true);
    if (!fade) return done();
    closing.current = true;
    fade.onfinish = done;
  }, [animate]);

  return { stageRef, capture, dismiss };
}
