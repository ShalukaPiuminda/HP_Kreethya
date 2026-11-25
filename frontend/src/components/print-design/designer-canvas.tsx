'use client';

/** The page the developer drags blocks around on. */
import { useRef, type PointerEvent as ReactPointerEvent } from 'react';
import { ElementContent } from '@/components/print-design/element-view';
import { resolveText } from '@/lib/print-design/layout';
import { moveElement, resizeElement, snapTo } from '@/lib/print-design/edit';
import type { DesignElement, DocData, PrintTemplate } from '@/lib/print-design/types';

type DragMode = 'move' | 'e' | 's' | 'se';

interface Drag {
  mode: DragMode;
  id: string;
  startX: number;
  startY: number;
  pxPerMm: number;
  origin: PrintTemplate;
  changed: boolean;
}

const HANDLES: { mode: Exclude<DragMode, 'move'>; className: string; label: string }[] = [
  { mode: 'e', className: 'right-[-5px] top-1/2 -translate-y-1/2 cursor-ew-resize', label: 'Resize width' },
  { mode: 's', className: 'bottom-[-5px] left-1/2 -translate-x-1/2 cursor-ns-resize', label: 'Resize height' },
  { mode: 'se', className: 'bottom-[-5px] right-[-5px] cursor-nwse-resize', label: 'Resize' },
];

/** Height of the sheet on screen; a roll grows to fit its blocks. */
export function canvasHeight(template: PrintTemplate): number {
  if (template.paper.height_mm > 0) return template.paper.height_mm;
  return Math.max(60, ...template.elements.map((element) => element.y + element.h + 8));
}

export function DesignerCanvas({
  template,
  data,
  selectedId,
  zoom,
  snap,
  background,
  onSelect,
  onChange,
  onCommit,
}: {
  template: PrintTemplate;
  data: DocData;
  selectedId: string | null;
  zoom: number;
  /** Grid step in mm; 0 = free. */
  snap: number;
  /** Scan of a pre-printed form to line up against (never printed or saved). */
  background: { url: string; opacity: number } | null;
  onSelect: (id: string | null) => void;
  /** Live update while dragging. */
  onChange: (template: PrintTemplate) => void;
  /** A drag finished: `before` goes on the undo stack. */
  onCommit: (before: PrintTemplate) => void;
}) {
  const pageRef = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const width = template.paper.width_mm;
  const height = canvasHeight(template);

  const start = (event: ReactPointerEvent, element: DesignElement, mode: DragMode) => {
    if (event.button !== 0 || !pageRef.current) return;
    event.stopPropagation();
    event.preventDefault();
    onSelect(element.id);
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    drag.current = {
      mode,
      id: element.id,
      startX: event.clientX,
      startY: event.clientY,
      pxPerMm: pageRef.current.getBoundingClientRect().width / width,
      origin: template,
      changed: false,
    };
  };

  const move = (event: ReactPointerEvent) => {
    const current = drag.current;
    if (!current) return;
    const dx = (event.clientX - current.startX) / current.pxPerMm;
    const dy = (event.clientY - current.startY) / current.pxPerMm;
    // A click that wobbles by a pixel is not a drag.
    if (!current.changed && Math.hypot(event.clientX - current.startX, event.clientY - current.startY) < 3) return;
    const element = current.origin.elements.find((item) => item.id === current.id);
    if (!element) return;
    current.changed = true;

    if (current.mode === 'move') {
      onChange(moveElement(current.origin, element.id, snapTo(element.x + dx, snap), snapTo(element.y + dy, snap)));
    } else {
      const w = current.mode === 's' ? element.w : snapTo(element.w + dx, snap);
      const h = current.mode === 'e' ? element.h : snapTo(element.h + dy, snap);
      onChange(resizeElement(current.origin, element.id, w, h));
    }
  };

  const end = () => {
    if (drag.current?.changed) onCommit(drag.current.origin);
    drag.current = null;
  };

  return (
    <div className="mx-auto w-fit" style={{ zoom }}>
      <div
        ref={pageRef}
        onPointerDown={() => onSelect(null)}
        className="paper relative select-none overflow-hidden bg-white shadow-md ring-1 ring-slate-300"
        style={{
          width: `${width}mm`,
          height: `${height}mm`,
          fontFamily: template.font.family,
          fontSize: `${template.font.size}pt`,
          color: '#000',
          backgroundImage: snap >= 1 ? 'radial-gradient(#cbd5e1 0.5px, transparent 0.5px)' : undefined,
          backgroundSize: '5mm 5mm',
        }}
      >
        {background && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={background.url} alt="" draggable={false} className="pointer-events-none absolute inset-0" style={{ width: `${width}mm`, height: `${height}mm`, opacity: background.opacity }} />
        )}
        {template.elements.map((element) => {
          const selected = element.id === selectedId;
          const emptyText = element.type === 'text' && !resolveText(element.text ?? '', data.fields).trim();
          const missingLogo = element.type === 'logo' && !data.logo;
          return (
            <div
              key={element.id}
              data-element={element.id}
              onPointerDown={(event) => start(event, element, 'move')}
              onPointerMove={move}
              onPointerUp={end}
              onPointerCancel={end}
              className={`absolute cursor-move touch-none ${selected ? 'outline outline-2 outline-indigo-600' : 'outline-dashed outline-1 outline-slate-300 hover:outline-indigo-400'}`}
              style={{
                left: `${element.x}mm`,
                top: `${element.y}mm`,
                width: `${element.w}mm`,
                // Thin lines keep a grabbable height.
                height: `${Math.max(element.h, 1.5)}mm`,
                zIndex: selected ? 10 : undefined,
              }}
            >
              <div className={`pointer-events-none h-full w-full ${element.type === 'table' ? 'overflow-hidden' : ''}`}>
                {emptyText || missingLogo ? (
                  <div className="h-full w-full overflow-hidden bg-slate-100/70 text-[7pt] text-slate-400">
                    {missingLogo ? 'Logo (none set)' : element.text || 'Empty text'}
                  </div>
                ) : (
                  <ElementContent element={element} data={data} template={template} />
                )}
              </div>
              {element.follows && (
                <span className="pointer-events-none absolute -left-0.5 -top-2 rounded bg-emerald-600 px-1 text-[5pt] font-bold leading-tight text-white" title="Moves with the table above">↓</span>
              )}
              {selected &&
                HANDLES.map((handle) => (
                  <span
                    key={handle.mode}
                    role="button"
                    aria-label={handle.label}
                    onPointerDown={(event) => start(event, element, handle.mode)}
                    onPointerMove={move}
                    onPointerUp={end}
                    onPointerCancel={end}
                    className={`absolute h-[9px] w-[9px] rounded-sm border border-white bg-indigo-600 ${handle.className}`}
                  />
                ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}
