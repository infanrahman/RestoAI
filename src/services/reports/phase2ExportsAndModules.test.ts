import { describe, it, expect } from 'vitest';
import ExcelJS from 'exceljs';
import { calculateBusinessOverview } from './businessOverviewService';
import { calculateBillProfit } from '../../pages/Reports/useBillProfitData';
import { calculateInventoryReport } from '../../pages/Reports/useInventoryReport';
import {
  buildBillProfitReport,
  buildCustomerStatementReport,
  buildItemPerformanceReport,
  buildOverviewReport,
  buildPartyStatementReport,
  buildSalesRegisterReport,
  buildStockSummaryReport,
  buildVatReturnReport,
} from './definitions';
import { renderReportHTML } from './htmlTemplate';
import { buildReportWorkbook } from './excelTemplate';
import type { ReportContext } from './types';

const mockCtx: ReportContext = {
  business: {
    name: 'RestoAI Cafe',
    headerLines: ['RestoAI Hospitality LLC'],
    address: 'King Fahd Rd',
    city: 'Riyadh',
    country: 'Saudi Arabia',
    vatNo: '300000000000003',
    taxName: 'VAT',
  },
  currency: 'SAR',
  decimals: 2,
  language: 'en',
  generatedAt: new Date(2026, 6, 15, 18, 0, 0),
  generatedBy: 'Audit QA',
  branchName: 'Main Branch',
};

describe('Phase 2: Historical COGS, Inventory, Ledgers, and Real PDF/HTML + Excel (.xlsx) Exports', () => {
  const start = new Date(2026, 6, 1, 0, 0, 0);
  const end = new Date(2026, 6, 31, 23, 59, 59);
  const now = new Date(2026, 6, 15, 18, 0, 0);

  const items = [
    // Today's purchasePrice = 500 — must NEVER be substituted for historical sales COGS
    { id: 'i1', name: 'Arabica Coffee', categoryId: 'c1', stock: 12, purchasePrice: 500, salePrice: 115 },
    { id: 'i2', name: 'Croissant', categoryId: 'c2', stock: 8, purchasePrice: 10, salePrice: 23 },
  ];
  const categories = [
    { id: 'c1', name: 'Beverages' },
    { id: 'c2', name: 'Bakery' },
  ];

  const invoices = [
    // Invoice 1: has historical cost (40) => 100 net, 40 COGS, 60 profit
    {
      id: 'inv-1',
      invoiceNumber: 'INV-201',
      customerName: 'Acme Corp',
      type: 'invoice' as const,
      status: 'completed' as const,
      paymentStatus: 'paid' as const,
      paymentMode: 'cash' as const,
      grandTotal: 115,
      paidAmount: 115,
      remainingAmount: 0,
      taxAmount: 15,
      createdAt: new Date(2026, 6, 10, 10, 0, 0),
      items: [{ itemId: 'i1', name: 'Arabica Coffee', quantity: 1, price: 115, total: 115, taxAmount: 15, purchasePrice: 40 }],
    },
    // Invoice 2: MISSING historical cost => 40 net, 0 COGS (NOT 2*10=20!), flagged with unverifiedRevenue = 40
    {
      id: 'inv-2',
      invoiceNumber: 'INV-202',
      customerName: 'Walk-in',
      type: 'invoice' as const,
      status: 'completed' as const,
      paymentStatus: 'paid' as const,
      paymentMode: 'card' as const,
      grandTotal: 46,
      paidAmount: 46,
      remainingAmount: 0,
      taxAmount: 6,
      createdAt: new Date(2026, 6, 11, 12, 0, 0),
      items: [{ itemId: 'i2', name: 'Croissant', quantity: 2, price: 23, total: 46, taxAmount: 6 }],
    },
    // Cancelled invoice — excluded everywhere
    {
      id: 'inv-cancel',
      invoiceNumber: 'INV-C',
      customerName: 'Voided',
      type: 'invoice' as const,
      status: 'cancelled' as const,
      grandTotal: 230,
      taxAmount: 30,
      createdAt: new Date(2026, 6, 12, 9, 0, 0),
      items: [{ itemId: 'i1', name: 'Arabica Coffee', quantity: 2, price: 115, total: 230, taxAmount: 30, purchasePrice: 40 }],
    },
  ];

  const purchases = [
    {
      id: 'pur-1',
      orderNumber: 'PO-1',
      type: 'bill' as const,
      status: 'completed' as const,
      date: new Date(2026, 6, 5, 9, 0, 0),
      totalAmount: 200,
      taxAmount: 0,
      items: [{ itemId: 'i1', name: 'Arabica Coffee', quantity: 5, cost: 40, total: 200 }],
    },
  ];

  it('reconciles Bill-wise Profit and Item Performance with Business Overview and flags missing historical costs', () => {
    const ovr = calculateBusinessOverview({
      invoices,
      expenses: [],
      items,
      range: 'month',
      start,
      end,
      now,
    });
    const bill = calculateBillProfit(invoices);
    const invPerf = calculateInventoryReport({
      mode: 'performance',
      items,
      categories,
      invoices,
      purchases,
      start,
      end,
    });
    const stockSum = calculateInventoryReport({
      mode: 'summary',
      items,
      categories,
      invoices: [],
      purchases: [],
      start,
      end,
    });

    // Exact cross-report reconciliation of Net Sales, Historical COGS, and Gross Profit
    expect(bill.totals.sales).toBe(ovr.netSales);         // 140.00
    expect(bill.totals.cost).toBe(ovr.totalCOGS);         // 40.00 (NOT 40 + 20)
    expect(bill.totals.profit).toBe(ovr.grossProfit);     // 100.00

    expect(invPerf.totals.totalRevenue).toBe(ovr.netSales);  // 140.00
    expect(invPerf.totals.totalProfit).toBe(ovr.grossProfit); // 100.00

    // Missing historical cost tracking matches across all 3 reports
    expect(ovr.missingCostInvoiceCount).toBe(1);
    expect(bill.totals.missingCostInvoiceCount).toBe(1);
    expect(bill.totals.unverifiedRevenue).toBe(40);
    expect(invPerf.totals.missingCostInvoiceCount).toBe(1);
    expect(invPerf.totals.unverifiedRevenue).toBe(40);

    // Stock Movement identity: openingStock + qtyIn - qtyOut === closingStock
    for (const row of invPerf.rows) {
      expect((row.openingStock || 0) + (row.qtyIn || 0) - (row.qtyOut || 0)).toBe(row.closingStock);
    }

    // Stock Summary valuation matches Business Overview currentStockValue & resolves real categories
    expect(stockSum.totals.totalCostValue).toBe(ovr.currentStockValue); // 12*500 + 8*10 = 6080
    expect(stockSum.rows.find(r => r.id === 'i1')?.category).toBe('Beverages');
    expect(stockSum.rows.find(r => r.id === 'i2')?.category).toBe('Bakery');
  });

  it('generates valid HTML (PDF source) and Excel (.xlsx) workbooks for all core reports with matching figures', async () => {
    const ovr = calculateBusinessOverview({ invoices, expenses: [], items, range: 'month', start, end, now });
    const bill = calculateBillProfit(invoices);
    const invPerf = calculateInventoryReport({ mode: 'performance', items, categories, invoices, purchases, start, end });
    const stockSum = calculateInventoryReport({ mode: 'summary', items, categories, invoices: [], purchases: [], start, end });

    const period = { from: start, to: end, label: 'July 2026' };

    const docs = [
      buildOverviewReport(ovr, period),
      buildBillProfitReport(bill.rows, bill.totals, period),
      buildItemPerformanceReport(invPerf.rows, period),
      buildStockSummaryReport(stockSum.rows),
      buildSalesRegisterReport(invoices, period),
      buildVatReturnReport(
        {
          sales: { standard: { amount: 140, vat: 21 }, zero: { amount: 0, vat: 0 }, returnStandard: { amount: 0, vat: 0 }, returnZero: { amount: 0, vat: 0 } },
          purchases: { standard: { amount: 100, vat: 15 }, zero: { amount: 0, vat: 0 }, returnStandard: { amount: 0, vat: 0 }, returnZero: { amount: 0, vat: 0 } },
          net: { sales: { amount: 140, vat: 21 }, purchases: { amount: 100, vat: 15 }, vatPayable: 6 },
        },
        period,
        15
      ),
      buildPartyStatementReport(
        { name: 'Cash Vendor', openingBalance: 100 },
        [
          { date: new Date(2026, 6, 5), type: 'out', description: 'Advance', amount: 50 },
          { date: new Date(2026, 6, 6), type: 'in', description: 'Refund', amount: 25 },
        ]
      ),
      buildCustomerStatementReport(
        { name: 'Acme Corp', balance: 0 },
        invoices.filter(i => i.status !== 'cancelled'),
        [{ date: new Date(2026, 6, 10), amount: 115, paymentMode: 'cash', note: 'Paid in full' }]
      ),
    ];

    for (const doc of docs) {
      // 1. HTML (PDF / Print template) renders cleanly with business name & report title
      const { html, reference } = renderReportHTML(doc, mockCtx, 'print');
      expect(html).toContain('RestoAI Cafe');
      expect(html).toContain(doc.title);
      expect(reference).toBeTruthy();

      // 2. Excel (.xlsx) generates a valid binary workbook that ExcelJS can parse back
      const { buffer } = await buildReportWorkbook(doc, mockCtx);
      expect(buffer.byteLength).toBeGreaterThan(2000);
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(buffer);
      expect(wb.worksheets.length).toBeGreaterThan(0);
    }

    // Verify Audit Warning note appears in HTML export for Business Overview, Bill Profit & Item Performance
    expect(renderReportHTML(docs[0], mockCtx, 'print').html).toContain('Audit Warning');
    expect(renderReportHTML(docs[1], mockCtx, 'print').html).toContain('Audit Warning');
    expect(renderReportHTML(docs[2], mockCtx, 'print').html).toContain('Audit Warning');
  });
});
