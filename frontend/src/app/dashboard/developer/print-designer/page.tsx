'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Banknote, Copy, Eye, ImagePlus, LayoutTemplate, LoaderCircle, Maximize2, Minimize2, PanelLeftClose, PanelLeftOpen, PanelRightClose, PanelRightOpen, PenTool, Printer, Redo2, RotateCcw, Ruler, Save, ShieldAlert, Square, Minus, Table2, Type, Undo2, Image as ImageIcon, X, ZoomIn, ZoomOut } from 'lucide-react';
import { useConfirm } from '@/components/confirm-dialog';
import { OperationNotice } from '@/components/operation-ui';
import { PrintSettingsCard } from '@/components/print-settings-card';
import { withCommonFields, type PrintParty } from '@/components/print-design/custom-print';
import { DesignedDocument } from '@/components/print-design/designed-document';
import { DesignerCanvas } from '@/components/print-design/designer-canvas';
import { PropertiesPanel } from '@/components/print-design/properties-panel';
import { api, getApiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { DESIGNER_DOCUMENTS, DOCUMENT_MAP, documentInfo, sampleData } from '@/lib/print-design/catalog';
import type { PaymentBankAccount, PaymentOptions } from '@/lib/payment-options';
import { defaultTemplate } from '@/lib/print-design/defaults';
import { createElement, moveElement, newId, offPageCount, removeElement, reorderElement, scaleToPaper } from '@/lib/print-design/edit';
import { isChequeKey, type DesignDocumentKey, type ElementType, type PrintTemplate } from '@/lib/print-design/types';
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

/** The starting design for a document, on the Print Settings paper unless another size is given. */
async function standardDesign(key: DesignDocumentKey, paper?: PrintTemplate['paper']): Promise<PrintTemplate> {
  const paperKey = documentInfo(key).paperKey;
  const rows = await fetchPrintSettings(true);
  const settings = rows.find((row) => row.key === paperKey) ?? DEFAULT_PRINT_SIZES[paperKey];
  return defaultTemplate(key, { ...settings, ...paper });
}

type Tab = 'designer' | 'cheques' | 'settings';

/** Print Settings and the cheque print page link here with ?document=... */
function requestedDocument(): DesignDocumentKey | null {
  if (typeof window === 'undefined') return null;
  const key = new URLSearchParams(window.location.search).get('document');
  return key && (key in DOCUMENT_MAP || isChequeKey(key)) ? (key as DesignDocumentKey) : null;
}

/** Designer, Cheques or Print Settings tab (?tab=..., or the tab of the requested document). */
function requestedTab(isDeveloper: boolean): Tab {
  if (typeof window === 'undefined') return 'designer';
  const tab = new URLSearchParams(window.location.search).get('tab');
  if (tab === 'settings' && isDeveloper) return 'settings';
  const requested = requestedDocument();
  return tab === 'cheques' || (requested && isChequeKey(requested)) ? 'cheques' : 'designer';
}

export default function PrintDesignerPage() {
  const { featureEnabled, hasPermission } = useAuth();

  if (!featureEnabled('print_designer') || !hasPermission('print-designer', 'can_update')) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-16 text-center text-slate-500">
        <ShieldAlert className="mx-auto mb-3 h-8 w-8 text-slate-300" />
        Print Designer is unavailable for your account.
      </div>
    );
  }

  return <PrintDesigner />;
}

function PrintDesigner() {
  const { isDeveloper, hasPermission } = useAuth();
  const designApi = isDeveloper ? '/v1/developer/print-designs' : '/v1/print-designer';
  const confirm = useConfirm();
  const [activeTab, setActiveTab] = useState<Tab>(() => requestedTab(isDeveloper));
  // The Designer tab and the Cheques tab each remember the document they edit.
  const [regularKey, setRegularKey] = useState<DesignDocumentKey>(() => {
    const key = requestedDocument();
    return key && !isChequeKey(key) ? key : 'sales_invoice';
  });
  const [chequeKey, setChequeKey] = useState<DesignDocumentKey>(() => {
    const key = requestedDocument();
    return key && isChequeKey(key) ? key : 'cheque';
  });
  const [bankAccounts, setBankAccounts] = useState<PaymentBankAccount[]>([]);
  const docKey = activeTab === 'cheques' ? chequeKey : regularKey;
  /** The canvas editor is shown on the Designer and Cheques tabs. */
  const studio = activeTab !== 'settings';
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
  const [showLeftTools, setShowLeftTools] = useState(true);
  const [showRightInspector, setShowRightInspector] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const viewportRef = useRef<HTMLDivElement>(null);
  const [printRequested, setPrintRequested] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const toggleFullscreen = useCallback(() => {
    if (!document.fullscreenElement) {
      void document.documentElement.requestFullscreen().catch(() => {});
      setIsFullscreen(true);
    } else {
      if (document.exitFullscreen) void document.exitFullscreen().catch(() => {});
      setIsFullscreen(false);
    }
  }, []);

  // Our bank accounts: each can have its own cheque layout.
  useEffect(() => {
    let live = true;
    api
      .get<PaymentOptions>('/v1/payment-options')
      .then((res) => live && setBankAccounts(res.data?.bank_accounts ?? []))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    const handleFsChange = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', handleFsChange);
    return () => document.removeEventListener('fullscreenchange', handleFsChange);
  }, []);

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const [design, active, index] = await Promise.all([
          api.get<StoredDesign>(`${designApi}/${docKey}`),
          api.get<{ company: PrintParty | null; branch: PrintParty | null }>(`/v1/print-designs/${docKey}`),
          api.get<{ document_key: string; active: boolean }[]>(designApi),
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
  }, [designApi, docKey, reload]);

  const ready = session?.key === docKey ? session : null;
  const template = ready?.history.present ?? null;
  const info = documentInfo(docKey);
  const dirty = !!ready && JSON.stringify(ready.history.present) !== ready.saved;
  const selected = template?.elements.find((element) => element.id === selectedId) ?? null;
  const company = ready?.company;
  const branch = ready?.branch;
  const data = useMemo(
    // Documents that track reprints show a sample "REPRINT" mark so it can be placed.
    () => withCommonFields(sampleData(docKey, sampleRows), company, branch, documentInfo(docKey).fields.some((f) => f.key === 'reprint') ? 1 : 0),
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

  const fitToScreen = useCallback(() => {
    if (!viewportRef.current || !ready) return;
    const rect = viewportRef.current.getBoundingClientRect();
    const availableWidth = rect.width - 64;
    const availableHeight = rect.height - 64;
    const paperWidthPx = (ready.history.present.paper.width_mm * 96) / 25.4;
    const hMm = ready.history.present.paper.height_mm > 0 ? ready.history.present.paper.height_mm : 160;
    const paperHeightPx = (hMm * 96) / 25.4;
    const scaleX = availableWidth / paperWidthPx;
    const scaleY = availableHeight / paperHeightPx;
    const fit = Math.min(scaleX, scaleY, 2);
    setZoom(Math.max(0.25, Math.round(fit * 20) / 20));
  }, [ready]);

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
    if (isChequeKey(key)) {
      setChequeKey(key);
      setActiveTab('cheques');
    } else {
      setRegularKey(key);
    }
  };

  const switchTab = async (tab: Tab) => {
    if (tab === activeTab) return;
    const nextKey = tab === 'cheques' ? chequeKey : regularKey;
    if (nextKey !== docKey) {
      if (!(await discardOk())) return;
      setSelectedId(null);
      setBackground(null);
      setSession(null);
    }
    setNotice(null);
    setActiveTab(tab);
  };

  /** A bank without its own layout starts from the default cheque layout. */
  const copyDefaultCheque = async () => {
    if (!template) return;
    try {
      const res = await api.get<StoredDesign>(`${designApi}/cheque`);
      apply(res.data?.template ?? (await standardDesign('cheque')));
      setSelectedId(null);
      setNotice({ type: 'success', text: 'Default cheque layout copied. Adjust it for this bank and save.' });
    } catch (error) {
      setNotice({ type: 'error', text: getApiErrorMessage(error) });
    }
  };
  const chequeBankKey = activeTab === 'cheques' && docKey !== 'cheque';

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
      const res = await api.put(`${designApi}/${docKey}`, { active, template: template as unknown as Record<string, unknown> });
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
      const res = await api.delete(`${designApi}/${docKey}`);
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
    <div className={`flex flex-col h-full w-full bg-white overflow-hidden print:h-auto print:min-h-0 print:border-none print:shadow-none print:bg-white print:overflow-visible ${isFullscreen ? 'fixed inset-0 z-50' : ''}`}>
      {/* 1. TOP STUDIO APP BAR (Unified command header) */}
      <header className="h-14 shrink-0 bg-white border-b border-slate-200 px-3 sm:px-4 flex items-center justify-between gap-2 z-30 select-none print:hidden overflow-x-auto no-scrollbar">
        {/* Left Section: Back link, Document selector, status, tabs */}
        <div className="flex items-center gap-2 sm:gap-2.5 min-w-0 shrink-0">
          <Link
            href={isDeveloper ? "/dashboard/developer" : "/dashboard"}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900"
            title={isDeveloper ? "Back to Feature Control" : "Back to Dashboard"}
          >
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <span className="text-sm font-bold text-slate-800 shrink-0 hidden sm:inline">Print Designer</span>
          <div className="h-4 w-px bg-slate-200 hidden sm:block" />
          {activeTab === 'cheques' && (
            <select
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-800 shadow-2xs focus:border-indigo-500 focus:outline-none"
              value={docKey}
              aria-label="Bank account layout"
              onChange={(event) => void changeDocument(event.target.value as DesignDocumentKey)}
            >
              <option value="cheque">{activeKeys.includes('cheque') ? '● ' : ''}Default cheque layout</option>
              {bankAccounts.map((bank) => {
                const key = `cheque_bank_${bank.id}`;
                return (
                  <option key={key} value={key}>
                    {activeKeys.includes(key) ? '● ' : ''}{bank.bank_name} · {bank.account_no}
                  </option>
                );
              })}
            </select>
          )}
          {activeTab !== 'cheques' && (
            <select
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-800 shadow-2xs focus:border-indigo-500 focus:outline-none"
              value={docKey}
              aria-label="Document"
              onChange={(event) => void changeDocument(event.target.value as DesignDocumentKey)}
            >
              {DESIGNER_DOCUMENTS.map((document) => (
                <option key={document.key} value={document.key}>
                  {activeKeys.includes(document.key) ? '● ' : ''}{document.label}
                </option>
              ))}
            </select>
          )}
          {studio && (
            <span
              className={`hidden sm:inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold ${
                ready?.active
                  ? 'bg-emerald-100 text-emerald-700'
                  : ready?.stored
                  ? 'bg-amber-100 text-amber-700'
                  : 'bg-slate-100 text-slate-600'
              }`}
            >
              {ready?.active ? '● Live' : ready?.stored ? '● Draft' : chequeBankKey ? 'Uses default' : 'Standard'}
            </span>
          )}
          {studio && chequeBankKey && ready && !ready.stored && (
            <button
              type="button"
              onClick={() => void copyDefaultCheque()}
              className="hidden md:inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2 py-1 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-100"
              title="Start this bank's layout from the default cheque layout"
            >
              <Copy className="h-3.5 w-3.5" />
              Copy default
            </button>
          )}
          {activeTab === 'cheques' && (
            <Link
              href="/dashboard/print-cheques"
              className="hidden md:inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
              title="Go to Administration > Print Cheques"
            >
              <Printer className="h-3.5 w-3.5" />
              Print cheques
            </Link>
          )}
          {studio && dirty && (
            <span className="hidden sm:inline-flex rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-700">
              Unsaved
            </span>
          )}

          <div className="h-4 w-px bg-slate-200 hidden md:block" />

          {/* Section Tabs */}
          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
            <button
              type="button"
              onClick={() => void switchTab('designer')}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                activeTab === 'designer'
                  ? 'bg-white text-indigo-700 shadow-2xs font-bold'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <LayoutTemplate className="h-3.5 w-3.5" />
              <span>Designer</span>
            </button>
            <button
              type="button"
              onClick={() => void switchTab('cheques')}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                activeTab === 'cheques'
                  ? 'bg-white text-indigo-700 shadow-2xs font-bold'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <Banknote className="h-3.5 w-3.5" />
              <span>Cheques</span>
            </button>
            {isDeveloper && <button
              type="button"
              onClick={() => void switchTab('settings')}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                activeTab === 'settings'
                  ? 'bg-white text-indigo-700 shadow-2xs font-bold'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <Printer className="h-3.5 w-3.5" />
              <span>Print Settings</span>
            </button>}
          </div>
        </div>

        {/* Center Section: View Mode, History, Zoom, Snap, Rulers */}
        {studio && (
          <div className="flex items-center gap-1.5 shrink-0">
            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
              {(['design', 'preview'] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setMode(value)}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold capitalize transition ${
                    mode === value ? 'bg-white text-slate-900 shadow-2xs font-bold' : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  {value === 'design' ? <PenTool className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  <span>{value}</span>
                </button>
              ))}
            </div>

            {mode === 'design' && (
              <div className="flex items-center gap-0.5 border-l border-slate-200 pl-1.5">
                <button
                  type="button"
                  className="rounded-lg p-1 text-slate-600 hover:bg-slate-100 disabled:opacity-30"
                  disabled={!ready?.history.past.length}
                  onClick={undo}
                  title="Undo (Ctrl+Z)"
                >
                  <Undo2 className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  className="rounded-lg p-1 text-slate-600 hover:bg-slate-100 disabled:opacity-30"
                  disabled={!ready?.history.future.length}
                  onClick={redo}
                  title="Redo (Ctrl+Y)"
                >
                  <Redo2 className="h-4 w-4" />
                </button>
              </div>
            )}

            <div className="flex items-center gap-1 border-l border-slate-200 pl-1.5">
              <button
                type="button"
                className="rounded-md border border-slate-200 bg-white p-1 text-slate-600 hover:bg-slate-50"
                title="Zoom out"
                onClick={() => setZoom((z) => Math.max(0.25, Math.round((z - 0.1) * 10) / 10))}
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </button>
              <select
                className="rounded-md border border-slate-200 bg-white px-1.5 py-1 text-xs font-semibold text-slate-700 shadow-2xs"
                value={zoom}
                aria-label="Zoom"
                onChange={(event) => setZoom(Number(event.target.value))}
              >
                {[0.3, 0.5, 0.75, 1, 1.25, 1.5, 2].map((value) => (
                  <option key={value} value={value}>{Math.round(value * 100)}%</option>
                ))}
              </select>
              <button
                type="button"
                className="rounded-md border border-slate-200 bg-white p-1 text-slate-600 hover:bg-slate-50"
                title="Zoom in"
                onClick={() => setZoom((z) => Math.min(2.5, Math.round((z + 0.1) * 10) / 10))}
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                className="rounded-md border border-indigo-200 bg-indigo-50 px-2 py-1 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
                title="Fit paper to visible canvas"
                onClick={fitToScreen}
              >
                Fit
              </button>
            </div>

            {mode === 'design' && (
              <div className="hidden lg:flex items-center gap-1 border-l border-slate-200 pl-1.5">
                <select
                  className="rounded-md border border-slate-200 bg-white px-1.5 py-1 text-xs font-semibold text-slate-700 shadow-2xs"
                  value={snap}
                  aria-label="Snap to grid"
                  onChange={(event) => setSnap(Number(event.target.value))}
                >
                  <option value={0}>No snap</option>
                  <option value={0.5}>0.5 mm</option>
                  <option value={1}>1 mm</option>
                  <option value={5}>5 mm</option>
                </select>

                <button
                  type="button"
                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-semibold transition ${
                    showRulers
                      ? 'border-indigo-300 bg-indigo-50 text-indigo-700'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                  onClick={() => setShowRulers(!showRulers)}
                  title={showRulers ? 'Hide rulers' : 'Show horizontal and vertical millimeter rulers'}
                >
                  <Ruler className="h-3.5 w-3.5" />
                  <span className="hidden xl:inline">Rulers</span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* Right Section: Panel Toggles, Fullscreen, Actions */}
        <div className="flex items-center gap-1.5 shrink-0">
          {studio && mode === 'design' && (
            <div className="flex items-center gap-1 border-r border-slate-200 pr-1.5">
              <button
                type="button"
                className={`rounded-lg border p-1.5 text-xs font-semibold transition ${
                  showLeftTools
                    ? 'border-indigo-200 bg-indigo-50 text-indigo-700'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
                onClick={() => setShowLeftTools(!showLeftTools)}
                title={showLeftTools ? 'Hide tool palette (gives more canvas space)' : 'Show tool palette'}
              >
                {showLeftTools ? <PanelLeftClose className="h-4 w-4" /> : <PanelLeftOpen className="h-4 w-4" />}
              </button>
              <button
                type="button"
                className={`rounded-lg border p-1.5 text-xs font-semibold transition ${
                  showRightInspector
                    ? 'border-indigo-200 bg-indigo-50 text-indigo-700'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
                onClick={() => setShowRightInspector(!showRightInspector)}
                title={showRightInspector ? 'Hide inspector (gives more canvas space)' : 'Show inspector'}
              >
                {showRightInspector ? <PanelRightClose className="h-4 w-4" /> : <PanelRightOpen className="h-4 w-4" />}
              </button>
              <button
                type="button"
                className={`rounded-lg border p-1.5 text-xs font-semibold transition ${
                  isFullscreen
                    ? 'border-indigo-600 bg-indigo-600 text-white shadow-xs'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
                onClick={toggleFullscreen}
                title={isFullscreen ? 'Exit full screen' : 'Expand editor to full page (maximum canvas space)'}
              >
                {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
              </button>
            </div>
          )}

          {studio && (
            <>
              <button
                type="button"
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 shadow-2xs hover:bg-slate-50 disabled:opacity-40"
                disabled={!ready}
                onClick={() => {
                  setMode('preview');
                  setPrintRequested(true);
                }}
                title="Test print document"
              >
                <Printer className="h-3.5 w-3.5" />
                <span className="hidden xl:inline">Test print</span>
              </button>

              {ready?.stored && hasPermission('print-designer', 'can_delete') && (
                <button
                  type="button"
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2 py-1.5 text-xs font-semibold text-rose-600 hover:bg-rose-50 disabled:opacity-40"
                  disabled={busy}
                  onClick={() => void removeDesign()}
                  title="Delete custom design"
                >
                  <X className="h-3.5 w-3.5" />
                  <span className="hidden md:inline">Delete</span>
                </button>
              )}

              <button
                type="button"
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 shadow-2xs hover:bg-slate-50 disabled:opacity-40"
                disabled={!ready || busy}
                onClick={() => void save(false)}
              >
                <Save className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">{ready?.active ? 'Draft' : 'Save draft'}</span>
              </button>

              <button
                type="button"
                disabled={!ready || busy || (ready.active && !dirty)}
                onClick={() => void save(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-indigo-700 disabled:opacity-40"
              >
                {busy ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <Printer className="h-3.5 w-3.5" />}
                <span>{ready?.active ? 'Save changes' : 'Save & use'}</span>
              </button>
            </>
          )}
        </div>
      </header>

      {/* Floating Notice */}
      {notice && (
        <div className="shrink-0 p-2 bg-indigo-50/80 border-b border-indigo-100 print:hidden">
          <OperationNotice type={notice.type}>{notice.text}</OperationNotice>
        </div>
      )}

      {/* 2. STUDIO BODY */}
      {isDeveloper && activeTab === 'settings' ? (
        <div className="flex-1 overflow-auto bg-slate-50/60 p-6 print:hidden">
          <PrintSettingsCard
            onOpenDesigner={(key) => {
              if (key && isChequeKey(key)) {
                // The cheque layout is edited from the Cheques tab.
                void switchTab('cheques');
                return;
              }
              if (key && key in DOCUMENT_MAP) {
                void changeDocument(key as DesignDocumentKey);
              }
              setActiveTab('designer');
            }}
          />
        </div>
      ) : (
        <div className="flex-1 flex overflow-hidden min-h-0 print:block print:overflow-visible">
          {/* 2A. LEFT TOOL PALETTE (Insert elements & Tracing) */}
          {mode === 'design' && showLeftTools && (
            <aside className="w-44 shrink-0 border-r border-slate-200 bg-white p-3 flex flex-col justify-between overflow-y-auto content-scrollbar print:hidden">
              <div className="space-y-3">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Add Element</div>

                <button
                  type="button"
                  onClick={() => add('text')}
                  className="flex items-center gap-2 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 hover:border-indigo-300"
                >
                  <Type className="h-4 w-4 text-indigo-600" />
                  <span>Text block</span>
                </button>

                <div className="space-y-1">
                  <select
                    className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-semibold text-slate-700"
                    value=""
                    aria-label="Add a data field"
                    onChange={(event) => {
                      const field = info.fields.find((item) => item.key === event.target.value);
                      if (field) add('text', { text: `${field.label.replace(/ \(.*\)$/, '')}: {{${field.key}}}` });
                    }}
                  >
                    <option value="">+ Data field…</option>
                    {info.fields.map((field) => (
                      <option key={field.key} value={field.key}>{field.label}</option>
                    ))}
                  </select>
                </div>

                <button
                  type="button"
                  onClick={() => add('logo')}
                  className="flex items-center gap-2 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 hover:border-indigo-300"
                >
                  <ImageIcon className="h-4 w-4 text-indigo-600" />
                  <span>Company logo</span>
                </button>

                <button
                  type="button"
                  onClick={() => add('line')}
                  className="flex items-center gap-2 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 hover:border-indigo-300"
                >
                  <Minus className="h-4 w-4 text-indigo-600" />
                  <span>Divider line</span>
                </button>

                <button
                  type="button"
                  onClick={() => add('box')}
                  className="flex items-center gap-2 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 hover:border-indigo-300"
                >
                  <Square className="h-4 w-4 text-indigo-600" />
                  <span>Rectangle box</span>
                </button>

                {info.tables.length > 0 && (
                  <div className="space-y-1 pt-2 border-t border-slate-100">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Tables</div>
                    {info.tables.map((table) => (
                      <button
                        key={table.source}
                        type="button"
                        onClick={() => add('table', { source: table.source })}
                        className="flex items-center gap-2 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 hover:border-indigo-300"
                      >
                        <Table2 className="h-4 w-4 text-indigo-600" />
                        <span className="truncate">{table.label}</span>
                      </button>
                    ))}
                  </div>
                )}

                <div className="space-y-2 pt-2 border-t border-slate-100">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Form Scan</div>
                  <label className="flex items-center gap-2 w-full rounded-lg border border-dashed border-slate-300 px-2.5 py-1.5 text-xs font-semibold text-slate-600 cursor-pointer hover:bg-slate-50" title="Trace a scan of a pre-printed form">
                    <ImagePlus className="h-4 w-4 text-slate-500" />
                    <span className="truncate">{background ? 'Change scan' : 'Trace scan'}</span>
                    <input type="file" accept="image/*" className="hidden" onChange={(event) => { chooseBackground(event.target.files?.[0]); event.target.value = ''; }} />
                  </label>
                  {background && (
                    <div className="flex items-center gap-1.5">
                      <input type="range" min={0.1} max={1} step={0.1} value={background.opacity} aria-label="Scan strength" onChange={(event) => setBackground({ ...background, opacity: Number(event.target.value) })} className="w-full" />
                      <button type="button" className="rounded p-1 text-slate-500 hover:bg-slate-100" onClick={() => setBackground(null)} title="Remove scan"><X className="h-3.5 w-3.5" /></button>
                    </div>
                  )}
                </div>
              </div>

              <div className="pt-3 border-t border-slate-100">
                <button
                  type="button"
                  className="flex items-center justify-center gap-1.5 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-semibold text-slate-500 hover:bg-rose-50 hover:text-rose-600 hover:border-rose-200"
                  disabled={!ready}
                  onClick={() => void startOver()}
                  title="Reset to default standard design"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>Reset layout</span>
                </button>
              </div>
            </aside>
          )}

          {/* 2B. CENTER CANVAS VIEWPORT */}
          <main ref={viewportRef} className="flex-1 overflow-auto bg-slate-100/90 flex items-start justify-center p-4 sm:p-6 relative content-scrollbar print:p-0 print:bg-white print:overflow-visible">
            {!template ? (
              <div className="flex items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white p-16 text-sm text-slate-400 print:hidden">
                <LoaderCircle className="h-4 w-4 animate-spin" /> Loading design...
              </div>
            ) : mode === 'design' ? (
              <DesignerCanvas
                template={template}
                data={data}
                selectedId={selectedId}
                zoom={zoom}
                snap={snap}
                background={background}
                showRulers={showRulers}
                onSelect={(id) => {
                  setSelectedId(id);
                  if (id && !showRightInspector) setShowRightInspector(true);
                }}
                onChange={preview}
                onCommit={commit}
              />
            ) : (
              <div className="overflow-auto print:overflow-visible print:p-0">
                <div className="mx-auto w-fit [zoom:var(--preview-zoom)] print:m-0 print:w-auto print:[zoom:1]" style={{ '--preview-zoom': zoom } as React.CSSProperties}>
                  <DesignedDocument template={template} data={data} />
                </div>
              </div>
            )}
          </main>

          {/* 2C. RIGHT INSPECTOR PANEL (Docked Properties & Paper Settings) */}
          {mode === 'design' && template && showRightInspector && (
            <aside className="w-80 shrink-0 border-l border-slate-200 bg-white flex flex-col overflow-hidden print:hidden">
              <PropertiesPanel
                template={template}
                info={info}
                selected={selected}
                onChange={apply}
                onPaperChange={changePaper}
                onDuplicate={duplicate}
                onDelete={remove}
                onReorder={(direction) => selected && apply(reorderElement(template, selected.id, direction))}
                sampleRows={sampleRows}
                onSampleRowsChange={setSampleRows}
                resized={resized}
                offPage={offPage}
                onScaleToPaper={() => resized && apply(scaleToPaper(template, resized))}
                onRebuildForPaper={rebuildForPaper}
              />
            </aside>
          )}
        </div>
      )}
    </div>
  );
}
