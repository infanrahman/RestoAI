import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Zap,
  Plus,
  Trash2,
  Printer,
  Search,
  ShieldOff,
  CheckCircle2,
  Lock,
  Receipt,
  CreditCard,
  Banknote,
  Smartphone,
  History,
  Info,
  RotateCcw,
  Send,
  FileCheck,
} from 'lucide-react';
import { useSettings } from '../../contexts/SettingsContext';
import { useAuth } from '../../contexts/AuthContext';
import { useNotification } from '../../contexts/NotificationContext';
import {
  quickPayService,
  ZATCA_EXEMPTION_CODES,
  type CreateQuickPayLineInput,
} from '../../services/quickPayService';
import type { QuickPaySale } from '../../services/db';
import { calculateLineItem } from '../../utils/financials';
import Modal from '../../components/UI/Modal';
import clsx from 'clsx';

interface DraftLine extends CreateQuickPayLineInput {
  tempId: string;
}

const QuickPaySales: React.FC = () => {
  const { settings, formatCurrency, formatDate } = useSettings();
  const { user, activeBranchId, activeBranch } = useAuth();
  const { addToast } = useNotification();

  const isEnabled = !!settings.enableQuickPay;
  const defaultTaxRate = settings.taxRate ?? 15;

  const [activeTab, setActiveTab] = useState<'new' | 'history'>('new');

  // Manual Item Form
  const [itemName, setItemName] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [unitPrice, setUnitPrice] = useState('');
  const [taxCategory, setTaxCategory] = useState<'S' | 'Z' | 'E' | 'O'>('S');
  const [taxType, setTaxType] = useState<'inclusive' | 'exclusive'>('inclusive');
  const [exemptionCode, setExemptionCode] = useState('');
  const [draftLines, setDraftLines] = useState<DraftLine[]>([]);

  // Customer & Payment
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerVatNumber, setCustomerVatNumber] = useState('');
  const [paymentMode, setPaymentMode] = useState<'cash' | 'card' | 'upi'>('cash');
  const [notes, setNotes] = useState('');
  const [autoPrint, setAutoPrint] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  // History State
  const [sales, setSales] = useState<QuickPaySale[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [search, setSearch] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<QuickPaySale | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [creditTarget, setCreditTarget] = useState<QuickPaySale | null>(null);
  const [creditReason, setCreditReason] = useState('');
  const [crediting, setCrediting] = useState(false);
  const [syncingZatcaId, setSyncingZatcaId] = useState<string | null>(null);

  const loadHistory = useCallback(async () => {
    if (!isEnabled) return;
    setLoadingHistory(true);
    try {
      const list = await quickPayService.listSales({
        branchId: activeBranchId,
        isMaster: !!activeBranch?.isMaster,
        search,
        userRole: user?.role,
        userPermissions: user?.permissions,
      });
      setSales(list);
    } catch (err: any) {
      addToast(err?.message || 'Failed to load Quick Pay history', 'error');
    } finally {
      setLoadingHistory(false);
    }
  }, [isEnabled, activeBranchId, activeBranch, search, user, addToast]);

  useEffect(() => {
    if (!isEnabled) return;
    const timer = setTimeout(() => {
      void loadHistory();
    }, 0);
    return () => clearTimeout(timer);
  }, [isEnabled, loadHistory]);

  const draftTotals = useMemo(() => {
    let subTotal = 0;
    let taxAmount = 0;
    let grandTotal = 0;
    for (const line of draftLines) {
      const rate = line.taxCategory === 'S' ? (line.taxRate ?? defaultTaxRate) : 0;
      const calc = calculateLineItem({
        price: line.unitPrice,
        quantity: line.quantity,
        taxRate: rate,
        taxType: line.taxType || 'inclusive',
        discount: 0,
        discountType: 'fixed',
      });
      subTotal += calc.taxableAmount;
      taxAmount += calc.taxAmount;
      grandTotal += calc.total;
    }
    return { subTotal, taxAmount, grandTotal };
  }, [draftLines, defaultTaxRate]);

  const historyTotals = useMemo(() => {
    return sales.reduce(
      (acc, s) => ({
        gross: acc.gross + (s.grandTotal || 0),
        vat: acc.vat + (s.taxAmount || 0),
        net: acc.net + (s.subTotal || 0),
      }),
      { gross: 0, vat: 0, net: 0 }
    );
  }, [sales]);

  if (!isEnabled) {
    return (
      <div className="flex flex-col items-center justify-center h-[calc(100vh-10rem)] text-center p-8 bg-slate-50 dark:bg-slate-900 rounded-2xl border border-dashed border-slate-200 dark:border-slate-800">
        <ShieldOff size={48} className="text-slate-300 mb-4" />
        <h2 className="text-xl font-bold text-slate-700 dark:text-slate-300">
          Quick Pay Sales Is Disabled
        </h2>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-1 max-w-md">
          Enable &ldquo;Independent Quick Pay Sales&rdquo; under Settings → General to access this module.
        </p>
      </div>
    );
  }

  const handleCategoryChange = (cat: 'S' | 'Z' | 'E' | 'O') => {
    setTaxCategory(cat);
    if (cat === 'S') {
      setExemptionCode('');
    } else {
      setExemptionCode(ZATCA_EXEMPTION_CODES[cat][0]?.code || '');
    }
  };

  const handleAddLine = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = itemName.trim();
    const qty = Number(quantity);
    const price = Number(unitPrice);
    if (!trimmedName || !Number.isFinite(qty) || qty <= 0 || !Number.isFinite(price) || price <= 0) {
      addToast('Enter a valid item/service name, quantity, and unit price.', 'error');
      return;
    }
    if (taxCategory !== 'S' && !exemptionCode) {
      addToast('Select a valid statutory ZATCA exemption code for non-standard tax.', 'error');
      return;
    }
    const matchedEx =
      taxCategory !== 'S'
        ? ZATCA_EXEMPTION_CODES[taxCategory].find(c => c.code === exemptionCode)
        : undefined;

    setDraftLines(prev => [
      ...prev,
      {
        tempId: `${Date.now()}-${Math.random()}`,
        name: trimmedName,
        quantity: qty,
        unitPrice: price,
        taxCategory,
        taxRate: taxCategory === 'S' ? defaultTaxRate : 0,
        taxType,
        taxExemptionCode: matchedEx?.code,
        taxExemptionReason: matchedEx?.reason,
      },
    ]);
    setItemName('');
    setQuantity('1');
    setUnitPrice('');
  };

  const handleRemoveLine = (tempId: string) => {
    setDraftLines(prev => prev.filter(l => l.tempId !== tempId));
  };

  const getBusinessDetails = () => {
    try {
      return JSON.parse(localStorage.getItem('businessDetails') || localStorage.getItem('businessProfile') || '{}');
    } catch {
      return {};
    }
  };

  const handleCreateSale = async (asDraft = false) => {
    if (draftLines.length === 0 || submitting) return;
    setSubmitting(true);
    try {
      const created = await quickPayService.createSale({
        customerName,
        customerPhone,
        customerVatNumber,
        items: draftLines,
        paymentMode,
        notes,
        asDraft,
        branchId: activeBranchId,
        cashierId: user?.id,
        cashierName: user?.username || user?.name,
        userRole: user?.role,
        userPermissions: user?.permissions,
      });

      addToast(
        asDraft
          ? `Saved Quick Pay Draft ${created.invoiceNumber}`
          : `Issued Quick Pay ${created.invoiceNumber} (${formatCurrency(created.grandTotal)})`,
        'success'
      );
      if (!asDraft && autoPrint) {
        try {
          await quickPayService.reprintSale(created, getBusinessDetails());
        } catch (printErr) {
          console.warn('Quick Pay print warning:', printErr);
        }
      }

      setDraftLines([]);
      setCustomerName('');
      setCustomerPhone('');
      setCustomerVatNumber('');
      setNotes('');
      await loadHistory();
    } catch (err: any) {
      addToast(err?.message || 'Failed to create Quick Pay sale', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleIssueDraft = async (draft: QuickPaySale) => {
    try {
      const issued = await quickPayService.issueDraft(draft.id, {
        userId: user?.id,
        username: user?.username || user?.name,
        userRole: user?.role,
        userPermissions: user?.permissions,
      });
      addToast(`Issued ${issued.invoiceNumber}`, 'success');
      await loadHistory();
    } catch (err: any) {
      addToast(err?.message || 'Failed to issue draft', 'error');
    }
  };

  const handleConfirmCreditNote = async () => {
    if (!creditTarget || crediting) return;
    setCrediting(true);
    try {
      const cn = await quickPayService.issueCreditNote(creditTarget.id, {
        reason: creditReason,
        userId: user?.id,
        username: user?.username || user?.name,
        userRole: user?.role,
        userPermissions: user?.permissions,
      });
      addToast(`Issued Credit Note ${cn.invoiceNumber} for ${creditTarget.invoiceNumber}`, 'success');
      setCreditTarget(null);
      setCreditReason('');
      await loadHistory();
    } catch (err: any) {
      addToast(err?.message || 'Failed to issue credit note', 'error');
    } finally {
      setCrediting(false);
    }
  };

  const handleSyncZatca = async (sale: QuickPaySale) => {
    setSyncingZatcaId(sale.id);
    try {
      const res = await quickPayService.submitToZatca(sale.id);
      if (res.status === 'REPORTED' || res.status === 'CLEARED') {
        addToast(`ZATCA ${res.status}: ${sale.invoiceNumber}`, 'success');
      } else {
        addToast(res.error || `ZATCA status: ${res.status}`, 'info');
      }
      await loadHistory();
    } catch (err: any) {
      addToast(err?.message || 'ZATCA submission failed', 'error');
    } finally {
      setSyncingZatcaId(null);
    }
  };

  const handleReprint = async (sale: QuickPaySale) => {
    try {
      await quickPayService.reprintSale(sale, getBusinessDetails());
      addToast(`Reprinted ${sale.invoiceNumber}`, 'success');
    } catch (err: any) {
      addToast(err?.message || 'Reprint failed', 'error');
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      await quickPayService.deleteSale(deleteTarget.id, {
        userId: user?.id,
        username: user?.username || user?.name,
        reason: deleteReason,
        userRole: user?.role,
        userPermissions: user?.permissions,
      });
      addToast(`Deleted Quick Pay ${deleteTarget.invoiceNumber} (logged to audit history)`, 'info');
      setDeleteTarget(null);
      setDeleteReason('');
      await loadHistory();
    } catch (err: any) {
      addToast(err?.message || 'Could not delete Quick Pay transaction', 'error');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6 pb-8">
      {/* Header */}
      <div className="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700/80 shadow-sm flex flex-col md:flex-row justify-between md:items-center gap-4">
        <div className="flex items-center gap-3.5">
          <div className="p-2.5 bg-amber-500 text-white rounded-xl shrink-0">
            <Zap size={22} strokeWidth={2.2} />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
              Quick Pay Sales
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Independent manual items &amp; services — isolated from POS Sales Register &amp; Inventory stock
            </p>
          </div>
        </div>

        <div className="flex gap-1.5 bg-slate-100 dark:bg-slate-900 p-1 rounded-xl border border-slate-200/70 dark:border-slate-700/70">
          <button
            type="button"
            onClick={() => setActiveTab('new')}
            className={clsx(
              'flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-colors',
              activeTab === 'new'
                ? 'bg-slate-900 text-white dark:bg-blue-600 shadow-sm'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            )}
          >
            <Zap size={14} /> New Quick Pay
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('history')}
            className={clsx(
              'flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-colors',
              activeTab === 'history'
                ? 'bg-slate-900 text-white dark:bg-blue-600 shadow-sm'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            )}
          >
            <History size={14} /> History ({sales.length})
          </button>
        </div>
      </div>

      {/* Compliance notice */}
      <div className="flex items-start gap-2.5 px-4 py-3 rounded-xl bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900 text-xs text-blue-900 dark:text-blue-200">
        <Info size={15} className="shrink-0 mt-0.5 text-blue-600 dark:text-blue-400" />
        <span>
          Quick Pay transactions are stored separately from operational POS sales and never create or deduct inventory stock. Taxable entries retain statutory VAT &amp; ZATCA UUID compliance.
        </span>
      </div>

      {activeTab === 'new' && (
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
          {/* Manual Item Entry + Lines */}
          <div className="xl:col-span-2 space-y-5">
            <form
              onSubmit={handleAddLine}
              className="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700/80 shadow-sm space-y-4"
            >
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Add Manual Item or Service
              </h2>

              <div className="grid grid-cols-1 sm:grid-cols-6 gap-3">
                <div className="sm:col-span-3">
                  <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">
                    Item / Service Description *
                  </label>
                  <input
                    type="text"
                    value={itemName}
                    onChange={e => setItemName(e.target.value)}
                    placeholder="e.g. Delivery Fee, Repair Service, Misc Item"
                    className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:ring-2 focus:ring-blue-500 outline-none"
                  />
                </div>
                <div className="sm:col-span-1">
                  <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">
                    Qty *
                  </label>
                  <input
                    type="number"
                    min="0.01"
                    step="any"
                    value={quantity}
                    onChange={e => setQuantity(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white outline-none"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">
                    Unit Price ({settings.currency}) *
                  </label>
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={unitPrice}
                    onChange={e => setUnitPrice(e.target.value)}
                    placeholder="0.00"
                    className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                <div>
                  <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">
                    Tax Classification (ZATCA)
                  </label>
                  <select
                    value={taxCategory}
                    onChange={e => handleCategoryChange(e.target.value as 'S' | 'Z' | 'E' | 'O')}
                    className="w-full px-3 py-2 text-xs font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white outline-none"
                  >
                    <option value="S">Standard Rated ({defaultTaxRate}% VAT)</option>
                    <option value="Z">Zero-Rated (0% — VATEX-SA)</option>
                    <option value="E">Exempt (0% — VATEX-SA)</option>
                    <option value="O">Out of Scope (0% — VATEX-SA-OOS)</option>
                  </select>
                </div>

                {taxCategory === 'S' ? (
                  <div>
                    <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">
                      Price Mode
                    </label>
                    <select
                      value={taxType}
                      onChange={e => setTaxType(e.target.value as 'inclusive' | 'exclusive')}
                      className="w-full px-3 py-2 text-xs font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white outline-none"
                    >
                      <option value="inclusive">VAT Inclusive</option>
                      <option value="exclusive">VAT Exclusive (+{defaultTaxRate}%)</option>
                    </select>
                  </div>
                ) : (
                  <div>
                    <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">
                      Statutory Exemption Code *
                    </label>
                    <select
                      value={exemptionCode}
                      onChange={e => setExemptionCode(e.target.value)}
                      className="w-full px-3 py-2 text-xs font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white outline-none"
                    >
                      {ZATCA_EXEMPTION_CODES[taxCategory].map(c => (
                        <option key={c.code} value={c.code}>
                          {c.code} — {c.reason}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <button
                  type="submit"
                  className="flex items-center justify-center gap-2 px-4 py-2 bg-slate-900 hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-700 text-white rounded-xl text-xs font-bold transition-colors"
                >
                  <Plus size={15} /> Add Line
                </button>
              </div>
            </form>

            {/* Draft Lines Table */}
            <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700/80 shadow-sm overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-700/70 flex justify-between items-center">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Manual Line Items ({draftLines.length})
                </h3>
                {draftLines.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setDraftLines([])}
                    className="text-xs font-semibold text-rose-600 hover:underline"
                  >
                    Clear All
                  </button>
                )}
              </div>

              {draftLines.length === 0 ? (
                <div className="p-10 text-center text-xs text-slate-400">
                  Add one or more manual items or services above to build a Quick Pay invoice.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="bg-slate-50 dark:bg-slate-900/60 text-slate-500 uppercase">
                        <th className="px-4 py-2.5">Description</th>
                        <th className="px-4 py-2.5 text-center">Qty</th>
                        <th className="px-4 py-2.5 text-right">Unit Price</th>
                        <th className="px-4 py-2.5 text-center">Tax</th>
                        <th className="px-4 py-2.5 text-right">Total</th>
                        <th className="px-4 py-2.5" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-700/60">
                      {draftLines.map(line => {
                        const rate = line.taxCategory === 'S' ? (line.taxRate ?? defaultTaxRate) : 0;
                        const calc = calculateLineItem({
                          price: line.unitPrice,
                          quantity: line.quantity,
                          taxRate: rate,
                          taxType: line.taxType || 'inclusive',
                          discount: 0,
                          discountType: 'fixed',
                        });
                        return (
                          <tr key={line.tempId}>
                            <td className="px-4 py-3 font-semibold text-slate-800 dark:text-white">
                              <div>{line.name}</div>
                              {line.taxExemptionCode && (
                                <div className="text-[10px] text-slate-400">{line.taxExemptionCode}</div>
                              )}
                            </td>
                            <td className="px-4 py-3 text-center tabular-nums">{line.quantity}</td>
                            <td className="px-4 py-3 text-right tabular-nums">
                              {formatCurrency(line.unitPrice)}
                            </td>
                            <td className="px-4 py-3 text-center">
                              <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-700 text-[10px] font-bold">
                                {line.taxCategory === 'S' ? `${rate}% VAT` : `${line.taxCategory} (0%)`}
                              </span>
                            </td>
                            <td className="px-4 py-3 text-right font-bold tabular-nums text-slate-900 dark:text-white">
                              {formatCurrency(calc.total)}
                            </td>
                            <td className="px-4 py-3 text-right">
                              <button
                                type="button"
                                onClick={() => handleRemoveLine(line.tempId)}
                                className="p-1 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded"
                              >
                                <Trash2 size={14} />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>

          {/* Checkout Summary Panel */}
          <div className="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700/80 shadow-sm flex flex-col justify-between gap-5">
            <div className="space-y-4">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Customer &amp; Payment
              </h2>

              <div className="space-y-3">
                <input
                  type="text"
                  value={customerName}
                  onChange={e => setCustomerName(e.target.value)}
                  placeholder="Customer Name (default: Walk-in)"
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white outline-none"
                />
                <div className="grid grid-cols-2 gap-2.5">
                  <input
                    type="text"
                    value={customerPhone}
                    onChange={e => setCustomerPhone(e.target.value)}
                    placeholder="Phone (optional)"
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white outline-none"
                  />
                  <input
                    type="text"
                    value={customerVatNumber}
                    onChange={e => setCustomerVatNumber(e.target.value)}
                    placeholder="Customer VAT No."
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white outline-none"
                  />
                </div>
                <input
                  type="text"
                  value={notes}
                  onChange={e => setNotes(e.target.value)}
                  placeholder="Notes / Reference (optional)"
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-2">
                  Payment Method
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { id: 'cash' as const, label: 'Cash', icon: Banknote },
                    { id: 'card' as const, label: 'Card', icon: CreditCard },
                    { id: 'upi' as const, label: 'UPI / Transfer', icon: Smartphone },
                  ].map(m => (
                    <button
                      type="button"
                      key={m.id}
                      onClick={() => setPaymentMode(m.id)}
                      className={clsx(
                        'flex flex-col items-center gap-1 py-2.5 px-2 rounded-xl border text-xs font-semibold transition-colors',
                        paymentMode === m.id
                          ? 'bg-slate-900 text-white border-slate-900 dark:bg-blue-600 dark:border-blue-600'
                          : 'bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                      )}
                    >
                      <m.icon size={16} />
                      <span>{m.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoPrint}
                  onChange={e => setAutoPrint(e.target.checked)}
                  className="rounded border-slate-300"
                />
                Print invoice automatically after saving
              </label>
            </div>

            <div className="pt-4 border-t border-slate-200 dark:border-slate-700 space-y-2.5">
              <div className="flex justify-between text-xs text-slate-500">
                <span>Net Amount (excl. VAT)</span>
                <span className="font-semibold tabular-nums">{formatCurrency(draftTotals.subTotal)}</span>
              </div>
              <div className="flex justify-between text-xs text-slate-500">
                <span>Output VAT</span>
                <span className="font-semibold tabular-nums">{formatCurrency(draftTotals.taxAmount)}</span>
              </div>
              <div className="flex justify-between text-base font-bold text-slate-900 dark:text-white pt-2 border-t border-slate-100 dark:border-slate-700">
                <span>Grand Total</span>
                <span className="tabular-nums">{formatCurrency(draftTotals.grandTotal)}</span>
              </div>

              <div className="flex gap-2 mt-2">
                <button
                  type="button"
                  disabled={draftLines.length === 0 || submitting}
                  onClick={() => handleCreateSale(true)}
                  className="px-4 py-3 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-700 dark:hover:bg-slate-600 disabled:opacity-50 text-slate-800 dark:text-white font-bold text-xs transition-colors"
                >
                  Save Draft
                </button>
                <button
                  type="button"
                  disabled={draftLines.length === 0 || submitting}
                  onClick={() => handleCreateSale(false)}
                  className="flex-1 flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold text-sm transition-colors"
                >
                  <CheckCircle2 size={17} />
                  {submitting ? 'Saving...' : 'Issue Quick Pay Invoice'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {activeTab === 'history' && (
        <div className="space-y-4">
          {/* Summary strip */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-white dark:bg-slate-800 p-4 rounded-2xl border border-slate-200 dark:border-slate-700/80">
              <p className="text-xs font-semibold text-slate-500 uppercase">Quick Pay Gross Sales</p>
              <p className="text-xl font-bold text-slate-900 dark:text-white tabular-nums mt-1">
                {formatCurrency(historyTotals.gross)}
              </p>
            </div>
            <div className="bg-white dark:bg-slate-800 p-4 rounded-2xl border border-slate-200 dark:border-slate-700/80">
              <p className="text-xs font-semibold text-slate-500 uppercase">Output VAT (Statutory)</p>
              <p className="text-xl font-bold text-blue-600 dark:text-blue-400 tabular-nums mt-1">
                {formatCurrency(historyTotals.vat)}
              </p>
            </div>
            <div className="bg-white dark:bg-slate-800 p-4 rounded-2xl border border-slate-200 dark:border-slate-700/80">
              <p className="text-xs font-semibold text-slate-500 uppercase">Quick Pay Net (excl. VAT)</p>
              <p className="text-xl font-bold text-emerald-600 dark:text-emerald-400 tabular-nums mt-1">
                {formatCurrency(historyTotals.net)}
              </p>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700/80 shadow-sm overflow-hidden">
            <div className="p-4 border-b border-slate-200 dark:border-slate-700 flex flex-col sm:flex-row justify-between sm:items-center gap-3">
              <div className="flex items-center gap-2">
                <Receipt size={16} className="text-amber-500" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Independent Quick Pay Transactions ({sales.length})
                </h3>
              </div>
              <div className="relative w-full sm:w-72">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                  placeholder="Search QP#, customer, or item..."
                  className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white outline-none"
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs whitespace-nowrap">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-900/70 text-slate-500 uppercase border-b border-slate-200 dark:border-slate-700">
                    <th className="px-4 py-3">Invoice #</th>
                    <th className="px-4 py-3">Date</th>
                    <th className="px-4 py-3">Customer</th>
                    <th className="px-4 py-3">Items</th>
                    <th className="px-4 py-3">Payment</th>
                    <th className="px-4 py-3">Tax / ZATCA</th>
                    <th className="px-4 py-3 text-right">VAT</th>
                    <th className="px-4 py-3 text-right">Total</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-700/60">
                  {loadingHistory ? (
                    <tr>
                      <td colSpan={9} className="p-8 text-center text-slate-400">
                        Loading Quick Pay history...
                      </td>
                    </tr>
                  ) : sales.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="p-10 text-center text-slate-400">
                        No Quick Pay transactions found.
                      </td>
                    </tr>
                  ) : (
                    sales.map(sale => {
                      const isDraft = sale.status === 'draft' && !sale.issuedAt;
                      const isCreditNote = sale.documentType === 'credit_note';
                      const canCredit = !isDraft && !isCreditNote && sale.status !== 'credited';
                      const canSubmitZatca = !isDraft && sale.isTaxable && (sale.zatcaStatus === 'PENDING' || sale.zatcaStatus === 'ERROR');
                      const isFinalZatca = sale.zatcaStatus === 'REPORTED' || sale.zatcaStatus === 'CLEARED';
                      return (
                        <tr key={sale.id} className="hover:bg-slate-50 dark:hover:bg-slate-700/40">
                          <td className="px-4 py-3 font-mono font-bold text-slate-900 dark:text-white">
                            <div>{sale.invoiceNumber}</div>
                            {isDraft && <span className="text-[10px] font-sans text-slate-400">DRAFT</span>}
                            {isCreditNote && sale.originalInvoiceNumber && (
                              <span className="text-[10px] font-sans text-rose-500">CN for {sale.originalInvoiceNumber}</span>
                            )}
                            {sale.status === 'credited' && (
                              <span className="text-[10px] font-sans text-amber-600">CREDITED</span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-slate-500">{formatDate(sale.createdAt)}</td>
                          <td className="px-4 py-3 font-semibold text-slate-800 dark:text-slate-200">
                            {sale.customerName}
                          </td>
                          <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                            {(sale.items || []).map(i => `${i.name} ×${i.quantity}`).join(', ')}
                          </td>
                          <td className="px-4 py-3 uppercase font-semibold text-slate-600 dark:text-slate-300">
                            {sale.paymentMode}
                          </td>
                          <td className="px-4 py-3">
                            <span
                              className={clsx(
                                'px-2 py-0.5 rounded-full text-[10px] font-bold',
                                isFinalZatca
                                  ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300'
                                  : sale.zatcaStatus === 'ERROR'
                                  ? 'bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300'
                                  : sale.isTaxable && !isDraft
                                  ? 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300'
                                  : 'bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300'
                              )}
                            >
                              {isDraft
                                ? 'Draft'
                                : sale.zatcaStatus === 'NOT_APPLICABLE'
                                ? 'Non-Taxable'
                                : `ZATCA ${sale.zatcaStatus}`}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-right tabular-nums text-slate-600 dark:text-slate-300">
                            {isCreditNote ? `-${formatCurrency(sale.taxAmount)}` : formatCurrency(sale.taxAmount)}
                          </td>
                          <td className="px-4 py-3 text-right font-bold tabular-nums text-slate-900 dark:text-white">
                            {isCreditNote ? `-${formatCurrency(sale.grandTotal)}` : formatCurrency(sale.grandTotal)}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              {isDraft && (
                                <button
                                  type="button"
                                  onClick={() => handleIssueDraft(sale)}
                                  title="Issue draft as final invoice"
                                  className="p-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-400"
                                >
                                  <FileCheck size={14} />
                                </button>
                              )}
                              {canSubmitZatca && (
                                <button
                                  type="button"
                                  disabled={syncingZatcaId === sale.id}
                                  onClick={() => handleSyncZatca(sale)}
                                  title="Submit / Retry ZATCA Phase 2"
                                  className="p-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 dark:bg-blue-950/30 text-blue-600 dark:text-blue-400 disabled:opacity-50"
                                >
                                  <Send size={14} />
                                </button>
                              )}
                              {!isDraft && (
                                <button
                                  type="button"
                                  onClick={() => handleReprint(sale)}
                                  title="Reprint original issued invoice"
                                  className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200"
                                >
                                  <Printer size={14} />
                                </button>
                              )}
                              {canCredit && (
                                <button
                                  type="button"
                                  onClick={() => setCreditTarget(sale)}
                                  title="Cancel via 381 Credit Note (preserves original invoice)"
                                  className="p-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/30 text-amber-700 dark:text-amber-400"
                                >
                                  <RotateCcw size={14} />
                                </button>
                              )}
                              {isDraft ? (
                                <button
                                  type="button"
                                  onClick={() => setDeleteTarget(sale)}
                                  title="Delete unissued draft"
                                  className="p-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/30 text-rose-600 dark:text-rose-400"
                                >
                                  <Trash2 size={14} />
                                </button>
                              ) : (
                                <span
                                  title="Issued electronic invoices are immutable; use Credit Note to reverse"
                                  className="p-1.5 rounded-lg text-slate-300 dark:text-slate-600 cursor-not-allowed"
                                >
                                  <Lock size={14} />
                                </span>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal with Audit Reason */}
      <Modal
        isOpen={!!deleteTarget}
        onClose={() => {
          setDeleteTarget(null);
          setDeleteReason('');
        }}
        title="Delete Quick Pay Transaction"
        maxWidth="sm"
      >
        <div className="p-5 space-y-4">
          <p className="text-xs text-slate-600 dark:text-slate-300">
            Soft-delete <span className="font-mono font-bold">{deleteTarget?.invoiceNumber}</span> (
            {formatCurrency(deleteTarget?.grandTotal || 0)})? This action is recorded in the permanent audit log.
          </p>
          <input
            type="text"
            value={deleteReason}
            onChange={e => setDeleteReason(e.target.value)}
            placeholder="Reason for deletion (recorded in audit log)"
            className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white outline-none"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setDeleteTarget(null);
                setDeleteReason('');
              }}
              className="px-4 py-2 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={deleting}
              onClick={handleConfirmDelete}
              className="px-4 py-2 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white disabled:opacity-50"
            >
              {deleting ? 'Deleting...' : 'Confirm Delete'}
            </button>
          </div>
        </div>
      </Modal>

      {/* Credit Note Modal */}
      <Modal
        isOpen={!!creditTarget}
        onClose={() => {
          setCreditTarget(null);
          setCreditReason('');
        }}
        title="Issue Statutory Credit Note (381)"
        maxWidth="sm"
      >
        <div className="p-5 space-y-4">
          <p className="text-xs text-slate-600 dark:text-slate-300">
            Issue a 381 Credit Note reversing{' '}
            <span className="font-mono font-bold">{creditTarget?.invoiceNumber}</span> (
            {formatCurrency(creditTarget?.grandTotal || 0)}). The original invoice and its XML/QR evidence are preserved permanently.
          </p>
          <input
            type="text"
            value={creditReason}
            onChange={e => setCreditReason(e.target.value)}
            placeholder="Statutory reason / InstructionNote (required) *"
            className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white outline-none"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setCreditTarget(null);
                setCreditReason('');
              }}
              className="px-4 py-2 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={crediting || !creditReason.trim()}
              onClick={handleConfirmCreditNote}
              className="px-4 py-2 rounded-xl text-xs font-bold bg-amber-600 hover:bg-amber-700 text-white disabled:opacity-50"
            >
              {crediting ? 'Issuing...' : 'Issue Credit Note'}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
};

export default QuickPaySales;
