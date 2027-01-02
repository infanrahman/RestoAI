import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { db } from './db';
import { quickPayService, QuickPayError } from './quickPayService';
import { calculateBusinessOverview } from './reports/businessOverviewService';
import { mergeQuickPayIntoVatReturn, type VatReturnData } from '../pages/Reports/useVatReturnData';
import { SyncEngine } from './syncEngine';

vi.mock('./invoiceGenerator', () => ({
  generateInvoicePDF: vi.fn().mockResolvedValue(undefined),
}));

import { generateInvoicePDF } from './invoiceGenerator';

const BRANCH_ID = 'branch-qp-test';

const setQuickPayToggle = (enabled: boolean) => {
  const store: Record<string, string> = {
    appSettings: JSON.stringify({ enableQuickPay: enabled, taxRate: 15 }),
    businessDetails: JSON.stringify({ name: 'RestoAI Cafe', vatNo: '300000000000003' }),
  };
  (globalThis as any).localStorage = {
    getItem: (k: string) => store[k] ?? null,
    setItem: (k: string, v: string) => { store[k] = v; },
    removeItem: (k: string) => { delete store[k]; },
  };
};

describe('Quick Pay Production Readiness Suite', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    await Promise.all([
      db.quickPaySales.clear(),
      db.invoices.clear(),
      db.items.clear(),
      db.stockMovements.clear(),
      db.activityLogs.clear(),
    ]);
    await db.items.add({
      id: 'inv-item-1',
      branchId: BRANCH_ID,
      name: 'Espresso',
      stock: 50,
      purchasePrice: 10,
      salePrice: 25,
    } as any);
  });

  it('1. blocks direct service access when disabled and preserves existing records when turned off', async () => {
    setQuickPayToggle(true);
    const created = await quickPayService.createSale({
      branchId: BRANCH_ID,
      paymentMode: 'cash',
      items: [{ name: 'Manual Service', quantity: 1, unitPrice: 115, taxCategory: 'S' }],
    });

    // Turn feature OFF
    setQuickPayToggle(false);
    expect(quickPayService.isEnabled()).toBe(false);

    await expect(
      quickPayService.createSale({
        branchId: BRANCH_ID,
        paymentMode: 'cash',
        items: [{ name: 'Blocked', quantity: 1, unitPrice: 50, taxCategory: 'S' }],
      })
    ).rejects.toMatchObject({ code: 'QUICK_PAY_DISABLED' });

    await expect(quickPayService.listSales({ branchId: BRANCH_ID })).rejects.toBeInstanceOf(QuickPayError);

    // Existing record is NOT destroyed, and statutory tax summary remains available
    expect(await db.quickPaySales.get(created.id)).toBeDefined();
    const statutory = await quickPayService.getStatutoryTaxSummary(
      new Date(Date.now() - 86400000),
      new Date(Date.now() + 86400000),
      BRANCH_ID
    );
    expect(statutory.outputVat).toBe(15);
  });

  it('2. prevents concurrent invoice-number collisions across parallel creations', async () => {
    setQuickPayToggle(true);

    const results = await Promise.all(
      Array.from({ length: 5 }, (_, i) =>
        quickPayService.createSale({
          branchId: BRANCH_ID,
          paymentMode: 'cash',
          items: [{ name: `Service ${i + 1}`, quantity: 1, unitPrice: 115, taxCategory: 'S' }],
        })
      )
    );

    const numbers = results.map(r => r.invoiceNumber);
    expect(new Set(numbers).size).toBe(5);
    expect(numbers.every(n => /^QP-\d{8}-000[1-5]$/.test(n))).toBe(true);
  });

  it('3. enforces strict immutability: drafts can be deleted/issued, issued invoices NEVER deleted (must use 381 Credit Note)', async () => {
    setQuickPayToggle(true);

    // A. Draft can be deleted cleanly with audit log
    const draft = await quickPayService.createSale({
      branchId: BRANCH_ID,
      paymentMode: 'cash',
      asDraft: true,
      userRole: 'admin',
      items: [{ name: 'Draft Item', quantity: 1, unitPrice: 115, taxCategory: 'S' }],
    });
    expect(draft.status).toBe('draft');
    expect(draft.invoiceNumber).toMatch(/^QPDRF-/);

    await quickPayService.deleteSale(draft.id, {
      userId: 'u1',
      username: 'alice',
      reason: 'Customer cancelled before checkout',
      userRole: 'admin',
    });
    const deleteLogs = await db.activityLogs.where('action').equals('quick_pay_draft_delete').toArray();
    expect(deleteLogs).toHaveLength(1);

    // B. Draft -> Issued transitions to permanent QP- number
    const draft2 = await quickPayService.createSale({
      branchId: BRANCH_ID,
      paymentMode: 'card',
      asDraft: true,
      userRole: 'admin',
      items: [{ name: 'Catering', quantity: 1, unitPrice: 115, taxCategory: 'S' }],
    });
    const issued = await quickPayService.issueDraft(draft2.id, { userId: 'u1', username: 'alice', userRole: 'admin' });
    expect(issued.status).toBe('issued');
    expect(issued.invoiceNumber).toMatch(/^QP-\d{8}-/);
    expect(issued.issuedAt).toBeTruthy();

    // C. Issued invoice CANNOT be deleted in ANY zatcaStatus (PENDING, ERROR, REPORTED, CLEARED, NOT_APPLICABLE)
    for (const status of ['PENDING', 'ERROR', 'REPORTED', 'CLEARED', 'NOT_APPLICABLE'] as const) {
      await db.quickPaySales.update(issued.id, { zatcaStatus: status });
      await expect(
        quickPayService.deleteSale(issued.id, { userId: 'u1', username: 'alice', userRole: 'admin' })
      ).rejects.toMatchObject({ code: 'QUICK_PAY_ISSUED_IMMUTABLE' });
    }

    // D. Duplicate ZATCA submission guard returns immediately when already REPORTED
    await db.quickPaySales.update(issued.id, { zatcaStatus: 'REPORTED' });
    const dup = await quickPayService.submitToZatca(issued.id);
    expect(dup.status).toBe('REPORTED');

    // E. Credit Note (381) cancellation preserves original invoice & blocks double-crediting
    const cn = await quickPayService.issueCreditNote(issued.id, {
      reason: 'Customer refund',
      userId: 'u1',
      username: 'alice',
      userRole: 'admin',
    });
    expect(cn.documentType).toBe('credit_note');
    expect(cn.invoiceNumber).toMatch(/^QPCN-\d{8}-/);
    expect(cn.originalSaleId).toBe(issued.id);
    expect(cn.originalInvoiceNumber).toBe(issued.invoiceNumber);

    // Original invoice data is preserved untouched
    const origAfter = await db.quickPaySales.get(issued.id);
    expect(origAfter?.status).toBe('credited');
    expect(origAfter?.grandTotal).toBe(115);
    expect(origAfter?.zatcaUuid).toBe(issued.zatcaUuid);

    // Double credit blocked
    await expect(
      quickPayService.issueCreditNote(issued.id, { reason: 'Duplicate', userRole: 'admin' })
    ).rejects.toMatchObject({ code: 'QUICK_PAY_ALREADY_CREDITED' });

    // Reprint always reproduces original issued invoice
    await quickPayService.reprintSale(issued, { name: 'RestoAI Cafe' });
    expect(generateInvoicePDF).toHaveBeenCalledTimes(1);
  });

  it('4. integrates Quick Pay S/Z/E/O & 381 Credit Notes into Statutory VAT Return while staying isolated from Business Overview & Inventory', async () => {
    setQuickPayToggle(true);

    // Standard-rated (115 incl. 15 VAT => 100 net + 15 VAT)
    const s1 = await quickPayService.createSale({
      branchId: BRANCH_ID,
      paymentMode: 'cash',
      items: [{ name: 'Standard Service', quantity: 1, unitPrice: 115, taxCategory: 'S', taxRate: 15, taxType: 'inclusive' }],
    });
    // Standard-rated (230 incl. 30 VAT => 200 net + 30 VAT) — will be credited!
    const s2 = await quickPayService.createSale({
      branchId: BRANCH_ID,
      paymentMode: 'card',
      items: [{ name: 'Refunded Service', quantity: 1, unitPrice: 230, taxCategory: 'S', taxRate: 15, taxType: 'inclusive' }],
    });
    await quickPayService.issueCreditNote(s2.id, { reason: 'Returned', userRole: 'admin' });

    // Zero-rated (200, 0 VAT)
    await quickPayService.createSale({
      branchId: BRANCH_ID,
      paymentMode: 'cash',
      items: [{ name: 'Export Service', quantity: 1, unitPrice: 200, taxCategory: 'Z', taxExemptionCode: 'VATEX-SA-33' }],
    });
    // Exempt (300, 0 VAT)
    await quickPayService.createSale({
      branchId: BRANCH_ID,
      paymentMode: 'cash',
      items: [{ name: 'Financial Service', quantity: 1, unitPrice: 300, taxCategory: 'E', taxExemptionCode: 'VATEX-SA-29' }],
    });
    // Out-of-scope (400, 0 VAT — MUST NOT enter taxable sales)
    await quickPayService.createSale({
      branchId: BRANCH_ID,
      paymentMode: 'cash',
      items: [{ name: 'Out of Scope Deposit', quantity: 1, unitPrice: 400, taxCategory: 'O', taxExemptionCode: 'VATEX-SA-OOS' }],
    });

    // Operational isolation verified
    expect(await db.invoices.count()).toBe(0);
    expect((await db.items.get('inv-item-1'))?.stock).toBe(50);
    const ovr = calculateBusinessOverview({
      invoices: await db.invoices.toArray(),
      expenses: [],
      items: await db.items.toArray(),
      range: 'today',
      start: new Date(Date.now() - 86400000),
      end: new Date(Date.now() + 86400000),
    });
    expect(ovr.grossSales).toBe(0);

    // Statutory VAT Return merges Quick Pay cleanly (no duplicate reporting)
    const qpVat = await quickPayService.getStatutoryTaxSummary(
      new Date(Date.now() - 86400000),
      new Date(Date.now() + 86400000),
      BRANCH_ID
    );
    expect(s1.isTaxable).toBe(true);
    expect(qpVat.standard).toEqual({ amount: 300, vat: 45 });
    expect(qpVat.returnStandard).toEqual({ amount: 200, vat: 30 });
    expect(qpVat.zero).toEqual({ amount: 200, vat: 0 });
    expect(qpVat.exempt).toEqual({ amount: 300, vat: 0 });
    expect(qpVat.outOfScope).toEqual({ amount: 400, vat: 0 });

    const baseVat: VatReturnData = {
      sales: {
        standard: { amount: 1000, vat: 150 },
        zero: { amount: 0, vat: 0 },
        returnStandard: { amount: 0, vat: 0 },
        returnZero: { amount: 0, vat: 0 },
      },
      purchases: {
        standard: { amount: 500, vat: 75 },
        zero: { amount: 0, vat: 0 },
        returnStandard: { amount: 0, vat: 0 },
        returnZero: { amount: 0, vat: 0 },
      },
      net: {
        sales: { amount: 1000, vat: 150 },
        purchases: { amount: 500, vat: 75 },
        vatPayable: 75,
      },
    };

    const merged = mergeQuickPayIntoVatReturn(baseVat, qpVat);
    expect(merged.sales.standard).toEqual({ amount: 1300, vat: 195 });
    expect(merged.sales.returnStandard).toEqual({ amount: 200, vat: 30 });
    expect(merged.sales.zero.amount).toBe(200);
    expect(merged.sales.exempt?.amount).toBe(300);
    expect(merged.sales.outOfScope?.amount).toBe(400);
    // Net sales = (1300 + 200) - (200 + 0) = 1300 (Exempt & Out-of-Scope NOT treated as taxable!)
    expect(merged.net.sales).toEqual({ amount: 1300, vat: 165 });
    // VAT payable = 165 - 75 = 90
    expect(merged.net.vatPayable).toBe(90);
  });

  it('5. synchronizes quickPaySales via SyncEngine without overwriting issued/ZATCA-reported records', async () => {
    setQuickPayToggle(true);
    const localIssued = await quickPayService.createSale({
      branchId: BRANCH_ID,
      paymentMode: 'cash',
      items: [{ name: 'Synced Fee', quantity: 1, unitPrice: 115, taxCategory: 'S' }],
    });
    await db.quickPaySales.update(localIssued.id, { zatcaStatus: 'REPORTED', zatcaXml: '<SignedXML/>' });

    // Export modified records includes quickPaySales
    const exported = await SyncEngine.exportModifiedSince(new Date(0));
    expect(Array.isArray(exported.quickPaySales)).toBe(true);
    expect(exported.quickPaySales.some((q: any) => q.id === localIssued.id)).toBe(true);

    // Malicious or stale remote copy trying to overwrite grandTotal or downgrade REPORTED -> PENDING or delete
    const staleRemote = {
      ...localIssued,
      grandTotal: 1,
      zatcaStatus: 'PENDING',
      zatcaXml: undefined,
      deletedAt: new Date(Date.now() + 60000),
      updatedAt: new Date(Date.now() + 60000),
    };
    await SyncEngine.importChanges({ quickPaySales: [staleRemote] });

    const preserved = await db.quickPaySales.get(localIssued.id);
    expect(preserved?.grandTotal).toBe(115);
    expect(preserved?.zatcaStatus).toBe('REPORTED');
    expect(preserved?.zatcaXml).toBe('<SignedXML/>');
    expect(preserved?.deletedAt).toBeUndefined();
  });
});
