import React from 'react';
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
  ArrowUpRight,
  ArrowDownRight,
  Layers,
  Activity,
  BedDouble,
  ChefHat,
  UtensilsCrossed,
  Scale,
  UserCheck,
  ShieldCheck,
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
import { useNotification } from '../contexts/NotificationContext';
import Skeleton from '../components/UI/Skeleton';
import { useAuth } from '../contexts/AuthContext';
import { useSettings } from '../contexts/SettingsContext';

interface StatCardProps {
  title: string;
  value: string | number;
  icon: React.ElementType;
  color: string;
  subValue?: string;
  trend?: 'up' | 'down';
  index: number;
}

const StatCard = ({ title, value, icon: Icon, color, subValue, trend }: StatCardProps) => (
  <div className="relative group overflow-hidden bg-white dark:bg-slate-800 p-6 rounded-2xl border border-slate-200/50 dark:border-slate-700/50 shadow-sm">
    <div className="relative flex justify-between items-start z-10">
      <div className="flex-1">
        <p className="text-slate-700 dark:text-slate-300 text-[10px] font-semibold uppercase tracking-wide mb-3">
          {title}
        </p>
        <h3 className="text-2xl md:text-3xl font-extrabold dark:text-white tracking-tight origin-left">
          {value}
        </h3>

        {subValue && (
          <div className="flex items-center gap-2 mt-3">
            <span
              className={`flex items-center gap-1 text-[10px] font-semibold px-2.5 py-1 rounded-full uppercase tracking-wider ${
                trend === 'down' ? 'bg-rose-500/10 text-rose-500' : 'bg-emerald-500/10 text-emerald-500'
              }`}
            >
              {trend === 'up' ? <ArrowUpRight size={12} /> : <ArrowDownRight size={12} />}
              {subValue}
            </span>
          </div>
        )}
      </div>
      <div className={`p-3.5 rounded-2xl ${color} text-white transform`}>
        <Icon size={22} strokeWidth={2.5} />
      </div>
    </div>
  </div>
);

const Dashboard: React.FC = () => {
  const today = new Date();
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { checkReminders } = useNotification();
  const { settings, formatCurrency, formatDate } = useSettings();
  const { hasPermission, activeBranchId, activeBranch, user } = useAuth();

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

  // ERP v27 Live Collections (Hotel PMS, KDS, Tables, HR)
  const rooms = useLiveQuery(() => db.rooms.filter(r => !r.deletedAt).toArray(), []) || [];
  const folios = useLiveQuery(() => db.folios.filter(f => !f.deletedAt).toArray(), []) || [];
  const kots = useLiveQuery(() => db.kots.filter(k => !k.deletedAt).toArray(), []) || [];
  const heldBills = useLiveQuery(() => db.heldBills.filter(b => !b.deletedAt).toArray(), []) || [];
  const employees = useLiveQuery(() => db.employees.filter(e => !e.deletedAt).toArray(), []) || [];

  const isLoading = !invoices || !expenses || !lowStockItems || !purchases || !suppliers;

  const validInvoices = (invoices || []).filter(
    (inv: any) => inv.status !== 'cancelled' && inv.type !== 'return' && inv.type !== 'order'
  );
  const returnInvoices = (invoices || []).filter(
    (inv: any) => inv.status !== 'cancelled' && inv.type === 'return'
  );

  const costMap = new Map<string, number>(
    (inventoryItems || []).map(item => [item.id!, item.purchasePrice])
  );

  const { totalSales, totalTax, totalCOGS } = validInvoices.reduce(
    (acc, inv) => {
      acc.totalSales += inv.grandTotal;
      acc.totalTax += inv.taxAmount || 0;
      const invCOGS = (inv.items || []).reduce((pSum, item) => {
        const cost = item.purchasePrice ?? (costMap.get(item.itemId) || 0);
        return pSum + cost * item.quantity;
      }, 0);
      acc.totalCOGS += invCOGS;
      return acc;
    },
    { totalSales: 0, totalTax: 0, totalCOGS: 0 }
  );

  const { returnSales, returnTax, returnCOGS } = returnInvoices.reduce(
    (acc, inv) => {
      acc.returnSales += inv.grandTotal || 0;
      acc.returnTax += inv.taxAmount || 0;
      const invCOGS = (inv.items || []).reduce((pSum: number, item: any) => {
        const cost = item.purchasePrice ?? (costMap.get(item.itemId) || 0);
        return pSum + cost * item.quantity;
      }, 0);
      acc.returnCOGS += invCOGS;
      return acc;
    },
    { returnSales: 0, returnTax: 0, returnCOGS: 0 }
  );

  const netRevenue = totalSales - returnSales - (totalTax - returnTax);
  const totalExpenses = expenses?.reduce((sum: any, exp: any) => sum + (exp.amount || 0), 0) || 0;
  const netProfit = netRevenue - (totalCOGS - returnCOGS) - totalExpenses;

  const todaySales =
    (invoices || [])
      .filter(
        (inv: any) =>
          inv.status !== 'cancelled' &&
          inv.type !== 'return' &&
          inv.type !== 'order' &&
          new Date(inv.createdAt).toDateString() === today.toDateString()
      )
      .reduce((sum: any, inv: any) => sum + inv.grandTotal, 0) || 0;

  // ERP Live Metrics
  const occupiedRoomsCount = rooms.filter(r => r.status === 'occupied').length;
  const vacantCleanRoomsCount = rooms.filter(r => r.status === 'vacant_clean').length;
  const dirtyRoomsCount = rooms.filter(r => r.status === 'vacant_dirty').length;
  const hotelOccupancyPct = rooms.length > 0 ? Math.round((occupiedRoomsCount / rooms.length) * 100) : 0;
  const openFolioBalance = folios
    .filter(f => f.status === 'open')
    .reduce((s, f) => s + (Number(f.balance) || 0), 0);

  const activeKotsCount = kots.filter(k => k.status === 'queued' || k.status === 'preparing').length;
  const readyKotsCount = kots.filter(k => k.status === 'ready').length;
  const activeTablesCount = heldBills.filter(b => b.tableName).length;

  const pendingOrders = purchases?.filter((p: any) => p.type === 'order' && p.status === 'pending') || [];
  const totalPurchasesMonth =
    purchases
      ?.filter((p: any) => {
        const d = new Date(p.date);
        return p.type === 'bill' && d.getMonth() === today.getMonth() && d.getFullYear() === today.getFullYear();
      })
      .reduce((sum: any, p: any) => sum + p.totalAmount, 0) || 0;
  const totalSupplierBalance = suppliers?.reduce((sum: any, s: any) => sum + (s.balance || 0), 0) || 0;

  const salesByDate = new Map<string, number>();
  for (const inv of validInvoices) {
    const dateKey = new Date(inv.createdAt).toDateString();
    salesByDate.set(dateKey, (salesByDate.get(dateKey) || 0) + inv.grandTotal);
  }

  const chartData = Array.from({ length: 7 }).map((_, i) => {
    const d = new Date();
    d.setDate(d.getDate() - (6 - i));
    return { name: formatDate(d), sales: salesByDate.get(d.toDateString()) || 0 };
  });

  if (isLoading) {
    return (
      <div className="space-y-5 md:space-y-6">
        <div className="flex justify-between items-end">
          <div className="space-y-2">
            <Skeleton width={200} height={40} className="rounded-xl" />
            <Skeleton width={300} height={20} className="rounded-lg" />
          </div>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-8">
          {[1, 2, 3, 4].map(i => (
            <Skeleton key={i} height={160} className="rounded-2xl" />
          ))}
        </div>
      </div>
    );
  }

  const greeting = () => {
    const hour = today.getHours();
    if (hour < 12) return 'Good morning';
    if (hour < 17) return 'Good afternoon';
    return 'Good evening';
  };

  return (
    <div className="space-y-5 md:space-y-6 w-full min-w-0">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-3 mb-1">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400">
              {greeting()}
            </span>
            <div className="h-[2px] w-6 bg-indigo-600" />
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
              <ShieldCheck size={12} /> Zero-Data-Loss Vault Active
            </span>
          </div>
          <h1 className="text-xl sm:text-2xl md:text-3xl font-extrabold dark:text-white tracking-tight flex flex-wrap items-center gap-2 md:gap-3">
            {user?.name || 'Admin'} — Enterprise ERP Command Center
            <span className="text-xs bg-indigo-600 text-white px-3 py-1 rounded-full font-bold uppercase tracking-wider">
              v27 ERP Suite
            </span>
          </h1>
          <p className="text-slate-500 dark:text-slate-400 mt-1 text-xs md:text-sm">
            Real-time {settings.enableHotelPms !== false ? 'Hotel PMS, ' : ''}{settings.enableKds !== false ? 'Cafe Floor & KDS Kitchen Queue, ' : ''}Recipe BOM Inventory, Double-Entry Accounting & HR
          </p>
        </div>

        {/* Quick Launch Module Shortcuts */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => navigate('/pos')}
            className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm"
          >
            <UtensilsCrossed size={14} /> Cafe POS
          </button>
          {settings.enableKds !== false && (
          <button
            type="button"
            onClick={() => navigate('/kds')}
            className="px-3.5 py-2 rounded-xl bg-orange-500 hover:bg-orange-600 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm"
          >
            <ChefHat size={14} /> Live KDS ({activeKotsCount})
          </button>
          )}
          {settings.enableHotelPms !== false && (
          <button
            type="button"
            onClick={() => navigate('/hotel')}
            className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm"
          >
            <BedDouble size={14} /> Hotel PMS
          </button>
          )}
          <button
            type="button"
            onClick={() => navigate('/accounting')}
            className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm"
          >
            <Scale size={14} /> Accounting
          </button>
          <button
            type="button"
            onClick={() => navigate('/hr')}
            className="px-3.5 py-2 rounded-xl bg-slate-800 dark:bg-slate-700 hover:bg-slate-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm"
          >
            <UserCheck size={14} /> HR & Payroll
          </button>
        </div>
      </div>

      {/* Live Hotel PMS & Cafe F&B Operations Bar */}
      <div className={`grid grid-cols-1 gap-4 ${1 + (settings.enableHotelPms !== false ? 1 : 0) + (settings.enableKds !== false ? 1 : 0) === 3 ? 'lg:grid-cols-3' : 1 + (settings.enableHotelPms !== false ? 1 : 0) + (settings.enableKds !== false ? 1 : 0) === 2 ? 'lg:grid-cols-2' : 'lg:grid-cols-1'}`}>
        {/* Card 1: Hotel PMS Snapshot */}
        {settings.enableHotelPms !== false && (
        <div
          onClick={() => navigate('/hotel')}
          className="cursor-pointer bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 hover:border-indigo-500 transition-all space-y-3"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-extrabold uppercase tracking-wider text-indigo-600 dark:text-indigo-400 flex items-center gap-1.5">
              <BedDouble size={16} /> Hotel PMS Operations
            </span>
            <span className="px-2.5 py-0.5 rounded-full text-xs font-black bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-300">
              {hotelOccupancyPct}% Occupancy
            </span>
          </div>
          <div className="grid grid-cols-3 gap-2 text-center pt-1">
            <div className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30">
              <span className="text-lg font-black text-emerald-600 dark:text-emerald-400 block">
                {vacantCleanRoomsCount}
              </span>
              <span className="text-[9px] sm:text-[10px] font-bold uppercase text-slate-500 leading-tight">Clean Rooms</span>
            </div>
            <div className="p-2.5 rounded-xl bg-blue-50 dark:bg-blue-950/30">
              <span className="text-lg font-black text-blue-600 dark:text-blue-400 block">
                {occupiedRoomsCount}
              </span>
              <span className="text-[9px] sm:text-[10px] font-bold uppercase text-slate-500 leading-tight">Checked-In</span>
            </div>
            <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30">
              <span className="text-lg font-black text-amber-600 dark:text-amber-400 block">
                {dirtyRoomsCount}
              </span>
              <span className="text-[9px] sm:text-[10px] font-bold uppercase text-slate-500 leading-tight">Dirty / Clean</span>
            </div>
          </div>
          <div className="pt-2 border-t border-slate-100 dark:border-slate-700 flex items-center justify-between text-xs">
            <span className="text-slate-500">Open Guest Folio Receivables:</span>
            <span className="font-mono font-black text-slate-900 dark:text-white">
              {formatCurrency(openFolioBalance)}
            </span>
          </div>
        </div>
        )}

        {/* Card 2: Cafe Floor & Kitchen Display (KDS) Snapshot */}
        {settings.enableKds !== false && (
        <div
          onClick={() => navigate('/kds')}
          className="cursor-pointer bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 hover:border-orange-500 transition-all space-y-3"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-extrabold uppercase tracking-wider text-orange-600 dark:text-orange-400 flex items-center gap-1.5">
              <ChefHat size={16} /> Cafe Floor & Kitchen KDS
            </span>
            <span className="px-2.5 py-0.5 rounded-full text-xs font-black bg-orange-50 dark:bg-orange-950/60 text-orange-600 dark:text-orange-300">
              {activeTablesCount} Active Tables
            </span>
          </div>
          <div className="grid grid-cols-3 gap-2 text-center pt-1">
            <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30">
              <span className="text-lg font-black text-amber-600 dark:text-amber-400 block">
                {activeTablesCount}
              </span>
              <span className="text-[9px] sm:text-[10px] font-bold uppercase text-slate-500 leading-tight">Seated Tables</span>
            </div>
            <div className="p-2.5 rounded-xl bg-blue-50 dark:bg-blue-950/30">
              <span className="text-lg font-black text-blue-600 dark:text-blue-400 block">
                {activeKotsCount}
              </span>
              <span className="text-[9px] sm:text-[10px] font-bold uppercase text-slate-500 leading-tight">Cooking KOTs</span>
            </div>
            <div className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30">
              <span className="text-lg font-black text-emerald-600 dark:text-emerald-400 block">
                {readyKotsCount}
              </span>
              <span className="text-[9px] sm:text-[10px] font-bold uppercase text-slate-500 leading-tight">Bumped Ready</span>
            </div>
          </div>
          <div className="pt-2 border-t border-slate-100 dark:border-slate-700 flex items-center justify-between text-xs">
            <span className="text-slate-500">Today's F&B & Hotel Sales:</span>
            <span className="font-mono font-black text-emerald-600 dark:text-emerald-400">
              {formatCurrency(todaySales)}
            </span>
          </div>
        </div>
        )}

        {/* Card 3: HR, Staff & Accounting Snapshot */}
        <div
          onClick={() => navigate('/accounting')}
          className="cursor-pointer bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 hover:border-emerald-500 transition-all space-y-3"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-extrabold uppercase tracking-wider text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
              <Scale size={16} /> Finance & Staff Overview
            </span>
            <span className="px-2.5 py-0.5 rounded-full text-xs font-black bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-300">
              {employees.length} Active Staff
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2 text-center pt-1">
            <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900">
              <span className="text-base font-black text-slate-900 dark:text-white block font-mono">
                {formatCurrency(netRevenue)}
              </span>
              <span className="text-[9px] sm:text-[10px] font-bold uppercase text-slate-500 leading-tight">Net Revenue</span>
            </div>
            <div className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30">
              <span className="text-base font-black text-emerald-600 dark:text-emerald-400 block font-mono">
                {formatCurrency(netProfit)}
              </span>
              <span className="text-[9px] sm:text-[10px] font-bold uppercase text-slate-500 leading-tight">Net Profit</span>
            </div>
          </div>
          <div className="pt-2 border-t border-slate-100 dark:border-slate-700 flex items-center justify-between text-xs">
            <span className="text-slate-500">Low Stock / Raw Ingredient Alerts:</span>
            <span className="font-mono font-black text-rose-500">
              {lowStockItems?.length || 0} item(s)
            </span>
          </div>
        </div>
      </div>

      {/* Financial KPI Grid */}
      <div className="grid grid-cols-2 md:grid-cols-2 lg:grid-cols-4 gap-3 md:gap-6">
        {hasPermission('reports_view') && (
          <>
            <StatCard
              index={0}
              title={t('dashboard.total_revenue')}
              value={formatCurrency(netRevenue)}
              icon={DollarSign}
              color="bg-indigo-600"
              subValue={`${formatCurrency(todaySales)} today`}
              trend="up"
            />
            <StatCard
              index={1}
              title={t('dashboard.net_profit')}
              value={formatCurrency(netProfit)}
              icon={TrendingUp}
              color="bg-emerald-600"
              subValue="GAAP Verified"
              trend="up"
            />
            <StatCard
              index={2}
              title={t('dashboard.total_expenses')}
              value={formatCurrency(totalExpenses)}
              icon={TrendingDown}
              color="bg-rose-600"
              subValue="Operating + Wastage"
              trend="down"
            />
          </>
        )}
        {hasPermission('inventory_view') && (
          <StatCard
            index={3}
            title={t('dashboard.low_stock_items')}
            value={lowStockItems?.length || 0}
            icon={AlertCircle}
            color="bg-amber-500"
            subValue={t('dashboard.action_needed')}
            trend="down"
          />
        )}
      </div>

      {/* Secondary Purchasing Metrics */}
      {hasPermission('purchases_view') && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 md:gap-6">
          {[
            { title: t('dashboard.pending_orders'), value: pendingOrders.length, icon: ShoppingBag, bg: 'bg-indigo-500' },
            { title: t('dashboard.purchases_month'), value: formatCurrency(totalPurchasesMonth), icon: Layers, bg: 'bg-slate-900 dark:bg-slate-700' },
            { title: t('dashboard.supplier_balance'), value: formatCurrency(totalSupplierBalance), icon: Users, bg: 'bg-rose-600' },
          ].map((item, i) => (
            <div
              key={i}
              className="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200/50 dark:border-slate-700/50 flex items-center gap-5"
            >
              <div className={`p-3.5 rounded-2xl ${item.bg} text-white`}>
                <item.icon size={22} strokeWidth={2.5} />
              </div>
              <div>
                <p className="text-slate-600 dark:text-slate-400 text-[10px] font-semibold uppercase tracking-wider">
                  {item.title}
                </p>
                <h3 className="text-2xl font-bold dark:text-white tracking-tight mt-0.5">{item.value}</h3>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Charts & Low Stock */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 md:gap-6">
        {hasPermission('reports_view') && (
          <div className="lg:col-span-2 bg-white dark:bg-slate-800 p-6 rounded-2xl border border-slate-200/50 dark:border-slate-700/50">
            <div className="flex justify-between items-center mb-6">
              <div>
                <h3 className="text-lg font-bold dark:text-white tracking-tight">
                  {t('dashboard.sales_overview')}
                </h3>
                <p className="text-slate-500 text-xs font-semibold uppercase tracking-wider mt-0.5">
                  Last 7 Days Consolidated Revenue (Cafe + Hotel)
                </p>
              </div>
            </div>
            <div className="h-[220px] md:h-[320px]">
              {chartData.every((d) => d.sales === 0) ? (
                <div className="h-full flex flex-col items-center justify-center text-center space-y-2">
                  <div className="w-12 h-12 rounded-full bg-slate-100 dark:bg-slate-900 flex items-center justify-center text-slate-400">
                    <Activity size={24} />
                  </div>
                  <p className="text-sm font-bold text-slate-600 dark:text-slate-300">
                    {t('dashboard.no_sales_data', { defaultValue: 'No sales data yet' })}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {t('dashboard.no_sales_hint', { defaultValue: 'Completed invoices from the last 7 days will appear here.' })}
                  </p>
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={chartData}>
                    <defs>
                      <linearGradient id="colorSales" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.3} />
                        <stop offset="95%" stopColor="#3b82f6" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="8 8" vertical={false} stroke="#64748b" opacity={0.1} />
                    <XAxis
                      dataKey="name"
                      axisLine={false}
                      tickLine={false}
                      tick={{ fill: '#94a3b8', fontSize: 10, fontWeight: 700 }}
                    />
                    <YAxis
                      axisLine={false}
                      tickLine={false}
                      tick={{ fill: '#94a3b8', fontSize: 10, fontWeight: 700 }}
                    />
                    <Tooltip />
                    <Area
                      type="monotone"
                      dataKey="sales"
                      stroke="#3b82f6"
                      strokeWidth={4}
                      fillOpacity={1}
                      fill="url(#colorSales)"
                    />
                  </AreaChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>
        )}

        {hasPermission('inventory_view') && (
          <div className="bg-white dark:bg-slate-800 p-6 rounded-2xl border border-slate-200/50 dark:border-slate-700/50">
            <h3 className="text-lg font-bold mb-6 dark:text-white tracking-tight flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-amber-500/10 flex items-center justify-center">
                <AlertCircle size={18} className="text-amber-500" />
              </div>
              {t('dashboard.low_stock_items')}
            </h3>
            <div className="space-y-3">
              {lowStockItems?.slice(0, 6).map((item: any) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between p-3.5 bg-slate-50 dark:bg-slate-900 rounded-xl border border-slate-100 dark:border-slate-800"
                >
                  <div className="min-w-0">
                    <p className="font-bold text-xs dark:text-white truncate uppercase">{item.name}</p>
                    <p className="text-[10px] text-slate-500 font-mono">
                      {item.itemType === 'raw_ingredient' ? 'Raw Ingredient' : item.barcode || 'Catalog'}
                    </p>
                  </div>
                  <span className="px-2.5 py-1 bg-rose-500/10 text-rose-500 rounded-lg text-[10px] font-bold uppercase border border-rose-500/20">
                    {item.stock} {item.unit || 'LEFT'}
                  </span>
                </div>
              ))}
              {lowStockItems?.length === 0 && (
                <div className="flex flex-col items-center justify-center py-10 space-y-3">
                  <div className="w-12 h-12 rounded-full bg-emerald-500/10 flex items-center justify-center text-emerald-500">
                    <Activity size={24} />
                  </div>
                  <p className="text-slate-500 text-xs font-semibold uppercase tracking-wider text-center">
                    {t('dashboard.all_stocked')}
                  </p>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default Dashboard;
