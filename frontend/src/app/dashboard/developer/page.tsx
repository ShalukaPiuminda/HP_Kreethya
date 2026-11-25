'use client';

import { useCallback, useEffect, useState } from 'react';
import { KeyRound, LoaderCircle, ShieldAlert } from 'lucide-react';
import { OperationHeader, OperationNotice } from '@/components/operation-ui';
import { FEATURE_INFO } from '@/components/feature-gate';
import { SmsSettingsForm } from '@/components/sms-settings-form';
import { PrintSettingsCard } from '@/components/print-settings-card';
import { api, getApiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import type { FeatureKey } from '@/lib/auth-types';
import { useConfirm } from '@/components/confirm-dialog';

interface FeatureRow {
  key: FeatureKey;
  label: string;
  description?: string | null;
  /** Paid add-on (shown locked to clients). Others are hidden while off. */
  premium?: boolean;
  enabled: boolean;
  enabled_at: string | null;
  enabled_by: string | null;
  /** SMS only: client users can open the SMS setup page. */
  client_setup: boolean | null;
}

function Switch({ checked, disabled, label, onToggle }: { checked: boolean; disabled?: boolean; label: string; onToggle: () => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={onToggle}
      className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition disabled:opacity-50 ${
        checked ? 'bg-emerald-500' : 'bg-slate-300'
      }`}
    >
      <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition ${checked ? 'translate-x-6' : 'translate-x-1'}`} />
    </button>
  );
}

export default function DeveloperPage() {
  const { isDeveloper, refreshFeatures } = useAuth();
  const [features, setFeatures] = useState<FeatureRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [toggling, setToggling] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get<FeatureRow[]>('/v1/developer/features');
      setFeatures(res.data || []);
    } catch (error) {
      setNotice({ type: 'error', text: getApiErrorMessage(error) });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isDeveloper) return;
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [isDeveloper, load]);

  const confirm = useConfirm();
  async function runToggle(id: string, request: () => Promise<{ message?: string }>) {
    setToggling(id);
    try {
      const res = await request();
      setNotice({ type: 'success', text: res.message || 'Feature updated.' });
      await Promise.all([load(), refreshFeatures()]);
    } catch (error) {
      setNotice({ type: 'error', text: getApiErrorMessage(error) });
    } finally {
      setToggling(null);
    }
  }

  const toggleFeature = async (feature: FeatureRow) => {
    const ok = await confirm({
      title: `${feature.enabled ? 'Turn off' : 'Turn on'} ${feature.label}?`,
      message: feature.enabled ? 'Users will lose access to this feature immediately.' : 'This feature will become available to users with permission.',
      confirmLabel: feature.enabled ? 'Turn off' : 'Turn on',
      tone: feature.enabled ? 'warning' : 'primary',
    });
    if (ok) await runToggle(feature.key, () => api.put(`/v1/developer/features/${feature.key}`, { enabled: !feature.enabled }));
  };

  const toggleClientSetup = async (feature: FeatureRow) => {
    const ok = await confirm({
      title: feature.client_setup ? 'Hide SMS setup from clients?' : 'Let clients open SMS setup?',
      message: feature.client_setup ? 'Client users will no longer be able to open the SMS setup page.' : 'Client users with permission will be able to change SMS settings.',
      confirmLabel: feature.client_setup ? 'Hide setup' : 'Allow setup',
      tone: feature.client_setup ? 'warning' : 'primary',
    });
    if (ok) await runToggle('sms-client-setup', () => api.put('/v1/developer/features/sms/client-setup', { enabled: !feature.client_setup }));
  };

  if (!isDeveloper) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-16 text-center text-slate-500">
        <ShieldAlert className="mx-auto mb-3 h-8 w-8 text-slate-300" />
        This page is only available to the developer account.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <OperationHeader
        eyebrow="Developer"
        title="Feature Control"
        description="Switch features on for this client. Paid add-ons show as locked to client users until enabled; optional modules stay hidden until enabled. Everything is off by default, so this system works like the original release until you turn something on."
        icon={KeyRound}
      />

      {notice && <OperationNotice type={notice.type}>{notice.text}</OperationNotice>}

      <section className="grid gap-4 md:grid-cols-2">
        {loading && features.length === 0 ? (
          <div className="col-span-full flex items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white p-10 text-sm text-slate-400">
            <LoaderCircle className="h-4 w-4 animate-spin" /> Loading features...
          </div>
        ) : (
          features.map((feature) => (
            <div key={feature.key} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-bold text-slate-950">{feature.label}</h2>
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${feature.premium ? 'bg-amber-100 text-amber-700' : 'bg-slate-100 text-slate-600'}`}>
                      {feature.premium ? 'Paid add-on' : 'Optional module'}
                    </span>
                  </div>
                  <p className="mt-1 text-sm text-slate-500">{FEATURE_INFO[feature.key]?.description ?? feature.description}</p>
                  <p className="mt-2 text-xs text-slate-400">
                    {feature.enabled
                      ? `Enabled${feature.enabled_by ? ` by ${feature.enabled_by}` : ''}${feature.enabled_at ? ` on ${new Date(feature.enabled_at).toLocaleString()}` : ''}`
                      : feature.premium ? 'Locked for this system' : 'Off (hidden from users)'}
                  </p>
                </div>
                <Switch
                  checked={feature.enabled}
                  disabled={toggling === feature.key}
                  label={`Enable ${feature.label}`}
                  onToggle={() => void toggleFeature(feature)}
                />
              </div>

              {feature.key === 'sms' && feature.enabled && (
                <div className="mt-4 flex items-start justify-between gap-4 border-t border-slate-100 pt-4">
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold text-slate-900">Show SMS setup to users</h3>
                    <p className="mt-1 text-xs text-slate-500">
                      Users with SMS update permission can open the SMS Setup page and edit templates and send settings.
                    </p>
                  </div>
                  <Switch
                    checked={!!feature.client_setup}
                    disabled={toggling === 'sms-client-setup'}
                    label="Show SMS setup to users"
                    onToggle={() => void toggleClientSetup(feature)}
                  />
                </div>
              )}
            </div>
          ))
        )}
      </section>

      <PrintSettingsCard />

      <SmsSettingsForm settingsUrl="/v1/developer/sms-settings" testUrl="/v1/developer/sms-test" showEnvHint />
    </div>
  );
}
