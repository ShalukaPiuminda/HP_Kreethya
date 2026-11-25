'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlignCenter, AlignLeft, AlignRight, ArrowLeft, Eye, ImagePlus, LayoutTemplate, LoaderCircle, PenTool, Printer, Redo2, RotateCcw, Ruler, Save, ShieldAlert, Square, Minus, Table2, Type, Undo2, Image as ImageIcon, X } from 'lucide-react';
import { useConfirm } from '@/components/confirm-dialog';
import { OperationNotice } from '@/components/operation-ui';
import { PrintSettingsCard } from '@/components/print-settings-card';
import { withCommonFields, type PrintParty } from '@/components/print-design/custom-print';
import { DesignedDocument } from '@/components/print-design/designed-document';
import { DesignerCanvas } from '@/components/print-design/designer-canvas';
import { PaperSizeControls, PropertiesPanel } from '@/components/print-design/properties-panel';
import { api, getApiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { DOCUMENTS, DOCUMENT_MAP, sampleData } from '@/lib/print-design/catalog';
import { defaultTemplate } from '@/lib/print-design/defaults';
import { alignElement, canStretch, createElement, moveElement, newId, offPageCount, removeElement, reorderElement, scaleToPaper, updateElement } from '@/lib/print-design/edit';
import type { DesignDocumentKey, ElementType, PrintTemplate } from '@/lib/print-design/types';
import { DEFAULT_PRINT_SIZES, fetchPrintSettings } from '@/lib/print-settings';

interface StoredDesign {
  template: PrintTemplate | null;
  active: boolean;
  updated_by: string | null;
  updated_at: string | null;
}

interface History {
  past: PrintTemplate[];
  present: PrintTemplate;
  future: PrintTemplate[];
}

/** The design being edited, tied to the document it belongs to. */
interface Session {
  key: DesignDocumentKey;
  history: History;
  /** JSON of what is saved on the server (or of the untouched standard design). */
  saved: string;
  stored: boolean;
  active: boolean;
  company: PrintParty | null;
  branch: PrintParty | null;
}

const HISTORY_LIMIT = 60;
const button = 'inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40';
const select = 'rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700';

/** The starting design for a document, on the Print Settings paper unless another size is given. */
async function standardDesign(key: DesignDocumentKey, paper?: PrintTemplate['paper']): Promise<PrintTemplate> {
  const paperKey = DOCUMENT_MAP[key].paperKey;
  const rows = await fetchPrintSettings(true);
  const settings = rows.find((row) => row.key === paperKey) ?? DEFAULT_PRINT_SIZES[paperKey];
  return defaultTemplate(key, { ...settings, ...paper });
}

/** Print Settings links here with ?document=... */
function requestedDocument(): DesignDocumentKey {
  if (typeof window === 'undefined') return 'sales_invoice';
  const key = new URLSearchParams(window.location.search).get('document');
  return key && key in DOCUMENT_MAP ? (key as DesignDocumentKey) : 'sales_invoice';
}

/** Print Designer or Print Settings tab */
function requestedTab(): 'designer' | 'settings' {
  if (typeof window === 'undefined') return 'designer';
  return new URLSearchParams(window.location.search).get('tab') === 'settings' ? 'settings' : 'designer';
}

export default function PrintDesignerPage() {
  const { isDeveloper } = useAuth();

  if (!isDeveloper) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-16 text-center text-slate-500">
        <ShieldAlert className="mx-auto mb-3 h-8 w-8 text-slate-300" />
        This page is only available to the developer account.
      </div>
    );
  }

  return <PrintDesigner />;
}

function PrintDesigner() {
  const confirm = useConfirm();
  const [activeTab, setActiveTab] = useState<'designer' | 'settings'>(requestedTab);
  const [docKey, setDocKey] = useState<DesignDocumentKey>(requestedDocument);
  // The latest paper-size change; only offered while no other edit has happened since.
  const [paperChange, setPaperChange] = useState<{ from: PrintTemplate['paper']; result: PrintTemplate } | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [activeKeys, setActiveKeys] = useState<string[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mode, setMode] = useState<'design' | 'preview'>('design');
  const [zoom, setZoom] = useState(1);
  const [snap, setSnap] = useState(1);
  const [sampleRows, setSampleRows] = useState(3);
  const [background, setBackground] = useState<{ url: string; opacity: number } | null>(null);
  const [showRulers, setShowRulers] = useState(true);
  const [printRequested, setPrintRequested] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const [design, active, index] = await Promise.all([
          api.get<StoredDesign>(`/v1/developer/print-designs/${docKey}`),
          api.get<{ company: PrintParty | null; branch: PrintParty | null }>(`/v1/print-designs/${docKey}`),
          api.get<{ document_key: string; active: boolean }[]>('/v1/developer/print-designs'),
        ]);
        const template = design.data?.template ?? (await standardDesign(docKey));
        if (!live) return;
        setActiveKeys((index.data ?? []).filter((row) => row.active).map((row) => row.document_key));
        setSession({
          key: docKey,
          history: { past: [], present: template, future: [] },
          saved: JSON.stringify(template),
          stored: !!design.data?.template,
          active: !!design.data?.active,
          company: active.data?.company ?? null,
          branch: active.data?.branch ?? null,
        });
      } catch (error) {
        if (live) setNotice({ type: 'error', text: getApiErrorMessage(error) });
      }
    })();
    return () => {
      live = false;
    };
  }, [docKey, reload]);

  const ready = session?.key === docKey ? session : null;
  const template = ready?.history.present ?? null;
  const info = DOCUMENT_MAP[docKey];
  const dirty = !!ready && JSON.stringify(ready.history.present) !== ready.saved;
  const selected = template?.elements.find((element) => element.id === selectedId) ?? null;
  const company = ready?.company;
  const branch = ready?.branch;
  const data = useMemo(
    // Documents that track reprints show a sample "REPRINT" mark so it can be placed.
    () => withCommonFields(sampleData(docKey, sampleRows), company, branch, DOCUMENT_MAP[docKey].fields.some((f) => f.key === 'reprint') ? 1 : 0),
    [docKey, sampleRows, company, branch]
  );

  // ----- editing + undo -----
  const editHistory = useCallback((change: (history: History) => History) => {
    setSession((current) => (current ? { ...current, history: change(current.history) } : current));
  }, []);
  const apply = useCallback(
    (next: PrintTemplate) =>
      editHistory((h) => (next === h.present ? h : { past: [...h.past, h.present].slice(-HISTORY_LIMIT), present: next, future: [] })),
    [editHistory]
  );
  const preview = useCallback((next: PrintTemplate) => editHistory((h) => ({ ...h, present: next })), [editHistory]);
  const commit = useCallback(
    (before: PrintTemplate) => editHistory((h) => ({ past: [...h.past, before].slice(-HISTORY_LIMIT), present: h.present, future: [] })),
    [editHistory]
  );
  const undo = useCallback(
    () => editHistory((h) => (h.past.length ? { past: h.past.slice(0, -1), present: h.past[h.past.length - 1], future: [h.present, ...h.future] } : h)),
    [editHistory]
  );
  const redo = useCallback(
    () => editHistory((h) => (h.future.length ? { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1) } : h)),
    [editHistory]
  );

  const add = (type: ElementType, options?: { text?: string; source?: string }) => {
    if (!template) return;
    const element = createElement(template, info, type, options);
    apply({ ...template, elements: [...template.elements, element] });
    setSelectedId(element.id);
    setMode('design');
  };
  const duplicate = useCallback(() => {
    if (!template || !selected) return;
    const copy = { ...structuredClone(selected), id: newId(template, selected.type), x: selected.x + 3, y: selected.y + 3 };
    apply({ ...template, elements: [...template.elements, copy] });
    setSelectedId(copy.id);
  }, [template, selected, apply]);
  const remove = useCallback(() => {
    if (!template || !selected) return;
    apply(removeElement(template, selected.id));
    setSelectedId(null);
  }, [template, selected, apply]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (mode !== 'design' || target.closest('input, textarea, select, [role="dialog"]')) return;
      const command = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      if (command && key === 'z') {
        event.preventDefault();
        if (event.shiftKey) redo();
        else undo();
      } else if (command && key === 'y') {
        event.preventDefault();
        redo();
      } else if (!selected || !template) {
        return;
      } else if (command && key === 'd') {
        event.preventDefault();
        duplicate();
      } else if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault();
        remove();
      } else if (event.key === 'Escape') {
        setSelectedId(null);
      } else if (event.key.startsWith('Arrow')) {
        event.preventDefault();
        const step = event.shiftKey ? 5 : snap || 0.5;
        const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
        const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0;
        apply(moveElement(template, selected.id, selected.x + dx, selected.y + dy));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mode, selected, template, snap, apply, undo, redo, duplicate, remove]);

  // ----- paper size -----
  const resized = template && paperChange?.result === template ? paperChange.from : null;
  const offPage = template ? offPageCount(template) : 0;
  const changePaper = (paper: PrintTemplate['paper']) => {
    if (!template) return;
    const next = { ...template, paper };
    const dimensionChanged = template.paper.width_mm !== paper.width_mm || template.paper.height_mm !== paper.height_mm;
    if (dimensionChanged) {
      setPaperChange({ from: resized ?? template.paper, result: next });
    }
    apply(next);
  };
  const rebuildForPaper = async () => {
    if (!template) return;
    try {
      apply(await standardDesign(docKey, template.paper));
      setSelectedId(null);
    } catch (error) {
      setNotice({ type: 'error', text: getApiErrorMessage(error) });
    }
  };
  const sizeName = (paper: PrintTemplate['paper']) => `${paper.width_mm} × ${paper.height_mm || 'roll'} mm`;

  // ----- leaving / printing -----
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  useEffect(() => {
    if (!printRequested || mode !== 'preview') return;
    const timer = window.setTimeout(() => {
      setPrintRequested(false);
      window.print();
    }, 400);
    return () => window.clearTimeout(timer);
  }, [printRequested, mode]);

  const discardOk = async () =>
    !dirty ||
    (await confirm({
      title: 'Discard unsaved changes?',
      message: `Your changes to “${info.label}” have not been saved.`,
      confirmLabel: 'Discard',
      tone: 'warning',
    }));

  const changeDocument = async (key: DesignDocumentKey) => {
    if (key === docKey || !(await discardOk())) return;
    setSelectedId(null);
    setNotice(null);
    setBackground(null);
    setSession(null);
    setDocKey(key);
  };

  const save = async (active: boolean) => {
    if (!template) return;
    if (active && !ready?.active) {
      const ok = await confirm({
        title: 'Print with this design?',
        message: `Everyone on this system will print “${info.label}” with your design. Check the preview and a test print first.`,
        confirmLabel: 'Use this design',
        tone: 'primary',
      });
      if (!ok) return;
    }
    setBusy(true);
    try {
      const res = await api.put(`/v1/developer/print-designs/${docKey}`, { active, template: template as unknown as Record<string, unknown> });
      setSession((current) => (current ? { ...current, saved: JSON.stringify(template), stored: true, active } : current));
      setActiveKeys((keys) => (active ? [...new Set([...keys, docKey])] : keys.filter((key) => key !== docKey)));
      setNotice({ type: 'success', text: res.message || 'Design saved.' });
    } catch (error) {
      setNotice({ type: 'error', text: getApiErrorMessage(error) });
    } finally {
      setBusy(false);
    }
  };

  const removeDesign = async () => {
    const ok = await confirm({
      title: 'Delete this design?',
      message: `“${info.label}” will print with the standard layout again and your design is deleted.`,
      confirmLabel: 'Delete design',
      tone: 'warning',
    });
    if (!ok) return;
    setBusy(true);
    try {
      const res = await api.delete(`/v1/developer/print-designs/${docKey}`);
      setNotice({ type: 'success', text: res.message || 'Design removed.' });
      setSelectedId(null);
      setSession(null);
      setReload((n) => n + 1);
    } catch (error) {
      setNotice({ type: 'error', text: getApiErrorMessage(error) });
    } finally {
      setBusy(false);
    }
  };

  const startOver = async () => {
    const ok = await confirm({
      title: 'Start again from the standard design?',
      message: 'All blocks are put back to the starting design, using the paper size from Print Settings. You can undo this.',
      confirmLabel: 'Start again',
      tone: 'warning',
    });
    if (!ok) return;
    try {
      apply(await standardDesign(docKey));
      setSelectedId(null);
    } catch (error) {
      setNotice({ type: 'error', text: getApiErrorMessage(error) });
    }
  };

  const chooseBackground = (file: File | undefined) => {
    if (!file) return;
    setBackground({ url: URL.createObjectURL(file), opacity: 0.5 });
  };
  useEffect(() => {
    const url = background?.url;
    return () => {
      if (url) window.setTimeout(() => URL.revokeObjectURL(url), 0);
    };
  }, [background?.url]);

  return (
    <div className="space-y-4 print:space-y-0">
      <div className="space-y-4 print:hidden">
        <div className="flex items-center gap-2.5">
          <Link
            href="/dashboard/developer"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-slate-800"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Feature Control
          </Link>
          <span className="text-slate-300">/</span>
          <h1 className="text-base font-bold text-slate-900">Print Designer</h1>
        </div>

        <nav className="border-b border-slate-200" aria-label="Print configuration sections">
          <div className="-mb-px flex gap-2 overflow-x-auto" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'designer'}
              onClick={() => setActiveTab('designer')}
              className={`inline-flex shrink-0 items-center gap-2 border-b-2 px-3 py-2.5 text-sm font-semibold transition ${
                activeTab === 'designer'
                  ? 'border-indigo-600 text-indigo-700'
                  : 'border-transparent text-slate-500 hover:border-slate-300 hover:text-slate-800'
              }`}
            >
              <LayoutTemplate className="h-4 w-4" aria-hidden />
              Print Designer
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'settings'}
              onClick={() => setActiveTab('settings')}
              className={`inline-flex shrink-0 items-center gap-2 border-b-2 px-3 py-2.5 text-sm font-semibold transition ${
                activeTab === 'settings'
                  ? 'border-indigo-600 text-indigo-700'
                  : 'border-transparent text-slate-500 hover:border-slate-300 hover:text-slate-800'
              }`}
            >
              <Printer className="h-4 w-4" aria-hidden />
              Print Settings
            </button>
          </div>
        </nav>

        {activeTab === 'settings' ? (
          <PrintSettingsCard
            onOpenDesigner={(key) => {
              if (key && key in DOCUMENT_MAP) {
                void changeDocument(key as DesignDocumentKey);
              }
              setActiveTab('designer');
            }}
          />
        ) : (
          <>
            {notice && <OperationNotice type={notice.type}>{notice.text}</OperationNotice>}

        <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
          <select className={select} value={docKey} aria-label="Document" onChange={(event) => void changeDocument(event.target.value as DesignDocumentKey)}>
            {DOCUMENTS.map((document) => (
              <option key={document.key} value={document.key}>
                {activeKeys.includes(document.key) ? '● ' : ''}{document.label}
              </option>
            ))}
          </select>
          <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${ready?.active ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-600'}`}>
            {ready?.active ? 'Printing: your design' : ready?.stored ? 'Printing: standard (draft saved)' : 'Printing: standard'}
          </span>
          {dirty && <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-bold text-amber-700">Unsaved changes</span>}
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {ready?.stored && (
              <button type="button" className={button} disabled={busy} onClick={() => void removeDesign()}>
                <X className="h-4 w-4" /> Delete design
              </button>
            )}
            <button type="button" className={button} disabled={!ready || busy} onClick={() => void save(false)}>
              <Save className="h-4 w-4" /> {ready?.active ? 'Switch off (keep draft)' : 'Save draft'}
            </button>
            <button
              type="button"
              disabled={!ready || busy || (ready.active && !dirty)}
              onClick={() => void save(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40"
            >
              {busy ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Printer className="h-4 w-4" />}
              {ready?.active ? 'Save changes' : 'Save & use for printing'}
            </button>
          </div>
        </div>

        {template && (
          <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
            <PaperSizeControls key={docKey} paper={template.paper} onChange={changePaper} />
            {(resized || offPage > 0) && (
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
                <span className="mr-auto">
                  {resized ? `Paper changed from ${sizeName(resized)} to ${sizeName(template.paper)}. ` : ''}
                  {offPage > 0 ? `${offPage} block${offPage === 1 ? ' is' : 's are'} off the page.` : 'Fit the blocks to the new size?'}
                </span>
                {resized && canStretch(resized, template.paper) && (
                  <button type="button" className={button} onClick={() => apply(scaleToPaper(template, resized))}>
                    Stretch my blocks to fit
                  </button>
                )}
                <button type="button" className={button} onClick={() => void rebuildForPaper()}>
                  Arrange the standard layout for this size
                </button>
              </div>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1">
            {(['design', 'preview'] as const).map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => setMode(value)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-semibold capitalize ${mode === value ? 'bg-slate-950 text-white' : 'text-slate-600'}`}
              >
                {value === 'design' ? <PenTool className="h-4 w-4" /> : <Eye className="h-4 w-4" />} {value}
              </button>
            ))}
          </div>
          <select className={select} value={zoom} aria-label="Zoom" onChange={(event) => setZoom(Number(event.target.value))}>
            {[0.5, 0.75, 1, 1.25, 1.5, 2].map((value) => (
              <option key={value} value={value}>{value * 100}%</option>
            ))}
          </select>
          {info.tables.length > 0 && (
            <select className={select} value={sampleRows} aria-label="Sample rows" onChange={(event) => setSampleRows(Number(event.target.value))}>
              {[1, 3, 8, 15, 40].map((value) => (
                <option key={value} value={value}>{value} sample row{value === 1 ? '' : 's'}</option>
              ))}
            </select>
          )}
          <button
            type="button"
            className={button}
            disabled={!ready}
            onClick={() => {
              setMode('preview');
              setPrintRequested(true);
            }}
          >
            <Printer className="h-4 w-4" /> Test print
          </button>
          {mode === 'design' && (
            <>
              <button type="button" className={button} disabled={!ready?.history.past.length} onClick={undo} title="Undo (Ctrl+Z)"><Undo2 className="h-4 w-4" /></button>
              <button type="button" className={button} disabled={!ready?.history.future.length} onClick={redo} title="Redo (Ctrl+Y)"><Redo2 className="h-4 w-4" /></button>
              <select className={select} value={snap} aria-label="Snap to grid" onChange={(event) => setSnap(Number(event.target.value))}>
                <option value={0}>No snap</option>
                <option value={0.5}>Snap 0.5 mm</option>
                <option value={1}>Snap 1 mm</option>
                <option value={5}>Snap 5 mm</option>
              </select>
              <button
                type="button"
                className={`${button} ${showRulers ? 'border-indigo-300 bg-indigo-50 text-indigo-700' : ''}`}
                onClick={() => setShowRulers(!showRulers)}
                title={showRulers ? 'Hide millimeter rulers' : 'Show millimeter rulers'}
              >
                <Ruler className="h-4 w-4" /> Rulers
              </button>
              <button type="button" className={button} disabled={!ready} onClick={() => void startOver()}>
                <RotateCcw className="h-4 w-4" /> Start again
              </button>
            </>
          )}
        </div>

        {mode === 'design' && ready && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-bold uppercase tracking-wide text-slate-500">Add</span>
            <button type="button" className={button} onClick={() => add('text')}><Type className="h-4 w-4" /> Text</button>
            <select
              className={select}
              value=""
              aria-label="Add a data field"
              onChange={(event) => {
                const field = info.fields.find((item) => item.key === event.target.value);
                if (field) add('text', { text: `${field.label.replace(/ \(.*\)$/, '')}: {{${field.key}}}` });
              }}
            >
              <option value="">Data field…</option>
              {info.fields.map((field) => (
                <option key={field.key} value={field.key}>{field.label}</option>
              ))}
            </select>
            <button type="button" className={button} onClick={() => add('logo')}><ImageIcon className="h-4 w-4" /> Logo</button>
            <button type="button" className={button} onClick={() => add('line')}><Minus className="h-4 w-4" /> Line</button>
            <button type="button" className={button} onClick={() => add('box')}><Square className="h-4 w-4" /> Box</button>
            {info.tables.map((table) => (
              <button key={table.source} type="button" className={button} onClick={() => add('table', { source: table.source })}>
                <Table2 className="h-4 w-4" /> {table.label}
              </button>
            ))}
            <span className="ml-auto flex items-center gap-2">
              <label className={`${button} cursor-pointer`} title="Show a scan of a pre-printed form behind the page while designing. It is not printed or saved.">
                <ImagePlus className="h-4 w-4" /> {background ? 'Change form scan' : 'Trace a form scan'}
                <input type="file" accept="image/*" className="hidden" onChange={(event) => { chooseBackground(event.target.files?.[0]); event.target.value = ''; }} />
              </label>
              {background && (
                <>
                  <input type="range" min={0.1} max={1} step={0.1} value={background.opacity} aria-label="Scan strength" onChange={(event) => setBackground({ ...background, opacity: Number(event.target.value) })} />
                  <button type="button" className={button} onClick={() => setBackground(null)} title="Remove scan"><X className="h-4 w-4" /></button>
                </>
              )}
            </span>
          </div>
        )}

        {mode === 'design' && ready && template && selected && (
          <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-indigo-200/80 bg-indigo-50/50 p-2.5 shadow-xs">
            <span className="rounded-lg bg-indigo-600 px-2.5 py-1 text-xs font-bold uppercase tracking-wider text-white">
              {selected.type === 'table' ? (info.tables.find((t) => t.source === selected.table?.source)?.label ?? 'Table') : selected.type}
            </span>
            <span className="text-xs font-bold text-slate-600">Align:</span>
            <div className="inline-flex rounded-xl border border-slate-200 bg-white p-0.5 shadow-2xs">
              <button
                type="button"
                className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                onClick={() => apply(alignElement(template, selected.id, 'left'))}
                title="Align element to left edge (x = 0)"
              >
                <AlignLeft className="h-3.5 w-3.5" /> Left
              </button>
              <button
                type="button"
                className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                onClick={() => apply(alignElement(template, selected.id, 'center'))}
                title="Center element horizontally on page"
              >
                <AlignCenter className="h-3.5 w-3.5" /> Center
              </button>
              <button
                type="button"
                className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                onClick={() => apply(alignElement(template, selected.id, 'right'))}
                title="Align element to right edge"
              >
                <AlignRight className="h-3.5 w-3.5" /> Right
              </button>
            </div>

            {(selected.type === 'text' || selected.type === 'logo') && (
              <>
                <div className="mx-1 h-5 w-px bg-slate-300" />
                <span className="text-xs font-bold text-slate-600">{selected.type === 'text' ? 'Text:' : 'Content:'}</span>
                <div className="inline-flex rounded-xl border border-slate-200 bg-white p-0.5 shadow-2xs">
                  <button
                    type="button"
                    className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold ${
                      (selected.align ?? 'left') === 'left' ? 'bg-indigo-600 text-white' : 'text-slate-700 hover:bg-slate-100'
                    }`}
                    onClick={() => apply(updateElement(template, selected.id, { align: 'left' }))}
                    title="Align text left"
                  >
                    <AlignLeft className="h-3.5 w-3.5" /> Left
                  </button>
                  <button
                    type="button"
                    className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold ${
                      selected.align === 'center' ? 'bg-indigo-600 text-white' : 'text-slate-700 hover:bg-slate-100'
                    }`}
                    onClick={() => apply(updateElement(template, selected.id, { align: 'center' }))}
                    title="Align text center"
                  >
                    <AlignCenter className="h-3.5 w-3.5" /> Center
                  </button>
                  <button
                    type="button"
                    className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold ${
                      selected.align === 'right' ? 'bg-indigo-600 text-white' : 'text-slate-700 hover:bg-slate-100'
                    }`}
                    onClick={() => apply(updateElement(template, selected.id, { align: 'right' }))}
                    title="Align text right"
                  >
                    <AlignRight className="h-3.5 w-3.5" /> Right
                  </button>
                </div>
              </>
            )}

            <div className="ml-auto flex items-center gap-2 text-xs text-slate-500">
              <span>Position: <strong className="font-semibold text-slate-700">{selected.x} × {selected.y}</strong> mm</span>
              <span>·</span>
              <span>Size: <strong className="font-semibold text-slate-700">{selected.w} × {selected.h}</strong> mm</span>
            </div>
          </div>
        )}
          </>
        )}
      </div>

      {activeTab === 'designer' && (
        !template ? (
          <div className="flex items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white p-16 text-sm text-slate-400 print:hidden">
            <LoaderCircle className="h-4 w-4 animate-spin" /> Loading design...
          </div>
        ) : mode === 'design' ? (
          <div className="grid gap-4 print:hidden xl:grid-cols-[minmax(0,1fr)_320px]">
            <div className="max-h-[80vh] overflow-auto rounded-2xl border border-slate-200 bg-slate-100 p-6">
              <DesignerCanvas
                template={template}
                data={data}
                selectedId={selectedId}
                zoom={zoom}
                snap={snap}
                background={background}
                showRulers={showRulers}
                onSelect={setSelectedId}
                onChange={preview}
                onCommit={commit}
              />
            </div>
            <aside className="max-h-[80vh] overflow-auto rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <PropertiesPanel
                template={template}
                info={info}
                selected={selected}
                onChange={apply}
                onDuplicate={duplicate}
                onDelete={remove}
                onReorder={(direction) => selected && apply(reorderElement(template, selected.id, direction))}
              />
            </aside>
          </div>
        ) : (
          <div className="overflow-auto rounded-2xl border border-slate-200 bg-slate-100 p-6 print:overflow-visible print:rounded-none print:border-0 print:bg-white print:p-0">
            <div className="mx-auto w-fit [zoom:var(--preview-zoom)] print:m-0 print:w-auto print:[zoom:1]" style={{ '--preview-zoom': zoom } as React.CSSProperties}>
              <DesignedDocument template={template} data={data} />
            </div>
          </div>
        )
      )}
    </div>
  );
}
