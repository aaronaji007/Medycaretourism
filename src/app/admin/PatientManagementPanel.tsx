"use client";

import { useCallback, useEffect, useState } from "react";
import {
  fetchAdminDirectoryAction,
  createCustomerRoleAction,
  updateCustomerRoleAction,
  deleteCustomerRoleAction,
  createPatientAction,
  updatePatientAction,
  deletePatientAction,
  type AdminDirectoryData,
} from "./actions";
import type { CustomerRoleRecord, PatientRecord, Permission } from "@/lib/admin-permissions";

type SubTab = "listing" | "editing" | "roles";

const inputCls =
  "mt-1 w-full rounded-sm border border-line bg-white/70 px-3 py-2 text-sm text-ink outline-none focus:border-ink";
const labelCls = "block font-mono text-[11px] uppercase tracking-wider text-ink/60";
const btnPrimary =
  "rounded-sm bg-signal px-4 py-2 text-xs font-mono uppercase tracking-wider text-white hover:bg-signal-deep transition-colors disabled:opacity-50";

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : "Something went wrong.";
}

export default function PatientManagementPanel({ permissions }: { permissions: Permission[] }) {
  const canManage = permissions.includes("patients:manage");
  const [subTab, setSubTab] = useState<SubTab>("listing");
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
          <h2 className="font-display text-2xl font-medium text-ink">Patient / Customer Management</h2>
          <p className="mt-1 text-sm text-ink/65">
            Bluemoon-style customer listing &amp; search, creation &amp; editing, and roles &amp; permissions — adapted to patient contacts.
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {(["listing", "editing", "roles"] as SubTab[]).map((t) => (
            <button
              key={t}
              onClick={() => setSubTab(t)}
              className={`rounded-sm px-3 py-1.5 font-mono text-[11px] uppercase tracking-wider transition-colors ${
                subTab === t
                  ? "bg-ink text-paper font-semibold"
                  : "border border-ink/20 text-ink/70 hover:border-ink"
              }`}
            >
              {t === "listing" ? "Listing & Search" : t === "editing" ? "Creation & Editing" : "Roles & Permissions"}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="rounded-sm border border-signal/40 bg-signal/10 px-4 py-3 text-sm text-signal">{error}</div>
      )}

      {!data ? (
        <p className="font-mono text-xs uppercase tracking-wider text-ink/50">Loading records…</p>
      ) : (
        <>
          {subTab !== "roles" && (
            <PatientTable
              patients={data.patients}
              roles={data.customerRoles}
              editable={subTab === "editing" && canManage}
              busy={busy}
              onCreate={(d) => run(() => createPatientAction(d))}
              onUpdate={(d) => run(() => updatePatientAction(d))}
              onDelete={(id) => run(() => deletePatientAction(id))}
            />
          )}
          {subTab === "roles" && (
            <CustomerRolesEditor
              roles={data.customerRoles}
              busy={busy}
              canManage={canManage}
              onCreate={(d) => run(() => createCustomerRoleAction(d))}
              onUpdate={(d) => run(() => updateCustomerRoleAction(d))}
              onDelete={(id) => run(() => deleteCustomerRoleAction(id))}
            />
          )}
        </>
      )}
    </div>
  );
}

function PatientTable({
  patients,
  roles,
  editable,
  busy,
  onCreate,
  onUpdate,
  onDelete,
}: {
  patients: PatientRecord[];
  roles: CustomerRoleRecord[];
  editable: boolean;
  busy: boolean;
  onCreate: (d: { name: string; email: string; phone: string; role?: string }) => Promise<void>;
  onUpdate: (d: { id: string; name?: string; email?: string; phone?: string; role?: string; isActive?: boolean }) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}) {
  const [search, setSearch] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const blank = { name: "", email: "", phone: "", role: roles[0]?.name || "Patient" };
  const [form, setForm] = useState(blank);

  const filtered = patients.filter(
    (p) =>
      p.name.toLowerCase().includes(search.toLowerCase()) ||
      p.email.toLowerCase().includes(search.toLowerCase()) ||
      p.phone.toLowerCase().includes(search.toLowerCase()),
  );

  const startEdit = (p: PatientRecord) => {
    setEditingId(p.id);
    setForm({ name: p.name, email: p.email, phone: p.phone, role: p.role });
  };

  return (
    <div className="rounded-lg border border-line bg-paper p-6 shadow-panel">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-display text-xl text-ink">{editable ? "Patient Creation & Editing" : "Patient Listing & Search"}</h3>
          <p className="mt-0.5 text-xs text-ink/60">{patients.length} records</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name, email or phone…"
            className="rounded-sm border border-line bg-white/70 px-3 py-2 text-xs text-ink outline-none focus:border-ink"
          />
          {editable && (
            <button onClick={() => { setShowCreate(!showCreate); setEditingId(null); }} className={btnPrimary}>
              {showCreate ? "Cancel" : "+ Add Patient"}
            </button>
          )}
        </div>
      </div>

      {showCreate && editable && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            await onCreate(form);
            setForm(blank);
            setShowCreate(false);
          }}
          className="mt-5 rounded-lg border-2 border-signal/30 bg-paper-deep/30 p-5 space-y-4"
        >
          <h4 className="font-display text-lg text-ink">New Patient Record</h4>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block"><span className={labelCls}>Name *</span><input required className={inputCls} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
            <label className="block"><span className={labelCls}>Email *</span><input required type="email" className={inputCls} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
            <label className="block"><span className={labelCls}>Phone</span><input className={inputCls} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></label>
            <label className="block"><span className={labelCls}>Role</span>
              <select className={inputCls} value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
                {roles.map((r) => <option key={r.id} value={r.name}>{r.name}</option>)}
              </select>
            </label>
          </div>
          <button type="submit" disabled={busy} className={btnPrimary}>Save Patient</button>
        </form>
      )}

      <div className="mt-5 overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-line font-mono text-[10px] uppercase tracking-wider text-ink/50">
              <th className="py-2 pr-3">Name</th>
              <th className="py-2 pr-3">Email</th>
              <th className="py-2 pr-3">Phone</th>
              <th className="py-2 pr-3">Join Date</th>
              <th className="py-2 pr-3">Role</th>
              {editable && <th className="py-2">Status / Actions</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-line/70">
            {filtered.map((p) => (
              <tr key={p.id}>
                <td className="py-3 pr-3 font-medium text-ink">{p.name}</td>
                <td className="py-3 pr-3 text-ink/70">{p.email}</td>
                <td className="py-3 pr-3 text-ink/70">{p.phone || "—"}</td>
                <td className="py-3 pr-3 text-ink/60 whitespace-nowrap">{new Date(p.joinDate).toLocaleDateString()}</td>
                <td className="py-3 pr-3 text-ink/70">{p.role || "—"}</td>
                {editable && (
                  <td className="py-3 whitespace-nowrap space-x-2">
                    <button onClick={() => startEdit(p)} className="font-mono text-[11px] uppercase text-signal hover:underline">Edit</button>
                    <button onClick={() => void onUpdate({ id: p.id, isActive: !p.isActive })} className="font-mono text-[11px] uppercase text-ink/70 hover:underline">
                      {p.isActive ? "Deactivate" : "Activate"}
                    </button>
                    <button
                      onClick={async () => { if (confirm(`Delete patient "${p.name}"?`)) await onDelete(p.id); }}
                      className="font-mono text-[11px] uppercase text-red-600 hover:underline"
                    >
                      Delete
                    </button>
                  </td>
                )}
              </tr>
            ))}
            {filtered.length === 0 && (
              <tr><td colSpan={editable ? 6 : 5} className="py-6 text-center text-ink/50">No patient records found</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {editingId && editable && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            await onUpdate({ id: editingId, name: form.name, email: form.email, phone: form.phone, role: form.role });
            setEditingId(null);
          }}
          className="mt-5 rounded-lg border-2 border-signal/30 bg-paper-deep/30 p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h4 className="font-display text-lg text-ink">Edit Patient</h4>
            <button type="button" onClick={() => setEditingId(null)} className="font-mono text-[11px] uppercase text-ink/60 hover:underline">Cancel</button>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block"><span className={labelCls}>Name</span><input required className={inputCls} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
            <label className="block"><span className={labelCls}>Email</span><input required type="email" className={inputCls} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
            <label className="block"><span className={labelCls}>Phone</span><input className={inputCls} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></label>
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

function CustomerRolesEditor({
  roles,
  busy,
  canManage,
  onCreate,
  onUpdate,
  onDelete,
}: {
  roles: CustomerRoleRecord[];
  busy: boolean;
  canManage: boolean;
  onCreate: (d: { name: string; description: string; permissions: string[] }) => Promise<void>;
  onUpdate: (d: { id: string; name: string; description: string; permissions: string[] }) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}) {
  const blank = { name: "", description: "", permissionsText: "" };
  const [form, setForm] = useState(blank);
  const [editingId, setEditingId] = useState<string | null>(null);

  return (
    <div className="grid gap-6 lg:grid-cols-5">
      {canManage && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const payload = {
              name: form.name,
              description: form.description,
              permissions: form.permissionsText.split(",").map((x) => x.trim()).filter(Boolean),
            };
            if (editingId) await onUpdate({ id: editingId, ...payload });
            else await onCreate(payload);
            setForm(blank);
            setEditingId(null);
          }}
          className="lg:col-span-2 rounded-lg border border-line bg-paper p-6 shadow-panel space-y-4"
        >
          <h3 className="font-display text-xl text-ink">{editingId ? "Edit Customer Role" : "Create Customer Role"}</h3>
          <label className="block"><span className={labelCls}>Role Name *</span><input required className={inputCls} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
          <label className="block"><span className={labelCls}>Description</span><textarea rows={2} className={inputCls} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></label>
          <label className="block"><span className={labelCls}>Permissions (comma-separated)</span>
            <input className={inputCls} value={form.permissionsText} onChange={(e) => setForm({ ...form, permissionsText: e.target.value })} placeholder="Inquiries, Care packages" />
          </label>
          <div className="flex gap-2">
            <button type="submit" disabled={busy} className={btnPrimary}>{editingId ? "Update" : "Save"}</button>
            {editingId && <button type="button" onClick={() => { setEditingId(null); setForm(blank); }} className="rounded-sm border border-line px-3 py-2 text-xs text-ink">Cancel</button>}
          </div>
        </form>
      )}
      <div className={`${canManage ? "lg:col-span-3" : "lg:col-span-5"} rounded-lg border border-line bg-paper p-6 shadow-panel overflow-x-auto`}>
        <h3 className="font-display text-xl text-ink mb-4">Customer Roles</h3>
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-line font-mono text-[10px] uppercase tracking-wider text-ink/50">
              <th className="py-2 pr-3">Role</th>
              <th className="py-2 pr-3">Description</th>
              <th className="py-2 pr-3">Permissions</th>
              {canManage && <th className="py-2">Actions</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-line/70">
            {roles.map((r) => (
              <tr key={r.id}>
                <td className="py-3 pr-3 font-medium text-ink">{r.name}</td>
                <td className="py-3 pr-3 text-ink/65">{r.description || "—"}</td>
                <td className="py-3 pr-3 text-ink/70">{r.permissions.join(", ") || "—"}</td>
                {canManage && (
                  <td className="py-3 whitespace-nowrap space-x-2">
                    <button
                      onClick={() => { setEditingId(r.id); setForm({ name: r.name, description: r.description, permissionsText: r.permissions.join(", ") }); }}
                      className="font-mono text-[11px] uppercase text-signal hover:underline"
                    >Edit</button>
                    <button
                      onClick={async () => { if (confirm(`Delete role "${r.name}"?`)) await onDelete(r.id); }}
                      className="font-mono text-[11px] uppercase text-red-600 hover:underline"
                    >Delete</button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
