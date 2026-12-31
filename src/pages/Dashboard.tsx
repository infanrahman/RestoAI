import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { db } from '../services/db';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  DollarSign,
  TrendingUp,
  TrendingDown,
  AlertCircle,
  ShoppingBag,
  Users,
  Activity,
  BedDouble,
  ChefHat,
  UtensilsCrossed,
  FileText,
  ShieldAlert,
  ChevronRight,
  CheckCircle2,
  Receipt,
} from 'lucide-react';
import {
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  AreaChart,
  Area,
} from 'recharts';
import clsx from 'clsx';
import { useNotification } from '../contexts/NotificationContext';
import Skeleton from '../components/UI/Skeleton';
import { useAuth } from '../contexts/AuthContext';
import { useSettings } from '../contexts/SettingsContext';

interface KpiCardProps {
  title: string;
  value: string | number;
  sublabel?: string;
  icon: React.ElementType;
  iconTone: string;
  onClick?: () => void;
}

const KpiCard: React.FC<KpiCardProps> = ({ title, value, sublabel, icon: Icon, iconTone, onClick }) => (
  <div
    onClick={onClick}
    className={clsx(
      'bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200/80 dark:border-slate-800 transition-colors',
      onClick && 'cursor-pointer hover:border-slate-300 dark:hover:border-slate-700'
    )}
  >
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{title}</p>
        <h3 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white tracking-tight mt-1.5 truncate">
          {value}
        </h3>
        {sublabel && (
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 truncate">{sublabel}</p>
        )}
      </div>
      <div className={clsx('w-10 h-10 rounded-xl flex items-center justify-center shrink-0', iconTone)}>
        <Icon size={19} strokeWidth={2.2} />
      </div>
    </div>
  </div>
);

const Dashboard: React.FC = () => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { checkReminders } = useNotification();
  const { settings, formatCurrency, formatDate } = useSettings();
  const { hasPermission, activeBranchId, activeBranch, user } = useAuth();
  const [chartRange, setChartRange] = useState<7 | 30>(7);

  React.useEffect(() => {
    checkReminders();
  }, [checkReminders]);

  const invoices = useLiveQuery(
    () =>
      activeBranch?.isMaster
        ? db.invoices.filter((i: any) => !i.deletedAt).toArray()
        : db.invoices.where('branchId').equals(activeBranchId).filter((i: any) => !i.deletedAt).toArray(),
    [activeBranchId, activeBranch?.isMaster]
  );
  const expenses = useLiveQuery(
    () =>
      activeBranch?.isMaster
        ? db.expenses.filter((e: any) => !e.deletedAt).toArray()
        : db.expenses.where('branchId').equals(activeBranchId).filter((e: any) => !e.deletedAt).toArray(),
    [activeBranchId, activeBranch?.isMaster]
  );
  const lowStockItems = useLiveQuery(
    () =>
      activeBranch?.isMaster
        ? db.items.filter((i: any) => i.stock <= i.minStock && !i.deletedAt).toArray()
        : db.items
            .where('branchId')
            .equals(activeBranchId)
            .filter((i: any) => i.stock <= i.minStock && !i.deletedAt)
            .toArray(),
    [activeBranchId, activeBranch?.isMaster]
  );
  const purchases = useLiveQuery(
    () =>
      activeBranch?.isMaster
        ? db.purchases.filter((p: any) => !p.deletedAt).toArray()
        : db.purchases.where('branchId').equals(activeBranchId).filter((p: any) => !p.deletedAt).toArray(),
    [activeBranchId, activeBranch?.isMaster]
  );
  const suppliers = useLiveQuery(
    () =>
      activeBranch?.isMaster
        ? db.suppliers.filter((s: any) => !s.deletedAt).toArray()
        : db.suppliers
            .where('branchId')
            .equals(activeBranchId)
            .filter((s: any) => !s.deletedAt)
            .toArray(),
    [activeBranchId, activeBranch?.isMaster]
  );
  const inventoryItems = useLiveQuery(() => db.items.filter((i: any) => !i.deletedAt).toArray());

  const roomsQuery = useLiveQuery(() => db.rooms.filter((r) => !r.deletedAt).toArray(), []);
  const foliosQuery = useLiveQuery(() => db.folios.filter((f) => !f.deletedAt).toArray(), []);
  const kotsQuery = useLiveQuery(() => db.kots.filter((k) => !k.deletedAt).toArray(), []);
  const heldBillsQuery = useLiveQuery(() => db.heldBills.filter((b) => !b.deletedAt).toArray(), []);

  const isLoading = !invoices || !expenses || !lowStockItems || !purchases || !suppliers;

  const metrics = useMemo(() => {
    const today = new Date();
    const todayStr = today.toDateString();
    const invList = invoices || [];
    const expList = expenses || [];
    const purchList = purchases || [];
    const suppList = suppliers || [];
    const rooms = roomsQuery || [];
    const folios = foliosQuery || [];
    const kots = kotsQuery || [];
    const heldBills = heldBillsQuery || [];

    const validInvoices = invList.filter(
      (inv: any) => inv.status !== 'cancelled' && inv.type !== 'return' && inv.type !== 'order'
    );
    const returnInvoices = invList.filter(
      (inv: any) => inv.status !== 'cancelled' && inv.type === 'return'
    );

    const costMap = new Map<string, number>(
      (inventoryItems || []).map((item) => [item.id!, item.purchasePrice])
    );

    let totalSales = 0;
    let totalTax = 0;
    let totalCOGS = 0;
    let todaySales = 0;
    let todayCount = 0;
    const salesByDate = new Map<string, number>();

    for (const inv of validInvoices) {
      const grand = Number(inv.grandTotal) || 0;
      totalSales += grand;
      totalTax += Number(inv.taxAmount) || 0;
      for (const item of inv.items || []) {
        const cost = item.purchasePrice ?? (costMap.get(item.itemId) || 0);
        totalCOGS += cost * item.quantity;
      }
      const dStr = new Date(inv.createdAt).toDateString();
      salesByDate.set(dStr, (salesByDate.get(dStr) || 0) + grand);
      if (dStr === todayStr) {
        todaySales += grand;
        todayCount += 1;
      }
    }

    let returnSales = 0;
    let returnTax = 0;
    let returnCOGS = 0;
    for (const inv of returnInvoices) {
      returnSales += Number(inv.grandTotal) || 0;
      returnTax += Number(inv.taxAmount) || 0;
      for (const item of inv.items || []) {
        const cost = item.purchasePrice ?? (costMap.get(item.itemId) || 0);
        returnCOGS += cost * item.quantity;
      }
    }

    const netRevenue = totalSales - returnSales - (totalTax - returnTax);
    const totalExpenses = expList.reduce((sum: number, exp: any) => sum + (Number(exp.amount) || 0), 0);
    const netProfit = netRevenue - (totalCOGS - returnCOGS) - totalExpenses;

    const pendingZatcaCount = invList.filter(
      (inv: any) => inv.status !== 'cancelled' && (inv.zatcaStatus === 'PENDING' || inv.zatcaStatus === 'ERROR')
    ).length;

    const pendingOrdersCount = purchList.filter((p: any) => p.type === 'order' && p.status === 'pending').length;
    const totalSupplierBalance = suppList.reduce((sum: number, s: any) => sum + (Number(s.balance) || 0), 0);

    const occupiedRoomsCount = rooms.filter((r) => r.status === 'occupied').length;
    const openFolioBalance = folios
      .filter((f) => f.status === 'open')
      .reduce((s, f) => s + (Number(f.balance) || 0), 0);
    const activeKotsCount = kots.filter((k) => k.status === 'queued' || k.status === 'preparing').length;
    const activeTablesCount = heldBills.filter((b) => b.tableName).length;

    return {
      netRevenue,
      netProfit,
      totalExpenses,
      todaySales,
      todayCount,
      salesByDate,
      pendingZatcaCount,
      pendingOrdersCount,
      totalSupplierBalance,
      totalRooms: rooms.length,
      occupiedRoomsCount,
      openFolioBalance,
      activeKotsCount,
      activeTablesCount,
    };
  }, [invoices, expenses, purchases, suppliers, inventoryItems, roomsQuery, foliosQuery, kotsQuery, heldBillsQuery]);

  const chartData = useMemo(() => {
    return Array.from({ length: chartRange }).map((_, i) => {
      const d = new Date();
      d.setDate(d.getDate() - (chartRange - 1 - i));
      return {
        name: formatDate(d),
        sales: metrics.salesByDate.get(d.toDateString()) || 0,
      };
    });
  }, [chartRange, metrics.salesByDate, formatDate]);

  const chartPeriodTotal = useMemo(
    () => chartData.reduce((sum, d) => sum + d.sales, 0),
    [chartData]
  );

  if (isLoading) {
    return (
      <div className="space-y-6">
        <div className="space-y-2">
          <Skeleton width={220} height={32} className="rounded-xl" />
          <Skeleton width={160} height={16} className="rounded-lg" />
        </div>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <Skeleton key={i} height={112} className="rounded-2xl" />
          ))}
        </div>
        <Skeleton height={300} className="rounded-2xl" />
      </div>
    );
  }

  const today = new Date();
  const hour = today.getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

  const statusPills = [
    settings.enableHotelPms !== false && metrics.totalRooms > 0
      ? {
          id: 'hotel',
          label: 'Hotel Rooms',
          value: `${metrics.occupiedRoomsCount}/${metrics.totalRooms} occupied`,
          extra: metrics.openFolioBalance > 0 ? formatCurrency(metrics.openFolioBalance) : undefined,
          icon: BedDouble,
          tone: 'text-indigo-600 dark:text-indigo-400 bg-indigo-500/10',
          to: '/hotel',
        }
      : null,
    metrics.activeTablesCount > 0
      ? {
          id: 'tables',
          label: 'Active Tables',
          value: `${metrics.activeTablesCount} seated`,
          icon: UtensilsCrossed,
          tone: 'text-orange-600 dark:text-orange-400 bg-orange-500/10',
          to: '/pos',
        }
      : null,
    settings.enableKds !== false && metrics.activeKotsCount > 0
      ? {
          id: 'kds',
          label: 'Kitchen Queue',
          value: `${metrics.activeKotsCount} cooking`,
          icon: ChefHat,
          tone: 'text-amber-600 dark:text-amber-400 bg-amber-500/10',
          to: '/kds',
        }
      : null,
    window.electron && metrics.pendingZatcaCount > 0
      ? {
          id: 'zatca',
          label: 'ZATCA Queue',
          value: `${metrics.pendingZatcaCount} pending`,
          icon: ShieldAlert,
          tone: 'text-rose-600 dark:text-rose-400 bg-rose-500/10',
          to: '/zatca',
        }
      : null,
  ].filter(Boolean) as Array<{
    id: string;
    label: string;
    value: string;
    extra?: string;
    icon: React.ElementType;
    tone: string;
    to: string;
  }>;

  const attentionCount =
    (lowStockItems?.length || 0) +
    (hasPermission('purchases_view') && metrics.pendingOrdersCount > 0 ? 1 : 0) +
    (window.electron && metrics.pendingZatcaCount > 0 ? 1 : 0);

  return (
    <div className="space-y-6 w-full min-w-0 max-w-7xl mx-auto">
      {/* Clean Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
            {greeting}, {user?.name || 'Admin'}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {formatDate(today)}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => navigate('/pos')}
            className="px-4 py-2.5 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold flex items-center gap-2 hover:opacity-90 transition"
          >
            <UtensilsCrossed size={15} />
            {t('sidebar.pos', { defaultValue: 'Open POS' })}
          </button>
          {hasPermission('reports_view') && (
            <button
              type="button"
              onClick={() => navigate('/reports')}
              className="px-4 py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold flex items-center gap-2 hover:bg-slate-50 dark:hover:bg-slate-800 transition"
            >
              <FileText size={15} />
              {t('sidebar.reports', { defaultValue: 'Reports' })}
            </button>
          )}
        </div>
      </div>

      {/* Single Primary KPI Row (No Duplicates) */}
      {hasPermission('reports_view') && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <KpiCard
            title={t('dashboard.today_sales', { defaultValue: "Today's Sales" })}
            value={formatCurrency(metrics.todaySales)}
            sublabel={`${metrics.todayCount} invoice${metrics.todayCount === 1 ? '' : 's'} today`}
            icon={Receipt}
            iconTone="bg-blue-500/10 text-blue-600 dark:text-blue-400"
            onClick={() => navigate('/sales')}
          />
          <KpiCard
            title={t('dashboard.total_revenue', { defaultValue: 'Net Revenue' })}
            value={formatCurrency(metrics.netRevenue)}
            sublabel="Excl. tax & returns"
            icon={DollarSign}
            iconTone="bg-indigo-500/10 text-indigo-600 dark:text-indigo-400"
            onClick={() => navigate('/reports')}
          />
          <KpiCard
            title={t('dashboard.net_profit', { defaultValue: 'Net Profit' })}
            value={formatCurrency(metrics.netProfit)}
            sublabel="After COGS & expenses"
            icon={TrendingUp}
            iconTone={
              metrics.netProfit >= 0
                ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                : 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
            }
            onClick={() => navigate('/reports')}
          />
          <KpiCard
            title={t('dashboard.total_expenses', { defaultValue: 'Total Expenses' })}
            value={formatCurrency(metrics.totalExpenses)}
            sublabel="Operating & wastage"
            icon={TrendingDown}
            iconTone="bg-rose-500/10 text-rose-600 dark:text-rose-400"
            onClick={() => navigate('/expenses')}
          />
        </div>
      )}

      {/* Compact Live Operations Strip (Only renders active/configured items) */}
      {statusPills.length > 0 && (
        <div className="flex flex-wrap gap-3">
          {statusPills.map((pill) => {
            const Icon = pill.icon;
            return (
              <button
                key={pill.id}
                type="button"
                onClick={() => navigate(pill.to)}
                className="flex items-center gap-3 px-4 py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 transition text-left"
              >
                <span className={clsx('w-8 h-8 rounded-lg flex items-center justify-center shrink-0', pill.tone)}>
                  <Icon size={16} />
                </span>
                <div>
                  <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 block leading-none">
                    {pill.label}
                  </span>
                  <span className="text-xs font-bold text-slate-900 dark:text-white mt-1 block">
                    {pill.value}
                    {pill.extra ? ` · ${pill.extra}` : ''}
                  </span>
                </div>
                <ChevronRight size={14} className="text-slate-400 ml-1" />
              </button>
            );
          })}
        </div>
      )}

      {/* Focused 2-Column Main Area */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left (2/3): Sales Overview */}
        {hasPermission('reports_view') && (
          <div className="lg:col-span-2 bg-white dark:bg-slate-900 p-6 rounded-2xl border border-slate-200/80 dark:border-slate-800">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  {t('dashboard.sales_overview', { defaultValue: 'Sales Overview' })}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Last {chartRange} days · {formatCurrency(chartPeriodTotal)}
                </p>
              </div>
              <div className="inline-flex rounded-xl bg-slate-100 dark:bg-slate-800 p-1 text-xs font-semibold">
                {([7, 30] as const).map((days) => (
                  <button
                    key={days}
                    type="button"
                    onClick={() => setChartRange(days)}
                    className={clsx(
                      'px-3 py-1 rounded-lg transition',
                      chartRange === days
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                    )}
                  >
                    {days}D
                  </button>
                ))}
              </div>
            </div>

            <div className="h-[240px] md:h-[290px]">
              {chartData.every((d) => d.sales === 0) ? (
                <div className="h-full flex flex-col items-center justify-center text-center space-y-2">
                  <div className="w-11 h-11 rounded-full bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-400">
                    <Activity size={20} />
                  </div>
                  <p className="text-sm font-semibold text-slate-700 dark:text-slate-300">
                    {t('dashboard.no_sales_data', { defaultValue: 'No sales data yet' })}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {t('dashboard.no_sales_hint', { defaultValue: `Completed invoices from the last ${chartRange} days will appear here.` })}
                  </p>
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={chartData}>
                    <defs>
                      <linearGradient id="colorSales" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.22} />
                        <stop offset="95%" stopColor="#3b82f6" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="6 6" vertical={false} stroke="#64748b" opacity={0.12} />
                    <XAxis
                      dataKey="name"
                      axisLine={false}
                      tickLine={false}
                      tick={{ fill: '#94a3b8', fontSize: 11 }}
                    />
                    <YAxis
                      axisLine={false}
                      tickLine={false}
                      tick={{ fill: '#94a3b8', fontSize: 11 }}
                    />
                    <Tooltip />
                    <Area
                      type="monotone"
                      dataKey="sales"
                      stroke="#3b82f6"
                      strokeWidth={2.5}
                      fillOpacity={1}
                      fill="url(#colorSales)"
                    />
                  </AreaChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>
        )}

        {/* Right (1/3): Needs Attention */}
        <div className="bg-white dark:bg-slate-900 p-6 rounded-2xl border border-slate-200/80 dark:border-slate-800 flex flex-col">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              {t('dashboard.action_needed', { defaultValue: 'Needs Attention' })}
            </h2>
            {attentionCount > 0 && (
              <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-500/10 text-amber-600 dark:text-amber-400">
                {attentionCount}
              </span>
            )}
          </div>

          <div className="space-y-2.5 flex-1">
            {hasPermission('purchases_view') && metrics.pendingOrdersCount > 0 && (
              <button
                type="button"
                onClick={() => navigate('/purchase')}
                className="w-full flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 hover:bg-slate-100 dark:hover:bg-slate-800 transition text-left"
              >
                <div className="flex items-center gap-2.5">
                  <ShoppingBag size={16} className="text-indigo-500 shrink-0" />
                  <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    {t('dashboard.pending_orders', { defaultValue: 'Pending Purchase Orders' })}
                  </span>
                </div>
                <span className="text-xs font-bold text-indigo-600 dark:text-indigo-400">
                  {metrics.pendingOrdersCount}
                </span>
              </button>
            )}

            {hasPermission('purchases_view') && metrics.totalSupplierBalance > 0 && (
              <button
                type="button"
                onClick={() => navigate('/suppliers')}
                className="w-full flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 hover:bg-slate-100 dark:hover:bg-slate-800 transition text-left"
              >
                <div className="flex items-center gap-2.5">
                  <Users size={16} className="text-rose-500 shrink-0" />
                  <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    {t('dashboard.supplier_balance', { defaultValue: 'Supplier Payables' })}
                  </span>
                </div>
                <span className="text-xs font-bold text-rose-600 dark:text-rose-400">
                  {formatCurrency(metrics.totalSupplierBalance)}
                </span>
              </button>
            )}

            {window.electron && metrics.pendingZatcaCount > 0 && (
              <button
                type="button"
                onClick={() => navigate('/zatca')}
                className="w-full flex items-center justify-between p-3 rounded-xl bg-rose-50 dark:bg-rose-950/30 hover:bg-rose-100/70 dark:hover:bg-rose-950/50 transition text-left"
              >
                <div className="flex items-center gap-2.5">
                  <ShieldAlert size={16} className="text-rose-500 shrink-0" />
                  <span className="text-xs font-semibold text-rose-700 dark:text-rose-300">
                    ZATCA Pending / Errors
                  </span>
                </div>
                <span className="text-xs font-bold text-rose-600 dark:text-rose-400">
                  {metrics.pendingZatcaCount}
                </span>
              </button>
            )}

            {hasPermission('inventory_view') && (lowStockItems?.length || 0) > 0 && (
              <div className="pt-2 space-y-2">
                <div className="flex items-center justify-between px-1">
                  <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                    <AlertCircle size={13} className="text-amber-500" />
                    {t('dashboard.low_stock_items', { defaultValue: 'Low Stock Items' })}
                  </span>
                  <button
                    type="button"
                    onClick={() => navigate('/inventory')}
                    className="text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    View all
                  </button>
                </div>
                {lowStockItems.slice(0, 5).map((item: any) => (
                  <div
                    key={item.id}
                    onClick={() => navigate('/inventory')}
                    className="cursor-pointer flex items-center justify-between p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
                  >
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate pr-2">
                      {item.name}
                    </span>
                    <span className="px-2 py-0.5 rounded-md bg-rose-500/10 text-rose-600 dark:text-rose-400 text-[11px] font-bold shrink-0">
                      {item.stock} {item.unit || 'left'}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {attentionCount === 0 && metrics.totalSupplierBalance === 0 && (
              <div className="flex flex-col items-center justify-center py-12 text-center space-y-2">
                <div className="w-11 h-11 rounded-full bg-emerald-500/10 flex items-center justify-center text-emerald-500">
                  <CheckCircle2 size={22} />
                </div>
                <p className="text-sm font-semibold text-slate-700 dark:text-slate-300">
                  {t('dashboard.all_stocked', { defaultValue: 'Everything looks good' })}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  No low stock alerts or pending actions right now.
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default Dashboard;
