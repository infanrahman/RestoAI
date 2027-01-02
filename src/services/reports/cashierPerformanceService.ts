import { db, getCurrentBranchId, type User } from '../db';
import { startOfDay, endOfDay } from 'date-fns';

export interface CashierMetrics {
  user: User;
  totalInvoices: number;
  totalSales: number;
  averageTicket: number;
  totalDiscounts: number;
  discountRate: number; // percentage
  discountedInvoicesCount: number;
  voidCount: number;
  voidTotalAmount: number;
  returnCount: number;
  returnTotalAmount: number;
  returnRate: number; // percentage
  shiftsCount: number;
  totalCashDiscrepancy: number; // sum of (actualCash - expectedCash)
  riskScore: 'Low' | 'Medium' | 'High';
  riskReasons: string[];
}

export interface IncidentRecord {
  id: string;
  type: 'void' | 'high_discount' | 'refund' | 'cash_shortage';
  date: Date;
  cashierName: string;
  referenceNumber: string;
  amount: number;
  notes?: string;
}

export interface CashierPerformanceReportData {
  period: { from: Date; to: Date };
  cashiers: CashierMetrics[];
  totalTeamSales: number;
  totalTeamVoids: number;
  totalTeamDiscounts: number;
  totalTeamRefunds: number;
  incidents: IncidentRecord[];
}

export const cashierPerformanceService = {
  async getPerformanceReport(startDate?: Date | string, endDate?: Date | string, branchId?: string, isMaster = false): Promise<CashierPerformanceReportData> {
    const activeBranch = branchId || getCurrentBranchId();
    const start = startDate ? (startDate instanceof Date ? startDate : new Date(startDate)) : startOfDay(new Date());
    const end = endDate ? (endDate instanceof Date ? endDate : new Date(endDate)) : endOfDay(new Date());

    // 1. Get all users
    const allUsers = await db.users.filter(u => !u.deletedAt).toArray();

    // 2. Get all invoices (including soft-deleted/cancelled for void tracking; excluding draft/order)
    const invSource = isMaster ? db.invoices : db.invoices.where('branchId').equals(activeBranch);
    const shiftSource = isMaster ? db.shifts : db.shifts.where('branchId').equals(activeBranch);

    const allInvoices = await invSource
      .filter(inv => {
        if (inv.status === 'draft' || inv.type === 'order') return false;
        const d = new Date(inv.createdAt || inv.updatedAt || Date.now());
        return d >= start && d <= end;
      })
      .toArray();

    // 3. Get all shifts in period
    const shifts = await shiftSource
      .filter(s => {
        if (s.deletedAt) return false;
        const open = new Date(s.openTime);
        return open >= start && open <= end;
      })
      .toArray();

    // Build shift and user lookup maps
    const shiftUserMap: Record<string, string> = {};
    shifts.forEach(s => {
      shiftUserMap[s.id] = s.username;
    });
    const userIdToUsername: Record<string, string> = {};
    allUsers.forEach(u => {
      if (u.id) userIdToUsername[u.id] = u.username;
    });

    const incidents: IncidentRecord[] = [];

    // Group invoices by user/cashier
    const userInvoiceMap: Record<string, typeof allInvoices> = {};
    const userVoidMap: Record<string, typeof allInvoices> = {};

    allInvoices.forEach(inv => {
      let cashierUsername = '';
      if (inv.cashierName) {
        cashierUsername = inv.cashierName;
      } else if (inv.cashierId && userIdToUsername[inv.cashierId]) {
        cashierUsername = userIdToUsername[inv.cashierId];
      } else if (inv.shiftId && shiftUserMap[inv.shiftId]) {
        cashierUsername = shiftUserMap[inv.shiftId];
      } else {
        cashierUsername = allUsers[0]?.username || 'admin';
      }

      if (inv.deletedAt || inv.status === 'cancelled') {
        if (!userVoidMap[cashierUsername]) userVoidMap[cashierUsername] = [];
        userVoidMap[cashierUsername].push(inv);

        incidents.push({
          id: inv.id,
          type: 'void',
          date: new Date(inv.deletedAt || inv.updatedAt || inv.createdAt),
          cashierName: cashierUsername,
          referenceNumber: inv.invoiceNumber || 'VOID',
          amount: inv.grandTotal || 0,
          notes: inv.status === 'cancelled' ? 'Invoice cancelled/voided' : 'Invoice voided/deleted'
        });
      } else {
        if (!userInvoiceMap[cashierUsername]) userInvoiceMap[cashierUsername] = [];
        userInvoiceMap[cashierUsername].push(inv);

        // Check for high discount incident (e.g. discount > 15% or > 50)
        const disc = inv.discountAmount || 0;
        const total = inv.grandTotal || 0;
        if (disc > 50 || (total > 0 && disc / (total + disc) > 0.15)) {
          incidents.push({
            id: inv.id,
            type: 'high_discount',
            date: new Date(inv.createdAt),
            cashierName: cashierUsername,
            referenceNumber: inv.invoiceNumber,
            amount: disc,
            notes: `High discount applied: ${disc}`
          });
        }

        // Check for refund incident
        if (inv.type === 'return') {
          incidents.push({
            id: inv.id,
            type: 'refund',
            date: new Date(inv.createdAt),
            cashierName: cashierUsername,
            referenceNumber: inv.invoiceNumber,
            amount: total,
            notes: `Refund processed: ${inv.originalInvoiceNumber ? `for ${inv.originalInvoiceNumber}` : ''}`
          });
        }
      }
    });

    // Check shifts for cash shortages
    shifts.forEach(s => {
      if (s.status === 'closed' && s.expectedCash !== undefined && s.actualCash !== undefined) {
        const diff = s.actualCash - s.expectedCash;
        if (diff < -10) { // shortage > 10
          incidents.push({
            id: s.id,
            type: 'cash_shortage',
            date: s.closeTime || s.openTime,
            cashierName: s.username,
            referenceNumber: `Shift #${s.id.slice(0, 8)}`,
            amount: Math.abs(diff),
            notes: `Drawer shortage: Short by ${Math.abs(diff).toFixed(2)}`
          });
        }
      }
    });

    // Calculate metrics per user
    const cashiers: CashierMetrics[] = allUsers.map(user => {
      const activeInvoices = userInvoiceMap[user.username] || [];
      const voidInvoices = userVoidMap[user.username] || [];
      const userShifts = shifts.filter(s => s.username === user.username || s.userId === user.id);

      let totalSales = 0;
      let totalDiscounts = 0;
      let discountedInvoicesCount = 0;
      let returnCount = 0;
      let returnTotalAmount = 0;

      activeInvoices.forEach(inv => {
        if (inv.type === 'return') {
          returnCount += 1;
          returnTotalAmount += inv.grandTotal || 0;
        } else {
          totalSales += inv.grandTotal || 0;
          if (inv.discountAmount && inv.discountAmount > 0) {
            totalDiscounts += inv.discountAmount;
            discountedInvoicesCount += 1;
          }
        }
      });

      const totalInvoices = activeInvoices.filter(i => i.type !== 'return').length;
      const averageTicket = totalInvoices > 0 ? totalSales / totalInvoices : 0;
      const discountRate = totalSales > 0 ? (totalDiscounts / (totalSales + totalDiscounts)) * 100 : 0;
      const returnRate = totalSales > 0 ? (returnTotalAmount / totalSales) * 100 : 0;

      const voidCount = voidInvoices.length;
      const voidTotalAmount = voidInvoices.reduce((s, i) => s + (i.grandTotal || 0), 0);

      let totalCashDiscrepancy = 0;
      userShifts.forEach(s => {
        if (s.actualCash !== undefined && s.expectedCash !== undefined) {
          totalCashDiscrepancy += (s.actualCash - s.expectedCash);
        }
      });

      // Risk score calculation
      const riskReasons: string[] = [];
      let riskScore: 'Low' | 'Medium' | 'High' = 'Low';

      if (voidCount >= 3 || voidTotalAmount > 200) {
        riskReasons.push(`High void rate (${voidCount} voids totaling ${voidTotalAmount.toFixed(2)})`);
      }
      if (returnRate > 7) {
        riskReasons.push(`High refund ratio (${returnRate.toFixed(1)}% of sales)`);
      }
      if (discountRate > 12) {
        riskReasons.push(`Above average discount rate (${discountRate.toFixed(1)}%)`);
      }
      if (totalCashDiscrepancy < -30) {
        riskReasons.push(`Cumulative drawer shortage (${Math.abs(totalCashDiscrepancy).toFixed(2)})`);
      }

      if (riskReasons.length >= 2 || totalCashDiscrepancy < -80 || returnRate > 15) {
        riskScore = 'High';
      } else if (riskReasons.length === 1) {
        riskScore = 'Medium';
      }

      return {
        user,
        totalInvoices,
        totalSales,
        averageTicket,
        totalDiscounts,
        discountRate,
        discountedInvoicesCount,
        voidCount,
        voidTotalAmount,
        returnCount,
        returnTotalAmount,
        returnRate,
        shiftsCount: userShifts.length,
        totalCashDiscrepancy,
        riskScore,
        riskReasons
      };
    }).sort((a, b) => b.totalSales - a.totalSales);

    const totalTeamSales = cashiers.reduce((s, c) => s + c.totalSales, 0);
    const totalTeamVoids = cashiers.reduce((s, c) => s + c.voidCount, 0);
    const totalTeamDiscounts = cashiers.reduce((s, c) => s + c.totalDiscounts, 0);
    const totalTeamRefunds = cashiers.reduce((s, c) => s + c.returnTotalAmount, 0);

    return {
      period: { from: start, to: end },
      cashiers,
      totalTeamSales,
      totalTeamVoids,
      totalTeamDiscounts,
      totalTeamRefunds,
      incidents: incidents.sort((a, b) => b.date.getTime() - a.date.getTime())
    };
  }
};
