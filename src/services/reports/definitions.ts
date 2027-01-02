/**
 * Report definitions: turn each screen's data into a `ReportDocument`.
 * Keeping these pure (no React) makes them easy to test and reuse.
 */
import { endOfDay, endOfMonth, endOfWeek, endOfYear, startOfDay, startOfMonth, startOfWeek, startOfYear } from 'date-fns';
import type { ReportDocument, StatementLine, Tone } from './types';
import type { DayBookItem, DayBookSummary } from '../../pages/Reports/useDayBookData';
import type { BillProfitRow } from '../../pages/Reports/useBillProfitData';
import type { InventoryRow } from '../../pages/Reports/useInventoryReport';
import type { VatReturnData } from '../../pages/Reports/useVatReturnData';
import type { ProfitAndLossData, BalanceSheetData, TrialBalanceData } from './financialStatementsService';
import type { BusinessOverviewMetrics } from './businessOverviewService';
import type { ZReportData } from './zReportService';
import type { CashierPerformanceReportData } from './cashierPerformanceService';

type TFn = any;

/** Translate with an English fallback, ignoring keys that are returned untranslated. */
const tr = (t: TFn | undefined, key: string, fallback: string) => {
  if (!t) return fallback;
  const v = t(key, fallback);
  return !v || v === key ? fallback : v;
};

export type RangeKey = 'today' | 'week' | 'month' | 'year' | 'daily' | 'weekly' | 'monthly' | 'yearly' | 'custom' | string;

const parsePeriodDate = (str?: string): Date | undefined => {
  if (!str) return undefined;
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str.trim());
  if (dateOnly) {
    return new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]));
  }
  const d = new Date(str);
  return isNaN(d.getTime()) ? undefined : d;
};

/** Mirrors the date-range logic used by the report data hooks (weeks start on Monday). */
export const resolvePeriod = (range: RangeKey, startStr?: string, endStr?: string, label?: string) => {
  const okS = parsePeriodDate(startStr);
  const okE = parsePeriodDate(endStr);
  if (okS && okE) {
    const [from, to] = okS <= okE ? [startOfDay(okS), endOfDay(okE)] : [startOfDay(okE), endOfDay(okS)];
    return { from, to, label };
  }
  if (okS || okE) {
    const single = okS || okE!;
    return { from: startOfDay(single), to: endOfDay(single), label };
  }
  const now = new Date();
  switch (range) {
    case 'week': case 'weekly': return { from: startOfWeek(now, { weekStartsOn: 1 }), to: endOfWeek(now, { weekStartsOn: 1 }), label };
    case 'month': case 'monthly': return { from: startOfMonth(now), to: endOfMonth(now), label };
    case 'year': case 'yearly': return { from: startOfYear(now), to: endOfYear(now), label };
    default: return { from: startOfDay(now), to: endOfDay(now), label };
  }
};

const titleCase = (s: string) => (s || '').replace(/[_-]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase());

// ---------------------------------------------------------------------------
// Day Book
// ---------------------------------------------------------------------------
export const buildDayBookReport = (
  rows: DayBookItem[], summary: DayBookSummary, period: ReportDocument['period'], t?: TFn,
): ReportDocument => {
  const sorted = [...rows].sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
  let running = 0;
  const withBalance = sorted.map(r => { running += (r.moneyIn || 0) - (r.moneyOut || 0); return { ...r, running }; });
  const typeTone = (type: DayBookItem['type']): Tone =>
    type === 'sale' || type === 'receipt' ? 'positive' : type === 'purchase' || type === 'expense' || type === 'payment' || type === 'return' ? 'negative' : 'neutral';

  return {
    title: tr(t, 'reports.day_book_title', 'Day Book'),
    titleAlt: 'دفتر اليومية',
    subtitle: 'Chronological journal of all money-in and money-out transactions',
    code: 'DBK',
    period,
    orientation: 'landscape',
    fileName: 'Day_Book',
    sections: [
      {
        type: 'kpis',
        items: [
          { label: tr(t, 'reports.money_in', 'Total Money In'), value: summary.totalIn, tone: 'positive' },
          { label: tr(t, 'reports.money_out', 'Total Money Out'), value: summary.totalOut, tone: 'negative' },
          { label: tr(t, 'reports.net_balance', 'Net Balance'), value: summary.balance, tone: 'auto' },
          { label: tr(t, 'reports.cash_in_hand', 'Cash in Hand'), value: summary.cashInHand ?? 0 },
        ],
      },
      {
        type: 'table',
        table: {
          title: 'Transactions',
          rows: withBalance,
          columns: [
            { key: 'date', header: 'Date & Time', value: r => r.date, format: 'datetime', width: 1.5 },
            { key: 'type', header: 'Type', value: r => titleCase(r.type), width: 1, badge: r => typeTone(r.type) },
            { key: 'desc', header: 'Description', value: r => r.description, width: 3 },
            { key: 'mode', header: 'Mode', value: r => titleCase(r.mode || '-'), width: 0.9 },
            { key: 'in', header: 'Money In', value: r => r.moneyIn, format: 'currency', total: true, width: 1.2 },
            { key: 'out', header: 'Money Out', value: r => r.moneyOut, format: 'currency', total: true, width: 1.2 },
            { key: 'bal', header: 'Running Balance', value: r => r.running, format: 'currency', colorize: true, width: 1.3 },
          ],
          grandTotalLabel: 'Total for the Period',
        },
      },
      { type: 'highlight', label: 'Net Cash Flow for the Period', caption: 'Total money in less total money out', value: summary.balance, tone: 'auto' },
    ],
    signatures: true,
  };
};

// ---------------------------------------------------------------------------
// Bill-wise Profit
// ---------------------------------------------------------------------------
export const buildBillProfitReport = (
  rows: BillProfitRow[], totals: { sales: number; cost: number; profit: number; missingCostInvoiceCount?: number; missingCostLineCount?: number; unverifiedRevenue?: number }, period: ReportDocument['period'], t?: TFn,
): ReportDocument => {
  const margin = totals.sales ? (totals.profit / totals.sales) * 100 : 0;
  const missingInvoices = totals.missingCostInvoiceCount ?? rows.filter(r => r.hasMissingCost).length;
  const unverified = totals.unverifiedRevenue ?? rows.reduce((s, r) => s + (r.unverifiedNetSales || 0), 0);
  const notes = [
    'Net sales are shown excluding VAT. Cost uses strictly the historical item purchase price recorded on the invoice line.',
  ];
  if (missingInvoices > 0) {
    notes.push(
      `Audit Warning: ${missingInvoices} invoice(s) representing ${unverified.toFixed(2)} in net sales do not have stored historical cost. Today's item price was not substituted.`
    );
  }
  return {
    title: tr(t, 'reports.bill_wise_profit', 'Bill-wise Profit Report'),
    titleAlt: 'تقرير الربح حسب الفاتورة',
    subtitle: 'Net sales (excluding VAT) against historical cost of goods sold, per invoice',
    code: 'BPR',
    period,
    orientation: 'landscape',
    fileName: 'Bill_Profit_Report',
    sections: [
      {
        type: 'kpis',
        items: [
          { label: 'Net Sales (excl. VAT)', value: totals.sales },
          { label: 'Historical COGS', value: totals.cost },
          { label: 'Gross Profit', value: totals.profit, tone: 'auto' },
          { label: 'Overall Margin', value: margin, format: 'percent', tone: 'auto', hint: `${rows.length} invoices` },
        ],
      },
      {
        type: 'table',
        table: {
          rows: [...rows].sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime()),
          columns: [
            { key: 'date', header: 'Date', value: r => r.date, format: 'datetime', width: 1.5 },
            { key: 'inv', header: 'Invoice No.', value: r => r.hasMissingCost ? `${r.invoiceNumber} *` : r.invoiceNumber, width: 1.3 },
            { key: 'cust', header: 'Customer', value: r => r.customerName || 'Walk-in Customer', width: 2 },
            { key: 'items', header: 'Items', value: r => r.itemCount, format: 'integer', align: 'center', width: 0.6 },
            { key: 'sales', header: 'Net Sales', value: r => r.netSales, format: 'currency', total: true, width: 1.2 },
            { key: 'cost', header: 'Cost', value: r => r.costAmount, format: 'currency', total: true, width: 1.2 },
            { key: 'profit', header: 'Profit', value: r => r.profit, format: 'currency', total: true, colorize: true, width: 1.2 },
            { key: 'margin', header: 'Margin', value: r => r.marginPercent, format: 'percent', width: 0.8 },
          ],
        },
      },
    ],
    notes,
    signatures: true,
  };
};

// ---------------------------------------------------------------------------
// Inventory: Stock Summary (valuation) & Item Performance (movement)
// ---------------------------------------------------------------------------
export const buildStockSummaryReport = (rows: InventoryRow[], t?: TFn): ReportDocument => {
  const totalCost = rows.reduce((s, r) => s + (r.totalCostValue || 0), 0);
  const totalRetail = rows.reduce((s, r) => s + (r.totalRetailValue || 0), 0);
  const lowOrOut = rows.filter(r => (r.currentStock || 0) <= 0).length;
  return {
    title: tr(t, 'reports.stock_summary', 'Stock Summary & Valuation'),
    titleAlt: 'ملخص وتقييم المخزون',
    subtitle: 'Closing stock quantities valued at cost and at retail price, grouped by category',
    code: 'STK',
    period: { to: new Date(), label: 'As of today' },
    meta: [{ label: 'Valuation Basis', value: 'Cost price (purchase) & sale price' }],
    orientation: 'portrait',
    fileName: 'Stock_Summary',
    sections: [
      {
        type: 'kpis',
        items: [
          { label: 'Total Items', value: rows.length, format: 'integer' },
          { label: 'Stock Value (Cost)', value: totalCost },
          { label: 'Stock Value (Retail)', value: totalRetail },
          { label: 'Potential Margin', value: totalRetail - totalCost, tone: 'auto', hint: `${lowOrOut} item(s) out of stock` },
        ],
      },
      {
        type: 'table',
        table: {
          rows: [...rows].sort((a, b) => (a.category || '').localeCompare(b.category || '') || a.name.localeCompare(b.name)),
          groupBy: r => r.category || 'Uncategorized',
          columns: [
            { key: 'name', header: 'Item', value: r => r.name, width: 3 },
            { key: 'qty', header: 'Qty', value: r => r.currentStock, format: 'quantity', total: true, colorize: false, width: 0.8 },
            { key: 'cp', header: 'Cost Price', value: r => r.costPrice, format: 'currency', width: 1 },
            { key: 'sp', header: 'Sale Price', value: r => r.salePrice, format: 'currency', width: 1 },
            { key: 'cv', header: 'Value at Cost', value: r => r.totalCostValue, format: 'currency', total: true, width: 1.2 },
            { key: 'rv', header: 'Value at Retail', value: r => r.totalRetailValue, format: 'currency', total: true, width: 1.2 },
          ],
          grandTotalLabel: 'Total Stock Value',
        },
      },
    ],
    signatures: ['Store Keeper', 'Checked By', 'Approved By'],
  };
};

export const buildItemPerformanceReport = (rows: InventoryRow[], period: ReportDocument['period'], t?: TFn): ReportDocument => {
  const rev = rows.reduce((s, r) => s + (r.revenue || 0), 0);
  const cost = rows.reduce((s, r) => s + (r.costOfSales || 0), 0);
  const profit = rows.reduce((s, r) => s + (r.profit || 0), 0);
  const missingItems = rows.filter(r => r.hasMissingCost);
  const unverified = missingItems.reduce((s, r) => s + (r.unverifiedRevenue || 0), 0);
  const notes: string[] = [
    'Cost of Sales uses strictly the historical purchase cost stored on invoice line items.',
  ];
  if (missingItems.length > 0) {
    notes.push(
      `Audit Warning: ${missingItems.length} item(s) representing ${unverified.toFixed(2)} in net sales had line items without stored historical cost. Today's item price was not substituted.`
    );
  }
  return {
    title: tr(t, 'reports.item_performance', 'Item Performance & Stock Movement'),
    titleAlt: 'أداء الأصناف وحركة المخزون',
    subtitle: 'Opening stock, inward & outward movement, closing stock and profitability per item',
    code: 'IPR',
    period,
    orientation: 'landscape',
    fileName: 'Item_Performance',
    sections: [
      {
        type: 'kpis',
        items: [
          { label: 'Revenue', value: rev },
          { label: 'Historical Cost of Sales', value: cost },
          { label: 'Gross Profit', value: profit, tone: 'auto' },
          { label: 'Margin', value: rev ? (profit / rev) * 100 : 0, format: 'percent', tone: 'auto' },
        ],
      },
      {
        type: 'table',
        table: {
          rows: [...rows].sort((a, b) => (b.revenue || 0) - (a.revenue || 0)),
          columns: [
            { key: 'name', header: 'Item', value: r => r.hasMissingCost ? `${r.name} *` : r.name, width: 2.6 },
            { key: 'cat', header: 'Category', value: r => r.category || '-', width: 1.2 },
            { key: 'open', header: 'Opening', value: r => r.openingStock, format: 'quantity', width: 0.8 },
            { key: 'in', header: 'Qty In', value: r => r.qtyIn, format: 'quantity', total: true, width: 0.8 },
            { key: 'out', header: 'Qty Out', value: r => r.qtyOut, format: 'quantity', total: true, width: 0.8 },
            { key: 'close', header: 'Closing', value: r => r.closingStock, format: 'quantity', width: 0.8 },
            { key: 'rev', header: 'Revenue', value: r => r.revenue, format: 'currency', total: true, width: 1.1 },
            { key: 'cos', header: 'Cost of Sales', value: r => r.costOfSales, format: 'currency', total: true, width: 1.1 },
            { key: 'profit', header: 'Profit', value: r => r.profit, format: 'currency', total: true, colorize: true, width: 1.1 },
            { key: 'margin', header: 'Margin', value: r => (r.revenue ? ((r.profit || 0) / r.revenue) * 100 : 0), format: 'percent', width: 0.7 },
          ],
        },
      },
    ],
    notes,
    signatures: true,
  };
};

// ---------------------------------------------------------------------------
// VAT Return
// ---------------------------------------------------------------------------
export const buildVatReturnReport = (data: VatReturnData, period: ReportDocument['period'], vatRate?: number, t?: TFn): ReportDocument => {
  const lines: StatementLine[] = [
    { kind: 'header', label: 'VAT on Sales (Output Tax)  ·  ضريبة المخرجات' },
    { ref: '1', label: 'Standard rated sales', values: [data.sales.standard.amount, data.sales.standard.vat] },
    { ref: '2', label: 'Standard rated sales returns', values: [-data.sales.returnStandard.amount, -data.sales.returnStandard.vat] },
    { ref: '3', label: 'Zero rated sales', values: [data.sales.zero.amount, 0] },
    { ref: '4', label: 'Zero rated sales returns', values: [-data.sales.returnZero.amount, 0] },
    { kind: 'subtotal', label: 'Total sales', values: [data.net.sales.amount, data.net.sales.vat] },
    { kind: 'spacer', label: '' },
    { kind: 'header', label: 'VAT on Purchases (Input Tax)  ·  ضريبة المدخلات' },
    { ref: '5', label: 'Standard rated purchases', values: [data.purchases.standard.amount, data.purchases.standard.vat] },
    { ref: '6', label: 'Standard rated purchase returns', values: [-data.purchases.returnStandard.amount, -data.purchases.returnStandard.vat] },
    { ref: '7', label: 'Zero rated purchases', values: [data.purchases.zero.amount, 0] },
    { kind: 'subtotal', label: 'Total purchases', values: [data.net.purchases.amount, data.net.purchases.vat] },
    { kind: 'spacer', label: '' },
    { kind: 'total', label: 'Net VAT due (Output VAT − Input VAT)', values: [null, data.net.vatPayable], tone: 'auto' },
  ];
  const payable = data.net.vatPayable;
  return {
    title: tr(t, 'reports.vat_return_title', 'VAT Return Report'),
    titleAlt: 'تقرير الإقرار الضريبي',
    subtitle: 'Summary of output and input VAT for the tax period',
    code: 'VAT',
    period,
    meta: vatRate != null ? [{ label: 'Standard VAT Rate', value: `${vatRate}%` }] : undefined,
    orientation: 'portrait',
    fileName: 'VAT_Return',
    sections: [
      {
        type: 'kpis',
        items: [
          { label: 'Output VAT (Sales)', value: data.net.sales.vat },
          { label: 'Input VAT (Purchases)', value: data.net.purchases.vat },
          { label: payable >= 0 ? 'Net VAT Payable' : 'Net VAT Refundable', value: payable, tone: payable >= 0 ? 'negative' : 'positive' },
        ],
      },
      { type: 'statement', statement: { title: 'VAT Return Summary', valueHeaders: ['Amount (excl. VAT)', 'VAT Amount'], lines } },
      {
        type: 'highlight',
        label: payable >= 0 ? 'Net VAT Payable to Authority' : 'Net VAT Refundable / Carried Forward',
        caption: 'المبلغ المستحق / القابل للاسترداد',
        value: payable,
        tone: payable >= 0 ? 'negative' : 'positive',
      },
    ],
    notes: [
      'Figures are prepared from invoices and purchase bills recorded in the system for the selected period.',
      'Please reconcile with your books of account before filing the return with the tax authority.',
    ],
    signatures: true,
  };
};

// ---------------------------------------------------------------------------
// Business Overview (summary P&L — powered by businessOverviewService)
// ---------------------------------------------------------------------------
export const buildOverviewReport = (
  d: Pick<
    BusinessOverviewMetrics,
    | 'grossSales'
    | 'salesReturns'
    | 'totalSales'
    | 'outputVat'
    | 'netSales'
    | 'totalCOGS'
    | 'grossProfit'
    | 'grossMarginPct'
    | 'totalExpenses'
    | 'expensesByCategory'
    | 'excludedInventoryPurchases'
    | 'excludedInventoryPurchaseCount'
    | 'netProfit'
    | 'netMarginPct'
    | 'currentStockValue'
    | 'isHistoricalPeriod'
    | 'salesCount'
    | 'returnCount'
    | 'unpaidInvoiceCount'
    | 'unpaidAmount'
    | 'hasMissingHistoricalCosts'
    | 'missingCostLineCount'
    | 'missingCostInvoiceCount'
    | 'salesByDate'
    | 'trendGranularity'
  >,
  period: ReportDocument['period'], t?: TFn,
): ReportDocument => {
  const pctOfSales = (v: number) => (d.totalSales ? (v / d.totalSales) * 100 : 0);

  const expenseLines: StatementLine[] = d.expensesByCategory.length
    ? [
        ...d.expensesByCategory.map(
          cat => ({ label: cat.category, indent: 1 as const, values: [-cat.amount] })
        ),
        { kind: 'subtotal', label: 'Total Operating Expenses', values: [-d.totalExpenses] },
      ]
    : [{ label: 'Total operating expenses', indent: 1 as const, values: [-d.totalExpenses] }];

  const statementLines: StatementLine[] = [
    { kind: 'header', label: 'Revenue' },
    { label: 'Gross sales (incl. VAT)', indent: 1, values: [d.grossSales] },
    { label: 'Less: Sales returns (incl. VAT)', indent: 1, values: [-d.salesReturns] },
    { label: 'Less: Output VAT collected', indent: 1, values: [-d.outputVat] },
    { kind: 'subtotal', label: 'Net Sales (excl. VAT)', values: [d.netSales] },
    { label: 'Less: Cost of goods sold (historical)', indent: 1, values: [-d.totalCOGS] },
    { kind: 'subtotal', label: 'Gross Profit', values: [d.grossProfit], tone: 'auto' },
    { kind: 'spacer', label: '' },
    { kind: 'header', label: 'Operating Expenses' },
    ...expenseLines,
    { kind: 'spacer', label: '' },
    { kind: 'total', label: 'Net Profit / (Loss)', values: [d.netProfit], tone: 'auto' },
  ];

  const notes: string[] = [
    'Reconciliation: Net Sales = Gross Sales − Sales Returns − Output VAT; Gross Profit = Net Sales − Historical COGS; Net Profit = Gross Profit − Operating Expenses.',
    d.isHistoricalPeriod
      ? 'Stock Value reflects current on-hand inventory at purchase cost as of today, not historical closing stock for the selected past period.'
      : 'Stock Value reflects current on-hand inventory valued at purchase cost as of report generation.',
  ];

  if (d.hasMissingHistoricalCosts) {
    notes.push(
      `Audit Warning: ${d.missingCostLineCount} sold line item(s) across ${d.missingCostInvoiceCount} invoice(s) do not have a stored historical cost. Missing costs were not invented or replaced with today's price; Gross Profit and Net Profit exclude those missing costs.`
    );
  }
  if (d.excludedInventoryPurchaseCount > 0) {
    notes.push(
      `${d.excludedInventoryPurchaseCount} inventory/purchase expense entry(ies) totaling ${d.excludedInventoryPurchases.toFixed(2)} were excluded from Operating Expenses to avoid double-counting with COGS.`
    );
  }
  if (d.unpaidInvoiceCount > 0) {
    notes.push(
      `Accrual Basis: Net Sales includes ${d.unpaidInvoiceCount} unpaid/partial issued invoice(s) with ${d.unpaidAmount.toFixed(2)} remaining receivable.`
    );
  }

  return {
    title: tr(t, 'reports.overview_title', 'Business Overview'),
    titleAlt: 'نظرة عامة على الأعمال',
    subtitle: 'Reconciled summary profit & loss and sales trend',
    code: 'OVR',
    period,
    orientation: 'portrait',
    fileName: 'Business_Overview',
    sections: [
      {
        type: 'kpis',
        items: [
          {
            label: 'Net Sales (excl. VAT)',
            value: d.netSales,
            hint: `${d.salesCount} sales${d.returnCount ? ` · ${d.returnCount} returns` : ''}`,
          },
          { label: 'Gross Profit', value: d.grossProfit, tone: 'auto', hint: `Margin ${d.grossMarginPct.toFixed(1)}%` },
          { label: 'Net Profit', value: d.netProfit, tone: 'auto', hint: `Margin ${d.netMarginPct.toFixed(1)}%` },
          {
            label: 'Current Stock Value',
            value: d.currentStockValue,
            hint: d.isHistoricalPeriod ? 'As of today (not historical)' : 'On-hand at cost',
          },
        ],
      },
      {
        type: 'statement',
        statement: {
          title: 'Summary Profit & Loss Statement',
          valueHeaders: ['Amount'],
          lines: statementLines,
        },
      },
      ...(d.salesByDate.length ? [{
        type: 'table' as const,
        table: {
          title: d.trendGranularity === 'monthly' ? 'Monthly Sales Trend' : 'Daily Sales Trend',
          rows: d.salesByDate,
          columns: [
            { key: 'date', header: d.trendGranularity === 'monthly' ? 'Month' : 'Date', value: (r: { date: string }) => r.date, width: 2 },
            { key: 'amt', header: 'Sales (incl. VAT)', value: (r: { amount: number }) => r.amount, format: 'currency' as const, total: true, width: 1.5 },
            { key: 'share', header: 'Share of Period', value: (r: { amount: number }) => pctOfSales(r.amount), format: 'percent' as const, width: 1 },
          ],
        },
      }] : []),
    ],
    notes,
    signatures: true,
  };
};

// ---------------------------------------------------------------------------
// Party Statement (Cash Book ledger)
// Balance convention matches the app: Balance = Opening + Gave (out) − Got (in);
// positive = receivable ("You will get"), negative = payable ("You will give").
// ---------------------------------------------------------------------------
export const buildPartyStatementReport = (
  party: { name: string; phone?: string; type?: string; openingBalance?: number },
  entries: { date: Date | string; type: 'in' | 'out'; description?: string; amount: number; category?: string }[],
): ReportDocument => {
  const opening = Number(party.openingBalance || 0);
  const sorted = [...entries].sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
  let bal = opening;
  type Row = { date: Date | string | null; description: string; dr: number; cr: number; bal: number };
  const rows: Row[] = [];
  if (opening !== 0) rows.push({ date: sorted[0]?.date ?? null, description: 'Opening Balance b/f', dr: opening > 0 ? opening : 0, cr: opening < 0 ? -opening : 0, bal: opening });
  for (const e of sorted) {
    const dr = e.type === 'out' ? e.amount : 0;
    const cr = e.type === 'in' ? e.amount : 0;
    bal += dr - cr;
    rows.push({ date: e.date, description: e.description || (e.type === 'in' ? 'Amount received' : 'Amount paid'), dr, cr, bal });
  }
  const gave = sorted.filter(e => e.type === 'out').reduce((s, e) => s + e.amount, 0);
  const got = sorted.filter(e => e.type === 'in').reduce((s, e) => s + e.amount, 0);
  const closing = opening + gave - got;
  const drcr = (v: number) => (v > 0 ? 'Dr' : v < 0 ? 'Cr' : '');
  const from = sorted[0]?.date;
  const to = sorted[sorted.length - 1]?.date;

  return {
    title: 'Statement of Account',
    titleAlt: 'كشف حساب',
    subtitle: party.name,
    code: 'SOA',
    period: from ? { from, to } : undefined,
    meta: [
      { label: 'Party', value: party.name },
      ...(party.phone ? [{ label: 'Phone', value: party.phone }] : []),
      ...(party.type ? [{ label: 'Party Type', value: titleCase(party.type) }] : []),
    ],
    orientation: 'portrait',
    fileName: `Statement_${party.name}`,
    sections: [
      {
        type: 'kpis',
        items: [
          { label: 'Opening Balance', value: opening, hint: opening > 0 ? 'Receivable' : opening < 0 ? 'Payable' : undefined },
          { label: 'Total Debit (You Gave)', value: gave },
          { label: 'Total Credit (You Got)', value: got },
          { label: 'Closing Balance', value: closing, tone: closing > 0 ? 'positive' : closing < 0 ? 'negative' : 'neutral', hint: closing > 0 ? 'You will get' : closing < 0 ? 'You will give' : 'Settled' },
        ],
      },
      {
        type: 'table',
        table: {
          rows,
          columns: [
            { key: 'date', header: 'Date', value: r => r.date, format: 'datetime', width: 1.4 },
            { key: 'desc', header: 'Particulars', value: r => r.description, width: 2.6 },
            { key: 'dr', header: 'Debit', value: r => r.dr, format: 'currency', total: true, width: 1.1 },
            { key: 'cr', header: 'Credit', value: r => r.cr, format: 'currency', total: true, width: 1.1 },
            { key: 'bal', header: 'Balance', value: r => Math.abs(r.bal), format: 'currency', width: 1.1 },
            { key: 'drcr', header: 'Dr/Cr', value: r => drcr(r.bal), align: 'center', width: 0.5 },
          ],
          grandTotalLabel: 'Totals',
        },
      },
      {
        type: 'highlight',
        label: `Closing Balance ${drcr(closing) ? `(${drcr(closing)})` : ''}`.trim(),
        caption: closing > 0 ? 'Amount receivable from party — You will get' : closing < 0 ? 'Amount payable to party — You will give' : 'Account settled',
        value: Math.abs(closing),
        tone: closing > 0 ? 'positive' : closing < 0 ? 'negative' : 'neutral',
      },
    ],
    notes: ['Please report any discrepancy within 15 days of receiving this statement; otherwise it will be considered correct.'],
    signatures: ['Prepared By', 'Authorised Signatory'],
  };
};

// ---------------------------------------------------------------------------
// Customer Statement (invoices + payments ledger)
// ---------------------------------------------------------------------------
export const buildCustomerStatementReport = (
  customer: any,
  invoices: any[],
  payments: any[],
): ReportDocument => {
  const sign = (inv: any) => (inv.type === 'return' ? -1 : 1);
  type Row = { date: Date | string; particulars: string; debit: number; credit: number; balance: number; kind: 'invoice' | 'payment' };
  const events: { date: Date | string; particulars: string; debit: number; credit: number; kind: 'invoice' | 'payment' }[] = [];
  for (const inv of invoices) {
    events.push({
      date: inv.createdAt,
      particulars: `Invoice #${inv.invoiceNumber || '-'}${inv.type === 'return' ? ' (Return)' : ''}`,
      debit: sign(inv) * (inv.grandTotal || 0),
      credit: sign(inv) * (inv.paidAmount || 0),
      kind: 'invoice',
    });
  }
  for (const p of payments) {
    events.push({
      date: p.date,
      particulars: `Payment received${p.paymentMode ? ` (${titleCase(p.paymentMode)})` : ''}${p.note ? ` - ${p.note}` : ''}`,
      debit: 0,
      credit: p.amount || 0,
      kind: 'payment',
    });
  }
  events.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
  let bal = 0;
  const rows: Row[] = events.map(e => {
    bal += e.debit - e.credit;
    return { ...e, balance: bal };
  });
  const totalInvoiced = invoices.reduce((s, i) => s + sign(i) * (i.grandTotal || 0), 0);
  const totalPaid = payments.reduce((s, p) => s + (p.amount || 0), 0) + invoices.reduce((s, i) => s + sign(i) * (i.paidAmount || 0), 0);
  const outstanding = Number(customer.balance || 0);
  const from = rows[0]?.date;
  const to = rows[rows.length - 1]?.date;
  const tier = customer.vipTier ? titleCase(customer.vipTier) : '';

  return {
    title: 'Customer Statement of Account',
    titleAlt: 'كشف حساب عميل',
    subtitle: customer.name,
    code: 'CSA',
    period: from ? { from, to } : undefined,
    meta: [
      { label: 'Customer', value: customer.name },
      ...(customer.phone ? [{ label: 'Phone', value: customer.phone }] : []),
      ...(customer.email ? [{ label: 'Email', value: customer.email }] : []),
      ...(customer.vatNumber ? [{ label: 'VAT No.', value: customer.vatNumber }] : []),
      ...(tier ? [{ label: 'Tier', value: tier }] : []),
    ],
    orientation: 'portrait',
    fileName: `Statement_${customer.name || 'Customer'}`,
    sections: [
      {
        type: 'kpis',
        items: [
          { label: 'Total Invoiced', value: totalInvoiced },
          { label: 'Total Paid', value: totalPaid },
          { label: 'Current Balance', value: outstanding, tone: outstanding > 0 ? 'negative' : 'positive' },
          { label: 'Credit Limit', value: Number(customer.creditLimit || 0) },
        ],
      },
      {
        type: 'table',
        table: {
          rows,
          columns: [
            { key: 'date', header: 'Date', value: r => r.date, format: 'datetime', width: 1.4 },
            { key: 'part', header: 'Particulars', value: r => r.particulars, width: 2.8 },
            { key: 'debit', header: 'Debit (Invoiced)', value: r => r.debit, format: 'currency', total: true, width: 1.2 },
            { key: 'credit', header: 'Credit (Paid)', value: r => r.credit, format: 'currency', total: true, width: 1.2 },
            { key: 'bal', header: 'Balance', value: r => Math.abs(r.balance), format: 'currency', width: 1.2 },
            { key: 'drcr', header: 'Dr/Cr', value: r => (r.balance > 0 ? 'Dr' : r.balance < 0 ? 'Cr' : ''), align: 'center', width: 0.5 },
          ],
          grandTotalLabel: 'Totals',
          emptyText: 'No invoices or payments found for this customer.',
        },
      },
      {
        type: 'highlight',
        label: 'Balance Due',
        caption: outstanding > 0 ? 'Amount to be collected from customer' : outstanding < 0 ? 'Advance / credit with customer' : 'Account settled',
        value: Math.abs(outstanding),
        tone: outstanding > 0 ? 'negative' : 'positive',
      },
    ],
    notes: ['Please report any discrepancy within 15 days of receiving this statement; otherwise it will be considered correct.'],
    signatures: ['Prepared By', 'Authorised Signatory'],
  };
};

// ---------------------------------------------------------------------------
// Sales History (register)
// ---------------------------------------------------------------------------
export const buildSalesRegisterReport = (invoices: any[], period: ReportDocument['period'], filtersLabel?: string): ReportDocument => {
  const validInvoices = invoices.filter(
    i => !i.deletedAt && i.status !== 'cancelled' && i.status !== 'draft' && i.type !== 'order'
  );
  const sign = (inv: any) => (inv.type === 'return' ? -1 : 1);
  const salesOnly = validInvoices.filter(i => i.type !== 'return');
  const returns = validInvoices.filter(i => i.type === 'return');
  const grossSalesInclVat = Math.round(salesOnly.reduce((s, i) => s + (i.grandTotal || 0), 0) * 100) / 100;
  const returnsInclVat = Math.round(returns.reduce((s, i) => s + (i.grandTotal || 0), 0) * 100) / 100;
  const totalInclVat = Math.round((grossSalesInclVat - returnsInclVat) * 100) / 100;
  const vat = Math.round(validInvoices.reduce((s, i) => s + sign(i) * (i.taxAmount ?? i.totalTax ?? i.vatAmount ?? 0), 0) * 100) / 100;
  const netExclVat = Math.round((totalInclVat - vat) * 100) / 100;
  return {
    title: 'Sales Register',
    titleAlt: 'سجل المبيعات',
    subtitle: 'Invoice-wise listing of sales and returns',
    code: 'SLR',
    period,
    meta: filtersLabel ? [{ label: 'Filters', value: filtersLabel }] : undefined,
    orientation: 'landscape',
    fileName: 'Sales_Register',
    sections: [
      {
        type: 'kpis',
        items: [
          { label: 'Gross Sales (incl. VAT)', value: grossSalesInclVat, hint: `${salesOnly.length} sales${returns.length ? ` · ${returns.length} ret (-${returnsInclVat.toFixed(2)})` : ''}` },
          { label: 'Output VAT', value: vat },
          { label: 'Net Sales (excl. VAT)', value: netExclVat, tone: 'auto' },
          { label: 'Total Sales (incl. VAT)', value: totalInclVat, tone: 'auto' },
        ],
      },
      {
        type: 'table',
        table: {
          rows: [...validInvoices].sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()),
          columns: [
            { key: 'date', header: 'Date', value: i => i.createdAt, format: 'datetime', width: 1.4 },
            { key: 'no', header: 'Invoice No.', value: i => i.invoiceNumber, width: 1.2 },
            { key: 'cust', header: 'Customer', value: i => i.customerName || 'Walk-in Customer', width: 2 },
            { key: 'type', header: 'Type', value: i => (i.type === 'return' ? 'Return' : 'Sale'), badge: i => (i.type === 'return' ? 'negative' : 'positive'), width: 0.8 },
            { key: 'pay', header: 'Payment', value: i => titleCase(i.paymentMode || '-'), width: 0.9 },
            { key: 'status', header: 'Status', value: i => titleCase(i.paymentStatus || 'paid'), width: 0.9 },
            { key: 'vat', header: 'VAT', value: i => sign(i) * (i.taxAmount ?? i.totalTax ?? i.vatAmount ?? 0), format: 'currency', total: true, width: 1 },
            { key: 'total', header: 'Total', value: i => sign(i) * (i.grandTotal || 0), format: 'currency', total: true, colorize: true, width: 1.2 },
          ],
        },
      },
    ],
    notes: ['Sales returns are shown as negative amounts and are deducted from the totals.'],
    signatures: true,
  };
};

// ---------------------------------------------------------------------------
// Profit & Loss (Income Statement)
// ---------------------------------------------------------------------------
export const buildProfitAndLossReport = (
  pnl: ProfitAndLossData,
  period: ReportDocument['period'],
  t?: TFn,
): ReportDocument => {
  const expenseLines: StatementLine[] = pnl.expensesByCategory.length > 0
    ? pnl.expensesByCategory.map(exp => ({
        label: exp.category || 'General & Admin',
        indent: 1 as const,
        values: [exp.amount],
      }))
    : [{ label: 'No operating expenses recorded', indent: 1 as const, values: [0] }];

  const lines: StatementLine[] = [
    { kind: 'header', label: '1. Operating Revenue  ·  الإيرادات والمبيعات' },
    { label: 'Gross Sales Revenue', indent: 1, values: [pnl.grossSales] },
    { label: 'Less: Sales Returns & Refunds', indent: 1, values: [-pnl.salesReturns], tone: pnl.salesReturns > 0 ? 'negative' : 'neutral' },
    { label: 'Less: Discounts Allowed', indent: 1, values: [-pnl.discountsAllowed], tone: pnl.discountsAllowed > 0 ? 'negative' : 'neutral' },
    { kind: 'subtotal', label: 'Net Sales Revenue', values: [pnl.netSales] },
    { kind: 'spacer', label: '' },

    { kind: 'header', label: '2. Cost of Goods Sold  ·  تكلفة المبيعات' },
    { label: 'Cost of Goods Sold (COGS)', indent: 1, values: [pnl.cogs] },
    { kind: 'subtotal', label: `Gross Profit (${pnl.grossProfitMargin.toFixed(1)}% margin)`, values: [pnl.grossProfit], tone: pnl.grossProfit >= 0 ? 'positive' : 'negative' },
    { kind: 'spacer', label: '' },

    { kind: 'header', label: '3. Operating Expenses  ·  المصروفات التشغيلية' },
    ...expenseLines,
    { kind: 'subtotal', label: 'Total Operating Expenses', values: [pnl.totalOperatingExpenses], tone: 'negative' },
    { kind: 'spacer', label: '' },

    { kind: 'subtotal', label: 'Operating Income (EBIT)', values: [pnl.operatingIncome], tone: pnl.operatingIncome >= 0 ? 'positive' : 'negative' },
  ];

  if (pnl.otherIncome > 0 || pnl.otherExpenses > 0) {
    lines.push(
      { kind: 'spacer', label: '' },
      { kind: 'header', label: '4. Other Income & Expenses  ·  إيرادات ومصروفات أخرى' },
      { label: 'Other Income', indent: 1, values: [pnl.otherIncome] },
      { label: 'Other Expenses', indent: 1, values: [-pnl.otherExpenses], tone: 'negative' },
    );
  }

  lines.push(
    { kind: 'spacer', label: '' },
    {
      kind: 'total',
      label: `Net Profit / (Loss) (${pnl.netProfitMargin.toFixed(1)}% net margin)`,
      values: [pnl.netProfit],
      tone: pnl.netProfit >= 0 ? 'positive' : 'negative',
    },
  );

  return {
    title: tr(t, 'reports.profit_loss_title', 'Profit & Loss Statement'),
    titleAlt: 'قائمة الدخل والأرباح والخسائر',
    subtitle: 'Comprehensive financial statement of revenues, costs, and net operating income',
    code: 'PNL',
    period,
    orientation: 'portrait',
    fileName: 'Profit_and_Loss',
    sections: [
      {
        type: 'kpis',
        items: [
          { label: 'Net Sales', value: pnl.netSales },
          { label: 'Gross Profit', value: pnl.grossProfit, tone: pnl.grossProfit >= 0 ? 'positive' : 'negative', hint: `${pnl.grossProfitMargin.toFixed(1)}% margin` },
          { label: 'Total Expenses', value: pnl.totalOperatingExpenses, tone: 'negative' },
          { label: 'Net Profit', value: pnl.netProfit, tone: pnl.netProfit >= 0 ? 'positive' : 'negative', hint: `${pnl.netProfitMargin.toFixed(1)}% net margin` },
        ],
      },
      {
        type: 'statement',
        statement: {
          title: 'Income Statement Breakdown',
          valueHeaders: ['Amount'],
          lines,
        },
      },
      {
        type: 'highlight',
        label: pnl.netProfit >= 0 ? 'Net Operating Profit' : 'Net Operating Loss',
        value: pnl.netProfit,
        tone: pnl.netProfit >= 0 ? 'positive' : 'negative',
        caption: `Net margin is ${pnl.netProfitMargin.toFixed(1)}% of net sales revenue`,
      },
    ],
    notes: [
      'COGS is computed from actual item cost prices at transaction time.',
      'Operating expenses include all categorized business expenses recorded in the period.',
    ],
    signatures: ['Prepared By (Accountant)', 'Reviewed & Approved (Management)'],
  };
};

// ---------------------------------------------------------------------------
// Balance Sheet
// ---------------------------------------------------------------------------
export const buildBalanceSheetReport = (
  bs: BalanceSheetData,
  t?: TFn,
): ReportDocument => {
  const lines: StatementLine[] = [
    { kind: 'header', label: '1. Assets  ·  الأصول' },
    { label: 'Cash in Hand (Drawers & Vault)', indent: 1, values: [bs.assets.cashInHand] },
    { label: 'Bank & Card Clearing Accounts', indent: 1, values: [bs.assets.bankAndTransit] },
    { label: 'Accounts Receivable (Customers Owe)', indent: 1, values: [bs.assets.accountsReceivable] },
    { label: 'Inventory at Cost Valuation', indent: 1, values: [bs.assets.inventoryAtCost] },
    { kind: 'subtotal', label: 'Total Current Assets', values: [bs.assets.totalCurrentAssets] },
    { label: 'Fixed Assets (Store & POS Equipment)', indent: 1, values: [bs.assets.fixedAssets] },
    { kind: 'total', label: 'TOTAL ASSETS', values: [bs.assets.totalAssets] },
    { kind: 'spacer', label: '' },

    { kind: 'header', label: '2. Liabilities  ·  الالتزامات والخصوم' },
    { label: 'Accounts Payable (Supplier Dues)', indent: 1, values: [bs.liabilities.accountsPayable] },
    { label: 'VAT Output Tax Payable', indent: 1, values: [bs.liabilities.vatPayable] },
    { label: 'Customer Advances & Deposits', indent: 1, values: [bs.liabilities.customerAdvance] },
    { kind: 'total', label: 'TOTAL LIABILITIES', values: [bs.liabilities.totalLiabilities] },
    { kind: 'spacer', label: '' },

    { kind: 'header', label: '3. Equity  ·  حقوق الملكية' },
    { label: 'Retained Earnings / Prior Equity', indent: 1, values: [bs.equity.retainedEarnings] },
    { label: 'Current Period Net Earnings', indent: 1, values: [bs.equity.currentPeriodNetProfit], tone: bs.equity.currentPeriodNetProfit >= 0 ? 'positive' : 'negative' },
    { kind: 'total', label: 'TOTAL EQUITY', values: [bs.equity.totalEquity] },
    { kind: 'spacer', label: '' },

    {
      kind: 'total',
      label: 'TOTAL LIABILITIES & EQUITY',
      values: [bs.totalLiabilitiesAndEquity],
      tone: bs.isBalanced ? 'positive' : 'negative',
    },
  ];

  return {
    title: tr(t, 'reports.balance_sheet_title', 'Balance Sheet Statement'),
    titleAlt: 'الميزانية العمومية والمركز المالي',
    subtitle: `Statement of Financial Position as of ${new Date(bs.asOfDate).toLocaleDateString()}`,
    code: 'BSH',
    period: { to: bs.asOfDate, label: `As of ${new Date(bs.asOfDate).toLocaleDateString()}` },
    orientation: 'portrait',
    fileName: 'Balance_Sheet',
    sections: [
      {
        type: 'kpis',
        items: [
          { label: 'Total Assets', value: bs.assets.totalAssets },
          { label: 'Total Liabilities', value: bs.liabilities.totalLiabilities },
          { label: 'Total Equity', value: bs.equity.totalEquity },
          {
            label: 'Balance Status',
            value: bs.isBalanced ? 'Balanced (0.00)' : `Diff: ${bs.discrepancy.toFixed(2)}`,
            tone: bs.isBalanced ? 'positive' : 'negative',
          },
        ],
      },
      {
        type: 'statement',
        statement: {
          title: 'Financial Position Statement',
          valueHeaders: ['Balance'],
          lines,
        },
      },
      {
        type: 'highlight',
        label: bs.isBalanced ? 'Statement in Perfect Balance' : 'Discrepancy Detected',
        value: bs.discrepancy,
        tone: bs.isBalanced ? 'positive' : 'negative',
        caption: bs.isBalanced
          ? 'Total Assets equal Total Liabilities and Equity (Accounting equation verified: Assets = Liabilities + Equity).'
          : `Discrepancy of ${bs.discrepancy.toFixed(2)} between Assets and Liabilities + Equity.`,
      },
    ],
    notes: [
      'Inventory valuation is derived from current recorded on-hand quantity multiplied by purchase cost price.',
      'Accounts receivable represents unpaid customer debit balances; accounts payable represents unpaid supplier purchase orders.',
    ],
    signatures: ['Financial Controller', 'General Manager'],
  };
};

// ---------------------------------------------------------------------------
// Trial Balance
// ---------------------------------------------------------------------------
export const buildTrialBalanceReport = (
  tb: TrialBalanceData,
  period: ReportDocument['period'],
  t?: TFn,
): ReportDocument => {
  return {
    title: tr(t, 'reports.trial_balance_title', 'Trial Balance'),
    titleAlt: 'ميزان المراجعة',
    subtitle: `Debit and Credit balance verification as of ${new Date(tb.asOfDate).toLocaleDateString()}`,
    code: 'TBR',
    period,
    orientation: 'portrait',
    fileName: 'Trial_Balance',
    sections: [
      {
        type: 'kpis',
        items: [
          { label: 'Total Debit', value: tb.totalDebit },
          { label: 'Total Credit', value: tb.totalCredit },
          {
            label: 'Discrepancy',
            value: tb.difference,
            tone: tb.isBalanced ? 'positive' : 'negative',
            hint: tb.isBalanced ? 'Balanced ✅' : 'Out of balance ❌',
          },
          { label: 'Active Ledger Accounts', value: tb.items.length, format: 'integer' },
        ],
      },
      {
        type: 'table',
        table: {
          title: 'General Ledger Balances',
          rows: tb.items,
          columns: [
            { key: 'code', header: 'Account Code', value: i => i.accountCode, width: 1.1 },
            { key: 'name', header: 'Account Title', value: i => i.accountName, width: 2.5 },
            { key: 'cat', header: 'Classification', value: i => i.category, width: 1.1, badge: i => (i.category === 'Asset' || i.category === 'Expense' ? 'positive' : 'neutral') },
            { key: 'dr', header: 'Debit (Dr)', value: i => (i.debit > 0 ? i.debit : null), format: 'currency', total: true, width: 1.2 },
            { key: 'cr', header: 'Credit (Cr)', value: i => (i.credit > 0 ? i.credit : null), format: 'currency', total: true, width: 1.2 },
          ],
          grandTotalLabel: 'Total Balance',
        },
      },
      {
        type: 'highlight',
        label: tb.isBalanced ? 'Trial Balance Verified' : 'Unbalanced Ledger Notice',
        value: tb.difference,
        tone: tb.isBalanced ? 'positive' : 'negative',
        caption: tb.isBalanced
          ? 'Debit balances equal Credit balances. Ledger integrity verified.'
          : 'Total Debit does not equal Total Credit. Please review adjusting entries.',
      },
    ],
    notes: [
      'Assets and Expenses carry standard debit balances.',
      'Liabilities, Equity, and Revenue carry standard credit balances.',
    ],
    signatures: true,
  };
};

// ---------------------------------------------------------------------------
// End of Day Z-Report (and Live X-Reading)
// ---------------------------------------------------------------------------
export const buildZReport = (
  z: ZReportData,
  _t?: TFn,
): ReportDocument => {
  const isLive = z.isLive;
  const shiftNo = (z.shift as any).shiftNumber || z.shift.id.slice(0, 8);
  const shiftUser = z.shift.username || 'Cashier';
  const openTimeStr = new Date(z.shift.openTime).toLocaleString();
  const closeTimeStr = z.shift.closeTime ? new Date(z.shift.closeTime).toLocaleString() : 'Live / Active';

  const reconLines: StatementLine[] = [
    { kind: 'header', label: 'Cash Drawer Reconciliation  ·  مطابقة درج النقد' },
    { label: 'Opening Cash Float', indent: 1, values: [z.cashReconciliation.openingFloat] },
    { label: 'Cash Sales (Collected)', indent: 1, values: [z.cashReconciliation.cashSales] },
    { label: 'Paid-In / Cash Additions', indent: 1, values: [z.cashReconciliation.cashIn] },
    { label: 'Paid-Out / Cash Withdrawals', indent: 1, values: [-z.cashReconciliation.cashOut], tone: 'negative' },
    { kind: 'subtotal', label: 'Expected Cash in Drawer', values: [z.cashReconciliation.expectedCash] },
    { label: 'Actual Counted Cash', indent: 1, values: [z.cashReconciliation.actualCash] },
    {
      kind: 'total',
      label: `Variance (${z.cashReconciliation.status.toUpperCase()})`,
      values: [z.cashReconciliation.variance],
      tone: z.cashReconciliation.status === 'exact' ? 'positive' : z.cashReconciliation.status === 'over' ? 'neutral' : 'negative',
    },
  ];

  return {
    title: isLive ? 'X-Reading (Live Shift Audit)' : 'Z-Report (End of Shift / Day)',
    titleAlt: isLive ? 'تقرير القراءة الحية (X-Report)' : 'تقرير الإغلاق اليومي (Z-Report)',
    subtitle: `Shift #${shiftNo} · Cashier: ${shiftUser} (${z.durationHours.toFixed(1)} hrs duration)`,
    code: isLive ? 'XREP' : 'ZREP',
    period: {
      from: z.shift.openTime,
      to: z.shift.closeTime || new Date(),
      label: `${openTimeStr}  →  ${closeTimeStr}`,
    },
    meta: [
      { label: 'Shift No.', value: `#${shiftNo}` },
      { label: 'Cashier / User', value: shiftUser },
      { label: 'Status', value: isLive ? 'OPEN (Live)' : 'CLOSED (Finalized)' },
      { label: 'Opened At', value: openTimeStr },
      { label: 'Closed At', value: closeTimeStr },
    ],
    orientation: 'portrait',
    fileName: `${isLive ? 'X_Reading' : 'Z_Report'}_Shift_${shiftNo}`,
    sections: [
      {
        type: 'kpis',
        items: [
          { label: 'Net Sales', value: z.netSales, tone: 'auto' },
          { label: 'Total Invoices', value: z.invoiceCount, format: 'integer' },
          { label: 'Returns', value: z.totalReturns, tone: z.totalReturns > 0 ? 'negative' : 'neutral' },
          {
            label: 'Drawer Variance',
            value: z.cashReconciliation.variance,
            tone: z.cashReconciliation.status === 'exact' ? 'positive' : z.cashReconciliation.status === 'over' ? 'neutral' : 'negative',
            hint: z.cashReconciliation.status === 'exact' ? 'Exact Match ✅' : z.cashReconciliation.status === 'over' ? 'Cash Over 🟢' : 'Cash Short 🔴',
          },
        ],
      },
      {
        type: 'statement',
        statement: {
          title: 'Drawer Cash Balance & Reconciliation',
          valueHeaders: ['Amount'],
          lines: reconLines,
        },
      },
      {
        type: 'table',
        table: {
          title: 'Sales & Receipts by Payment Method',
          rows: z.payments,
          columns: [
            { key: 'mode', header: 'Payment Method', value: p => titleCase(p.mode), width: 2 },
            { key: 'count', header: 'Transactions', value: p => p.count, format: 'integer', total: true, width: 1 },
            { key: 'amount', header: 'Total Collected', value: p => p.amount, format: 'currency', total: true, width: 1.5 },
          ],
          grandTotalLabel: 'Total Payments Received',
        },
      },
      ...(z.cashEntries.length > 0
        ? [
            {
              type: 'table' as const,
              table: {
                title: 'Drawer Cash Ins & Outs Log',
                rows: z.cashEntries,
                columns: [
                  { key: 'time', header: 'Time', value: (c: any) => c.timestamp, format: 'datetime' as const, width: 1.4 },
                  { key: 'type', header: 'Type', value: (c: any) => (c.type === 'in' ? 'Cash In (Deposit)' : 'Cash Out (Expense/Drop)'), badge: (c: any) => (c.type === 'in' ? 'positive' as const : 'negative' as const), width: 1.4 },
                  { key: 'reason', header: 'Reason / Note', value: (c: any) => c.reason || '-', width: 2.2 },
                  { key: 'amount', header: 'Amount', value: (c: any) => (c.type === 'in' ? c.amount : -c.amount), format: 'currency' as const, total: true, colorize: true, width: 1.2 },
                ],
              },
            },
          ]
        : []),
    ],
    notes: [
      isLive ? 'This is an interim X-Reading for audit purposes; shift is still OPEN.' : 'This Z-Report is final and seals the fiscal period for this shift.',
      'All values are synchronized from POS invoices and physical drawer counts.',
    ],
    signatures: ['Cashier Signature', 'Shift Supervisor / Manager'],
  };
};

// ---------------------------------------------------------------------------
// Cashier Performance & Fraud Prevention
// ---------------------------------------------------------------------------
export const buildCashierPerformanceReport = (
  data: CashierPerformanceReportData,
  t?: TFn,
): ReportDocument => {
  const highRiskCount = data.cashiers.filter(c => c.riskScore === 'High').length;

  return {
    title: tr(t, 'reports.cashier_performance_title', 'Cashier Performance & Audit Report'),
    titleAlt: 'تقرير أداء الكاشير ومنع الاحتيال',
    subtitle: 'Sales volume, average ticket, discount rate, void / refund frequency, and fraud suspicion score',
    code: 'CPERF',
    period: data.period,
    orientation: 'landscape',
    fileName: 'Cashier_Performance_Audit',
    sections: [
      {
        type: 'kpis',
        items: [
          { label: 'Total Team Sales', value: data.totalTeamSales },
          { label: 'Total Voids / Cancelled', value: data.totalTeamVoids, tone: data.totalTeamVoids > 0 ? 'negative' : 'neutral' },
          { label: 'Total Discounts Given', value: data.totalTeamDiscounts, tone: 'neutral' },
          { label: 'Total Refunds', value: data.totalTeamRefunds, tone: data.totalTeamRefunds > 0 ? 'negative' : 'neutral' },
          { label: 'High Risk Alerts', value: highRiskCount, format: 'integer', tone: highRiskCount > 0 ? 'negative' : 'positive' },
        ],
      },
      {
        type: 'table',
        table: {
          title: 'Cashier Operational Metrics & Risk Assessment',
          rows: data.cashiers,
          columns: [
            { key: 'name', header: 'Cashier / User', value: c => c.user.name || c.user.username, width: 1.8 },
            { key: 'shifts', header: 'Shifts', value: c => c.shiftsCount, format: 'integer', width: 0.7 },
            { key: 'invs', header: 'Invoices', value: c => c.totalInvoices, format: 'integer', total: true, width: 0.8 },
            { key: 'sales', header: 'Total Sales', value: c => c.totalSales, format: 'currency', total: true, width: 1.3 },
            { key: 'avg', header: 'Avg Ticket', value: c => c.averageTicket, format: 'currency', width: 1 },
            { key: 'disc', header: 'Discounts', value: c => c.totalDiscounts, format: 'currency', total: true, width: 1 },
            { key: 'discRate', header: 'Disc %', value: c => c.discountRate, format: 'percent', width: 0.8 },
            { key: 'voids', header: 'Voids (Qty)', value: c => c.voidCount, format: 'integer', total: true, width: 0.8 },
            { key: 'refunds', header: 'Refunds', value: c => c.returnTotalAmount, format: 'currency', total: true, width: 1 },
            { key: 'diff', header: 'Drawer Variance', value: c => c.totalCashDiscrepancy, format: 'currency', colorize: true, width: 1.1 },
            {
              key: 'risk',
              header: 'Risk Score',
              value: c => c.riskScore,
              width: 1,
              badge: c => (c.riskScore === 'Low' ? 'positive' : c.riskScore === 'Medium' ? 'neutral' : 'negative'),
            },
          ],
        },
      },
      ...(data.incidents.length > 0
        ? [
            {
              type: 'table' as const,
              table: {
                title: 'High-Risk Audit Log (Voids, Discrepancies & Large Refunds)',
                rows: data.incidents,
                columns: [
                  { key: 'date', header: 'Date & Time', value: (i: any) => i.date, format: 'datetime' as const, width: 1.4 },
                  { key: 'cashier', header: 'Cashier', value: (i: any) => i.cashierName, width: 1.4 },
                  { key: 'type', header: 'Incident Type', value: (i: any) => titleCase(i.type), badge: () => 'negative' as const, width: 1.2 },
                  { key: 'ref', header: 'Reference', value: (i: any) => i.referenceNumber, width: 1.2 },
                  { key: 'amount', header: 'Amount', value: (i: any) => i.amount, format: 'currency' as const, total: true, colorize: true, width: 1.1 },
                  { key: 'notes', header: 'Notes & Flag Reason', value: (i: any) => i.notes || '-', width: 2.5 },
                ],
              },
            },
          ]
        : []),
    ],
    notes: [
      'Cashier risk scores are calculated using statistical variance from team averages in discounts, void frequencies, and drawer cash shortages.',
      'Regular audits should be conducted for users flagged with Medium or High risk.',
    ],
    signatures: ['Internal Auditor', 'Operations Manager'],
  };
};

// ---------------------------------------------------------------------------
// Outdoor Orders (outdoor tables, including waiter device orders)
// ---------------------------------------------------------------------------
export const buildOutdoorOrdersReport = (
  rows: any[],
  summary: {
    orderCount: number;
    deviceOrders: number;
    totalSales: number;
    paidTotal: number;
    pendingTotal: number;
    itemsSold: number;
  },
  period: ReportDocument['period'],
  t?: TFn,
): ReportDocument => {
  return {
    title: tr(t, 'reports.outdoor_orders', 'Outdoor Orders Report'),
    subtitle: 'Orders and invoices for outdoor tables, including orders taken from waiter devices',
    code: 'ODR',
    period,
    orientation: 'landscape',
    fileName: 'Outdoor_Orders_Report',
    sections: [
      {
        type: 'kpis',
        items: [
          { label: 'Outdoor Orders', value: summary.orderCount, format: 'integer', hint: `${summary.deviceOrders} from waiter device` },
          { label: 'Outdoor Sales', value: summary.totalSales },
          { label: 'Paid', value: summary.paidTotal, tone: 'positive' },
          { label: 'Pending', value: summary.pendingTotal, tone: summary.pendingTotal > 0 ? 'negative' : 'neutral' },
        ],
      },
      {
        type: 'table',
        table: {
          title: 'Outdoor Invoices',
          rows,
          columns: [
            { key: 'date', header: 'Date & Time', value: r => r.date, format: 'datetime', width: 1.5 },
            { key: 'inv', header: 'Invoice No.', value: r => r.invoiceNumber, width: 1.3 },
            { key: 'token', header: 'Token', value: r => r.tokenNumber || '-', width: 0.7 },
            { key: 'table', header: 'Table', value: r => r.tableNumber || '-', width: 1 },
            { key: 'zone', header: 'Zone', value: r => r.tableZone, width: 1.2 },
            { key: 'waiter', header: 'Waiter', value: r => r.waiterName || '-', width: 1.3 },
            { key: 'device', header: 'Device', value: r => r.deviceName || '-', width: 1.3 },
            { key: 'items', header: 'Items', value: r => r.itemCount, format: 'integer', total: true, width: 0.7 },
            { key: 'status', header: 'Status', value: r => titleCase(r.paymentStatus), badge: r => (r.paymentStatus === 'paid' ? 'positive' : 'neutral'), width: 0.9 },
            { key: 'pay', header: 'Payment', value: r => titleCase(r.paymentMode), width: 0.9 },
            { key: 'total', header: 'Amount', value: r => r.grandTotal, format: 'currency', total: true, width: 1.2 },
          ],
          grandTotalLabel: 'Total Outdoor Sales',
        },
      },
    ],
    notes: ['Outdoor orders are invoices whose table is in an outdoor zone (for example Outdoor Patio).'],
    signatures: true,
  };
};

