import React, { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { CheckCircle2, FileWarning, Plus, Search, Send, Trash2, AlertTriangle } from 'lucide-react';
import {
  createRecordMetadata,
  db,
  generateNextDocumentNumber,
  resolveStoredBusinessDetails,
  type Invoice,
  type InvoiceItem,
} from '../../../services/db';
import {
  isValidKsaVat,
  signAndReportZatcaDocument,
} from '../../../services/zatcaXml';
import { runZatcaPreFlightCheck, ZATCA_NOTE_REASONS } from '../../../services/zatcaStudioService';
import { calculateDocumentTotals, calculateLineItem, resolveEffectiveItemTaxRate } from '../../../utils/financials';
import { useAuth } from '../../../contexts/AuthContext';
import { useSettings } from '../../../contexts/SettingsContext';
import { useNotification } from '../../../contexts/NotificationContext';
import { generateInvoicePDF } from '../../../services/invoiceGenerator';

const ZatcaNoteStudioTab: React.FC = () => {
  const { activeBranchId, user } = useAuth();
  const { formatCurrency, settings } = useSettings();
  const { addToast } = useNotification();

  const [noteKind, setNoteKind] = useState<'return' | 'debit_note' | 'prepayment'>('return');
  const [invoiceSearch, setInvoiceSearch] = useState('');
  const [selectedOrigin, setSelectedOrigin] = useState<Invoice | null>(null);
  const [originalInvoiceNumber, setOriginalInvoiceNumber] = useState('');
  const [subtype, setSubtype] = useState<'simplified' | 'standard'>('simplified');
  const [reasonPreset, setReasonPreset] = useState(ZATCA_NOTE_REASONS[0]);
  const [customReason, setCustomReason] = useState('');
  const [paymentMode, setPaymentMode] = useState<Invoice['paymentMode']>('cash');
  const [restockOnCreditNote, setRestockOnCreditNote] = useState(true);
  const [adjustCustomerBalance, setAdjustCustomerBalance] = useState(true);
  const [printAfterIssue, setPrintAfterIssue] = useState(true);
  const [items, setItems] = useState<InvoiceItem[]>([]);
  const [submitting, setSubmitting] = useState(false);

  const rawInvoices = useLiveQuery(
    () =>
      db.invoices
        .where('branchId')
        .equals(activeBranchId)
        .filter((inv) => !inv.deletedAt && inv.type === 'invoice' && inv.status !== 'cancelled' && inv.status !== 'draft')
        .reverse()
        .sortBy('createdAt'),
    [activeBranchId]
  );
  const baseInvoices = useMemo(() => rawInvoices || [], [rawInvoices]);

  const rawInventory = useLiveQuery(
    () => db.items.where('branchId').equals(activeBranchId).filter((i) => !i.deletedAt).toArray(),
    [activeBranchId]
  );
  const inventory = useMemo(() => rawInventory || [], [rawInventory]);

  const matchingInvoices = useMemo(() => {
    const q = invoiceSearch.trim().toLowerCase();
    if (!q) return baseInvoices.slice(0, 8);
    return baseInvoices
      .filter(
        (inv) =>
          (inv.invoiceNumber || '').toLowerCase().includes(q) ||
          (inv.customerName || '').toLowerCase().includes(q) ||
          (inv.customerVatNumber || '').toLowerCase().includes(q)
      )
      .slice(0, 10);
  }, [baseInvoices, invoiceSearch]);

  const handleSelectOrigin = (inv: Invoice) => {
    setSelectedOrigin(inv);
    setOriginalInvoiceNumber(inv.invoiceNumber);
    setSubtype(inv.zatcaSubtype || (isValidKsaVat(inv.customerVatNumber) ? 'standard' : 'simplified'));
    setPaymentMode(inv.paymentMode === 'pay_later' ? 'cash' : inv.paymentMode);
    setItems(inv.items.map((it) => ({ ...it })));
    setInvoiceSearch('');
  };

  const globalTaxRate = settings.taxRate ?? 15;
  const financials = useMemo(() => {
    const lineResults = items.map((item) =>
      calculateLineItem(
        {
          price: item.price,
          quantity: item.quantity,
          taxRate: resolveEffectiveItemTaxRate(item, globalTaxRate, settings.applyTax ?? true),
          taxType: item.taxType || 'exclusive',
          discount: item.discountAmount || 0,
          discountType: 'fixed',
        },
        settings.applyTax ?? true
      )
    );
    const totals = calculateDocumentTotals(lineResults, 0, 'fixed', settings.applyTax ?? true);
    return { lineResults, totals };
  }, [items, globalTaxRate, settings.applyTax]);

  const effectiveReason = (customReason.trim() || reasonPreset).trim();

  const handleAddCatalogItem = (itemId: string) => {
    const cat = inventory.find((i) => i.id === itemId);
    if (!cat) return;
    setItems((prev) => [
      ...prev,
      {
        itemId: cat.id,
        name: cat.name,
        arabicName: cat.arabicName,
        quantity: 1,
        price: cat.salePrice,
        purchasePrice: cat.purchasePrice,
        total: cat.salePrice,
        taxType: cat.taxType,
        taxRate: cat.taxRate,
        taxExempt: cat.taxExempt,
      },
    ]);
  };

  const handleAddCustomAdjustmentLine = () => {
    setItems((prev) => [
      ...prev,
      {
        itemId: 'ADJUSTMENT',
        name:
          noteKind === 'prepayment'
            ? 'Advance Payment / Deposit Against Supply'
            : noteKind === 'debit_note'
              ? 'Price / Supply Adjustment Charge'
              : 'Price / Supply Adjustment Credit',
        quantity: 1,
        price: 0,
        total: 0,
        taxType: 'exclusive',
        taxRate: globalTaxRate,
      },
    ]);
  };

  const handleIssueNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    if (noteKind !== 'prepayment' && !originalInvoiceNumber.trim()) {
      addToast('Original Invoice Number is required for ZATCA 381/383 notes (BR-KSA-56).', 'error');
      return;
    }
    if (noteKind !== 'prepayment' && !effectiveReason) {
      addToast('Issuance reason is required (BR-KSA-17).', 'error');
      return;
    }
    if (items.length === 0 || financials.totals.grandTotal <= 0) {
      addToast('Add at least one line item with total > 0.', 'error');
      return;
    }

    setSubmitting(true);
    try {
      const biz = await resolveStoredBusinessDetails(null, activeBranchId);
      const linkedCust = selectedOrigin?.customerId
        ? await db.customers.get(selectedOrigin.customerId)
        : undefined;

      const docNum = await generateNextDocumentNumber(
        noteKind === 'debit_note' ? 'debit_note' : 'credit_note'
      );

      const mappedItems: InvoiceItem[] = items.map((it, idx) => {
        const lr = financials.lineResults[idx];
        return {
          ...it,
          taxAmount: lr.taxAmount,
          netAmount: lr.taxableAmount,
          unitPriceTaxable: lr.unitPriceTaxable,
          total: lr.total,
          taxRate: lr.taxRate,
        };
      });

      const draftInvoice: Invoice = {
        ...createRecordMetadata(),
        invoiceNumber: docNum,
        customerName: selectedOrigin?.customerName || 'Walk-in Customer',
        customerId: selectedOrigin?.customerId,
        customerPhone: selectedOrigin?.customerPhone,
        customerAddress: selectedOrigin?.customerAddress,
        customerVatNumber: selectedOrigin?.customerVatNumber || linkedCust?.vatNumber,
        customerCrNumber: selectedOrigin?.customerCrNumber || linkedCust?.crNumber,
        customerBuildingNumber: selectedOrigin?.customerBuildingNumber || linkedCust?.buildingNumber,
        customerStreetName: selectedOrigin?.customerStreetName || linkedCust?.streetName,
        customerDistrict: selectedOrigin?.customerDistrict || linkedCust?.district,
        customerCity: selectedOrigin?.customerCity || linkedCust?.city,
        customerPostalCode: selectedOrigin?.customerPostalCode || linkedCust?.postalCode,
        items: mappedItems,
        subTotal: financials.totals.subTotal,
        taxAmount: financials.totals.taxAmount,
        discountAmount: financials.totals.discountAmount,
        grandTotal: financials.totals.grandTotal,
        paidAmount: paymentMode === 'credit' ? 0 : financials.totals.grandTotal,
        remainingAmount: paymentMode === 'credit' ? financials.totals.grandTotal : 0,
        paymentMode,
        paymentStatus: paymentMode === 'credit' ? 'pending' : 'paid',
        status: paymentMode === 'credit' ? 'pending' : 'paid',
        type: noteKind,
        originalInvoiceNumber: originalInvoiceNumber.trim() || undefined,
        zatcaSubtype: subtype,
        zatcaReason: noteKind === 'prepayment' ? 'Advance Payment Tax Invoice (386)' : effectiveReason,
        notes:
          noteKind === 'prepayment'
            ? `Advance Payment Tax Invoice (386)${originalInvoiceNumber.trim() ? ` Ref ${originalInvoiceNumber.trim()}` : ''}`
            : `${noteKind === 'debit_note' ? 'Debit Note' : 'Credit Note'} for ${originalInvoiceNumber.trim()}: ${effectiveReason}`,
        cashierId: user?.id,
        cashierName: user?.name || user?.username,
        createdAt: new Date(),
      };

      const preFlight = runZatcaPreFlightCheck(draftInvoice, biz, linkedCust);
      if (!preFlight.passed) {
        addToast(`Pre-Flight blocked: ${preFlight.blockingErrors[0]}`, 'error');
        setSubmitting(false);
        return;
      }

      await db.transaction('rw', [db.invoices, db.items, db.customers], async () => {
        await db.invoices.add(draftInvoice);

        if (noteKind === 'return' && restockOnCreditNote) {
          for (const line of mappedItems) {
            if (!line.itemId || line.itemId === 'ADJUSTMENT') continue;
            const dbItem = await db.items.get(line.itemId);
            if (dbItem) {
              await db.items.update(line.itemId, {
                stock: (dbItem.stock || 0) + Number(line.quantity || 0),
                updatedAt: new Date(),
              });
            }
          }
        }

        if (adjustCustomerBalance && draftInvoice.customerId) {
          const cust = await db.customers.get(draftInvoice.customerId);
          if (cust) {
            if (noteKind === 'return' || noteKind === 'prepayment') {
              await db.customers.update(cust.id, {
                balance: (cust.balance || 0) - draftInvoice.grandTotal,
                updatedAt: new Date(),
              });
            } else if (paymentMode === 'credit') {
              await db.customers.update(cust.id, {
                balance: (cust.balance || 0) + draftInvoice.grandTotal,
                totalSpent: (cust.totalSpent || 0) + draftInvoice.grandTotal,
                updatedAt: new Date(),
              });
            }
          }
        }
      });

      const zRes = await signAndReportZatcaDocument(draftInvoice);
      if (zRes.status === 'CLEARED' || zRes.status === 'REPORTED') {
        addToast(`${docNum} issued & ${zRes.status.toLowerCase()} with ZATCA.`, 'success');
      } else if (zRes.status === 'ERROR') {
        addToast(`${docNum} saved locally, ZATCA returned error: ${zRes.error}`, 'error');
      } else {
        addToast(`${docNum} saved locally (ZATCA status: ${zRes.status}).`, 'info');
      }

      if (printAfterIssue) {
        const fresh = await db.invoices.get(draftInvoice.id);
        const printRes: any = await generateInvoicePDF(fresh || draftInvoice, biz);
        if (printRes && printRes.success === false && printRes.error !== 'Print cancelled') {
          addToast(printRes.error || 'Failed to print issued note', 'error');
        }
      }

      setSelectedOrigin(null);
      setOriginalInvoiceNumber('');
      setCustomReason('');
      setItems([]);
    } catch (err: unknown) {
      addToast(err instanceof Error ? err.message : 'Failed to issue note', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      {/* Left: Pick Original Invoice */}
      <div className="lg:col-span-4 space-y-4">
        <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 p-4 space-y-3">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            1. Link Original Invoice (BR-KSA-56)
          </h3>
          <div className="relative">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={invoiceSearch}
              onChange={(e) => setInvoiceSearch(e.target.value)}
              placeholder="Search INV-... or customer..."
              className="w-full pl-8 pr-3 py-2 rounded-xl border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-700 text-xs text-slate-800 dark:text-white outline-none"
            />
          </div>

          <div className="space-y-2 max-h-80 overflow-y-auto custom-scrollbar">
            {matchingInvoices.map((inv) => (
              <button
                key={inv.id}
                type="button"
                onClick={() => handleSelectOrigin(inv)}
                className={`w-full text-left p-3 rounded-xl border transition-colors ${
                  selectedOrigin?.id === inv.id
                    ? 'bg-indigo-50 dark:bg-indigo-950/40 border-indigo-400'
                    : 'bg-slate-50 dark:bg-slate-900/50 border-slate-200 dark:border-slate-700 hover:border-slate-400'
                }`}
              >
                <div className="flex justify-between items-center">
                  <span className="font-bold text-xs text-slate-900 dark:text-white">{inv.invoiceNumber}</span>
                  <span className="font-mono font-bold text-xs text-slate-700 dark:text-slate-300">
                    {formatCurrency(inv.grandTotal)}
                  </span>
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5 flex justify-between">
                  <span>{inv.customerName}</span>
                  <span>{inv.customerVatNumber ? 'B2B' : 'B2C'}</span>
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Right: Note Builder */}
      <form onSubmit={handleIssueNote} className="lg:col-span-8 space-y-4">
        <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-700 pb-4">
            <div className="flex p-1 bg-slate-100 dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-700">
              <button
                type="button"
                onClick={() => setNoteKind('return')}
                className={`px-4 py-2 rounded-lg text-xs font-bold ${
                  noteKind === 'return'
                    ? 'bg-amber-500 text-white'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Credit Note (381) — Refund / Reduction
              </button>
              <button
                type="button"
                onClick={() => setNoteKind('debit_note')}
                className={`px-4 py-2 rounded-lg text-xs font-bold ${
                  noteKind === 'debit_note'
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Debit Note (383) — Addition / Adjustment
              </button>
              <button
                type="button"
                onClick={() => {
                  setNoteKind('prepayment');
                  if (items.length === 0) {
                    setItems([
                      {
                        itemId: 'PREPAYMENT',
                        name: 'Customer Advance Deposit (386 Prepayment)',
                        quantity: 1,
                        price: 0,
                        total: 0,
                        taxType: 'exclusive',
                        taxRate: globalTaxRate,
                      },
                    ]);
                  }
                }}
                className={`px-4 py-2 rounded-lg text-xs font-bold ${
                  noteKind === 'prepayment'
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Prepayment (386) — Advance Deposit
              </button>
            </div>

            <button
              type="button"
              onClick={() => setSubtype(subtype === 'standard' ? 'simplified' : 'standard')}
              className={`px-3 py-1.5 rounded-lg text-[11px] font-bold uppercase ${
                subtype === 'standard'
                  ? 'bg-indigo-100 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300'
                  : 'bg-slate-100 text-slate-700 dark:bg-slate-700 dark:text-slate-200'
              }`}
            >
              {subtype === 'standard' ? 'B2B Standard (0100000)' : 'B2C Simplified (0211010)'}
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                Original Invoice Ref (BR-KSA-56) *
              </label>
              <input
                type="text"
                required
                value={originalInvoiceNumber}
                onChange={(e) => setOriginalInvoiceNumber(e.target.value)}
                placeholder="e.g. INV-001"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 text-xs font-mono font-bold dark:text-white"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                Payment Means (4461)
              </label>
              <select
                value={paymentMode}
                onChange={(e) => setPaymentMode(e.target.value as Invoice['paymentMode'])}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 text-xs font-semibold dark:text-white"
              >
                <option value="cash">Cash (10)</option>
                <option value="card">Card / Mada (48)</option>
                <option value="upi">Bank Transfer (42)</option>
                <option value="credit">Credit Adjustment (30)</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                Buyer / Customer
              </label>
              <div className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-900 text-xs font-bold text-slate-800 dark:text-white truncate">
                {selectedOrigin ? selectedOrigin.customerName : 'Walk-in Customer'}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                ZATCA Issuance Reason Preset (BR-KSA-17) *
              </label>
              <select
                value={reasonPreset}
                onChange={(e) => setReasonPreset(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 text-xs dark:text-white"
              >
                {ZATCA_NOTE_REASONS.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                Custom InstructionNote Override
              </label>
              <input
                type="text"
                value={customReason}
                onChange={(e) => setCustomReason(e.target.value)}
                placeholder="Optional custom BR-KSA-17 note..."
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 text-xs dark:text-white"
              />
            </div>
          </div>

          {subtype === 'standard' && !isValidKsaVat(selectedOrigin?.customerVatNumber) && (
            <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-amber-700 dark:text-amber-300 flex items-center gap-2">
              <AlertTriangle size={16} />
              Standard B2B note selected, but linked invoice has no valid 15-digit buyer KSA VAT (3...3).
            </div>
          )}

          {/* Items Editor */}
          <div className="space-y-2 pt-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-700 dark:text-slate-300">Note Line Items</span>
              <div className="flex items-center gap-2">
                <select
                  defaultValue=""
                  onChange={(e) => {
                    if (e.target.value) handleAddCatalogItem(e.target.value);
                    e.target.value = '';
                  }}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-700 text-xs dark:text-white"
                >
                  <option value="">+ Add Catalog Item...</option>
                  {inventory.slice(0, 100).map((it) => (
                    <option key={it.id} value={it.id}>
                      {it.name} ({formatCurrency(it.salePrice)})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={handleAddCustomAdjustmentLine}
                  className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-700 text-xs font-bold text-slate-800 dark:text-white"
                >
                  <Plus size={13} /> Adjustment Line
                </button>
              </div>
            </div>

            {items.length === 0 ? (
              <div className="p-6 text-center rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-xs text-slate-500">
                Select an original invoice on the left or add items above.
              </div>
            ) : (
              <div className="overflow-x-auto border border-slate-200 dark:border-slate-700 rounded-xl">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-900 text-slate-500 uppercase font-semibold">
                    <tr>
                      <th className="px-3 py-2">Item</th>
                      <th className="px-3 py-2 w-24 text-center">Qty</th>
                      <th className="px-3 py-2 w-28 text-right">Unit Price</th>
                      <th className="px-3 py-2 w-20 text-right">VAT %</th>
                      <th className="px-3 py-2 text-right">Line Total</th>
                      <th className="px-3 py-2 w-10"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
                    {items.map((it, idx) => (
                      <tr key={`${it.itemId}-${idx}`}>
                        <td className="px-3 py-2 font-semibold text-slate-800 dark:text-white">
                          <input
                            type="text"
                            value={it.name}
                            onChange={(e) =>
                              setItems((prev) =>
                                prev.map((row, i) => (i === idx ? { ...row, name: e.target.value } : row))
                              )
                            }
                            className="w-full bg-transparent outline-none"
                          />
                        </td>
                        <td className="px-3 py-2">
                          <input
                            type="number"
                            min="0.01"
                            step="any"
                            value={it.quantity}
                            onChange={(e) =>
                              setItems((prev) =>
                                prev.map((row, i) =>
                                  i === idx ? { ...row, quantity: Math.max(0, parseFloat(e.target.value) || 0) } : row
                                )
                              )
                            }
                            className="w-full px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-center font-mono"
                          />
                        </td>
                        <td className="px-3 py-2">
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            value={it.price}
                            onChange={(e) =>
                              setItems((prev) =>
                                prev.map((row, i) =>
                                  i === idx ? { ...row, price: Math.max(0, parseFloat(e.target.value) || 0) } : row
                                )
                              )
                            }
                            className="w-full px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-right font-mono"
                          />
                        </td>
                        <td className="px-3 py-2 text-right font-mono">
                          {financials.lineResults[idx]?.taxRate ?? 0}%
                        </td>
                        <td className="px-3 py-2 text-right font-mono font-bold">
                          {formatCurrency(financials.lineResults[idx]?.total ?? 0)}
                        </td>
                        <td className="px-3 py-2 text-right">
                          <button
                            type="button"
                            onClick={() => setItems((prev) => prev.filter((_, i) => i !== idx))}
                            className="p-1 text-rose-500 hover:bg-rose-50 rounded"
                          >
                            <Trash2 size={14} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Options & Totals */}
          <div className="flex flex-wrap items-center justify-between gap-4 pt-3 border-t border-slate-200 dark:border-slate-700">
            <div className="flex flex-wrap gap-4 text-xs">
              {noteKind === 'return' && (
                <label className="flex items-center gap-2 font-semibold text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={restockOnCreditNote}
                    onChange={(e) => setRestockOnCreditNote(e.target.checked)}
                    className="w-4 h-4 accent-indigo-600"
                  />
                  Restock returned items
                </label>
              )}
              <label className="flex items-center gap-2 font-semibold text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={adjustCustomerBalance}
                  onChange={(e) => setAdjustCustomerBalance(e.target.checked)}
                  className="w-4 h-4 accent-indigo-600"
                />
                Adjust customer balance
              </label>
              <label className="flex items-center gap-2 font-semibold text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={printAfterIssue}
                  onChange={(e) => setPrintAfterIssue(e.target.checked)}
                  className="w-4 h-4 accent-indigo-600"
                />
                Print Note PDF
              </label>
            </div>

            <div className="flex items-center gap-4">
              <div className="text-right text-xs">
                <div className="text-slate-500">
                  Tax Excl: <strong>{formatCurrency(financials.totals.taxExclusiveAmount)}</strong> • VAT:{' '}
                  <strong>{formatCurrency(financials.totals.taxAmount)}</strong>
                </div>
                <div className="text-lg font-extrabold text-slate-900 dark:text-white">
                  Total: {formatCurrency(financials.totals.grandTotal)}
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting || items.length === 0}
                className={`flex items-center gap-2 px-5 py-3 rounded-xl font-bold text-xs text-white disabled:opacity-40 ${
                  noteKind === 'debit_note' ? 'bg-indigo-600 hover:bg-indigo-700' : 'bg-amber-600 hover:bg-amber-700'
                }`}
              >
                {submitting ? (
                  <>
                    <FileWarning size={15} className="animate-spin" /> Signing &amp; Submitting...
                  </>
                ) : (
                  <>
                    {noteKind === 'debit_note' ? <Send size={15} /> : <CheckCircle2 size={15} />}
                    Issue &amp; Submit {noteKind === 'debit_note' ? 'Debit Note (383)' : 'Credit Note (381)'}
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </form>
    </div>
  );
};

export default ZatcaNoteStudioTab;
