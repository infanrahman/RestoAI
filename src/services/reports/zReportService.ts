import { db, getCurrentBranchId, type Shift, type Invoice, type CashEntry } from '../db';

export interface ZReportPaymentSummary {
  mode: string;
  count: number;
  amount: number;
}

export interface ZReportData {
  shift: Shift;
  isLive: boolean; // True if shift is currently OPEN (X-Reading)
  durationHours: number;
  invoiceCount: number;
  returnCount: number;
  grossSales: number;
  totalReturns: number;
  totalDiscounts: number;
  netSales: number;
  totalVat: number;
  payments: ZReportPaymentSummary[];
  cashReconciliation: {
    openingFloat: number;
    cashSales: number;
    cashIn: number;
    cashOut: number;
    expectedCash: number;
    actualCash: number;
    variance: number;
    status: 'exact' | 'over' | 'short';
  };
  cashEntries: CashEntry[];
  invoices: Invoice[];
}

export const zReportService = {
  /**
   * Lists shifts for the branch (most recent first).
   */
  async getShiftsList(limit: number = 30, branchId?: string): Promise<Shift[]> {
    const activeBranch = branchId || getCurrentBranchId();
    const shifts = await db.shifts
      .where('branchId')
      .equals(activeBranch)
      .filter(s => !s.deletedAt)
      .reverse()
      .sortBy('openTime');
    return shifts.slice(0, limit);
  },

  /**
   * Generates full Z-Report calculation for a given shift.
   */
  async generateZReport(shiftId?: string, branchId?: string): Promise<ZReportData | null> {
    const activeBranch = branchId || getCurrentBranchId();

    let shift: Shift | undefined;
    if (shiftId) {
      shift = await db.shifts.get(shiftId);
    } else {
      // Default to latest open shift or latest closed shift
      const allShifts = await this.getShiftsList(1, activeBranch);
      shift = allShifts[0];
    }

    if (!shift) return null;

    const isLive = shift.status === 'open';
    const closeTime = shift.closeTime || new Date();
    const durationMs = closeTime.getTime() - new Date(shift.openTime).getTime();
    const durationHours = Math.round((durationMs / (1000 * 60 * 60)) * 10) / 10;

    // 1. Invoices for this shift
    const invoices = await db.invoices
      .where('branchId')
      .equals(activeBranch)
      .filter(inv => !inv.deletedAt && (inv.shiftId === shift!.id || (!inv.shiftId && inv.createdAt >= shift!.openTime && inv.createdAt <= closeTime)))
      .toArray();

    let grossSales = 0;
    let totalReturns = 0;
    let totalDiscounts = 0;
    let totalVat = 0;
    let returnCount = 0;
    let invoiceCount = 0;

    const paymentMap: Record<string, { count: number; amount: number }> = {
      cash: { count: 0, amount: 0 },
      card: { count: 0, amount: 0 },
      upi: { count: 0, amount: 0 },
      credit: { count: 0, amount: 0 },
      split: { count: 0, amount: 0 }
    };

    invoices.forEach(inv => {
      const isReturn = inv.type === 'return';
      const grandTotal = inv.grandTotal || 0;
      const vat = inv.taxAmount || 0;
      const discount = inv.discountAmount || 0;

      totalDiscounts += discount;

      if (isReturn) {
        returnCount += 1;
        totalReturns += grandTotal;
        totalVat -= vat;
      } else {
        invoiceCount += 1;
        grossSales += grandTotal;
        totalVat += vat;

        const mode = (inv.paymentMode || 'cash').toLowerCase();
        if (!paymentMap[mode]) {
          paymentMap[mode] = { count: 0, amount: 0 };
        }
        paymentMap[mode].count += 1;
        paymentMap[mode].amount += grandTotal;
      }
    });

    const netSales = grossSales - totalReturns;

    const payments: ZReportPaymentSummary[] = Object.entries(paymentMap)
      .map(([mode, data]) => ({
        mode,
        count: data.count,
        amount: data.amount
      }))
      .filter(p => p.count > 0 || p.amount > 0);

    // 2. Cash Drawer additions / payouts (Cash entries during shift window)
    const cashEntries = await db.cashEntries
      .where('branchId')
      .equals(activeBranch)
      .filter(ce => !ce.deletedAt && ce.date >= shift!.openTime && ce.date <= closeTime)
      .toArray();

    let cashIn = 0;
    let cashOut = 0;
    cashEntries.forEach(ce => {
      if (ce.type === 'in') cashIn += ce.amount || 0;
      else cashOut += ce.amount || 0;
    });

    const cashSales = paymentMap.cash?.amount || 0;
    const openingFloat = shift.openingFloat || 0;
    const expectedCash = openingFloat + cashSales + cashIn - cashOut;
    const actualCash = shift.actualCash ?? (isLive ? expectedCash : 0);
    const variance = actualCash - expectedCash;

    let status: 'exact' | 'over' | 'short' = 'exact';
    if (variance > 0.05) status = 'over';
    else if (variance < -0.05) status = 'short';

    return {
      shift,
      isLive,
      durationHours,
      invoiceCount,
      returnCount,
      grossSales,
      totalReturns,
      totalDiscounts,
      netSales,
      totalVat,
      payments,
      cashReconciliation: {
        openingFloat,
        cashSales,
        cashIn,
        cashOut,
        expectedCash,
        actualCash,
        variance,
        status
      },
      cashEntries,
      invoices
    };
  }
};
