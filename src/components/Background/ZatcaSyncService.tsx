import React, { useEffect, useRef } from 'react';
import { db } from '../../services/db';
import { useNotification } from '../../contexts/NotificationContext';
import { resolveInvoiceZatcaSubtype, signAndReportZatcaDocument } from '../../services/zatcaXml';
import { quickPayService } from '../../services/quickPayService';
import { SyncEngine } from '../../services/syncEngine';

export const ZatcaSyncService: React.FC = () => {
  const { addToast } = useNotification();
  const isSyncing = useRef(false);
  const lastSlaAlertAt = useRef<number>(0);

  useEffect(() => {
    const syncPendingInvoices = async () => {
      if (isSyncing.current) return;
      isSyncing.current = true;

      try {
        const hasElectron = Boolean(window.electron?.zatca);
        const zatcaConfig = hasElectron
          ? await window.electron!.zatca.getConfig()
          : JSON.parse(localStorage.getItem('zatca_config') || 'null');

        const isDesktopActive =
          hasElectron &&
          zatcaConfig &&
          (zatcaConfig.status === 'LIVE' || zatcaConfig.status === 'COMPLIANCE_OBTAINED');

        const lanHost = SyncEngine.getHostInfo();
        const isMobileLanPaired = !hasElectron && Boolean(lanHost.url && lanHost.pin);

        if (!isDesktopActive && !isMobileLanPaired) {
          return;
        }

        const nowMs = Date.now();
        const pendingInvoices = await db.invoices
          .filter((inv) => {
            if (inv.deletedAt || inv.type === 'order' || inv.status === 'cancelled' || inv.status === 'draft') {
              return false;
            }
            if (inv.zatcaStatus === 'ERROR') return true;
            if (inv.zatcaStatus === 'PENDING') {
              const ageMs = nowMs - new Date(inv.createdAt).getTime();
              return ageMs >= 15000;
            }
            return false;
          })
          .toArray();

        // Check ZATCA 24-hour Simplified Invoice Reporting SLA (BR-KSA-F-04)
        const SIX_HOURS_MS = 6 * 60 * 60 * 1000;
        if (nowMs - lastSlaAlertAt.current >= SIX_HOURS_MS) {
          let breachedCount = 0;
          let approachingCount = 0;
          for (const inv of pendingInvoices) {
            if (resolveInvoiceZatcaSubtype(inv) !== 'simplified') continue;
            const ageHours = (nowMs - new Date(inv.createdAt).getTime()) / (1000 * 60 * 60);
            if (ageHours >= 24) breachedCount++;
            else if (ageHours >= 18) approachingCount++;
          }
          if (breachedCount > 0) {
            lastSlaAlertAt.current = nowMs;
            addToast(
              `ZATCA 24h SLA Alert: ${breachedCount} simplified invoice(s) exceed the 24-hour reporting deadline! Open ZATCA Center immediately.`,
              'error'
            );
          } else if (approachingCount > 0) {
            lastSlaAlertAt.current = nowMs;
            addToast(
              `ZATCA 24h SLA Warning: ${approachingCount} offline simplified invoice(s) are over 18 hours old.`,
              'warning'
            );
          }
        }

        const pendingQuickPay = db.quickPaySales
          ? await db.quickPaySales
              .filter((qp) => {
                if (qp.deletedAt || qp.status === 'draft' || qp.status === 'voided' || !qp.isTaxable) {
                  return false;
                }
                if (qp.zatcaStatus === 'ERROR') return true;
                if (qp.zatcaStatus === 'PENDING') {
                  const ageMs = nowMs - new Date(qp.issuedAt || qp.createdAt).getTime();
                  return ageMs >= 15000;
                }
                return false;
              })
              .toArray()
          : [];

        if (pendingInvoices.length === 0 && pendingQuickPay.length === 0) {
          return;
        }

        // CRITICAL: Sort chronologically (zatcaIcv ASC, then createdAt ASC) so ZATCA always receives chain nodes in ascending order!
        pendingInvoices.sort((a, b) => {
          const aIcv = a.zatcaIcv ?? Number.MAX_SAFE_INTEGER;
          const bIcv = b.zatcaIcv ?? Number.MAX_SAFE_INTEGER;
          if (aIcv !== bIcv) return aIcv - bIcv;
          return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
        });
        pendingQuickPay.sort((a, b) => {
          const aIcv = a.zatcaIcv ?? Number.MAX_SAFE_INTEGER;
          const bIcv = b.zatcaIcv ?? Number.MAX_SAFE_INTEGER;
          if (aIcv !== bIcv) return aIcv - bIcv;
          return new Date(a.issuedAt || a.createdAt).getTime() - new Date(b.issuedAt || b.createdAt).getTime();
        });

        let successCount = 0;
        for (const invoice of pendingInvoices) {
          try {
            // `signAndReportZatcaDocument` uses the serialized branch lock and NEVER overwrites `branch.lastInvoiceHash` with older hashes
            const res = await signAndReportZatcaDocument(invoice);
            if (res.status === 'REPORTED' || res.status === 'CLEARED') {
              successCount++;
            }
          } catch (err) {
            console.error(`Failed to sync invoice ${invoice.id}:`, err);
          }
        }

        for (const qp of pendingQuickPay) {
          try {
            const res = await quickPayService.submitToZatca(qp.id);
            if (res.status === 'REPORTED' || res.status === 'CLEARED') {
              successCount++;
            }
          } catch (err) {
            console.error(`Failed to sync Quick Pay ${qp.id}:`, err);
          }
        }

        if (successCount > 0) {
          addToast(`Successfully synced ${successCount} queued ZATCA tax document(s).`, 'success');
        }
      } catch (err) {
        console.error('ZatcaSyncService error:', err);
      } finally {
        isSyncing.current = false;
      }
    };

    if (navigator.onLine) {
      void syncPendingInvoices();
    }

    window.addEventListener('online', syncPendingInvoices);
    const interval = setInterval(syncPendingInvoices, 3 * 60 * 1000);

    return () => {
      window.removeEventListener('online', syncPendingInvoices);
      clearInterval(interval);
    };
  }, [addToast]);

  return null;
};

export default ZatcaSyncService;
