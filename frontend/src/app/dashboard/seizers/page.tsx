'use client';

import { Gavel } from 'lucide-react';
import { CrudWorkspace, type CrudRecord } from '@/components/crud-workspace';

interface SeizerRecord extends CrudRecord {
  name: string;
  phone: string | null;
  nic: string | null;
}

export default function SeizersPage() {
  return (
    <CrudWorkspace<SeizerRecord>
      title="Seizers"
      description="Maintain the field staff sent out to collect seized hire-purchase goods. Seizers are picked when issuing a seizing order."
      endpoint="/v1/seizers"
      module="seizers"
      singular="Seizer"
      plural="Seizers"
      icon={Gavel}
      initialValues={{ name: '', phone: '', nic: '' }}
      searchKeys={['name', 'phone', 'nic']}
      fields={[
        {
          name: 'name',
          label: 'Name',
          required: true,
          placeholder: 'Full name',
        },
        {
          name: 'phone',
          label: 'Phone',
          type: 'mobile',
          nullable: true,
        },
        {
          name: 'nic',
          label: 'NIC',
          type: 'nic',
          nullable: true,
          help: 'Optional. Old: 9 digits + V/X. New: 12 digits.',
        },
      ]}
      columns={[
        {
          key: 'name',
          label: 'Seizer',
          render: (record) => (
            <span className="font-semibold text-slate-900">{record.name}</span>
          ),
        },
        { key: 'phone', label: 'Phone' },
        { key: 'nic', label: 'NIC' },
      ]}
    />
  );
}
