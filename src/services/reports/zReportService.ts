import { db, getCurrentBranchId, type Shift, type Invoice, type CashEntry } from '../db';
import { roundMoney } from './businessOverviewService';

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
  async getShiftsList(limit: number = 30, branchId?: string, isMaster = false): Promise<Shift[]> {
    const activeBranch = branchId || getCurrentBranchId();
    const shifts = isMaster
      ? await db.shifts.filter(s => !s.deletedAt).toArray()
      : await db.shifts.where('branchId').equals(activeBranch).filter(s => !s.deletedAt).toArray();
    shifts.sort((a, b) => new Date(b.openTime).getTime() - new Date(a.openTime).getTime());
    return shifts.slice(0, limit);
  },

  /**
   * Generates full Z-Report calculation for a given shift.
   */
  async generateZReport(shiftId?: string, branchId?: string, isMaster = false): Promise<ZReportData | null> {
    const activeBranch = branchId || getCurrentBranchId();

    let shift: Shift | undefined;
    if (shiftId) {
      shift = await db.shifts.get(shiftId);
    } else {
      // Default to latest open shift or latest closed shift
      const allShifts = await this.getShiftsList(1, activeBranch, isMaster);
      shift = allShifts[0];
    }

    if (!shift) return null;
    const shiftBranch = shift.branchId || activeBranch;

    const isLive = shift.status === 'open';
    const openTime = new Date(shift.openTime);
    const closeTime = shift.closeTime ? new Date(shift.closeTime) : new Date();
    const durationMs = Math.max(0, closeTime.getTime() - openTime.getTime());
    const durationHours = Math.round((durationMs / (1000 * 60 * 60)) * 10) / 10;

    // 1. Invoices for this shift (exclude cancelled, draft, and unbilled orders)
    const invoices = await db.invoices
      .where('branchId')
      .equals(shiftBranch)
      .filter(inv => {
        if (inv.deletedAt || inv.status === 'cancelled' || inv.status === 'draft' || inv.type === 'order') {
          return false;
        }
        if (inv.shiftId) return inv.shiftId === shift!.id;
        const created = new Date(inv.createdAt);
        return created >= openTime && created <= closeTime;
      })
      .toArray();

    let grossSales = 0;
    let totalReturns = 0;
    let totalDiscounts = 0;
    let totalVat = 0;
    let returnCount = 0;
    let invoiceCount = 0;
    let cashReturns = 0;
    let splitCashSales = 0;

    const paymentMap: Record<string, { count: number; amount: number }> = {
      cash: { count: 0, amount: 0 },
      card: { count: 0, amount: 0 },
      upi: { count: 0, amount: 0 },
      credit: { count: 0, amount: 0 },
      split: { count: 0, amount: 0 }
    };

    invoices.forEach(inv => {
      const isReturn = inv.type === 'return';
      const grandTotal = roundMoney(inv.grandTotal || 0);
      const vat = roundMoney(inv.taxAmount || 0);
      const discount = roundMoney(inv.discountAmount || 0);

      if (isReturn) {
        returnCount += 1;
        totalReturns += grandTotal;
        totalVat -= vat;
        const mode = (inv.paymentMode || 'cash').toLowerCase();
        if (mode === 'cash') {
          cashReturns += roundMoney(inv.paidAmount ?? grandTotal);
        } else if (mode === 'split') {
          cashReturns += roundMoney(inv.splitCashAmount || 0);
        }
      } else {
        totalDiscounts += discount;
        invoiceCount += 1;
        grossSales += grandTotal;
        totalVat += vat;

        const mode = (inv.paymentMode || 'cash').toLowerCase();
        if (!paymentMap[mode]) {
          paymentMap[mode] = { count: 0, amount: 0 };
        }
        paymentMap[mode].count += 1;
        paymentMap[mode].amount = roundMoney(paymentMap[mode].amount + grandTotal);
        if (mode === 'split') {
          splitCashSales += roundMoney(inv.splitCashAmount || 0);
        }
      }
    });

    grossSales = roundMoney(grossSales);
    totalReturns = roundMoney(totalReturns);
    totalDiscounts = roundMoney(totalDiscounts);
    totalVat = roundMoney(totalVat);
    const netSales = roundMoney(grossSales - totalReturns);

    const payments: ZReportPaymentSummary[] = Object.entries(paymentMap)
      .map(([mode, data]) => ({
        mode,
        count: data.count,
        amount: roundMoney(data.amount)
      }))
      .filter(p => p.count > 0 || p.amount > 0);

    // 2. Cash Drawer additions / payouts (Cash entries during shift window)
    const cashEntries = await db.cashEntries
      .where('branchId')
      .equals(shiftBranch)
      .filter(ce => {
        if (ce.deletedAt) return false;
        const ceDate = new Date(ce.date);
        return ceDate >= openTime && ceDate <= closeTime;
      })
      .toArray();

    let cashIn = 0;
    let cashOut = 0;
    cashEntries.forEach(ce => {
      if (ce.type === 'in') cashIn += ce.amount || 0;
      else cashOut += ce.amount || 0;
    });

    cashIn = roundMoney(cashIn);
    cashOut = roundMoney(cashOut);
    const cashSales = roundMoney((paymentMap.cash?.amount || 0) + splitCashSales - cashReturns);
    const openingFloat = roundMoney(shift.openingFloat || 0);
    const expectedCash = roundMoney(openingFloat + cashSales + cashIn - cashOut);
    const actualCash = roundMoney(shift.actualCash ?? (isLive ? expectedCash : 0));
    const variance = roundMoney(actualCash - expectedCash);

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
