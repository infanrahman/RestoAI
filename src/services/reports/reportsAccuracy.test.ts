import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach } from 'vitest';
import { db } from '../db';
import { zReportService } from './zReportService';
import { financialStatementsService } from './financialStatementsService';
import { cashierPerformanceService } from './cashierPerformanceService';
import { buildOverviewReport } from './definitions';

const BRANCH_ID = 'branch-test-reports';

describe('Reports accounting accuracy', () => {
  beforeEach(async () => {
    await db.invoices.clear();
    await db.shifts.clear();
    await db.items.clear();
    await db.expenses.clear();
    await db.cashEntries.clear();
    await db.users.clear();
    await db.purchases.clear();
  });

  it('zReportService returns newest shift first, excludes cancelled/draft/order, and deducts cash returns', async () => {
    const olderOpen = new Date('2026-05-01T08:00:00Z');
    const newerOpen = new Date('2026-05-02T08:00:00Z');
    const newerClose = new Date('2026-05-02T16:00:00Z');

    await db.shifts.bulkAdd([
      {
        id: 'shift-old',
        branchId: BRANCH_ID,
        userId: 'u1',
        username: 'alice',
        openTime: olderOpen,
        closeTime: new Date('2026-05-01T16:00:00Z'),
        openingFloat: 100,
        status: 'closed',
        totalCashSales: 0,
        totalCardSales: 0,
        totalUpiSales: 0,
        totalCreditSales: 0,
        totalReturns: 0,
      } as any,
      {
        id: 'shift-new',
        branchId: BRANCH_ID,
        userId: 'u1',
        username: 'alice',
        openTime: newerOpen,
        closeTime: newerClose,
        openingFloat: 200,
        actualCash: 260,
        status: 'closed',
        totalCashSales: 0,
        totalCardSales: 0,
        totalUpiSales: 0,
        totalCreditSales: 0,
        totalReturns: 0,
      } as any,
    ]);

    const list = await zReportService.getShiftsList(10, BRANCH_ID);
    expect(list[0].id).toBe('shift-new');

    await db.invoices.bulkAdd([
      // Valid cash sale: 100
      {
        id: 'inv-sale',
        branchId: BRANCH_ID,
        shiftId: 'shift-new',
        invoiceNumber: 'INV-1',
        type: 'sale',
        status: 'completed',
        paymentMode: 'cash',
        grandTotal: 100,
        paidAmount: 100,
        taxAmount: 13.04,
        discountAmount: 0,
        items: [],
        createdAt: new Date('2026-05-02T10:00:00Z'),
      } as any,
      // Cash return: 40 (should reduce expectedCash from 300 to 260)
      {
        id: 'inv-return',
        branchId: BRANCH_ID,
        shiftId: 'shift-new',
        invoiceNumber: 'RET-1',
        type: 'return',
        status: 'completed',
        paymentMode: 'cash',
        grandTotal: 40,
        paidAmount: 40,
        taxAmount: 5.22,
        discountAmount: 0,
        items: [],
        createdAt: new Date('2026-05-02T11:00:00Z'),
      } as any,
      // Cancelled invoice (MUST be ignored)
      {
        id: 'inv-cancel',
        branchId: BRANCH_ID,
        shiftId: 'shift-new',
        invoiceNumber: 'INV-C',
        type: 'sale',
        status: 'cancelled',
        paymentMode: 'cash',
        grandTotal: 500,
        paidAmount: 500,
        taxAmount: 65,
        items: [],
        createdAt: new Date('2026-05-02T12:00:00Z'),
      } as any,
      // Unbilled order (MUST be ignored)
      {
        id: 'inv-order',
        branchId: BRANCH_ID,
        shiftId: 'shift-new',
        invoiceNumber: 'ORD-1',
        type: 'order',
        status: 'pending',
        paymentMode: 'cash',
        grandTotal: 300,
        paidAmount: 0,
        taxAmount: 39,
        items: [],
        createdAt: new Date('2026-05-02T12:30:00Z'),
      } as any,
    ]);

    const z = await zReportService.generateZReport(undefined, BRANCH_ID);
    expect(z).not.toBeNull();
    expect(z!.shift.id).toBe('shift-new');
    expect(z!.invoiceCount).toBe(1);
    expect(z!.returnCount).toBe(1);
    expect(z!.grossSales).toBe(100);
    expect(z!.totalReturns).toBe(40);
    expect(z!.netSales).toBe(60);
    expect(z!.cashReconciliation.cashSales).toBe(60);
    expect(z!.cashReconciliation.expectedCash).toBe(260);
    expect(z!.cashReconciliation.variance).toBe(0);
    expect(z!.cashReconciliation.status).toBe('exact');
  });

  it('financialStatementsService P&L excludes VAT from revenue, ignores cancelled/order, and uses historical line cost', async () => {
    await db.items.add({
      id: 'item-1',
      branchId: BRANCH_ID,
      name: 'Espresso',
      purchasePrice: 999, // Today's price — must NOT override historical line cost
      salePrice: 115,
      stock: 10,
    } as any);

    await db.invoices.bulkAdd([
      // 115 SAR incl. 15 SAR VAT => 100 SAR net revenue, 40 SAR historical COGS => 60 SAR gross profit
      {
        id: 'pnl-sale-1',
        branchId: BRANCH_ID,
        invoiceNumber: 'INV-10',
        type: 'invoice',
        status: 'completed',
        grandTotal: 115,
        taxAmount: 15,
        discountAmount: 0,
        items: [{ itemId: 'item-1', quantity: 1, price: 115, total: 115, purchasePrice: 40 }],
        createdAt: new Date('2026-05-02T10:00:00Z'),
      } as any,
      // Cancelled invoice (must be excluded)
      {
        id: 'pnl-cancel',
        branchId: BRANCH_ID,
        invoiceNumber: 'INV-11',
        type: 'sale',
        status: 'cancelled',
        grandTotal: 1150,
        taxAmount: 150,
        items: [{ itemId: 'item-1', quantity: 10, price: 115, total: 1150 }],
        createdAt: new Date('2026-05-02T11:00:00Z'),
      } as any,
    ]);

    const pnl = await financialStatementsService.getProfitAndLoss(
      new Date('2026-05-02T00:00:00Z'),
      new Date('2026-05-02T23:59:59Z'),
      BRANCH_ID
    );

    expect(pnl.netSales).toBe(100);
    expect(pnl.cogs).toBe(40);
    expect(pnl.grossProfit).toBe(60);
    expect(pnl.netProfit).toBe(60);
  });

  it('cashierPerformanceService counts cancelled invoices as voids, ignores orders, and uses cashierName', async () => {
    await db.users.bulkAdd([
      { id: 'u-alice', username: 'alice', name: 'Alice', role: 'cashier' } as any,
      { id: 'u-bob', username: 'bob', name: 'Bob', role: 'cashier' } as any,
    ]);

    await db.invoices.bulkAdd([
      {
        id: 'c-sale',
        branchId: BRANCH_ID,
        cashierName: 'bob',
        invoiceNumber: 'INV-B1',
        type: 'sale',
        status: 'completed',
        grandTotal: 250,
        items: [],
        createdAt: new Date('2026-05-02T10:00:00Z'),
      } as any,
      {
        id: 'c-cancel',
        branchId: BRANCH_ID,
        cashierName: 'bob',
        invoiceNumber: 'INV-B2',
        type: 'sale',
        status: 'cancelled',
        grandTotal: 90,
        items: [],
        createdAt: new Date('2026-05-02T10:30:00Z'),
      } as any,
      {
        id: 'c-order',
        branchId: BRANCH_ID,
        cashierName: 'bob',
        invoiceNumber: 'ORD-B3',
        type: 'order',
        status: 'pending',
        grandTotal: 400,
        items: [],
        createdAt: new Date('2026-05-02T10:45:00Z'),
      } as any,
    ]);

    const report = await cashierPerformanceService.getPerformanceReport(
      new Date('2026-05-02T00:00:00Z'),
      new Date('2026-05-02T23:59:59Z'),
      BRANCH_ID
    );

    const bob = report.cashiers.find(c => c.user.username === 'bob')!;
    expect(bob.totalInvoices).toBe(1);
    expect(bob.totalSales).toBe(250);
    expect(bob.voidCount).toBe(1);
    expect(bob.voidTotalAmount).toBe(90);
  });

  it('buildOverviewReport separates Output VAT from COGS and computes margins on Net Sales', () => {
    const doc = buildOverviewReport(
      {
        grossSales: 115,
        salesReturns: 0,
        totalSales: 115,
        outputVat: 15,
        netSales: 100,
        totalCOGS: 40,
        grossProfit: 60,
        grossMarginPct: 60,
        totalExpenses: 10,
        expensesByCategory: [{ category: 'Rent', amount: 10, count: 1 }],
        excludedInventoryPurchases: 0,
        excludedInventoryPurchaseCount: 0,
        netProfit: 50,
        netMarginPct: 50,
        currentStockValue: 500,
        isHistoricalPeriod: false,
        salesCount: 3,
        returnCount: 0,
        unpaidInvoiceCount: 0,
        unpaidAmount: 0,
        hasMissingHistoricalCosts: false,
        missingCostLineCount: 0,
        missingCostInvoiceCount: 0,
        salesByDate: [{ date: '01 Jan', amount: 115 }],
        trendGranularity: 'daily',
      },
      { label: 'TODAY' }
    );

    const kpiSection = doc.sections.find(s => s.type === 'kpis');
    expect(kpiSection && kpiSection.type === 'kpis' && kpiSection.items[0].hint).toBe('3 sales');
    expect(kpiSection && kpiSection.type === 'kpis' && kpiSection.items[1].hint).toBe('Margin 60.0%');
    expect(kpiSection && kpiSection.type === 'kpis' && kpiSection.items[2].hint).toBe('Margin 50.0%');

    const stmtSection = doc.sections.find(s => s.type === 'statement');
    expect(stmtSection && stmtSection.type === 'statement').toBe(true);
    if (stmtSection && stmtSection.type === 'statement') {
      const vatLine = stmtSection.statement.lines.find(l => l.label.includes('VAT collected'));
      const cogsLine = stmtSection.statement.lines.find(l => l.label.includes('Cost of goods sold'));
      expect(vatLine?.values).toEqual([-15]);
      expect(cogsLine?.values).toEqual([-40]); // Must NOT be -55
    }
  });
});
