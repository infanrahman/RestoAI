import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ShieldOff } from 'lucide-react';
import { db, type Customer } from '../../services/db';
import { useAuth } from '../../contexts/AuthContext';
import CustomerForm from './CustomerForm';
import CustomerPaymentModal from './CustomerPaymentModal';
import ExportMenu from '../../components/Reports/ExportMenu';
import { useReportExport } from '../../hooks/useReportExport';
import { buildCustomerStatementReport } from '../../services/reports/definitions';
import type { ExportFormat } from '../../services/reports/types';

const CustomerFormPage: React.FC = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const { hasPermission } = useAuth();
  const { exportReport, busy } = useReportExport();
  const [customer, setCustomer] = useState<Customer | undefined>(undefined);
  const [ready, setReady] = useState(!id);
  const [showPayment, setShowPayment] = useState(false);

  const loadCustomer = useCallback(async () => {
    if (!id) return;
    const data = await db.customers.get(id);
    if (data && !(data as any).deletedAt) setCustomer(data);
    setReady(true);
  }, [id]);

  useEffect(() => {
    void loadCustomer();
  }, [loadCustomer]);

  const handleExport = async (format: ExportFormat) => {
    if (!customer?.id) return;
    const [invoices, payments] = await Promise.all([
      db.invoices.where('customerId').equals(customer.id).toArray(),
      db.customerPayments.where('customerId').equals(customer.id).toArray(),
    ]);
    await exportReport(buildCustomerStatementReport(customer, invoices, payments), format);
  };

  const canAccess = id ? hasPermission('customers_edit') : hasPermission('customers_add');
  if (!canAccess) {
    return (
      <div className="flex flex-col items-center justify-center h-[calc(100vh-10rem)] text-center p-8 bg-slate-50 dark:bg-slate-900 rounded-2xl border border-dashed border-slate-200 dark:border-slate-800">
        <ShieldOff size={48} className="text-slate-300 mb-4" />
        <h2 className="text-xl font-bold text-slate-700 dark:text-slate-300">{t('customers.access_denied')}</h2>
        <p className="text-slate-700">{t('customers.access_denied_msg')}</p>
      </div>
    );
  }

  if (!ready) return null;

  return (
    <>
      <CustomerForm
        variant="page"
        customer={customer}
        onClose={() => navigate('/customers')}
        onSave={() => navigate('/customers')}
        onHistory={customer ? () => navigate(`/customers/history/${customer.id}`) : undefined}
        onPayment={customer ? () => setShowPayment(true) : undefined}
        headerExtra={customer ? (
          <ExportMenu onExport={handleExport} busy={busy} variant="compact" />
        ) : undefined}
      />

      {showPayment && customer && (
        <CustomerPaymentModal
          customer={customer}
          onClose={() => setShowPayment(false)}
          onPaymentComplete={loadCustomer}
        />
      )}
    </>
  );
};

export default CustomerFormPage;
