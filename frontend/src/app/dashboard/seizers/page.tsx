'use client';

import { UserCheck } from 'lucide-react';
import { CrudWorkspace, type CrudRecord } from '@/components/crud-workspace';

interface CollectorRecord extends CrudRecord {
  name: string;
  phone: string | null;
  nic: string | null;
}

export default function CollectorsPage() {
  return (
    <CrudWorkspace<CollectorRecord>
      title="Collectors"
      description="Maintain the field staff sent out to collect seized hire-purchase goods. Collectors are picked when issuing a seizing order."
      endpoint="/v1/collectors"
      module="collectors"
      singular="Collector"
      plural="Collectors"
      icon={UserCheck}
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
          label: 'Collector',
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
