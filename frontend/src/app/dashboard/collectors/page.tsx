'use client';

import { useEffect, useMemo, useState } from 'react';
import { Eye, EyeOff, Pencil, Trash2, UsersRound } from 'lucide-react';
import { LoadingTableRow, OperationHeader, OperationModal, OperationNotice } from '@/components/operation-ui';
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
  const canUpdate = hasPermission('collectors', 'can_update');
  const canDelete = hasPermission('collectors', 'can_delete');

  const [collectors, setCollectors] = useState<Collector[]>([]);
  const [roles, setRoles] = useState<Role[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [viewing, setViewing] = useState<Collector | null>(null);
  const [saving, setSaving] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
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

  const openCreate = () => {
    setEditingId(null);
    setForm(emptyForm);
    setShowPassword(false);
    setShowCreate(true);
  };

  const openEdit = (collector: Collector) => {
    setViewing(null);
    setEditingId(collector.id);
    setForm({
      name: collector.name,
      phone: collector.phone ?? '',
      username: collector.user?.username ?? '',
      email: collector.user?.email ?? '',
      password: '',
      role_id: collector.user?.role_id ? String(collector.user.role_id) : '',
    });
    setShowPassword(false);
    setShowCreate(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setNotice(null);
    try {
      const payload: Record<string, unknown> = { ...form, role_id: parseInt(form.role_id) };
      if (editingId) {
        if (!payload.password) delete payload.password;
        await api.put(`/v1/collectors/${editingId}`, payload);
        setNotice({ type: 'success', message: 'Collector updated.' });
      } else {
        await api.post('/v1/collectors', payload);
        setNotice({ type: 'success', message: 'Collector created.' });
      }
      setShowCreate(false);
      setForm(emptyForm);
      fetchData();
    } catch (error: unknown) {
      setNotice({ type: 'error', message: getApiErrorMessage(error, 'Unable to save the collector.') });
    } finally {
      setSaving(false);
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
            onClick={openCreate}
            className="inline-flex shrink-0 items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-700"
          >
            + New Collector
          </button>
        )}
      </div>

      {notice && <OperationNotice type={notice.type}>{notice.message}</OperationNotice>}

      {showCreate && (
        <OperationModal title={editingId ? 'Edit Collector' : 'New Collector'} onClose={() => setShowCreate(false)} width="max-w-md" icon={UsersRound}>
          <form onSubmit={handleSubmit} className="space-y-4 p-6">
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
              <label className="block text-xs font-medium text-gray-600 mb-1">
                Password {editingId ? '' : '*'}
              </label>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={form.password}
                  onChange={(e) => setForm({ ...form, password: e.target.value })}
                  placeholder={editingId ? 'Leave blank to keep the current password' : undefined}
                  className="w-full px-3 py-2 pr-10 border rounded-lg text-sm focus:ring-2 focus:ring-indigo-500 outline-none"
                  required={!editingId}
                  minLength={8}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute inset-y-0 right-0 flex items-center px-3 text-gray-400 hover:text-gray-600"
                  tabIndex={-1}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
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
              <button
                type="submit"
                disabled={saving}
                className="bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 rounded-lg text-sm font-medium disabled:cursor-not-allowed disabled:bg-indigo-300"
              >
                {saving ? 'Saving...' : 'Save'}
              </button>
            </div>
          </form>
        </OperationModal>
      )}

      {viewing && (
        <OperationModal title={viewing.name} onClose={() => setViewing(null)} width="max-w-md" icon={UsersRound}>
          <div className="space-y-4 p-6">
            <dl className="divide-y divide-slate-100 rounded-2xl border border-slate-200">
              {[
                ['Name', viewing.name],
                ['Phone', viewing.phone ?? '—'],
                ['Username', viewing.user?.username ?? '—'],
                ['Email', viewing.user?.email ?? '—'],
                ['Role', viewing.user?.role?.name ?? '—'],
              ].map(([label, value]) => (
                <div key={label} className="flex items-center justify-between gap-3 px-4 py-3">
                  <dt className="text-xs font-semibold uppercase text-slate-500">{label}</dt>
                  <dd className="text-sm font-medium text-slate-900">{value}</dd>
                </div>
              ))}
            </dl>
            <div className="flex justify-end gap-3 pt-2">
              <button type="button" onClick={() => setViewing(null)} className="px-4 py-2 text-sm text-slate-600 hover:text-slate-800">
                Close
              </button>
              {canUpdate && (
                <button
                  type="button"
                  onClick={() => openEdit(viewing)}
                  className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700"
                >
                  Edit
                </button>
              )}
            </div>
          </div>
        </OperationModal>
      )}

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="content-scrollbar overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                <th className="px-4 py-3">Name</th>
                <th className="px-4 py-3">Phone</th>
                <th className="px-4 py-3">Username</th>
                <th className="px-4 py-3">Role</th>
                <th className="px-4 py-3"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <LoadingTableRow columns={5} label="Loading collectors..." />
              ) : pagination.pageItems.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-14 text-center text-slate-400">
                    No collectors yet.
                  </td>
                </tr>
              ) : (
                pagination.pageItems.map((c) => (
                  <tr key={c.id} className="cursor-pointer hover:bg-slate-50/70" onClick={() => setViewing(c)}>
                    <td className="px-4 py-3 font-semibold text-slate-900">{c.name}</td>
                    <td className="px-4 py-3 text-slate-600">{c.phone ?? '—'}</td>
                    <td className="px-4 py-3 text-slate-600">{c.user?.username ?? '—'}</td>
                    <td className="px-4 py-3">
                      {c.user?.role?.name ? (
                        <span className="inline-flex items-center rounded-full bg-indigo-50 px-2.5 py-1 text-xs font-semibold text-indigo-700 ring-1 ring-inset ring-indigo-200">
                          {c.user.role.name}
                        </span>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="px-4 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                      <div className="flex justify-end gap-3 text-xs font-medium">
                        <button onClick={() => setViewing(c)} className="inline-flex items-center gap-1 text-indigo-600 hover:text-indigo-800">
                          <Eye className="h-3.5 w-3.5" />
                          View
                        </button>
                        {canUpdate && (
                          <button onClick={() => openEdit(c)} className="inline-flex items-center gap-1 text-amber-600 hover:text-amber-800">
                            <Pencil className="h-3.5 w-3.5" />
                            Edit
                          </button>
                        )}
                        {canDelete && (
                          <button onClick={() => handleDelete(c)} className="inline-flex items-center gap-1 text-rose-600 hover:text-rose-800">
                            <Trash2 className="h-3.5 w-3.5" />
                            Delete
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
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
      </section>
    </div>
  );
}
