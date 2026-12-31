import React, { useState } from 'react';
import { Archive, Calendar, Download, FileArchive } from 'lucide-react';
import { exportZatcaArchiveZip } from '../../../services/zatcaStudioService';
import { useAuth } from '../../../contexts/AuthContext';
import { useNotification } from '../../../contexts/NotificationContext';

const ZatcaArchiveTab: React.FC = () => {
  const { activeBranchId } = useAuth();
  const { addToast } = useNotification();

  const today = new Date();
  const firstOfYear = new Date(today.getFullYear(), 0, 1);

  const [fromDate, setFromDate] = useState(firstOfYear.toISOString().slice(0, 10));
  const [toDate, setToDate] = useState(today.toISOString().slice(0, 10));
  const [exporting, setExporting] = useState(false);

  const handleExport = async () => {
    setExporting(true);
    try {
      const start = new Date(`${fromDate}T00:00:00`);
      const end = new Date(`${toDate}T23:59:59.999`);
      const res = await exportZatcaArchiveZip(start, end, activeBranchId);
      addToast(
        `Exported ${res.filename} (${res.count} documents, ${res.xmlCount} signed XMLs).`,
        'success'
      );
    } catch (err: unknown) {
      addToast(err instanceof Error ? err.message : 'Archive export failed', 'error');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="max-w-3xl space-y-6">
      <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 p-6 space-y-5">
        <div className="flex items-start gap-3">
          <div className="p-3 rounded-2xl bg-indigo-100 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400">
            <FileArchive size={22} />
          </div>
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              6-Year ZATCA Audit &amp; Compliance Archive Exporter
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Saudi e-Invoicing regulations require retaining signed XML invoices, credit notes, debit notes, and hash chains for at least 6 years. Download a self-contained ZIP package containing every signed/cleared XML file, <code className="font-mono">manifest.csv</code>, and <code className="font-mono">summary.json</code>.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5 flex items-center gap-1.5">
              <Calendar size={13} /> From Date
            </label>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 text-sm dark:text-white"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5 flex items-center gap-1.5">
              <Calendar size={13} /> To Date
            </label>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 text-sm dark:text-white"
            />
          </div>
        </div>

        <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 space-y-1">
          <div className="font-bold text-slate-800 dark:text-white flex items-center gap-1.5">
            <Archive size={14} /> Archive Package Contents:
          </div>
          <ul className="list-disc pl-5 space-y-0.5">
            <li><code className="font-mono">xml/*.xml</code> — Signed/Cleared UBL 2.1 XML documents (388, 381, 383)</li>
            <li><code className="font-mono">manifest.csv</code> — ICV, UUID, Type, B2B/B2C Subtype, VAT, Hash &amp; PIH ledger</li>
            <li><code className="font-mono">summary.json</code> — Period VAT totals &amp; ICV/PIH chain verification snapshot</li>
          </ul>
        </div>

        <button
          type="button"
          disabled={exporting}
          onClick={handleExport}
          className="flex items-center gap-2 px-6 py-3 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-sm font-bold hover:opacity-90 disabled:opacity-50"
        >
          <Download size={16} />
          {exporting ? 'Building ZIP Archive...' : 'Download ZATCA Audit Archive (.zip)'}
        </button>
      </div>
    </div>
  );
};

export default ZatcaArchiveTab;
