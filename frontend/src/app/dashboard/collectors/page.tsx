'use client';

import { useEffect, useMemo, useState } from 'react';
import { UsersRound } from 'lucide-react';
import { OperationHeader, OperationModal, OperationNotice } from '@/components/operation-ui';
import { SearchSelect } from '@/components/search-select';
import { TablePagination, usePagination } from '@/components/table-pagination';
import { api, getApiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { PHONE_PATTERN, PHONE_TITLE } from '@/lib/phone';
import type { Collector } from '@/lib/collectors';

interface Role {
  id: number;
  name: string;
}

const emptyForm = { name: '', phone: '', username: '', email: '', password: '', role_id: '' };

export default function CollectorsPage() {
  const { hasPermission } = useAuth();
  const canRead = hasPermission('collectors', 'can_read');
  const canCreate = hasPermission('collectors', 'can_create');
  const canDelete = hasPermission('collectors', 'can_delete');

  const [collectors, setCollectors] = useState<Collector[]>([]);
  const [roles, setRoles] = useState<Role[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const pagination = usePagination(collectors);
  const collectorRoles = useMemo(() => roles.filter((r) => /collector/i.test(r.name)), [roles]);

  const fetchData = async () => {
    try {
      const [cRes, rRes] = await Promise.all([
        api.getAll<Collector>('/v1/collectors'),
        api.getAll<Role>('/v1/roles'),
      ]);
      if (cRes.success && cRes.data) setCollectors(cRes.data);
      if (rRes.success && rRes.data) {
        setRoles(rRes.data);
        const collectorRole = rRes.data.find((r) => /collector/i.test(r.name));
        if (collectorRole) {
          setForm((current) => (current.role_id ? current : { ...current, role_id: String(collectorRole.id) }));
        }
      }
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (!canRead) {
        setLoading(false);
        return;
      }
      fetchData();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [canRead]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    try {
      await api.post('/v1/collectors', { ...form, role_id: parseInt(form.role_id) });
      setShowCreate(false);
      setForm(emptyForm);
      fetchData();
    } catch (error: unknown) {
      setNotice({ type: 'error', message: getApiErrorMessage(error, 'Unable to save the collector.') });
    }
  };

  const handleDelete = async (collector: Collector) => {
    if (!confirm(`Delete collector "${collector.name}"? This also deletes their login account.`)) return;
    try {
      await api.delete(`/v1/collectors/${collector.id}`);
      fetchData();
    } catch (error: unknown) {
      setNotice({ type: 'error', message: getApiErrorMessage(error, 'Unable to delete the collector.') });
    }
  };

  if (!canRead) {
    return <OperationNotice type="error">You do not have permission to view collectors.</OperationNotice>;
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <OperationHeader
          eyebrow="Operations Setup"
          title="Collectors"
          description="Create a field collector's identity and HP-Recovering login together — name, phone, username, and password in one step."
          icon={UsersRound}
        />
        {canCreate && (
          <button
            onClick={() => setShowCreate(true)}
            className="inline-flex shrink-0 items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-700"
          >
            + New Collector
          </button>
        )}
      </div>

      {notice && <OperationNotice type={notice.type}>{notice.message}</OperationNotice>}

      {showCreate && (
        <OperationModal title="New Collector" onClose={() => setShowCreate(false)} width="max-w-md" icon={UsersRound}>
          <form onSubmit={handleCreate} className="space-y-4 p-6">
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Name *</label>
              <input
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-indigo-500 outline-none"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Phone</label>
              <input
                type="tel"
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                pattern={PHONE_PATTERN}
                title={PHONE_TITLE}
                placeholder="07XXXXXXXX"
                className="w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-indigo-500 outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Username *</label>
              <input
                value={form.username}
                onChange={(e) => setForm({ ...form, username: e.target.value })}
                className="w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-indigo-500 outline-none"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Email *</label>
              <input
                type="email"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                className="w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-indigo-500 outline-none"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Password *</label>
              <input
                type="password"
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
                className="w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-indigo-500 outline-none"
                required
                minLength={8}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Role *</label>
              <SearchSelect
                value={form.role_id}
                onChange={(value) => setForm({ ...form, role_id: value })}
                options={collectorRoles.map((r) => ({ value: String(r.id), label: r.name }))}
                placeholder="Select..."
                searchPlaceholder="Search..."
                className="w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-indigo-500 outline-none"
                required
              />
              <p className="mt-1 text-xs text-slate-500">
                {collectorRoles.length > 0
                  ? 'The Collector role already has Field Collections permissions ticked, so this login can use the HP-Recovering app.'
                  : 'No "Collector" role found — create one on the Roles & Permissions page with Field Collections permissions ticked.'}
              </p>
            </div>
            <div className="flex gap-3 justify-end pt-2">
              <button type="button" onClick={() => setShowCreate(false)} className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800">
                Cancel
              </button>
              <button type="submit" className="bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 rounded-lg text-sm font-medium">
                Save
              </button>
            </div>
          </form>
        </OperationModal>
      )}

      <div className="bg-white rounded-xl shadow overflow-hidden">
        <table className="w-full text-sm">
          <thead>
            <tr className="bg-gray-50 border-b text-left">
              <th className="px-4 py-3 font-medium text-gray-600">Name</th>
              <th className="px-4 py-3 font-medium text-gray-600">Phone</th>
              <th className="px-4 py-3 font-medium text-gray-600">Username</th>
              <th className="px-4 py-3 font-medium text-gray-600">Role</th>
              {canDelete && <th className="px-4 py-3 font-medium text-gray-600"></th>}
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={canDelete ? 5 : 4} className="px-4 py-8 text-center text-gray-400">
                  Loading...
                </td>
              </tr>
            ) : pagination.pageItems.length === 0 ? (
              <tr>
                <td colSpan={canDelete ? 5 : 4} className="px-4 py-8 text-center text-gray-400">
                  No collectors yet.
                </td>
              </tr>
            ) : (
              pagination.pageItems.map((c) => (
                <tr key={c.id} className="border-b hover:bg-gray-50 transition">
                  <td className="px-4 py-3 font-semibold text-slate-900">{c.name}</td>
                  <td className="px-4 py-3 text-gray-600">{c.phone ?? '—'}</td>
                  <td className="px-4 py-3 text-gray-600">{c.user?.username ?? '—'}</td>
                  <td className="px-4 py-3">
                    {c.user?.role?.name ? (
                      <span className="bg-blue-100 text-blue-800 px-2 py-0.5 rounded text-xs">{c.user.role.name}</span>
                    ) : (
                      '—'
                    )}
                  </td>
                  {canDelete && (
                    <td className="px-4 py-3 text-right">
                      <button onClick={() => handleDelete(c)} className="text-rose-600 hover:text-rose-800 text-xs font-medium">
                        Delete
                      </button>
                    </td>
                  )}
                </tr>
              ))
            )}
          </tbody>
        </table>
        {!loading && collectors.length > 0 && (
          <TablePagination
            page={pagination.page}
            pageSize={pagination.pageSize}
            pageCount={pagination.pageCount}
            total={pagination.total}
            onPageChange={pagination.setPage}
            onPageSizeChange={pagination.setPageSize}
            itemLabel="collectors"
          />
        )}
      </div>
    </div>
  );
}
