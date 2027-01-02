import React, { useEffect, lazy, Suspense, useState, createContext, useContext } from 'react';
import { useTranslation } from 'react-i18next';
import { HashRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { NotificationProvider, useNotification } from './contexts/NotificationContext';
import { SettingsProvider, useSettings } from './contexts/SettingsContext';
import { LicenseProvider } from './contexts/LicenseContext';
import { KeyboardProvider } from './contexts/KeyboardContext';
import { ModeProvider, useMode } from './contexts/ModeContext';
import { PermissionService } from './services/permissionService';
import { getSlotForPurpose } from './services/printerSlots';
import ToastContainer from './components/UI/ToastContainer';
const Login = lazy(() => import('./pages/Login'));
const ModeSelection = lazy(() => import('./pages/ModeSelection'));
const MainLayout = lazy(() => import('./components/Layout/MainLayout'));
const Settings = lazy(() => import('./pages/Settings/Settings'));
const Dashboard = lazy(() => import('./pages/Dashboard'));
const PosTerminal = lazy(() => import('./pages/POS/PosTerminal'));
const DeviceOrderScreen = lazy(() => import('./pages/POS/DeviceOrderScreen'));
const ItemList = lazy(() => import('./pages/Inventory/ItemList'));
const ItemForm = lazy(() => import('./pages/Inventory/ItemForm'));
const Sales = lazy(() => import('./pages/Sales'));
const NewSaleOrder = lazy(() => import('./pages/Sales/NewSaleOrder'));
const Expenses = lazy(() => import('./pages/Transactions/Expenses'));
const PurchaseOrders = lazy(() => import('./pages/Purchase/PurchaseOrders'));
const NewPurchaseBill = lazy(() => import('./pages/Purchase/NewPurchaseBill'));
const CustomerList = lazy(() => import('./pages/Customers/CustomerList'));
const CustomerFormPage = lazy(() => import('./pages/Customers/CustomerFormPage'));
const CustomerHistoryPage = lazy(() => import('./pages/Customers/CustomerHistoryPage'));
const Suppliers = lazy(() => import('./pages/Suppliers/Suppliers'));
const SupplierDetails = lazy(() => import('./pages/Suppliers/SupplierDetails'));
const Reports = lazy(() => import('./pages/Reports/Reports'));
const CashBook = lazy(() => import('./pages/CashBook/CashBook'));
const Spreadsheet = lazy(() => import('./pages/Spreadsheet/Spreadsheet'));
const KitchenDisplay = lazy(() => import('./pages/KDS/KitchenDisplay'));
const HotelPMS = lazy(() => import('./pages/Hotel/HotelPMS'));
const AccountingHub = lazy(() => import('./pages/Accounting/AccountingHub'));
const HRManagement = lazy(() => import('./pages/HR/HRManagement'));
const GuestSelfOrder = lazy(() => import('./pages/GuestOrder/GuestSelfOrder'));
const QrMenuManager = lazy(() => import('./pages/GuestOrder/QrMenuManager'));
const ZatcaCenter = lazy(() => import('./pages/Zatca/ZatcaCenter'));
const QuickPaySales = lazy(() => import('./pages/QuickPay/QuickPaySales'));

import { useLicense } from './contexts/LicenseContext';
import { ActivationModal } from './components/Settings/LicenseComponents'; // Import modal
import { checkAndPerformAutoBackup, checkAndSelfHealFromVault, syncToExternalVault } from './services/backupService';
import ZatcaSyncService from './components/Background/ZatcaSyncService';
import { AutoUpdateBanner } from './components/UI/AutoUpdateBanner';
import { SyncEngine, type ConnectionStatus } from './services/syncEngine';

// Global sync status context — consumed by MainLayout header
// eslint-disable-next-line react-refresh/only-export-components -- global sync status context shared by the layout
export const SyncStatusContext = createContext<ConnectionStatus>('disconnected');
// eslint-disable-next-line react-refresh/only-export-components -- hook paired with the context above
export const useSyncStatus = () => useContext(SyncStatusContext);

const ProtectedRoute = ({ children }: { children: React.ReactNode }) => {
 const { isAuthenticated } = useAuth();
 const { appMode } = useMode();
 const { settings } = useSettings();
 if (!isAuthenticated) return <Navigate to="/login"/>;
 if (!appMode) return <ModeSelection />;
 if (appMode === 'kds' && settings.enableKds === false) return <ModeSelection />;
 return <>{children}</>;
};

const AppContent = () => {
 const { status, loading } = useLicense();
 const { addToast } = useNotification();
 const { appMode } = useMode();
 const { settings } = useSettings();
 const [syncStatus, setSyncStatus] = useState<ConnectionStatus>(
   SyncEngine.getConnectionStatus()
 );

 useEffect(() => {
   PermissionService.requestAllPermissions();
 }, []);

 // Device app: pull PC menu changes again when the app comes back to the screen.
 useEffect(() => {
   if (window.electron) return;
   const onResume = () => {
     if (document.visibilityState === 'hidden') return;
     const host = SyncEngine.getHostInfo().url;
     if (!host) return;
     if (SyncEngine.getConnectionStatus() === 'connected') {
       SyncEngine.startClientSync(5000);
       SyncEngine.syncNow().catch(() => {});
     } else {
       SyncEngine.initMobileSync();
     }
   };
   document.addEventListener('visibilitychange', onResume);
   window.addEventListener('focus', onResume);
   return () => {
     document.removeEventListener('visibilitychange', onResume);
     window.removeEventListener('focus', onResume);
   };
 }, []);

 useEffect(() => {
   SyncEngine.repairSyncedDates().catch(() => {});
   if (window.electron) {
     SyncEngine.initMasterListeners();
   } else if (appMode === 'pos' || appMode === 'waiter' || appMode === 'kds') {
     SyncEngine.initMobileSync();
   }
   const unsubscribe = SyncEngine.onConnectionChange(setSyncStatus);
   return () => unsubscribe();
 }, [appMode]);

 // Fix #1: Run auto-backup check every hour (not just once at startup)
 // Fix #10: Show user-facing toast on success or failure
 // Zero-Data-Loss Vault: Check self-healing on startup & mirror every 60s
 useEffect(() => {
 const initVaultAndBackup = async () => {
   const healRes = await checkAndSelfHealFromVault();
   if (healRes.healed) {
     addToast(`Restored ${healRes.restoredRecords} records from Persistent Data Vault after update.`, 'success');
   }
   const result = await checkAndPerformAutoBackup();
   if (result.status === 'success') {
     addToast('Auto backup completed successfully.', 'success');
   } else if (result.status === 'error') {
     addToast(`Auto backup failed: ${result.message}`, 'error');
   }
   await syncToExternalVault();
 };
 initVaultAndBackup();
 const backupInterval = setInterval(async () => {
   const result = await checkAndPerformAutoBackup();
   if (result.status === 'success') {
     addToast('Auto backup completed successfully.', 'success');
   }
 }, 60 * 60 * 1000);
 const vaultInterval = setInterval(() => {
   syncToExternalVault();
 }, 60 * 1000); // Mirror to external vault every 60 seconds
 return () => {
   clearInterval(backupInterval);
   clearInterval(vaultInterval);
 };
 }, [addToast]);

 useEffect(() => {
 const handleGlobalF8 = async (e: KeyboardEvent) => {
 if (e.key === 'F8') {
 e.preventDefault();
 try {
 const saved = localStorage.getItem('printerConfig');
 if (!saved) {
 addToast('Please configure a thermal printer in Settings first.', 'error');
 return;
 }
 const config = JSON.parse(saved);
 const drawerPrinter = getSlotForPurpose(config, 'receipt')?.printerName || config.thermal?.printerName || '';
 if (!drawerPrinter) {
 addToast('No receipt printer selected in Settings.', 'error');
 return;
 }
 if (window.electron && window.electron.openCashDrawer) {
 const success = await window.electron.openCashDrawer(drawerPrinter);
 if (success) {
 addToast('Cash drawer opened.', 'success');
 } else {
 addToast('Failed to open cash drawer. Check printer connection.', 'error');
 }
 } else {
 addToast('Cash drawer requires the desktop app.', 'error');
 }
 } catch (err) {
 console.error('Drawer error:', err);
 addToast('Error opening cash drawer.', 'error');
 }
 }
 };

 window.addEventListener('keydown', handleGlobalF8);
 return () => window.removeEventListener('keydown', handleGlobalF8);
 }, [addToast]);

 if (loading) {
 return <div className="flex h-screen w-screen items-center justify-center bg-slate-900 text-white">Loading...</div>;
 }

 if (status === 'expired' || status === 'pirated') {
 return (
 <>
 <ActivationModal isOpen={true} onClose={() => { }} canClose={false} />
 <div className="flex h-screen w-screen items-center justify-center bg-slate-950 text-slate-700">
 Access Blocked - License Expired
 </div>
 </>
);
 }

 return (
 <SyncStatusContext.Provider value={syncStatus}>
 <ToastContainer />
 <ZatcaSyncService />
 <AutoUpdateBanner />
 <Suspense fallback={<div className="flex h-screen w-screen items-center justify-center bg-slate-900 text-white font-bold tracking-wider uppercase">Loading module...</div>}>
 <Routes>
 <Route path="/login"element={<Login />} />
 <Route path="/guest-order"element={<GuestSelfOrder />} />

 <Route path="/"element={<ProtectedRoute><MainLayout /></ProtectedRoute>}>
 {appMode === 'waiter' || !window.electron ? (
   <Route index element={<Navigate to="/pos" replace />} />
 ) : appMode === 'kds' ? (
   <Route index element={<Navigate to="/kds" replace />} />
 ) : (
   <Route index element={<Dashboard />} />
 )}
 <Route path="dashboard" element={<Dashboard />} />
 <Route path="pos" element={window.electron || appMode === 'pos' ? <PosTerminal /> : <DeviceOrderScreen />} />
 <Route path="kds"element={window.electron && settings.enableKds !== false ? <KitchenDisplay /> : <Navigate to="/" replace />} />
 <Route path="hotel"element={settings.enableHotelPms !== false ? <HotelPMS /> : <Navigate to="/" replace />} />
 <Route path="accounting"element={<AccountingHub />} />
 <Route path="zatca"element={<ZatcaCenter />} />
 <Route path="hr"element={<HRManagement />} />
 <Route path="qr-menu"element={<QrMenuManager />} />

 <Route path="inventory"element={<ItemList />} />
 <Route path="inventory/add"element={<ItemForm />} />
 <Route path="inventory/edit/:id"element={<ItemForm />} />

 <Route path="sales" element={<Sales />} />
 <Route path="sales/new" element={<NewSaleOrder />} />
 <Route path="quick-pay" element={settings.enableQuickPay ? <QuickPaySales /> : <Navigate to="/" replace />} />
 <Route path="expenses" element={<Expenses />} />
 <Route path="purchase" element={<PurchaseOrders />} />
 <Route path="purchase/new" element={<NewPurchaseBill />} />

 <Route path="reports"element={<Reports />} />
 <Route path="customers"element={<CustomerList />} />
 <Route path="customers/add"element={<CustomerFormPage />} />
 <Route path="customers/edit/:id"element={<CustomerFormPage />} />
 <Route path="customers/history/:id"element={<CustomerHistoryPage />} />
 <Route path="suppliers"element={<Suppliers />} />
 <Route path="suppliers/:id"element={<SupplierDetails />} />
 <Route path="settings"element={<Settings />} />
 <Route path="cash-book"element={<CashBook />} /> {/* Moved inside Layout */}
 <Route path="spreadsheet"element={<Spreadsheet />} />
 </Route>
 </Routes>
 </Suspense>
 </SyncStatusContext.Provider>
);
};

function App() {
 const { i18n } = useTranslation();

 useEffect(() => {
 document.documentElement.dir = i18n.language === 'ar' ? 'rtl' : 'ltr';
 document.documentElement.lang = i18n.language;
 }, [i18n.language]);

 // Note: auto-backup is now handled inside AppContent (has access to addToast)



 return (
 <Router>
 <SettingsProvider>
 <NotificationProvider>
 <AuthProvider>
 <LicenseProvider>
 <KeyboardProvider>
 <ModeProvider>
 <AppContent />
 </ModeProvider>
 </KeyboardProvider>
 </LicenseProvider>
 </AuthProvider>
 </NotificationProvider>
 </SettingsProvider>
 </Router>
);
}

export default App;
