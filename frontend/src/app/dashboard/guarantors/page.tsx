'use client';

import { UserRoundCheck } from 'lucide-react';
import { CrudWorkspace, type CrudRecord } from '@/components/crud-workspace';
import { nicFormHooks } from '@/lib/nic';

interface GuarantorRecord extends CrudRecord {
  Code: string;
  name: string;
  NIC: string;
  phone: string | null;
  address: string | null;
}

export default function GuarantorsPage() {
  return (
    <CrudWorkspace<GuarantorRecord>
      title="Guarantors"
      description="Maintain guarantor profiles that can be selected during hire purchase applications."
      endpoint="/v1/guarantors"
      module="guarantors"
      singular="Guarantor"
      plural="Guarantors"
      icon={UserRoundCheck}
      initialValues={{ name: '', NIC: '', phone: '', address: '' }}
      searchKeys={['Code', 'name', 'NIC', 'phone']}
      {...nicFormHooks<GuarantorRecord>()}
      fields={[
        {
          name: 'name',
          label: 'Guarantor name',
          required: true,
          placeholder: 'Full name',
        },
        {
          name: 'NIC',
          label: 'NIC',
          type: 'nic',
          required: true,
          help: 'Old: 9 digits + V/X. New: 12 digits. You will be asked to confirm it.',
        },
        {
          name: 'phone',
          label: 'Phone',
          type: 'mobile',
          nullable: true,
        },
        {
          name: 'address',
          label: 'Address',
          type: 'textarea',
          nullable: true,
          placeholder: 'Postal address',
          span: 2,
        },
      ]}
      columns={[
        {
          key: 'Code',
          label: 'Code',
          render: (record) => (
            <span className="font-mono text-xs font-semibold text-slate-700">
              {record.Code}
            </span>
          ),
        },
        {
          key: 'name',
          label: 'Guarantor',
          render: (record) => (
            <div>
              <div className="font-semibold text-slate-900">{record.name}</div>
              <div className="mt-0.5 text-xs text-slate-500">{record.NIC}</div>
            </div>
          ),
        },
        { key: 'phone', label: 'Phone' },
      ]}
    />
  );
}
