'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, HelpCircle, Info, PencilLine, Trash2, type LucideIcon } from 'lucide-react';
import { usePopupKeyboard } from '@/lib/use-popup-keyboard';

export type ConfirmTone = 'danger' | 'warning' | 'primary' | 'success';

export type ConfirmOptions = {
  title: string;
  /** Body text or rich content shown under the title. */
  message?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  /** danger: deletes and other irreversible actions. warning: risky but recoverable. */
  tone?: ConfirmTone;
  icon?: LucideIcon;
};

export type ConfirmInputOptions = ConfirmOptions & {
  /** Label for the text box, e.g. "Cancellation reason". */
  inputLabel: string;
  placeholder?: string;
  defaultValue?: string;
  /** When true (the default) the confirm button stays disabled until something is typed. */
  required?: boolean;
  multiline?: boolean;
};

type Request =
  | { id: number; kind: 'confirm'; options: ConfirmOptions; resolve: (value: boolean) => void }
  | { id: number; kind: 'input'; options: ConfirmInputOptions; resolve: (value: string | null) => void };

type ConfirmApi = {
  confirm: (options: ConfirmOptions) => Promise<boolean>;
  confirmInput: (options: ConfirmInputOptions) => Promise<string | null>;
};

const ConfirmContext = createContext<ConfirmApi | null>(null);
let nextId = 0;

/**
 * Hosts the app's confirmation popup. Mount once near the root; pages then call
 * `useConfirm()` / `useConfirmInput()` instead of window.confirm / window.prompt.
 */
export function ConfirmProvider({ children }: { children: ReactNode }) {
  // Requests queue so two quick calls never overwrite each other.
  const [queue, setQueue] = useState<Request[]>([]);

  const confirm = useCallback(
    (options: ConfirmOptions) => new Promise<boolean>((resolve) => setQueue((q) => [...q, { id: ++nextId, kind: 'confirm', options, resolve }])),
    [],
  );
  const confirmInput = useCallback(
    (options: ConfirmInputOptions) =>
      new Promise<string | null>((resolve) => setQueue((q) => [...q, { id: ++nextId, kind: 'input', options, resolve }])),
    [],
  );
  const api = useMemo(() => ({ confirm, confirmInput }), [confirm, confirmInput]);

  const current = queue[0];
  const settle = useCallback(
    (value: string | boolean | null) => {
      if (!current) return;
      if (current.kind === 'confirm') current.resolve(value !== null && value !== false);
      else current.resolve(typeof value === 'string' ? value : null);
      setQueue((q) => q.filter((request) => request.id !== current.id));
    },
    [current],
  );

  return (
    <ConfirmContext.Provider value={api}>
      {children}
      {current && (
        <ConfirmWindow
          // A fresh window per request resets the text box and focus.
          key={current.id}
          request={current}
          onSettle={settle}
        />
      )}
    </ConfirmContext.Provider>
  );
}

function useConfirmApi() {
  const api = useContext(ConfirmContext);
  if (!api) throw new Error('useConfirm must be used inside <ConfirmProvider>.');
  return api;
}

/**
 * Turns a plain multi-line confirmation text into popup options: the first line
 * becomes the title and the rest the message.
 */
export function confirmFromText(text: string, extra: Omit<ConfirmOptions, 'title' | 'message'> = {}): ConfirmOptions {
  const [first, ...rest] = text.split('\n');
  const message = rest.join('\n').trim();
  return { title: first.trim(), message: message || undefined, ...extra };
}

/**
 * Standard "save changes" confirmation shown before an existing record is updated.
 * `subject` names what is being edited, e.g. "customer C-0012" or "this item".
 */
export function saveChangesConfirm(subject: string, message?: ReactNode): ConfirmOptions {
  return {
    title: `Save changes to ${subject}?`,
    message: message ?? 'The existing record will be updated with your changes.',
    confirmLabel: 'Save changes',
    cancelLabel: 'Keep editing',
    tone: 'primary',
    icon: PencilLine,
  };
}

/** `if (!(await confirm({ title: 'Delete item?', tone: 'danger' }))) return;` */
export function useConfirm() {
  return useConfirmApi().confirm;
}

/** Confirmation that also asks for text (e.g. a reason). Resolves to the text, or null if cancelled. */
export function useConfirmInput() {
  return useConfirmApi().confirmInput;
}

const TONES: Record<ConfirmTone, { icon: LucideIcon; badge: string; button: string; confirm: string }> = {
  danger: {
    icon: Trash2,
    badge: 'bg-rose-50 text-rose-600 ring-rose-100',
    button: 'bg-rose-600 hover:bg-rose-700 focus-visible:outline-rose-600',
    confirm: 'Delete',
  },
  warning: {
    icon: AlertTriangle,
    badge: 'bg-amber-50 text-amber-600 ring-amber-100',
    button: 'bg-amber-600 hover:bg-amber-700 focus-visible:outline-amber-600',
    confirm: 'Continue',
  },
  primary: {
    icon: HelpCircle,
    badge: 'bg-indigo-50 text-indigo-600 ring-indigo-100',
    button: 'bg-indigo-600 hover:bg-indigo-700 focus-visible:outline-indigo-600',
    confirm: 'Confirm',
  },
  success: {
    icon: CheckCircle2,
    badge: 'bg-emerald-50 text-emerald-600 ring-emerald-100',
    button: 'bg-emerald-600 hover:bg-emerald-700 focus-visible:outline-emerald-600',
    confirm: 'Confirm',
  },
};

function ConfirmWindow({ request, onSettle }: { request: Request; onSettle: (value: string | boolean | null) => void }) {
  const { options } = request;
  const tone = TONES[options.tone ?? 'primary'];
  const Icon = options.icon ?? (options.tone ? tone.icon : Info);
  const isInput = request.kind === 'input';
  const inputOptions = isInput ? (request.options as ConfirmInputOptions) : null;
  const [value, setValue] = useState(inputOptions?.defaultValue ?? '');
  const [visible, setVisible] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => setVisible(true));
    return () => window.cancelAnimationFrame(frame);
  }, []);

  const cancel = () => onSettle(isInput ? null : false);
  const blocked = isInput && (inputOptions?.required ?? true) && value.trim() === '';
  const accept = () => {
    if (blocked) return;
    onSettle(isInput ? value.trim() : true);
  };

  usePopupKeyboard(panelRef, cancel);

  // Irreversible actions start on Cancel so a stray Enter can't delete anything.
  const focusCancel = options.tone === 'danger' && !isInput;
  const titleId = 'confirm-dialog-title';
  const InputTag = inputOptions?.multiline ? 'textarea' : 'input';

  return (
    <div
      className={`fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-sm transition-opacity duration-150 print:hidden ${
        visible ? 'opacity-100' : 'opacity-0'
      }`}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) cancel();
      }}
    >
      <div
        ref={panelRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={`w-full max-w-md rounded-3xl border border-slate-200 bg-white p-6 shadow-2xl transition duration-150 ${
          visible ? 'translate-y-0 scale-100' : 'translate-y-2 scale-95'
        }`}
      >
        <form
          onSubmit={(event) => {
            event.preventDefault();
            accept();
          }}
        >
          <div className="flex items-start gap-4">
            <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ring-4 ${tone.badge}`}>
              <Icon className="h-5 w-5" />
            </span>
            <div className="min-w-0 flex-1 pt-0.5">
              <h2 id={titleId} className="text-lg font-bold leading-snug text-slate-950">
                {options.title}
              </h2>
              {options.message && (
                <div className="mt-1.5 whitespace-pre-line text-sm leading-relaxed text-slate-600">{options.message}</div>
              )}
              {inputOptions && (
                <label className="mt-4 block">
                  <span className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-500">
                    {inputOptions.inputLabel}
                    {(inputOptions.required ?? true) && <span className="text-rose-500"> *</span>}
                  </span>
                  <InputTag
                    value={value}
                    onChange={(event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setValue(event.target.value)}
                    placeholder={inputOptions.placeholder}
                    autoFocus
                    rows={inputOptions.multiline ? 3 : undefined}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none transition focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100"
                  />
                </label>
              )}
            </div>
          </div>
          <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end sm:gap-3">
            <button
              type="button"
              onClick={cancel}
              autoFocus={focusCancel}
              className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
            >
              {options.cancelLabel ?? 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={blocked}
              autoFocus={!focusCancel && !isInput}
              className={`rounded-xl px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50 ${tone.button}`}
            >
              {options.confirmLabel ?? tone.confirm}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
