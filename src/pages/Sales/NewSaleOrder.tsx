import { useState, useEffect, useRef, useCallback, useMemo, memo } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { db, createRecordMetadata } from '../../services/db';
import type { Invoice, InvoiceItem, Item } from '../../services/db';
import { useLiveQuery } from 'dexie-react-hooks';
import { Plus, Search, Trash2, Save, RotateCcw, ArrowLeft } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useNotification } from '../../contexts/NotificationContext';
import { useSettings } from '../../contexts/SettingsContext';
import { useAuth } from '../../contexts/AuthContext';
import ItemForm from '../Inventory/ItemForm';
import { calculateLineItem, calculateDocumentTotals } from '../../utils/financials';

const NewSaleOrder = () => {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const [searchParams] = useSearchParams();
    const type = (searchParams.get('type') || 'order') as 'order' | 'return';

    const { addToast } = useNotification();
    const { formatCurrency, settings } = useSettings();
    const { activeBranchId } = useAuth();

    const [searchTerm, setSearchTerm] = useState('');
    const [customerName, setCustomerName] = useState('');
    const [customerId, setCustomerId] = useState<string | undefined>(undefined);
    const [customerPhone, setCustomerPhone] = useState('');
    const [customerVatNumber, setCustomerVatNumber] = useState('');
    const [customerAddress, setCustomerAddress] = useState('');
    const [orderDate, setOrderDate] = useState(new Date().toISOString().split('T')[0]);
    const [dueDate, setDueDate] = useState('');
    const [discount, setDiscount] = useState('');
    const [items, setItems] = useState<InvoiceItem[]>([]);
    const [notes, setNotes] = useState('');
    const [isSaving, setIsSaving] = useState(false);

    // Inline Item Creation State
    const [isAddItemOpen, setIsAddItemOpen] = useState(false);

    const customers = useLiveQuery(() =>
        db.customers.where('branchId').equals(activeBranchId).filter((c: any) => !c.deletedAt).toArray(),
        [activeBranchId]
    );
    const inventory = useLiveQuery(() =>
        db.items.where('branchId').equals(activeBranchId).filter((i: any) => !i.deletedAt).toArray(),
        [activeBranchId]
    );

    const [visibleItemsCount, setVisibleItemsCount] = useState(50);
    const scrollContainerRef = useRef<HTMLDivElement>(null);

    const filteredInventory = inventory?.filter((i: any) =>
        (i.name || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
        (i.barcode || '').includes(searchTerm)
    );

    useEffect(() => {
        const timer = setTimeout(() => {
            setVisibleItemsCount(50);
            if (scrollContainerRef.current) scrollContainerRef.current.scrollTop = 0;
        }, 0);
        return () => clearTimeout(timer);
    }, [searchTerm]);

    const visibleItems = filteredInventory?.slice(0, visibleItemsCount);

    const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
        const { scrollTop, scrollHeight, clientHeight } = e.currentTarget;
        if (scrollTop + clientHeight >= scrollHeight - 200) {
            setVisibleItemsCount(prev => Math.min(prev + 50, filteredInventory?.length || 0));
        }
    };

    const addToOrder = useCallback((item: Item) => {
        setItems(prevItems => {
            const existing = prevItems.find((i: any) => i.itemId === item.id);
            if (existing) {
                return prevItems.map((i: any) =>
                    i.itemId === item.id ? { ...i, quantity: i.quantity + 1, total: (i.quantity + 1) * i.price } : i
                );
            } else {
                return [...prevItems, {
                    itemId: item.id!,
                    name: item.name,
                    arabicName: item.arabicName,
                    quantity: 1,
                    price: item.salePrice,
                    purchasePrice: item.purchasePrice,
                    total: item.salePrice,
                    taxType: item.taxType,
                    taxRate: item.taxRate
                }];
            }
        });
    }, []);

    const updateItem = (itemId: string, field: keyof InvoiceItem, value: any) => {
        setItems(items.map((i: any) => {
            if (i.itemId === itemId) {
                const updated = { ...i, [field]: value };
                if (field === 'quantity' || field === 'price') {
                    updated.total = updated.quantity * updated.price;
                }
                return updated;
            }
            return i;
        }));
    };

    const removeItem = (itemId: string) => {
        setItems(items.filter((i: any) => i.itemId !== itemId));
    };

    // Real-time financial calculation matching handleSave
    const computedFinancials = useMemo(() => {
        const lineResults = items.map(item =>
            calculateLineItem({
                price: item.price,
                quantity: item.quantity,
                taxRate: item.taxRate || 0,
                taxType: item.taxType || 'exclusive',
                discount: item.discountAmount || 0,
                discountType: 'fixed'
            }, settings.applyTax)
        );
        const discountVal = Math.max(0, parseFloat(discount) || 0);
        const docTotals = calculateDocumentTotals(lineResults, discountVal, 'fixed', settings.applyTax);
        return { lineResults, docTotals, discountVal };
    }, [items, discount, settings.applyTax]);

    const handleSave = async () => {
        if (!customerName || items.length === 0) {
            addToast(t('sales.required_error'), 'error');
            return;
        }

        setIsSaving(true);
        try {
            const { lineResults, docTotals } = computedFinancials;

            const finalItems = items.map((item, idx) => {
                const lineFin = lineResults[idx];
                return {
                    ...item,
                    netAmount: lineFin.taxableAmount,
                    unitPriceTaxable: lineFin.unitPriceTaxable,
                    taxAmount: lineFin.taxAmount,
                    total: lineFin.total
                };
            });

            const totalSub = docTotals.subTotal;
            const totalTax = docTotals.taxAmount;
            const totalDiscount = docTotals.discountAmount;
            const totalGrand = docTotals.grandTotal;

            let tokenNumber: string | undefined;
            const savedPrinterConfig = localStorage.getItem('printerConfig');
            const currentPrinterConfig = savedPrinterConfig ? JSON.parse(savedPrinterConfig) : undefined;
            if (settings.cafeMode || currentPrinterConfig?.printToken) {
                const startOfToday = new Date();
                startOfToday.setHours(0, 0, 0, 0);

                const lastTokenInvoice = await db.invoices
                    .where('createdAt').above(startOfToday)
                    .filter((inv: any) => !!inv.tokenNumber)
                    .last();
                
                let nextToken = 1;
                if (lastTokenInvoice?.tokenNumber) {
                    const lastTokenVal = parseInt(lastTokenInvoice.tokenNumber, 10);
                    if (!isNaN(lastTokenVal)) {
                        nextToken = lastTokenVal + 1;
                    }
                }
                tokenNumber = nextToken.toString().padStart(3, '0');
            }

            let createdReturnInvoice: Invoice | null = null;
            await db.transaction('rw', [db.invoices, db.items, db.customers], async () => {
                const lastInvoice = await db.invoices.orderBy('createdAt').last();
                let nextNumber = 1;
                if (lastInvoice?.invoiceNumber) {
                    const lastNum = parseInt(lastInvoice.invoiceNumber.replace(/\D/g, ''), 10);
                    if (!isNaN(lastNum)) nextNumber = lastNum + 1;
                }
                const prefix = type === 'order' ? 'SO-' : 'RET-';
                const seqInvoiceNumber = `${prefix}${nextNumber.toString().padStart(3, '0')}`;

                const metadata = createRecordMetadata();
                const invoiceData: Invoice = {
                    ...metadata,
                    zatcaUuid: metadata.id,
                    branchId: activeBranchId || '',
                    invoiceNumber: seqInvoiceNumber,
                    tokenNumber,
                    customerName,
                    customerId,
                    customerPhone: customerPhone || undefined,
                    customerVatNumber: customerVatNumber || undefined,
                    customerAddress: customerAddress || undefined,
                    items: finalItems,
                    subTotal: totalSub,
                    taxAmount: totalTax,
                    discountAmount: totalDiscount,
                    allowanceTotalAmount: docTotals.allowanceTotalAmount,
                    chargeTotalAmount: docTotals.chargeTotalAmount,
                    grandTotal: totalGrand,
                    paidAmount: type === 'return' ? totalGrand : 0,
                    remainingAmount: type === 'return' ? 0 : totalGrand,
                    paymentMode: 'split',
                    paymentStatus: type === 'order' ? 'pending' : 'paid',
                    createdAt: new Date(orderDate),
                    dueDate: type === 'order' && dueDate ? new Date(dueDate) : undefined,
                    type: type as 'order' | 'return',
                    status: type === 'order' ? 'pending' : 'paid',
                    notes
                };

                await db.invoices.add(invoiceData);
                if (type === 'return') {
                    createdReturnInvoice = invoiceData;
                    for (const item of items) {
                        const dbItem = await db.items.get(item.itemId);
                        if (dbItem) {
                            await db.items.update(item.itemId, { stock: (dbItem.stock || 0) + item.quantity });
                        }
                    }
                    if (customerId) {
                        const customer = await db.customers.get(customerId);
                        if (customer) {
                            await db.customers.update(customerId, { balance: (customer.balance || 0) - totalGrand });
                        }
                    }
                }
            });

            if (createdReturnInvoice) {
                const returnToReport = createdReturnInvoice as Invoice;
                import('../../services/zatcaXml').then(({ signAndReportZatcaDocument }) => {
                    signAndReportZatcaDocument(returnToReport).then((res) => {
                        if (res.status === 'REPORTED') {
                            addToast('Return Credit Note (381) reported to ZATCA', 'success');
                        } else if (res.status === 'ERROR') {
                            addToast('ZATCA Credit Note validation error — check Returns tab', 'error');
                        }
                    });
                });
            }

            addToast(type === 'order' ? t('sales.order_created') : t('sales.return_created'), 'success');
            navigate(`/sales?tab=${type}`);
        } catch (e) {
            console.error(e);
            addToast(t('sales.error_saving'), 'error');
        } finally {
            setIsSaving(false);
        }
    };

    if (isAddItemOpen) {
        return (
            <div className="fixed inset-0 z-50 bg-slate-50 dark:bg-slate-950 overflow-y-auto">
                <ItemForm 
                    isInline 
                    onSuccess={(item) => {
                        addToOrder(item);
                        setIsAddItemOpen(false);
                    }} 
                    onCancel={() => setIsAddItemOpen(false)} 
                />
            </div>
        );
    }

    return (
        <div className="flex flex-col h-full bg-slate-50 dark:bg-slate-950">
            {/* Page Header */}
            <div className="flex items-center gap-4 px-6 py-4 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-700 shrink-0 shadow-sm">
                <button
                    type="button"
                    onClick={() => navigate(`/sales?tab=${type}`)}
                    className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 transition-colors"
                >
                    <ArrowLeft size={20} className="text-slate-700 dark:text-slate-300" />
                </button>
                <div>
                    <h1 className="text-xl font-bold text-slate-900 dark:text-white">
                        {type === 'order' ? t('sales.new_order') : t('sales.new_return')}
                    </h1>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                        {type === 'order' ? t('sales.new_order_desc', 'Create a new sales order') : t('sales.new_return_desc', 'Create a new sales return')}
                    </p>
                </div>
                {type === 'return' && (
                    <span className="ml-2 px-3 py-1 rounded-full bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-400 text-xs font-semibold uppercase tracking-wide flex items-center gap-1">
                        <RotateCcw size={12} /> {t('sales.return')}
                    </span>
                )}
            </div>

            {/* Body */}
            <div className="flex-1 flex flex-col md:flex-row overflow-hidden">
                {/* Left: Item Selector */}
                <div className="w-full md:w-[320px] border-b md:border-b-0 md:border-r border-slate-200 dark:border-slate-700 flex flex-col bg-white dark:bg-slate-900 shrink-0 h-48 md:h-full overflow-hidden">
                    <div className="p-4 border-b border-slate-200 dark:border-slate-700">
                        <h3 className="font-semibold text-slate-700 dark:text-slate-200 mb-3 text-sm uppercase tracking-wider">{t('sales.select_items')}</h3>
                        <div className="flex gap-2">
                            <div className="relative flex-1">
                                <Search className="absolute left-3 top-2.5 text-slate-400" size={16} />
                                <input
                                    type="text"
                                    placeholder={t('common.search')}
                                    className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                                    value={searchTerm}
                                    onChange={e => setSearchTerm(e.target.value)}
                                />
                            </div>
                            <button
                                type="button"
                                onClick={() => setIsAddItemOpen(true)}
                                className="px-3 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 flex items-center gap-1 shrink-0 text-sm font-medium"
                                title={t('sales.add_new_item_tooltip', 'Add New Item')}
                            >
                                <Plus size={16} />
                            </button>
                        </div>
                    </div>
                    <div
                        ref={scrollContainerRef}
                        onScroll={handleScroll}
                        className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800"
                    >
                        {visibleItems?.map((item: any) => (
                            <SaleOrderItemCard 
                                key={item.id} 
                                item={item} 
                                onAdd={addToOrder} 
                                formatCurrency={formatCurrency}
                                t={t} 
                            />
                        ))}
                        {(!visibleItems || visibleItems.length === 0) && (
                            <div className="p-6 text-center text-slate-400 text-sm">{t('common.no_results')}</div>
                        )}
                    </div>
                </div>

                {/* Right: Form */}
                <div className="flex-1 flex flex-col overflow-hidden">
                    <div className="flex-1 overflow-y-auto p-6 space-y-6">

                        {/* Customer & Date */}
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <div className="space-y-2">
                                <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">{t('sales.customer_name')} *</label>
                                <select
                                    className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                                    value={customerId || ''}
                                    onChange={e => {
                                        const id = e.target.value;
                                        const c = customers?.find((cus: any) => cus.id === id);
                                        setCustomerId(id || undefined);
                                        setCustomerName(c ? c.name : '');
                                        setCustomerPhone(c?.phone || '');
                                        setCustomerVatNumber(c?.vatNumber || '');
                                        setCustomerAddress(c?.address || '');
                                    }}
                                >
                                    <option value="">{t('sales.select_existing_customer')}</option>
                                    {customers?.map((c: any) => (
                                        <option key={c.id} value={c.id}>{c.name}</option>
                                    ))}
                                </select>
                                <input
                                    type="text"
                                    className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                                    value={customerName}
                                    onChange={e => { setCustomerName(e.target.value); setCustomerId(undefined); }}
                                    placeholder={t('sales.custom_name_placeholder')}
                                />
                                <input
                                    type="tel"
                                    className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                                    value={customerPhone}
                                    onChange={e => setCustomerPhone(e.target.value)}
                                    placeholder={`${t('customers.phone')} (${t('common.optional', 'Optional')})`}
                                />
                            </div>
                            <div className="space-y-4">
                                <div>
                                    <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-2">{t('sales.date')}</label>
                                    <input
                                        type="date"
                                        className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                                        value={orderDate}
                                        onChange={e => setOrderDate(e.target.value)}
                                    />
                                </div>
                                {type === 'order' && (
                                    <div>
                                        <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-2">
                                            {t('pos.due_date')} ({t('common.optional', 'Optional')})
                                        </label>
                                        <input
                                            type="date"
                                            className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                                            value={dueDate}
                                            onChange={e => setDueDate(e.target.value)}
                                        />
                                    </div>
                                )}
                            </div>
                        </div>

                        {/* Items List */}
                        <div>
                            <h3 className="font-semibold text-xs text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-3">{t('sales.items_count')} ({items.length})</h3>
                            <div className="border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden">
                                {items.length === 0 ? (
                                    <div className="p-10 text-center text-slate-400 text-sm">{t('sales.no_items_selected_msg')}</div>
                                ) : (
                                    <table className="w-full text-sm">
                                        <thead className="bg-slate-50 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700">
                                            <tr>
                                                <th className="text-left p-3 font-semibold text-slate-500 dark:text-slate-400">{t('sales.item')}</th>
                                                <th className="text-center p-3 font-semibold text-slate-500 dark:text-slate-400 w-24">{t('sales.qty')}</th>
                                                <th className="text-right p-3 font-semibold text-slate-500 dark:text-slate-400 w-28">{t('sales.price')}</th>
                                                <th className="text-right p-3 font-semibold text-slate-500 dark:text-slate-400 w-28">{t('sales.total')}</th>
                                                <th className="w-10"></th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                                            {items.map((item: any, idx: number) => {
                                                const lineTotal = computedFinancials.lineResults[idx]?.total ?? item.total;
                                                return (
                                                    <tr key={item.itemId} className="bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/50">
                                                        <td className="p-3 font-medium dark:text-white">
                                                            <div>{item.name}</div>
                                                            {settings.applyTax && (item.taxRate || 0) > 0 && (
                                                                <div className="text-[11px] text-slate-400">
                                                                    {t('pos.tax')}: {item.taxRate}% ({item.taxType === 'inclusive' ? t('pos.tax_incl') : t('pos.tax_excl')})
                                                                </div>
                                                            )}
                                                        </td>
                                                        <td className="p-3">
                                                            <input
                                                                type="number"
                                                                className="w-full p-1 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-center dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                                                                value={item.quantity}
                                                                min={1}
                                                                onChange={e => updateItem(item.itemId, 'quantity', parseFloat(e.target.value) || 1)}
                                                            />
                                                        </td>
                                                        <td className="p-3">
                                                            <input
                                                                type="number"
                                                                className="w-full p-1 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-right dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                                                                value={item.price}
                                                                onChange={e => updateItem(item.itemId, 'price', parseFloat(e.target.value) || 0)}
                                                            />
                                                        </td>
                                                        <td className="p-3 text-right font-semibold dark:text-white">{formatCurrency(lineTotal)}</td>
                                                        <td className="p-3">
                                                            <button type="button" onClick={() => removeItem(item.itemId)} className="text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20 p-1.5 rounded-lg transition-colors">
                                                                <Trash2 size={15} />
                                                            </button>
                                                        </td>
                                                    </tr>
                                                );
                                            })}
                                        </tbody>
                                    </table>
                                )}
                            </div>
                        </div>

                        {/* Summary */}
                        <div className="bg-slate-50 dark:bg-slate-800 p-5 rounded-xl space-y-2.5">
                            <div className="flex justify-between text-sm text-slate-600 dark:text-slate-300">
                                <span>{t('pos.subtotal')}</span>
                                <span>{formatCurrency(computedFinancials.docTotals.subTotal)}</span>
                            </div>
                            {settings.applyTax && (
                                <div className="flex justify-between text-sm text-slate-600 dark:text-slate-300">
                                    <span>{t('pos.tax')} ({t('common.vat')})</span>
                                    <span>{formatCurrency(computedFinancials.docTotals.taxAmount)}</span>
                                </div>
                            )}
                            <div className="flex items-center justify-between text-sm text-slate-600 dark:text-slate-300">
                                <span>{t('pos.discount')}</span>
                                <div className="w-32">
                                    <input
                                        type="number"
                                        min="0"
                                        step="0.01"
                                        placeholder="0.00"
                                        className="w-full px-2.5 py-1 text-right text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                                        value={discount}
                                        onChange={e => setDiscount(e.target.value)}
                                    />
                                </div>
                            </div>
                            <div className="flex justify-between text-lg font-bold text-slate-900 dark:text-white pt-2 border-t border-slate-200 dark:border-slate-700">
                                <span>{t('sales.total_amount')}</span>
                                <span>{formatCurrency(computedFinancials.docTotals.grandTotal)}</span>
                            </div>
                        </div>

                        {/* Notes */}
                        <div>
                            <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-2">{t('sales.notes')}</label>
                            <textarea
                                className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 dark:text-white text-sm h-24 resize-none focus:outline-none focus:ring-2 focus:ring-blue-500"
                                value={notes}
                                onChange={e => setNotes(e.target.value)}
                                placeholder={t('sales.notes_placeholder')}
                            />
                        </div>
                    </div>

                    {/* Footer */}
                    <div className="p-4 border-t border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 flex justify-end gap-3 shrink-0">
                        <button
                            type="button"
                            onClick={() => navigate(`/sales?tab=${type}`)}
                            className="px-5 py-2.5 text-sm font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800 rounded-xl transition-colors"
                        >
                            {t('common.cancel')}
                        </button>
                        <button
                            type="button"
                            onClick={handleSave}
                            disabled={isSaving}
                            className="px-6 py-2.5 bg-blue-600 text-white rounded-xl hover:bg-blue-700 flex items-center gap-2 text-sm font-semibold disabled:opacity-60 transition-colors"
                        >
                            <Save size={16} />
                            {isSaving ? t('common.saving', 'Saving...') : (type === 'order' ? t('sales.save_order') : t('sales.save_return'))}
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
};
export default NewSaleOrder;

interface SaleOrderItemCardProps {
    item: any;
    onAdd: (item: any) => void;
    formatCurrency: (amount: number) => string;
    t: any;
}

const SaleOrderItemCard = memo(({ item, onAdd, formatCurrency, t }: SaleOrderItemCardProps) => (
    <button
        type="button"
        onClick={() => onAdd(item)}
        className="w-full text-left p-3 hover:bg-blue-50 dark:hover:bg-slate-800 transition-colors"
    >
        <p className="font-medium text-slate-800 dark:text-white text-sm truncate">{item.name}</p>
        <div className="flex justify-between mt-0.5">
            <span className="text-xs text-slate-500 dark:text-slate-400">{t('common.stock')}: {item.stock ?? 0}</span>
            <span className="text-xs font-semibold text-blue-600 dark:text-blue-400">{formatCurrency(item.salePrice)}</span>
        </div>
    </button>
));
