import {
  eachDayOfInterval,
  endOfDay,
  endOfMonth,
  endOfWeek,
  endOfYear,
  format,
  startOfDay,
  startOfMonth,
  startOfWeek,
  startOfYear,
} from 'date-fns';
import type { Expense, Invoice, Item } from '../db';

export type OverviewDateRange = 'today' | 'week' | 'month' | 'year' | 'custom';

export interface MissingCostRecord {
  invoiceId: string;
  invoiceNumber: string;
  date: Date;
  itemId: string;
  itemName: string;
  quantity: number;
  isReturn: boolean;
}

export interface ExpenseCategoryBreakdown {
  category: string;
  amount: number;
  count: number;
}

export interface OverviewReconciliation {
  netSalesMatches: boolean;
  grossProfitMatches: boolean;
  netProfitMatches: boolean;
  allReconciled: boolean;
}

export interface BusinessOverviewMetrics {
  // Core revenue waterfall (all rounded to 2 decimals)
  grossSales: number;        // Sum of non-return billable invoices (incl. VAT)
  salesReturns: number;      // Sum of return invoices (positive magnitude, incl. VAT)
  totalSales: number;        // Gross Sales - Sales Returns (incl. VAT)
  salesVat: number;          // Output VAT on sales
  returnVat: number;         // VAT reversed on returns
  outputVat: number;         // salesVat - returnVat
  netSales: number;          // Gross Sales - Sales Returns - Output VAT

  // Cost & Profitability
  totalCOGS: number;         // Historical line-item COGS only (returns subtracted)
  grossProfit: number;       // Net Sales - COGS
  grossMarginPct: number;    // Gross Profit / Net Sales * 100

  // Operating Expenses (inventory purchases excluded to prevent COGS double-counting)
  totalExpenses: number;
  expensesByCategory: ExpenseCategoryBreakdown[];
  excludedInventoryPurchases: number;
  excludedInventoryPurchaseCount: number;

  // Bottom line
  netProfit: number;         // Gross Profit - Operating Expenses
  netMarginPct: number;      // Net Profit / Net Sales * 100

  // Stock Valuation (explicitly current on-hand stock, NOT historical period closing stock)
  currentStockValue: number;
  stockValuationAsOf: Date;
  isHistoricalPeriod: boolean;

  // Invoice & Receivable Audit Counts
  salesCount: number;        // Valid non-return invoices
  returnCount: number;       // Valid return invoices
  unpaidInvoiceCount: number;
  unpaidAmount: number;
  excludedCounts: {
    cancelled: number;
    draft: number;
    order: number;
  };

  // Historical Cost Audit Trail (never silently invented)
  missingCostRecords: MissingCostRecord[];
  missingCostLineCount: number;
  missingCostInvoiceCount: number;
  hasMissingHistoricalCosts: boolean;

  // Trend Chart Series
  salesByDate: { date: string; amount: number }[];
  trendGranularity: 'daily' | 'monthly';

  // Built-in Accounting Reconciliation
  reconciliation: OverviewReconciliation;
}

export const roundMoney = (value: number): number =>
  Math.round(((Number(value) || 0) + Number.EPSILON) * 100) / 100;

export const parseLocalDate = (str?: string): Date | undefined => {
  if (!str) return undefined;
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str.trim());
  if (dateOnly) {
    return new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]));
  }
  const parsed = new Date(str);
  return isNaN(parsed.getTime()) ? undefined : parsed;
};

export const resolveOverviewDateBounds = (
  range: OverviewDateRange,
  customStartStr?: string,
  customEndStr?: string,
  now: Date = new Date()
): { start: Date; end: Date } => {
  let start = startOfDay(now);
  let end = endOfDay(now);

  const safeStart = parseLocalDate(customStartStr);
  const safeEnd = parseLocalDate(customEndStr);

  if (range === 'custom') {
    if (safeStart && safeEnd) {
      if (safeStart > safeEnd) {
        start = startOfDay(safeEnd);
        end = endOfDay(safeStart);
      } else {
        start = startOfDay(safeStart);
        end = endOfDay(safeEnd);
      }
    } else if (safeStart) {
      start = startOfDay(safeStart);
      end = endOfDay(safeStart);
    } else if (safeEnd) {
      start = startOfDay(safeEnd);
      end = endOfDay(safeEnd);
    }
    return { start, end };
  }

  switch (range) {
    case 'today':
      return { start: startOfDay(now), end: endOfDay(now) };
    case 'week':
      return { start: startOfWeek(now, { weekStartsOn: 1 }), end: endOfWeek(now, { weekStartsOn: 1 }) };
    case 'month':
      return { start: startOfMonth(now), end: endOfMonth(now) };
    case 'year':
      return { start: startOfYear(now), end: endOfYear(now) };
    default:
      return { start, end };
  }
};

const INVENTORY_PURCHASE_CATEGORIES = new Set([
  'purchase',
  'purchases',
  'inventory',
  'inventory purchase',
  'inventory purchases',
  'stock',
  'stock purchase',
  'stock purchases',
  'goods purchase',
  'merchandise',
  'cogs',
  'cost of goods sold',
]);

export const classifyExpenseCategory = (
  rawCategory?: string
): { normalizedCategory: string; classification: 'operating' | 'inventory_purchase' } => {
  const cleaned = (rawCategory || '').trim();
  const normalizedKey = cleaned.toLowerCase().replace(/\s+/g, ' ');
  if (INVENTORY_PURCHASE_CATEGORIES.has(normalizedKey)) {
    return {
      normalizedCategory: cleaned || 'Purchase',
      classification: 'inventory_purchase',
    };
  }
  return {
    normalizedCategory: cleaned || 'General',
    classification: 'operating',
  };
};

export const validateBusinessOverviewReconciliation = (
  m: Pick<
    BusinessOverviewMetrics,
    'grossSales' | 'salesReturns' | 'outputVat' | 'netSales' | 'totalCOGS' | 'grossProfit' | 'totalExpenses' | 'netProfit'
  >
): OverviewReconciliation => {
  const netSalesMatches = Math.abs(roundMoney(m.grossSales - m.salesReturns - m.outputVat) - m.netSales) < 0.005;
  const grossProfitMatches = Math.abs(roundMoney(m.netSales - m.totalCOGS) - m.grossProfit) < 0.005;
  const netProfitMatches = Math.abs(roundMoney(m.grossProfit - m.totalExpenses) - m.netProfit) < 0.005;
  return {
    netSalesMatches,
    grossProfitMatches,
    netProfitMatches,
    allReconciled: netSalesMatches && grossProfitMatches && netProfitMatches,
  };
};

export interface CalculateBusinessOverviewInput {
  invoices: Partial<Invoice>[];
  expenses: Partial<Expense>[];
  items: Partial<Item>[];
  range: OverviewDateRange;
  start: Date;
  end: Date;
  now?: Date;
}

/**
 * Pure, deterministic Business Overview calculation engine.
 * Shared across KPI cards, Sales Trend chart, Summary P&L, PDF, and Excel exports.
 */
export const calculateBusinessOverview = ({
  invoices,
  expenses,
  items,
  range,
  start,
  end,
  now = new Date(),
}: CalculateBusinessOverviewInput): BusinessOverviewMetrics => {
  const days = eachDayOfInterval({ start, end });
  const groupByMonth = range === 'year' || (range === 'custom' && days.length > 60);
  const bucketMap = new Map<string, number>();

  let grossSalesRaw = 0;
  let salesReturnsRaw = 0;
  let salesVatRaw = 0;
  let returnVatRaw = 0;
  let totalCOGSRaw = 0;

  let salesCount = 0;
  let returnCount = 0;
  let unpaidInvoiceCount = 0;
  let unpaidAmountRaw = 0;

  const excludedCounts = { cancelled: 0, draft: 0, order: 0 };
  const missingCostRecords: MissingCostRecord[] = [];
  const missingCostInvoiceIds = new Set<string>();

  for (const inv of invoices) {
    if (inv.deletedAt) continue;

    if (inv.status === 'cancelled') {
      excludedCounts.cancelled += 1;
      continue;
    }
    if (inv.status === 'draft') {
      excludedCounts.draft += 1;
      continue;
    }
    if (inv.type === 'order') {
      excludedCounts.order += 1;
      continue;
    }

    const isReturn = inv.type === 'return';
    const multiplier = isReturn ? -1 : 1;
    const grandTotal = roundMoney(Number(inv.grandTotal) || 0);
    const taxAmount = roundMoney(Number(inv.taxAmount) || 0);

    if (isReturn) {
      returnCount += 1;
      salesReturnsRaw += grandTotal;
      returnVatRaw += taxAmount;
    } else {
      salesCount += 1;
      grossSalesRaw += grandTotal;
      salesVatRaw += taxAmount;

      // Accrual accounting: unpaid/partial/overdue issued invoices ARE included in revenue,
      // and also tracked separately for receivables visibility.
      const remaining = roundMoney(
        inv.remainingAmount !== undefined
          ? Math.max(0, Number(inv.remainingAmount) || 0)
          : Math.max(0, grandTotal - (Number(inv.paidAmount) || 0))
      );
      if (
        inv.paymentStatus === 'pending' ||
        inv.paymentStatus === 'partial' ||
        inv.paymentStatus === 'overdue' ||
        remaining > 0.004
      ) {
        unpaidInvoiceCount += 1;
        unpaidAmountRaw += remaining > 0 ? remaining : grandTotal;
      }
    }

    const invDate = inv.createdAt instanceof Date ? inv.createdAt : new Date(inv.createdAt || now);
    if (!isNaN(invDate.getTime())) {
      const key = groupByMonth ? format(invDate, 'MMM yyyy') : format(invDate, 'yyyy-MM-dd');
      bucketMap.set(key, roundMoney((bucketMap.get(key) || 0) + grandTotal * multiplier));
    }

    // Historical COGS: strictly use cost stored on the invoice line item.
    // NEVER substitute today's product purchasePrice; record missing costs explicitly.
    for (const line of inv.items || []) {
      const rawLineCost =
        line.purchasePrice !== undefined && line.purchasePrice !== null
          ? Number(line.purchasePrice)
          : (line as any).cost !== undefined && (line as any).cost !== null
          ? Number((line as any).cost)
          : NaN;

      const qty = Number(line.quantity) || 0;

      if (Number.isFinite(rawLineCost) && rawLineCost >= 0) {
        totalCOGSRaw += roundMoney(rawLineCost * qty) * multiplier;
      } else if (qty !== 0) {
        const invId = inv.id || inv.invoiceNumber || 'unknown';
        missingCostInvoiceIds.add(invId);
        missingCostRecords.push({
          invoiceId: invId,
          invoiceNumber: inv.invoiceNumber || '-',
          date: invDate,
          itemId: line.itemId || '',
          itemName: line.name || 'Unnamed Item',
          quantity: qty,
          isReturn,
        });
      }
    }
  }

  // Classify expenses & exclude inventory purchases to prevent double-counting with COGS
  const opExpenseMap = new Map<string, { amount: number; count: number }>();
  let totalOperatingExpensesRaw = 0;
  let excludedInventoryPurchasesRaw = 0;
  let excludedInventoryPurchaseCount = 0;

  for (const exp of expenses) {
    if (exp.deletedAt) continue;
    const amount = roundMoney(Number(exp.amount) || 0);
    const { normalizedCategory, classification } = classifyExpenseCategory(exp.category);

    if (classification === 'inventory_purchase') {
      excludedInventoryPurchasesRaw += amount;
      excludedInventoryPurchaseCount += 1;
    } else {
      totalOperatingExpensesRaw += amount;
      const prev = opExpenseMap.get(normalizedCategory) || { amount: 0, count: 0 };
      prev.amount = roundMoney(prev.amount + amount);
      prev.count += 1;
      opExpenseMap.set(normalizedCategory, prev);
    }
  }

  const expensesByCategory: ExpenseCategoryBreakdown[] = Array.from(opExpenseMap.entries())
    .map(([category, info]) => ({ category, amount: info.amount, count: info.count }))
    .sort((a, b) => b.amount - a.amount);

  // Current on-hand stock valuation (as of now, NOT historical closing stock)
  let currentStockValueRaw = 0;
  for (const item of items) {
    if (item.deletedAt) continue;
    const stock = Number(item.stock) || 0;
    const cost = Number(item.purchasePrice) || 0;
    if (stock > 0 && cost > 0) {
      currentStockValueRaw += stock * cost;
    }
  }

  // Exact reconciled financial waterfall
  const grossSales = roundMoney(grossSalesRaw);
  const salesReturns = roundMoney(salesReturnsRaw);
  const totalSales = roundMoney(grossSales - salesReturns);
  const salesVat = roundMoney(salesVatRaw);
  const returnVat = roundMoney(returnVatRaw);
  const outputVat = roundMoney(salesVat - returnVat);
  const netSales = roundMoney(grossSales - salesReturns - outputVat);
  const totalCOGS = roundMoney(totalCOGSRaw);
  const grossProfit = roundMoney(netSales - totalCOGS);
  const totalExpenses = roundMoney(totalOperatingExpensesRaw);
  const netProfit = roundMoney(grossProfit - totalExpenses);

  const grossMarginPct = netSales !== 0 ? roundMoney((grossProfit / netSales) * 100) : 0;
  const netMarginPct = netSales !== 0 ? roundMoney((netProfit / netSales) * 100) : 0;

  let salesByDate: { date: string; amount: number }[];
  if (groupByMonth) {
    const uniqueMonths = Array.from(new Set(days.map(d => format(d, 'MMM yyyy'))));
    salesByDate = uniqueMonths.map(m => ({
      date: m,
      amount: roundMoney(bucketMap.get(m) || 0),
    }));
  } else {
    salesByDate = days.map(day => {
      const key = format(day, 'yyyy-MM-dd');
      return {
        date: format(day, 'dd MMM'),
        amount: roundMoney(bucketMap.get(key) || 0),
      };
    });
  }

  const reconciliation = validateBusinessOverviewReconciliation({
    grossSales,
    salesReturns,
    outputVat,
    netSales,
    totalCOGS,
    grossProfit,
    totalExpenses,
    netProfit,
  });

  return {
    grossSales,
    salesReturns,
    totalSales,
    salesVat,
    returnVat,
    outputVat,
    netSales,
    totalCOGS,
    grossProfit,
    grossMarginPct,
    totalExpenses,
    expensesByCategory,
    excludedInventoryPurchases: roundMoney(excludedInventoryPurchasesRaw),
    excludedInventoryPurchaseCount,
    netProfit,
    netMarginPct,
    currentStockValue: roundMoney(currentStockValueRaw),
    stockValuationAsOf: now,
    isHistoricalPeriod: end.getTime() < startOfDay(now).getTime(),
    salesCount,
    returnCount,
    unpaidInvoiceCount,
    unpaidAmount: roundMoney(unpaidAmountRaw),
    excludedCounts,
    missingCostRecords,
    missingCostLineCount: missingCostRecords.length,
    missingCostInvoiceCount: missingCostInvoiceIds.size,
    hasMissingHistoricalCosts: missingCostRecords.length > 0,
    salesByDate,
    trendGranularity: groupByMonth ? 'monthly' : 'daily',
    reconciliation,
  };
};
