import React, { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { AlertTriangle, CheckCircle2, Copy, QrCode, ShieldCheck, Code2, FileCheck2 } from 'lucide-react';
import QRCode from 'qrcode';
import { db, resolveStoredBusinessDetails, type ResolvedBusinessDetails } from '../../../services/db';
import { extractQrFromSignedXml } from '../../../services/zatcaXml';
import { exportZatcaPdfA3 } from '../../../services/zatcaPdfA3Service';
import {
  decodePhase2QrTlv,
  runZatcaPreFlightCheck,
  type DecodedTlvTag,
} from '../../../services/zatcaStudioService';
import { useAuth } from '../../../contexts/AuthContext';
import { useNotification } from '../../../contexts/NotificationContext';

interface ZatcaInspectorTabProps {
  selectedInvoiceId: string | null;
  onSelectInvoiceId: (id: string | null) => void;
}

const ZatcaInspectorTab: React.FC<ZatcaInspectorTabProps> = ({
  selectedInvoiceId,
  onSelectInvoiceId,
}) => {
  const { activeBranchId } = useAuth();
  const { addToast } = useNotification();
  const [business, setBusiness] = useState<ResolvedBusinessDetails | null>(null);
  const [qrImgUrl, setQrImgUrl] = useState<string>('');
  const [customQrInput, setCustomQrInput] = useState('');
  const [exportingPdfA3, setExportingPdfA3] = useState(false);

  const rawDocs = useLiveQuery(
    () =>
      db.invoices
        .where('branchId')
        .equals(activeBranchId)
        .filter((inv) => !inv.deletedAt && inv.type !== 'order')
        .reverse()
        .sortBy('createdAt'),
    [activeBranchId]
  );
  const docs = useMemo(() => rawDocs || [], [rawDocs]);

  const activeDoc = useMemo(() => {
    if (selectedInvoiceId) return docs.find((d) => d.id === selectedInvoiceId) || docs[0] || null;
    return docs[0] || null;
  }, [docs, selectedInvoiceId]);

  const customer = useLiveQuery(
    () => (activeDoc?.customerId ? db.customers.get(activeDoc.customerId) : undefined),
    [activeDoc?.customerId]
  );

  useEffect(() => {
    let cancelled = false;
    resolveStoredBusinessDetails(null, activeBranchId).then((b) => {
      if (!cancelled) setBusiness(b);
    });
    return () => {
      cancelled = true;
    };
  }, [activeBranchId]);

  const preFlight = useMemo(() => {
    if (!activeDoc || !business) return null;
    return runZatcaPreFlightCheck(activeDoc, business, customer);
  }, [activeDoc, business, customer]);

  const qrBase64 = useMemo(() => {
    if (customQrInput.trim()) return customQrInput.trim();
    return extractQrFromSignedXml(activeDoc?.zatcaXml) || '';
  }, [activeDoc?.zatcaXml, customQrInput]);

  const decodedTlv: DecodedTlvTag[] = useMemo(() => {
    try {
      return qrBase64 ? decodePhase2QrTlv(qrBase64) : [];
    } catch {
      return [];
    }
  }, [qrBase64]);

  useEffect(() => {
    let cancelled = false;
    if (!qrBase64) {
      Promise.resolve().then(() => {
        if (!cancelled) setQrImgUrl('');
      });
      return () => {
        cancelled = true;
      };
    }
    QRCode.toDataURL(qrBase64, { margin: 1 })
      .then((url) => {
        if (!cancelled) setQrImgUrl(url);
      })
      .catch(() => {
        if (!cancelled) setQrImgUrl('');
      });
    return () => {
      cancelled = true;
    };
  }, [qrBase64]);

  const handleCopyXml = async () => {
    if (!activeDoc?.zatcaXml) return;
    await navigator.clipboard.writeText(activeDoc.zatcaXml);
    addToast('Signed UBL 2.1 XML copied to clipboard.', 'success');
  };

  const handleExportPdfA3 = async () => {
    if (!activeDoc || exportingPdfA3) return;
    setExportingPdfA3(true);
    try {
      const res = await exportZatcaPdfA3(activeDoc, business as any);
      if (res.success) {
        addToast(`Exported ZATCA PDF/A-3B with embedded XML (${res.filename}).`, 'success');
      } else if (res.error && res.error !== 'Export cancelled') {
        addToast(res.error, 'error');
      }
    } finally {
      setExportingPdfA3(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Document Picker */}
      <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <ShieldCheck size={20} className="text-indigo-600" />
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Pre-Flight Validator, UBL 2.1 XML &amp; Phase 2 QR TLV Inspector
            </h3>
            <p className="text-xs text-slate-500">
              Inspect compliance rules, cryptographic tags (1–9), and raw signed XML
            </p>
          </div>
        </div>

        <select
          value={activeDoc?.id || ''}
          onChange={(e) => {
            setCustomQrInput('');
            onSelectInvoiceId(e.target.value || null);
          }}
          className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-700 text-xs font-bold text-slate-800 dark:text-white min-w-[260px]"
        >
          {docs.length === 0 && <option value="">No invoices found</option>}
          {docs.slice(0, 100).map((d) => (
            <option key={d.id} value={d.id}>
              {d.zatcaIcv ? `#${d.zatcaIcv} • ` : ''}{d.invoiceNumber} — {d.customerName} ({d.zatcaStatus || 'UNSIGNED'})
            </option>
          ))}
        </select>
      </div>

      {activeDoc && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Left: Pre-Flight Rules */}
          <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                ZATCA Pre-Flight Rule Checks
              </h4>
              {preFlight && (
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                    preFlight.passed
                      ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                      : 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300'
                  }`}
                >
                  {preFlight.passed ? 'Ready for ZATCA ✓' : `${preFlight.blockingErrors.length} Blocking Error(s)`}
                </span>
              )}
            </div>

            <div className="space-y-2">
              {preFlight?.checks.map((chk) => (
                <div
                  key={chk.code}
                  className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-700 flex items-start gap-2.5 text-xs"
                >
                  {chk.passed ? (
                    <CheckCircle2 size={15} className="text-emerald-600 shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle
                      size={15}
                      className={`shrink-0 mt-0.5 ${chk.severity === 'error' ? 'text-rose-600' : 'text-amber-500'}`}
                    />
                  )}
                  <div>
                    <div className="font-bold text-slate-900 dark:text-white">
                      [{chk.code}] {chk.label}
                    </div>
                    <div className="text-slate-600 dark:text-slate-400 mt-0.5">{chk.detail}</div>
                  </div>
                </div>
              ))}
            </div>

            {activeDoc.zatcaError && (
              <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 text-xs">
                <div className="font-bold text-rose-700 dark:text-rose-300 mb-1">Last ZATCA API Error</div>
                <pre className="whitespace-pre-wrap break-all font-mono text-[11px] text-rose-600 dark:text-rose-400 max-h-40 overflow-y-auto">
                  {activeDoc.zatcaError}
                </pre>
              </div>
            )}
          </div>

          {/* Right: 9-Tag TLV Decoder */}
          <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <QrCode size={16} className="text-indigo-600" /> Phase 2 QR TLV Decoder (Tags 1–9)
              </h4>
              {qrImgUrl && (
                <img src={qrImgUrl} alt="ZATCA QR" className="w-16 h-16 rounded-lg border border-slate-200 bg-white p-1" />
              )}
            </div>

            <input
              type="text"
              value={customQrInput}
              onChange={(e) => setCustomQrInput(e.target.value)}
              placeholder="Optional: paste any Base64 ZATCA QR TLV payload to decode..."
              className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 text-xs font-mono dark:text-white"
            />

            {decodedTlv.length === 0 ? (
              <div className="p-6 text-center rounded-xl bg-slate-50 dark:bg-slate-900/50 text-xs text-slate-500">
                No Phase 2 QR TLV found on this document. Sign the invoice or paste a Base64 QR string above.
              </div>
            ) : (
              <div className="space-y-1.5 max-h-80 overflow-y-auto custom-scrollbar">
                {decodedTlv.map((t) => (
                  <div
                    key={t.tag}
                    className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700 text-xs"
                  >
                    <div className="flex justify-between font-bold text-slate-800 dark:text-white">
                      <span>
                        Tag {t.tag}: {t.label}
                      </span>
                      <span className="text-[10px] font-mono text-slate-400">{t.byteLength} bytes</span>
                    </div>
                    <div className="font-mono text-[11px] text-slate-600 dark:text-slate-300 break-all mt-1">
                      {t.displayValue}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Raw UBL 2.1 XML Viewer */}
      {activeDoc?.zatcaXml && (
        <div className="bg-slate-950 rounded-2xl border border-slate-800 overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-slate-200 flex items-center gap-2">
              <Code2 size={15} className="text-emerald-400" /> Signed UBL 2.1 XML ({activeDoc.invoiceNumber})
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={exportingPdfA3}
                onClick={handleExportPdfA3}
                className="flex items-center gap-1.5 px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-xs font-bold text-white disabled:opacity-50"
              >
                <FileCheck2 size={13} /> {exportingPdfA3 ? 'Generating PDF/A-3...' : 'Export PDF/A-3 (Embedded XML)'}
              </button>
              <button
                type="button"
                onClick={handleCopyXml}
                className="flex items-center gap-1.5 px-3 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200"
              >
                <Copy size={13} /> Copy XML
              </button>
            </div>
          </div>
          <pre className="p-4 text-[11px] font-mono text-emerald-300 max-h-96 overflow-auto whitespace-pre">
            {activeDoc.zatcaXml}
          </pre>
        </div>
      )}
    </div>
  );
};

export default ZatcaInspectorTab;
