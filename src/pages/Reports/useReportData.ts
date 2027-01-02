import { useState, useEffect } from 'react';
import { db } from '../../services/db';
import { useAuth } from '../../contexts/AuthContext';
import {
  calculateBusinessOverview,
  resolveOverviewDateBounds,
  type BusinessOverviewMetrics,
  type OverviewDateRange,
} from '../../services/reports/businessOverviewService';

export type DateRange = OverviewDateRange;

export interface ReportData extends BusinessOverviewMetrics {
  loading: boolean;
}

const createEmptyOverview = (): ReportData => ({
  ...calculateBusinessOverview({
    invoices: [],
    expenses: [],
    items: [],
    range: 'week',
    start: new Date(),
    end: new Date(),
  }),
  loading: true,
});

export const useReportData = (
  range: DateRange,
  customStartStr?: string,
  customEndStr?: string,
  enabled = true
) => {
  const { activeBranchId, activeBranch } = useAuth();
  const [data, setData] = useState<ReportData>(createEmptyOverview);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;

    const fetchData = async () => {
      setData(prev => ({ ...prev, loading: true }));

      const now = new Date();
      const { start, end } = resolveOverviewDateBounds(range, customStartStr, customEndStr, now);

      try {
        const isMaster = !!activeBranch?.isMaster;

        const [invoices, expenses, allItems] = await Promise.all([
          db.invoices
            .where('createdAt')
            .between(start, end, true, true)
            .and((inv: any) => (isMaster || inv.branchId === activeBranchId) && !inv.deletedAt)
            .toArray(),
          db.expenses
            .where('date')
            .between(start, end, true, true)
            .and((exp: any) => (isMaster || exp.branchId === activeBranchId) && !exp.deletedAt)
            .toArray(),
          (isMaster ? db.items : db.items.where('branchId').equals(activeBranchId))
            .filter((i: any) => !i.deletedAt)
            .toArray(),
        ]);

        if (cancelled) return;

        const metrics = calculateBusinessOverview({
          invoices,
          expenses,
          items: allItems,
          range,
          start,
          end,
          now,
        });

        setData({
          ...metrics,
          loading: false,
        });
      } catch (error) {
        console.error('Error fetching report data:', error);
        if (!cancelled) {
          setData(prev => ({ ...prev, loading: false }));
        }
      }
    };

    fetchData();
    return () => {
      cancelled = true;
    };
  }, [range, customStartStr, customEndStr, activeBranchId, activeBranch?.isMaster, enabled]);

  return data;
};
