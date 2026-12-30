import React, { useEffect, useRef } from 'react';
import { db, getCurrentBranchId } from '../../services/db';
import { useNotification } from '../../contexts/NotificationContext';
import {
  extractInvoiceUuidFromXml,
  generateZatcaXML,
  resolveInvoiceUuid,
  validateZatcaXmlMonetaryTotals,
  ZATCA_GENESIS_PIH,
} from '../../services/zatcaXml';

export const ZatcaSyncService: React.FC = () => {
  const { addToast } = useNotification();
  const isSyncing = useRef(false);

  useEffect(() => {
    const syncPendingInvoices = async () => {
      if (isSyncing.current) return;
      isSyncing.current = true;

      try {
        // Fetch ZATCA config
        const zatcaConfig = (window.electron && window.electron.zatca)
          ? await window.electron.zatca.getConfig()
          : JSON.parse(localStorage.getItem('zatca_config') || 'null');

        if (!zatcaConfig || (zatcaConfig.status !== 'LIVE' && zatcaConfig.status !== 'COMPLIANCE_OBTAINED')) {
          isSyncing.current = false;
          return; // ZATCA not configured or active
        }

        const isLive = zatcaConfig.status === 'LIVE';
        const activeCsid = isLive ? zatcaConfig.productionCsid : zatcaConfig.complianceCsid;
        const activeSecret = isLive ? zatcaConfig.productionSecret : zatcaConfig.complianceSecret;
        const env = zatcaConfig.environment || 'PRODUCTION';

        if (!activeCsid || !activeSecret) {
          isSyncing.current = false;
          return;
        }

        // Get all pending or errored invoices that have XML stored locally.
        // Skip brand-new PENDING invoices (< 15s old) so CheckoutModal's immediate report does not race.
        const nowMs = Date.now();
        const pendingInvoices = await db.invoices
          .filter(inv => {
            if (!inv.zatcaXml) return false;
            if (inv.zatcaStatus === 'ERROR') return true;
            if (inv.zatcaStatus === 'PENDING') {
              const ageMs = nowMs - new Date(inv.createdAt).getTime();
              return ageMs >= 15000;
            }
            return false;
          })
          .toArray();

        if (pendingInvoices.length === 0) {
          isSyncing.current = false;
          return;
        }

        const { reportInvoice } = await import('../../services/zatcaApi');
        const savedBiz = localStorage.getItem('businessDetails');
        const safeBusinessDetails = savedBiz
          ? JSON.parse(savedBiz)
          : { name: 'My Shop', address: '', phone: '', email: '' };
        const vatNumber = (safeBusinessDetails.gstin || safeBusinessDetails.vatNo || '').trim();

        let successCount = 0;

        for (const invoice of pendingInvoices) {
          try {
            const { id } = invoice;
            const persistentUuid = resolveInvoiceUuid(invoice);
            let xmlToSend = invoice.zatcaXml!;
            let hashToSend = invoice.zatcaHash!;

            // Check if stored XML has a BR-CO-15 monetary discrepancy or UUID mismatch from legacy generation
            const monetaryCheck = validateZatcaXmlMonetaryTotals(xmlToSend);
            const hadBrCo15Error = !monetaryCheck.valid || (invoice.zatcaError && invoice.zatcaError.includes('BR-CO-15'));

            if (hadBrCo15Error && vatNumber && zatcaConfig.privateKey) {
              const branchId = invoice.branchId || getCurrentBranchId();
              const branch = await db.branches.get(branchId);
              const currentPIH = invoice.zatcaPih || branch?.lastInvoiceHash || ZATCA_GENESIS_PIH;
              const currentICV = invoice.zatcaIcv || branch?.invoiceCounter || 1;

              console.log(
                `[ZATCA UUID TRACE] [STAGE: BG_SYNC_REBUILD_XML] ` +
                `invoiceNumber=${invoice.invoiceNumber} dbId=${id} preservingUuid=${persistentUuid} ` +
                `reason=${monetaryCheck.errors.join('; ') || 'Previous BR-CO-15 error'}`
              );

              const rebuilt = await generateZatcaXML(
                { ...invoice, zatcaUuid: persistentUuid },
                { ...safeBusinessDetails, gstin: vatNumber },
                zatcaConfig.privateKey,
                activeCsid,
                currentPIH,
                currentICV
              );

              xmlToSend = rebuilt.xml;
              hashToSend = rebuilt.hash;
              await db.invoices.update(id, {
                zatcaUuid: rebuilt.uuid,
                zatcaXml: xmlToSend,
                zatcaHash: hashToSend,
              });
            }

            // Always use the exact UUID embedded in the XML <cbc:UUID>
            const xmlUuid = extractInvoiceUuidFromXml(xmlToSend);
            const requestUuid = xmlUuid || persistentUuid;

            console.log(
              `[ZATCA UUID TRACE] [STAGE: BG_SYNC_SUBMIT] ` +
              `invoiceNumber=${invoice.invoiceNumber} dbId=${id} ` +
              `persistedZatcaUuid=${invoice.zatcaUuid || 'N/A'} ` +
              `xmlUuid=${xmlUuid || 'N/A'} requestUuid=${requestUuid}`
            );

            const reportResult = await reportInvoice(
              xmlToSend,
              hashToSend,
              requestUuid,
              activeCsid,
              activeSecret,
              env
            );

            if (reportResult.status === 'REPORTED') {
              await db.invoices.update(id, {
                zatcaUuid: requestUuid,
                zatcaStatus: 'REPORTED',
                zatcaError: undefined,
              });
              successCount++;

              // Update branch hash chain only if this invoice is at or ahead of the current chain head
              const branchId = invoice.branchId || getCurrentBranchId();
              const branch = await db.branches.get(branchId);
              if (branch && (!branch.lastInvoiceHash || (invoice.zatcaIcv && invoice.zatcaIcv >= (branch.invoiceCounter || 0)))) {
                await db.branches.update(branchId, {
                  lastInvoiceHash: hashToSend,
                  ...(invoice.zatcaIcv && invoice.zatcaIcv > (branch.invoiceCounter || 0)
                    ? { invoiceCounter: invoice.zatcaIcv }
                    : {}),
                });
              }
            } else {
              await db.invoices.update(id, {
                zatcaUuid: requestUuid,
                zatcaStatus: 'ERROR',
                zatcaError: JSON.stringify(reportResult),
              });
            }
          } catch (err) {
            console.error(`Failed to sync invoice ${invoice.id}:`, err);
          }
        }

        if (successCount > 0) {
          addToast(`Successfully synced ${successCount} offline ZATCA invoices.`, 'success');
        }
      } catch (err) {
        console.error('ZatcaSyncService error:', err);
      } finally {
        isSyncing.current = false;
      }
    };

    // Run immediately if online
    if (navigator.onLine) {
      syncPendingInvoices();
    }

    // Run when coming back online
    window.addEventListener('online', syncPendingInvoices);

    // Polling interval (Every 3 minutes)
    const interval = setInterval(syncPendingInvoices, 3 * 60 * 1000);

    return () => {
      window.removeEventListener('online', syncPendingInvoices);
      clearInterval(interval);
    };
  }, [addToast]);

  return null; // Headless component
};

export default ZatcaSyncService;
