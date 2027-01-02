import { useState, useEffect } from 'react';
import { db, type Invoice } from '../../services/db';
import { useAuth } from '../../contexts/AuthContext';
import {
  resolveOverviewDateBounds,
  roundMoney,
  type OverviewDateRange,
} from '../../services/reports/businessOverviewService';

export type DateRange = OverviewDateRange;

export interface BillProfitRow {
  id: string;
  invoiceNumber: string;
  date: Date;
  customerName: string;
  itemCount: number;
  netSales: number; // Excl Tax
  costAmount: number;
  profit: number;
  marginPercent: number;
  hasMissingCost: boolean;
  missingCostItemCount: number;
  unverifiedNetSales: number;
}

export interface BillProfitTotals {
  sales: number;
  cost: number;
  profit: number;
  missingCostInvoiceCount: number;
  missingCostLineCount: number;
  unverifiedRevenue: number;
}

/**
 * Pure calculation for Bill-wise Profit using strictly historical line-item costs.
 * Never substitutes today's product purchasePrice; flags missing historical costs explicitly.
 */
export const calculateBillProfit = (
  invoices: Partial<Invoice>[]
): { rows: BillProfitRow[]; totals: BillProfitTotals } => {
  const validInvoices = invoices.filter(
    inv => !inv.deletedAt && inv.status !== 'cancelled' && inv.status !== 'draft' && inv.type !== 'order'
  );

  let totalSales = 0;
  let totalCost = 0;
  let totalProfit = 0;
  let missingCostInvoiceCount = 0;
  let missingCostLineCount = 0;
  let unverifiedRevenue = 0;

  const rows: BillProfitRow[] = validInvoices.map(inv => {
    const isReturn = inv.type === 'return';
    const multiplier = isReturn ? -1 : 1;

    let invoiceCost = 0;
    let missingCount = 0;
    let lineUnverifiedNet = 0;

    for (const item of inv.items || []) {
      const qty = Number(item.quantity) || 0;
      const rawCost =
        item.purchasePrice !== undefined && item.purchasePrice !== null
          ? Number(item.purchasePrice)
          : (item as any).cost !== undefined && (item as any).cost !== null
          ? Number((item as any).cost)
          : NaN;

      if (Number.isFinite(rawCost) && rawCost >= 0) {
        invoiceCost += roundMoney(rawCost * qty);
      } else if (qty !== 0) {
        missingCount += 1;
        const lineNet =
          item.netAmount !== undefined
            ? Number(item.netAmount) || 0
            : (Number(item.total) || 0) - (Number(item.taxAmount) || 0);
        lineUnverifiedNet += roundMoney(Math.abs(lineNet));
      }
    }

    const netSales = roundMoney(
      inv.netAmount !== undefined
        ? Number(inv.netAmount) || 0
        : (Number(inv.grandTotal) || 0) - (Number(inv.taxAmount) || 0)
    );

    const finalNetSales = roundMoney(netSales * multiplier);
    const finalCost = roundMoney(invoiceCost * multiplier);
    const profit = roundMoney(finalNetSales - finalCost);
    const margin = finalNetSales !== 0 ? roundMoney((profit / finalNetSales) * 100) : 0;

    totalSales += finalNetSales;
    totalCost += finalCost;
    totalProfit += profit;

    const hasMissingCost = missingCount > 0;
    const invoiceUnverified = hasMissingCost
      ? roundMoney(lineUnverifiedNet > 0 ? lineUnverifiedNet : Math.abs(finalNetSales))
      : 0;

    if (hasMissingCost) {
      missingCostInvoiceCount += 1;
      missingCostLineCount += missingCount;
      unverifiedRevenue += invoiceUnverified;
    }

    return {
      id: inv.id || inv.invoiceNumber || '',
      invoiceNumber: inv.invoiceNumber || '-',
      date: inv.createdAt instanceof Date ? inv.createdAt : new Date(inv.createdAt || Date.now()),
      customerName: inv.customerName || 'Walk-in Customer',
      itemCount: (inv.items || []).length,
      netSales: finalNetSales,
      costAmount: finalCost,
      profit,
      marginPercent: margin,
      hasMissingCost,
      missingCostItemCount: missingCount,
      unverifiedNetSales: invoiceUnverified,
    };
  });

  return {
    rows,
    totals: {
      sales: roundMoney(totalSales),
      cost: roundMoney(totalCost),
      profit: roundMoney(totalProfit),
      missingCostInvoiceCount,
      missingCostLineCount,
      unverifiedRevenue: roundMoney(unverifiedRevenue),
    },
  };
};

export const useBillProfitData = (
  range: DateRange,
  customStartStr?: string,
  customEndStr?: string
) => {
  const { activeBranchId, activeBranch } = useAuth();
  const [data, setData] = useState<BillProfitRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [totals, setTotals] = useState<BillProfitTotals>({
    sales: 0,
    cost: 0,
    profit: 0,
    missingCostInvoiceCount: 0,
    missingCostLineCount: 0,
    unverifiedRevenue: 0,
  });

  useEffect(() => {
    let cancelled = false;
    const fetchData = async () => {
      setLoading(true);
      const { start, end } = resolveOverviewDateBounds(range, customStartStr, customEndStr);

      try {
        const isMaster = !!activeBranch?.isMaster;
        const invoices = await db.invoices
          .where('createdAt')
          .between(start, end, true, true)
          .and((inv: any) => (isMaster || inv.branchId === activeBranchId) && !inv.deletedAt)
          .toArray();

        if (cancelled) return;

        const result = calculateBillProfit(invoices);
        setData(result.rows);
        setTotals(result.totals);
      } catch (error) {
        console.error('Error fetching bill profit data:', error);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    fetchData();
    return () => {
      cancelled = true;
    };
  }, [range, customStartStr, customEndStr, activeBranchId, activeBranch?.isMaster]);

  return { data, loading, totals };
};
