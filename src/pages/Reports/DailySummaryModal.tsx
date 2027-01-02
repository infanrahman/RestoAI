import React, { useState, useEffect, useCallback } from 'react';
import { useSettings } from '../../contexts/SettingsContext';
import { useAuth } from '../../contexts/AuthContext';
import { parseLocalDate } from '../../services/reports/businessOverviewService';
import {
  messagingService,
  type DailyExecutiveSummary,
  type ScheduledReportConfig,
} from '../../services/messagingService';
import {
  X,
  Send,
  Mail,
  MessageSquare,
  Settings,
  CheckCircle2,
  AlertCircle,
  Calendar,
  RefreshCw,
  Copy,
  Check,
} from 'lucide-react';

interface DailySummaryModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const DailySummaryModal: React.FC<DailySummaryModalProps> = ({ isOpen, onClose }) => {
  const { settings, formatCurrency } = useSettings();
  const { activeBranchId, activeBranch } = useAuth();
  const businessName = (settings as any).businessName || 'BillPro Store';
  const currency = settings.currency || 'SAR';

  const [date, setDate] = useState<string>(new Date().toISOString().split('T')[0]);
  const [summary, setSummary] = useState<DailyExecutiveSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [showConfig, setShowConfig] = useState(false);
  const [copied, setCopied] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Scheduled configuration state
  const [config, setConfig] = useState<ScheduledReportConfig>(messagingService.getScheduledReportConfig());

  const loadSummary = useCallback(async () => {
    setLoading(true);
    try {
      const targetDate = parseLocalDate(date) || new Date();
      const data = await messagingService.getDailySummary(targetDate, activeBranchId, !!activeBranch?.isMaster);
      setSummary(data);
    } catch (err) {
      console.error('Failed to compile daily summary:', err);
    } finally {
      setLoading(false);
    }
  }, [date, activeBranchId, activeBranch?.isMaster]);

  useEffect(() => {
    if (!isOpen) return;
    const timer = setTimeout(() => {
      void loadSummary();
      setConfig(messagingService.getScheduledReportConfig());
    }, 0);
    return () => clearTimeout(timer);
  }, [isOpen, date, loadSummary]);

  if (!isOpen) return null;

  const summaryText = summary
    ? messagingService.formatDailySummaryText(summary, businessName, currency || 'SAR')
    : '';

  const handleCopyText = async () => {
    if (!summaryText) return;
    try {
      await navigator.clipboard.writeText(summaryText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // fallback
    }
  };

  const handleSendWhatsApp = async () => {
    if (!summaryText) return;
    const phone = config.ownerPhone;
    setStatusMsg(null);
    try {
      const res = await messagingService.dispatchWhatsApp(phone, summaryText);
      setStatusMsg({ type: 'success', text: res.message });
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.message || 'Failed to dispatch WhatsApp' });
    }
  };

  const handleSendEmail = () => {
    if (!summaryText) return;
    const subject = `Daily Sales Summary - ${businessName} (${date})`;
    messagingService.dispatchEmail(config.ownerEmail, subject, summaryText);
  };

  const handleSaveConfig = () => {
    messagingService.saveScheduledReportConfig(config);
    setStatusMsg({ type: 'success', text: 'Scheduled reporting settings saved!' });
    setTimeout(() => setShowConfig(false), 800);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="bg-white dark:bg-slate-800 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="p-5 border-b border-slate-200 dark:border-slate-700 flex justify-between items-center bg-slate-50/50 dark:bg-slate-800/50">
          <div className="flex items-center gap-2">
            <MessageSquare className="text-emerald-600 dark:text-emerald-400" size={22} />
            <div>
              <h3 className="font-bold text-slate-800 dark:text-white text-base">
                Daily Sales Executive Summary
              </h3>
              <p className="text-xs text-slate-500">
                Instant WhatsApp & Email briefing for the business owner
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowConfig(!showConfig)}
              className={`p-2 rounded-lg transition-colors ${
                showConfig
                  ? 'bg-slate-200 dark:bg-slate-700 text-slate-900 dark:text-white'
                  : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-700'
              }`}
              title="Automated dispatch settings"
            >
              <Settings size={18} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Status notification toast */}
        {statusMsg && (
          <div className={`px-4 py-2 text-xs flex items-center gap-2 font-medium ${
            statusMsg.type === 'success'
              ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300'
              : 'bg-rose-50 text-rose-800 dark:bg-rose-950/40 dark:text-rose-300'
          }`}>
            {statusMsg.type === 'success' ? <CheckCircle2 size={14} /> : <AlertCircle size={14} />}
            <span>{statusMsg.text}</span>
          </div>
        )}

        {/* Content Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {showConfig ? (
            /* Settings Panel */
            <div className="space-y-4 bg-slate-50 dark:bg-slate-900/40 p-4 rounded-xl border border-slate-200 dark:border-slate-700">
              <h4 className="font-bold text-sm text-slate-800 dark:text-white flex items-center gap-2">
                <Settings size={16} /> Owner Scheduled Delivery Settings
              </h4>
              <p className="text-xs text-slate-500">
                Configure owner contact details for automatic dispatch when shifts close or daily at closing.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="text-xs font-semibold text-slate-700 dark:text-slate-300 block mb-1">
                    Owner WhatsApp Phone:
                  </label>
                  <input
                    type="tel"
                    placeholder="+966 50 123 4567"
                    value={config.ownerPhone}
                    onChange={e => setConfig({ ...config, ownerPhone: e.target.value })}
                    className="w-full px-3 py-1.5 text-xs bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-slate-800 dark:text-slate-200"
                  />
                  <span className="text-[10px] text-slate-400">Include country code (e.g. +966)</span>
                </div>

                <div>
                  <label className="text-xs font-semibold text-slate-700 dark:text-slate-300 block mb-1">
                    Owner Email Address:
                  </label>
                  <input
                    type="email"
                    placeholder="owner@business.com"
                    value={config.ownerEmail}
                    onChange={e => setConfig({ ...config, ownerEmail: e.target.value })}
                    className="w-full px-3 py-1.5 text-xs bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-slate-800 dark:text-slate-200"
                  />
                </div>
              </div>

              <div className="flex flex-col gap-2 pt-2">
                <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={config.autoSendOnShiftClose}
                    onChange={e => setConfig({ ...config, autoSendOnShiftClose: e.target.checked })}
                    className="rounded text-emerald-600 focus:ring-emerald-500"
                  />
                  <span>Automatically prompt / dispatch summary upon closing each POS shift</span>
                </label>

                <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={config.enabled}
                    onChange={e => setConfig({ ...config, enabled: e.target.checked })}
                    className="rounded text-emerald-600 focus:ring-emerald-500"
                  />
                  <span>Enable scheduled daily executive summary notification</span>
                </label>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowConfig(false)}
                  className="px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveConfig}
                  className="px-4 py-1.5 text-xs font-bold bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 shadow-sm"
                >
                  Save Settings
                </button>
              </div>
            </div>
          ) : null}

          {/* Date Selector */}
          <div className="flex items-center justify-between gap-3 bg-slate-50 dark:bg-slate-900/40 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700">
            <div className="flex items-center gap-2">
              <Calendar size={16} className="text-slate-400" />
              <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                Summary Date:
              </span>
              <input
                type="date"
                value={date}
                onChange={e => setDate(e.target.value)}
                className="px-2 py-1 text-xs bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-md font-mono"
              />
            </div>

            <button
              type="button"
              onClick={loadSummary}
              className="text-xs text-slate-500 hover:text-slate-800 dark:hover:text-white flex items-center gap-1 font-medium"
            >
              <RefreshCw size={12} className={loading ? 'animate-spin' : ''} /> Refresh
            </button>
          </div>

          {/* Quick Metrics Grid */}
          {summary && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
              <div className="p-3 bg-emerald-50 dark:bg-emerald-950/20 rounded-xl border border-emerald-100 dark:border-emerald-800/30">
                <span className="text-[11px] font-semibold text-emerald-800 dark:text-emerald-300 block">
                  Net Sales
                </span>
                <span className="text-lg font-bold font-mono text-emerald-950 dark:text-emerald-100">
                  {formatCurrency(summary.netSales)}
                </span>
              </div>

              <div className="p-3 bg-blue-50 dark:bg-blue-950/20 rounded-xl border border-blue-100 dark:border-blue-800/30">
                <span className="text-[11px] font-semibold text-blue-800 dark:text-blue-300 block">
                  Orders
                </span>
                <span className="text-lg font-bold font-mono text-blue-950 dark:text-blue-100">
                  {summary.totalInvoices}
                </span>
              </div>

              <div className="p-3 bg-amber-50 dark:bg-amber-950/20 rounded-xl border border-amber-100 dark:border-amber-800/30">
                <span className="text-[11px] font-semibold text-amber-800 dark:text-amber-300 block">
                  Expenses
                </span>
                <span className="text-lg font-bold font-mono text-amber-950 dark:text-amber-100">
                  {formatCurrency(summary.expensesTotal)}
                </span>
              </div>

              <div className={`p-3 rounded-xl border ${
                summary.cashDrawerSummary.variance === 0
                  ? 'bg-emerald-50 dark:bg-emerald-950/20 border-emerald-100 dark:border-emerald-800/30 text-emerald-900 dark:text-emerald-200'
                  : 'bg-rose-50 dark:bg-rose-950/20 border-rose-100 dark:border-rose-800/30 text-rose-900 dark:text-rose-200'
              }`}>
                <span className="text-[11px] font-semibold block">
                  Drawer Diff
                </span>
                <span className="text-lg font-bold font-mono">
                  {formatCurrency(summary.cashDrawerSummary.variance)}
                </span>
              </div>
            </div>
          )}

          {/* Formatted Text Preview */}
          <div className="relative">
            <div className="flex justify-between items-center mb-1.5">
              <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
                Message Preview (WhatsApp & Email Body):
              </span>
              <button
                type="button"
                onClick={handleCopyText}
                className="text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 flex items-center gap-1 font-medium"
              >
                {copied ? <Check size={14} className="text-emerald-500" /> : <Copy size={14} />}
                {copied ? 'Copied!' : 'Copy Text'}
              </button>
            </div>

            <textarea
              readOnly
              value={summaryText}
              rows={9}
              className="w-full p-3 font-mono text-xs bg-slate-900 text-slate-100 rounded-xl border border-slate-700 leading-relaxed resize-none focus:outline-none"
            />
          </div>
        </div>

        {/* Footer Action Buttons */}
        <div className="p-4 border-t border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-800/50 flex flex-wrap justify-between items-center gap-3">
          <div className="text-xs text-slate-500">
            {config.ownerPhone ? `Target: ${config.ownerPhone}` : 'No phone configured'}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleSendEmail}
              disabled={!summary}
              className="px-4 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-600 transition-colors flex items-center gap-1.5 shadow-sm disabled:opacity-50"
            >
              <Mail size={15} /> Send via Email
            </button>

            <button
              type="button"
              onClick={handleSendWhatsApp}
              disabled={!summary}
              className="px-5 py-2 text-xs font-bold text-white bg-emerald-600 rounded-xl hover:bg-emerald-700 transition-colors flex items-center gap-1.5 shadow-sm disabled:opacity-50"
            >
              <Send size={15} /> Send via WhatsApp
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default DailySummaryModal;
