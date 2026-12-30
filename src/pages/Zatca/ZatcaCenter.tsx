import React, { useState, useEffect, useMemo } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  ShieldCheck,
  RefreshCw,
  CheckCircle2,
  Clock,
  AlertTriangle,
  FileCode2,
  Search,
  Copy,
  Download,
  Activity,
  Settings as SettingsIcon,
  ListChecks,
  X,
  Loader2,
  Link2,
  FileWarning,
} from 'lucide-react';
import clsx from 'clsx';
import { db, getCurrentBranchId, type Invoice } from '../../services/db';
import {
  ZATCA_GENESIS_PIH,
  extractInvoiceUuidFromXml,
  resolveInvoiceUuid,
  signAndReportZatcaDocument,
  validateZatcaXmlMonetaryTotals,
} from '../../services/zatcaXml';
import type { ZatcaConfig } from '../../services/zatcaApi';
import { useSettings } from '../../contexts/SettingsContext';
import { useNotification } from '../../contexts/NotificationContext';
import ZatcaTab from '../Settings/Tabs/ZatcaTab';

type CenterTab = 'invoices' | 'setup' | 'diagnostics';
type StatusFilter = 'all' | 'REPORTED' | 'PENDING' | 'ERROR' | 'UNSIGNED';

const ZatcaCenter: React.FC = () => {
  const { formatCurrency, formatDate } = useSettings();
  const { addToast } = useNotification();

  const [activeTab, setActiveTab] = useState<CenterTab>('invoices');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [zatcaConfig, setZatcaConfig] = useState<ZatcaConfig | null>(null);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [isBatchSyncing, setIsBatchSyncing] = useState(false);
  const [inspectInvoice, setInspectInvoice] = useState<Invoice | null>(null);
  const [isRunningDiag, setIsRunningDiag] = useState(false);
  const [diagReport, setDiagReport] = useState<Record<string, any> | null>(null);

  const branchId = getCurrentBranchId();

  const branch = useLiveQuery(() => db.branches.get(branchId), [branchId]);

  const invoicesQuery = useLiveQuery(
    () =>
      db.invoices
        .orderBy('createdAt')
        .reverse()
        .filter((inv) => !inv.deletedAt && inv.type !== 'order' && inv.status !== 'cancelled')
        .toArray(),
    []
  );
  const invoices = useMemo(() => invoicesQuery || [], [invoicesQuery]);

  // Load ZATCA config from Electron safeStorage or localStorage
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        if (window.electron?.zatca?.getConfig) {
          const cfg = await window.electron.zatca.getConfig();
          if (!cancelled && cfg) {
            setZatcaConfig(cfg);
            return;
          }
        }
        const raw = localStorage.getItem('zatca_config');
        if (!cancelled) setZatcaConfig(raw ? JSON.parse(raw) : null);
      } catch {
        if (!cancelled) setZatcaConfig(null);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [activeTab]);

  // Business profile pre-flight check
  const businessChecklist = useMemo(() => {
    let biz: Record<string, any> = {};
    try {
      const raw = localStorage.getItem('businessDetails');
      biz = raw ? JSON.parse(raw) : {};
    } catch {
      biz = {};
    }
    const items = [
      { label: 'Business Name', value: biz.name?.trim() },
      { label: 'VAT Registration (15 digits)', value: (biz.vatNo || biz.gstin || '').trim() },
      { label: 'Commercial Reg. (CRN)', value: biz.crNo?.trim() },
      { label: 'Street Address', value: (biz.streetName || biz.address || '').trim() },
      { label: 'Building Number', value: biz.buildingNumber?.trim() },
      { label: 'District', value: (biz.citySubdivisionName || biz.district || '').trim() },
      { label: 'City', value: (biz.cityName || biz.city || '').trim() },
      { label: 'Postal Code', value: (biz.postalZone || biz.pincode || '').trim() },
    ];
    const missingCount = items.filter((i) => !i.value).length;
    return { items, missingCount };
  }, []);

  // KPI metrics
  const stats = useMemo(() => {
    let reported = 0;
    let reportedTotal = 0;
    let pending = 0;
    let pendingTotal = 0;
    let errors = 0;
    let unsigned = 0;

    for (const inv of invoices) {
      if (inv.zatcaStatus === 'REPORTED') {
        reported++;
        reportedTotal += Number(inv.grandTotal) || 0;
      } else if (inv.zatcaStatus === 'PENDING') {
        pending++;
        pendingTotal += Number(inv.grandTotal) || 0;
      } else if (inv.zatcaStatus === 'ERROR') {
        errors++;
      } else {
        unsigned++;
      }
    }
    return { reported, reportedTotal, pending, pendingTotal, errors, unsigned };
  }, [invoices]);

  // Filtered list
  const filteredInvoices = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return invoices.filter((inv) => {
      if (statusFilter === 'UNSIGNED') {
        if (inv.zatcaStatus) return false;
      } else if (statusFilter !== 'all') {
        if (inv.zatcaStatus !== statusFilter) return false;
      }
      if (!q) return true;
      return (
        String(inv.invoiceNumber || '').toLowerCase().includes(q) ||
        String(inv.customerName || '').toLowerCase().includes(q) ||
        String(inv.zatcaUuid || '').toLowerCase().includes(q) ||
        String(inv.id || '').toLowerCase().includes(q)
      );
    });
  }, [invoices, statusFilter, searchQuery]);

  const handleRetrySingle = async (inv: Invoice) => {
    if (!inv.id || retryingId) return;
    setRetryingId(inv.id);
    try {
      const res = await signAndReportZatcaDocument(inv);
      if (res.status === 'REPORTED') {
        addToast(`Invoice ${inv.invoiceNumber} reported to ZATCA.`, 'success');
      } else if (res.status === 'SKIPPED') {
        addToast('ZATCA is not active or VAT number is missing.', 'warning');
      } else {
        addToast(`ZATCA reporting failed for ${inv.invoiceNumber}.`, 'error');
      }
    } catch (err: any) {
      addToast(`ZATCA error: ${err?.message || 'Unknown error'}`, 'error');
    } finally {
      setRetryingId(null);
    }
  };

  const handleSyncAllPending = async () => {
    if (isBatchSyncing) return;
    const queue = invoices.filter((inv) => inv.zatcaStatus === 'PENDING' || inv.zatcaStatus === 'ERROR');
    if (queue.length === 0) {
      addToast('No pending or failed ZATCA invoices to sync.', 'info');
      return;
    }

    setIsBatchSyncing(true);
    let okCount = 0;
    let failCount = 0;
    try {
      // Process oldest first to preserve ICV/PIH order
      for (const inv of [...queue].reverse()) {
        const res = await signAndReportZatcaDocument(inv);
        if (res.status === 'REPORTED') okCount++;
        else if (res.status === 'SKIPPED') {
          addToast('ZATCA is not active. Complete onboarding first.', 'warning');
          break;
        } else {
          failCount++;
        }
      }
      if (okCount > 0) {
        addToast(`Reported ${okCount} invoice(s) to ZATCA.${failCount > 0 ? ` ${failCount} failed.` : ''}`, 'success');
      } else if (failCount > 0) {
        addToast(`${failCount} invoice(s) failed ZATCA reporting. Inspect errors for details.`, 'error');
      }
    } finally {
      setIsBatchSyncing(false);
    }
  };

  const handleRunDiagnostic = async () => {
    if (!window.electron?.zatca?.runDiagnostic) {
      addToast('Cryptographic diagnostics require the desktop Electron app.', 'warning');
      return;
    }
    setIsRunningDiag(true);
    setActiveTab('diagnostics');
    try {
      const report = await window.electron.zatca.runDiagnostic();
      setDiagReport(report);
      addToast('ZATCA diagnostic completed.', 'success');
    } catch (err: any) {
      addToast(`Diagnostic failed: ${err?.message || 'Unknown error'}`, 'error');
    } finally {
      setIsRunningDiag(false);
    }
  };

  const copyToClipboard = (text: string, label: string) => {
    navigator.clipboard?.writeText(text).then(
      () => addToast(`${label} copied.`, 'info'),
      () => addToast(`Could not copy ${label}.`, 'error')
    );
  };

  const downloadXml = (inv: Invoice) => {
    if (!inv.zatcaXml) return;
    const blob = new Blob([inv.zatcaXml], { type: 'application/xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${inv.invoiceNumber || inv.id}.xml`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const isLive = zatcaConfig?.status === 'LIVE';
  const isCompliance = zatcaConfig?.status === 'COMPLIANCE_OBTAINED';
  const statusLabel = isLive
    ? 'LIVE'
    : isCompliance
    ? 'COMPLIANCE'
    : zatcaConfig?.status === 'CSR_GENERATED'
    ? 'AWAITING OTP'
    : 'NOT ONBOARDED';

  const inspectedValidation = useMemo(() => {
    if (!inspectInvoice?.zatcaXml) return null;
    return validateZatcaXmlMonetaryTotals(inspectInvoice.zatcaXml);
  }, [inspectInvoice]);

  return (
    <div className="p-4 md:p-6 max-w-7xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div className="flex items-center gap-3">
          <div
            className={clsx(
              'w-12 h-12 rounded-2xl flex items-center justify-center shadow-sm',
              isLive ? 'bg-emerald-600 text-white' : 'bg-slate-900 dark:bg-slate-800 text-white'
            )}
          >
            <ShieldCheck size={24} />
          </div>
          <div>
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
                ZATCA Center
              </h1>
              <span
                className={clsx(
                  'px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider border',
                  isLive
                    ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30'
                    : isCompliance
                    ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/30'
                    : 'bg-slate-500/10 text-slate-600 dark:text-slate-400 border-slate-500/30'
                )}
              >
                {statusLabel}
              </span>
              {zatcaConfig?.environment && (
                <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold uppercase tracking-wider bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                  {zatcaConfig.environment}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
              Phase 2 E-Invoicing Queue, UUID &amp; Hash Chain Monitor, Diagnostics &amp; Onboarding
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={handleSyncAllPending}
            disabled={isBatchSyncing || stats.pending + stats.errors === 0}
            className="px-4 py-2.5 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-semibold text-xs flex items-center gap-2 hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed transition"
          >
            {isBatchSyncing ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
            Sync Pending ({stats.pending + stats.errors})
          </button>
          <button
            type="button"
            onClick={handleRunDiagnostic}
            disabled={isRunningDiag}
            className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 font-semibold text-xs flex items-center gap-2 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 transition"
          >
            {isRunningDiag ? <Loader2 size={14} className="animate-spin" /> : <Activity size={14} />}
            Run Diagnostic
          </button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">Reported</span>
            <CheckCircle2 size={18} className="text-emerald-500" />
          </div>
          <p className="text-2xl font-bold text-slate-900 dark:text-white mt-2">{stats.reported}</p>
          <p className="text-xs text-emerald-600 dark:text-emerald-400 font-medium mt-0.5">
            {formatCurrency(stats.reportedTotal)}
          </p>
        </div>

        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">Pending Queue</span>
            <Clock size={18} className="text-amber-500" />
          </div>
          <p className="text-2xl font-bold text-slate-900 dark:text-white mt-2">{stats.pending}</p>
          <p className="text-xs text-amber-600 dark:text-amber-400 font-medium mt-0.5">
            {formatCurrency(stats.pendingTotal)}
          </p>
        </div>

        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">Errors</span>
            <AlertTriangle size={18} className="text-rose-500" />
          </div>
          <p className="text-2xl font-bold text-slate-900 dark:text-white mt-2">{stats.errors}</p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Needs attention / retry</p>
        </div>

        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">Chain Head (ICV)</span>
            <Link2 size={18} className="text-blue-500" />
          </div>
          <p className="text-2xl font-bold text-slate-900 dark:text-white mt-2">
            #{branch?.invoiceCounter || 0}
          </p>
          <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate mt-0.5">
            PIH: {(branch?.lastInvoiceHash || ZATCA_GENESIS_PIH).slice(0, 18)}…
          </p>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-1 overflow-x-auto">
        {[
          { id: 'invoices' as const, label: 'Invoices & Queue', icon: ListChecks, badge: stats.pending + stats.errors },
          { id: 'diagnostics' as const, label: 'Health & Diagnostics', icon: Activity, badge: businessChecklist.missingCount },
          { id: 'setup' as const, label: 'Onboarding & Credentials', icon: SettingsIcon, badge: 0 },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={clsx(
                'px-4 py-2.5 rounded-t-xl text-xs font-bold flex items-center gap-2 border-b-2 transition whitespace-nowrap',
                active
                  ? 'border-slate-900 dark:border-white text-slate-900 dark:text-white bg-slate-100/70 dark:bg-slate-800/60'
                  : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              )}
            >
              <Icon size={15} />
              {tab.label}
              {tab.badge > 0 && (
                <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-amber-500/20 text-amber-700 dark:text-amber-300 font-bold">
                  {tab.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* TAB 1: Invoices & Queue */}
      {activeTab === 'invoices' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-1.5 flex-wrap">
              {(
                [
                  { id: 'all', label: `All (${invoices.length})` },
                  { id: 'REPORTED', label: `Reported (${stats.reported})` },
                  { id: 'PENDING', label: `Pending (${stats.pending})` },
                  { id: 'ERROR', label: `Error (${stats.errors})` },
                  { id: 'UNSIGNED', label: `Unsigned (${stats.unsigned})` },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setStatusFilter(f.id)}
                  className={clsx(
                    'px-3 py-1.5 rounded-lg text-xs font-semibold transition',
                    statusFilter === f.id
                      ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                  )}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-72">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search invoice #, customer, UUID..."
                className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs dark:text-white outline-none focus:border-slate-900 dark:focus:border-white"
              />
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-4">Invoice</th>
                    <th className="py-3 px-4">Date &amp; Customer</th>
                    <th className="py-3 px-4 text-right">Total / VAT</th>
                    <th className="py-3 px-4">ICV &amp; UUID</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs">
                  {filteredInvoices.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-10 text-center text-slate-500 dark:text-slate-400">
                        No invoices match this filter.
                      </td>
                    </tr>
                  ) : (
                    filteredInvoices.slice(0, 100).map((inv) => {
                      const uuid = resolveInvoiceUuid(inv);
                      const isReturn = inv.type === 'return';
                      return (
                        <tr
                          key={inv.id}
                          className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                        >
                          <td className="py-3 px-4">
                            <div className="font-bold text-slate-900 dark:text-white">{inv.invoiceNumber}</div>
                            <span className="text-[10px] font-semibold uppercase text-slate-500">
                              {isReturn ? '381 Credit Note' : '388 Simplified'}
                            </span>
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-medium text-slate-800 dark:text-slate-200">
                              {inv.customerName || 'Walk-in Customer'}
                            </div>
                            <div className="text-[11px] text-slate-500">{formatDate(inv.createdAt)}</div>
                          </td>
                          <td className="py-3 px-4 text-right">
                            <div className="font-bold text-slate-900 dark:text-white">
                              {formatCurrency(inv.grandTotal || 0)}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              VAT: {formatCurrency(inv.taxAmount || 0)}
                            </div>
                          </td>
                          <td className="py-3 px-4">
                            <div className="flex items-center gap-1.5">
                              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                                ICV {inv.zatcaIcv ?? '—'}
                              </span>
                              <button
                                type="button"
                                onClick={() => copyToClipboard(uuid, 'UUID')}
                                title={uuid}
                                className="font-mono text-[11px] text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white flex items-center gap-1"
                              >
                                {uuid.slice(0, 8)}…
                                <Copy size={11} />
                              </button>
                            </div>
                          </td>
                          <td className="py-3 px-4">
                            {inv.zatcaStatus === 'REPORTED' && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                                <CheckCircle2 size={11} /> REPORTED
                              </span>
                            )}
                            {inv.zatcaStatus === 'PENDING' && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/10 text-amber-600 dark:text-amber-400">
                                <Clock size={11} /> PENDING
                              </span>
                            )}
                            {inv.zatcaStatus === 'ERROR' && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/10 text-rose-600 dark:text-rose-400">
                                <AlertTriangle size={11} /> ERROR
                              </span>
                            )}
                            {!inv.zatcaStatus && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-500/10 text-slate-500 dark:text-slate-400">
                                UNSIGNED
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setInspectInvoice(inv)}
                                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 font-semibold text-[11px] inline-flex items-center gap-1"
                              >
                                <FileCode2 size={12} /> Inspect
                              </button>
                              {inv.zatcaStatus !== 'REPORTED' && (
                                <button
                                  type="button"
                                  onClick={() => handleRetrySingle(inv)}
                                  disabled={retryingId === inv.id}
                                  className="px-2.5 py-1.5 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-semibold text-[11px] inline-flex items-center gap-1 hover:opacity-90 disabled:opacity-40"
                                >
                                  {retryingId === inv.id ? (
                                    <Loader2 size={12} className="animate-spin" />
                                  ) : (
                                    <RefreshCw size={12} />
                                  )}
                                  {inv.zatcaStatus ? 'Retry' : 'Report'}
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
      )}

      {/* TAB 2: Health & Diagnostics */}
      {activeTab === 'diagnostics' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Business Profile Pre-Flight */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Seller Profile Pre-Flight Check
                </h3>
                <p className="text-xs text-slate-500">Required ZATCA UBL 2.1 supplier fields</p>
              </div>
              {businessChecklist.missingCount === 0 ? (
                <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                  All Complete
                </span>
              ) : (
                <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-amber-500/10 text-amber-600 dark:text-amber-400">
                  {businessChecklist.missingCount} Missing
                </span>
              )}
            </div>

            <div className="space-y-2">
              {businessChecklist.items.map((item) => (
                <div
                  key={item.label}
                  className="flex items-center justify-between py-2 px-3 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-100 dark:border-slate-800 text-xs"
                >
                  <span className="font-semibold text-slate-700 dark:text-slate-300">{item.label}</span>
                  {item.value ? (
                    <span className="flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400 font-mono text-[11px] max-w-[55%] truncate">
                      <CheckCircle2 size={13} className="shrink-0" />
                      {item.value}
                    </span>
                  ) : (
                    <span className="flex items-center gap-1 text-amber-600 dark:text-amber-400 font-semibold text-[11px]">
                      <FileWarning size={13} /> Missing
                    </span>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Hash Chain & Cryptographic Diagnostics */}
          <div className="space-y-6">
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Invoice Hash Chain (ICV / PIH)
              </h3>
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-100 dark:border-slate-800">
                  <span className="text-slate-500 block">Current ICV Counter</span>
                  <span className="text-lg font-bold text-slate-900 dark:text-white">
                    {branch?.invoiceCounter || 0}
                  </span>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-100 dark:border-slate-800">
                  <span className="text-slate-500 block">Genesis PIH</span>
                  <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                    Valid SHA-256(&quot;0&quot;)
                  </span>
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-100 dark:border-slate-800">
                <div className="flex items-center justify-between mb-1">
                  <span className="text-[11px] font-semibold text-slate-500">Last Invoice Hash (PIH)</span>
                  <button
                    type="button"
                    onClick={() => copyToClipboard(branch?.lastInvoiceHash || ZATCA_GENESIS_PIH, 'PIH')}
                    className="text-[11px] text-slate-600 dark:text-slate-300 hover:underline flex items-center gap-1"
                  >
                    <Copy size={11} /> Copy
                  </button>
                </div>
                <p className="font-mono text-[11px] text-slate-700 dark:text-slate-300 break-all">
                  {branch?.lastInvoiceHash || ZATCA_GENESIS_PIH}
                </p>
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    10-Stage Cryptographic Diagnostic
                  </h3>
                  <p className="text-xs text-slate-500">Tests key, certificate, EC curve, and sample XML signing</p>
                </div>
                <button
                  type="button"
                  onClick={handleRunDiagnostic}
                  disabled={isRunningDiag}
                  className="px-3 py-2 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-bold flex items-center gap-1.5 disabled:opacity-40"
                >
                  {isRunningDiag ? <Loader2 size={13} className="animate-spin" /> : <Activity size={13} />}
                  Run Test
                </button>
              </div>

              {diagReport ? (
                <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                  {Object.entries(diagReport)
                    .filter(([k]) => k.startsWith('stage_'))
                    .map(([stageKey, val]: [string, any]) => (
                      <div
                        key={stageKey}
                        className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-100 dark:border-slate-800 text-xs"
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-mono font-semibold text-slate-700 dark:text-slate-200">
                            {stageKey}
                          </span>
                          <span
                            className={clsx(
                              'px-2 py-0.5 rounded-full text-[10px] font-bold',
                              val?.ok
                                ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                                : val?.skipped
                                ? 'bg-slate-500/10 text-slate-500'
                                : 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                            )}
                          >
                            {val?.ok ? 'PASS' : val?.skipped ? 'SKIPPED' : 'FAIL'}
                          </span>
                        </div>
                        {val?.error && (
                          <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1 break-words">
                            {val.error}
                          </p>
                        )}
                      </div>
                    ))}
                </div>
              ) : (
                <p className="text-xs text-slate-500 py-4 text-center">
                  Click &quot;Run Test&quot; to validate your EC P-256 key, certificate, and XML signing pipeline.
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: Onboarding & Credentials */}
      {activeTab === 'setup' && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4">
          <ZatcaTab />
        </div>
      )}

      {/* Inspect Invoice Modal */}
      {inspectInvoice && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-4">
          <div className="w-full max-w-2xl max-h-[85vh] overflow-y-auto rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  ZATCA Inspector — {inspectInvoice.invoiceNumber}
                </h3>
                <p className="text-xs text-slate-500">{inspectInvoice.customerName}</p>
              </div>
              <button
                type="button"
                onClick={() => setInspectInvoice(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500"
              >
                <X size={18} />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-100 dark:border-slate-800">
                <span className="text-slate-500 block">Persisted UUID</span>
                <span className="font-mono text-[11px] text-slate-900 dark:text-white break-all">
                  {resolveInvoiceUuid(inspectInvoice)}
                </span>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-100 dark:border-slate-800">
                <span className="text-slate-500 block">XML &lt;cbc:UUID&gt;</span>
                <span className="font-mono text-[11px] text-slate-900 dark:text-white break-all">
                  {extractInvoiceUuidFromXml(inspectInvoice.zatcaXml) || 'Not signed yet'}
                </span>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-100 dark:border-slate-800">
                <span className="text-slate-500 block">ICV Counter</span>
                <span className="font-bold text-slate-900 dark:text-white">
                  {inspectInvoice.zatcaIcv ?? 'Not assigned'}
                </span>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-100 dark:border-slate-800">
                <span className="text-slate-500 block">BR-CO-15 Monetary Check</span>
                {inspectedValidation ? (
                  <span
                    className={clsx(
                      'font-bold',
                      inspectedValidation.valid ? 'text-emerald-600' : 'text-rose-600'
                    )}
                  >
                    {inspectedValidation.valid
                      ? `PASS (${inspectedValidation.bt109.toFixed(2)} + ${inspectedValidation.bt110.toFixed(2)} = ${inspectedValidation.bt112.toFixed(2)})`
                      : inspectedValidation.errors.join('; ')}
                  </span>
                ) : (
                  <span className="text-slate-500">No XML generated</span>
                )}
              </div>
            </div>

            {inspectInvoice.zatcaHash && (
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-100 dark:border-slate-800 text-xs">
                <span className="text-slate-500 block mb-1">Invoice Hash (SHA-256 Base64)</span>
                <p className="font-mono text-[11px] text-slate-800 dark:text-slate-200 break-all">
                  {inspectInvoice.zatcaHash}
                </p>
              </div>
            )}

            {inspectInvoice.zatcaError && (
              <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/40 text-xs">
                <span className="font-bold text-rose-700 dark:text-rose-400 block mb-1">
                  ZATCA API Error Response
                </span>
                <pre className="font-mono text-[11px] text-rose-700 dark:text-rose-300 whitespace-pre-wrap break-words max-h-40 overflow-y-auto">
                  {inspectInvoice.zatcaError}
                </pre>
              </div>
            )}

            {inspectInvoice.zatcaXml && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-700 dark:text-slate-300">
                    Signed UBL 2.1 XML
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => copyToClipboard(inspectInvoice.zatcaXml!, 'XML')}
                      className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-semibold flex items-center gap-1"
                    >
                      <Copy size={12} /> Copy
                    </button>
                    <button
                      type="button"
                      onClick={() => downloadXml(inspectInvoice)}
                      className="px-2.5 py-1 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold flex items-center gap-1"
                    >
                      <Download size={12} /> Download .xml
                    </button>
                  </div>
                </div>
                <pre className="p-3 rounded-xl bg-slate-950 text-emerald-300 font-mono text-[11px] max-h-56 overflow-auto whitespace-pre-wrap break-all">
                  {inspectInvoice.zatcaXml}
                </pre>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default ZatcaCenter;
