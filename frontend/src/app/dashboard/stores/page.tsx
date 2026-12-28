'use client';

import { useEffect, useMemo, useState } from 'react';
import { Store } from 'lucide-react';
import { CrudWorkspace, type CrudRecord, type SelectOption } from '@/components/crud-workspace';
import { useAuth } from '@/lib/auth-context';
import { api } from '@/lib/api';

interface StoreRecord extends CrudRecord {
  name: string;
  location: string | null;
  BC: string;
  branch_name?: string;
}

interface BranchRecord {
  bccode: string;
  name: string;
  is_active?: boolean;
}

export default function StoresPage() {
  const { user } = useAuth();
  const userBranch = user?.BC;
  const userBranches = user?.branches;
  const isSuperAdmin = user?.role?.name === 'Super Admin';
  const [allBranches, setAllBranches] = useState<BranchRecord[] | null>(null);
  // Which branch's stores to list: the current one by default, or every branch the user can use.
  const [branchFilter, setBranchFilter] = useState('');

  useEffect(() => {
    if (!isSuperAdmin) return;
    let cancelled = false;
    api
      .getAll<BranchRecord>('/v1/branches')
      .then((response) => {
        if (!cancelled) setAllBranches(response.data || []);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [isSuperAdmin]);

  // A super admin may add stores to any active branch; others to the branches assigned to them.
  const branchOptions = useMemo<SelectOption[]>(() => {
    const source =
      isSuperAdmin && allBranches
        ? allBranches.filter((branch) => branch.is_active !== false)
        : userBranches ?? [];
    const options = source.map((branch) => ({ value: branch.bccode, label: `${branch.name} (${branch.bccode})` }));
    if (userBranch && !options.some((option) => option.value === userBranch)) {
      options.unshift({ value: userBranch, label: userBranch });
    }
    return options;
  }, [allBranches, isSuperAdmin, userBranch, userBranches]);

  const currentBranch = user?.BC ?? '';
  const selectedBranch = branchFilter || currentBranch;
  const endpoint = `/v1/stores?branch=${encodeURIComponent(selectedBranch)}`;
  const showBranchColumn = selectedBranch === 'all';

  return (
    <div className="space-y-3">
      {branchOptions.length > 1 && (
        <div className="flex items-center justify-end gap-2">
          <label htmlFor="store-branch-filter" className="text-sm font-medium text-slate-600">
            Branch
          </label>
          <select
            id="store-branch-filter"
            value={selectedBranch}
            onChange={(event) => setBranchFilter(event.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-800 focus:border-blue-500 focus:outline-none"
          >
            <option value="all">All branches</option>
            {branchOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
                {option.value === currentBranch ? ' (current)' : ''}
              </option>
            ))}
          </select>
        </div>
      )}
      <CrudWorkspace<StoreRecord>
        key={endpoint}
        title="Stores & Warehouses"
        description="Define the physical stock locations of each branch. Pick the branch when you add a store."
        endpoint={endpoint}
        module="stores"
        singular="Store"
        plural="Stores"
        icon={Store}
        initialValues={{
          BC: selectedBranch !== 'all' ? selectedBranch : currentBranch,
          name: '',
          location: '',
        }}
        searchKeys={['name', 'location', 'BC', 'branch_name']}
        fields={[
          {
            name: 'BC',
            label: 'Branch',
            type: 'select',
            required: true,
            options: branchOptions,
            // A store's branch is fixed once it exists: its stock history belongs to that branch.
            hidden: (editingRecord) => !!editingRecord,
          },
          {
            name: 'name',
            label: 'Store name',
            required: true,
            placeholder: 'e.g. Main Store',
          },
          {
            name: 'location',
            label: 'Location',
            nullable: true,
            placeholder: 'e.g. Ground Floor',
          },
        ]}
        columns={[
          {
            key: 'name',
            label: 'Store',
            render: (record) => <span className="font-semibold text-slate-900">{record.name}</span>,
          },
          { key: 'location', label: 'Location' },
          ...(showBranchColumn
            ? [
                {
                  key: 'BC',
                  label: 'Branch',
                  render: (record: StoreRecord) => (
                    <span>
                      {record.branch_name ?? record.BC}{' '}
                      <span className="font-mono text-xs text-slate-400">{record.BC}</span>
                    </span>
                  ),
                },
              ]
            : []),
        ]}
      />
    </div>
  );
}
