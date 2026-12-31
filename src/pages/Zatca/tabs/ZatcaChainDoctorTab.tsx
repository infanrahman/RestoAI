import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Link2, RefreshCw, ShieldAlert, Wrench } from 'lucide-react';
import {
  diagnoseZatcaChain,
  healBranchChainPointer,
  type ChainHealthReport,
} from '../../../services/zatcaStudioService';
import { useAuth } from '../../../contexts/AuthContext';
import { useNotification } from '../../../contexts/NotificationContext';

const ZatcaChainDoctorTab: React.FC = () => {
  const { activeBranchId } = useAuth();
  const { addToast } = useNotification();
  const [report, setReport] = useState<ChainHealthReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [healing, setHealing] = useState(false);

  const runScan = async () => {
    setLoading(true);
    try {
      const res = await diagnoseZatcaChain(activeBranchId);
      setReport(res);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    diagnoseZatcaChain(activeBranchId)
      .then((res) => {
        if (!cancelled) setReport(res);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeBranchId]);

  const handleHealTip = async () => {
    setHealing(true);
    try {
      const res = await healBranchChainPointer(activeBranchId);
      addToast(`Branch chain pointer synced to ICV #${res.icv}.`, 'success');
      await runScan();
    } finally {
      setHealing(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div
            className={`p-2.5 rounded-xl ${
              report?.healthy
                ? 'bg-emerald-100 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-400'
                : 'bg-amber-100 text-amber-600 dark:bg-amber-950/50 dark:text-amber-400'
            }`}
          >
            <Link2 size={20} />
          </div>
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              ICV &amp; PIH Cryptographic Hash-Chain Doctor
            </h3>
            <p className="text-xs text-slate-500">
              Verifies sequential ICV counters and SHA-256 Previous Invoice Hash (PIH) links across all signed documents
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {report?.tipMismatch && (
            <button
              type="button"
              disabled={healing}
              onClick={handleHealTip}
              className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold"
            >
              <Wrench size={14} />
              {healing ? 'Syncing...' : 'Sync Branch Pointer to Chain Tip'}
            </button>
          )}
          <button
            type="button"
            onClick={runScan}
            className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-bold"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} /> Re-Scan Chain
          </button>
        </div>
      </div>

      {report && (
        <>
          {/* Summary Banner */}
          <div
            className={`p-4 rounded-2xl border flex flex-wrap items-center justify-between gap-4 ${
              report.healthy
                ? 'bg-emerald-50/70 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-800'
                : 'bg-rose-50/70 dark:bg-rose-950/20 border-rose-200 dark:border-rose-800'
            }`}
          >
            <div className="flex items-center gap-3">
              {report.healthy ? (
                <CheckCircle2 size={22} className="text-emerald-600" />
              ) : (
                <ShieldAlert size={22} className="text-rose-600" />
              )}
              <div>
                <div className="text-sm font-bold text-slate-900 dark:text-white">
                  {report.healthy
                    ? `Chain Intact (${report.totalSigned} signed documents verified)`
                    : 'Chain Discrepancy Detected'}
                </div>
                <div className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                  Branch ICV Pointer: <strong>#{report.branchCounter}</strong> • Chain Tip ICV:{' '}
                  <strong>#{report.tipIcv}</strong> • Gaps: <strong>{report.gaps.length}</strong> • PIH Breaks:{' '}
                  <strong>{report.hashBreaks.length}</strong>
                </div>
              </div>
            </div>
          </div>

          {/* Chain Timeline Table */}
          <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-100/80 dark:bg-slate-700/50 text-slate-600 dark:text-slate-300 uppercase font-semibold">
                  <tr>
                    <th className="px-4 py-3">ICV</th>
                    <th className="px-4 py-3">Document</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">PIH (Prev Hash)</th>
                    <th className="px-4 py-3">Document Hash</th>
                    <th className="px-4 py-3">Integrity</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
                  {report.nodes.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                        No ZATCA-signed documents recorded in this branch yet.
                      </td>
                    </tr>
                  ) : (
                    [...report.nodes].reverse().map((node) => (
                      <tr key={node.invoiceId} className="hover:bg-slate-50 dark:hover:bg-slate-700/30">
                        <td className="px-4 py-3 font-mono font-bold text-slate-900 dark:text-white">
                          #{node.icv}
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-bold text-slate-900 dark:text-white">{node.invoiceNumber}</div>
                          <div className="text-[10px] text-slate-500 uppercase">
                            {node.type} • {node.subtype}
                          </div>
                        </td>
                        <td className="px-4 py-3 font-semibold uppercase text-[10px]">{node.status}</td>
                        <td className="px-4 py-3 font-mono text-[11px] text-slate-500 max-w-[180px] truncate" title={node.pih}>
                          {node.pih || '-'}
                        </td>
                        <td className="px-4 py-3 font-mono text-[11px] text-slate-500 max-w-[180px] truncate" title={node.hash}>
                          {node.hash || '-'}
                        </td>
                        <td className="px-4 py-3">
                          {node.issues.length === 0 ? (
                            <span className="inline-flex items-center gap-1 text-emerald-600 font-bold">
                              <CheckCircle2 size={13} /> Valid
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-rose-600 font-bold">
                              <AlertTriangle size={13} /> {node.issues.join('; ')}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
};

export default ZatcaChainDoctorTab;
