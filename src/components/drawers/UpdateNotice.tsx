import { useLayoutEffect, useRef } from 'react';
import { ArrowUpCircle, ChevronRight } from 'lucide-react';

interface Props {
  version: string;
  onOpen: () => void;
  onDismiss: () => void;
}

export function UpdateNotice({ version, onOpen, onDismiss }: Props) {
  const button = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const previous = document.activeElement;
    button.current?.focus({ preventScroll: true });
    return () => {
      if (previous instanceof HTMLElement) previous.focus({ preventScroll: true });
    };
  }, []);
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="版本更新提醒"
      data-testid="update-notice"
      className="fixed inset-0 z-[99] flex items-start justify-center bg-black/15"
      style={{ paddingTop: 'max(16px, calc(var(--safe-top, 0px) + 10px))' }}
      onClick={onDismiss}
      onKeyDown={event => {
        if (event.key === 'Tab') event.preventDefault();
      }}
    >
      <button
        type="button"
        ref={button}
        style={{ background: 'linear-gradient(125deg, rgba(42,42,53,.98), rgba(20,20,28,.98))' }}
        onClick={event => {
          event.stopPropagation();
          onOpen();
        }}
        className="apple-glass-panel modal-pop-in flex w-[min(86vw,290px)] items-center gap-3 rounded-[20px] border border-white/20 bg-[#12141d]/95 px-4 py-3 text-left text-white shadow-xl outline-none focus-visible:ring-2 focus-visible:ring-white/50"
      >
        <ArrowUpCircle className="h-6 w-6 shrink-0 text-amber-200" aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[14px] font-semibold">发现新版本 v{version}</span>
          <span className="mt-0.5 block text-[11px] text-white/65">前往检查更新</span>
        </span>
        <ChevronRight className="h-4 w-4 shrink-0 text-white/60" aria-hidden="true" />
      </button>
    </div>
  );
}
