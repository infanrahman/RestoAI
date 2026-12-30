import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSettings } from '../contexts/SettingsContext';
import { useAuth } from '../contexts/AuthContext';
import { useNotification } from '../contexts/NotificationContext';
import { getBusinessProfile } from '../services/reports/business';
import { exportReport, type ExportResult } from '../services/reports/exportReport';
import type { ExportFormat, ReportContext, ReportDocument } from '../services/reports/types';

/**
 * Binds the report engine to the app's settings (currency, decimals, language),
 * the signed-in user and the business profile, and reports the outcome via toasts.
 */
export const useReportExport = () => {
  const { t, i18n } = useTranslation();
  const { settings } = useSettings();
  const { user, activeBranch } = useAuth();
  const { addToast } = useNotification();
  const [busy, setBusy] = useState<ExportFormat | null>(null);

  const buildContext = useCallback((): ReportContext => ({
    business: getBusinessProfile(),
    currency: (settings.currency || '').trim() || 'SAR',
    decimals: settings.decimals ?? 2,
    language: i18n.language || 'en',
    generatedBy: user ? (user.name || user.username) : undefined,
    branchName: activeBranch?.name && activeBranch?.isMaster === false ? activeBranch.name : undefined,
    appName: 'Billing App',
  }), [settings.currency, settings.decimals, i18n.language, user, activeBranch]);

  const run = useCallback(async (doc: ReportDocument | null | undefined, format: ExportFormat): Promise<ExportResult | undefined> => {
    if (!doc) {
      addToast(t('common.no_records', 'No data to export'), 'info');
      return undefined;
    }
    setBusy(format);
    try {
      const result = await exportReport(doc, format, buildContext());
      if (result.success) {
        if (format !== 'print') addToast(t('reports.export_success', 'Report exported successfully'), 'success');
      } else if (!result.canceled) {
        addToast(`${t('reports.export_failed', 'Export failed')}${result.error ? `: ${result.error}` : ''}`, 'error');
      }
      return result;
    } finally {
      setBusy(null);
    }
  }, [addToast, buildContext, t]);

  return { exportReport: run, busy, buildContext };
};
