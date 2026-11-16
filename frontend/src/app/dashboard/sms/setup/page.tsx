'use client';

import { LockKeyhole, Settings2, ShieldAlert } from 'lucide-react';
import { OperationHeader } from '@/components/operation-ui';
import { SmsSettingsForm } from '@/components/sms-settings-form';
import { useAuth } from '@/lib/auth-context';

export default function SmsSetupPage() {
  const { smsSetupVisible, hasPermission } = useAuth();

  if (!smsSetupVisible) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-16 text-center text-slate-500">
        <LockKeyhole className="mx-auto mb-3 h-8 w-8 text-slate-300" />
        SMS setup is not enabled for this system. Contact the vendor to enable it.
      </div>
    );
  }

  if (!hasPermission('sms-setup', 'can_read')) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-16 text-center text-slate-500">
        <ShieldAlert className="mx-auto mb-3 h-8 w-8 text-slate-300" />
        You do not have access to the SMS setup.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <OperationHeader
        eyebrow="Administration"
        title="SMS Setup"
        description="Choose which SMS customers receive, when reminders go out, and edit the message templates."
        icon={Settings2}
      />
      <SmsSettingsForm settingsUrl="/v1/sms/settings" testUrl="/v1/sms/test" readOnly={!hasPermission('sms-setup', 'can_update')} />
    </div>
  );
}
