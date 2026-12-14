'use client';

import { useCallback, useEffect, useState } from 'react';
import { LoaderCircle, MessageSquareText, Send } from 'lucide-react';
import { OperationField, OperationNotice } from '@/components/operation-ui';
import { MobileInput } from '@/components/mobile-input';
import { api, getApiErrorMessage } from '@/lib/api';
import { saveChangesConfirm, useConfirm } from '@/components/confirm-dialog';

type TemplateKey = 'sale' | 'credit_sale' | 'down_payment' | 'payment' | 'invoice_payment' | 'advance' | 'arrears' | 'reminder';

interface SmsSettings {
  company_name: string;
  send_payment: boolean;
  send_arrears: boolean;
  send_reminder: boolean;
  send_sale: boolean;
  send_credit_sale: boolean;
  send_down_payment: boolean;
  reminder_days_before: number;
  arrears_repeat_days: number;
  templates: Record<TemplateKey, string>;
}

const TEMPLATE_LABELS: Record<TemplateKey, { label: string; help: string }> = {
  sale: { label: 'Invoice (cash sale)', help: 'Sent when a fully paid sales invoice is created.' },
  credit_sale: { label: 'Credit sale', help: 'Sent when a sales invoice with a credit balance is created.' },
  down_payment: { label: 'Down payment received', help: 'Sent when a hire purchase agreement is created.' },
  payment: { label: 'HP payment received', help: 'Installment and pay-at-once receipts. Sent immediately.' },
  invoice_payment: { label: 'Invoice payment received', help: 'Customer payments against sales invoices. Sent immediately.' },
  advance: { label: 'Advance received', help: 'Customer advance payments. Sent immediately.' },
  arrears: { label: 'Arrears (overdue)', help: 'Daily job + manual "Send reminder" button.' },
  reminder: { label: 'Due-date reminder', help: 'Sent the set number of days before an installment is due.' },
};

const inputClass = 'w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none transition focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100';

interface SmsSettingsFormProps {
  /** GET/PUT endpoint for the settings. */
  settingsUrl: string;
  /** POST endpoint for a test SMS. */
  testUrl: string;
  /** Developer only: name the .env variables when the gateway is not configured. */
  showEnvHint?: boolean;
  /** View-only: inputs disabled, no save or test SMS. */
  readOnly?: boolean;
}

/** SMS templates, send switches and test SMS. Shared by the developer and client setup pages. */
export function SmsSettingsForm({ settingsUrl, testUrl, showEnvHint = false, readOnly = false }: SmsSettingsFormProps) {
  const [settings, setSettings] = useState<SmsSettings | null>(null);
  const [placeholders, setPlaceholders] = useState<string[]>([]);
  const [gatewayConfigured, setGatewayConfigured] = useState(true);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testPhone, setTestPhone] = useState('');
  const [testMessage, setTestMessage] = useState('Test message from the HP-Kreethya system.');
  const [testing, setTesting] = useState(false);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get<{ settings: SmsSettings; placeholders: string[]; gateway_configured: boolean }>(settingsUrl);
      if (res.data) {
        setSettings(res.data.settings);
        setPlaceholders(res.data.placeholders);
        setGatewayConfigured(res.data.gateway_configured);
      }
    } catch (error) {
      setNotice({ type: 'error', text: getApiErrorMessage(error) });
    } finally {
      setLoading(false);
    }
  }, [settingsUrl]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const confirm = useConfirm();
  async function saveSettings(event: React.FormEvent) {
    event.preventDefault();
    if (!settings) return;
    if (!(await confirm(saveChangesConfirm('the SMS settings', 'Automatic messages will use the updated templates and options.')))) return;
    setSaving(true);
    try {
      const res = await api.put<SmsSettings>(settingsUrl, { ...settings });
      if (res.data) setSettings(res.data);
      setNotice({ type: 'success', text: 'SMS settings saved.' });
    } catch (error) {
      setNotice({ type: 'error', text: getApiErrorMessage(error) });
    } finally {
      setSaving(false);
    }
  }

  async function sendTest(event: React.FormEvent) {
    event.preventDefault();
    setTesting(true);
    try {
      const res = await api.post(testUrl, { phone: testPhone, message: testMessage });
      setNotice({ type: 'success', text: res.message || 'Test SMS sent.' });
    } catch (error) {
      setNotice({ type: 'error', text: getApiErrorMessage(error) });
    } finally {
      setTesting(false);
    }
  }

  const update = <K extends keyof SmsSettings>(key: K, value: SmsSettings[K]) =>
    setSettings((current) => (current ? { ...current, [key]: value } : current));

  return (
    <div className="space-y-6">
      {notice && <OperationNotice type={notice.type}>{notice.text}</OperationNotice>}

      {loading && !settings && (
        <div className="flex items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white p-10 text-sm text-slate-400">
          <LoaderCircle className="h-4 w-4 animate-spin" /> Loading SMS settings...
        </div>
      )}

      {settings && (
        <form onSubmit={saveSettings} className="space-y-5 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <fieldset disabled={readOnly} className="contents">
          <div className="flex items-center gap-2">
            <MessageSquareText className="h-5 w-5 text-indigo-600" />
            <h2 className="text-lg font-bold text-slate-950">SMS settings</h2>
          </div>

          {!gatewayConfigured && (
            <OperationNotice type="warning">
              {showEnvHint
                ? 'Notify.lk credentials are missing. Set NOTIFYLK_USER_ID, NOTIFYLK_API_KEY and NOTIFYLK_SENDER_ID in the backend .env.'
                : 'The SMS gateway is not configured yet. Contact the vendor to finish the SMS setup.'}
            </OperationNotice>
          )}

          <div className="grid gap-4 md:grid-cols-3">
            <OperationField label="Company name in SMS" help="Leave blank to use the company record name.">
              <input className={inputClass} maxLength={60} value={settings.company_name} onChange={(e) => update('company_name', e.target.value)} />
            </OperationField>
            <OperationField label="Reminder: days before due date">
              <input type="number" min={1} max={30} className={inputClass} value={settings.reminder_days_before} onChange={(e) => update('reminder_days_before', Number(e.target.value))} />
            </OperationField>
            <OperationField label="Arrears: repeat every (days)" help="Automatic arrears SMS is sent at most once in this period.">
              <input type="number" min={1} max={60} className={inputClass} value={settings.arrears_repeat_days} onChange={(e) => update('arrears_repeat_days', Number(e.target.value))} />
            </OperationField>
          </div>

          <div className="flex flex-wrap gap-5 text-sm font-medium text-slate-700">
            {([
              ['send_sale', 'Invoice SMS'],
              ['send_credit_sale', 'Credit sale SMS'],
              ['send_down_payment', 'Down payment SMS'],
              ['send_payment', 'Payment receipts'],
              ['send_arrears', 'Automatic arrears SMS'],
              ['send_reminder', 'Due-date reminders'],
            ] as const).map(([key, label]) => (
              <label key={key} className="inline-flex items-center gap-2">
                <input type="checkbox" className="h-4 w-4 rounded border-slate-300" checked={settings[key]} onChange={(e) => update(key, e.target.checked)} />
                {label}
              </label>
            ))}
          </div>

          <div className="rounded-xl bg-slate-50 px-4 py-3 text-xs text-slate-600">
            <span className="font-semibold">Placeholders:</span> {placeholders.join('  ')}
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            {(Object.keys(TEMPLATE_LABELS) as TemplateKey[]).map((key) => (
              <OperationField key={key} label={TEMPLATE_LABELS[key].label} help={`${TEMPLATE_LABELS[key].help} ${settings.templates[key]?.length ?? 0} characters.`}>
                <textarea
                  rows={3}
                  maxLength={480}
                  className={inputClass}
                  value={settings.templates[key] ?? ''}
                  onChange={(e) => update('templates', { ...settings.templates, [key]: e.target.value })}
                />
              </OperationField>
            ))}
          </div>

          </fieldset>

          {readOnly ? (
            <p className="border-t border-slate-200 pt-5 text-right text-xs text-slate-500">
              View only. Ask your Super Admin for edit access to SMS Setup.
            </p>
          ) : (
            <div className="flex justify-end border-t border-slate-200 pt-5">
              <button type="submit" disabled={saving} className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-700 disabled:bg-slate-300">
                {saving && <LoaderCircle className="h-4 w-4 animate-spin" />}
                {saving ? 'Saving...' : 'Save SMS settings'}
              </button>
            </div>
          )}
        </form>
      )}

      {!readOnly && (
      <form onSubmit={sendTest} className="grid gap-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm md:grid-cols-[1fr_2fr_auto] md:items-end">
        <OperationField label="Test phone number" required>
          <MobileInput className={inputClass} value={testPhone} onChange={setTestPhone} required />
        </OperationField>
        <OperationField label="Message" required>
          <input className={inputClass} maxLength={480} value={testMessage} onChange={(e) => setTestMessage(e.target.value)} required />
        </OperationField>
        <button type="submit" disabled={testing} className="inline-flex items-center justify-center gap-2 rounded-xl bg-slate-950 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-slate-800 disabled:bg-slate-300">
          {testing ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          Send test SMS
        </button>
      </form>
      )}
    </div>
  );
}
