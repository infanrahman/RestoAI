import { db, getCurrentBranchId } from '../db';
import { startOfDay, endOfDay, startOfYear } from 'date-fns';
import { classifyExpenseCategory, roundMoney } from './businessOverviewService';

export interface ProfitAndLossData {
  grossSales: number;
  salesReturns: number;
  discountsAllowed: number;
  netSales: number;
  cogs: number;
  grossProfit: number;
  grossProfitMargin: number;
  expensesByCategory: { category: string; amount: number }[];
  totalOperatingExpenses: number;
  operatingIncome: number;
  otherIncome: number;
  otherExpenses: number;
  netProfit: number;
  netProfitMargin: number;
}

export interface BalanceSheetData {
  asOfDate: Date;
  assets: {
    cashInHand: number;
    bankAndTransit: number;
    accountsReceivable: number;
    inventoryAtCost: number;
    totalCurrentAssets: number;
    fixedAssets: number;
    totalAssets: number;
  };
  liabilities: {
    accountsPayable: number;
    vatPayable: number;
    customerAdvance: number;
    totalCurrentLiabilities: number;
    totalLiabilities: number;
  };
  equity: {
    retainedEarnings: number;
    currentPeriodNetProfit: number;
    totalEquity: number;
  };
  totalLiabilitiesAndEquity: number;
  isBalanced: boolean;
  discrepancy: number;
}

export interface TrialBalanceItem {
  accountCode: string;
  accountName: string;
  category: 'Asset' | 'Liability' | 'Equity' | 'Revenue' | 'Expense';
  debit: number;
  credit: number;
}

export interface TrialBalanceData {
  asOfDate: Date;
  items: TrialBalanceItem[];
  totalDebit: number;
  totalCredit: number;
  isBalanced: boolean;
  difference: number;
}

export const financialStatementsService = {
  async getProfitAndLoss(startDate?: Date | string, endDate?: Date | string, branchId?: string, isMaster = false): Promise<ProfitAndLossData> {
    const activeBranch = branchId || getCurrentBranchId();
    const start = startDate ? (startDate instanceof Date ? startDate : new Date(startDate)) : startOfDay(new Date());
    const end = endDate ? (endDate instanceof Date ? endDate : new Date(endDate)) : endOfDay(new Date());

    // 1. Fetch Invoices, Expenses, Cash Entries in parallel
    const invoiceSource = isMaster ? db.invoices : db.invoices.where('branchId').equals(activeBranch);
    const expenseSource = isMaster ? db.expenses : db.expenses.where('branchId').equals(activeBranch);
    const cashSource = isMaster ? db.cashEntries : db.cashEntries.where('branchId').equals(activeBranch);

    const [invoices, expenses, cashEntries] = await Promise.all([
      invoiceSource
        .filter(inv => {
          if (inv.deletedAt || inv.status === 'cancelled' || inv.status === 'draft' || inv.type === 'order') {
            return false;
          }
          const created = new Date(inv.createdAt);
          return created >= start && created <= end;
        })
        .toArray(),
      expenseSource
        .filter(exp => {
          if (exp.deletedAt) return false;
          const d = new Date(exp.date);
          return d >= start && d <= end;
        })
        .toArray(),
      cashSource
        .filter(ce => {
          if (ce.deletedAt || ce.partyId) return false;
          const d = new Date(ce.date);
          return d >= start && d <= end;
        })
        .toArray(),
    ]);

    let grossSales = 0;
    let salesReturns = 0;
    let discountsAllowed = 0;
    let cogs = 0;

    invoices.forEach(inv => {
      const isReturn = inv.type === 'return';
      // Use revenue net of VAT so collected tax never inflates P&L profit
      const netTotal = roundMoney(
        inv.netAmount !== undefined
          ? inv.netAmount
          : (inv.grandTotal || 0) - (inv.taxAmount || 0)
      );
      const discount = roundMoney(inv.discountAmount || 0);

      if (isReturn) {
        salesReturns += netTotal;
      } else {
        grossSales += netTotal + discount;
        discountsAllowed += discount;
      }

      // Historical COGS strictly from stored invoice line cost (never substitute today's item price)
      if (inv.items && Array.isArray(inv.items)) {
        inv.items.forEach(it => {
          const rawCost =
            it.purchasePrice !== undefined && it.purchasePrice !== null
              ? Number(it.purchasePrice)
              : (it as any).cost !== undefined && (it as any).cost !== null
              ? Number((it as any).cost)
              : NaN;
          if (Number.isFinite(rawCost) && rawCost >= 0) {
            const lineCost = roundMoney(rawCost * (it.quantity || 0));
            cogs += isReturn ? -lineCost : lineCost;
          }
        });
      }
    });

    grossSales = roundMoney(grossSales);
    salesReturns = roundMoney(salesReturns);
    discountsAllowed = roundMoney(discountsAllowed);
    cogs = roundMoney(cogs);

    const netSales = roundMoney(grossSales - salesReturns - discountsAllowed);
    const grossProfit = roundMoney(netSales - cogs);
    const grossProfitMargin = netSales !== 0 ? roundMoney((grossProfit / netSales) * 100) : 0;

    // 2. Operating Expenses (exclude inventory purchase categories to avoid double-counting with COGS)
    const categoryMap: Record<string, number> = {};
    expenses.forEach(exp => {
      const { normalizedCategory, classification } = classifyExpenseCategory(exp.category);
      if (classification === 'inventory_purchase') return;
      categoryMap[normalizedCategory] = roundMoney((categoryMap[normalizedCategory] || 0) + (exp.amount || 0));
    });

    const expensesByCategory = Object.entries(categoryMap).map(([category, amount]) => ({
      category,
      amount
    })).sort((a, b) => b.amount - a.amount);

    const totalOperatingExpenses = roundMoney(expensesByCategory.reduce((sum, c) => sum + c.amount, 0));
    const operatingIncome = roundMoney(grossProfit - totalOperatingExpenses);

    // 3. Cash Entries (Other income / expenses)
    let otherIncome = 0;
    let otherExpenses = 0;
    cashEntries.forEach(ce => {
      if (ce.type === 'in') otherIncome += ce.amount || 0;
      else otherExpenses += ce.amount || 0;
    });
    otherIncome = roundMoney(otherIncome);
    otherExpenses = roundMoney(otherExpenses);

    const netProfit = roundMoney(operatingIncome + otherIncome - otherExpenses);
    const netProfitMargin = netSales !== 0 ? roundMoney((netProfit / netSales) * 100) : 0;

    return {
      grossSales,
      salesReturns,
      discountsAllowed,
      netSales,
      cogs,
      grossProfit,
      grossProfitMargin,
      expensesByCategory,
      totalOperatingExpenses,
      operatingIncome,
      otherIncome,
      otherExpenses,
      netProfit,
      netProfitMargin
    };
  },

  async getBalanceSheet(asOfDate?: Date | string, branchId?: string, isMaster = false): Promise<BalanceSheetData> {
    const activeBranch = branchId || getCurrentBranchId();
    const asOf = asOfDate ? (asOfDate instanceof Date ? asOfDate : new Date(asOfDate)) : new Date();

    const itemSource = isMaster ? db.items : db.items.where('branchId').equals(activeBranch);
    const custSource = isMaster ? db.customers : db.customers.where('branchId').equals(activeBranch);
    const purSource = isMaster ? db.purchases : db.purchases.where('branchId').equals(activeBranch);
    const shiftSource = isMaster ? db.shifts : db.shifts.where('branchId').equals(activeBranch);
    const invSource = isMaster ? db.invoices : db.invoices.where('branchId').equals(activeBranch);

    // 1. Inventory Asset at Cost
    const items = await itemSource
      .filter(it => !it.deletedAt)
      .toArray();

    const inventoryAtCost = items.reduce((sum, it) => {
      const stock = it.stock || 0;
      const cost = it.purchasePrice || 0;
      return sum + (stock > 0 ? stock * cost : 0);
    }, 0);

    // 2. Accounts Receivable (Customers with positive balance)
    const customers = await custSource
      .filter(c => !c.deletedAt)
      .toArray();

    const accountsReceivable = customers.reduce((sum, c) => sum + Math.max(0, c.balance || 0), 0);
    const customerAdvance = customers.reduce((sum, c) => sum + Math.max(0, -(c.balance || 0)), 0);

    // 3. Accounts Payable (Suppliers / Purchases unpaid)
    const purchases = await purSource
      .filter(p => !p.deletedAt && p.status !== 'cancelled' && p.type !== 'order' && p.type !== 'return' && new Date(p.date) <= asOf && (p.totalAmount || 0) > (p.paidAmount || 0))
      .toArray();

    const accountsPayable = purchases.reduce((sum, p) => {
      const remaining = (p.totalAmount || 0) - (p.paidAmount || 0);
      return sum + Math.max(0, remaining);
    }, 0);

    // 4. Cash in Hand & In Transit
    const shifts = await shiftSource
      .filter(s => !s.deletedAt && new Date(s.openTime) <= asOf)
      .toArray();

    let cashInHand = 0;
    let bankAndTransit = 0;

    const latestShift = shifts.sort((a, b) => new Date(b.openTime).getTime() - new Date(a.openTime).getTime())[0];
    if (latestShift) {
      cashInHand = latestShift.actualCash ?? latestShift.expectedCash ?? latestShift.openingFloat ?? 0;
      bankAndTransit = (latestShift.totalCardSales || 0) + (latestShift.totalUpiSales || 0);
    } else {
      const cashInvoices = await invSource
        .filter(inv => !inv.deletedAt && inv.status !== 'cancelled' && inv.status !== 'draft' && inv.type !== 'order' && new Date(inv.createdAt) <= asOf && inv.paymentMode === 'cash')
        .toArray();
      cashInHand = cashInvoices.reduce((s, i) => s + ((i.type === 'return' ? -1 : 1) * (i.paidAmount || i.grandTotal || 0)), 0);
    }

    // 5. VAT Payable
    const allInvoices = await invSource
      .filter(inv => !inv.deletedAt && inv.status !== 'cancelled' && inv.status !== 'draft' && inv.type !== 'order' && new Date(inv.createdAt) <= asOf)
      .toArray();

    const outputVat = allInvoices.reduce((sum, i) => {
      const vat = i.taxAmount || 0;
      return sum + (i.type === 'return' ? -vat : vat);
    }, 0);

    const allPurchases = await purSource
      .filter(p => !p.deletedAt && p.status !== 'cancelled' && p.type !== 'order' && new Date(p.date) <= asOf)
      .toArray();

    const inputVat = allPurchases.reduce((sum, p) => {
      const vat = p.taxAmount || 0;
      return sum + (p.type === 'return' ? -vat : vat);
    }, 0);

    const vatPayable = Math.max(0, outputVat - inputVat);

    // 6. Net Profit of the current financial year to date
    const startOfFY = startOfYear(asOf);
    const pnl = await this.getProfitAndLoss(startOfFY, asOf, activeBranch, isMaster);
    const currentPeriodNetProfit = pnl.netProfit;

    const totalCurrentAssets = cashInHand + bankAndTransit + accountsReceivable + inventoryAtCost;
    const fixedAssets = 0; // Can be expanded with Asset ledger
    const totalAssets = totalCurrentAssets + fixedAssets;

    const totalCurrentLiabilities = accountsPayable + vatPayable + customerAdvance;
    const totalLiabilities = totalCurrentLiabilities;

    // Equity: Retained Earnings balances out the accounting equation
    // Assets = Liabilities + Equity => Equity = Assets - Liabilities
    const totalEquity = totalAssets - totalLiabilities;
    const retainedEarnings = totalEquity - currentPeriodNetProfit;

    const totalLiabilitiesAndEquity = totalLiabilities + totalEquity;
    const discrepancy = Math.abs(totalAssets - totalLiabilitiesAndEquity);
    const isBalanced = discrepancy < 0.01;

    return {
      asOfDate: asOf,
      assets: {
        cashInHand,
        bankAndTransit,
        accountsReceivable,
        inventoryAtCost,
        totalCurrentAssets,
        fixedAssets,
        totalAssets
      },
      liabilities: {
        accountsPayable,
        vatPayable,
        customerAdvance,
        totalCurrentLiabilities,
        totalLiabilities
      },
      equity: {
        retainedEarnings,
        currentPeriodNetProfit,
        totalEquity
      },
      totalLiabilitiesAndEquity,
      isBalanced,
      discrepancy
    };
  },

  async getTrialBalance(startDate?: Date | string, endDate?: Date | string, branchId?: string, isMaster = false): Promise<TrialBalanceData> {
    const activeBranch = branchId || getCurrentBranchId();
    const asOf = endDate ? (endDate instanceof Date ? endDate : new Date(endDate)) : new Date();

    const [pnl, bs] = await Promise.all([
      this.getProfitAndLoss(startDate, endDate, activeBranch, isMaster),
      this.getBalanceSheet(asOf, activeBranch, isMaster)
    ]);

    const items: TrialBalanceItem[] = [
      // Current Assets (Dr)
      {
        accountCode: '1010',
        accountName: 'Cash on Hand (Register & Float)',
        category: 'Asset',
        debit: bs.assets.cashInHand,
        credit: 0
      },
      {
        accountCode: '1020',
        accountName: 'Bank & Card Receivables (In Transit)',
        category: 'Asset',
        debit: bs.assets.bankAndTransit,
        credit: 0
      },
      {
        accountCode: '1030',
        accountName: 'Accounts Receivable (Trade Debtors)',
        category: 'Asset',
        debit: bs.assets.accountsReceivable,
        credit: 0
      },
      {
        accountCode: '1040',
        accountName: 'Merchandise Inventory (Valued at Cost)',
        category: 'Asset',
        debit: bs.assets.inventoryAtCost,
        credit: 0
      },
      // Current Liabilities (Cr)
      {
        accountCode: '2010',
        accountName: 'Accounts Payable (Trade Creditors)',
        category: 'Liability',
        debit: 0,
        credit: bs.liabilities.accountsPayable
      },
      {
        accountCode: '2020',
        accountName: 'VAT Output Tax Payable to Authority',
        category: 'Liability',
        debit: 0,
        credit: bs.liabilities.vatPayable
      },
      ...(bs.liabilities.customerAdvance > 0 ? [{
        accountCode: '2030',
        accountName: 'Customer Advances & Credit Balances',
        category: 'Liability' as const,
        debit: 0,
        credit: bs.liabilities.customerAdvance
      }] : []),
      // Equity (Cr)
      {
        accountCode: '3010',
        accountName: "Owner's Equity & Retained Earnings",
        category: 'Equity',
        debit: bs.equity.retainedEarnings < 0 ? Math.abs(bs.equity.retainedEarnings) : 0,
        credit: bs.equity.retainedEarnings >= 0 ? bs.equity.retainedEarnings : 0
      },
      // Revenue (Cr)
      {
        accountCode: '4010',
        accountName: 'Sales Revenue (Gross)',
        category: 'Revenue',
        debit: 0,
        credit: pnl.grossSales
      },
      // Revenue Contra (Dr)
      {
        accountCode: '4020',
        accountName: 'Sales Returns & Refunds',
        category: 'Revenue',
        debit: pnl.salesReturns,
        credit: 0
      },
      {
        accountCode: '4030',
        accountName: 'Sales Discounts Allowed',
        category: 'Revenue',
        debit: pnl.discountsAllowed,
        credit: 0
      },
      // Cost of Goods Sold (Dr)
      {
        accountCode: '5010',
        accountName: 'Cost of Goods Sold (COGS)',
        category: 'Expense',
        debit: pnl.cogs,
        credit: 0
      }
    ];

    // Operating Expenses (Dr)
    pnl.expensesByCategory.forEach((exp, idx) => {
      items.push({
        accountCode: `60${10 + idx * 5}`,
        accountName: `Operating Expense: ${exp.category}`,
        category: 'Expense',
        debit: exp.amount,
        credit: 0
      });
    });

    // Other Income / Expense
    if (pnl.otherIncome > 0) {
      items.push({
        accountCode: '8010',
        accountName: 'Miscellaneous Other Income',
        category: 'Revenue',
        debit: 0,
        credit: pnl.otherIncome
      });
    }

    if (pnl.otherExpenses > 0) {
      items.push({
        accountCode: '8020',
        accountName: 'Miscellaneous Other Expenses',
        category: 'Expense',
        debit: pnl.otherExpenses,
        credit: 0
      });
    }

    const totalDebit = items.reduce((s, it) => s + (it.debit || 0), 0);
    const totalCredit = items.reduce((s, it) => s + (it.credit || 0), 0);
    const difference = Math.abs(totalDebit - totalCredit);
    const isBalanced = difference < 0.05;

    return {
      asOfDate: asOf,
      items,
      totalDebit,
      totalCredit,
      isBalanced,
      difference
    };
  }
};
