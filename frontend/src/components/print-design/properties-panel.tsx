'use client';

/** Right-hand panel of the designer: page settings, or the selected block's settings. */
import { useState, type ReactNode } from 'react';
import { AlignCenter, AlignLeft, AlignRight, ArrowDown, ArrowUp, Bold, CaseUpper, Copy, Italic, Trash2, Underline, X } from 'lucide-react';
import type { DocumentInfo } from '@/lib/print-design/catalog';
import { alignElement, followerIds, moveElement, resizeElement, updateElement } from '@/lib/print-design/edit';
import type { Align, DesignElement, PrintTemplate, TableConfig } from '@/lib/print-design/types';
import { PAPER_PRESETS, presetFor } from '@/lib/print-settings';

const input = 'w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-sm text-slate-900';

const FONTS = [
  { label: 'Arial', value: 'Arial, Helvetica, sans-serif' },
  { label: 'Verdana (dot matrix)', value: 'Verdana, Tahoma, sans-serif' },
  { label: 'Tahoma', value: 'Tahoma, Verdana, sans-serif' },
  { label: 'Times New Roman', value: "'Times New Roman', Times, serif" },
  { label: 'Courier New (typewriter)', value: "'Courier New', Courier, monospace" },
];

const TYPE_NAMES: Record<DesignElement['type'], string> = { text: 'Text', logo: 'Company logo', line: 'Line', box: 'Box', table: 'Table' };

function Label({ text, children }: { text: string; children: ReactNode }) {
  return (
    <label className="block text-[11px] font-semibold text-slate-500">
      {text}
      <div className="mt-1">{children}</div>
    </label>
  );
}

function NumberInput({ value, onChange, min = 0, max = 2000, step = 0.5, placeholder }: { value: number | ''; onChange: (value: number) => void; min?: number; max?: number; step?: number; placeholder?: string }) {
  // What is being typed. Out-of-range text (e.g. "2" on the way to "245") is not applied yet.
  const [draft, setDraft] = useState<string | null>(null);

  return (
    <input
      type="number"
      className={input}
      value={draft ?? value}
      min={min}
      max={max}
      step={step}
      placeholder={placeholder}
      onChange={(event) => {
        setDraft(event.target.value);
        const next = Number(event.target.value);
        if (event.target.value !== '' && next >= min && next <= max) onChange(next);
      }}
      onBlur={() => {
        const next = Number(draft);
        if (draft && Number.isFinite(next) && (next < min || next > max)) onChange(Math.min(max, Math.max(min, next)));
        setDraft(null);
      }}
    />
  );
}

function Toggle({ on, title, onClick, children }: { on: boolean; title: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      aria-pressed={on}
      onClick={onClick}
      className={`flex h-8 w-8 items-center justify-center rounded-lg border ${on ? 'border-indigo-600 bg-indigo-600 text-white' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`}
    >
      {children}
    </button>
  );
}

function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (value: boolean) => void }) {
  return (
    <label className="flex items-center gap-2 text-sm text-slate-700">
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      {label}
    </label>
  );
}

/** Paper size of the design; shown in the designer toolbar in both design and preview. */
export function PaperSizeControls({ paper, onChange }: { paper: PrintTemplate['paper']; onChange: (paper: PrintTemplate['paper']) => void }) {
  const [individualMargins, setIndividualMargins] = useState(() => {
    const mt = paper.margin_top_mm;
    const mb = paper.margin_bottom_mm;
    const ml = paper.margin_left_mm;
    const mr = paper.margin_right_mm;
    return (mt !== undefined && mb !== undefined && mt !== mb) || (ml !== undefined && mr !== undefined && ml !== mr);
  });

  const my = paper.margin_y_mm ?? paper.margin_top_mm ?? 0;
  const mx = paper.margin_x_mm ?? paper.margin_left_mm ?? 0;
  const mt = paper.margin_top_mm ?? paper.margin_y_mm ?? 0;
  const mb = paper.margin_bottom_mm ?? paper.margin_y_mm ?? 0;
  const ml = paper.margin_left_mm ?? paper.margin_x_mm ?? 0;
  const mr = paper.margin_right_mm ?? paper.margin_x_mm ?? 0;

  return (
    <div className="flex flex-wrap items-end gap-3">
      <div className="min-w-[200px]">
        <Label text="Paper size">
          <select
            className={input}
            value={presetFor(paper)}
            onChange={(event) => {
              const preset = PAPER_PRESETS.find((p) => p.id === event.target.value);
              if (preset) onChange({ ...paper, width_mm: preset.width_mm, height_mm: preset.height_mm });
            }}
          >
            {PAPER_PRESETS.map((preset) => (
              <option key={preset.id} value={preset.id}>{preset.label}</option>
            ))}
            <option value="custom" disabled>Custom size (type width and height)</option>
          </select>
        </Label>
      </div>
      <div className="w-24">
        <Label text="Width (mm)"><NumberInput value={paper.width_mm} min={30} max={1000} onChange={(width_mm) => onChange({ ...paper, width_mm })} /></Label>
      </div>
      <div className="w-28">
        {/* 1-29 mm is not a usable sheet, so those are only applied once typing is finished. */}
        <Label text="Height (0 = roll)">
          <NumberInput value={paper.height_mm} onChange={(height_mm) => onChange({ ...paper, height_mm: height_mm > 0 ? Math.max(30, height_mm) : 0 })} min={0} />
        </Label>
      </div>

      {!individualMargins ? (
        <>
          <div className="w-28">
            <Label text="Top/bottom (mm)">
              <NumberInput
                value={my}
                min={0}
                max={150}
                onChange={(val) =>
                  onChange({ ...paper, margin_y_mm: val, margin_top_mm: val, margin_bottom_mm: val })
                }
              />
            </Label>
          </div>
          <div className="w-28">
            <Label text="Left/right (mm)">
              <NumberInput
                value={mx}
                min={0}
                max={150}
                onChange={(val) =>
                  onChange({ ...paper, margin_x_mm: val, margin_left_mm: val, margin_right_mm: val })
                }
              />
            </Label>
          </div>
        </>
      ) : (
        <>
          <div className="w-20">
            <Label text="Top (mm)">
              <NumberInput
                value={mt}
                min={0}
                max={150}
                onChange={(top) => onChange({ ...paper, margin_top_mm: top, margin_y_mm: top })}
              />
            </Label>
          </div>
          <div className="w-20">
            <Label text="Bottom (mm)">
              <NumberInput
                value={mb}
                min={0}
                max={150}
                onChange={(bottom) => onChange({ ...paper, margin_bottom_mm: bottom })}
              />
            </Label>
          </div>
          <div className="w-20">
            <Label text="Left (mm)">
              <NumberInput
                value={ml}
                min={0}
                max={150}
                onChange={(left) => onChange({ ...paper, margin_left_mm: left, margin_x_mm: left })}
              />
            </Label>
          </div>
          <div className="w-20">
            <Label text="Right (mm)">
              <NumberInput
                value={mr}
                min={0}
                max={150}
                onChange={(right) => onChange({ ...paper, margin_right_mm: right })}
              />
            </Label>
          </div>
        </>
      )}

      <button
        type="button"
        onClick={() => setIndividualMargins(!individualMargins)}
        className="mb-1 inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
        title={individualMargins ? 'Switch to Top/bottom & Left/right margins' : 'Set separate margins for all 4 sides'}
      >
        {individualMargins ? '2 sides' : '4 sides'}
      </button>
    </div>
  );
}

function PageSettings({ template, onChange }: { template: PrintTemplate; onChange: (template: PrintTemplate) => void }) {
  const { font, paper } = template;
  const mt = paper.margin_top_mm ?? paper.margin_y_mm ?? 0;
  const mb = paper.margin_bottom_mm ?? paper.margin_y_mm ?? 0;
  const ml = paper.margin_left_mm ?? paper.margin_x_mm ?? 0;
  const mr = paper.margin_right_mm ?? paper.margin_x_mm ?? 0;

  return (
    <div className="space-y-4">
      <div className="space-y-3">
        <h3 className="text-sm font-bold text-slate-900">Page margins (mm)</h3>
        <div className="grid grid-cols-2 gap-2">
          <Label text="Top">
            <NumberInput
              value={mt}
              min={0}
              max={150}
              onChange={(top) => onChange({ ...template, paper: { ...paper, margin_top_mm: top, margin_y_mm: top } })}
            />
          </Label>
          <Label text="Bottom">
            <NumberInput
              value={mb}
              min={0}
              max={150}
              onChange={(bottom) => onChange({ ...template, paper: { ...paper, margin_bottom_mm: bottom } })}
            />
          </Label>
          <Label text="Left">
            <NumberInput
              value={ml}
              min={0}
              max={150}
              onChange={(left) => onChange({ ...template, paper: { ...paper, margin_left_mm: left, margin_x_mm: left } })}
            />
          </Label>
          <Label text="Right">
            <NumberInput
              value={mr}
              min={0}
              max={150}
              onChange={(right) => onChange({ ...template, paper: { ...paper, margin_right_mm: right } })}
            />
          </Label>
        </div>
      </div>

      <div className="space-y-3 border-t border-slate-100 pt-3">
        <h3 className="text-sm font-bold text-slate-900">Page text</h3>
        <Label text="Font">
          <select className={input} value={font.family} onChange={(event) => onChange({ ...template, font: { ...font, family: event.target.value } })}>
            {FONTS.map((item) => (
              <option key={item.value} value={item.value}>{item.label}</option>
            ))}
          </select>
        </Label>
        <Label text="Base text size (pt)"><NumberInput value={font.size} min={4} max={40} onChange={(size) => onChange({ ...template, font: { ...font, size } })} /></Label>
      </div>
    </div>
  );
}

function TableSettings({ element, info, onChange }: { element: DesignElement; info: DocumentInfo; onChange: (table: TableConfig) => void }) {
  const table = element.table!;
  const catalog = info.tables.find((item) => item.source === table.source);
  const unused = catalog?.columns.filter((column) => !table.columns.some((c) => c.key === column.key)) ?? [];
  const setColumn = (index: number, patch: Partial<TableConfig['columns'][number]>) =>
    onChange({ ...table, columns: table.columns.map((column, i) => (i === index ? { ...column, ...patch } : column)) });
  const swap = (index: number, direction: 1 | -1) => {
    const columns = [...table.columns];
    const other = index + direction;
    if (other < 0 || other >= columns.length) return;
    [columns[index], columns[other]] = [columns[other], columns[index]];
    onChange({ ...table, columns });
  };

  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <Check label="Column headings" checked={table.showHeader !== false} onChange={(showHeader) => onChange({ ...table, showHeader })} />
        <Check label="Lines between rows" checked={table.rowLines !== false} onChange={(rowLines) => onChange({ ...table, rowLines })} />
        <Check label="Lines between columns" checked={!!table.columnLines} onChange={(columnLines) => onChange({ ...table, columnLines })} />
      </div>
      <Label text="Rows side by side">
        <NumberInput value={table.repeatAcross || 1} min={1} max={4} step={1} onChange={(value) => onChange({ ...table, repeatAcross: Math.round(value) })} />
      </Label>
      <div className="space-y-2">
        <div className="text-[11px] font-semibold text-slate-500">Columns (heading, width share, alignment)</div>
        {table.columns.map((column, index) => (
          <div key={column.key} className="space-y-1 rounded-lg border border-slate-200 p-2">
            <div className="flex items-center gap-1">
              <input className={input} value={column.label ?? ''} maxLength={60} aria-label={`Heading for ${column.key}`} onChange={(event) => setColumn(index, { label: event.target.value })} />
              <button type="button" title="Move left" onClick={() => swap(index, -1)} className="rounded p-1 text-slate-500 hover:bg-slate-100"><ArrowUp className="h-3.5 w-3.5" /></button>
              <button type="button" title="Move right" onClick={() => swap(index, 1)} className="rounded p-1 text-slate-500 hover:bg-slate-100"><ArrowDown className="h-3.5 w-3.5" /></button>
              <button type="button" title="Remove column" disabled={table.columns.length === 1} onClick={() => onChange({ ...table, columns: table.columns.filter((_, i) => i !== index) })} className="rounded p-1 text-rose-500 hover:bg-rose-50 disabled:opacity-30"><X className="h-3.5 w-3.5" /></button>
            </div>
            <div className="grid grid-cols-[1fr_1fr] gap-1">
              <NumberInput value={column.width} min={1} max={100} step={1} onChange={(width) => setColumn(index, { width })} />
              <select className={input} value={column.align ?? 'left'} aria-label="Alignment" onChange={(event) => setColumn(index, { align: event.target.value as Align })}>
                <option value="left">Left</option>
                <option value="center">Centre</option>
                <option value="right">Right</option>
              </select>
            </div>
          </div>
        ))}
        {unused.length > 0 && table.columns.length < 12 && (
          <select
            className={input}
            value=""
            onChange={(event) => {
              const column = unused.find((c) => c.key === event.target.value);
              if (column) onChange({ ...table, columns: [...table.columns, { ...column }] });
            }}
          >
            <option value="">+ Add column…</option>
            {unused.map((column) => (
              <option key={column.key} value={column.key}>{column.label}</option>
            ))}
          </select>
        )}
      </div>
    </div>
  );
}

export function PropertiesPanel({
  template,
  info,
  selected,
  onChange,
  onDuplicate,
  onDelete,
  onReorder,
}: {
  template: PrintTemplate;
  info: DocumentInfo;
  selected: DesignElement | null;
  onChange: (template: PrintTemplate) => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onReorder: (direction: 1 | -1) => void;
}) {
  if (!selected) {
    return (
      <div className="space-y-4">
        <PageSettings template={template} onChange={onChange} />
        <p className="rounded-lg bg-slate-50 p-3 text-xs leading-5 text-slate-500">
          Click a block on the page to change it. Drag to move, drag the blue squares to resize. Arrow keys nudge it (Shift = 5 mm), Ctrl+D copies,
          Delete removes, Ctrl+Z undoes.
        </p>
      </div>
    );
  }

  const patch = (values: Partial<DesignElement>) => onChange(updateElement(template, selected.id, values));
  const alignTo = (alignment: 'left' | 'center' | 'right') => onChange(alignElement(template, selected.id, alignment));
  const descendants = followerIds(template, selected.id);
  const anchors = template.elements.filter((e) => e.type === 'table' && e.id !== selected.id && !descendants.has(e.id));
  const tableName = (element: DesignElement) => info.tables.find((t) => t.source === element.table?.source)?.label ?? element.id;
  const isText = selected.type === 'text';

  return (
    // Keyed so half-typed numbers never carry over to another block.
    <div key={selected.id} className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-slate-900">
          {selected.type === 'table' ? tableName(selected) : TYPE_NAMES[selected.type]}
        </h3>
        <div className="flex gap-1">
          <button type="button" title="Bring forward" onClick={() => onReorder(1)} className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50"><ArrowUp className="h-3.5 w-3.5" /></button>
          <button type="button" title="Send backward" onClick={() => onReorder(-1)} className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50"><ArrowDown className="h-3.5 w-3.5" /></button>
          <button type="button" title="Duplicate (Ctrl+D)" onClick={onDuplicate} className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50"><Copy className="h-3.5 w-3.5" /></button>
          <button type="button" title="Delete" onClick={onDelete} className="rounded-lg border border-rose-200 p-1.5 text-rose-600 hover:bg-rose-50"><Trash2 className="h-3.5 w-3.5" /></button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <Label text="Left (mm)"><NumberInput value={selected.x} onChange={(x) => onChange(moveElement(template, selected.id, x, selected.y))} /></Label>
        <Label text="Top (mm)"><NumberInput value={selected.y} onChange={(y) => onChange(moveElement(template, selected.id, selected.x, y))} /></Label>
        <Label text="Width (mm)"><NumberInput value={selected.w} onChange={(w) => onChange(resizeElement(template, selected.id, w, selected.h))} /></Label>
        <Label text={selected.type === 'table' ? 'Max height (mm)' : 'Height (mm)'}><NumberInput value={selected.h} onChange={(h) => onChange(resizeElement(template, selected.id, selected.w, h))} /></Label>
      </div>

      <div>
        <div className="mb-1 text-[11px] font-semibold text-slate-500">Align element on page</div>
        <div className="grid grid-cols-3 gap-1.5">
          <button
            type="button"
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-semibold text-slate-700 shadow-2xs hover:bg-slate-50 hover:text-slate-900 active:bg-slate-100"
            onClick={() => alignTo('left')}
            title="Align element to left edge of page (x = 0)"
          >
            <AlignLeft className="h-3.5 w-3.5" /> Left
          </button>
          <button
            type="button"
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-semibold text-slate-700 shadow-2xs hover:bg-slate-50 hover:text-slate-900 active:bg-slate-100"
            onClick={() => alignTo('center')}
            title="Center element horizontally on page"
          >
            <AlignCenter className="h-3.5 w-3.5" /> Center
          </button>
          <button
            type="button"
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-semibold text-slate-700 shadow-2xs hover:bg-slate-50 hover:text-slate-900 active:bg-slate-100"
            onClick={() => alignTo('right')}
            title="Align element to right edge of page"
          >
            <AlignRight className="h-3.5 w-3.5" /> Right
          </button>
        </div>
      </div>

      {isText && (
        <>
          <Label text="Text">
            <textarea className={`${input} min-h-[96px] font-mono text-xs`} maxLength={5000} value={selected.text ?? ''} onChange={(event) => patch({ text: event.target.value })} />
          </Label>
          <select
            className={input}
            value=""
            onChange={(event) => {
              if (!event.target.value) return;
              const current = selected.text ?? '';
              patch({ text: `${current}${current && !current.endsWith('\n') ? ' ' : ''}{{${event.target.value}}}` });
            }}
          >
            <option value="">+ Insert a field…</option>
            {info.fields.map((field) => (
              <option key={field.key} value={field.key}>{field.label}</option>
            ))}
          </select>
          <p className="text-[11px] leading-4 text-slate-400">A line is hidden when all its fields are empty. Text shrinks if it does not fit the box.</p>
        </>
      )}

      {(isText || selected.type === 'table') && (
        <Label text="Text size (pt), empty = page size">
          <input
            type="number"
            className={input}
            min={4}
            max={72}
            step={0.5}
            value={selected.fontSize ?? ''}
            placeholder={String(template.font.size)}
            onChange={(event) => patch({ fontSize: event.target.value === '' ? null : Math.min(72, Math.max(4, Number(event.target.value))) })}
          />
        </Label>
      )}

      {selected.type === 'table' && <Check label="Bold" checked={!!selected.bold} onChange={(bold) => patch({ bold })} />}

      {isText && (
        <div className="flex flex-wrap gap-1">
          <Toggle title="Bold" on={!!selected.bold} onClick={() => patch({ bold: !selected.bold })}><Bold className="h-4 w-4" /></Toggle>
          <Toggle title="Italic" on={!!selected.italic} onClick={() => patch({ italic: !selected.italic })}><Italic className="h-4 w-4" /></Toggle>
          <Toggle title="Underline" on={!!selected.underline} onClick={() => patch({ underline: !selected.underline })}><Underline className="h-4 w-4" /></Toggle>
          <Toggle title="Capital letters" on={!!selected.uppercase} onClick={() => patch({ uppercase: !selected.uppercase })}><CaseUpper className="h-4 w-4" /></Toggle>
        </div>
      )}

      {(isText || selected.type === 'logo') && (
        <div>
          <div className="mb-1 text-[11px] font-semibold text-slate-500">
            {isText ? 'Text alignment' : 'Logo alignment'}
          </div>
          <div className="flex gap-1">
            <Toggle title="Align left" on={(selected.align ?? 'left') === 'left'} onClick={() => patch({ align: 'left' })}>
              <AlignLeft className="h-4 w-4" />
            </Toggle>
            <Toggle title="Align centre" on={selected.align === 'center'} onClick={() => patch({ align: 'center' })}>
              <AlignCenter className="h-4 w-4" />
            </Toggle>
            <Toggle title="Align right" on={selected.align === 'right'} onClick={() => patch({ align: 'right' })}>
              <AlignRight className="h-4 w-4" />
            </Toggle>
          </div>
        </div>
      )}

      {isText && (
        <Label text="Border">
          <select className={input} value={selected.border ?? 'none'} onChange={(event) => patch({ border: event.target.value as DesignElement['border'] })}>
            <option value="none">None</option>
            <option value="all">Box around</option>
            <option value="top">Line above (signature)</option>
            <option value="bottom">Line below</option>
          </select>
        </Label>
      )}

      {(selected.type === 'line' || selected.type === 'box' || (isText && !!selected.border && selected.border !== 'none')) && (
        <Label text="Line thickness"><NumberInput value={selected.thickness || 1} min={0.5} max={5} onChange={(thickness) => patch({ thickness })} /></Label>
      )}

      {selected.type === 'table' && selected.table && <TableSettings element={selected} info={info} onChange={(table) => patch({ table })} />}

      <div className="space-y-2 border-t border-slate-100 pt-3">
        {anchors.length > 0 && (
          <Label text="Move with a table">
            <select className={input} value={selected.follows ?? ''} onChange={(event) => patch({ follows: event.target.value || null })}>
              <option value="">No, stay where placed</option>
              {anchors.map((anchor) => (
                <option key={anchor.id} value={anchor.id}>Below “{tableName(anchor)}”</option>
              ))}
            </select>
          </Label>
        )}
        {selected.type !== 'table' && !selected.follows && (
          <Label text="Show on (long documents)">
            <select className={input} value={selected.pages ?? 'all'} onChange={(event) => patch({ pages: event.target.value as DesignElement['pages'] })}>
              <option value="all">Every page</option>
              <option value="first">First page only</option>
              <option value="last">Last page only</option>
            </select>
          </Label>
        )}
      </div>
    </div>
  );
}
