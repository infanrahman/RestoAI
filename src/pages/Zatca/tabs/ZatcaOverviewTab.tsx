import React, { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  CheckCircle2,
  Clock,
  Download,
  Eye,
  Printer,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { db, resolveStoredBusinessDetails, type Invoice } from '../../../services/db';
import { resolveInvoiceZatcaSubtype, signAndReportZatcaDocument } from '../../../services/zatcaXml';
import { generateInvoicePDF } from '../../../services/invoiceGenerator';
import { useAuth } from '../../../contexts/AuthContext';
import { useSettings } from '../../../contexts/SettingsContext';
import { useNotification } from '../../../contexts/NotificationContext';

interface ZatcaOverviewTabProps {
  onInspectInvoice: (invoiceId: string) => void;
}

const ZatcaOverviewTab: React.FC<ZatcaOverviewTabProps> = ({ onInspectInvoice }) => {
  const { activeBranchId } = useAuth();
  const { formatCurrency, formatDate } = useSettings();
  const { addToast } = useNotification();

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'CLEARED' | 'REPORTED' | 'PENDING' | 'ERROR' | 'UNSIGNED'>('all');
  const [subtypeFilter, setSubtypeFilter] = useState<'all' | 'standard' | 'simplified'>('all');
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  const rawDocs = useLiveQuery(
    () =>
      db.invoices
        .where('branchId')
        .equals(activeBranchId)
        .filter((inv) => !inv.deletedAt && inv.type !== 'order' && inv.status !== 'cancelled' && inv.status !== 'draft')
        .reverse()
        .sortBy('createdAt'),
    [activeBranchId]
  );
  const docs = useMemo(() => rawDocs || [], [rawDocs]);

  const stats = useMemo(() => {
    let cleared = 0;
    let reported = 0;
    let pending = 0;
    let errored = 0;
    let unsigned = 0;
    let slaApproaching = 0;
    let slaBreached = 0;

    for (const d of docs) {
      if (d.zatcaStatus === 'CLEARED') cleared++;
      else if (d.zatcaStatus === 'REPORTED') reported++;
      else {
        if (d.zatcaStatus === 'ERROR') errored++;
        else if (d.zatcaStatus === 'PENDING') pending++;
        else unsigned++;

        if (resolveInvoiceZatcaSubtype(d) === 'simplified') {
          const ageHours = (nowMs - new Date(d.createdAt).getTime()) / (1000 * 60 * 60);
          if (ageHours >= 24) slaBreached++;
          else if (ageHours >= 18) slaApproaching++;
        }
      }
    }
    return { total: docs.length, cleared, reported, pending, errored, unsigned, slaApproaching, slaBreached };
  }, [docs, nowMs]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return docs.filter((inv) => {
      const subtype = resolveInvoiceZatcaSubtype(inv);
      if (subtypeFilter !== 'all' && subtype !== subtypeFilter) return false;
      if (statusFilter === 'UNSIGNED' && inv.zatcaStatus) return false;
      if (statusFilter !== 'all' && statusFilter !== 'UNSIGNED' && inv.zatcaStatus !== statusFilter) return false;
      if (q) {
        const match =
          (inv.invoiceNumber || '').toLowerCase().includes(q) ||
          (inv.customerName || '').toLowerCase().includes(q) ||
          (inv.customerVatNumber || '').toLowerCase().includes(q) ||
          (inv.zatcaUuid || '').toLowerCase().includes(q);
        if (!match) return false;
      }
      return true;
    });
  }, [docs, search, statusFilter, subtypeFilter]);

  const handleSubmitSingle = async (inv: Invoice) => {
    setRetryingId(inv.id);
    try {
      const res = await signAndReportZatcaDocument(inv);
      if (res.status === 'REPORTED' || res.status === 'CLEARED') {
        addToast(`${inv.invoiceNumber} ${res.status.toLowerCase()} successfully.`, 'success');
      } else if (res.status === 'SKIPPED') {
        addToast('ZATCA is not onboarded or seller VAT is missing in Settings.', 'error');
      } else {
        addToast(res.error || 'Submission failed — inspect error details.', 'error');
      }
    } finally {
      setRetryingId(null);
    }
  };

  const handleBulkRetry = async () => {
    const targets = docs
      .filter((d) => d.zatcaStatus === 'PENDING' || d.zatcaStatus === 'ERROR' || !d.zatcaStatus)
      // CRITICAL: Sort chronologically (oldest first / lowest ICV first) so unsigned invoices never get reverse ICVs!
      .sort((a, b) => {
        const aIcv = a.zatcaIcv ?? Number.MAX_SAFE_INTEGER;
        const bIcv = b.zatcaIcv ?? Number.MAX_SAFE_INTEGER;
        if (aIcv !== bIcv) return aIcv - bIcv;
        return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
      });
    if (targets.length === 0) {
      addToast('No pending, unsigned, or errored documents to retry.', 'info');
      return;
    }
    setBulkBusy(true);
    let ok = 0;
    let fail = 0;
    try {
      for (const inv of targets) {
        const res = await signAndReportZatcaDocument(inv);
        if (res.status === 'REPORTED' || res.status === 'CLEARED') ok++;
        else fail++;
      }
      addToast(`Bulk sync complete: ${ok} succeeded, ${fail} failed.`, ok > 0 ? 'success' : 'error');
    } finally {
      setBulkBusy(false);
    }
  };

  const handleDownloadXml = (inv: Invoice) => {
    if (!inv.zatcaXml) {
      addToast('No signed XML stored for this document yet.', 'info');
      return;
    }
    const blob = new Blob([inv.zatcaXml], { type: 'application/xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${inv.invoiceNumber || inv.id}.xml`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handlePrint = async (inv: Invoice) => {
    try {
      const biz = await resolveStoredBusinessDetails(null, inv.branchId);
      const res: any = await generateInvoicePDF(inv, biz);
      if (res && res.success === false && res.error !== 'Print cancelled') {
        addToast(res.error || 'Print failed', 'error');
      }
    } catch (err: unknown) {
      addToast(err instanceof Error ? err.message : 'Print failed', 'error');
    }
  };

  return (
    <div className="space-y-6">
      {/* KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <div className="bg-white dark:bg-slate-800 p-4 rounded-2xl border border-slate-200 dark:border-slate-700">
          <div className="text-[11px] font-semibold text-slate-500">Cleared (B2B 0100000)</div>
          <div className="text-2xl font-extrabold text-emerald-600 mt-1">{stats.cleared}</div>
        </div>
        <div className="bg-white dark:bg-slate-800 p-4 rounded-2xl border border-slate-200 dark:border-slate-700">
          <div className="text-[11px] font-semibold text-slate-500">Reported (B2C 0200000)</div>
          <div className="text-2xl font-extrabold text-indigo-600 dark:text-indigo-400 mt-1">{stats.reported}</div>
        </div>
        <div className="bg-white dark:bg-slate-800 p-4 rounded-2xl border border-slate-200 dark:border-slate-700">
          <div className="text-[11px] font-semibold text-slate-500">Offline Pending Queue</div>
          <div className="text-2xl font-extrabold text-amber-600 mt-1">{stats.pending}</div>
        </div>
        <div className="bg-white dark:bg-slate-800 p-4 rounded-2xl border border-slate-200 dark:border-slate-700">
          <div className="text-[11px] font-semibold text-slate-500">Rejected / Errors</div>
          <div className="text-2xl font-extrabold text-rose-600 mt-1">{stats.errored}</div>
        </div>
        <div className="bg-white dark:bg-slate-800 p-4 rounded-2xl border border-slate-200 dark:border-slate-700 col-span-2 md:col-span-1">
          <div className="text-[11px] font-semibold text-slate-500">Not Signed Yet</div>
          <div className="text-2xl font-extrabold text-slate-700 dark:text-slate-300 mt-1">{stats.unsigned}</div>
        </div>
      </div>

      {(stats.slaBreached > 0 || stats.slaApproaching > 0) && (
        <div
          className={`p-4 rounded-2xl border flex flex-wrap items-center justify-between gap-3 ${
            stats.slaBreached > 0
              ? 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
              : 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200'
          }`}
        >
          <div className="flex items-center gap-2.5 text-xs font-bold">
            <ShieldAlert size={18} className="shrink-0" />
            <span>
              ZATCA 24-Hour Simplified Reporting SLA (BR-KSA-F-04):{' '}
              {stats.slaBreached > 0 && `${stats.slaBreached} document(s) overdue (>24h). `}
              {stats.slaApproaching > 0 && `${stats.slaApproaching} document(s) approaching 24h deadline (>18h).`}
            </span>
          </div>
          <button
            type="button"
            disabled={bulkBusy}
            onClick={handleBulkRetry}
            className="px-3.5 py-1.5 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-bold"
          >
            Submit All Chronologically
          </button>
        </div>
      )}

      {/* Filters & Actions */}
      <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search doc #, customer, VAT, UUID..."
              className="pl-8 pr-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-700 text-xs text-slate-800 dark:text-white w-60 outline-none"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
            className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-700 text-xs font-semibold text-slate-800 dark:text-white"
          >
            <option value="all">All Statuses</option>
            <option value="CLEARED">Cleared (B2B)</option>
            <option value="REPORTED">Reported (B2C)</option>
            <option value="PENDING">Pending Queue</option>
            <option value="ERROR">Errors</option>
            <option value="UNSIGNED">Unsigned</option>
          </select>
          <select
            value={subtypeFilter}
            onChange={(e) => setSubtypeFilter(e.target.value as typeof subtypeFilter)}
            className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-700 text-xs font-semibold text-slate-800 dark:text-white"
          >
            <option value="all">All Subtypes</option>
            <option value="standard">B2B Standard (0100000)</option>
            <option value="simplified">B2C Simplified (0211010)</option>
          </select>
        </div>

        <button
          type="button"
          disabled={bulkBusy || stats.pending + stats.errored + stats.unsigned === 0}
          onClick={handleBulkRetry}
          className="flex items-center gap-2 px-4 py-2 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-bold disabled:opacity-40"
        >
          <RefreshCw size={14} className={bulkBusy ? 'animate-spin' : ''} />
          {bulkBusy ? 'Submitting Queue...' : `Retry All Pending / Errors (${stats.pending + stats.errored + stats.unsigned})`}
        </button>
      </div>

      {/* Ledger Table */}
      <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-100/80 dark:bg-slate-700/50 text-slate-600 dark:text-slate-300 uppercase font-semibold">
              <tr>
                <th className="px-4 py-3">ICV</th>
                <th className="px-4 py-3">Doc No &amp; Type</th>
                <th className="px-4 py-3">Date</th>
                <th className="px-4 py-3">Customer / Buyer</th>
                <th className="px-4 py-3">Mode</th>
                <th className="px-4 py-3 text-right">Total (SAR)</th>
                <th className="px-4 py-3 text-center">ZATCA Status</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-slate-500">
                    No matching tax documents found.
                  </td>
                </tr>
              ) : (
                filtered.slice(0, 150).map((inv) => {
                  const subtype = resolveInvoiceZatcaSubtype(inv);
                  const typeCode = inv.type === 'return' ? '381 Credit' : inv.type === 'debit_note' ? '383 Debit' : '388 Invoice';
                  const isUnreportedSimplified =
                    subtype === 'simplified' && inv.zatcaStatus !== 'REPORTED' && inv.zatcaStatus !== 'CLEARED';
                  const ageHours = isUnreportedSimplified
                    ? (nowMs - new Date(inv.createdAt).getTime()) / (1000 * 60 * 60)
                    : 0;
                  return (
                    <tr key={inv.id} className="hover:bg-slate-50 dark:hover:bg-slate-700/30">
                      <td className="px-4 py-3 font-mono font-bold text-slate-600 dark:text-slate-300">
                        {inv.zatcaIcv ? `#${inv.zatcaIcv}` : '-'}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-bold text-slate-900 dark:text-white">{inv.invoiceNumber}</div>
                        <span className="text-[10px] font-semibold text-slate-500">{typeCode}</span>
                      </td>
                      <td className="px-4 py-3 text-slate-600 dark:text-slate-400 whitespace-nowrap">
                        <div>{formatDate(inv.createdAt)}</div>
                        {ageHours >= 24 ? (
                          <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300 text-[9px] font-extrabold uppercase">
                            &gt;24h SLA Breached ({Math.floor(ageHours)}h)
                          </span>
                        ) : ageHours >= 18 ? (
                          <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300 text-[9px] font-extrabold uppercase">
                            24h SLA Soon ({Math.floor(ageHours)}h)
                          </span>
                        ) : null}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-800 dark:text-white">{inv.customerName}</div>
                        {inv.customerVatNumber && (
                          <div className="text-[10px] font-mono text-slate-500">VAT: {inv.customerVatNumber}</div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                            subtype === 'standard'
                              ? 'bg-indigo-100 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300'
                              : 'bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300'
                          }`}
                        >
                          {subtype === 'standard' ? 'B2B 0100000' : 'B2C 0211010'}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-bold text-slate-900 dark:text-white">
                        {formatCurrency(inv.grandTotal)}
                      </td>
                      <td className="px-4 py-3 text-center">
                        {inv.zatcaStatus === 'CLEARED' ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                            <CheckCircle2 size={12} /> Cleared
                          </span>
                        ) : inv.zatcaStatus === 'REPORTED' ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
                            <ShieldCheck size={12} /> Reported
                          </span>
                        ) : inv.zatcaStatus === 'ERROR' ? (
                          <span
                            title={inv.zatcaError || 'Error'}
                            className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300 cursor-help"
                          >
                            <ShieldAlert size={12} /> Error
                          </span>
                        ) : inv.zatcaStatus === 'PENDING' ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300">
                            <Clock size={12} /> Pending
                          </span>
                        ) : (
                          <span className="text-[11px] text-slate-400">Unsigned</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => onInspectInvoice(inv.id)}
                            title="Inspect XML, TLV QR & Pre-Flight"
                            className="p-1.5 rounded-lg text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-700 dark:text-slate-300"
                          >
                            <Eye size={15} />
                          </button>
                          {inv.zatcaXml && (
                            <button
                              type="button"
                              onClick={() => handleDownloadXml(inv)}
                              title="Download Signed XML"
                              className="p-1.5 rounded-lg text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-700 dark:text-slate-300"
                            >
                              <Download size={15} />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handlePrint(inv)}
                            title="Print PDF"
                            className="p-1.5 rounded-lg text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-700 dark:text-slate-300"
                          >
                            <Printer size={15} />
                          </button>
                          {inv.zatcaStatus !== 'CLEARED' && inv.zatcaStatus !== 'REPORTED' && (
                            <button
                              type="button"
                              disabled={retryingId === inv.id}
                              onClick={() => handleSubmitSingle(inv)}
                              title="Sign & Submit to ZATCA"
                              className="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-[11px] flex items-center gap-1 disabled:opacity-50"
                            >
                              <RefreshCw size={12} className={retryingId === inv.id ? 'animate-spin' : ''} />
                              Submit
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

export default ZatcaOverviewTab;
