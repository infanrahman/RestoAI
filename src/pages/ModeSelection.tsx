import React, { useState } from 'react';
import { Store, UtensilsCrossed, ChefHat, LogOut, Trash2, Loader2, Globe } from 'lucide-react';
import { useMode } from '../contexts/ModeContext';
import { useAuth } from '../contexts/AuthContext';
import { useTranslation } from 'react-i18next';
import { useSettings } from '../contexts/SettingsContext';
import { resetDeviceData } from '../services/deviceReset';

const ModeSelection: React.FC = () => {
  const { setAppMode } = useMode();
  const { logout, user } = useAuth();
  const { settings } = useSettings();
  const { t, i18n } = useTranslation();
  const isDevice = !window.electron;
  const [isResetting, setIsResetting] = useState(false);

  // Reset this device: delete local data, keep the PC connection and device identity.
  const handleResetDevice = async () => {
    if (isResetting) return;
    const ok = window.confirm(t('sync.reset_confirm', { defaultValue: 'Reset this device? All local data on this device will be deleted. The PC data stays safe.' }));
    if (!ok) return;
    setIsResetting(true);
    try {
      await resetDeviceData();
      window.location.reload();
    } catch (e) {
      console.error('[ModeSelection] Device reset failed', e);
      setIsResetting(false);
      window.alert(t('sync.reset_failed_msg', { defaultValue: 'The device could not be reset. Close and open the app, then try again.' }));
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 overflow-y-auto">
      <div className="relative min-h-screen flex flex-col items-center justify-center px-4 sm:px-6 pt-[calc(env(safe-area-inset-top)+4rem)] pb-[calc(env(safe-area-inset-bottom)+1.5rem)]">
      {isDevice && (
        <div className="absolute top-[calc(env(safe-area-inset-top)+0.75rem)] left-4 flex items-center gap-1.5 px-2 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <Globe size={16} className="text-slate-500" />
          <select
            aria-label={t('settings.general.language_label', { defaultValue: 'System Language' })}
            value={(i18n.language || 'en').split('-')[0]}
            onChange={(e) => i18n.changeLanguage(e.target.value)}
            className="bg-transparent text-sm font-semibold text-slate-700 dark:text-slate-200 outline-none"
          >
            <option value="en">English</option>
            <option value="hi">हिन्दी</option>
            <option value="bn">বাংলা</option>
            <option value="ar">العربية</option>
          </select>
        </div>
      )}
      <div className="absolute top-[calc(env(safe-area-inset-top)+0.75rem)] right-4">
        <button
          onClick={() => logout()}
          className="flex items-center gap-2 px-4 py-2 text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white transition-colors rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          <LogOut size={18} />
          <span className="text-sm font-medium">{t('common.logout') || 'Logout'}</span>
        </button>
      </div>

      <div className="text-center mb-6 md:mb-8">
        <span className="px-3 py-1 rounded-full text-[10px] sm:text-xs font-bold uppercase tracking-widest bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20">
          Hotel & Cafe Enterprise ERP
        </span>
        <h1 className="text-2xl md:text-3xl font-bold text-slate-900 dark:text-white mt-3 mb-1">
          Select Operating Mode
        </h1>
        <p className="text-slate-500 dark:text-slate-400 text-sm">
          Welcome back, <span className="font-semibold text-slate-700 dark:text-slate-200">{user?.username}</span>. Choose how this terminal will operate:
        </p>
      </div>

      <div className={`grid grid-cols-1 ${!window.electron ? 'sm:grid-cols-2 max-w-2xl mx-auto' : 'sm:grid-cols-3'} gap-3 sm:gap-4 lg:gap-5 w-full max-w-4xl`}>
        {/* POS / Full ERP Admin Mode (PC and phone) */}
        <button
          onClick={() => setAppMode('pos')}
          className="bg-white dark:bg-slate-900 border-2 border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 flex flex-col items-center justify-center gap-3 hover:border-blue-500 dark:hover:border-blue-500 hover:shadow-xl hover:shadow-blue-500/10 transition-all group active:scale-[0.98]"
        >
          <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-blue-50 dark:bg-blue-900/20 flex items-center justify-center group-hover:scale-110 transition-transform duration-300">
            <Store size={30} className="text-blue-600 dark:text-blue-400" />
          </div>
          <div className="text-center">
            <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white mb-1">Full ERP & Cashier POS</h2>
            <p className="text-slate-500 dark:text-slate-400 text-xs leading-relaxed">
              {window.electron
                ? 'Complete access to Cashier POS, Hotel Front Desk PMS, Kitchen KDS, Recipe BOM, Double-Entry Accounting, HR & Reports.'
                : 'Full Cashier POS, Sales, Customers, Menu, Reports and more. The invoice is saved on this device and the PC prints it after sync.'}
            </p>
          </div>
        </button>

        {/* Waiter / Captain Order-Taking Mode */}
        <button
          onClick={() => setAppMode('waiter')}
          className="bg-white dark:bg-slate-900 border-2 border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 flex flex-col items-center justify-center gap-3 hover:border-orange-500 dark:hover:border-orange-500 hover:shadow-xl hover:shadow-orange-500/10 transition-all group active:scale-[0.98]"
        >
          <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-orange-50 dark:bg-orange-900/20 flex items-center justify-center group-hover:scale-110 transition-transform duration-300">
            <UtensilsCrossed size={30} className="text-orange-600 dark:text-orange-400" />
          </div>
          <div className="text-center">
            <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white mb-1">Waiter / Captain Mode</h2>
            <p className="text-slate-500 dark:text-slate-400 text-xs leading-relaxed">
              Pick a table, take the order, and send it to the kitchen.
            </p>
          </div>
        </button>

        {/* Kitchen Display System (KDS) Mode (PC only) */}
        {window.electron && settings.enableKds !== false && (
        <button
          onClick={() => setAppMode('kds')}
          className="bg-white dark:bg-slate-900 border-2 border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 flex flex-col items-center justify-center gap-3 hover:border-emerald-500 dark:hover:border-emerald-500 hover:shadow-xl hover:shadow-emerald-500/10 transition-all group active:scale-[0.98]"
        >
          <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-emerald-50 dark:bg-emerald-900/20 flex items-center justify-center group-hover:scale-110 transition-transform duration-300">
            <ChefHat size={30} className="text-emerald-600 dark:text-emerald-400" />
          </div>
          <div className="text-center">
            <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white mb-1">Kitchen Display (KDS)</h2>
            <p className="text-slate-500 dark:text-slate-400 text-xs leading-relaxed">
              Dedicated live kitchen & barista order board with SLA prep timers, station filtering, and one-tap dish ready bump bar.
            </p>
          </div>
        </button>
        )}
      </div>

      {isDevice && (
        <div className="w-full max-w-sm mx-auto mt-4 text-center">
          <button
            type="button"
            onClick={handleResetDevice}
            disabled={isResetting}
            className="flex items-center justify-center gap-2 mx-auto px-4 py-2 rounded-xl font-semibold text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 active:scale-[0.98] transition-transform disabled:opacity-60"
          >
            {isResetting
              ? <><Loader2 size={14} className="animate-spin" /> {t('sync.resetting', { defaultValue: 'Resetting...' })}</>
              : <><Trash2 size={14} /> {t('sync.reset_device', { defaultValue: 'Reset Device' })}</>}
          </button>
          <p className="mt-2 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
            {t('sync.reset_device_hint', { defaultValue: 'Delete all local data on this device. The PC data is not changed. The device connects again and loads a fresh menu from the PC.' })}
          </p>
        </div>
      )}
      </div>
    </div>
  );
};

export default ModeSelection;
