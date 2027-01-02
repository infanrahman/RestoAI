import React from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { useTranslation } from 'react-i18next';
import {
 LayoutDashboard,
 ShoppingCart,
 Package,
 FileText,
 Settings,
 LogOut,
 TrendingUp,
 ShoppingBag,
 DollarSign,
 Users,
 BookOpen,
 FileSpreadsheet,
 ArrowLeftRight,
 ClipboardList,
 ChefHat,
 BedDouble,
 Scale,
 UserCheck,
 QrCode,
 ShieldCheck,
 Zap
} from 'lucide-react';
import { useSettings } from '../../contexts/SettingsContext';
import { useMode } from '../../contexts/ModeContext';
import { useSyncStatus } from '../../App';
import clsx from 'clsx';

interface SidebarProps {
 isOpen?: boolean;
 onClose?: () => void;
}

const Sidebar: React.FC<SidebarProps> = ({ isOpen = true, onClose = () => {} }) => {
 const { user, logout, hasPermission } = useAuth();
 const { settings } = useSettings();
 const { appMode, resetMode } = useMode();
 const syncStatus = useSyncStatus();
 const { t } = useTranslation();
 const location = useLocation();
 const role = user?.role || 'shopkeeper';

 const isDevice = !window.electron;

 const allLinks = [
 { to: '/pos', icon: ShoppingCart, label: isDevice && appMode !== 'pos' ? 'Take Order' : t('sidebar.pos', { defaultValue: 'POS' }), permission: 'pos_access' },
 { to: '/kds', icon: ChefHat, label: t('sidebar.kds', { defaultValue: 'Kitchen (KDS)' }), permission: null },
 { to: '/qr-menu', icon: QrCode, label: t('sidebar.qr_menu', { defaultValue: 'QR Self-Order' }), permission: null },
 { to: '/hotel', icon: BedDouble, label: t('sidebar.hotel', { defaultValue: 'Hotel PMS' }), permission: null },
 { to: '/sales', icon: TrendingUp, label: t('sidebar.sales', { defaultValue: 'Sales' }), permission: 'sales_view', exactTab: 'invoice' },
 { to: '/quick-pay', icon: Zap, label: t('sidebar.quick_pay', { defaultValue: 'Quick Pay' }), permission: null },
 { to: '/sales?tab=order', icon: ClipboardList, label: t('sidebar.orders', { defaultValue: 'Orders' }), permission: 'sales_view', exactTab: 'order' },
 { to: '/customers', icon: Users, label: t('sidebar.customers', { defaultValue: 'Customers' }), permission: 'customers_view' },
 { to: '/inventory', icon: Package, label: t('sidebar.menu', { defaultValue: 'Menu' }), permission: 'inventory_view' },
 { to: '/accounting', icon: Scale, label: t('sidebar.accounting', { defaultValue: 'Accounting' }), permission: null },
 { to: '/zatca', icon: ShieldCheck, label: t('sidebar.zatca_center', { defaultValue: 'ZATCA Center' }), permission: null },
 { to: '/hr', icon: UserCheck, label: t('sidebar.hr', { defaultValue: 'HR & Payroll' }), permission: null },
 { to: '/reports', icon: FileText, label: t('sidebar.reports', { defaultValue: 'Reports' }), permission: 'reports_view' },
 { to: '/settings', icon: Settings, label: t('sidebar.settings', { defaultValue: 'Settings' }), permission: 'settings_any' },
 { to: '/dashboard', icon: LayoutDashboard, label: t('sidebar.dashboard', { defaultValue: 'Dashboard' }), permission: null },
 { to: '/expenses', icon: DollarSign, label: t('sidebar.expenses', { defaultValue: 'Expenses' }), permission: 'expenses_view' },
 { to: '/purchase', icon: ShoppingBag, label: t('sidebar.purchase', { defaultValue: 'Purchase' }), permission: 'purchases_view' },
 { to: '/suppliers', icon: Package, label: t('sidebar.suppliers', { defaultValue: 'Suppliers' }), permission: 'suppliers_view' },
 { to: '/cash-book', icon: BookOpen, label: t('sidebar.cashbook', { defaultValue: 'Cash Book' }), permission: 'cashbook_access' },
 { to: '/spreadsheet', icon: FileSpreadsheet, label: t('sidebar.excel_sheet', { defaultValue: 'Spreadsheet' }), permission: null },
 ];

 const links = allLinks.filter(link => {
 if (link.to === '/kds' && (settings.enableKds === false || isDevice)) return false;
 if (link.to === '/zatca' && isDevice) return false;
 if (link.to === '/hotel' && settings.enableHotelPms === false) return false;
 if (link.to === '/quick-pay' && !settings.enableQuickPay) return false;
 // Device in Waiter mode: only order taking, orders and sync setup.
 // Device in POS mode: same links as the PC (filtered by the user permissions below).
 if (isDevice && appMode !== 'pos') {
   return ['/pos', '/sales?tab=order', '/settings'].includes(link.to);
 }
 if (appMode === 'kds') {
   const kdsRoutes = ['/kds', '/settings'];
   return kdsRoutes.includes(link.to);
 }
 if (appMode === 'waiter') {
   const waiterRoutes = ['/pos', '/kds', '/hotel', '/inventory', '/sales', '/sales?tab=order', '/reports', '/dashboard', '/settings'];
   if (!waiterRoutes.includes(link.to)) return false;
   if (link.to === '/settings') return true;
 }

 if (!link.permission) {
 if (link.to === '/spreadsheet') return settings.enableSpreadsheet;
 return true;
 }
 if (link.permission === 'settings_any') {
 return role === 'admin'
 || hasPermission('settings_general')
 || hasPermission('settings_taxes')
 || hasPermission('settings_invoice')
 || hasPermission('settings_printers')
 || hasPermission('settings_backup')
 || hasPermission('users_manage');
 }
 return hasPermission(link.permission);
 });

 // Sidebar links grouped into labelled sections.
 const sectionGroups = [
   { id: 'operations', title: t('sidebar.section_operations', { defaultValue: 'Operations' }), routes: ['/pos', '/kds', '/qr-menu', '/hotel'] },
   { id: 'sales', title: t('sidebar.section_sales', { defaultValue: 'Sales & Customers' }), routes: ['/sales', '/quick-pay', '/sales?tab=order', '/customers'] },
   { id: 'inventory', title: t('sidebar.section_inventory', { defaultValue: 'Inventory & Purchase' }), routes: ['/inventory', '/purchase', '/suppliers'] },
   { id: 'finance', title: t('sidebar.section_finance', { defaultValue: 'Finance' }), routes: ['/accounting', '/zatca', '/expenses', '/cash-book'] },
   { id: 'management', title: t('sidebar.section_management', { defaultValue: 'Management' }), routes: ['/dashboard', '/reports', '/hr', '/spreadsheet', '/settings'] },
 ];

 const navRef = React.useRef<HTMLElement>(null);

 const handleKeyDown = (e: React.KeyboardEvent, index: number) => {
 if (e.key === 'ArrowDown') {
 e.preventDefault();
 const next = document.getElementById(`sidebar-link-${index + 1}`);
 if (next) (next as HTMLElement).focus();
 } else if (e.key === 'ArrowUp') {
 e.preventDefault();
 const prev = document.getElementById(`sidebar-link-${index - 1}`);
 if (prev) (prev as HTMLElement).focus();
 }
 };

 const checkLinkActive = (link: typeof allLinks[0]) => {
   const searchParams = new URLSearchParams(location.search);
   const currentTab = searchParams.get('tab');
   if (link.to === '/sales?tab=order') {
     return location.pathname === '/sales' && currentTab === 'order';
   }
   if (link.to === '/sales') {
     return location.pathname === '/sales' && currentTab !== 'order';
   }
   if (link.to === '/dashboard') {
     return location.pathname === '/' || location.pathname === '/dashboard';
   }
   return location.pathname.startsWith(link.to);
 };

 const handleNavClick = () => {
   if (window.innerWidth < 768) {
     onClose();
   }
 };

 return (
    <>
      {/* Backdrop for mobile phones (< 768px) */}
      <div
        onClick={onClose}
        className={clsx(
          "fixed inset-0 bg-slate-900/75 backdrop-blur-sm z-[65] md:hidden transition-opacity duration-300",
          isOpen ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none"
        )}
      />

      {/* Sidebar Panel - Always static on md+ when open, drawer on mobile */}
      <div 
        className={clsx(
          "fixed inset-y-0 left-0 bg-[#141b2d] text-slate-300 border-r border-slate-800/60 flex flex-col z-[70] overflow-hidden shadow-xl transition-all duration-300 ease-in-out md:static shrink-0 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] md:pt-0 md:pb-0",
          isOpen ? "w-52 translate-x-0" : "w-0 -translate-x-full md:translate-x-0 border-none"
        )}
      >
        <div className="w-52 h-full flex flex-col shrink-0">
          {/* Header - Centered Stack Logo + Billing App */}
          <div className="pt-5 pb-4 px-4 flex flex-col items-center justify-center relative">
            <div className="w-11 h-11 rounded-2xl bg-blue-600/20 border border-blue-500/30 flex items-center justify-center text-blue-400 shadow-inner mb-2">
              <ShoppingCart size={24} strokeWidth={2.2} />
            </div>
            <div className="text-center">
              <h1 className="text-base font-extrabold text-amber-400 tracking-tight leading-none">
                Billing
              </h1>
              <p className="text-xs text-slate-200 font-semibold tracking-wide mt-0.5">App</p>
            </div>
          </div>

 {/* Nav links */}
 <nav ref={navRef} className="flex-1 overflow-y-auto px-3 py-1 space-y-1 custom-scrollbar">
 {/* All sections, grouped and labelled. */}
 {sectionGroups.map(group => {
   const groupLinks = group.routes
     .map(route => links.find(l => l.to === route))
     .filter((l): l is typeof links[number] => Boolean(l));
   if (groupLinks.length === 0) return null;
   return (
     <div key={group.id} className="pt-2 first:pt-0">
       <span className="block px-3.5 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-500">
         {group.title}
       </span>
       <div className="space-y-1">
         {groupLinks.map(link => {
           const index = allLinks.indexOf(link);
           const active = checkLinkActive(link);
           return (
             <NavLink
               key={link.to}
               to={link.to}
               state={isDevice && link.to === '/pos' ? { pickTableAt: Date.now() } : undefined}
               id={`sidebar-link-${index}`}
               onKeyDown={(e) => handleKeyDown(e, index)}
               onClick={handleNavClick}
               className={clsx(
                 "flex items-center gap-3 px-3.5 py-2.5 rounded-xl outline-none group transition-all duration-200 relative",
                 active
                   ? "bg-blue-600 text-white font-bold shadow-lg shadow-blue-600/30"
                   : "text-slate-400 hover:bg-slate-800/70 hover:text-white font-medium"
               )}
             >
               <link.icon size={18} className={clsx("shrink-0", active ? "text-white" : "text-slate-400 group-hover:text-white")} />
               <span className="text-sm tracking-tight truncate">
                 {link.label}
               </span>
             </NavLink>
           );
         })}
       </div>
     </div>
   );
 })}
 </nav>

 {/* Status & Logout Footer */}
 <div className="p-3 space-y-2">
 {/* Online / Sync Card */}
 <div className="px-3.5 py-2.5 rounded-xl bg-slate-800/60 border border-slate-700/50 flex flex-col gap-1">
   <div className="flex items-center gap-2">
     <span className={clsx(
       "w-2 h-2 rounded-full",
       syncStatus === 'connected' && "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.6)]",
       syncStatus === 'connecting' && "bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.6)]",
       syncStatus === 'disconnected' && "bg-slate-400"
     )} />
     <span className="text-xs font-bold text-white">
       {syncStatus === 'connected' ? 'Online' : syncStatus === 'connecting' ? 'Connecting' : 'Offline'}
     </span>
   </div>
   <span className="text-[10px] text-slate-400 font-medium">
     Sync: 1 min ago
   </span>
 </div>

 <button type="button"
 onClick={() => { onClose(); resetMode(); }}
 className="flex items-center justify-between px-3.5 py-2 w-full rounded-xl bg-slate-800/40 hover:bg-slate-800 text-slate-300 hover:text-white transition-colors group border border-slate-800"
 >
 <div className="flex items-center gap-2.5">
 <ArrowLeftRight size={15} />
 <span className="font-semibold text-xs">{t('common.switch_mode', { defaultValue: 'Switch Mode' })}</span>
 </div>
 <span className={clsx(
   "text-[9px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full",
   appMode === 'waiter'
     ? "bg-orange-500/20 text-orange-300"
     : appMode === 'kds'
     ? "bg-emerald-500/20 text-emerald-300"
     : "bg-blue-500/20 text-blue-300"
 )}>
   {appMode === 'waiter' ? 'Waiter' : appMode === 'kds' ? 'KDS' : 'ERP'}
 </span>
 </button>

 <button type="button"
 onClick={() => { resetMode(); logout(); }}
 className="flex items-center gap-3 px-3.5 py-2.5 w-full rounded-xl bg-slate-800/50 hover:bg-rose-500/20 text-slate-300 hover:text-rose-300 border border-slate-700/50 hover:border-rose-500/30 transition-colors group"
 >
 <LogOut size={17} />
 <span className="font-bold text-xs">{t('sidebar.logout')}</span>
 </button>
 </div>
        </div>
      </div>
    </>
);
};

export default Sidebar;
