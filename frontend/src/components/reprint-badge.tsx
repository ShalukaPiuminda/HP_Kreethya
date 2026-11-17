/**
 * Stamp shown on an invoice/receipt from the second print onwards. Solid black
 * border and text only, so it prints clearly on dot-matrix printers too.
 */
export function ReprintBadge({ printCount, className = '' }: { printCount: number; className?: string }) {
  if (printCount < 1) return null;

  return (
    <div
      className={`inline-flex items-center gap-1.5 whitespace-nowrap border-2 border-black px-2 py-0.5 text-[12px] font-black uppercase leading-tight tracking-[0.2em] text-black ${className}`}
    >
      Reprint
      <span className="text-[10px] font-bold tracking-normal">(Copy {printCount + 1})</span>
    </div>
  );
}
