import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft, Receipt, CreditCard, Printer, TrendingUp, TrendingDown, Wallet,
  Search, Calendar, History, Crown, Phone, Mail, Pencil, ShieldOff, Clock, Activity
} from 'lucide-react';
import clsx from 'clsx';
import { useTranslation } from 'react-i18next';
import { db, type Customer, type Invoice, type CustomerPayment } from '../../services/db';
import { generateInvoicePDF } from '../../services/invoiceGenerator';
import { useSettings } from '../../contexts/SettingsContext';
import { useAuth } from '../../contexts/AuthContext';
import { useNotification } from '../../contexts/NotificationContext';
import { useReportExport } from '../../hooks/useReportExport';
import { buildCustomerStatementReport } from '../../services/reports/definitions';
import ExportMenu from '../../components/Reports/ExportMenu';
import type { ExportFormat } from '../../services/reports/types';
import CustomerPaymentModal from './CustomerPaymentModal';

const TIERS: Record<string, { label: string; fallback: string; tone: string }> = {
  standard: { label: 'customers.tier_standard', fallback: 'Standard', tone: 'bg-slate-900 dark:bg-slate-600' },
  silver: { label: 'customers.tier_silver', fallback: 'Silver', tone: 'bg-slate-400' },
  gold: { label: 'customers.tier_gold', fallback: 'Gold', tone: 'bg-amber-500' },
  platinum: { label: 'customers.tier_platinum', fallback: 'Platinum', tone: 'bg-indigo-500' }
};

const statusTone: Record<string, string> = {
  paid: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
  pending: 'bg-rose-500/10 text-rose-600 dark:text-rose-400',
  partial: 'bg-amber-500/10 text-amber-600 dark:text-amber-400',
  overdue: 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
};

const CustomerHistoryPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const { formatCurrency, formatDate } = useSettings();
  const { hasPermission } = useAuth();
  const { addToast } = useNotification();
  const { exportReport, busy } = useReportExport();

  const [customer, setCustomer] = useState<Customer | undefined>(undefined);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [payments, setPayments] = useState<CustomerPayment[]>([]);
  const [activeTab, setActiveTab] = useState<'invoices' | 'payments' | 'overview'>('invoices');
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [showPayment, setShowPayment] = useState(false);

  const loadHistory = useCallback(async () => {
    if (!id) return;
    try {
      const data = await db.customers.get(id);
      if (!data || (data as any).deletedAt) {
        setNotFound(true);
        return;
      }
      setCustomer(data);
      const [fetchedInvoices, fetchedPayments] = await Promise.all([
        db.invoices
          .where('customerId')
          .equals(id)
          .filter((inv: any) => !inv.deletedAt && inv.status !== 'cancelled' && inv.status !== 'draft' && inv.type !== 'order')
          .toArray(),
        db.customerPayments
          .where('customerId')
          .equals(id)
          .filter((p: any) => !p.deletedAt)
          .toArray()
      ]);
      fetchedInvoices.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      fetchedPayments.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
      setInvoices(fetchedInvoices);
      setPayments(fetchedPayments);
    } catch (error) {
      console.error('Failed to load history', error);
      addToast(t('customers.history_load_error', 'Failed to load customer history.'), 'error');
    } finally {
      setLoading(false);
    }
  }, [id, addToast, t]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  const filteredInvoices = useMemo(
    () => invoices.filter((inv) => (inv.invoiceNumber || '').toLowerCase().includes(searchQuery.toLowerCase())),
    [invoices, searchQuery]
  );
  const filteredPayments = useMemo(
    () => payments.filter((p) =>
      (p.note || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
      (p.paymentMode || '').toLowerCase().includes(searchQuery.toLowerCase())
    ),
    [payments, searchQuery]
  );

  const canEdit = hasPermission('customers_edit');

  if (!hasPermission('customers_edit') && !hasPermission('customers_view')) {
    return (
      <div className="flex flex-col items-center justify-center h-[calc(100vh-10rem)] text-center p-8 bg-slate-50 dark:bg-slate-900 rounded-2xl border border-dashed border-slate-200 dark:border-slate-800">
        <ShieldOff size={48} className="text-slate-300 mb-4" />
        <h2 className="text-xl font-bold text-slate-700 dark:text-slate-300">{t('customers.access_denied')}</h2>
        <p className="text-slate-700">{t('customers.access_denied_msg')}</p>
      </div>
    );
  }

  const back = () => navigate('/customers');

  if (notFound) {
    return (
      <div className="flex flex-col items-center justify-center h-[calc(100vh-10rem)] text-center p-8 bg-slate-50 dark:bg-slate-900 rounded-2xl border border-dashed border-slate-200 dark:border-slate-800">
        <History size={48} className="text-slate-300 mb-4" />
        <h2 className="text-xl font-bold text-slate-700 dark:text-slate-300">{t('customers.not_found', 'Customer not found')}</h2>
        <button
          type="button"
          onClick={back}
          className="mt-6 px-6 py-2.5 bg-slate-900 dark:bg-indigo-600 text-white rounded-xl font-semibold text-xs uppercase tracking-wider inline-flex items-center gap-2"
        >
          <ArrowLeft size={15} /> {t('common.back', 'Back')}
        </button>
      </div>
    );
  }

  const customerName = customer?.name || 'Customer';
  const balance = customer?.balance || 0;
  const tier = TIERS[customer?.vipTier || 'standard'] || TIERS.standard;

  const totalInvoiced = invoices.reduce((sum, i) => sum + i.grandTotal, 0);
  const totalPaid = payments.reduce((sum, p) => sum + p.amount, 0);
  const avgInvoice = invoices.length ? totalInvoiced / invoices.length : 0;
  const lastInvoice = invoices[0];
  const lastPayment = payments[0];
  const lastActivity = (() => {
    const a = lastInvoice ? new Date(lastInvoice.createdAt).getTime() : 0;
    const b = lastPayment ? new Date(lastPayment.date).getTime() : 0;
    if (!a && !b) return null;
    return new Date(Math.max(a, b));
  })();

  const handleExport = async (format: ExportFormat) => {
    if (!customer) return;
    await exportReport(buildCustomerStatementReport(customer, invoices, payments), format);
  };

  const handlePrintInvoice = async (invoice: Invoice) => {
    const savedBusiness = localStorage.getItem('businessDetails');
    const business = savedBusiness ? JSON.parse(savedBusiness) : {};
    await generateInvoicePDF(invoice, business);
  };

  const stats = [
    {
      label: t('customers.total_invoiced'),
      value: formatCurrency(totalInvoiced),
      sub: `${invoices.length} ${t('customers.invoices').toLowerCase()}`,
      icon: TrendingUp,
      tone: 'bg-indigo-500',
      card: 'bg-white dark:bg-slate-800 border-white/50 dark:border-slate-700/30'
    },
    {
      label: t('customers.total_paid'),
      value: formatCurrency(totalPaid),
      sub: `${payments.length} ${t('customers.payments').toLowerCase()}`,
      icon: TrendingDown,
      tone: 'bg-emerald-500',
      card: 'bg-white dark:bg-slate-800 border-white/50 dark:border-slate-700/30'
    },
    {
      label: t('customers.current_balance'),
      value: formatCurrency(balance),
      sub: t('customers.outstanding_balance'),
      icon: Wallet,
      tone: balance > 0 ? 'bg-rose-500' : 'bg-slate-500',
      card: balance > 0
        ? 'bg-rose-500/5 border-rose-500/20'
        : 'bg-white dark:bg-slate-800 border-white/50 dark:border-slate-700/30'
    },
    {
      label: t('customers.credit_limit'),
      value: formatCurrency(customer?.creditLimit || 0),
      sub: t('customers.loyalty_points', 'Loyalty Points') + ': ' + (customer?.loyaltyPoints || 0),
      icon: CreditCard,
      tone: 'bg-slate-900 dark:bg-slate-700',
      card: 'bg-white dark:bg-slate-800 border-white/50 dark:border-slate-700/30'
    }
  ];

  const tabs = [
    { id: 'invoices' as const, label: t('customers.invoices'), icon: Receipt, count: invoices.length },
    { id: 'payments' as const, label: t('customers.payments'), icon: CreditCard, count: payments.length },
    { id: 'overview' as const, label: t('common.overview', 'Overview') || 'Overview', icon: Activity, count: undefined }
  ];

  return (
    <div className="space-y-4 md:space-y-6 pb-20 md:pb-6">
      {/* Header Card */}
      <div className="bg-white dark:bg-slate-800 p-4 md:p-6 rounded-xl md:rounded-2xl border border-white/50 dark:border-slate-700/30">
        <div className="flex flex-wrap items-center gap-4">
          <button
            type="button"
            onClick={back}
            aria-label={t('common.back', 'Back')}
            className="p-2.5 md:p-3 rounded-xl bg-slate-100 dark:bg-slate-700/60 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors shrink-0"
          >
            <ArrowLeft size={20} />
          </button>

          <div className="w-12 h-12 md:w-14 md:h-14 rounded-2xl bg-gradient-to-br from-indigo-500 to-indigo-600 text-white flex items-center justify-center font-bold text-lg md:text-xl shrink-0">
            {customerName.trim().charAt(0).toUpperCase() || '?'}
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-lg md:text-2xl font-semibold text-slate-900 dark:text-white uppercase tracking-tight truncate">
                {customerName}
              </h1>
              <span className={clsx('inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-semibold uppercase tracking-wider text-white', tier.tone)}>
                <Crown size={10} /> {t(tier.label, tier.fallback)}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-1 text-[10px] md:text-xs font-semibold text-slate-500 dark:text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <History size={12} /> {t('customers.history_page_subtitle', 'Customer History & Statement')}
              </span>
              {customer?.phone && (
                <span className="inline-flex items-center gap-1.5">
                  <Phone size={12} /> {customer.phone}
                </span>
              )}
              {customer?.email && (
                <span className="inline-flex items-center gap-1.5">
                  <Mail size={12} /> {customer.email}
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto">
            {customer && (
              <ExportMenu onExport={handleExport} busy={busy} variant="compact" />
            )}
            {customer && canEdit && (
              <button
                type="button"
                onClick={() => navigate(`/customers/edit/${customer.id}`)}
                className="flex-1 sm:flex-initial px-4 py-2.5 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 rounded-xl font-semibold text-xs uppercase tracking-wider hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-center gap-2"
              >
                <Pencil size={15} /> {t('common.edit')}
              </button>
            )}
            {customer && canEdit && balance > 0 && (
              <button
                type="button"
                onClick={() => setShowPayment(true)}
                className="flex-1 sm:flex-initial px-4 py-2.5 bg-emerald-500 hover:bg-emerald-600 text-white rounded-xl font-semibold text-xs uppercase tracking-wider flex items-center justify-center gap-2"
              >
                <Wallet size={15} /> {t('customers.pay')}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4">
        {stats.map((stat, i) => (
          <div
            key={i}
            className={clsx('p-4 md:p-5 rounded-xl md:rounded-2xl border flex items-center gap-3 md:gap-4', stat.card)}
          >
            <div className={clsx('p-2.5 md:p-3 rounded-xl shrink-0 text-white', stat.tone)}>
              <stat.icon size={18} />
            </div>
            <div className="min-w-0">
              <p className="text-[9px] md:text-[10px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1 truncate">{stat.label}</p>
              <p className="text-sm md:text-lg font-semibold text-slate-900 dark:text-white tracking-tight truncate">{stat.value}</p>
              <p className="text-[9px] font-semibold text-slate-400 dark:text-slate-500 uppercase tracking-wider truncate">{stat.sub}</p>
            </div>
          </div>
        ))}
      </div>

      {/* Tabs + Search */}
      <div className="bg-white dark:bg-slate-800 rounded-xl md:rounded-2xl border border-white/50 dark:border-slate-700/30 p-3 md:p-4 flex flex-col md:flex-row items-center justify-between gap-3">
        <div className="flex p-1 bg-slate-100 dark:bg-slate-900 rounded-xl w-full md:w-auto overflow-x-auto">
          {tabs.map((tab) => (
            <button
              type="button"
              key={tab.id}
              onClick={() => { setActiveTab(tab.id); setSearchQuery(''); }}
              className={clsx(
                'flex items-center gap-2 px-4 py-2 rounded-lg text-[10px] font-semibold uppercase tracking-wider whitespace-nowrap transition-colors',
                activeTab === tab.id
                  ? 'bg-white dark:bg-slate-700 text-indigo-600 dark:text-indigo-400 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              )}
            >
              <tab.icon size={14} />
              <span>{tab.label}</span>
              {tab.count !== undefined && (
                <span className="bg-slate-200 dark:bg-slate-800 px-1.5 py-0.5 rounded text-[9px]">{tab.count}</span>
              )}
            </button>
          ))}
        </div>

        {activeTab !== 'overview' && (
          <div className="relative flex-1 md:max-w-xs group w-full">
            <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400 group-focus-within:text-indigo-500" size={14} />
            <input
              type="text"
              placeholder={t('common.search')}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-10 pr-4 py-2.5 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl font-semibold text-xs outline-none focus:ring-4 focus:ring-indigo-500/10 dark:text-white"
            />
          </div>
        )}
      </div>

      {/* Content */}
      <div className="bg-white dark:bg-slate-800 rounded-xl md:rounded-2xl border border-white/50 dark:border-slate-700/30 p-4 md:p-6 min-h-[40vh]">
        {loading ? (
          <div className="flex flex-col items-center justify-center py-20 gap-4">
            <div className="w-10 h-10 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin" />
            <p className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider">{t('common.loading')}</p>
          </div>
        ) : activeTab === 'overview' ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 md:gap-6">
            <div className="bg-slate-50 dark:bg-slate-900/60 p-5 md:p-6 rounded-2xl">
              <h4 className="text-[10px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-4 flex items-center gap-2">
                <History size={14} className="text-indigo-500" />
                {t('customers.history_summary', 'Lifetime Activity') || 'Lifetime Activity'}
              </h4>
              <div className="space-y-3">
                {[
                  { label: t('customers.total_invoices', 'Total Orders') || 'Total Orders', value: String(invoices.length) },
                  { label: t('customers.total_payments', 'Total Payments') || 'Total Payments', value: String(payments.length) },
                  { label: t('customers.avg_invoice', 'Average Invoice'), value: formatCurrency(avgInvoice) },
                  { label: t('customers.total_spent'), value: formatCurrency(customer?.totalSpent || 0) }
                ].map((row, i) => (
                  <div key={i} className="flex justify-between items-center p-3.5 bg-white dark:bg-slate-800 rounded-xl">
                    <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">{row.label}</span>
                    <span className="text-base font-semibold text-slate-900 dark:text-white">{row.value}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="bg-slate-50 dark:bg-slate-900/60 p-5 md:p-6 rounded-2xl">
              <h4 className="text-[10px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-4 flex items-center gap-2">
                <Clock size={14} className="text-indigo-500" />
                {t('customers.recent_activity', 'Recent Activity')}
              </h4>
              <div className="space-y-3">
                <div className="flex justify-between items-center gap-3 p-3.5 bg-white dark:bg-slate-800 rounded-xl">
                  <span className="text-xs font-semibold text-slate-600 dark:text-slate-300 flex items-center gap-2">
                    <Calendar size={13} /> {t('customers.last_activity', 'Last Activity')}
                  </span>
                  <span className="text-sm font-semibold text-slate-900 dark:text-white text-right">
                    {lastActivity ? formatDate(lastActivity) : '—'}
                  </span>
                </div>
                <div className="flex justify-between items-center gap-3 p-3.5 bg-white dark:bg-slate-800 rounded-xl">
                  <span className="text-xs font-semibold text-slate-600 dark:text-slate-300 flex items-center gap-2">
                    <Receipt size={13} /> {t('customers.last_invoice', 'Last Invoice')}
                  </span>
                  <span className="text-sm font-semibold text-slate-900 dark:text-white text-right">
                    {lastInvoice ? `#${lastInvoice.invoiceNumber} · ${formatCurrency(lastInvoice.grandTotal)}` : '—'}
                  </span>
                </div>
                <div className="flex justify-between items-center gap-3 p-3.5 bg-white dark:bg-slate-800 rounded-xl">
                  <span className="text-xs font-semibold text-slate-600 dark:text-slate-300 flex items-center gap-2">
                    <CreditCard size={13} /> {t('customers.last_payment', 'Last Payment')}
                  </span>
                  <span className="text-sm font-semibold text-emerald-600 dark:text-emerald-400 text-right">
                    {lastPayment ? `+${formatCurrency(lastPayment.amount)}` : '—'}
                  </span>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            {activeTab === 'invoices' && filteredInvoices.map((inv) => {
              const itemCount = (inv as any).items?.length;
              return (
                <div
                  key={inv.id}
                  className="bg-slate-50 dark:bg-slate-900/50 p-4 rounded-2xl border border-transparent hover:border-indigo-500/30 flex items-center justify-between gap-4 transition-colors"
                >
                  <div className="flex items-center gap-4 min-w-0">
                    <div className="w-11 h-11 rounded-xl bg-indigo-500/10 text-indigo-500 flex items-center justify-center shrink-0">
                      <Receipt size={19} />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h5 className="font-semibold text-slate-900 dark:text-white uppercase tracking-tight truncate">
                          #{inv.invoiceNumber}
                        </h5>
                        <span className={clsx(
                          'text-[8px] font-semibold px-2 py-0.5 rounded-full uppercase tracking-wider',
                          statusTone[inv.paymentStatus] || 'bg-slate-500/10 text-slate-600 dark:text-slate-400'
                        )}>
                          {inv.paymentStatus}
                        </span>
                      </div>
                      <div className="flex items-center gap-3 mt-1 text-[9px] font-semibold text-slate-500 dark:text-slate-400">
                        <span className="inline-flex items-center gap-1">
                          <Calendar size={10} /> {formatDate(inv.createdAt)}
                        </span>
                        {typeof itemCount === 'number' && (
                          <span>{itemCount} {t('common.items', 'items')}</span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 md:gap-5 shrink-0">
                    <div className="text-right">
                      <p className="text-[8px] font-semibold text-slate-400 uppercase tracking-wider mb-0.5">{t('common.amount')}</p>
                      <p className="text-sm md:text-lg font-semibold text-slate-900 dark:text-white tracking-tight">
                        {formatCurrency(inv.grandTotal)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handlePrintInvoice(inv)}
                      aria-label={t('common.print', 'Print')}
                      className="p-2.5 bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 text-indigo-600 hover:bg-indigo-600 hover:text-white hover:border-indigo-600 transition-colors"
                    >
                      <Printer size={15} />
                    </button>
                  </div>
                </div>
              );
            })}

            {activeTab === 'payments' && filteredPayments.map((p) => (
              <div
                key={p.id}
                className="bg-slate-50 dark:bg-slate-900/50 p-4 rounded-2xl border border-transparent hover:border-emerald-500/30 flex items-center justify-between gap-4 transition-colors"
              >
                <div className="flex items-center gap-4 min-w-0">
                  <div className="w-11 h-11 rounded-xl bg-emerald-500/10 text-emerald-500 flex items-center justify-center shrink-0">
                    <CreditCard size={19} />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h5 className="font-semibold text-slate-900 dark:text-white uppercase tracking-tight truncate">
                        {t('customers.payment_received', 'Payment Received') || 'Payment Received'}
                      </h5>
                      {p.paymentMode && (
                        <span className="text-[8px] font-semibold text-slate-600 dark:text-slate-400 uppercase bg-slate-200/70 dark:bg-slate-800 px-2 py-0.5 rounded-full">
                          {p.paymentMode}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-3 mt-1 text-[9px] font-semibold text-slate-500 dark:text-slate-400">
                      <span className="inline-flex items-center gap-1">
                        <Calendar size={10} /> {formatDate(p.date)}
                      </span>
                      {p.note && <span className="truncate max-w-[16rem]">{p.note}</span>}
                    </div>
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <p className="text-[8px] font-semibold text-slate-400 uppercase tracking-wider mb-0.5">{t('common.amount')}</p>
                  <p className="text-sm md:text-lg font-semibold text-emerald-600 dark:text-emerald-400 tracking-tight">
                    +{formatCurrency(p.amount)}
                  </p>
                </div>
              </div>
            ))}

            {activeTab === 'invoices' && filteredInvoices.length === 0 && (
              <div className="py-16 text-center">
                <Receipt size={44} className="mx-auto mb-4 text-slate-200 dark:text-slate-700" />
                <p className="text-[10px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                  {searchQuery ? t('common.no_results') : (t('customers.no_invoices', 'No invoices found.') || 'No invoices found.')}
                </p>
              </div>
            )}

            {activeTab === 'payments' && filteredPayments.length === 0 && (
              <div className="py-16 text-center">
                <CreditCard size={44} className="mx-auto mb-4 text-slate-200 dark:text-slate-700" />
                <p className="text-[10px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                  {searchQuery ? t('common.no_results') : (t('customers.no_payments', 'No payments found.') || 'No payments found.')}
                </p>
              </div>
            )}
          </div>
        )}
      </div>

      {showPayment && customer && (
        <CustomerPaymentModal
          customer={customer}
          onClose={() => setShowPayment(false)}
          onPaymentComplete={loadHistory}
        />
      )}
    </div>
  );
};

export default CustomerHistoryPage;
