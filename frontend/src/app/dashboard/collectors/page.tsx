'use client';

import { UserCheck } from 'lucide-react';
import { CrudWorkspace, type CrudRecord } from '@/components/crud-workspace';
import { PHONE_PATTERN, PHONE_TITLE } from '@/lib/phone';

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
          type: 'tel',
          nullable: true,
          placeholder: '07XXXXXXXX',
          maxLength: 25,
          pattern: PHONE_PATTERN,
          patternTitle: PHONE_TITLE,
        },
        {
          name: 'nic',
          label: 'NIC',
          nullable: true,
          placeholder: 'National ID number',
          maxLength: 20,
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
