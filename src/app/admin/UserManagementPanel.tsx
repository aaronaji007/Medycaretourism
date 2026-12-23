"use client";

import { useCallback, useEffect, useState } from "react";
import {
  fetchAdminDirectoryAction,
  createAdminRoleAction,
  updateAdminRoleAction,
  deleteAdminRoleAction,
  createAdminUserAction,
  updateAdminUserAction,
  deleteAdminUserAction,
  adminResetUserPasswordAction,
  type AdminDirectoryData,
} from "./actions";
import {
  ALL_PERMISSIONS,
  PERMISSION_LABELS,
  type AdminRoleRecord,
  type Permission,
} from "@/lib/admin-permissions";

type SubTab = "roles" | "users" | "reset";

type PublicUser = AdminDirectoryData["users"][number];

const inputCls =
  "mt-1 w-full rounded-sm border border-line bg-white/70 px-3 py-2 text-sm text-ink outline-none focus:border-ink";
const labelCls = "block font-mono text-[11px] uppercase tracking-wider text-ink/60";
const btnPrimary =
  "rounded-sm bg-signal px-4 py-2 text-xs font-mono uppercase tracking-wider text-white hover:bg-signal-deep transition-colors disabled:opacity-50";
const btnGhost =
  "rounded-sm border border-ink/20 px-3 py-1.5 text-xs font-mono uppercase text-ink hover:bg-paper-deep transition-colors";

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : "Something went wrong.";
}

export default function UserManagementPanel({ permissions }: { permissions: Permission[] }) {
  const canManageUsers = permissions.includes("users:manage");
  const canManageRoles = permissions.includes("roles:manage");
  const [subTab, setSubTab] = useState<SubTab>(canManageRoles ? "roles" : "users");
  const [data, setData] = useState<AdminDirectoryData | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await fetchAdminDirectoryAction());
      setError("");
    } catch (err) {
      setError(messageOf(err));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try {
      await fn();
      await load();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-line bg-paper p-6 shadow-panel">
        <div>
          <h2 className="font-display text-2xl font-medium text-ink">User Management</h2>
          <p className="mt-1 text-sm text-ink/65">
            Bluemoon-style admin accounts, roles &amp; permissions, user listing/search, creation/editing and password resets.
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {(["roles", "users", "reset"] as SubTab[])
            .filter((t) => (t === "roles" ? canManageRoles : canManageUsers))
            .map((t) => (
              <button
                key={t}
                onClick={() => setSubTab(t)}
                className={`rounded-sm px-3 py-1.5 font-mono text-[11px] uppercase tracking-wider transition-colors ${
                  subTab === t
                    ? "bg-ink text-paper font-semibold"
                    : "border border-ink/20 text-ink/70 hover:border-ink"
                }`}
              >
                {t === "roles" ? "Roles & Permissions" : t === "users" ? "Users (List / Create / Edit)" : "Reset Password"}
              </button>
            ))}
        </div>
      </div>

      {error && (
        <div className="rounded-sm border border-signal/40 bg-signal/10 px-4 py-3 text-sm text-signal">
          {error}
        </div>
      )}

      {!data ? (
        <p className="font-mono text-xs uppercase tracking-wider text-ink/50">Loading directory…</p>
      ) : subTab === "roles" && canManageRoles ? (
        <RolesEditor
          roles={data.roles}
          busy={busy}
          onCreate={(d) => run(() => createAdminRoleAction(d))}
          onUpdate={(d) => run(() => updateAdminRoleAction(d))}
          onDelete={(id) => run(() => deleteAdminRoleAction(id))}
        />
      ) : subTab === "reset" && canManageUsers ? (
        <ResetPasswordEditor users={data.users} busy={busy} onReset={(d) => run(() => adminResetUserPasswordAction(d))} />
      ) : (
        <UsersEditor
          users={data.users}
          roles={data.roles}
          canManage={canManageUsers}
          busy={busy}
          onCreate={(d) => run(() => createAdminUserAction(d))}
          onUpdate={(d) => run(() => updateAdminUserAction(d))}
          onDelete={(id) => run(() => deleteAdminUserAction(id))}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Roles & Permissions (Bluemoon /admin/user-management/roles-permissions)
// ---------------------------------------------------------------------------

function RolesEditor({
  roles,
  busy,
  onCreate,
  onUpdate,
  onDelete,
}: {
  roles: AdminRoleRecord[];
  busy: boolean;
  onCreate: (d: { name: string; description: string; permissions: string[] }) => Promise<void>;
  onUpdate: (d: { id: string; name: string; description: string; permissions: string[] }) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}) {
  const blank = { name: "", description: "", permissions: [] as Permission[] };
  const [form, setForm] = useState(blank);
  const [editingId, setEditingId] = useState<string | null>(null);

  const togglePerm = (p: Permission) => {
    setForm((f) => ({
      ...f,
      permissions: f.permissions.includes(p)
        ? f.permissions.filter((x) => x !== p)
        : [...f.permissions, p],
    }));
  };

  const editRole = (role: AdminRoleRecord) => {
    setEditingId(role.id);
    setForm({ name: role.name, description: role.description, permissions: [...role.permissions] });
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) return;
    if (editingId) await onUpdate({ id: editingId, ...form });
    else await onCreate(form);
    setForm(blank);
    setEditingId(null);
  };

  return (
    <div className="grid gap-6 lg:grid-cols-5">
      <form onSubmit={submit} className="lg:col-span-2 rounded-lg border border-line bg-paper p-6 shadow-panel space-y-4">
        <div className="flex items-center justify-between border-b border-line pb-3">
          <h3 className="font-display text-xl text-ink">{editingId ? "Edit Role" : "Create Role"}</h3>
          {editingId && (
            <button type="button" onClick={() => { setEditingId(null); setForm(blank); }} className="font-mono text-[11px] uppercase text-signal hover:underline">
              Cancel edit
            </button>
          )}
        </div>
        <label className="block">
          <span className={labelCls}>Role Name *</span>
          <input className={inputCls} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Coordinator" required />
        </label>
        <label className="block">
          <span className={labelCls}>Description</span>
          <textarea rows={2} className={inputCls} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        </label>
        <div>
          <span className={labelCls}>Permissions</span>
          <div className="mt-2 space-y-2">
            {ALL_PERMISSIONS.map((p) => (
              <label key={p} className="flex items-center gap-2 text-sm text-ink/80">
                <input
                  type="checkbox"
                  checked={form.permissions.includes(p)}
                  onChange={() => togglePerm(p)}
                  disabled={editingId === "role-admin"}
                />
                <span>{PERMISSION_LABELS[p]}</span>
                <span className="font-mono text-[10px] text-ink/40">{p}</span>
              </label>
            ))}
          </div>
        </div>
        <button type="submit" disabled={busy} className={btnPrimary}>
          {editingId ? "Update Role" : "Save Role"}
        </button>
      </form>

      <div className="lg:col-span-3 rounded-lg border border-line bg-paper p-6 shadow-panel overflow-x-auto">
        <h3 className="font-display text-xl text-ink mb-4">Roles &amp; Assigned Permissions</h3>
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-line font-mono text-[10px] uppercase tracking-wider text-ink/50">
              <th className="py-2 pr-3">Role</th>
              <th className="py-2 pr-3">Description</th>
              <th className="py-2 pr-3">Permissions</th>
              <th className="py-2">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line/70">
            {roles.map((r) => (
              <tr key={r.id}>
                <td className="py-3 pr-3 font-medium text-ink">{r.name}</td>
                <td className="py-3 pr-3 text-ink/65">{r.description || "—"}</td>
                <td className="py-3 pr-3">
                  <div className="flex flex-wrap gap-1">
                    {r.permissions.map((p) => (
                      <span key={p} className="rounded-sm bg-paper-deep/80 px-1.5 py-0.5 font-mono text-[10px] text-ink/70">
                        {p}
                      </span>
                    ))}
                  </div>
                </td>
                <td className="py-3 whitespace-nowrap space-x-2">
                  <button onClick={() => editRole(r)} className="font-mono text-[11px] uppercase text-signal hover:underline">Edit</button>
                  {r.name !== "Admin" && (
                    <button onClick={() => void runDelete(() => onDelete(r.id))} className="font-mono text-[11px] uppercase text-red-600 hover:underline">Delete</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );

  async function runDelete(fn: () => Promise<void>) {
    if (!confirm("Delete this role?")) return;
    await fn();
  }
}

// ---------------------------------------------------------------------------
// Users: listing/search, creation & editing (Bluemoon user-editing / listing-search)
// ---------------------------------------------------------------------------

function UsersEditor({
  users,
  roles,
  canManage,
  busy,
  onCreate,
  onUpdate,
  onDelete,
}: {
  users: PublicUser[];
  roles: AdminRoleRecord[];
  canManage: boolean;
  busy: boolean;
  onCreate: (d: { name: string; username: string; email: string; role: string; password: string }) => Promise<void>;
  onUpdate: (d: { id: string; name?: string; username?: string; email?: string; role?: string; isActive?: boolean }) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}) {
  const [search, setSearch] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState({ name: "", username: "", email: "", role: "Staff", password: "" });

  const filtered = users.filter(
    (u) =>
      u.name.toLowerCase().includes(search.toLowerCase()) ||
      u.username.toLowerCase().includes(search.toLowerCase()) ||
      u.email.toLowerCase().includes(search.toLowerCase()),
  );

  const startEdit = (u: PublicUser) => {
    setEditingId(u.id);
    setForm({ name: u.name, username: u.username, email: u.email, role: u.role, password: "" });
    setShowCreate(false);
  };

  const submitCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    await onCreate(form);
    setForm({ name: "", username: "", email: "", role: "Staff", password: "" });
    setShowCreate(false);
  };

  return (
    <div className="space-y-6">
      <div className="rounded-lg border border-line bg-paper p-6 shadow-panel">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-xl text-ink">User Listing &amp; Search</h3>
            <p className="mt-1 text-xs text-ink/60">{users.length} admin accounts</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, username or email…"
              className="rounded-sm border border-line bg-white/70 px-3 py-2 text-xs text-ink outline-none focus:border-ink"
            />
            {canManage && (
              <button
                onClick={() => { setShowCreate(!showCreate); setEditingId(null); }}
                className={btnPrimary}
              >
                {showCreate ? "Cancel" : "+ Create User"}
              </button>
            )}
          </div>
        </div>

        {showCreate && (
          <form onSubmit={submitCreate} className="mt-5 rounded-lg border-2 border-signal/30 bg-paper-deep/30 p-5 space-y-4">
            <h4 className="font-display text-lg text-ink">Create Admin User (real login)</h4>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block"><span className={labelCls}>Full Name *</span><input required className={inputCls} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
              <label className="block"><span className={labelCls}>Username *</span><input required className={inputCls} value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} placeholder="e.g. coordinator1" /></label>
              <label className="block"><span className={labelCls}>Email</span><input type="email" className={inputCls} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
              <label className="block"><span className={labelCls}>Role *</span>
                <select className={inputCls} value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
                  {roles.map((r) => <option key={r.id} value={r.name}>{r.name}</option>)}
                </select>
              </label>
              <label className="block sm:col-span-2"><span className={labelCls}>Temporary Password * (min 10 chars)</span>
                <input required type="password" className={inputCls} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
              </label>
            </div>
            <button type="submit" disabled={busy} className={btnPrimary}>Save User</button>
          </form>
        )}

        <div className="mt-5 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-line font-mono text-[10px] uppercase tracking-wider text-ink/50">
                <th className="py-2 pr-3">Name</th>
                <th className="py-2 pr-3">Username / Email</th>
                <th className="py-2 pr-3">Role</th>
                <th className="py-2 pr-3">Status</th>
                {canManage && <th className="py-2">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-line/70">
              {filtered.map((u) => (
                <tr key={u.id}>
                  <td className="py-3 pr-3 font-medium text-ink">{u.name}</td>
                  <td className="py-3 pr-3 text-ink/70">
                    <span className="font-mono text-ink">{u.username}</span>
                    {u.email && <span className="block text-xs">{u.email}</span>}
                  </td>
                  <td className="py-3 pr-3">{u.role}</td>
                  <td className="py-3 pr-3">
                    <span className={`rounded-sm px-2 py-0.5 font-mono text-[10px] uppercase ${u.isActive ? "bg-emerald-100 text-emerald-800" : "bg-paper-deep text-ink/60"}`}>
                      {u.isActive ? "Active" : "Inactive"}
                    </span>
                    {u.mustChangePassword && <span className="block font-mono text-[10px] text-signal">default password</span>}
                  </td>
                  {canManage && (
                    <td className="py-3 whitespace-nowrap space-x-2">
                      <button onClick={() => startEdit(u)} className="font-mono text-[11px] uppercase text-signal hover:underline">Edit</button>
                      {u.id !== "user-root" && (
                        <button onClick={() => void onUpdate({ id: u.id, isActive: !u.isActive })} className="font-mono text-[11px] uppercase text-ink/70 hover:underline">
                          {u.isActive ? "Deactivate" : "Activate"}
                        </button>
                      )}
                      {u.id !== "user-root" && (
                        <button
                          onClick={async () => { if (confirm(`Delete user "${u.username}"?`)) await onDelete(u.id); }}
                          className="font-mono text-[11px] uppercase text-red-600 hover:underline"
                        >
                          Delete
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr><td colSpan={canManage ? 5 : 4} className="py-6 text-center text-ink/50">No users found</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {editingId && canManage && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            await onUpdate({
              id: editingId,
              name: form.name,
              username: form.username,
              email: form.email,
              role: form.role,
            });
            setEditingId(null);
          }}
          className="rounded-lg border-2 border-signal/30 bg-paper p-6 shadow-panel space-y-4"
        >
          <div className="flex items-center justify-between border-b border-line pb-3">
            <h3 className="font-display text-xl text-ink">Edit User</h3>
            <button type="button" onClick={() => setEditingId(null)} className={btnGhost}>Cancel</button>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block"><span className={labelCls}>Full Name</span><input required className={inputCls} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
            <label className="block"><span className={labelCls}>Username</span><input required className={inputCls} value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} /></label>
            <label className="block"><span className={labelCls}>Email</span><input type="email" className={inputCls} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
            <label className="block"><span className={labelCls}>Role</span>
              <select className={inputCls} value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
                {roles.map((r) => <option key={r.id} value={r.name}>{r.name}</option>)}
              </select>
            </label>
          </div>
          <button type="submit" disabled={busy} className={btnPrimary}>Save Changes</button>
        </form>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Reset Password (Bluemoon /admin/user-management/forget-password)
// ---------------------------------------------------------------------------

function ResetPasswordEditor({
  users,
  busy,
  onReset,
}: {
  users: PublicUser[];
  busy: boolean;
  onReset: (d: { id: string; newPassword: string }) => Promise<void>;
}) {
  const [userId, setUserId] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [done, setDone] = useState("");

  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        setDone("");
        await onReset({ id: userId, newPassword });
        setNewPassword("");
        setDone("Password updated. Existing sessions for this user were signed out.");
      }}
      className="max-w-xl rounded-lg border border-line bg-paper p-6 shadow-panel space-y-4"
    >
      <h3 className="font-display text-xl text-ink">Reset User Password</h3>
      <p className="text-xs text-ink/60">Changing a password invalidates all active sessions for that user.</p>
      <label className="block">
        <span className={labelCls}>Select User *</span>
        <select required className={inputCls} value={userId} onChange={(e) => setUserId(e.target.value)}>
          <option value="">Choose a user…</option>
          {users.map((u) => <option key={u.id} value={u.id}>{u.name} ({u.username})</option>)}
        </select>
      </label>
      <label className="block">
        <span className={labelCls}>New Password * (min 10 chars)</span>
        <input required type="password" className={inputCls} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
      </label>
      <button type="submit" disabled={busy} className={btnPrimary}>Reset Password</button>
      {done && <p className="text-xs text-emerald-700">{done}</p>}
    </form>
  );
}
