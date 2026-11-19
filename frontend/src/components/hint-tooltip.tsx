'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

/**
 * Shows `content` in a small bubble while the wrapped control is hovered or
 * focused. Rendered in a portal so table rows and cards with overflow hidden
 * cannot clip it.
 */
export function HintTooltip({
  content,
  children,
  className = 'min-w-0',
}: {
  content: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  const anchor = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<{ top: number; left: number; above: boolean } | null>(null);

  useLayoutEffect(() => {
    if (!open || !anchor.current) return;
    const place = () => {
      const rect = anchor.current!.getBoundingClientRect();
      // Prefer above the control; flip below when too close to the top.
      const above = rect.top > 140;
      setPosition({
        top: above ? rect.top - 8 : rect.bottom + 8,
        left: Math.min(Math.max(rect.left + rect.width / 2, 140), window.innerWidth - 140),
        above,
      });
    };
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [open]);

  if (!content) return <div className={className}>{children}</div>;

  return (
    <div
      ref={anchor}
      className={className}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
    >
      {children}
      {open && position && typeof document !== 'undefined' && createPortal(
        <div
          role="tooltip"
          style={{ top: position.top, left: position.left }}
          className={`pointer-events-none fixed z-[200] w-max max-w-[260px] -translate-x-1/2 rounded-xl bg-slate-900 px-3 py-2 text-xs leading-5 text-white shadow-xl ${position.above ? '-translate-y-full' : ''}`}
        >
          {content}
        </div>,
        document.body
      )}
    </div>
  );
}
