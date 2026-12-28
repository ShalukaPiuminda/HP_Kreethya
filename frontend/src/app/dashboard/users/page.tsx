'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth-context';
import { api, getApiErrorMessage } from '@/lib/api';
import { SearchSelect } from '@/components/search-select';
import { TablePagination, usePagination } from '@/components/table-pagination';

interface User {
  id: number;
  username: string;
  email: string;
  role_id: number;
  /** Branch the user is working in now. */
  BC: string;
  /** Branches the user may work in. */
  branches?: string[];
  role?: { id: number; name: string };
}

interface Role {
  id: number;
  name: string;
}

interface Branch {
  bccode: string;
  name: string;
  is_active?: boolean;
}

function BranchChecklist({
  branches,
  selected,
  onChange,
}: {
  branches: Branch[];
  selected: string[];
  onChange: (next: string[]) => void;
}) {
  const toggle = (code: string) =>
    onChange(selected.includes(code) ? selected.filter((c) => c !== code) : [...selected, code]);

  return (
    <div className="max-h-44 space-y-1 overflow-y-auto rounded-lg border p-2">
      {branches.map((branch) => (
        <label key={branch.bccode} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-sm hover:bg-slate-50">
          <input type="checkbox" checked={selected.includes(branch.bccode)} onChange={() => toggle(branch.bccode)} />
          <span className="w-12 font-mono text-xs">{branch.bccode}</span>
          <span className="flex-1 truncate">{branch.name}</span>
          {branch.is_active === false && <span className="text-xs text-slate-400">inactive</span>}
        </label>
      ))}
      {branches.length === 0 && <p className="px-2 py-1 text-xs text-slate-400">No branches found.</p>}
    </div>
  );
}

export default function UsersPage() {
  const { user: authUser, isSuperAdmin, loading: authLoading } = useAuth();
  const router = useRouter();
  const [users, setUsers] = useState<User[]>([]);
  const [roles, setRoles] = useState<Role[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState({ username: '', email: '', password: '', role_id: '' });
  const [formBranches, setFormBranches] = useState<string[]>([]);
  const [editing, setEditing] = useState<User | null>(null);
  const [editBranches, setEditBranches] = useState<string[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const pagination = usePagination(users);

  const fetchData = async () => {
    try {
      const [uRes, rRes, bRes] = await Promise.all([
        api.getAll<User>('/v1/users'),
        api.getAll<Role>('/v1/roles'),
        api.getAll<Branch>('/v1/branches').catch(() => null),
      ]);
      if (uRes.success && uRes.data) setUsers(uRes.data);
      if (rRes.success && rRes.data) setRoles(rRes.data);
      if (bRes?.success && bRes.data) setBranches(bRes.data);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (authLoading) return;
      if (!isSuperAdmin) {
        setLoading(false);
        router.replace('/dashboard');
        return;
      }
      fetchData();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [authLoading, isSuperAdmin, router]);

  // The current branch is listed even when it has no branch record, so it can always be assigned.
  const branchOptions: Branch[] =
    authUser?.BC && !branches.some((b) => b.bccode === authUser.BC)
      ? [{ bccode: authUser.BC, name: authUser.BC }, ...branches]
      : branches;

  const openCreate = () => {
    setNotice(null);
    setFormBranches(authUser?.BC ? [authUser.BC] : []);
    setShowCreate(true);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    if (formBranches.length === 0) {
      setNotice('Select at least one branch for the user.');
      return;
    }
    try {
      await api.post('/v1/users', { ...form, role_id: parseInt(form.role_id), branches: formBranches });
      setShowCreate(false);
      setForm({ username: '', email: '', password: '', role_id: '' });
      fetchData();
    } catch (error: unknown) {
      setNotice(getApiErrorMessage(error, 'Unable to save the user.'));
    }
  };

  const openEdit = (u: User) => {
    setNotice(null);
    setEditing(u);
    setEditBranches(u.branches?.length ? u.branches : [u.BC]);
  };

  const handleSaveBranches = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setNotice(null);
    if (editBranches.length === 0) {
      setNotice('A user needs at least one branch.');
      return;
    }
    try {
      await api.put(`/v1/users/${editing.id}`, { branches: editBranches });
      setEditing(null);
      fetchData();
    } catch (error: unknown) {
      setNotice(getApiErrorMessage(error, 'Unable to save the branches.'));
    }
  };

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-2xl font-bold text-gray-800">Users</h1>
        <button onClick={openCreate} className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-lg text-sm font-medium transition">+ New User</button>
      </div>

      {notice && !showCreate && !editing && (
        <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {notice}
        </div>
      )}

      {showCreate && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className="bg-white rounded-2xl p-6 w-full max-w-md shadow-2xl">
            <h2 className="text-lg font-bold mb-4">New User</h2>
            <form onSubmit={handleCreate} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">Username *</label>
                <input value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-blue-500 outline-none" required />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">Email *</label>
                <input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-blue-500 outline-none" required />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">Password *</label>
                <input type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} className="w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-blue-500 outline-none" required />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">Role *</label>
                <SearchSelect value={form.role_id} onChange={(value) => setForm({ ...form, role_id: value })} options={roles.map((r) => ({ value: String(r.id), label: r.name }))} placeholder="Select..." searchPlaceholder="Search roles..." className="w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-blue-500 outline-none" required />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">Branches *</label>
                <BranchChecklist branches={branchOptions} selected={formBranches} onChange={setFormBranches} />
                <p className="mt-1 text-xs text-slate-500">A user with more than one branch can switch between them from the account menu.</p>
              </div>
              {notice && <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{notice}</p>}
              <div className="flex gap-3 justify-end pt-2">
                <button type="button" onClick={() => setShowCreate(false)} className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800">Cancel</button>
                <button type="submit" className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-lg text-sm font-medium">Save</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {editing && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className="bg-white rounded-2xl p-6 w-full max-w-md shadow-2xl">
            <h2 className="text-lg font-bold mb-1">Branches for {editing.username}</h2>
            <p className="mb-4 text-xs text-slate-500">Working in {editing.BC} now. Removing that branch moves them to another one they keep.</p>
            <form onSubmit={handleSaveBranches} className="space-y-4">
              <BranchChecklist branches={branchOptions} selected={editBranches} onChange={setEditBranches} />
              {notice && <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{notice}</p>}
              <div className="flex gap-3 justify-end pt-2">
                <button type="button" onClick={() => setEditing(null)} className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800">Cancel</button>
                <button type="submit" className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-lg text-sm font-medium">Save</button>
              </div>
            </form>
          </div>
        </div>
      )}

      <div className="bg-white rounded-xl shadow overflow-hidden">
        <table className="w-full text-sm">
          <thead>
            <tr className="bg-gray-50 border-b text-left">
              <th className="px-4 py-3 font-medium text-gray-600">Username</th>
              <th className="px-4 py-3 font-medium text-gray-600">Email</th>
              <th className="px-4 py-3 font-medium text-gray-600">Role</th>
              <th className="px-4 py-3 font-medium text-gray-600">Working in</th>
              <th className="px-4 py-3 font-medium text-gray-600">Branches</th>
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={6} className="px-4 py-8 text-center text-gray-400">Loading...</td></tr>
            ) : (
              pagination.pageItems.map((u) => (
                <tr key={u.id} className="border-b hover:bg-gray-50 transition">
                  <td className="px-4 py-3 font-medium">{u.username}</td>
                  <td className="px-4 py-3 text-gray-600">{u.email}</td>
                  <td className="px-4 py-3"><span className="bg-blue-100 text-blue-800 px-2 py-0.5 rounded text-xs">{u.role?.name || '-'}</span></td>
                  <td className="px-4 py-3 font-mono text-xs">{u.BC}</td>
                  <td className="px-4 py-3 font-mono text-xs">{(u.branches ?? [u.BC]).join(', ')}</td>
                  <td className="px-4 py-3 text-right">
                    <button type="button" onClick={() => openEdit(u)} className="text-xs font-medium text-blue-600 hover:text-blue-800">Branches</button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
        {!loading && users.length > 0 && (
          <TablePagination
            page={pagination.page}
            pageSize={pagination.pageSize}
            pageCount={pagination.pageCount}
            total={pagination.total}
            onPageChange={pagination.setPage}
            onPageSizeChange={pagination.setPageSize}
            itemLabel="users"
          />
        )}
      </div>
    </div>
  );
}
