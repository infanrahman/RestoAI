import { db, getCurrentBranchId, type Invoice, type Customer } from './db';
import { startOfDay, endOfDay } from 'date-fns';
import { Share } from '@capacitor/share';
import { classifyExpenseCategory, roundMoney } from './reports/businessOverviewService';

export interface WhatsAppConfig {
  enabled: boolean;
  provider: 'ultramsg' | 'twilio' | 'custom' | 'direct';
  apiKey?: string;
  instanceId?: string; // For UltraMsg
  template?: string;
  portalUrl?: string;
}

export interface ScheduledReportConfig {
  enabled: boolean;
  ownerPhone: string;
  ownerEmail: string;
  channel: 'whatsapp' | 'email' | 'both';
  autoSendOnShiftClose: boolean;
  dailySendTime: string; // "22:00"
  lastSentDate?: string; // "YYYY-MM-DD"
}

export interface DailyExecutiveSummary {
  date: Date;
  grossSales: number;
  totalReturns: number;
  netSales: number;
  taxAmount: number;
  totalInvoices: number;
  returnInvoices: number;
  averageTicket: number;
  totalDiscounts: number;
  expensesTotal: number;
  netEstimatedProfit: number;
  paymentBreakdown: { mode: string; amount: number; count: number }[];
  cashDrawerSummary: {
    openingFloat: number;
    cashSales: number;
    cashIn: number;
    cashOut: number;
    expectedCash: number;
    actualCash: number;
    variance: number;
  };
  shiftsCount: number;
  topSellingItems: { name: string; quantity: number; total: number }[];
}

export const messagingService = {
  getWhatsAppConfig(): WhatsAppConfig {
    const saved = localStorage.getItem('whatsapp_config');
    return saved ? JSON.parse(saved) : { enabled: false, provider: 'ultramsg' };
  },

  saveWhatsAppConfig(config: WhatsAppConfig) {
    localStorage.setItem('whatsapp_config', JSON.stringify(config));
  },

  getScheduledReportConfig(): ScheduledReportConfig {
    const saved = localStorage.getItem('scheduled_report_config');
    return saved
      ? JSON.parse(saved)
      : {
          enabled: false,
          ownerPhone: '',
          ownerEmail: '',
          channel: 'whatsapp',
          autoSendOnShiftClose: false,
          dailySendTime: '22:00',
        };
  },

  saveScheduledReportConfig(config: ScheduledReportConfig) {
    localStorage.setItem('scheduled_report_config', JSON.stringify(config));
  },

  /**
   * Compiles the comprehensive daily executive summary for any given date.
   */
  async getDailySummary(targetDate: Date = new Date(), branchId?: string, isMaster = false): Promise<DailyExecutiveSummary> {
    const activeBranch = branchId || getCurrentBranchId();
    const dayStart = startOfDay(targetDate);
    const dayEnd = endOfDay(targetDate);

    const invSource = isMaster ? db.invoices : db.invoices.where('branchId').equals(activeBranch);
    const expSource = isMaster ? db.expenses : db.expenses.where('branchId').equals(activeBranch);
    const shiftSource = isMaster ? db.shifts : db.shifts.where('branchId').equals(activeBranch);
    const cashSource = isMaster ? db.cashEntries : db.cashEntries.where('branchId').equals(activeBranch);

    const [invoices, expenses, shifts, cashEntries] = await Promise.all([
      invSource
        .filter(i => {
          if (i.deletedAt || i.status === 'cancelled' || i.status === 'draft' || i.type === 'order') return false;
          const d = new Date(i.createdAt);
          return d >= dayStart && d <= dayEnd;
        })
        .toArray(),
      expSource
        .filter(e => {
          if (e.deletedAt) return false;
          const d = new Date(e.date);
          return d >= dayStart && d <= dayEnd;
        })
        .toArray(),
      shiftSource
        .filter(s => {
          if (s.deletedAt) return false;
          const d = new Date(s.openTime);
          return d >= dayStart && d <= dayEnd;
        })
        .toArray(),
      cashSource
        .filter(c => {
          if (c.deletedAt) return false;
          const d = new Date(c.date);
          return d >= dayStart && d <= dayEnd;
        })
        .toArray(),
    ]);

    let grossSales = 0;
    let totalReturns = 0;
    let totalDiscounts = 0;
    let taxAmount = 0;
    let cogs = 0;
    let returnInvoices = 0;
    let splitCashNet = 0;

    const paymentMap: Record<string, { mode: string; amount: number; count: number }> = {};
    const itemSalesMap: Record<string, { name: string; quantity: number; total: number }> = {};

    invoices.forEach(inv => {
      const isReturn = inv.type === 'return';
      const grandTotal = roundMoney(inv.grandTotal || 0);
      const vat = roundMoney(inv.taxAmount || 0);
      const disc = roundMoney(inv.discountAmount || 0);

      if (isReturn) {
        returnInvoices += 1;
        totalReturns += grandTotal;
        taxAmount -= vat;
      } else {
        grossSales += grandTotal;
        totalDiscounts += disc;
        taxAmount += vat;
      }

      // Payments
      const mode = (inv.paymentMode || 'cash').toLowerCase();
      if (!paymentMap[mode]) paymentMap[mode] = { mode, amount: 0, count: 0 };
      paymentMap[mode].amount = roundMoney(paymentMap[mode].amount + (isReturn ? -grandTotal : grandTotal));
      paymentMap[mode].count += 1;
      if (mode === 'split') {
        const splitCash = roundMoney(inv.splitCashAmount || 0);
        splitCashNet += isReturn ? -splitCash : splitCash;
      }

      // Items & Historical COGS
      if (Array.isArray(inv.items)) {
        inv.items.forEach(item => {
          const qty = isReturn ? -item.quantity : item.quantity;
          if (item.purchasePrice !== undefined && item.purchasePrice !== null) {
            cogs += roundMoney(Number(item.purchasePrice) * qty);
          }

          const key = item.itemId || item.name;
          if (!itemSalesMap[key]) {
            itemSalesMap[key] = { name: item.name, quantity: 0, total: 0 };
          }
          itemSalesMap[key].quantity += qty;
          itemSalesMap[key].total = roundMoney(itemSalesMap[key].total + (isReturn ? -(item.total || 0) : (item.total || 0)));
        });
      }
    });

    grossSales = roundMoney(grossSales);
    totalReturns = roundMoney(totalReturns);
    totalDiscounts = roundMoney(totalDiscounts);
    taxAmount = roundMoney(taxAmount);
    cogs = roundMoney(cogs);

    const netSales = roundMoney(grossSales - totalReturns);
    const netSalesExclVat = roundMoney(netSales - taxAmount);
    const saleInvoicesCount = invoices.length - returnInvoices;
    const averageTicket = saleInvoicesCount > 0 ? roundMoney(netSales / saleInvoicesCount) : 0;
    const expensesTotal = roundMoney(
      expenses
        .filter(e => classifyExpenseCategory(e.category).classification === 'operating')
        .reduce((s, e) => s + (e.amount || 0), 0)
    );
    // VAT is NEVER treated as profit
    const netEstimatedProfit = roundMoney(netSalesExclVat - cogs - expensesTotal);

    // Cash Drawer Reconciliation
    let openingFloat = 0;
    let actualCash = 0;
    shifts.forEach(s => {
      openingFloat += s.openingFloat || 0;
      actualCash += (s.actualCash ?? s.expectedCash ?? 0);
    });

    const cashSales = roundMoney((paymentMap['cash']?.amount || 0) + splitCashNet);
    const cashIn = roundMoney(cashEntries.filter(c => c.type === 'in').reduce((s, c) => s + c.amount, 0));
    const cashOut = roundMoney(cashEntries.filter(c => c.type === 'out').reduce((s, c) => s + c.amount, 0));
    const expectedCash = roundMoney(openingFloat + cashSales + cashIn - cashOut);
    const variance = roundMoney(actualCash - expectedCash);

    const topSellingItems = Object.values(itemSalesMap)
      .filter(i => i.quantity > 0)
      .sort((a, b) => b.total - a.total)
      .slice(0, 5);

    return {
      date: targetDate,
      grossSales,
      totalReturns,
      netSales,
      taxAmount,
      totalInvoices: invoices.length,
      returnInvoices,
      averageTicket,
      totalDiscounts,
      expensesTotal,
      netEstimatedProfit,
      paymentBreakdown: Object.values(paymentMap),
      cashDrawerSummary: {
        openingFloat,
        cashSales,
        cashIn,
        cashOut,
        expectedCash,
        actualCash,
        variance,
      },
      shiftsCount: shifts.length,
      topSellingItems,
    };
  },

  /**
   * Formats daily summary into a clean, WhatsApp/Telegram/Email friendly plain text message.
   */
  formatDailySummaryText(summary: DailyExecutiveSummary, businessName: string = 'Our Store', currency: string = 'SAR'): string {
    const dateFormatted = summary.date.toLocaleDateString(undefined, {
      weekday: 'long',
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });

    const num = (v: number) => `${v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`;

    let msg = `📊 *DAILY EXECUTIVE SUMMARY*\n`;
    msg += `🏢 *${businessName}*\n`;
    msg += `📅 ${dateFormatted}\n`;
    msg += `─────────────────────────\n\n`;

    msg += `💰 *SALES & REVENUE*\n`;
    msg += `• Net Sales: *${num(summary.netSales)}*\n`;
    msg += `• Gross Sales: ${num(summary.grossSales)}\n`;
    if (summary.totalReturns > 0) {
      msg += `• Returns: -${num(summary.totalReturns)} (${summary.returnInvoices} orders)\n`;
    }
    if (summary.totalDiscounts > 0) {
      msg += `• Discounts Given: ${num(summary.totalDiscounts)}\n`;
    }
    msg += `• VAT Collected: ${num(summary.taxAmount)}\n`;
    msg += `• Total Orders: *${summary.totalInvoices}* (Avg Ticket: ${num(summary.averageTicket)})\n\n`;

    msg += `💳 *PAYMENT BREAKDOWN*\n`;
    summary.paymentBreakdown.forEach(p => {
      const modeName = p.mode.toUpperCase();
      msg += `• ${modeName}: ${num(p.amount)} (${p.count} txns)\n`;
    });
    msg += `\n`;

    msg += `💵 *DRAWER RECONCILIATION*\n`;
    msg += `• Opening Float: ${num(summary.cashDrawerSummary.openingFloat)}\n`;
    msg += `• Cash Sales: ${num(summary.cashDrawerSummary.cashSales)}\n`;
    if (summary.cashDrawerSummary.cashIn > 0) msg += `• Cash In: +${num(summary.cashDrawerSummary.cashIn)}\n`;
    if (summary.cashDrawerSummary.cashOut > 0) msg += `• Cash Out: -${num(summary.cashDrawerSummary.cashOut)}\n`;
    msg += `• Expected Cash: ${num(summary.cashDrawerSummary.expectedCash)}\n`;
    msg += `• Counted Cash: ${num(summary.cashDrawerSummary.actualCash)}\n`;

    const variance = summary.cashDrawerSummary.variance;
    if (Math.abs(variance) < 0.01) {
      msg += `• Variance: *0.00 (Balanced ✅)*\n`;
    } else if (variance > 0) {
      msg += `• Variance: *+${num(variance)} (OVER 🟢)*\n`;
    } else {
      msg += `• Variance: *${num(variance)} (SHORT 🔴)*\n`;
    }
    msg += `\n`;

    msg += `📉 *EXPENSES & NET*\n`;
    msg += `• Operating Expenses: ${num(summary.expensesTotal)}\n`;
    msg += `• Estimated Net Profit: *${num(summary.netEstimatedProfit)}*\n\n`;

    if (summary.topSellingItems.length > 0) {
      msg += `🏆 *TOP SELLING ITEMS*\n`;
      summary.topSellingItems.forEach((item, idx) => {
        msg += `${idx + 1}. ${item.name}: ${item.quantity} units (${num(item.total)})\n`;
      });
      msg += `\n`;
    }

    msg += `─────────────────────────\n`;
    msg += `Generated automatically by BillPro POS.`;

    return msg;
  },

  /**
   * Dispatches WhatsApp message via UltraMsg API or falls back to Native Share / wa.me link.
   */
  async dispatchWhatsApp(phone: string, text: string): Promise<{ success: boolean; message: string }> {
    const config = this.getWhatsAppConfig();
    const cleanPhone = phone.replace(/[^0-9]/g, '');

    // UltraMsg API
    if (config.provider === 'ultramsg' && config.apiKey && config.instanceId && cleanPhone) {
      try {
        const url = `https://api.ultramsg.com/${config.instanceId}/messages/chat`;
        const params = new URLSearchParams();
        params.append('token', config.apiKey);
        params.append('to', cleanPhone);
        params.append('body', text);

        const response = await fetch(url, {
          method: 'POST',
          body: params,
        });
        const resJson = await response.json().catch(() => null);

        if (response.ok && (resJson?.sent === 'true' || resJson?.sent === true || resJson?.id)) {
          return { success: true, message: 'Message delivered via UltraMsg API' };
        } else {
          console.warn('UltraMsg API error, falling back to Web WhatsApp', resJson);
        }
      } catch (err: any) {
        console.warn('UltraMsg fetch failed, falling back to manual share', err);
      }
    }

    // Try Capacitor Share if on mobile device
    try {
      const canShare = await Share.canShare();
      if (canShare && canShare.value) {
        await Share.share({
          title: 'Daily Executive Sales Summary',
          text: text,
          dialogTitle: 'Share Daily Report via WhatsApp',
        });
        return { success: true, message: 'Opened native share dialog' };
      }
    } catch {
      // Ignore Capacitor share errors and fallback to wa.me
    }

    // Fallback: wa.me web url
    const encoded = encodeURIComponent(text);
    const targetUrl = cleanPhone
      ? `https://wa.me/${cleanPhone}?text=${encoded}`
      : `https://wa.me/?text=${encoded}`;

    window.open(targetUrl, '_blank', 'noopener,noreferrer');
    return { success: true, message: 'Opened WhatsApp link' };
  },

  /**
   * Dispatches email via mailto scheme.
   */
  dispatchEmail(toEmail: string, subject: string, bodyText: string) {
    const mailtoUrl = `mailto:${encodeURIComponent(toEmail)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(bodyText)}`;
    window.location.href = mailtoUrl;
    return { success: true, message: 'Opening email client...' };
  },

  async sendThankYouMessage(invoice: Invoice, customer: Customer) {
    const config = this.getWhatsAppConfig();
    if (!config.enabled || !customer.phone) return;

    const portalUrl = config.portalUrl || 'https://portal.billpro.app';
    const invoiceLink = `${portalUrl}/view/${invoice.id}`;

    const message =
      `*Thank you for shopping with us, ${customer.name}!*\n\n` +
      `Your order *#${invoice.invoiceNumber}* for *${invoice.grandTotal}* has been confirmed.\n` +
      `You earned *${Math.floor(invoice.grandTotal)}* loyalty points. Your total points: *${(customer.loyaltyPoints || 0) + Math.floor(invoice.grandTotal)}*.\n\n` +
      `View your digital receipt here: ${invoiceLink}\n\n` +
      `See you again soon!`;

    await this.dispatchWhatsApp(customer.phone, message);
  },
};
