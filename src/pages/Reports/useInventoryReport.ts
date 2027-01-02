import { useState, useEffect } from 'react';
import { db, type Category, type Invoice, type Item, type Purchase } from '../../services/db';
import { useAuth } from '../../contexts/AuthContext';
import {
  resolveOverviewDateBounds,
  roundMoney,
  type OverviewDateRange,
} from '../../services/reports/businessOverviewService';

export type DateRange = OverviewDateRange;
export type ReportMode = 'summary' | 'performance';

export interface InventoryRow {
  id: string;
  name: string;
  category?: string;

  // Performance Mode Fields
  openingStock?: number;
  qtyIn?: number;
  qtyOut?: number;
  closingStock?: number;
  revenue?: number;
  costOfSales?: number;
  profit?: number;
  hasMissingCost?: boolean;
  missingCostLineCount?: number;
  unverifiedRevenue?: number;

  // Summary Mode Fields
  currentStock: number;
  costPrice: number;
  salePrice: number;
  totalCostValue: number;
  totalRetailValue: number;
}

export interface InventoryReportTotals {
  totalCostValue: number;
  totalRetailValue: number;
  totalIn: number;
  totalOut: number;
  totalRevenue: number;
  totalProfit: number;
  missingCostInvoiceCount: number;
  missingCostLineCount: number;
  unverifiedRevenue: number;
}

/**
 * Pure calculation for Stock Summary and Item Performance / Stock Movement.
 * Strictly uses historical line-item purchasePrice for COGS (never today's db.items price).
 */
export const calculateInventoryReport = ({
  mode,
  items,
  categories,
  invoices,
  purchases,
  start,
  end,
}: {
  mode: ReportMode;
  items: Partial<Item>[];
  categories: Partial<Category>[];
  invoices: Partial<Invoice>[];
  purchases: Partial<Purchase>[];
  start: Date;
  end: Date;
}): { rows: InventoryRow[]; totals: InventoryReportTotals } => {
  const categoryMap = new Map<string, string>();
  for (const c of categories) {
    if (!c.deletedAt && c.id && c.name) categoryMap.set(c.id, c.name);
  }

  const baseRows: InventoryRow[] = items
    .filter(item => !item.deletedAt)
    .map(item => {
      const stock = Number(item.stock) || 0;
      const costPrice = roundMoney(Number(item.purchasePrice) || 0);
      const salePrice = roundMoney(Number(item.salePrice) || 0);
      return {
        id: item.id || '',
        name: item.name || 'Unnamed Item',
        category: (item.categoryId && categoryMap.get(item.categoryId)) || 'General',
        currentStock: stock,
        costPrice,
        salePrice,
        totalCostValue: roundMoney(stock > 0 ? stock * costPrice : 0),
        totalRetailValue: roundMoney(stock > 0 ? stock * salePrice : 0),
      };
    });

  if (mode === 'summary') {
    const totalCostValue = roundMoney(baseRows.reduce((s, r) => s + r.totalCostValue, 0));
    const totalRetailValue = roundMoney(baseRows.reduce((s, r) => s + r.totalRetailValue, 0));
    return {
      rows: baseRows,
      totals: {
        totalCostValue,
        totalRetailValue,
        totalIn: 0,
        totalOut: 0,
        totalRevenue: 0,
        totalProfit: 0,
        missingCostInvoiceCount: 0,
        missingCostLineCount: 0,
        unverifiedRevenue: 0,
      },
    };
  }

  const postPeriodDelta = new Map<string, number>();
  const itemStats = new Map<
    string,
    { in: number; out: number; rev: number; cost: number; missingCount: number; unverifiedRev: number }
  >();
  const missingInvoiceIds = new Set<string>();
  let totalMissingLines = 0;
  let totalUnverifiedRev = 0;

  for (const inv of invoices) {
    if (inv.deletedAt || inv.status === 'cancelled' || inv.status === 'draft' || inv.type === 'order') {
      continue;
    }
    const invDate = inv.createdAt instanceof Date ? inv.createdAt : new Date(inv.createdAt || Date.now());
    const isPost = invDate > end;
    const isPeriod = invDate >= start && invDate <= end;
    const multiplier = inv.type === 'return' ? -1 : 1;

    const invItems = inv.items || [];
    const invNetTarget = roundMoney(
      inv.netAmount !== undefined
        ? Number(inv.netAmount) || 0
        : (Number(inv.grandTotal) || 0) - (Number(inv.taxAmount) || 0)
    );
    const rawLineNets = invItems.map(it =>
      roundMoney((Number(it.total) || 0) - (Number(it.taxAmount) || 0))
    );
    const sumRawLineNets = roundMoney(rawLineNets.reduce((s, n) => s + n, 0));
    const discountScale =
      sumRawLineNets > 0 && Math.abs(sumRawLineNets - invNetTarget) > 0.004
        ? invNetTarget / sumRawLineNets
        : 1;

    invItems.forEach((item, idx) => {
      const qty = (Number(item.quantity) || 0) * multiplier;
      if (isPost && item.itemId) {
        postPeriodDelta.set(item.itemId, (postPeriodDelta.get(item.itemId) || 0) + qty);
      }
      if (isPeriod && item.itemId) {
        const stats = itemStats.get(item.itemId) || {
          in: 0,
          out: 0,
          rev: 0,
          cost: 0,
          missingCount: 0,
          unverifiedRev: 0,
        };
        const netRev = roundMoney(rawLineNets[idx] * discountScale * multiplier);
        stats.out += qty;
        stats.rev = roundMoney(stats.rev + netRev);

        const rawCost =
          item.purchasePrice !== undefined && item.purchasePrice !== null
            ? Number(item.purchasePrice)
            : (item as any).cost !== undefined && (item as any).cost !== null
            ? Number((item as any).cost)
            : NaN;

        if (Number.isFinite(rawCost) && rawCost >= 0) {
          stats.cost = roundMoney(stats.cost + roundMoney(rawCost * qty));
        } else if (qty !== 0) {
          stats.missingCount += 1;
          stats.unverifiedRev = roundMoney(stats.unverifiedRev + Math.abs(netRev));
          totalMissingLines += 1;
          totalUnverifiedRev = roundMoney(totalUnverifiedRev + Math.abs(netRev));
          missingInvoiceIds.add(inv.id || inv.invoiceNumber || 'unknown');
        }
        itemStats.set(item.itemId, stats);
      }
    });
  }

  for (const pur of purchases) {
    if (pur.deletedAt || pur.status === 'cancelled' || pur.type === 'order') continue;
    const purDate = pur.date instanceof Date ? pur.date : new Date(pur.date || Date.now());
    const isPost = purDate > end;
    const isPeriod = purDate >= start && purDate <= end;
    const multiplier = pur.type === 'return' ? -1 : 1;

    for (const item of pur.items || []) {
      const qty = (Number(item.quantity) || 0) * multiplier;
      if (isPost && item.itemId) {
        postPeriodDelta.set(item.itemId, (postPeriodDelta.get(item.itemId) || 0) - qty);
      }
      if (isPeriod && item.itemId) {
        const stats = itemStats.get(item.itemId) || {
          in: 0,
          out: 0,
          rev: 0,
          cost: 0,
          missingCount: 0,
          unverifiedRev: 0,
        };
        stats.in += qty;
        itemStats.set(item.itemId, stats);
      }
    }
  }

  let sumIn = 0;
  let sumOut = 0;
  let sumRev = 0;
  let sumProfit = 0;

  const finalRows = baseRows.map(row => {
    const unwind = postPeriodDelta.get(row.id) || 0;
    const closingStock = row.currentStock + unwind;
    const stats = itemStats.get(row.id) || {
      in: 0,
      out: 0,
      rev: 0,
      cost: 0,
      missingCount: 0,
      unverifiedRev: 0,
    };
    const openingStock = closingStock - stats.in + stats.out;
    const profit = roundMoney(stats.rev - stats.cost);
    sumIn += stats.in;
    sumOut += stats.out;
    sumRev += stats.rev;
    sumProfit += profit;

    return {
      ...row,
      openingStock,
      closingStock,
      qtyIn: stats.in,
      qtyOut: stats.out,
      revenue: stats.rev,
      costOfSales: stats.cost,
      profit,
      hasMissingCost: stats.missingCount > 0,
      missingCostLineCount: stats.missingCount,
      unverifiedRevenue: stats.unverifiedRev,
    };
  });

  return {
    rows: finalRows,
    totals: {
      totalCostValue: 0,
      totalRetailValue: 0,
      totalIn: sumIn,
      totalOut: sumOut,
      totalRevenue: roundMoney(sumRev),
      totalProfit: roundMoney(sumProfit),
      missingCostInvoiceCount: missingInvoiceIds.size,
      missingCostLineCount: totalMissingLines,
      unverifiedRevenue: roundMoney(totalUnverifiedRev),
    },
  };
};

export const useInventoryReport = (
  mode: ReportMode,
  range: DateRange,
  customStartStr?: string,
  customEndStr?: string
) => {
  const { activeBranchId, activeBranch } = useAuth();
  const [data, setData] = useState<InventoryRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [totals, setTotals] = useState<InventoryReportTotals>({
    totalCostValue: 0,
    totalRetailValue: 0,
    totalIn: 0,
    totalOut: 0,
    totalRevenue: 0,
    totalProfit: 0,
    missingCostInvoiceCount: 0,
    missingCostLineCount: 0,
    unverifiedRevenue: 0,
  });

  useEffect(() => {
    let cancelled = false;
    const fetchData = async () => {
      setLoading(true);
      try {
        const isMaster = !!activeBranch?.isMaster;
        const now = new Date();
        const { start, end } = resolveOverviewDateBounds(range, customStartStr, customEndStr, now);

        const [allItems, categories, invoices, purchases] = await Promise.all([
          (isMaster ? db.items : db.items.where('branchId').equals(activeBranchId))
            .filter((i: any) => !i.deletedAt)
            .toArray(),
          db.categories.filter((c: any) => !c.deletedAt).toArray(),
          mode === 'performance'
            ? db.invoices
                .where('createdAt')
                .between(start, now, true, true)
                .and((inv: any) => (isMaster || inv.branchId === activeBranchId) && !inv.deletedAt)
                .toArray()
            : Promise.resolve([]),
          mode === 'performance'
            ? db.purchases
                .where('date')
                .between(start, now, true, true)
                .and((pur: any) => (isMaster || pur.branchId === activeBranchId) && !pur.deletedAt)
                .toArray()
            : Promise.resolve([]),
        ]);

        if (cancelled) return;

        const result = calculateInventoryReport({
          mode,
          items: allItems,
          categories,
          invoices,
          purchases,
          start,
          end,
        });

        setData(result.rows);
        setTotals(result.totals);
      } catch (error) {
        console.error('Error fetching inventory report:', error);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    fetchData();
    return () => {
      cancelled = true;
    };
  }, [mode, range, customStartStr, customEndStr, activeBranchId, activeBranch?.isMaster]);

  return { data, loading, totals };
};
