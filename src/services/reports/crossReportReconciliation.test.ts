import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach } from 'vitest';
import { db } from '../db';
import { calculateBusinessOverview, roundMoney } from './businessOverviewService';
import { financialStatementsService } from './financialStatementsService';
import { zReportService } from './zReportService';
import { cashierPerformanceService } from './cashierPerformanceService';
import { messagingService } from '../messagingService';
import { buildOverviewReport, buildSalesRegisterReport } from './definitions';

const BRANCH_A = 'branch-alpha';
const BRANCH_B = 'branch-beta';

describe('Phase 7: Comprehensive Cross-Report Reconciliation Suite', () => {
  const day = new Date(2026, 6, 15, 12, 0, 0);
  const dayStart = new Date(2026, 6, 15, 0, 0, 0);
  const dayEnd = new Date(2026, 6, 15, 23, 59, 59);

  beforeEach(async () => {
    await Promise.all([
      db.invoices.clear(),
      db.expenses.clear(),
      db.shifts.clear(),
      db.items.clear(),
      db.users.clear(),
      db.cashEntries.clear(),
      db.purchases.clear(),
      db.customers.clear(),
    ]);

    await db.users.bulkAdd([
      { id: 'u-alice', username: 'alice', name: 'Alice', role: 'cashier' } as any,
      { id: 'u-bob', username: 'bob', name: 'Bob', role: 'cashier' } as any,
    ]);

    await db.items.bulkAdd([
      { id: 'itm-1', branchId: BRANCH_A, name: 'Latte', purchasePrice: 999, salePrice: 115, stock: 10 } as any,
      { id: 'itm-2', branchId: BRANCH_B, name: 'Tea', purchasePrice: 5, salePrice: 20, stock: 50 } as any,
    ]);

    await db.shifts.bulkAdd([
      {
        id: 'shift-a1',
        branchId: BRANCH_A,
        userId: 'u-alice',
        username: 'alice',
        openTime: new Date(2026, 6, 15, 8, 0, 0),
        closeTime: new Date(2026, 6, 15, 20, 0, 0),
        openingFloat: 200,
        actualCash: 335, // 200 float + 115 cash + 60 splitCash - 40 partial cash return = 335
        status: 'closed',
        totalCashSales: 0,
        totalCardSales: 0,
        totalUpiSales: 0,
        totalCreditSales: 0,
        totalReturns: 0,
      } as any,
    ]);

    await db.invoices.bulkAdd([
      // 1. Single cash invoice with 15% VAT (115 incl 15 VAT => 100 net, COGS 30)
      {
        id: 'inv-cash',
        branchId: BRANCH_A,
        shiftId: 'shift-a1',
        cashierName: 'alice',
        invoiceNumber: 'INV-101',
        type: 'invoice',
        status: 'completed',
        paymentMode: 'cash',
        paymentStatus: 'paid',
        grandTotal: 115,
        paidAmount: 115,
        remainingAmount: 0,
        taxAmount: 15,
        discountAmount: 0,
        items: [{ itemId: 'itm-1', name: 'Latte', quantity: 1, price: 115, total: 115, purchasePrice: 30 }],
        createdAt: new Date(2026, 6, 15, 9, 0, 0),
      } as any,
      // 2. Single card invoice without VAT (zero-rated, 50 net, COGS 15)
      {
        id: 'inv-card-novat',
        branchId: BRANCH_A,
        shiftId: 'shift-a1',
        cashierName: 'alice',
        invoiceNumber: 'INV-102',
        type: 'invoice',
        status: 'completed',
        paymentMode: 'card',
        paymentStatus: 'paid',
        grandTotal: 50,
        paidAmount: 50,
        remainingAmount: 0,
        taxAmount: 0,
        discountAmount: 0,
        items: [{ itemId: 'itm-1', name: 'Zero-rated', quantity: 1, price: 50, total: 50, purchasePrice: 15 }],
        createdAt: new Date(2026, 6, 15, 10, 0, 0),
      } as any,
      // 3. Mixed/split payment invoice with discount (100 incl 13.04 VAT => 86.96 net, 60 cash + 40 card, COGS 25)
      {
        id: 'inv-split',
        branchId: BRANCH_A,
        shiftId: 'shift-a1',
        cashierName: 'bob',
        invoiceNumber: 'INV-103',
        type: 'invoice',
        status: 'completed',
        paymentMode: 'split',
        splitCashAmount: 60,
        splitCardAmount: 40,
        paymentStatus: 'paid',
        grandTotal: 100,
        paidAmount: 100,
        remainingAmount: 0,
        taxAmount: 13.04,
        discountAmount: 10,
        items: [{ itemId: 'itm-1', name: 'Combo', quantity: 1, price: 110, total: 100, purchasePrice: 25 }],
        createdAt: new Date(2026, 6, 15, 11, 0, 0),
      } as any,
      // 4. Unpaid credit invoice (230 incl 30 VAT => 200 net, COGS 60)
      {
        id: 'inv-credit',
        branchId: BRANCH_A,
        shiftId: 'shift-a1',
        cashierName: 'bob',
        invoiceNumber: 'INV-104',
        type: 'invoice',
        status: 'pending',
        paymentMode: 'credit',
        paymentStatus: 'pending',
        grandTotal: 230,
        paidAmount: 0,
        remainingAmount: 230,
        taxAmount: 30,
        discountAmount: 0,
        items: [{ itemId: 'itm-1', name: 'Bulk Latte', quantity: 2, price: 115, total: 230, purchasePrice: 30 }],
        createdAt: new Date(2026, 6, 15, 12, 0, 0),
      } as any,
      // 5. Partial cash return (40 incl 5.22 VAT => 34.78 net return, COGS reversed 10)
      {
        id: 'inv-return',
        branchId: BRANCH_A,
        shiftId: 'shift-a1',
        cashierName: 'alice',
        invoiceNumber: 'RET-101',
        type: 'return',
        status: 'completed',
        paymentMode: 'cash',
        paymentStatus: 'paid',
        grandTotal: 40,
        paidAmount: 40,
        remainingAmount: 0,
        taxAmount: 5.22,
        discountAmount: 0,
        items: [{ itemId: 'itm-1', name: 'Latte', quantity: 1, price: 40, total: 40, purchasePrice: 10 }],
        createdAt: new Date(2026, 6, 15, 13, 0, 0),
      } as any,
      // 6. Cancelled invoice (MUST be excluded from sales, counted as void in Cashier Audit)
      {
        id: 'inv-cancelled',
        branchId: BRANCH_A,
        shiftId: 'shift-a1',
        cashierName: 'bob',
        invoiceNumber: 'INV-C1',
        type: 'invoice',
        status: 'cancelled',
        paymentMode: 'cash',
        grandTotal: 500,
        taxAmount: 65,
        items: [{ itemId: 'itm-1', name: 'Latte', quantity: 5, price: 100, total: 500, purchasePrice: 30 }],
        createdAt: new Date(2026, 6, 15, 14, 0, 0),
      } as any,
      // 7. Draft invoice (MUST be excluded)
      {
        id: 'inv-draft',
        branchId: BRANCH_A,
        shiftId: 'shift-a1',
        cashierName: 'alice',
        invoiceNumber: 'DRF-1',
        type: 'invoice',
        status: 'draft',
        paymentMode: 'cash',
        grandTotal: 300,
        taxAmount: 39,
        items: [],
        createdAt: new Date(2026, 6, 15, 14, 30, 0),
      } as any,
      // 8. Unbilled order (MUST be excluded)
      {
        id: 'inv-order',
        branchId: BRANCH_A,
        shiftId: 'shift-a1',
        cashierName: 'alice',
        invoiceNumber: 'ORD-1',
        type: 'order',
        status: 'pending',
        paymentMode: 'cash',
        grandTotal: 250,
        taxAmount: 32,
        items: [],
        createdAt: new Date(2026, 6, 15, 15, 0, 0),
      } as any,
      // 9. Second branch invoice (MUST stay isolated from BRANCH_A, included when isMaster = true)
      {
        id: 'inv-branch-b',
        branchId: BRANCH_B,
        cashierName: 'bob',
        invoiceNumber: 'INV-B1',
        type: 'invoice',
        status: 'completed',
        paymentMode: 'cash',
        paymentStatus: 'paid',
        grandTotal: 115,
        paidAmount: 115,
        remainingAmount: 0,
        taxAmount: 15,
        discountAmount: 0,
        items: [{ itemId: 'itm-2', name: 'Tea', quantity: 1, price: 115, total: 115, purchasePrice: 20 }],
        createdAt: new Date(2026, 6, 15, 16, 0, 0),
      } as any,
    ]);

    await db.expenses.bulkAdd([
      { id: 'exp-rent', branchId: BRANCH_A, category: 'Rent', description: 'Daily Rent', amount: 80, date: day } as any,
      { id: 'exp-util', branchId: BRANCH_A, category: 'Utilities', description: 'Power', amount: 20, date: day } as any,
      // Inventory purchase — MUST NOT be double-counted as operating expense
      { id: 'exp-pur', branchId: BRANCH_A, category: 'Purchase', description: 'Milk restock', amount: 150, date: day } as any,
      // Branch B expense
      { id: 'exp-b', branchId: BRANCH_B, category: 'Rent', description: 'Branch B Rent', amount: 40, date: day } as any,
    ]);
  });

  it('reconciles Business Overview, Financial Statements P&L, Daily Summary, Z-Report, Sales Register, and Cashier Audit for Branch A', async () => {
    const branchAInvoices = await db.invoices.where('branchId').equals(BRANCH_A).toArray();
    const branchAExpenses = await db.expenses.where('branchId').equals(BRANCH_A).toArray();
    const branchAItems = await db.items.where('branchId').equals(BRANCH_A).toArray();

    // 1. Business Overview
    const ovr = calculateBusinessOverview({
      invoices: branchAInvoices,
      expenses: branchAExpenses,
      items: branchAItems,
      range: 'today',
      start: dayStart,
      end: dayEnd,
      now: day,
    });

    // Expected Branch A numbers:
    // Gross Sales = 115 + 50 + 100 + 230 = 495.00
    // Returns = 40.00 => Total Sales (incl VAT) = 455.00
    // Output VAT = (15 + 0 + 13.04 + 30) - 5.22 = 52.82
    // Net Sales (excl VAT) = 495 - 40 - 52.82 = 402.18
    // Historical COGS = (30 + 15 + 25 + 60) - 10 = 120.00
    // Gross Profit = 402.18 - 120.00 = 282.18
    // Operating Expenses = 80 + 20 = 100.00 (Purchase 150 excluded)
    // Net Profit = 282.18 - 100.00 = 182.18
    expect(ovr.grossSales).toBe(495);
    expect(ovr.salesReturns).toBe(40);
    expect(ovr.totalSales).toBe(455);
    expect(ovr.outputVat).toBe(52.82);
    expect(ovr.netSales).toBe(402.18);
    expect(ovr.totalCOGS).toBe(120);
    expect(ovr.grossProfit).toBe(282.18);
    expect(ovr.totalExpenses).toBe(100);
    expect(ovr.excludedInventoryPurchases).toBe(150);
    expect(ovr.netProfit).toBe(182.18);
    expect(ovr.reconciliation.allReconciled).toBe(true);

    // 2. Financial Statements P&L MUST reconcile identically with Business Overview
    const pnl = await financialStatementsService.getProfitAndLoss(dayStart, dayEnd, BRANCH_A);
    expect(pnl.netSales).toBe(ovr.netSales);
    expect(pnl.cogs).toBe(ovr.totalCOGS);
    expect(pnl.grossProfit).toBe(ovr.grossProfit);
    expect(pnl.totalOperatingExpenses).toBe(ovr.totalExpenses);
    expect(pnl.netProfit).toBe(ovr.netProfit);

    // 3. Daily Executive Summary MUST reconcile identically with Business Overview
    const daily = await messagingService.getDailySummary(day, BRANCH_A);
    expect(daily.grossSales).toBe(ovr.grossSales);
    expect(daily.totalReturns).toBe(ovr.salesReturns);
    expect(daily.netSales).toBe(ovr.totalSales); // incl VAT
    expect(daily.taxAmount).toBe(ovr.outputVat);
    expect(daily.expensesTotal).toBe(ovr.totalExpenses);
    expect(daily.netEstimatedProfit).toBe(ovr.netProfit); // VAT excluded from profit!

    // 4. Z-Report MUST reconcile shift sales, VAT, and split-payment cash drawer
    const z = await zReportService.generateZReport('shift-a1', BRANCH_A);
    expect(z).not.toBeNull();
    expect(z!.grossSales).toBe(ovr.grossSales);
    expect(z!.totalReturns).toBe(ovr.salesReturns);
    expect(z!.netSales).toBe(ovr.totalSales);
    expect(z!.totalVat).toBe(ovr.outputVat);
    // Cash drawer: 200 float + 115 cash + 60 splitCash - 40 cash return = 335
    expect(z!.cashReconciliation.cashSales).toBe(135);
    expect(z!.cashReconciliation.expectedCash).toBe(335);
    expect(z!.cashReconciliation.variance).toBe(0);
    expect(z!.cashReconciliation.status).toBe('exact');
    expect(daily.cashDrawerSummary.expectedCash).toBe(z!.cashReconciliation.expectedCash);

    // 5. Sales Register Export MUST reconcile with Business Overview (even if raw array includes cancelled/draft/order)
    const slr = buildSalesRegisterReport(branchAInvoices, { from: dayStart, to: dayEnd, label: 'TODAY' });
    const slrKpis = slr.sections.find(s => s.type === 'kpis');
    expect(slrKpis && slrKpis.type === 'kpis' && slrKpis.items[0].value).toBe(ovr.grossSales);
    expect(slrKpis && slrKpis.type === 'kpis' && slrKpis.items[1].value).toBe(ovr.outputVat);
    expect(slrKpis && slrKpis.type === 'kpis' && slrKpis.items[2].value).toBe(ovr.netSales);
    expect(slrKpis && slrKpis.type === 'kpis' && slrKpis.items[3].value).toBe(ovr.totalSales);

    // 6. Overview Export MUST match KPI cards
    const ovrDoc = buildOverviewReport(ovr, { from: dayStart, to: dayEnd, label: 'TODAY' });
    const ovrKpis = ovrDoc.sections.find(s => s.type === 'kpis');
    expect(ovrKpis && ovrKpis.type === 'kpis' && ovrKpis.items[0].value).toBe(ovr.netSales);
    expect(ovrKpis && ovrKpis.type === 'kpis' && ovrKpis.items[1].value).toBe(ovr.grossProfit);
    expect(ovrKpis && ovrKpis.type === 'kpis' && ovrKpis.items[2].value).toBe(ovr.netProfit);

    // 7. Cashier Audit MUST reconcile multi-cashier sales & voids
    const cashier = await cashierPerformanceService.getPerformanceReport(dayStart, dayEnd, BRANCH_A);
    expect(roundMoney(cashier.totalTeamSales)).toBe(ovr.grossSales);
    expect(roundMoney(cashier.totalTeamRefunds)).toBe(ovr.salesReturns);
    expect(cashier.totalTeamVoids).toBe(1); // INV-C1 counted as void
  });

  it('respects branch isolation vs master all-branch aggregation across reports', async () => {
    const pnlA = await financialStatementsService.getProfitAndLoss(dayStart, dayEnd, BRANCH_A, false);
    const pnlB = await financialStatementsService.getProfitAndLoss(dayStart, dayEnd, BRANCH_B, false);
    const pnlMaster = await financialStatementsService.getProfitAndLoss(dayStart, dayEnd, BRANCH_A, true);

    expect(pnlB.netSales).toBe(100);
    expect(pnlB.cogs).toBe(20);
    expect(pnlB.totalOperatingExpenses).toBe(40);
    expect(pnlB.netProfit).toBe(40);

    // Master = Branch A + Branch B exactly
    expect(pnlMaster.netSales).toBe(roundMoney(pnlA.netSales + pnlB.netSales));
    expect(pnlMaster.cogs).toBe(roundMoney(pnlA.cogs + pnlB.cogs));
    expect(pnlMaster.totalOperatingExpenses).toBe(roundMoney(pnlA.totalOperatingExpenses + pnlB.totalOperatingExpenses));
    expect(pnlMaster.netProfit).toBe(roundMoney(pnlA.netProfit + pnlB.netProfit));
  });
});
