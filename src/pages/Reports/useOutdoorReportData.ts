import { useState, useEffect } from 'react';
import { db } from '../../services/db';
import { startOfDay, endOfDay, startOfWeek, endOfWeek, startOfMonth, endOfMonth, startOfYear, endOfYear } from 'date-fns';
import { useAuth } from '../../contexts/AuthContext';
import { isOutdoorZone, resolveInvoiceZone } from '../../services/deviceOrderService';

export type OutdoorDateRange = 'today' | 'week' | 'month' | 'year' | 'custom';

export interface OutdoorOrderRow {
  id: string;
  date: Date;
  invoiceNumber: string;
  tokenNumber?: string;
  tableNumber?: string;
  tableZone: string;
  waiterName?: string;
  orderSource?: string;
  deviceName?: string;
  deviceId?: string;
  orderType?: string;
  itemCount: number;
  grandTotal: number;
  paidAmount: number;
  remainingAmount: number;
  paymentMode: string;
  paymentStatus: string;
  status: string;
}

export interface OutdoorSummary {
  orderCount: number;
  deviceOrders: number;
  totalSales: number;
  paidTotal: number;
  pendingTotal: number;
  itemsSold: number;
}

export const useOutdoorReportData = (range: OutdoorDateRange, customStartStr?: string, customEndStr?: string) => {
  const { activeBranchId, activeBranch } = useAuth();
  const [rows, setRows] = useState<OutdoorOrderRow[]>([]);
  const [summary, setSummary] = useState<OutdoorSummary>({
    orderCount: 0,
    deviceOrders: 0,
    totalSales: 0,
    paidTotal: 0,
    pendingTotal: 0,
    itemsSold: 0,
  });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    const fetchData = async () => {
      setLoading(true);
      const now = new Date();
      let start: Date = startOfDay(now);
      let end: Date = endOfDay(now);

      const customStart = customStartStr ? new Date(customStartStr) : undefined;
      const customEnd = customEndStr ? new Date(customEndStr) : undefined;
      const safeStart = customStart && !isNaN(customStart.getTime()) ? customStart : undefined;
      const safeEnd = customEnd && !isNaN(customEnd.getTime()) ? customEnd : undefined;

      if (range === 'custom') {
        if (safeStart && safeEnd) {
          start = startOfDay(safeStart <= safeEnd ? safeStart : safeEnd);
          end = endOfDay(safeStart <= safeEnd ? safeEnd : safeStart);
        } else if (safeStart) {
          start = startOfDay(safeStart);
          end = endOfDay(safeStart);
        } else if (safeEnd) {
          start = startOfDay(safeEnd);
          end = endOfDay(safeEnd);
        }
      } else {
        switch (range) {
          case 'today': start = startOfDay(now); end = endOfDay(now); break;
          case 'week': start = startOfWeek(now, { weekStartsOn: 1 }); end = endOfWeek(now, { weekStartsOn: 1 }); break;
          case 'month': start = startOfMonth(now); end = endOfMonth(now); break;
          case 'year': start = startOfYear(now); end = endOfYear(now); break;
        }
      }

      try {
        const invoices = await db.invoices
          .where('createdAt')
          .between(start, end, true, true)
          .and((inv: any) => (activeBranch?.isMaster || inv.branchId === activeBranchId) && !inv.deletedAt)
          .toArray();

        const outdoor = invoices.filter((inv: any) => {
          if (inv.status === 'cancelled' || inv.status === 'draft') return false;
          if (inv.type === 'return') return false;
          return isOutdoorZone(resolveInvoiceZone(inv));
        });
        if (cancelled) return;

        const mapped: OutdoorOrderRow[] = outdoor
          .map((inv: any) => ({
            id: inv.id,
            date: new Date(inv.createdAt),
            invoiceNumber: inv.invoiceNumber || '-',
            tokenNumber: inv.tokenNumber,
            tableNumber: inv.tableNumber,
            tableZone: resolveInvoiceZone(inv) || 'Outdoor',
            waiterName: inv.waiterName,
            orderSource: inv.orderSource,
            deviceName: inv.deviceName,
            deviceId: inv.deviceId,
            orderType: inv.orderType,
            itemCount: (inv.items || []).reduce((s: number, it: any) => s + (Number(it.quantity) || 0), 0),
            grandTotal: Number(inv.grandTotal) || 0,
            paidAmount: Number(inv.paidAmount) || 0,
            remainingAmount: Number(inv.remainingAmount) || 0,
            paymentMode: inv.paymentMode || '-',
            paymentStatus: inv.paymentStatus || 'pending',
            status: inv.status || 'pending',
          }))
          .sort((a, b) => b.date.getTime() - a.date.getTime());

        const totalSales = mapped.reduce((s, r) => s + r.grandTotal, 0);
        const paidTotal = mapped.reduce((s, r) => s + (r.paymentStatus === 'paid' ? r.grandTotal : r.paidAmount), 0);
        const pendingTotal = mapped.reduce((s, r) => s + (r.paymentStatus === 'paid' ? 0 : (r.remainingAmount || Math.max(0, r.grandTotal - r.paidAmount))), 0);

        setRows(mapped);
        setSummary({
          orderCount: mapped.length,
          deviceOrders: mapped.filter(r => r.orderSource === 'device').length,
          totalSales: Number(totalSales.toFixed(2)),
          paidTotal: Number(paidTotal.toFixed(2)),
          pendingTotal: Number(pendingTotal.toFixed(2)),
          itemsSold: mapped.reduce((s, r) => s + r.itemCount, 0),
        });
      } catch (e) {
        console.error('Outdoor report error:', e);
        if (!cancelled) setRows([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    fetchData();
    return () => { cancelled = true; };
  }, [range, customStartStr, customEndStr, activeBranchId, activeBranch?.isMaster]);

  return { rows, summary, loading };
};
