import React, { useEffect, useState } from 'react';
import {
  Archive,
  FilePlus2,
  Link2,
  SearchCode,
  Settings,
  ShieldCheck,
  ShieldOff,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../contexts/AuthContext';
import ZatcaOverviewTab from './tabs/ZatcaOverviewTab';
import ZatcaNoteStudioTab from './tabs/ZatcaNoteStudioTab';
import ZatcaChainDoctorTab from './tabs/ZatcaChainDoctorTab';
import ZatcaInspectorTab from './tabs/ZatcaInspectorTab';
import ZatcaArchiveTab from './tabs/ZatcaArchiveTab';

type ZatcaCenterTab = 'overview' | 'notes' | 'chain' | 'inspector' | 'archive';

const ZatcaCenter: React.FC = () => {
  const { t } = useTranslation();
  const { isManagerOrAdmin, hasPermission } = useAuth();
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState<ZatcaCenterTab>('overview');
  const [inspectInvoiceId, setInspectInvoiceId] = useState<string | null>(null);
  const [deviceStatus, setDeviceStatus] = useState<string>('NOT_ONBOARDED');

  const canAccess = isManagerOrAdmin || hasPermission('settings_taxes');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const cfg = window.electron?.zatca
          ? await window.electron.zatca.getConfig()
          : JSON.parse(localStorage.getItem('zatca_config') || 'null');
        if (!cancelled && cfg?.status) setDeviceStatus(cfg.status);
      } catch {
        // ignore
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  if (!canAccess) {
    return (
      <div className="flex flex-col items-center justify-center h-[calc(100vh-10rem)] text-center p-6 bg-slate-50 dark:bg-slate-900 rounded-3xl border border-dashed border-slate-200 dark:border-slate-800">
        <ShieldOff size={48} className="text-slate-300 mb-4" />
        <h2 className="text-xl font-bold text-slate-700 dark:text-slate-300">
          {t('common.access_denied', 'Access Denied')}
        </h2>
        <p className="text-sm text-slate-500 mt-1">
          {t(
            'zatca_center.access_denied_desc',
            'Only Admins, Managers, or users with Taxes & Compliance access can open ZATCA Center.'
          )}
        </p>
      </div>
    );
  }

  const tabs: Array<{ id: ZatcaCenterTab; label: string; icon: React.ComponentType<{ size?: number }> }> = [
    { id: 'overview', label: t('zatca_center.tab_overview', 'Compliance Queue'), icon: ShieldCheck },
    { id: 'notes', label: t('zatca_center.tab_notes', '381/383/386 Notes & Prepayments'), icon: FilePlus2 },
    { id: 'chain', label: t('zatca_center.tab_chain', 'ICV / PIH Chain Doctor'), icon: Link2 },
    { id: 'inspector', label: t('zatca_center.tab_inspector', 'XML & QR TLV Inspector'), icon: SearchCode },
    { id: 'archive', label: t('zatca_center.tab_archive', '6-Year Audit Export'), icon: Archive },
  ];

  const handleInspectFromOverview = (invoiceId: string) => {
    setInspectInvoiceId(invoiceId);
    setActiveTab('inspector');
  };

  return (
    <div className="space-y-6 pb-10">
      {/* Header */}
      <div className="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div className="flex items-center gap-3.5">
          <div className="p-3 rounded-2xl bg-emerald-600 text-white">
            <ShieldCheck size={22} />
          </div>
          <div>
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-xl font-extrabold text-slate-900 dark:text-white tracking-tight">
                {t('zatca_center.title', 'ZATCA Phase 2 Compliance Center')}
              </h1>
              <span
                className={`px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider ${
                  deviceStatus === 'LIVE'
                    ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                    : deviceStatus === 'COMPLIANCE_OBTAINED'
                    ? 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300'
                    : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                }`}
              >
                {deviceStatus}
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {t(
                'zatca_center.subtitle',
                'B2B Clearance (0100000), B2C Reporting (0211010), 381/383/386 Notes, Hash-Chain Audit & 6-Year Archive'
              )}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => navigate('/settings')}
          className="flex items-center gap-2 px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
        >
          <Settings size={15} />
          Device OTP Onboarding
        </button>
      </div>

      {/* Tabs */}
      <div className="flex gap-2 overflow-x-auto pb-1 custom-scrollbar">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold whitespace-nowrap transition-colors border ${
                isActive
                  ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 border-transparent'
                  : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700'
              }`}
            >
              <Icon size={15} />
              {tab.label}
            </button>
          );
        })}
      </div>

      {activeTab === 'overview' && <ZatcaOverviewTab onInspectInvoice={handleInspectFromOverview} />}
      {activeTab === 'notes' && <ZatcaNoteStudioTab />}
      {activeTab === 'chain' && <ZatcaChainDoctorTab />}
      {activeTab === 'inspector' && (
        <ZatcaInspectorTab
          selectedInvoiceId={inspectInvoiceId}
          onSelectInvoiceId={setInspectInvoiceId}
        />
      )}
      {activeTab === 'archive' && <ZatcaArchiveTab />}
    </div>
  );
};

export default ZatcaCenter;
