import { describe, it, expect } from 'vitest';
import {
  calculateBusinessOverview,
  classifyExpenseCategory,
  roundMoney,
  validateBusinessOverviewReconciliation,
} from './businessOverviewService';
import { buildOverviewReport } from './definitions';

describe('businessOverviewService financial calculations & reconciliation', () => {
  const start = new Date(2026, 4, 1, 0, 0, 0);
  const end = new Date(2026, 4, 31, 23, 59, 59);
  const now = new Date(2026, 5, 15, 12, 0, 0); // Past period relative to now

  it('reconciles Gross Sales - Returns - Output VAT = Net Sales, Net Sales - COGS = Gross Profit, Gross Profit - Operating Expenses = Net Profit', () => {
    const metrics = calculateBusinessOverview({
      range: 'custom',
      start,
      end,
      now,
      items: [
        // Today's purchasePrice is 999 — must NOT affect historical COGS
        { id: 'i1', name: 'Coffee', stock: 10, purchasePrice: 999 },
        { id: 'i2', name: 'Cake', stock: 5, purchasePrice: 20 },
      ],
      invoices: [
        // Sale 1: 230.00 incl. 30.00 VAT => 200.00 net, historical COGS = 2 * 40 = 80.00
        {
          id: 'inv-1',
          invoiceNumber: 'INV-001',
          type: 'invoice',
          status: 'completed',
          paymentStatus: 'paid',
          grandTotal: 230,
          paidAmount: 230,
          remainingAmount: 0,
          taxAmount: 30,
          createdAt: new Date(2026, 4, 5, 10, 0, 0),
          items: [{ itemId: 'i1', name: 'Coffee', quantity: 2, price: 115, total: 230, purchasePrice: 40 }],
        },
        // Sale 2 (unpaid/partial credit sale — recognized in accrual revenue):
        // 115.00 incl. 15.00 VAT => 100.00 net, historical COGS = 1 * 35 = 35.00
        {
          id: 'inv-2',
          invoiceNumber: 'INV-002',
          type: 'invoice',
          status: 'partial',
          paymentStatus: 'partial',
          grandTotal: 115,
          paidAmount: 50,
          remainingAmount: 65,
          taxAmount: 15,
          createdAt: new Date(2026, 4, 6, 11, 0, 0),
          items: [{ itemId: 'i2', name: 'Cake', quantity: 1, price: 115, total: 115, purchasePrice: 35 }],
        },
        // Return 1: 57.50 incl. 7.50 VAT => 50.00 net return, historical COGS reversed = 1 * 20 = 20.00
        {
          id: 'ret-1',
          invoiceNumber: 'RET-001',
          type: 'return',
          status: 'completed',
          paymentStatus: 'paid',
          grandTotal: 57.5,
          paidAmount: 57.5,
          remainingAmount: 0,
          taxAmount: 7.5,
          createdAt: new Date(2026, 4, 7, 14, 0, 0),
          items: [{ itemId: 'i1', name: 'Coffee', quantity: 1, price: 57.5, total: 57.5, purchasePrice: 20 }],
        },
        // Excluded: cancelled, draft, unbilled order, soft-deleted
        {
          id: 'inv-cancel',
          invoiceNumber: 'INV-C',
          type: 'invoice',
          status: 'cancelled',
          grandTotal: 500,
          taxAmount: 65,
          createdAt: new Date(2026, 4, 8, 10, 0, 0),
          items: [{ itemId: 'i1', name: 'Coffee', quantity: 5, price: 100, total: 500, purchasePrice: 40 }],
        },
        {
          id: 'inv-draft',
          invoiceNumber: 'INV-D',
          type: 'invoice',
          status: 'draft',
          grandTotal: 300,
          taxAmount: 39,
          createdAt: new Date(2026, 4, 8, 11, 0, 0),
          items: [],
        },
        {
          id: 'inv-order',
          invoiceNumber: 'ORD-1',
          type: 'order',
          status: 'pending',
          grandTotal: 400,
          taxAmount: 52,
          createdAt: new Date(2026, 4, 8, 12, 0, 0),
          items: [],
        },
        {
          id: 'inv-del',
          invoiceNumber: 'INV-DEL',
          type: 'invoice',
          status: 'completed',
          grandTotal: 999,
          taxAmount: 130,
          deletedAt: new Date(2026, 4, 9),
          createdAt: new Date(2026, 4, 8, 13, 0, 0),
          items: [],
        },
      ],
      expenses: [
        { id: 'e1', category: 'Rent', description: 'Shop Rent', amount: 60, date: new Date(2026, 4, 2) },
        { id: 'e2', category: 'Utilities', description: 'Electricity', amount: 25, date: new Date(2026, 4, 3) },
        // Inventory Purchase — MUST be excluded from Operating Expenses to avoid double-counting COGS
        { id: 'e3', category: 'Purchase', description: 'Coffee Beans Restock', amount: 150, date: new Date(2026, 4, 4) },
        { id: 'e4', category: 'Stock Purchase', description: 'Cups & Supplies', amount: 50, date: new Date(2026, 4, 4) },
        // Soft-deleted expense — ignored
        { id: 'e5', category: 'Salary', description: 'Deleted', amount: 500, date: new Date(2026, 4, 4), deletedAt: new Date() },
      ],
    });

    // Separate revenue components
    expect(metrics.grossSales).toBe(345);      // 230 + 115
    expect(metrics.salesReturns).toBe(57.5);   // 57.5
    expect(metrics.totalSales).toBe(287.5);    // 345 - 57.5
    expect(metrics.outputVat).toBe(37.5);      // (30 + 15) - 7.5
    expect(metrics.netSales).toBe(250);        // 345 - 57.5 - 37.5

    // Historical COGS (80 + 35 - 20 = 95, NOT today's 999)
    expect(metrics.totalCOGS).toBe(95);
    expect(metrics.hasMissingHistoricalCosts).toBe(false);

    // Profit waterfall
    expect(metrics.grossProfit).toBe(155);     // 250 - 95
    expect(metrics.totalExpenses).toBe(85);    // 60 + 25 (Purchase & Stock Purchase excluded)
    expect(metrics.excludedInventoryPurchases).toBe(200);
    expect(metrics.excludedInventoryPurchaseCount).toBe(2);
    expect(metrics.netProfit).toBe(70);        // 155 - 85

    // Critical accounting identities
    expect(roundMoney(metrics.grossSales - metrics.salesReturns - metrics.outputVat)).toBe(metrics.netSales);
    expect(roundMoney(metrics.netSales - metrics.totalCOGS)).toBe(metrics.grossProfit);
    expect(roundMoney(metrics.grossProfit - metrics.totalExpenses)).toBe(metrics.netProfit);
    expect(metrics.reconciliation.allReconciled).toBe(true);
    expect(validateBusinessOverviewReconciliation(metrics).allReconciled).toBe(true);

    // Excluded & unpaid tracking
    expect(metrics.excludedCounts).toEqual({ cancelled: 1, draft: 1, order: 1 });
    expect(metrics.unpaidInvoiceCount).toBe(1);
    expect(metrics.unpaidAmount).toBe(65);

    // Current stock valuation clearly flagged as non-historical for past period
    expect(metrics.currentStockValue).toBe(10090); // 10*999 + 5*20
    expect(metrics.isHistoricalPeriod).toBe(true);

    // PDF / Excel export definition consumes exact same numbers
    const doc = buildOverviewReport(metrics, { from: start, to: end, label: 'MAY 2026' });
    const stmt = doc.sections.find(s => s.type === 'statement');
    expect(stmt && stmt.type === 'statement').toBe(true);
    if (stmt && stmt.type === 'statement') {
      const findLine = (label: string) => stmt.statement.lines.find(l => l.label === label)?.values?.[0];
      expect(findLine('Gross sales (incl. VAT)')).toBe(345);
      expect(findLine('Less: Sales returns (incl. VAT)')).toBe(-57.5);
      expect(findLine('Less: Output VAT collected')).toBe(-37.5);
      expect(findLine('Net Sales (excl. VAT)')).toBe(250);
      expect(findLine('Less: Cost of goods sold (historical)')).toBe(-95);
      expect(findLine('Gross Profit')).toBe(155);
      expect(findLine('Total Operating Expenses')).toBe(-85);
      expect(findLine('Net Profit / (Loss)')).toBe(70);
    }
  });

  it('reports missing historical cost records instead of substituting today product purchasePrice', () => {
    const metrics = calculateBusinessOverview({
      range: 'today',
      start: new Date(2026, 4, 10, 0, 0, 0),
      end: new Date(2026, 4, 10, 23, 59, 59),
      now: new Date(2026, 4, 10, 18, 0, 0),
      items: [{ id: 'i1', name: 'Latte', stock: 20, purchasePrice: 12 }],
      invoices: [
        {
          id: 'inv-missing',
          invoiceNumber: 'INV-900',
          type: 'invoice',
          status: 'completed',
          paymentStatus: 'paid',
          grandTotal: 115,
          paidAmount: 115,
          taxAmount: 15,
          createdAt: new Date(2026, 4, 10, 12, 0, 0),
          // No purchasePrice or cost stored on line item!
          items: [{ itemId: 'i1', name: 'Latte', quantity: 2, price: 57.5, total: 115 }],
        },
      ],
      expenses: [],
    });

    // Must NOT invent or borrow today's purchasePrice (12 * 2 = 24)
    expect(metrics.totalCOGS).toBe(0);
    expect(metrics.hasMissingHistoricalCosts).toBe(true);
    expect(metrics.missingCostLineCount).toBe(1);
    expect(metrics.missingCostInvoiceCount).toBe(1);
    expect(metrics.missingCostRecords[0].invoiceNumber).toBe('INV-900');
    expect(metrics.missingCostRecords[0].itemName).toBe('Latte');
    expect(metrics.reconciliation.allReconciled).toBe(true);

    // Export notes must surface the audit warning
    const doc = buildOverviewReport(metrics, { label: 'TODAY' });
    expect(doc.notes?.some(n => n.includes('Audit Warning') && n.includes('1 sold line item'))).toBe(true);
  });

  it('classifies expense categories accurately', () => {
    expect(classifyExpenseCategory('Purchase').classification).toBe('inventory_purchase');
    expect(classifyExpenseCategory('Inventory Purchase').classification).toBe('inventory_purchase');
    expect(classifyExpenseCategory('COGS').classification).toBe('inventory_purchase');
    expect(classifyExpenseCategory('Rent').classification).toBe('operating');
    expect(classifyExpenseCategory('Salary').classification).toBe('operating');
    expect(classifyExpenseCategory('').normalizedCategory).toBe('General');
  });
});
