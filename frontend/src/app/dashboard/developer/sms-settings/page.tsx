'use client';

import { ShieldAlert } from 'lucide-react';
import { SmsSettingsForm } from '@/components/sms-settings-form';
import { useAuth } from '@/lib/auth-context';

export default function DeveloperSmsSettingsPage() {
  const { isDeveloper } = useAuth();

  if (!isDeveloper) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-16 text-center text-slate-500">
        <ShieldAlert className="mx-auto mb-3 h-8 w-8 text-slate-300" />
        This page is only available to the developer account.
      </div>
    );
  }

  return <SmsSettingsForm settingsUrl="/v1/developer/sms-settings" testUrl="/v1/developer/sms-test" showEnvHint />;
}
