import React, { useState, useEffect } from 'react';
import { Plus, Users, Trash2, Wallet, ShieldOff, Search, Phone, Mail, Sparkles, ChevronDown, History, Edit } from 'lucide-react';
import { db, type Customer, softDeleteMetadata } from '../../services/db';
import { useNotification } from '../../contexts/NotificationContext';
import CustomerPaymentModal from './CustomerPaymentModal';
import { useAuth } from '../../contexts/AuthContext';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { useSettings } from '../../contexts/SettingsContext';
import ConfirmationModal from '../../components/UI/ConfirmationModal';
import clsx from 'clsx';
import Pagination from '../../components/UI/Pagination';

const CustomerList: React.FC = () => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { formatCurrency } = useSettings();
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<string>('name_asc');

  // Pagination State
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);

  const [showPayment, setShowPayment] = useState<Customer | null>(null);
  const { addToast } = useNotification();
  const { hasPermission, isAdmin, activeBranchId, activeBranch } = useAuth();

  const fetchCustomers = React.useCallback(async () => {
    try {
      const baseQuery = activeBranch?.isMaster ? db.customers : db.customers.where('branchId').equals(activeBranchId);
      const data = await (baseQuery as any)
        .filter((c: any) => !c.deletedAt)
        .toArray();
      setCustomers(data);
    } catch (error) {
      console.error(error);
      addToast(t('customers.load_error'), 'error');
    } finally {
      setLoading(false);
    }
  }, [addToast, t, activeBranchId, activeBranch]);

  useEffect(() => {
    // Defer by a tick so the initial load does not trigger synchronous state updates in the effect body.
    const timer = setTimeout(() => { void fetchCustomers(); }, 0);
    return () => clearTimeout(timer);
  }, [fetchCustomers]);

  const filteredCustomers = React.useMemo(() => {
    let items = [...customers];

    if (searchQuery) {
      const lower = searchQuery.toLowerCase();
      items = items.filter(c =>
        (c.name || '').toLowerCase().includes(lower) ||
        (c.phone || '').toLowerCase().includes(lower) ||
        (c.email || '').toLowerCase().includes(lower)
      );
    }

    items.sort((a, b) => {
      if (sortBy === 'name_asc') return a.name.localeCompare(b.name);
      if (sortBy === 'name_desc') return b.name.localeCompare(a.name);
      if (sortBy === 'spent_desc') return (b.totalSpent || 0) - (a.totalSpent || 0);
      if (sortBy === 'balance_desc') return (b.balance || 0) - (a.balance || 0);
      return 0;
    });

    return items;
  }, [customers, searchQuery, sortBy]);

  const totalCustomers = filteredCustomers.length;
  const totalPages = Math.ceil(totalCustomers / pageSize);
  const offset = (currentPage - 1) * pageSize;
  const paginatedCustomers = filteredCustomers.slice(offset, offset + pageSize);

  // Reset to page 1 when search or sort changes
  useEffect(() => {
    const timer = setTimeout(() => setCurrentPage(1), 0);
    return () => clearTimeout(timer);
  }, [searchQuery, sortBy]);

  const stats = React.useMemo(() => {
    const totalCustomers = customers.length;
    const totalOutstanding = customers.reduce((sum, c) => sum + (c.balance || 0), 0);
    const topCustomer = [...customers].sort((a, b) => (b.totalSpent || 0) - (a.totalSpent || 0))[0];

    return { totalCustomers, totalOutstanding, topCustomer };
  }, [customers]);

  const [customerToDelete, setCustomerToDelete] = useState<string | null>(null);

  const handleConfirmDelete = async () => {
    if (customerToDelete) {
      try {
        await db.customers.update(customerToDelete, softDeleteMetadata());
        addToast(t('customers.delete_success'), 'success');
        fetchCustomers();
      } catch {
        addToast(t('customers.delete_error'), 'error');
      } finally {
        setCustomerToDelete(null);
      }
    }
  };

  const openAdd = () => navigate('/customers/add');

  const openEdit = (customer: Customer) => {
    if (customer.id) navigate(`/customers/edit/${customer.id}`);
  };

  const openHistory = (customer: Customer) => {
    if (customer.id) navigate(`/customers/history/${customer.id}`);
  };

  if (!hasPermission('customers_view')) {
    return (
      <div className="flex flex-col items-center justify-center h-[calc(100vh-10rem)] text-center p-8 bg-slate-50 dark:bg-slate-900 rounded-2xl border border-dashed border-slate-200 dark:border-slate-800">
        <ShieldOff size={48} className="text-slate-300 mb-4" />
        <h2 className="text-xl font-bold text-slate-700 dark:text-slate-300">{t('customers.access_denied')}</h2>
        <p className="text-slate-700">{t('customers.access_denied_msg')}</p>
      </div>
    );
  }

  const hasAnyCustomer = customers.length > 0;

  return (
    <div className="space-y-6 md:space-y-8 pb-20 md:pb-6">
      {/* Header Bar */}
      <div className="bg-white dark:bg-slate-800 p-4 md:p-8 rounded-xl md:rounded-2xl border border-white/50 dark:border-slate-700/30 relative overflow-hidden">
        <div className="flex flex-col md:flex-row justify-between md:items-center gap-4 md:gap-8 relative z-10">
          <div>
            <h1 className="text-2xl md:text-3xl font-semibold dark:text-white tracking-tight uppercase flex items-center gap-3 md:gap-4">
              <div className="p-3 md:p-4 bg-slate-900 dark:bg-slate-700 text-white rounded-xl md:rounded-2xl">
                <Users size={24} className="md:w-7 md:h-7" strokeWidth={2.5} />
              </div>
              <span>{t('customers.title')}</span>
            </h1>
            <p className="text-slate-600 dark:text-slate-300 font-bold mt-2 ml-1 md:ml-2 text-[10px] md:text-xs uppercase tracking-wider flex items-center gap-2">
              <Sparkles size={14} className="text-amber-500" />
              {t('customers.manage_customers') || 'Manage your regular customers and their accounts'}
            </p>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 md:gap-4 w-full md:w-auto">
            <div className="relative w-full sm:w-72 group">
              <Search className="w-5 h-5 absolute left-4 top-1/2 -translate-y-1/2 text-slate-500 group-focus-within:text-slate-900 dark:group-focus-within:text-white" />
              <input
                type="text"
                placeholder={t('customers.search_parties') || 'Search by name or phone...'}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-11 pr-4 py-3 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl font-semibold text-sm outline-none focus:ring-4 focus:ring-slate-900/10 dark:focus:ring-white/10 dark:text-white"
              />
            </div>
            {hasPermission('customers_add') && (
              <button
                type="button"
                onClick={openAdd}
                className="flex items-center justify-center gap-2 bg-slate-900 dark:bg-indigo-600 hover:bg-black dark:hover:bg-indigo-500 text-white px-6 py-3 rounded-xl font-semibold text-xs uppercase tracking-wider transition-colors shrink-0 w-full sm:w-auto"
              >
                <Plus size={18} />
                {t('common.add')}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Stats Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 md:gap-6">
        {[
          { label: t('customers.total_customers') || 'Total Customers', value: stats.totalCustomers, icon: Users, tone: 'slate' },
          { label: t('customers.outstanding_balance') || 'Total Outstanding', value: formatCurrency(stats.totalOutstanding), icon: Wallet, tone: stats.totalOutstanding > 0 ? 'rose' : 'emerald' },
          { label: t('customers.top_customer') || 'Top Customer', value: stats.topCustomer?.name || '---', icon: Sparkles, tone: 'indigo' }
        ].map((stat, i) => (
          <div
            key={i}
            className="bg-white dark:bg-slate-800 p-5 md:p-6 rounded-xl md:rounded-2xl border border-white/50 dark:border-slate-700/30 flex items-center gap-4 md:gap-5"
          >
            <div className={clsx(
              'p-3.5 rounded-xl shrink-0',
              stat.tone === 'slate' ? 'bg-slate-900 dark:bg-slate-700 text-white' :
              stat.tone === 'rose' ? 'bg-rose-500 text-white' :
              stat.tone === 'emerald' ? 'bg-emerald-500 text-white' :
              'bg-indigo-500 text-white'
            )}>
              <stat.icon size={22} />
            </div>
            <div className="min-w-0">
              <p className="text-[10px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1">{stat.label}</p>
              <p className="text-lg md:text-2xl font-semibold text-slate-900 dark:text-white tracking-tight truncate">{stat.value}</p>
            </div>
          </div>
        ))}
      </div>

      {/* Customer List Card */}
      <div className="bg-white dark:bg-slate-800 rounded-xl md:rounded-2xl border border-slate-200/60 dark:border-slate-700/30 overflow-hidden shadow-sm">
        {/* List Toolbar */}
        <div className="px-4 md:px-6 py-4 border-b border-slate-100 dark:border-slate-700/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-50/70 dark:bg-slate-900/40">
          <div className="flex items-center gap-3">
            <h3 className="text-sm font-semibold text-slate-800 dark:text-white uppercase tracking-wider">
              {t('customers.title')}
            </h3>
            <span className="px-2.5 py-0.5 rounded-full bg-slate-200/70 dark:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold font-mono">
              {totalCustomers}
            </span>
          </div>
          <div className="relative w-full sm:w-56">
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
              className="w-full appearance-none pl-4 pr-10 py-2.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl font-semibold text-xs outline-none focus:ring-2 focus:ring-slate-900/10 dark:focus:ring-white/10 dark:text-white cursor-pointer"
            >
              <option value="name_asc">{t('common.name')} (A-Z)</option>
              <option value="name_desc">{t('common.name')} (Z-A)</option>
              <option value="spent_desc">{t('customers.total_spent')}</option>
              <option value="balance_desc">{t('customers.credit_balance')}</option>
            </select>
            <ChevronDown size={16} className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-500 pointer-events-none" />
          </div>
        </div>

        {loading ? (
          <div className="p-4 md:p-6 space-y-3">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="h-16 bg-slate-100 dark:bg-slate-700/40 rounded-xl animate-pulse" />
            ))}
          </div>
        ) : paginatedCustomers.length > 0 ? (
          <>
            {/* Mobile card view */}
            <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-700/50">
              {paginatedCustomers.map((customer) => (
                <div
                  key={customer.id}
                  onClick={() => openHistory(customer)}
                  className="p-4 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-700/30 transition-colors"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-11 h-11 rounded-xl bg-indigo-500 text-white font-bold text-base uppercase flex items-center justify-center shrink-0">
                        {(customer.name || '?').charAt(0)}
                      </div>
                      <div className="min-w-0">
                        <div className="font-semibold text-sm text-slate-900 dark:text-white truncate">{customer.name}</div>
                        <div className="flex items-center gap-1.5 mt-0.5 text-slate-500 dark:text-slate-400 text-xs">
                          <Phone size={11} />
                          <span className="font-mono">{customer.phone || '---'}</span>
                        </div>
                      </div>
                    </div>
                    <span className={clsx(
                      'text-xs font-black tracking-tight px-2.5 py-1 rounded-lg border shrink-0',
                      (customer.balance || 0) > 0
                        ? 'bg-rose-50 dark:bg-rose-900/10 text-rose-600 dark:text-rose-400 border-rose-200 dark:border-rose-900/50'
                        : 'bg-emerald-50 dark:bg-emerald-900/10 text-emerald-600 dark:text-emerald-400 border-emerald-200 dark:border-emerald-900/50'
                    )}>
                      {formatCurrency(customer.balance || 0)}
                    </span>
                  </div>

                  <div className="flex items-center justify-between mt-3 text-xs text-slate-500 dark:text-slate-400">
                    {customer.email ? (
                      <span className="flex items-center gap-1.5 truncate mr-3">
                        <Mail size={11} className="shrink-0" />
                        <span className="truncate">{customer.email}</span>
                      </span>
                    ) : <span />}
                    <span className="shrink-0">
                      {t('customers.total_spent')}: <strong className="text-slate-800 dark:text-white font-semibold">{formatCurrency(customer.totalSpent || 0)}</strong>
                    </span>
                  </div>

                  <div className="flex gap-2 mt-3 pt-3 border-t border-slate-100 dark:border-slate-700/50" onClick={e => e.stopPropagation()}>
                    <button
                      type="button"
                      onClick={() => openHistory(customer)}
                      className="flex-1 flex items-center justify-center gap-1.5 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-700/50 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors"
                    >
                      <History size={14} /> {t('customers.history')}
                    </button>
                    {(customer.balance || 0) > 0 && hasPermission('customers_edit') && (
                      <button
                        type="button"
                        onClick={() => setShowPayment(customer)}
                        className="flex-1 flex items-center justify-center gap-1.5 py-2 text-xs font-semibold text-white bg-emerald-500 hover:bg-emerald-600 rounded-lg transition-colors"
                      >
                        <Wallet size={14} /> {t('customers.pay')}
                      </button>
                    )}
                    {hasPermission('customers_edit') && (
                      <button
                        type="button"
                        onClick={() => openEdit(customer)}
                        className="flex-1 flex items-center justify-center gap-1.5 py-2 text-xs font-semibold text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-900/20 hover:bg-indigo-100 dark:hover:bg-indigo-900/40 rounded-lg transition-colors"
                      >
                        <Edit size={14} /> {t('common.edit')}
                      </button>
                    )}
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => customer.id && setCustomerToDelete(customer.id)}
                        className="flex-1 flex items-center justify-center gap-1.5 py-2 text-xs font-semibold text-rose-500 bg-rose-50 dark:bg-rose-900/10 hover:bg-rose-100 dark:hover:bg-rose-900/30 rounded-lg transition-colors"
                      >
                        <Trash2 size={14} /> {t('common.delete')}
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop table view */}
            <div className="hidden md:block overflow-x-auto custom-scrollbar">
              <table className="w-full text-left whitespace-nowrap min-w-[760px]">
                <thead className="bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-700 font-semibold text-[11px] text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                  <tr>
                    <th className="px-6 py-4">{t('customers.name')}</th>
                    <th className="px-6 py-4">{t('customers.phone')}</th>
                    <th className="px-6 py-4 text-right">{t('customers.total_spent')}</th>
                    <th className="px-6 py-4 text-right">{t('customers.credit_balance')}</th>
                    <th className="px-6 py-4 text-right">{t('customers.actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-700/50">
                  {paginatedCustomers.map((customer) => (
                    <tr
                      key={customer.id}
                      onClick={() => openHistory(customer)}
                      className="hover:bg-slate-50 dark:hover:bg-slate-700/30 transition-colors cursor-pointer group"
                    >
                      <td className="px-6 py-4">
                        <div className="flex items-center gap-3">
                          <div className="w-10 h-10 rounded-xl bg-indigo-500 text-white font-bold text-sm uppercase flex items-center justify-center shrink-0">
                            {(customer.name || '?').charAt(0)}
                          </div>
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-800 dark:text-white text-sm group-hover:underline">{customer.name}</div>
                            {customer.email && (
                              <div className="flex items-center gap-1.5 text-xs text-slate-400 mt-0.5">
                                <Mail size={11} />
                                <span className="truncate max-w-[220px]">{customer.email}</span>
                              </div>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="px-6 py-4">
                        <div className="flex items-center gap-1.5 text-slate-700 dark:text-slate-300">
                          <Phone size={12} className="text-slate-400" />
                          <span className="font-semibold font-mono text-xs">{customer.phone || '---'}</span>
                        </div>
                      </td>
                      <td className="px-6 py-4 text-right">
                        <span className="text-sm font-semibold text-slate-800 dark:text-white tracking-tight">
                          {formatCurrency(customer.totalSpent || 0)}
                        </span>
                      </td>
                      <td className="px-6 py-4 text-right">
                        <span className={clsx(
                          'text-sm font-black tracking-tight px-3 py-1.5 rounded-xl border inline-block',
                          (customer.balance || 0) > 0
                            ? 'bg-rose-50 dark:bg-rose-900/10 text-rose-600 dark:text-rose-400 border-rose-200 dark:border-rose-900/50'
                            : 'bg-emerald-50 dark:bg-emerald-900/10 text-emerald-600 dark:text-emerald-400 border-emerald-200 dark:border-emerald-900/50'
                        )}>
                          {formatCurrency(customer.balance || 0)}
                        </span>
                      </td>
                      <td className="px-6 py-4 text-right" onClick={e => e.stopPropagation()}>
                        <div className="flex justify-end items-center gap-1">
                          {hasPermission('customers_edit') && (customer.balance || 0) > 0 && (
                            <button
                              type="button"
                              onClick={() => setShowPayment(customer)}
                              className="px-3 py-2 flex items-center gap-1.5 text-xs font-semibold text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-900/20 rounded-lg transition-colors"
                              title={t('customers.pay')}
                            >
                              <Wallet size={15} /> {t('customers.pay')}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openHistory(customer)}
                            className="p-2 text-slate-500 hover:text-slate-800 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-700 rounded-lg transition-colors"
                            title={t('customers.history')}
                          >
                            <History size={16} />
                          </button>
                          {hasPermission('customers_edit') && (
                            <button
                              type="button"
                              onClick={() => openEdit(customer)}
                              className="p-2 text-slate-500 hover:text-slate-800 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-700 rounded-lg transition-colors"
                              title={t('customers.edit_customer')}
                            >
                              <Edit size={16} />
                            </button>
                          )}
                          {isAdmin && (
                            <button
                              type="button"
                              onClick={() => customer.id && setCustomerToDelete(customer.id)}
                              className="p-2 text-slate-500 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-900/20 rounded-lg transition-colors"
                              title={t('common.delete')}
                            >
                              <Trash2 size={16} />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <Pagination
              currentPage={currentPage}
              totalPages={totalPages}
              onPageChange={setCurrentPage}
              totalItems={totalCustomers}
              itemsPerPage={pageSize}
              onItemsPerPageChange={setPageSize}
            />
          </>
        ) : !hasAnyCustomer ? (
          /* Empty State: no customers at all */
          <div className="py-20 md:py-28 px-6 text-center">
            <div className="w-20 h-20 mx-auto mb-5 rounded-2xl bg-slate-100 dark:bg-slate-700/50 flex items-center justify-center">
              <Users size={40} strokeWidth={1.5} className="text-slate-300 dark:text-slate-500" />
            </div>
            <h3 className="text-lg md:text-xl font-semibold text-slate-800 dark:text-white uppercase tracking-tight">
              {t('customers.no_customers')}
            </h3>
            <p className="text-xs font-semibold text-slate-500 dark:text-slate-400 mt-2 uppercase tracking-wider">
              {t('customers.no_customers_desc')}
            </p>
            {hasPermission('customers_add') && (
              <button
                type="button"
                onClick={openAdd}
                className="mt-7 px-8 py-3 bg-slate-900 dark:bg-indigo-600 text-white rounded-xl font-semibold text-xs uppercase tracking-wider inline-flex items-center gap-2 hover:bg-black dark:hover:bg-indigo-500 transition-colors"
              >
                <Plus size={16} />
                {t('customers.add_your_first', 'Add Your First Customer')}
              </button>
            )}
          </div>
        ) : (
          /* Empty State: search has no match */
          <div className="py-20 px-6 text-center">
            <div className="w-16 h-16 mx-auto mb-4 rounded-2xl bg-slate-100 dark:bg-slate-700/50 flex items-center justify-center">
              <Search size={30} strokeWidth={1.5} className="text-slate-300 dark:text-slate-500" />
            </div>
            <h3 className="text-base font-semibold text-slate-800 dark:text-white uppercase tracking-tight">
              {t('customers.no_match', 'No customers match your search')}
            </h3>
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="mt-5 px-6 py-2.5 bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-xl font-semibold text-xs uppercase tracking-wider hover:bg-slate-200 dark:hover:bg-slate-600 transition-colors"
            >
              {t('common.clear', 'Clear Search')}
            </button>
          </div>
        )}
      </div>

      {/* Modals */}
      {showPayment && (
        <CustomerPaymentModal
          customer={showPayment}
          onClose={() => setShowPayment(null)}
          onPaymentComplete={fetchCustomers}
        />
      )}

      <ConfirmationModal
        isOpen={!!customerToDelete}
        onClose={() => setCustomerToDelete(null)}
        onConfirm={handleConfirmDelete}
        title={t('customers.delete_title')}
        message={t('customers.delete_confirm')}
        confirmText={t('common.delete')}
        variant="danger"
      />
    </div>
  );
};

export default CustomerList;
