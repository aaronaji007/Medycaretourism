"use client";

import { useEffect, useMemo, useState } from "react";
import { useAdminContent } from "@/lib/admin-content";
import { fetchAdminDirectoryAction } from "./actions";

function downloadCsv(filename: string, headers: string[], rows: string[][]) {
  const esc = (v: string) => `"${v.replace(/"/g, '""')}"`;
  const csv = [headers, ...rows].map((r) => r.map(esc).join(",")).join("\r\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

const cardCls = "rounded-lg border border-line bg-paper p-5 shadow-panel";
const btnCls =
  "rounded-sm border border-ink/20 px-3 py-1.5 font-mono text-[11px] uppercase tracking-wider text-ink hover:bg-paper-deep transition-colors";

export default function ReportsPanel() {
  const { resolvedSpecialties, resolvedPackages, inquiries, subscribers } = useAdminContent();
  const [userCount, setUserCount] = useState(0);
  const [statusFilter, setStatusFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  useEffect(() => {
    fetchAdminDirectoryAction()
      .then((d) => setUserCount(d.users.length))
      .catch(() => {});
  }, []);

  const filteredInquiries = useMemo(
    () =>
      inquiries.filter((i) => {
        if (statusFilter !== "all" && i.status !== statusFilter) return false;
        if (dateFrom && new Date(i.createdAt) < new Date(dateFrom)) return false;
        if (dateTo && new Date(i.createdAt) > new Date(`${dateTo}T23:59:59`)) return false;
        if (search) {
          const q = search.toLowerCase();
          if (
            !i.name.toLowerCase().includes(q) &&
            !i.email.toLowerCase().includes(q) &&
            !i.condition.toLowerCase().includes(q) &&
            !(i.country || "").toLowerCase().includes(q)
          ) return false;
        }
        return true;
      }),
    [inquiries, statusFilter, dateFrom, dateTo, search],
  );

  const cards = [
    { label: "Total Inquiries", value: inquiries.length },
    { label: "New Inquiries", value: inquiries.filter((i) => i.status === "new").length, accent: true },
    { label: "Subscribers", value: subscribers.length },
    { label: "Admin Users", value: userCount },
    { label: "Specialties", value: resolvedSpecialties.length },
    { label: "Care Packages", value: resolvedPackages.length },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-line bg-paper p-6 shadow-panel">
        <div>
          <h2 className="font-display text-2xl font-medium text-ink">Reports</h2>
          <p className="mt-1 text-sm text-ink/65">
            Live inquiries, subscribers and account summaries — filter and export as CSV.
          </p>
        </div>
        <button
          onClick={() =>
            downloadCsv(
              "medicare-overview-report.csv",
              ["Metric", "Value"],
              cards.map((c) => [c.label, String(c.value)]),
            )
          }
          className={btnCls}
        >
          Export Summary CSV
        </button>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-6">
        {cards.map((c) => (
          <div key={c.label} className={cardCls}>
            <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink/50">{c.label}</p>
            <p className={`mt-2 font-display text-3xl font-medium ${c.accent ? "text-signal" : "text-ink"}`}>
              {c.value}
            </p>
          </div>
        ))}
      </div>

      {/* Inquiries report */}
      <div className="rounded-lg border border-line bg-paper p-6 shadow-panel">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-xl text-ink">Inquiries Report</h3>
            <p className="mt-0.5 text-xs text-ink/60">{filteredInquiries.length} of {inquiries.length} records</p>
          </div>
          <button
            onClick={() =>
              downloadCsv(
                "medicare-inquiries-report.csv",
                ["Date", "Name", "Email", "Condition", "Procedure", "Timeline", "Country", "Status", "Notes"],
                filteredInquiries.map((i) => [
                  new Date(i.createdAt).toISOString(),
                  i.name,
                  i.email,
                  i.condition,
                  i.procedure || "",
                  i.timeline,
                  i.country || "",
                  i.status,
                  i.notes || "",
                ]),
              )
            }
            className={btnCls}
          >
            Export Inquiries CSV
          </button>
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name, email, condition, country…"
            className="rounded-sm border border-line bg-white/70 px-3 py-2 text-xs text-ink outline-none focus:border-ink"
          />
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-sm border border-line bg-white/70 px-3 py-2 text-xs text-ink outline-none focus:border-ink"
          >
            <option value="all">All statuses</option>
            <option value="new">New</option>
            <option value="read">Read</option>
          </select>
          <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="rounded-sm border border-line bg-white/70 px-3 py-2 text-xs text-ink" />
          <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="rounded-sm border border-line bg-white/70 px-3 py-2 text-xs text-ink" />
        </div>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-line font-mono text-[10px] uppercase tracking-wider text-ink/50">
                <th className="py-2 pr-3">Date</th>
                <th className="py-2 pr-3">Name</th>
                <th className="py-2 pr-3">Condition</th>
                <th className="py-2 pr-3">Country</th>
                <th className="py-2 pr-3">Timeline</th>
                <th className="py-2">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line/70">
              {filteredInquiries.map((i) => (
                <tr key={i.id}>
                  <td className="py-3 pr-3 text-ink/60 whitespace-nowrap">{new Date(i.createdAt).toLocaleDateString()}</td>
                  <td className="py-3 pr-3">
                    <span className="font-medium text-ink">{i.name}</span>
                    <span className="block text-xs text-ink/50">{i.email}</span>
                  </td>
                  <td className="py-3 pr-3 text-ink/75">{i.condition}</td>
                  <td className="py-3 pr-3 text-ink/70">{i.country || "—"}</td>
                  <td className="py-3 pr-3 font-mono text-[11px] text-ink/60">{i.timeline}</td>
                  <td className="py-3">
                    <span className={`rounded-sm px-2 py-0.5 font-mono text-[10px] uppercase ${i.status === "new" ? "bg-signal/15 text-signal font-semibold" : "bg-paper-deep text-ink/60"}`}>
                      {i.status}
                    </span>
                  </td>
                </tr>
              ))}
              {filteredInquiries.length === 0 && (
                <tr><td colSpan={6} className="py-6 text-center text-ink/50">No inquiry records match the filters.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Subscribers report */}
      <div className="rounded-lg border border-line bg-paper p-6 shadow-panel">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="font-display text-xl text-ink">Subscribers Report</h3>
          <button
            onClick={() =>
              downloadCsv(
                "medicare-subscribers-report.csv",
                ["Date", "Email"],
                subscribers.map((s) => [new Date(s.createdAt).toISOString(), s.email]),
              )
            }
            className={btnCls}
          >
            Export Subscribers CSV
          </button>
        </div>
        <div className="mt-4 max-h-72 overflow-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-line font-mono text-[10px] uppercase tracking-wider text-ink/50">
                <th className="py-2 pr-3">Date</th>
                <th className="py-2">Email</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line/70">
              {subscribers.map((s) => (
                <tr key={s.id}>
                  <td className="py-2 pr-3 text-ink/60">{new Date(s.createdAt).toLocaleDateString()}</td>
                  <td className="py-2 font-mono text-xs text-ink/80">{s.email}</td>
                </tr>
              ))}
              {subscribers.length === 0 && (
                <tr><td colSpan={2} className="py-6 text-center text-ink/50">No subscribers yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
