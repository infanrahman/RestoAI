import { useState, useEffect, useRef, useMemo } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import Dexie from 'dexie';
import { db, createRecordMetadata, updateRecordMetadata, softDeleteMetadata } from '../services/db';
import type { Invoice, InvoiceItem, Item } from '../services/db';
import { useLiveQuery } from 'dexie-react-hooks';
import { Plus, Search, Trash2, FileText, ShoppingCart, RotateCcw, DollarSign, Save, Printer, ShieldCheck, ShieldAlert, Clock, Eye, Receipt, CreditCard, RefreshCw, Pencil } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useNotification } from '../contexts/NotificationContext';
import { useSettings } from '../contexts/SettingsContext';
import Modal from '../components/UI/Modal';
import ConfirmationModal from '../components/UI/ConfirmationModal';
import InvoiceDetailsModal from '../components/UI/InvoiceDetailsModal';
import ItemForm from './Inventory/ItemForm';
import SalesHistory from './Transactions/SalesHistory';
import { useAuth } from '../contexts/AuthContext';

import { useGridNavigation } from '../hooks/useGridNavigation';
import { generateInvoicePDF } from '../services/invoiceGenerator';
import Skeleton from '../components/UI/Skeleton';
import EmptyState from '../components/UI/EmptyState';
import Pagination from '../components/UI/Pagination';
import QuickPaymentModal from '../components/Sales/QuickPaymentModal';
import { calculateLineItem, calculateDocumentTotals } from '../utils/financials';
import { SyncEngine } from '../services/syncEngine';
import { requestDeviceInvoicePcPrint } from '../services/deviceOrderService';

const validTabs = ['order', 'invoice', 'return', 'payment'] as const;

const Sales = () => {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const location = useLocation();
    const { addToast } = useNotification();
    const { formatCurrency, formatDate, settings } = useSettings();
    const { activeBranchId, isAdmin, hasPermission } = useAuth();
    const isDevice = !window.electron;
    const myDeviceId = useMemo(() => SyncEngine.getDeviceId(), []);
    const searchParams = new URLSearchParams(location.search);
    const paramTab = searchParams.get('tab') as any;
    const initialTab = validTabs.includes(paramTab) ? paramTab : 'invoice';
    const [activeTab, setActiveTab] = useState<'order' | 'invoice' | 'return' | 'payment'>(initialTab);
    const [isQuickPayModalOpen, setIsQuickPayModalOpen] = useState(false);
    const [deviceOrdersPage, setDeviceOrdersPage] = useState(1);
    const [deviceOrdersPerPage, setDeviceOrdersPerPage] = useState(10);

    // Check if ZATCA is enabled (Electron config first, fallback to localStorage)
    const [isZatcaEnabled, setIsZatcaEnabled] = useState(false);
    useEffect(() => {
        const checkZatca = async () => {
            if (window.electron && window.electron.zatca) {
                const cfg = await window.electron.zatca.getConfig();
                if (cfg && (cfg.status === 'LIVE' || cfg.status === 'COMPLIANCE_OBTAINED')) {
                    setIsZatcaEnabled(true);
                    return;
                }
            }
            try {
                const cfg = localStorage.getItem('zatca_config');
                if (cfg) {
                    const { status } = JSON.parse(cfg);
                    setIsZatcaEnabled(status === 'LIVE' || status === 'COMPLIANCE_OBTAINED');
                }
            } catch { /* ignore */ }
        };
        checkZatca();
    }, []);

    // Stats — use indexed 'type' field for fast counts (no full table scans)
    const ordersCount = useLiveQuery(() => db.invoices.where('type').equals('order').filter((inv: any) => !inv.deletedAt && inv.branchId === activeBranchId).count(), [activeBranchId]) || 0;
    const invoicesCount = useLiveQuery(() => db.invoices.where('type').equals('invoice').filter((inv: any) => !inv.deletedAt && inv.branchId === activeBranchId).count(), [activeBranchId]) || 0;
    const returnsCount = useLiveQuery(() => db.invoices.where('type').equals('return').filter((inv: any) => !inv.deletedAt && inv.branchId === activeBranchId).count(), [activeBranchId]) || 0;
    const paymentsCount = useLiveQuery(() => db.customerPayments.filter((p: any) => !p.deletedAt && p.branchId === activeBranchId).count(), [activeBranchId]) || 0;

    // Device orders list: orders this device sent, from synced invoices + orders still waiting for the PC.
    const deviceOrders = useLiveQuery(async () => {
        if (!isDevice) return [];
        // Device IDs this phone used before (sync can change the ID).
        const knownIds = new Set<string>([myDeviceId, ...SyncEngine.getDeviceIdHistory()]);
        // Held bills made by a device: by any known ID, or any device order (link survives an ID change).
        // Deleted bills are kept for matching, so a paid order stays in the list after the PC deletes its held bill.
        const bills = await db.heldBills.filter((b: any) =>
            (!!b.deviceId && knownIds.has(b.deviceId)) || b.orderSource === 'device'
        ).toArray();
        const myBillIds = new Set<string>(bills.map((b: any) => b.id));
        // Match by device ID, and also by the held bill the PC linked the invoice to.
        const invs = await db.invoices.filter((inv: any) =>
            !inv.deletedAt && inv.type !== 'return' && (
                (!!inv.deviceId && knownIds.has(inv.deviceId)) ||
                (!!inv.heldBillId && myBillIds.has(inv.heldBillId))
            )
        ).toArray();
        const sentBills = bills.filter((b: any) => !b.deletedAt && b.kotStatus === 'sent');
        const billById = new Map<string, any>(bills.map((b: any) => [b.id, b]));
        const linkedBillIds = new Set<string>(invs.map((i: any) => i.heldBillId).filter(Boolean));
        const invoiceRows = invs.map((inv: any) => {
            const bill = inv.heldBillId ? billById.get(inv.heldBillId) : undefined;
            const items = Array.isArray(inv.items) ? inv.items : [];
            return {
                id: inv.id as string,
                token: (inv.tokenNumber || '') as string,
                title: inv.tableNumber || bill?.tableName || (inv.orderType ? String(inv.orderType).replace('_', ' ') : 'Order'),
                itemCount: items.reduce((s: number, it: any) => s + (Number(it.quantity) || 0), 0),
                total: Number(inv.grandTotal) || 0,
                paymentStatus: inv.paymentStatus as string | undefined,
                orderStatus: inv.status as string | undefined,
                kotStatus: bill?.kotStatus as string | undefined,
                createdAt: new Date(inv.createdAt),
                invoice: inv,
            };
        });
        const pendingRows = sentBills
            .filter((b: any) => !linkedBillIds.has(b.id))
            .map((b: any) => {
                const items = Array.isArray(b.cartItems) ? b.cartItems : [];
                return {
                    id: b.id as string,
                    token: '',
                    title: b.tableName || b.name || 'Order',
                    itemCount: items.reduce((s: number, it: any) => s + (Number(it.quantity) || 0), 0),
                    total: items.reduce((s: number, it: any) => s + (Number(it.total) || (Number(it.price) || 0) * (Number(it.quantity) || 0)), 0),
                    paymentStatus: 'pending',
                    orderStatus: 'pending',
                    kotStatus: b.kotStatus as string | undefined,
                    createdAt: new Date(b.createdAt),
                    invoice: null,
                };
            });
        return [...invoiceRows, ...pendingRows].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    }, [isDevice, myDeviceId]) || [];

    const deviceOrdersTotalPages = Math.max(1, Math.ceil(deviceOrders.length / deviceOrdersPerPage));
    useEffect(() => {
        if (deviceOrdersPage > deviceOrdersTotalPages) setDeviceOrdersPage(deviceOrdersTotalPages);
    }, [deviceOrdersPage, deviceOrdersTotalPages]);
    const pagedDeviceOrders = deviceOrders.slice(
        (deviceOrdersPage - 1) * deviceOrdersPerPage,
        deviceOrdersPage * deviceOrdersPerPage
    );

    const deviceOrderStatus = (o: typeof deviceOrders[number]) => {
        if (!o.invoice) return { label: t('takeOrder.status_sending', { defaultValue: 'Sending to PC' }), cls: 'bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300' };
        if (o.orderStatus === 'cancelled') return { label: t('takeOrder.status_cancelled', { defaultValue: 'Cancelled' }), cls: 'bg-red-100 text-red-700' };
        if (o.paymentStatus === 'paid') return { label: t('takeOrder.status_paid', { defaultValue: 'Paid' }), cls: 'bg-green-100 text-green-700' };
        if (o.kotStatus === 'served') return { label: 'Served', cls: 'bg-emerald-100 text-emerald-700' };
        if (o.kotStatus === 'ready') return { label: 'Ready', cls: 'bg-blue-100 text-blue-700' };
        if (o.kotStatus === 'preparing') return { label: 'Preparing', cls: 'bg-amber-100 text-amber-700' };
        return { label: 'Pending', cls: 'bg-amber-100 text-amber-700' };
    };

    // Device: edit or delete an order that is not paid yet.
    const deviceOrderBillId = (o: typeof deviceOrders[number]): string | undefined => {
        if (o.invoice) return o.invoice.heldBillId || undefined;
        return o.id;
    };
    const canChangeDeviceOrder = (o: typeof deviceOrders[number]) =>
        o.paymentStatus !== 'paid' && o.orderStatus !== 'cancelled';
    const handleEditDeviceOrder = (o: typeof deviceOrders[number]) => {
        const billId = deviceOrderBillId(o);
        if (!billId) {
            addToast(t('takeOrder.edit_unavailable', { defaultValue: 'This order cannot be edited.' }), 'warning');
            return;
        }
        navigate('/pos', { state: { editHeldBillId: billId } });
    };
    const handleDeleteDeviceOrder = async (o: typeof deviceOrders[number]) => {
        const billId = deviceOrderBillId(o);
        if (!billId) return;
        const ok = window.confirm(t('takeOrder.delete_confirm', { defaultValue: 'Delete this order? The kitchen and the PC will remove it.' }));
        if (!ok) return;
        const meta = softDeleteMetadata();
        await db.heldBills.update(billId, { ...meta, updatedAt: new Date() } as any);
        const kots = await db.kots.filter((k: any) => !k.deletedAt && k.heldBillId === billId).toArray();
        for (const kot of kots) {
            await db.kots.update(kot.id, { ...meta, updatedAt: new Date() } as any);
        }
        SyncEngine.syncNow().catch(() => {});
        addToast(t('takeOrder.order_deleted', { defaultValue: 'Order deleted' }), 'success');
    };

    const stats = {
        orders: isDevice ? deviceOrders.length : ordersCount,
        invoices: invoicesCount,
        returns: returnsCount,
        payments: paymentsCount,
    };

    // Modal & Form State
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [viewInvoice, setViewInvoice] = useState<Invoice | null>(null);
    const [recordToDelete, setRecordToDelete] = useState<string | null>(null);
    const [isDeleting, setIsDeleting] = useState(false);

    // Search for Orders / Returns list
    const [listSearchTerm, setListSearchTerm] = useState('');

    // Item search inside Create Order/Return modal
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
    const [originalInvoiceNumber, setOriginalInvoiceNumber] = useState<string | undefined>(undefined);
    const [isRetryingReturnZatca, setIsRetryingReturnZatca] = useState<string | null>(null);

    // Payment State
    const [isPaymentModalOpen, setIsPaymentModalOpen] = useState(false);
    const [paymentCustomerId, setPaymentCustomerId] = useState<string | undefined>(undefined);
    const [paymentAmount, setPaymentAmount] = useState('');
    const [paymentDate, setPaymentDate] = useState(new Date().toISOString().split('T')[0]);
    const [paymentMethod, setPaymentMethod] = useState<'cash' | 'card' | 'upi' | 'bank_transfer'>('cash');
    const [paymentReference, setPaymentReference] = useState('');
    const [paymentNote, setPaymentNote] = useState('');

    // Payment Filter State
    const [paymentSearchTerm, setPaymentSearchTerm] = useState('');
    const [paymentFilterMode, setPaymentFilterMode] = useState<string>('all');
    const [paymentDateType, setPaymentDateType] = useState<'all' | 'single' | 'range'>('all');
    const [paymentStartDate, setPaymentStartDate] = useState(new Date().toISOString().split('T')[0]);
    const [paymentEndDate, setPaymentEndDate] = useState(new Date().toISOString().split('T')[0]);

    // Inline Item Creation State
    const [isAddItemOpen, setIsAddItemOpen] = useState(false);

    useEffect(() => {
        const timer = setTimeout(() => {
            const params = new URLSearchParams(location.search);
            const tab = params.get('tab') as any;
            if (validTabs.includes(tab) && tab !== activeTab) {
                setActiveTab(tab);
            }
            const action = params.get('action');
            if (action) {
                if (action === 'new') {
                    if (tab === 'payment') {
                        setIsPaymentModalOpen(true);
                    } else if (tab === 'order' || tab === 'return') {
                        setIsModalOpen(true);
                    }
                } else if (action === 'quick_pay') {
                    setIsQuickPayModalOpen(true);
                }
                navigate(location.pathname + (validTabs.includes(tab) ? `?tab=${tab}` : ''), { replace: true });
            }
        }, 0);
        return () => clearTimeout(timer);
    }, [location.search, location.pathname, navigate, activeTab]);

    // Fetch Lists — branch-scoped with soft-delete filter
    const customers = useLiveQuery(() => db.customers.where('branchId').equals(activeBranchId).filter((c: any) => !c.deletedAt).toArray(), [activeBranchId]);
    const inventory = useLiveQuery(() => db.items.where('branchId').equals(activeBranchId).filter((i: any) => !i.deletedAt).toArray(), [activeBranchId]);

    // Derived Lists — use compound [branchId+createdAt] index for efficient ordered retrieval
    const rawList = useLiveQuery(async () => {
        const results = await db.invoices
            .where('[branchId+createdAt]')
            .between(
                [activeBranchId, Dexie.minKey],
                [activeBranchId, Dexie.maxKey]
            )
            .filter((inv: any) => !inv.deletedAt && inv.type === activeTab)
            .reverse()
            .toArray();
        return results;
    }, [activeTab, activeBranchId]);

    const currentList = useMemo(() => {
        if (!rawList) return undefined;
        if (!listSearchTerm.trim()) return rawList;
        const q = listSearchTerm.toLowerCase();
        return rawList.filter((inv: any) =>
            (inv.invoiceNumber || '').toLowerCase().includes(q) ||
            (inv.customerName || '').toLowerCase().includes(q) ||
            (inv.customerPhone || '').toLowerCase().includes(q)
        );
    }, [rawList, listSearchTerm]);

    // Grid Nav
    const { getGridCellProps } = useGridNavigation({
        rows: currentList?.length || 0,
        cols: 6
    });

    const paymentList = useLiveQuery(() => db.customerPayments.orderBy('date').filter((p: any) => !p.deletedAt && p.branchId === activeBranchId).reverse().toArray(), [activeBranchId]);

    // Filtered Lists
    const filteredPayments = useMemo(() => {
        if (!paymentList) return [];
        const q = paymentSearchTerm.trim().toLowerCase();
        return paymentList.filter(p => {
            let match = true;
            if (paymentFilterMode !== 'all' && p.paymentMode !== paymentFilterMode) match = false;

            if (paymentDateType === 'single') {
                const dateToMatch = new Date(paymentStartDate).toDateString();
                const pDate = new Date(p.date).toDateString();
                if (dateToMatch !== pDate) match = false;
            } else if (paymentDateType === 'range') {
                const start = new Date(paymentStartDate);
                start.setHours(0, 0, 0, 0);
                const end = new Date(paymentEndDate);
                end.setHours(23, 59, 59, 999);
                const pDate = new Date(p.date);
                if (pDate < start || pDate > end) match = false;
            }

            if (match && q) {
                const customer = customers?.find(c => c.id === p.customerId);
                const custName = (customer?.name || '').toLowerCase();
                const ref = (p.reference || '').toLowerCase();
                const note = (p.note || '').toLowerCase();
                if (!custName.includes(q) && !ref.includes(q) && !note.includes(q)) {
                    match = false;
                }
            }
            return match;
        });
    }, [paymentList, paymentFilterMode, paymentDateType, paymentStartDate, paymentEndDate, paymentSearchTerm, customers]);

    const paymentTotals = useMemo(() => {
        const totals = { total: 0, byMethod: {} as Record<string, number> };
        filteredPayments.forEach(p => {
            totals.total += p.amount;
            totals.byMethod[p.paymentMode] = (totals.byMethod[p.paymentMode] || 0) + p.amount;
        });
        return totals;
    }, [filteredPayments]);

    const selectedPaymentCustomer = useMemo(() => {
        if (!paymentCustomerId || !customers) return undefined;
        return customers.find(c => c.id === paymentCustomerId);
    }, [paymentCustomerId, customers]);

    const filteredInventory = inventory?.filter((i: any) =>
        (i.name || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
        (i.barcode || '').includes(searchTerm)
    );

    // Infinite Scroll Logic
    const [visibleItemsCount, setVisibleItemsCount] = useState(50);
    const scrollContainerRef = useRef<HTMLDivElement>(null);

    // Reset pagination when filter changes
    useEffect(() => {
        setTimeout(() => {
            setVisibleItemsCount(50);
            if (scrollContainerRef.current) scrollContainerRef.current.scrollTop = 0;
        }, 0);
    }, [searchTerm]);

    const visibleItems = filteredInventory?.slice(0, visibleItemsCount);

    const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
        const { scrollTop, scrollHeight, clientHeight } = e.currentTarget;
        if (scrollTop + clientHeight >= scrollHeight - 200) {
            setVisibleItemsCount(prev => Math.min(prev + 50, filteredInventory?.length || 0));
        }
    };

    // Helpers
    const printInvoice = (invoice: Invoice) => {
        try {
            if (isDevice && invoice.id) {
                // Phone/tablet has no printer: ask the PC to print this invoice after sync.
                requestDeviceInvoicePcPrint(invoice.id, { receipt: true })
                    .then(() => SyncEngine.syncNow())
                    .catch(console.error);
                addToast(`Receipt #${invoice.invoiceNumber} will print on the PC.`, 'info');
                return;
            }
            const saved = localStorage.getItem('businessDetails');
            const businessDetails = saved ? JSON.parse(saved) : { name: 'My Shop', address: '', phone: '' };

            // Unified Print Function (Handles Thermal & A4)
            generateInvoicePDF(invoice, businessDetails).catch(console.error);
        } catch (error) {
            console.error(error);
        }
    };

    const handleConfirmDeleteRecord = async () => {
        if (!recordToDelete) return;
        setIsDeleting(true);
        try {
            await db.invoices.update(recordToDelete, softDeleteMetadata());
            addToast(t('transactions.invoice_deleted'), 'success');
        } catch (error) {
            console.error(error);
            addToast(t('transactions.delete_failed'), 'error');
        } finally {
            setIsDeleting(false);
            setRecordToDelete(null);
        }
    };

    const printPaymentReport = async () => {
        try {
            const { generatePaymentReportPDF } = await import('../services/invoiceGenerator');
            const saved = localStorage.getItem('businessDetails');
            const businessDetails = saved ? JSON.parse(saved) : { name: 'My Shop', address: '', phone: '' };
            generatePaymentReportPDF(filteredPayments, businessDetails, {
                mode: paymentFilterMode,
                dateType: paymentDateType,
                start: paymentStartDate,
                end: paymentEndDate,
                totals: paymentTotals
            }).catch(console.error);
        } catch (error) {
            console.error(error);
        }
    };

    const printPaymentReceipt = async (payment: any, customerName: string) => {
        try {
            const { generatePaymentReceiptPDF } = await import('../services/invoiceGenerator');
            const saved = localStorage.getItem('businessDetails');
            const businessDetails = saved ? JSON.parse(saved) : { name: 'My Shop', address: '', phone: '' };
            generatePaymentReceiptPDF(payment, businessDetails, customerName).catch(console.error);
        } catch (error) {
            console.error(error);
        }
    };

    const addToOrder = (item: Item) => {
        const existing = items.find(i => i.itemId === item.id);
        if (existing) {
            setItems(items.map((i: any) =>
                i.itemId === item.id ? { ...i, quantity: i.quantity + 1, total: (i.quantity + 1) * i.price } : i
            ));
        } else {
            setItems([...items, {
                itemId: item.id!,
                name: item.name,
                arabicName: item.arabicName,
                quantity: 1,
                price: item.salePrice,
                purchasePrice: item.purchasePrice, // Capture cost
                total: item.salePrice,
                taxType: item.taxType,
                taxRate: item.taxRate
            }]);
        }
    };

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

    if (isAddItemOpen) {
        return (
            <div className="fixed inset-0 z-[100] bg-slate-50 dark:bg-slate-950 overflow-y-auto">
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

    const handleSave = async () => {
        if (!customerName || items.length === 0) {
            addToast(t('sales.required_error'), 'error');
            return;
        }

        // Guard: inline modal only creates orders or returns, not invoices
        if (activeTab !== 'order' && activeTab !== 'return') {
            return;
        }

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

        try {
            let createdReturnInvoice: Invoice | null = null;
            await db.transaction('rw', [db.invoices, db.items, db.customers], async () => {
                // Generate sequential invoice number inside transaction to prevent race conditions
                const lastInvoice = await db.invoices.orderBy('createdAt').last();
                let nextNumber = 1;
                if (lastInvoice && lastInvoice.invoiceNumber) {
                    const lastNumStr = lastInvoice.invoiceNumber.replace(/\D/g, '');
                    const lastNum = parseInt(lastNumStr, 10);
                    if (!isNaN(lastNum)) nextNumber = lastNum + 1;
                }
                const prefix = activeTab === 'order' ? 'SO-' : 'RET-';
                const seqInvoiceNumber = `${prefix}${nextNumber.toString().padStart(3, '0')}`;

                const metadata = createRecordMetadata();
                const invoiceData: Invoice = {
                    ...metadata,
                    zatcaUuid: metadata.id,
                    branchId: activeBranchId || '',
                    invoiceNumber: seqInvoiceNumber,
                    originalInvoiceNumber: activeTab === 'return' ? originalInvoiceNumber : undefined,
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
                    // H14 Fix: Returns mark full amount paid; orders mark 0 paid
                    paidAmount: activeTab === 'return' ? totalGrand : 0,
                    remainingAmount: activeTab === 'return' ? 0 : totalGrand,
                    paymentMode: 'split', // Default
                    paymentStatus: activeTab === 'order' ? 'pending' : 'paid',
                    createdAt: new Date(orderDate),
                    dueDate: activeTab === 'order' && dueDate ? new Date(dueDate) : undefined,
                    type: activeTab as 'order' | 'return',
                    status: activeTab === 'order' ? 'pending' : 'paid',
                    zatcaStatus: activeTab === 'return' && isZatcaEnabled ? 'PENDING' : undefined,
                    notes
                };

                await db.invoices.add(invoiceData);
                if (activeTab === 'return') {
                    createdReturnInvoice = invoiceData;
                }

                if (activeTab === 'return') {
                    // 1. Increase Stock
                    for (const item of items) {
                        const dbItem = await db.items.get(item.itemId);
                        if (dbItem) {
                            await db.items.update(item.itemId, {
                                stock: (dbItem.stock || 0) + item.quantity,
                                ...updateRecordMetadata()
                            });
                        }
                    }

                    // 2. Decrease Customer Balance (Credit Note)
                    // H15 Fix: Handle undefined/null balance safely to prevent NaN
                    if (customerId) {
                        const customer = await db.customers.get(customerId);
                        if (customer) {
                            await db.customers.update(customerId, {
                                balance: (customer.balance || 0) - totalGrand,
                                ...updateRecordMetadata()
                            });
                        }
                    }
                }
            });

            if (createdReturnInvoice) {
                const returnToReport = createdReturnInvoice as Invoice;
                import('../services/zatcaXml').then(({ signAndReportZatcaDocument }) => {
                    signAndReportZatcaDocument(returnToReport).then((res) => {
                        if (res.status === 'REPORTED') {
                            addToast('Return Credit Note (381) reported to ZATCA', 'success');
                        } else if (res.status === 'ERROR') {
                            addToast('ZATCA Credit Note validation error — check Returns tab', 'error');
                        }
                    });
                });
            }

            addToast(activeTab === 'order' ? t('sales.order_created') : t('sales.return_created'), 'success');
            setIsModalOpen(false);
            setItems([]);
            setCustomerName('');
            setCustomerId(undefined);
            setCustomerPhone('');
            setCustomerVatNumber('');
            setCustomerAddress('');
            setDueDate('');
            setDiscount('');
            setNotes('');
            setOriginalInvoiceNumber(undefined);
        } catch (e) {
            console.error(e);
            addToast(t('sales.error_saving'), 'error');
        }
    };

    const tableColCount = activeTab === 'return' && isZatcaEnabled ? 7 : 6;

    return (
        <div className="space-y-6">
            {/* Header */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                    <h1 className="text-2xl font-bold dark:text-white flex items-center gap-2">
                        <ShoppingCart className="text-blue-600" />
                        {t('sales.title')}
                    </h1>
                    <p className="text-slate-500 dark:text-slate-400 text-sm">{t('sales.description')}</p>
                </div>
                <div className="flex flex-col sm:flex-row gap-2">
                    <button
                        onClick={() => navigate('/sales/new?type=order')}
                        className="px-4 py-2 bg-blue-600 text-white rounded-lg flex items-center justify-center gap-2 hover:bg-blue-700 w-full sm:w-auto"
                    >
                        <Plus size={20} /> {t('sales.new_order')}
                    </button>
                    <button
                        onClick={() => navigate('/sales/new?type=return')}
                        className="px-4 py-2 bg-amber-600 text-white rounded-lg flex items-center justify-center gap-2 hover:bg-amber-700 w-full sm:w-auto"
                    >
                        <RotateCcw size={20} /> {t('sales.create_return')}
                    </button>
                </div>
            </div>

            {/* Tabs */}
            <div className="flex gap-2 border-b border-slate-200 dark:border-slate-700 overflow-x-auto pb-1 custom-scrollbar">
                <button
                    onClick={() => setActiveTab('order')}
                    className={`px-4 py-2 rounded-t-lg font-medium flex items-center gap-2 whitespace-nowrap ${activeTab === 'order'
                        ? 'bg-blue-50 text-blue-600 border-b-2 border-blue-600 dark:bg-slate-800 dark:text-blue-400'
                        : 'text-slate-500 hover:text-slate-700 dark:text-slate-400'
                        }`}
                >
                    <ShoppingCart size={18} /> {t('sales.orders')} ({stats.orders})
                </button>
                <button
                    onClick={() => setActiveTab('invoice')}
                    className={`px-4 py-2 rounded-t-lg font-medium flex items-center gap-2 whitespace-nowrap ${activeTab === 'invoice'
                        ? 'bg-blue-50 text-blue-600 border-b-2 border-blue-600 dark:bg-slate-800 dark:text-blue-400'
                        : 'text-slate-500 hover:text-slate-700 dark:text-slate-400'
                        }`}
                >
                    <FileText size={18} /> {t('sales.invoices')} ({stats.invoices})
                </button>
                <button
                    onClick={() => setActiveTab('return')}
                    className={`px-4 py-2 rounded-t-lg font-medium flex items-center gap-2 whitespace-nowrap ${activeTab === 'return'
                        ? 'bg-blue-50 text-blue-600 border-b-2 border-blue-600 dark:bg-slate-800 dark:text-blue-400'
                        : 'text-slate-500 hover:text-slate-700 dark:text-slate-400'
                        }`}
                >
                    <RotateCcw size={18} /> {t('sales.returns')} ({stats.returns})
                </button>
                <button
                    onClick={() => setActiveTab('payment')}
                    className={`px-4 py-2 rounded-t-lg font-medium flex items-center gap-2 whitespace-nowrap ${activeTab === 'payment'
                        ? 'bg-blue-50 text-blue-600 border-b-2 border-blue-600 dark:bg-slate-800 dark:text-blue-400'
                        : 'text-slate-500 hover:text-slate-700 dark:text-slate-400'
                        }`}
                >
                    <DollarSign size={18} /> {t('sales.payments_in')} ({stats.payments})
                </button>
            </div>

            {/* Content Area */}
            <div className="bg-white dark:bg-slate-800 rounded-xl shadow-sm border border-slate-200 dark:border-slate-700 min-h-[400px] overflow-hidden">
                {activeTab === 'invoice' && <SalesHistory onReturn={(inv) => {
                    setActiveTab('return');
                    setOriginalInvoiceNumber(inv.invoiceNumber);
                    setCustomerId(inv.customerId);
                    setCustomerName(inv.customerName);
                    setCustomerPhone(inv.customerPhone || inv.customerContact || '');
                    setCustomerVatNumber(inv.customerVatNumber || '');
                    setCustomerAddress(inv.customerAddress || '');
                    setDiscount(inv.discountAmount ? String(inv.discountAmount) : '');
                    setItems(inv.items.map((i: any) => ({ ...i }))); // Clone items
                    setNotes(t('sales.return_for_invoice', { number: inv.invoiceNumber }));
                    setIsModalOpen(true);
                }} />}

                {isDevice && activeTab === 'order' ? (
                    <div className="p-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
                                {t('takeOrder.orders_from_device', { defaultValue: 'Orders from this device' })} ({deviceOrders.length})
                            </p>
                            <button
                                type="button"
                                onClick={() => SyncEngine.syncNow().catch(() => {})}
                                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200"
                            >
                                <RefreshCw size={13} /> Refresh
                            </button>
                        </div>
                        {deviceOrders.length === 0 ? (
                            <EmptyState
                                title="No orders yet"
                                description="Orders sent from this device will show here with their token and status."
                                icon={Receipt}
                            />
                        ) : (
                            pagedDeviceOrders.map(o => {
                                const st = deviceOrderStatus(o);
                                return (
                                    <div key={o.id} className="rounded-xl border border-slate-200 dark:border-slate-700 p-3 flex items-start gap-3">
                                        <div className="w-12 h-12 rounded-xl bg-blue-50 dark:bg-blue-900/30 flex flex-col items-center justify-center shrink-0">
                                            <span className="text-[9px] font-bold uppercase text-blue-500">Token</span>
                                            <span className="text-sm font-extrabold text-blue-700 dark:text-blue-300 leading-none">{o.token || '--'}</span>
                                        </div>
                                        <div className="flex-1 min-w-0">
                                            <div className="flex items-center gap-2 flex-wrap">
                                                <span className="font-bold text-sm text-slate-900 dark:text-white truncate capitalize">{o.title}</span>
                                                <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${st.cls}`}>{st.label}</span>
                                            </div>
                                            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                                                {o.itemCount} item{o.itemCount === 1 ? '' : 's'} · {o.createdAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                            </p>
                                        </div>
                                        <div className="flex flex-col items-end gap-1 shrink-0">
                                            <span className="font-bold text-sm text-slate-900 dark:text-white">{formatCurrency(o.total)}</span>
                                            <div className="flex items-center gap-0.5">
                                                {canChangeDeviceOrder(o) && deviceOrderBillId(o) && (
                                                    <button
                                                        type="button"
                                                        onClick={() => handleEditDeviceOrder(o)}
                                                        className="p-1.5 text-blue-500 hover:text-blue-700 dark:hover:text-blue-300"
                                                        title={t('takeOrder.edit_order', { defaultValue: 'Edit order' })}
                                                    >
                                                        <Pencil size={15} />
                                                    </button>
                                                )}
                                                {canChangeDeviceOrder(o) && deviceOrderBillId(o) && (
                                                    <button
                                                        type="button"
                                                        onClick={() => handleDeleteDeviceOrder(o)}
                                                        className="p-1.5 text-rose-500 hover:text-rose-700 dark:hover:text-rose-300"
                                                        title={t('takeOrder.delete_order', { defaultValue: 'Delete order' })}
                                                    >
                                                        <Trash2 size={15} />
                                                    </button>
                                                )}
                                                {o.invoice && (
                                                    <button
                                                        type="button"
                                                        onClick={() => setViewInvoice(o.invoice)}
                                                        className="p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                                                        title={t('transactions.view_details')}
                                                    >
                                                        <Eye size={16} />
                                                    </button>
                                                )}
                                            </div>
                                        </div>
                                    </div>
                                );
                            })
                        )}
                        {deviceOrders.length > 0 && (
                            <Pagination
                                currentPage={deviceOrdersPage}
                                totalPages={deviceOrdersTotalPages}
                                onPageChange={setDeviceOrdersPage}
                                totalItems={deviceOrders.length}
                                itemsPerPage={deviceOrdersPerPage}
                                onItemsPerPageChange={(size) => { setDeviceOrdersPerPage(size); setDeviceOrdersPage(1); }}
                            />
                        )}
                    </div>
                ) : (activeTab === 'order' || activeTab === 'return') && (
                    <div className="overflow-x-auto">
                        {/* Search Bar for Orders & Returns */}
                        <div className="p-4 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-700 flex flex-wrap gap-4 items-center justify-between">
                            <div className="relative flex-1 min-w-[220px] max-w-md">
                                <Search className="absolute left-3 top-2.5 text-slate-400" size={18} />
                                <input
                                    type="text"
                                    placeholder={t('transactions.search_placeholder')}
                                    className="w-full pl-10 pr-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                                    value={listSearchTerm}
                                    onChange={e => setListSearchTerm(e.target.value)}
                                />
                            </div>
                        </div>

                        <table className="w-full text-left">
                            <thead className="bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-700">
                                <tr>
                                    <th className="p-4 font-semibold text-slate-600 dark:text-slate-300">{t('sales.date')}</th>
                                    <th className="p-4 font-semibold text-slate-600 dark:text-slate-300">{activeTab === 'order' ? t('sales.order_no') : t('sales.return_no')}</th>
                                    <th className="p-4 font-semibold text-slate-600 dark:text-slate-300">{t('sales.customer')}</th>
                                    <th className="p-4 font-semibold text-slate-600 dark:text-slate-300">{t('sales.amount')}</th>
                                    <th className="p-4 font-semibold text-slate-600 dark:text-slate-300">{t('sales.status')}</th>
                                    {activeTab === 'return' && isZatcaEnabled && <th className="p-4 font-semibold text-slate-600 dark:text-slate-300">ZATCA</th>}
                                    <th className="p-4 font-semibold text-slate-600 dark:text-slate-300 text-right">{t('common.actions')}</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
                                {!currentList ? (
                                    Array.from({ length: 5 }).map((_: any, i: any) => (
                                        <tr key={i} className="animate-pulse">
                                            <td className="p-4"><Skeleton width={100} height={20} /></td>
                                            <td className="p-4"><Skeleton width={120} height={20} /></td>
                                            <td className="p-4"><Skeleton width={150} height={20} /></td>
                                            <td className="p-4"><Skeleton width={80} height={20} /></td>
                                            <td className="p-4"><Skeleton width={80} height={20} /></td>
                                            {activeTab === 'return' && isZatcaEnabled && <td className="p-4"><Skeleton width={70} height={20} /></td>}
                                            <td className="p-4"><Skeleton width={60} height={30} /></td>
                                        </tr>
                                    ))
                                ) : currentList.length === 0 ? (
                                    <tr>
                                        <td colSpan={tableColCount}>
                                            <EmptyState
                                                title={t('sales.no_records')}
                                                description={activeTab === 'order' ? t('sales.no_orders_desc', 'No orders found.') : t('sales.no_returns_desc', 'No returns found.')}
                                                icon={Receipt}
                                                actionLabel={activeTab === 'order' ? t('sales.new_order') : t('sales.create_return')}
                                                onAction={() => {
                                                    setIsModalOpen(true);
                                                }}
                                            />
                                        </td>
                                    </tr>
                                ) : (
                                    currentList.map((invoice: any, rowIndex: any) => (
                                        <tr key={invoice.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                                            <td
                                                {...getGridCellProps(rowIndex, 0)}
                                                className="p-4 text-slate-600 dark:text-slate-400 outline-none focus:bg-blue-50 dark:focus:bg-blue-900/20 focus:ring-inset focus:ring-2 focus:ring-blue-500 rounded-l-lg"
                                            >
                                                <div>{formatDate(invoice.createdAt)}</div>
                                                {invoice.dueDate && (
                                                    <div className="text-[11px] text-slate-400">
                                                        {t('pos.due_date')}: {formatDate(invoice.dueDate)}
                                                    </div>
                                                )}
                                            </td>
                                            <td {...getGridCellProps(rowIndex, 1)} className="p-4 font-medium dark:text-white outline-none focus:bg-blue-50 dark:focus:bg-blue-900/20 focus:ring-inset focus:ring-2 focus:ring-blue-500">{invoice.invoiceNumber || '-'}</td>
                                            <td {...getGridCellProps(rowIndex, 2)} className="p-4 text-slate-600 dark:text-slate-400 outline-none focus:bg-blue-50 dark:focus:bg-blue-900/20 focus:ring-inset focus:ring-2 focus:ring-blue-500">
                                                <div>{invoice.customerName || t('common.unknown', 'Unknown')}</div>
                                                {invoice.customerPhone && <div className="text-xs text-slate-400" dir="ltr">{invoice.customerPhone}</div>}
                                            </td>
                                            <td {...getGridCellProps(rowIndex, 3)} className="p-4 font-medium dark:text-white outline-none focus:bg-blue-50 dark:focus:bg-blue-900/20 focus:ring-inset focus:ring-2 focus:ring-blue-500">{formatCurrency(invoice.grandTotal)}</td>
                                            <td {...getGridCellProps(rowIndex, 4)} className="p-4 outline-none focus:bg-blue-50 dark:focus:bg-blue-900/20 focus:ring-inset focus:ring-2 focus:ring-blue-500">
                                                <span className={`px-2 py-1 rounded-full text-xs font-medium uppercase ${invoice.status === 'paid' || invoice.status === 'completed' ? 'bg-green-100 text-green-700' :
                                                    invoice.status === 'pending' ? 'bg-amber-100 text-amber-700' :
                                                        'bg-slate-100 text-slate-600'
                                                    }`}>
                                                    {invoice.status ? String(t(`common.${invoice.status}`, { defaultValue: String(invoice.status) })) : '-'}
                                                </span>
                                            </td>
                                            {activeTab === 'return' && isZatcaEnabled && (
                                                <td className="p-4">
                                                    {invoice.zatcaStatus === 'REPORTED' ? (
                                                        <span className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs font-semibold bg-green-50 text-green-700 border border-green-200 dark:bg-green-900/20 dark:text-green-400 dark:border-green-800">
                                                            <ShieldCheck size={12} /> Reported
                                                        </span>
                                                    ) : invoice.zatcaStatus === 'ERROR' ? (
                                                        <span 
                                                            className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs font-semibold bg-red-50 text-red-700 border border-red-200 dark:bg-red-900/20 dark:text-red-400 dark:border-red-800 cursor-help"
                                                            title={invoice.zatcaError || 'Validation Error'}
                                                        >
                                                            <ShieldAlert size={12} /> Error
                                                        </span>
                                                    ) : (
                                                        <span className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs font-semibold bg-slate-100 text-slate-500 border border-slate-200 dark:bg-slate-700 dark:text-slate-400 dark:border-slate-600">
                                                            <Clock size={12} /> {t('common.pending')}
                                                        </span>
                                                    )}
                                                </td>
                                            )}
                                            <td {...getGridCellProps(rowIndex, 5)} className="p-4 text-right flex justify-end gap-2 outline-none focus:bg-blue-50 dark:focus:bg-blue-900/20 focus:ring-inset focus:ring-2 focus:ring-blue-500 rounded-r-lg">
                                                <button
                                                    type="button"
                                                    onClick={() => setViewInvoice(invoice)}
                                                    className="p-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-lg transition-colors"
                                                    title={t('transactions.view_details')}
                                                >
                                                    <Eye size={18} />
                                                </button>
                                                {activeTab === 'order' && invoice.status === 'pending' && (
                                                    <button
                                                        type="button"
                                                        onClick={async () => {
                                                            try {
                                                                await db.transaction('rw', [db.invoices, db.items, db.customers], async () => {
                                                                    // Generate sequential invoice number
                                                                    const last = await db.invoices.orderBy('createdAt').last();
                                                                    let nextNum = 1;
                                                                    if (last && last.invoiceNumber) {
                                                                        const numStr = last.invoiceNumber.replace(/\D/g, '');
                                                                        const parsed = parseInt(numStr, 10);
                                                                        if (!isNaN(parsed)) nextNum = parsed + 1;
                                                                    }
                                                                    const convInvNumber = `${settings.invoicePrefix || 'INV-'}${nextNum.toString().padStart(3, '0')}`;

                                                                    // 1. Create New Invoice
                                                                    const newInvoice: Invoice = {
                                                                        ...invoice,
                                                                        ...createRecordMetadata(),
                                                                        branchId: activeBranchId || '',
                                                                        invoiceNumber: convInvNumber,
                                                                        type: 'invoice',
                                                                        status: 'pending',
                                                                        paymentStatus: 'pending',
                                                                        createdAt: new Date(),
                                                                        notes: `Converted from Order #${invoice.invoiceNumber}`
                                                                    };
                                                                    await db.invoices.add(newInvoice);

                                                                    // 2. Mark Order as Completed
                                                                    await db.invoices.update(invoice.id!, {
                                                                        status: 'completed',
                                                                        ...updateRecordMetadata()
                                                                    });

                                                                    // 3. Deduct Stock
                                                                    for (const item of invoice.items) {
                                                                        const dbItem = await db.items.get(item.itemId);
                                                                        if (dbItem) {
                                                                            await db.items.update(item.itemId, {
                                                                                stock: (dbItem.stock || 0) - item.quantity,
                                                                                ...updateRecordMetadata()
                                                                            });
                                                                        }
                                                                    }

                                                                    // 4. Update Customer Balance (Increase Debt)
                                                                    if (invoice.customerId) {
                                                                        const customer = await db.customers.get(invoice.customerId);
                                                                        if (customer) {
                                                                            await db.customers.update(invoice.customerId, {
                                                                                balance: (customer.balance || 0) + invoice.remainingAmount,
                                                                                ...updateRecordMetadata()
                                                                            });
                                                                        }
                                                                    }
                                                                });

                                                                addToast(t('sales.converted'), 'success');
                                                            } catch (e) {
                                                                console.error(e);
                                                                addToast(t('sales.conversion_failed'), 'error');
                                                            }
                                                        }}
                                                        className="p-2 text-green-600 hover:bg-green-50 dark:hover:bg-green-900/20 rounded-lg tooltip"
                                                        title={t('sales.convert_invoice')}
                                                    >
                                                        <RotateCcw size={18} className="rotate-180" />
                                                    </button>
                                                )}
                                                {activeTab === 'return' && isZatcaEnabled && invoice.zatcaStatus !== 'REPORTED' && (
                                                    <button
                                                        type="button"
                                                        disabled={isRetryingReturnZatca === invoice.id}
                                                        onClick={async () => {
                                                            if (!invoice.id) return;
                                                            setIsRetryingReturnZatca(invoice.id);
                                                            try {
                                                                const { signAndReportZatcaDocument } = await import('../services/zatcaXml');
                                                                const res = await signAndReportZatcaDocument(invoice);
                                                                if (res.status === 'REPORTED') {
                                                                    addToast('Return Credit Note (381) reported to ZATCA', 'success');
                                                                } else {
                                                                    addToast('ZATCA Credit Note reporting failed — check ZATCA error details', 'error');
                                                                }
                                                            } finally {
                                                                setIsRetryingReturnZatca(null);
                                                            }
                                                        }}
                                                        className="p-2 text-indigo-600 hover:bg-indigo-50 dark:hover:bg-indigo-900/20 rounded-lg transition-colors disabled:opacity-50"
                                                        title="Report / Retry ZATCA Credit Note (381)"
                                                    >
                                                        <RefreshCw size={18} />
                                                    </button>
                                                )}
                                                <button
                                                    type="button"
                                                    onClick={() => printInvoice(invoice)}
                                                    className="p-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-lg transition-colors"
                                                    title={t('common.print')}
                                                >
                                                    <Printer size={18} />
                                                </button>
                                                {settings.cafeMode && invoice.status === 'pending' && activeTab === 'order' && (
                                                    <button
                                                        type="button"
                                                        onClick={() => navigate('/pos', { state: { editInvoice: invoice } })}
                                                        className="p-2 text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-900/20 rounded-lg transition-colors"
                                                        title={t('pos.pay_and_edit', 'Proceed to Payment')}
                                                    >
                                                        <CreditCard size={18} />
                                                    </button>
                                                )}
                                                {(isAdmin || hasPermission('sales_delete')) && (
                                                    <button
                                                        type="button"
                                                        onClick={() => setRecordToDelete(invoice.id)}
                                                        className="p-2 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-900/20 rounded-lg transition-colors"
                                                        title={t('common.delete')}
                                                    >
                                                        <Trash2 size={18} />
                                                    </button>
                                                )}
                                            </td>
                                        </tr>
                                    ))
                                )}
                            </tbody>
                        </table>
                    </div>
                )}

                {activeTab === 'payment' && (
                    <div className="overflow-x-auto">
                        <div className="p-4 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-700 flex flex-wrap gap-4 items-end justify-between">
                            <div className="flex flex-wrap gap-4 items-end">
                                <div className="min-w-[200px]">
                                    <label className="block text-xs font-medium text-slate-500 mb-1">{t('common.search')}</label>
                                    <div className="relative">
                                        <Search className="absolute left-3 top-2.5 text-slate-400" size={16} />
                                        <input
                                            type="text"
                                            placeholder={t('sales.search_placeholder')}
                                            className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 dark:text-white"
                                            value={paymentSearchTerm}
                                            onChange={e => setPaymentSearchTerm(e.target.value)}
                                        />
                                    </div>
                                </div>
                                <div>
                                    <label className="block text-xs font-medium text-slate-500 mb-1">{t('sales.payment_method')}</label>
                                    <select
                                        className="p-2 text-sm rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 dark:text-white"
                                        value={paymentFilterMode}
                                        onChange={e => setPaymentFilterMode(e.target.value)}
                                    >
                                        <option value="all">{t('common.all', 'All Types')}</option>
                                        <option value="cash">{t('payment.cash', 'Cash')}</option>
                                        <option value="card">{t('payment.card', 'Card')}</option>
                                        <option value="upi">{t('payment.upi', 'UPI')}</option>
                                        <option value="bank_transfer">{t('payment.bank_transfer', 'Bank Transfer')}</option>
                                        <option value="split">{t('payment.split', 'Split')}</option>
                                        <option value="pay_later">{t('pos.pay_later', 'Pay Later')}</option>
                                    </select>
                                </div>
                                <div>
                                    <label className="block text-xs font-medium text-slate-500 mb-1">{t('common.date', 'Date Filter')}</label>
                                    <select
                                        className="p-2 text-sm rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 dark:text-white"
                                        value={paymentDateType}
                                        onChange={e => setPaymentDateType(e.target.value as any)}
                                    >
                                        <option value="all">{t('common.all_time', 'All Time')}</option>
                                        <option value="single">{t('sales.single_date', 'Single Date')}</option>
                                        <option value="range">{t('sales.date_range', 'Date Range')}</option>
                                    </select>
                                </div>
                                {paymentDateType !== 'all' && (
                                    <div>
                                        <label className="block text-xs font-medium text-slate-500 mb-1">{paymentDateType === 'range' ? t('sales.start_date', 'Start Date') : t('sales.date', 'Date')}</label>
                                        <input
                                            type="date"
                                            className="p-2 text-sm rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 dark:text-white"
                                            value={paymentStartDate}
                                            onChange={e => setPaymentStartDate(e.target.value)}
                                        />
                                    </div>
                                )}
                                {paymentDateType === 'range' && (
                                    <div>
                                        <label className="block text-xs font-medium text-slate-500 mb-1">{t('sales.end_date', 'End Date')}</label>
                                        <input
                                            type="date"
                                            className="p-2 text-sm rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 dark:text-white"
                                            value={paymentEndDate}
                                            onChange={e => setPaymentEndDate(e.target.value)}
                                        />
                                    </div>
                                )}
                            </div>
                            <div className="flex gap-2">
                                <button
                                    type="button"
                                    onClick={printPaymentReport}
                                    className="px-4 py-2 bg-slate-100 text-slate-700 dark:bg-slate-700 dark:text-slate-200 rounded-lg flex items-center gap-2 hover:bg-slate-200 dark:hover:bg-slate-600 font-medium transition-colors"
                                    title={t('sales.print_report', 'Print Report')}
                                >
                                    <Printer size={18} /> {t('sales.print_report', 'Print Report')}
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setIsPaymentModalOpen(true)}
                                    className="px-4 py-2 bg-green-600 text-white rounded-lg flex items-center gap-2 hover:bg-green-700 font-medium transition-colors"
                                >
                                    <Plus size={18} /> {t('sales.record_payment')}
                                </button>
                            </div>
                        </div>

                        {/* Summary Bar */}
                        <div className="px-4 py-3 bg-white dark:bg-slate-800 border-b border-slate-100 dark:border-slate-700 flex gap-6 overflow-x-auto">
                            <div className="flex flex-col">
                                <span className="text-xs text-slate-500 uppercase font-bold tracking-wider">{t('sales.total_amount', 'Total Amount')}</span>
                                <span className="text-lg font-bold text-slate-800 dark:text-white">{formatCurrency(paymentTotals.total)}</span>
                            </div>
                            {Object.entries(paymentTotals.byMethod).map(([method, amount]) => (
                                <div key={method} className="flex flex-col border-l border-slate-200 dark:border-slate-700 pl-6">
                                    <span className="text-xs text-slate-500 uppercase font-bold tracking-wider">{String(t(`payment.${method}`, { defaultValue: String(method) }))}</span>
                                    <span className="text-lg font-semibold text-slate-700 dark:text-slate-300">{formatCurrency(amount as number)}</span>
                                </div>
                            ))}
                        </div>

                        <table className="w-full text-left">
                            <thead className="bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-700">
                                <tr>
                                    <th className="p-4 font-semibold text-slate-600 dark:text-slate-300">{t('sales.date')}</th>
                                    <th className="p-4 font-semibold text-slate-600 dark:text-slate-300">{t('sales.customer')}</th>
                                    <th className="p-4 font-semibold text-slate-600 dark:text-slate-300">{t('sales.amount')}</th>
                                    <th className="p-4 font-semibold text-slate-600 dark:text-slate-300">{t('sales.method')}</th>
                                    <th className="p-4 font-semibold text-slate-600 dark:text-slate-300">{t('sales.reference')}</th>
                                    <th className="p-4 font-semibold text-slate-600 dark:text-slate-300 text-right">{t('common.actions')}</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
                                {!filteredPayments ? (
                                    Array.from({ length: 5 }).map((_: any, i: any) => (
                                        <tr key={i} className="animate-pulse">
                                            <td className="p-4"><Skeleton width={80} height={20} /></td>
                                            <td className="p-4"><Skeleton width={150} height={20} /></td>
                                            <td className="p-4"><Skeleton width={80} height={20} /></td>
                                            <td className="p-4"><Skeleton width={80} height={20} /></td>
                                            <td className="p-4"><Skeleton width={100} height={20} /></td>
                                            <td className="p-4"><Skeleton width={50} height={20} /></td>
                                        </tr>
                                    ))
                                ) : filteredPayments.length === 0 ? (
                                    <tr>
                                        <td colSpan={6}>
                                            <EmptyState
                                                title={t('sales.no_payments')}
                                                description={t('sales.no_payments_desc', 'No payments recorded yet.')}
                                                icon={CreditCard}
                                                actionLabel={t('sales.record_payment')}
                                                onAction={() => setIsPaymentModalOpen(true)}
                                            />
                                        </td>
                                    </tr>
                                ) : (
                                    filteredPayments.map((payment: any) => {
                                        const customer = customers?.find(c => c.id === payment.customerId);
                                        const custName = customer?.name || t('common.unknown', 'Unknown');
                                        return (
                                            <tr key={payment.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                                                <td className="p-4 text-slate-600 dark:text-slate-400">{formatDate(payment.date)}</td>
                                                <td className="p-4 font-medium dark:text-white">{custName}</td>
                                                <td className="p-4 font-medium text-green-600">+{formatCurrency(payment.amount)}</td>
                                                <td className="p-4 text-slate-600 dark:text-slate-400 capitalize">
                                                    <span className="px-2 py-1 bg-slate-100 dark:bg-slate-800 rounded-md text-xs font-semibold">{String(t(`payment.${payment.paymentMode}`, { defaultValue: String(payment.paymentMode) }))}</span>
                                                </td>
                                                <td className="p-4 text-slate-500 text-sm">
                                                    <div>{payment.reference || '-'}</div>
                                                    {payment.note && <div className="text-xs text-slate-400 mt-0.5">{payment.note}</div>}
                                                </td>
                                                <td className="p-4 text-right">
                                                    <button
                                                        type="button"
                                                        onClick={() => printPaymentReceipt(payment, custName)}
                                                        className="p-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 transition-colors tooltip"
                                                        title={t('sales.print_receipt', 'Print Receipt')}
                                                    >
                                                        <Printer size={18} />
                                                    </button>
                                                </td>
                                            </tr>
                                        );
                                    })
                                )}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>

            {/* Payment Modal */}
            <Modal
                isOpen={isPaymentModalOpen}
                onClose={() => setIsPaymentModalOpen(false)}
                title={t('sales.record_payment')}
                maxWidth="md"
            >
                <div className="p-6 space-y-4">
                    <div>
                        <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">{t('sales.customer')} *</label>
                        <select
                            className="w-full p-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-transparent dark:text-white"
                            value={paymentCustomerId || ''}
                            onChange={e => setPaymentCustomerId(e.target.value)}
                        >
                            <option value="">{t('sales.select_customer')}</option>
                            {customers?.map((c: any) => (
                                <option key={c.id} value={c.id}>
                                    {c.name} ({formatCurrency(c.balance || 0)})
                                </option>
                            ))}
                        </select>
                        {selectedPaymentCustomer && (
                            <div className="mt-1.5 flex justify-between items-center text-xs px-2.5 py-1.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                                <span>{t('customers.current_balance')}:</span>
                                <span className={`font-bold ${(selectedPaymentCustomer.balance || 0) > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-green-600 dark:text-green-400'}`}>
                                    {formatCurrency(selectedPaymentCustomer.balance || 0)}
                                </span>
                            </div>
                        )}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                            <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">{t('sales.amount')} *</label>
                            <div className="relative">
                                <span className="absolute left-3 top-2 text-slate-400">{settings.currency}</span>
                                <input
                                    type="number"
                                    step="0.01"
                                    className="w-full pl-8 p-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-transparent dark:text-white"
                                    value={paymentAmount}
                                    onChange={e => setPaymentAmount(e.target.value)}
                                />
                            </div>
                        </div>
                        <div>
                            <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">{t('sales.date')}</label>
                            <input
                                type="date"
                                className="w-full p-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-transparent dark:text-white"
                                value={paymentDate}
                                onChange={e => setPaymentDate(e.target.value)}
                            />
                        </div>
                    </div>
                    <div>
                        <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">{t('sales.payment_method')}</label>
                        <select
                            className="w-full p-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-transparent dark:text-white"
                            value={paymentMethod}
                            onChange={e => setPaymentMethod(e.target.value as any)}
                        >
                            <option value="cash">{t('payment.cash', 'Cash')}</option>
                            <option value="card">{t('payment.card', 'Card')}</option>
                            <option value="upi">{t('payment.upi', 'UPI')}</option>
                            <option value="bank_transfer">{t('payment.bank_transfer', 'Bank Transfer')}</option>
                        </select>
                    </div>
                    <div>
                        <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">{t('sales.reference')} ({t('common.optional', 'Optional')})</label>
                        <input
                            type="text"
                            className="w-full p-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-transparent dark:text-white"
                            placeholder={t('sales.reference_placeholder')}
                            value={paymentReference}
                            onChange={e => setPaymentReference(e.target.value)}
                        />
                    </div>
                    <div>
                        <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">{t('customers.note_optional')}</label>
                        <textarea
                            className="w-full p-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-transparent dark:text-white text-sm h-16 resize-none"
                            placeholder={t('customers.placeholder_note')}
                            value={paymentNote}
                            onChange={e => setPaymentNote(e.target.value)}
                        />
                    </div>

                    <div className="pt-4 flex justify-end gap-3">
                        <button
                            type="button"
                            onClick={() => setIsPaymentModalOpen(false)}
                            className="px-4 py-2 text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-700 rounded-lg"
                        >
                            {t('common.cancel')}
                        </button>
                        <button
                            type="button"
                            onClick={async () => {
                                if (!paymentCustomerId || !paymentAmount) {
                                    addToast(t('sales.select_cust_amount_error'), 'error');
                                    return;
                                }
                                try {
                                    const amount = parseFloat(paymentAmount);
                                    await db.transaction('rw', [db.customerPayments, db.customers], async () => {
                                        // 1. Save Payment
                                        await db.customerPayments.add({
                                            ...createRecordMetadata(),
                                            branchId: activeBranchId || '',
                                            customerId: paymentCustomerId,
                                            amount: amount,
                                            date: paymentDate ? new Date(paymentDate) : new Date(),
                                            paymentMode: paymentMethod,
                                            reference: paymentReference,
                                            note: paymentNote || undefined
                                        });

                                        // 2. Update Customer Balance (Reduction in Debt)
                                        const customer = await db.customers.get(paymentCustomerId);
                                        if (customer) {
                                            await db.customers.update(paymentCustomerId, {
                                                balance: (customer.balance || 0) - amount,
                                                ...updateRecordMetadata()
                                            });
                                        }
                                    });

                                    addToast(t('sales.payment_recorded'), 'success');
                                    setIsPaymentModalOpen(false);
                                    setPaymentAmount('');
                                    setPaymentCustomerId(undefined);
                                    setPaymentReference('');
                                    setPaymentNote('');
                                    setPaymentDate(new Date().toISOString().split('T')[0]);
                                } catch (e) {
                                    console.error(e);
                                    addToast(t('sales.error_payment'), 'error');
                                }
                            }}
                            className="px-6 py-2 bg-green-600 text-white rounded-lg hover:bg-green-700"
                        >
                            {t('sales.save_payment')}
                        </button>
                    </div>
                </div>
            </Modal>

            {/* Create/Edit Modal (Order/Return) */}
            <Modal
                isOpen={isModalOpen}
                onClose={() => setIsModalOpen(false)}
                title={activeTab === 'order' ? t('sales.new_order') : t('sales.new_return')}
                maxWidth="5xl"
                className="h-[90vh]"
            >
                <div className="flex-1 overflow-hidden flex h-full">
                    {/* Left: Item Selector */}
                    <div className="w-1/3 border-r border-slate-200 dark:border-slate-700 p-4 flex flex-col gap-4 bg-slate-50 dark:bg-slate-800/50">
                        <h3 className="font-semibold text-slate-700 dark:text-slate-200">{t('sales.select_items')}</h3>
                        <div className="flex gap-2">
                            <div className="relative flex-1">
                                <Search className="absolute left-3 top-2.5 text-slate-400" size={18} />
                                <input
                                    type="text"
                                    placeholder={t('common.search')}
                                    className="w-full pl-9 p-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 dark:text-white"
                                    value={searchTerm}
                                    onChange={e => setSearchTerm(e.target.value)}
                                />
                            </div>
                            <button
                                type="button"
                                onClick={() => setIsAddItemOpen(true)}
                                className="px-3 py-2 bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400 rounded-lg hover:bg-blue-200 transition-colors flex items-center gap-1 shrink-0 text-sm font-medium"
                                title={t('sales.add_new_item_tooltip', 'Add New Item to Inventory')}
                            >
                                <Plus size={16} /> {t('sales.new_item')}
                            </button>
                        </div>
                        <div
                            ref={scrollContainerRef}
                            onScroll={handleScroll}
                            className="flex-1 overflow-y-auto space-y-2"
                        >
                            {visibleItems?.map((item: any) => (
                                <button
                                    type="button"
                                    key={item.id}
                                    onClick={() => addToOrder(item)}
                                    className="w-full text-left p-3 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-blue-500 transition-colors"
                                >
                                    <div className="flex justify-between">
                                        <span className="font-medium dark:text-white">{item.name}</span>
                                        <span className="text-xs bg-slate-100 dark:bg-slate-700 px-2 py-0.5 rounded text-slate-600 dark:text-slate-300">
                                            {t('sales.stock')}: {item.stock}
                                        </span>
                                    </div>
                                    <div className="text-xs text-slate-500 mt-1">{t('sales.price')}: {formatCurrency(item.salePrice)}</div>
                                </button>
                            ))}
                        </div>
                    </div>

                    {/* Right: Form & Details */}
                    <div className="w-2/3 flex flex-col h-full">
                        <div className="flex-1 overflow-y-auto p-6 space-y-6">
                            {/* Customer & Date */}
                            <div className="grid grid-cols-2 gap-4">
                                <div className="space-y-2">
                                    <label className="block text-xs font-medium text-slate-500">{t('sales.customer_name')} *</label>
                                    <select
                                        className="w-full p-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-transparent dark:text-white"
                                        value={customerId || ''}
                                        onChange={e => {
                                            const id = e.target.value;
                                            const c = customers?.find(cus => cus.id === id);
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
                                        className="w-full p-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-transparent dark:text-white text-sm"
                                        value={customerName}
                                        onChange={e => {
                                            setCustomerName(e.target.value);
                                            setCustomerId(undefined);
                                        }}
                                        placeholder={t('sales.custom_name_placeholder')}
                                    />
                                    <input
                                        type="tel"
                                        className="w-full p-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-transparent dark:text-white text-sm"
                                        value={customerPhone}
                                        onChange={e => setCustomerPhone(e.target.value)}
                                        placeholder={`${t('customers.phone')} (${t('common.optional', 'Optional')})`}
                                    />
                                </div>
                                <div className="space-y-3">
                                    <div>
                                        <label className="block text-xs font-medium text-slate-500 mb-1">{t('sales.date')}</label>
                                        <input
                                            type="date"
                                            className="w-full p-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-transparent dark:text-white"
                                            value={orderDate}
                                            onChange={e => setOrderDate(e.target.value)}
                                        />
                                    </div>
                                    {activeTab === 'order' && (
                                        <div>
                                            <label className="block text-xs font-medium text-slate-500 mb-1">
                                                {t('pos.due_date')} ({t('common.optional', 'Optional')})
                                            </label>
                                            <input
                                                type="date"
                                                className="w-full p-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-transparent dark:text-white"
                                                value={dueDate}
                                                onChange={e => setDueDate(e.target.value)}
                                            />
                                        </div>
                                    )}
                                </div>
                            </div>

                            {/* Items List */}
                            <div className="space-y-3">
                                <h3 className="font-semibold text-sm text-slate-500 uppercase tracking-wider">{t('sales.items_count')} ({items.length})</h3>
                                <div className="border rounded-lg divide-y dark:border-slate-700 dark:divide-slate-700">
                                    {items.map((item: any, idx: number) => {
                                        const lineTotal = computedFinancials.lineResults[idx]?.total ?? item.total;
                                        return (
                                            <div key={item.itemId} className="flex items-center gap-3 p-3 bg-white dark:bg-slate-800">
                                                <div className="flex-1">
                                                    <p className="font-medium dark:text-white text-sm">{item.name}</p>
                                                    {settings.applyTax && (item.taxRate || 0) > 0 && (
                                                        <p className="text-[11px] text-slate-400">
                                                            {t('pos.tax')}: {item.taxRate}% ({item.taxType === 'inclusive' ? t('pos.tax_incl') : t('pos.tax_excl')})
                                                        </p>
                                                    )}
                                                </div>
                                                <div className="w-20">
                                                    <input
                                                        type="number"
                                                        min={1}
                                                        className="w-full p-1 text-sm bg-slate-50 dark:bg-slate-900 border rounded text-center dark:text-white"
                                                        value={item.quantity}
                                                        onChange={e => updateItem(item.itemId, 'quantity', parseFloat(e.target.value) || 1)}
                                                        placeholder={t('sales.qty')}
                                                    />
                                                </div>
                                                <div className="w-24">
                                                    <input
                                                        type="number"
                                                        className="w-full p-1 text-sm bg-slate-50 dark:bg-slate-900 border rounded text-right dark:text-white"
                                                        value={item.price}
                                                        onChange={e => updateItem(item.itemId, 'price', parseFloat(e.target.value) || 0)}
                                                        placeholder={t('sales.price')}
                                                    />
                                                </div>
                                                <div className="w-24 text-right font-medium dark:text-white text-sm">
                                                    {formatCurrency(lineTotal)}
                                                </div>
                                                <button
                                                    type="button"
                                                    onClick={() => removeItem(item.itemId)}
                                                    className="text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20 p-1 rounded"
                                                >
                                                    <Trash2 size={16} />
                                                </button>
                                            </div>
                                        );
                                    })}
                                    {items.length === 0 && (
                                        <div className="p-4 md:p-8 text-center text-slate-400 text-sm">
                                            {t('sales.no_items_selected_msg')}
                                        </div>
                                    )}
                                </div>
                            </div>

                            {/* Summary */}
                            <div className="bg-slate-50 dark:bg-slate-900 p-4 rounded-lg space-y-2">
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
                                    <div className="w-28">
                                        <input
                                            type="number"
                                            min="0"
                                            step="0.01"
                                            placeholder="0.00"
                                            className="w-full px-2 py-1 text-right text-sm rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 dark:text-white"
                                            value={discount}
                                            onChange={e => setDiscount(e.target.value)}
                                        />
                                    </div>
                                </div>
                                <div className="flex justify-between text-lg font-bold dark:text-white pt-2 border-t border-slate-200 dark:border-slate-700">
                                    <span>{t('sales.total_amount')}</span>
                                    <span>{formatCurrency(computedFinancials.docTotals.grandTotal)}</span>
                                </div>
                            </div>

                            {/* Notes */}
                            <div>
                                <label className="block text-xs font-medium text-slate-500 mb-1">{t('sales.notes')}</label>
                                <textarea
                                    className="w-full p-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-transparent dark:text-white h-20"
                                    value={notes}
                                    onChange={e => setNotes(e.target.value)}
                                    placeholder={t('sales.notes_placeholder')}
                                />
                            </div>
                        </div>

                        {/* Footer Actions */}
                        <div className="p-4 border-t border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 flex justify-end gap-3">
                            <button
                                type="button"
                                onClick={() => setIsModalOpen(false)}
                                className="px-4 py-2 text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-700 rounded-lg"
                            >
                                {t('common.cancel')}
                            </button>
                            <button
                                type="button"
                                onClick={handleSave}
                                className="px-6 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 flex items-center gap-2"
                            >
                                <Save size={18} />
                                {activeTab === 'order' ? t('sales.save_order') : t('sales.save_return')}
                            </button>
                        </div>
                    </div>
                </div>
            </Modal>

            <InvoiceDetailsModal
                isOpen={!!viewInvoice}
                onClose={() => setViewInvoice(null)}
                invoice={viewInvoice}
            />

            <ConfirmationModal
                isOpen={!!recordToDelete}
                onClose={() => setRecordToDelete(null)}
                onConfirm={handleConfirmDeleteRecord}
                title={t('common.delete_confirm_title')}
                message={t('transactions.delete_confirm', 'Are you sure you want to delete this record?')}
                confirmText={t('common.delete')}
                variant="danger"
                isLoading={isDeleting}
            />

            <QuickPaymentModal isOpen={isQuickPayModalOpen} onClose={() => setIsQuickPayModalOpen(false)} />
        </div>
    );
};

export default Sales;
