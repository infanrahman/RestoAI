import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { db, createRecordMetadata, softDeleteMetadata, type Invoice } from '../../services/db';
import { calculateLineItem, calculateDocumentTotals } from '../../utils/financials';

import type { Item, Customer, InvoiceItem, HeldBill } from '../../services/db';
import type { RestaurantTable } from '../../contexts/SettingsContext';
import { useLiveQuery } from 'dexie-react-hooks';
import { Search, ShoppingCart, User, CreditCard, ShieldOff, LayoutGrid, Archive, ArrowLeft, ArrowRight, UserPlus, XCircle, X, Sparkles, Plus, Minus, Trash2, FileText, PauseCircle, PlayCircle, ScanBarcode, UtensilsCrossed, SendHorizontal, Store, ChevronDown, ChevronRight, Tag, Percent, MoreVertical, MoreHorizontal, RotateCcw, ClipboardList, ShoppingBag, Bike, Menu, Calculator, Printer, RefreshCw, Settings, Ticket, StickyNote, ChefHat, Users, Banknote, PackageOpen } from 'lucide-react';
import CheckoutModal from './CheckoutModal';
import ShiftModal from './ShiftModal';
import ItemCard from '../../components/POS/ItemCard';
import CompactItemCard from '../../components/POS/CompactItemCard';
import CartItem from './components/CartItem';
import TableSelectionScreen from './TableSelectionScreen';
import NotificationBell from '../../components/UI/NotificationBell';
import { generateInvoicePDF, generateKitchenTicketPDF } from '../../services/invoiceGenerator';
import { lineNeedsKitchen, resolveItemNeedsKitchen, withResolvedKitchenFlags } from '../../services/kitchenRouting';
import { requestDeviceInvoicePcPrint } from '../../services/deviceOrderService';
import { useSettings } from '../../contexts/SettingsContext';
import { useMode } from '../../contexts/ModeContext';
import { SyncEngine } from '../../services/syncEngine';
import { useKeyboard } from '../../contexts/KeyboardContext';
import { scaleService } from '../../services/scaleService';
import { shiftService } from '../../services/shiftService';
import { applyRecipeBomDeductionForSale } from '../../services/recipeService';
import { useNotification } from '../../contexts/NotificationContext';
import { useAuth } from '../../contexts/AuthContext';
import CustomerForm from '../Customers/CustomerForm';
import Modal from '../../components/UI/Modal';
import clsx from 'clsx';
import { Capacitor } from '@capacitor/core';
import { BarcodeScanner } from '@capacitor-mlkit/barcode-scanning';

// Lets a horizontal bar slide with the mouse wheel and with a mouse drag.
// Touch screens keep their native swipe.
const useHorizontalSlider = () => {
 const drag = useRef({ active: false, moved: false, startX: 0, startLeft: 0 });
 return useMemo(() => ({
   onWheel: (e: React.WheelEvent<HTMLDivElement>) => {
     const el = e.currentTarget;
     if (el.scrollWidth <= el.clientWidth) return;
     const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
     e.preventDefault();
     el.scrollLeft += delta;
   },
   onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => {
     if (e.pointerType !== 'mouse' || e.button !== 0) return;
     const el = e.currentTarget;
     if (el.scrollWidth <= el.clientWidth) return;
     drag.current = { active: true, moved: false, startX: e.clientX, startLeft: el.scrollLeft };
   },
   onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => {
     const state = drag.current;
     if (!state.active) return;
     const dx = e.clientX - state.startX;
     if (!state.moved && Math.abs(dx) < 6) return;
     state.moved = true;
     e.currentTarget.scrollLeft = state.startLeft - dx;
   },
   onPointerUp: () => {
     drag.current.active = false;
   },
   onPointerLeave: () => {
     drag.current.active = false;
   },
   onPointerCancel: () => {
     drag.current.active = false;
   },
   onClickCapture: (e: React.MouseEvent<HTMLDivElement>) => {
     if (!drag.current.moved) return;
     e.preventDefault();
     e.stopPropagation();
     drag.current.moved = false;
   },
 }), []);
};

// Persistent storage to survive React StrictMode remounts for the same navigation transition
let pendingTransitionState: { editInvoice?: Invoice; hidePayLater?: boolean; autoCheckout?: boolean } | null = null;
let lastCapturedTime: number = 0;

function readPendingTransitionState(location: { state: unknown }): { editInvoice?: Invoice; hidePayLater?: boolean; autoCheckout?: boolean } | null {
 const currentState = location.state as { editInvoice?: Invoice; hidePayLater?: boolean; autoCheckout?: boolean } | null;
 if (currentState?.editInvoice) {
  pendingTransitionState = currentState;
  lastCapturedTime = new Date().getTime();
  return currentState;
 }
 const now = new Date().getTime();
 if (pendingTransitionState && (now - lastCapturedTime < 2000)) return pendingTransitionState;
 return null;
}

const PosTerminal: React.FC = () => {
 const { formatCurrency, settings, updateSettings } = useSettings();
 const { appMode } = useMode();
 const isWaiterMode = appMode === 'waiter';
 const { addToast } = useNotification();
 const { registerShortcut, unregisterShortcut } = useKeyboard();
 const { hasPermission, activeBranchId, activeBranch, user } = useAuth();
 const { t } = useTranslation();
 const location = useLocation();
 const navigate = useNavigate();

 // --- State & Refs ---
 const [search, setSearch] = useState('');
 const [debouncedSearch, setDebouncedSearch] = useState('');
 
 useEffect(() => {
 const handler = setTimeout(() => setDebouncedSearch(search), 300);
 return () => clearTimeout(handler);
 }, [search]);

 const [showCustomerSearch, setShowCustomerSearch] = useState(false);
 const [customerSearchTerm, setCustomerSearchTerm] = useState('');
 const [debouncedCustomerSearchTerm, setDebouncedCustomerSearchTerm] = useState('');

 useEffect(() => {
 const handler = setTimeout(() => setDebouncedCustomerSearchTerm(customerSearchTerm), 300);
 return () => clearTimeout(handler);
 }, [customerSearchTerm]);
 const [isCheckoutOpen, setIsCheckoutOpen] = useState(false);
 const [isMobileCartOpen, setIsMobileCartOpen] = useState(false);
  const [isHeldBillsOpen, setIsHeldBillsOpen] = useState(false);
  const [isHoldPromptOpen, setIsHoldPromptOpen] = useState(false);
  const [holdName, setHoldName] = useState('');
  const [activeTableName, setActiveTableName] = useState<string | undefined>(undefined);
  // Order Taking Mode: null = no table selected yet (show table picker); undefined = skip table
  const [selectedTable, setSelectedTable] = useState<RestaurantTable | null | undefined>(
    isWaiterMode ? null : undefined
  );

  useEffect(() => {
    const st = location.state as { pickTableAt?: number } | null;
    if (st?.pickTableAt && !window.electron) return;
    const timer = setTimeout(() => setSelectedTable(isWaiterMode ? null : undefined), 0);
    return () => clearTimeout(timer);
  }, [isWaiterMode]);

  // Device: the hamburger "Take Order" link opens the table picker first
  useEffect(() => {
    const st = location.state as { pickTableAt?: number } | null;
    if (st?.pickTableAt && !window.electron) {
      setSelectedTable(null);
    }
  }, [location.state]);
  
  const [serialPromptIndex, setSerialPromptIndex] = useState<number | null>(null);
  const [serialPromptValue, setSerialPromptValue] = useState('');

  const heldBills = useLiveQuery(async () => {
   if (!activeBranchId) return [];
   const bills = await db.heldBills.where('branchId').equals(activeBranchId).reverse().sortBy('createdAt');
   return bills.filter(b => !b.deletedAt);
 }, [activeBranchId]) || [];
 const [kitchenNote, setKitchenNote] = useState('');
 const [orderType, setOrderType] = useState<'dine_in' | 'parcel' | 'pickup' | 'delivery' | 'room_service'>('dine_in');
 const [isCustomerFormOpen, setIsCustomerFormOpen] = useState(false);
 const [activeShift, setActiveShift] = useState<any>(null);
 const [isShiftModalOpen, setIsShiftModalOpen] = useState(false);
 const [shiftMode, setShiftMode] = useState<'open' | 'close'>('open');
 const [visibleItemsCount, setVisibleItemsCount] = useState(50);
 const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(null);
 const [discountValue, setDiscountValue] = useState<number>(0);
 const [discountType, setDiscountType] = useState<'percentage' | 'fixed'>('percentage');
 const [isDiscountModalOpen, setIsDiscountModalOpen] = useState(false);
 const [checkoutPaymentMode, setCheckoutPaymentMode] = useState<'cash' | 'card' | 'upi' | 'credit' | 'split' | 'pay_later'>('cash');
 const [isMoreMenuOpen, setIsMoreMenuOpen] = useState(false);
 const [isNoteModalOpen, setIsNoteModalOpen] = useState(false);
 const [isCalculatorOpen, setIsCalculatorOpen] = useState(false);
 const [calcDisplay, setCalcDisplay] = useState('0');
 const [calcPrev, setCalcPrev] = useState<string | null>(null);
 const [calcOp, setCalcOp] = useState<string | null>(null);
 const [calcNewNum, setCalcNewNum] = useState(true);
 const [couponCode, setCouponCode] = useState('');
 const [refreshKey, setRefreshKey] = useState(0);
 const [isTableModalOpen, setIsTableModalOpen] = useState(false);
 const [newQuickTableName, setNewQuickTableName] = useState('');
 const [customizingItem, setCustomizingItem] = useState<{ item?: Item; cartIndex?: number } | null>(null);
 const [customVariant, setCustomVariant] = useState<string>('');
 const [customVariantPrice, setCustomVariantPrice] = useState<number>(0);
 const [customModifiers, setCustomModifiers] = useState<{ name: string; price: number }[]>([]);
 const [customItemNote, setCustomItemNote] = useState<string>('');
 const [isReturnModalOpen, setIsReturnModalOpen] = useState(false);
 const [returnSearchQuery, setReturnSearchQuery] = useState('');
 const [selectedReturnInvoice, setSelectedReturnInvoice] = useState<Invoice | null>(null);
 const [returnItemsState, setReturnItemsState] = useState<Array<InvoiceItem & { returnQty: number; maxQty: number; selected: boolean }>>([]);
 const [returnReason, setReturnReason] = useState('');
 const [isProcessingReturn, setIsProcessingReturn] = useState(false);

 // Multi-Tab Parallel Carts State
 interface CartSession {
   id: string;
   label: string;
   cart: InvoiceItem[];
   customer: Customer;
   orderType: 'dine_in' | 'parcel' | 'pickup' | 'delivery' | 'room_service';
   kitchenNote: string;
   discountValue: number;
   discountType: 'percentage' | 'fixed';
   activeTableName?: string;
 }
 const defaultWalkInCustomer: Customer = {
   name: 'Walk-in Customer', phone: '', id: '0', totalSpent: 0, balance: 0, vatNumber: '', branchId: '', updatedAt: new Date()
 };
 const [cartTabs, setCartTabs] = useState<CartSession[]>([
   { id: 'tab-1', label: '#1', cart: [], customer: defaultWalkInCustomer, orderType: 'dine_in', kitchenNote: '', discountValue: 0, discountType: 'percentage' }
 ]);
 const [activeTabId, setActiveTabId] = useState<string>('tab-1');

 // Touch Numpad Modal State for Quantity / Price
 const [numpadTarget, setNumpadTarget] = useState<{ index: number; mode: 'quantity' | 'price'; value: string; itemName: string } | null>(null);
 const [isQuickCashProcessing, setIsQuickCashProcessing] = useState(false);
 // Quantities already sent to the kitchen for the current cart ('all' = whole order already sent)
 const [sessionSent, setSessionSent] = useState<Record<string, number> | 'all' | null>(null);

 // Loyalty Points & Promo Coupon Creator State
 const [redeemedLoyaltyPoints, setRedeemedLoyaltyPoints] = useState<number>(0);
 const [newPromoCode, setNewPromoCode] = useState('');
 const [newPromoType, setNewPromoType] = useState<'percentage' | 'fixed'>('percentage');
 const [newPromoValue, setNewPromoValue] = useState<string>('');
 const [showPromoCreator, setShowPromoCreator] = useState(false);

 // Live Shift Summary (X-Report) Modal State
 const [isShiftSummaryOpen, setIsShiftSummaryOpen] = useState(false);

 const activeShiftIdRef = useRef<string | undefined>(undefined);
 const itemsContainerRef = useRef<HTMLDivElement>(null);
 const categoriesScrollRef = useRef<HTMLDivElement>(null);
 const barcodeBuffer = useRef<string>('');
 const lastKeyTime = useRef<number>(0);
 const searchInputRef = useRef<HTMLInputElement>(null);
 const isScanningRef = useRef<boolean>(false);
   const [canScrollCategoriesLeft, setCanScrollCategoriesLeft] = useState(false);
  const [canScrollCategoriesRight, setCanScrollCategoriesRight] = useState(false);
  const categorySlider = useHorizontalSlider();
  const actionBarSlider = useHorizontalSlider();
  const cartTabsSlider = useHorizontalSlider();

 // --- Handwriting logic: StrictMode Resilient ---
 const initState = useMemo(() => readPendingTransitionState(location), [location]);

 const initInvoice = initState?.editInvoice || null;
 const [editingInvoice, setEditingInvoice] = useState<Invoice | null>(initInvoice);

 // --- Cart & Customer State ---
 const [cart, setCart] = useState<InvoiceItem[]>([]);
 const [customer, setCustomer] = useState<Customer>({ 
 name: 'Walk-in Customer', phone: '', id: '0', totalSpent: 0, balance: 0, vatNumber: '', branchId: '', updatedAt: new Date() 
 });

 const GLOBAL_TAX_RATE = settings.taxRate ?? 15;

 // --- Queries ---
 const items = useLiveQuery(async () => {
 let collection;
 if (selectedCategoryId !== null) {
 collection = db.items.where('categoryId').equals(selectedCategoryId);
 } else if (activeBranch && !activeBranch.isMaster) {
 collection = db.items.where('branchId').equals(activeBranchId);
 } else {
 collection = db.items.toCollection();
 }

 const results = await collection.filter((i: any) => {
 if (i.deletedAt) return false;
 // Ensure branch filtering is applied when searching by category
 if (selectedCategoryId !== null && activeBranch && !activeBranch.isMaster) {
 if (i.branchId !== activeBranchId) return false;
 }
 if (debouncedSearch) {
 const lower = debouncedSearch.toLowerCase();
   return (i.name || '').toLowerCase().includes(lower) || (i.barcode && i.barcode.includes(lower)) || (i.arabicName || '').toLowerCase().includes(lower);
 }
 return true;
 }).toArray();
 // Keep all matching items so newly added menu items are reachable by scrolling.
 return results;
 }, [activeBranchId, activeBranch?.isMaster, debouncedSearch, settings.cafeMode, selectedCategoryId, refreshKey]);

 // Total menu items (no search or category filter) to tell an empty menu from an empty filter result
 const totalMenuItems = useLiveQuery(async () => {
 let collection;
 if (activeBranch && !activeBranch.isMaster) {
 collection = db.items.where('branchId').equals(activeBranchId);
 } else {
 collection = db.items.toCollection();
 }
 return collection.filter((i: any) => !i.deletedAt).count();
 }, [activeBranchId, activeBranch?.isMaster, refreshKey]);

 const customers = useLiveQuery(async () => {
 const collection = activeBranch?.isMaster ? db.customers.toCollection() : db.customers.where('branchId').equals(activeBranchId);
 return collection.filter((c: any) => {
 if (c.deletedAt) return false;
 if (debouncedCustomerSearchTerm) {
 const lower = debouncedCustomerSearchTerm.toLowerCase();
 return (c.name || '').toLowerCase().includes(lower) || (c.phone && c.phone.includes(lower));
 }
 return true;
 }).limit(50).toArray();
 }, [activeBranchId, activeBranch?.isMaster, debouncedCustomerSearchTerm]);

 const categories = useLiveQuery(() => activeBranch?.isMaster ? db.categories.filter((cat: any) => !cat.deletedAt).toArray() : db.categories.where('branchId').equals(activeBranchId).filter((cat: any) => !cat.deletedAt).toArray(), [activeBranchId, activeBranch?.isMaster]);

 const recentInvoicesForReturn = useLiveQuery(async () => {
   if (!isReturnModalOpen) return [];
   const q = returnSearchQuery.trim().toLowerCase();
   const all = await db.invoices
     .orderBy('createdAt')
     .reverse()
     .filter((inv: any) => !inv.deletedAt && (inv.type === 'invoice' || !inv.type))
     .limit(50)
     .toArray();
   if (!q) return all.slice(0, 12);
   return all.filter((inv: any) =>
     (inv.invoiceNumber || '').toLowerCase().includes(q) ||
     (inv.customerName || '').toLowerCase().includes(q) ||
     (inv.customerPhone || '').toLowerCase().includes(q)
   ).slice(0, 15);
 }, [isReturnModalOpen, returnSearchQuery]) || [];

 const liveShiftReport = useLiveQuery(async () => {
   if (!isShiftSummaryOpen) return null;
   const startOfPeriod = activeShift?.openTime
     ? new Date(activeShift.openTime)
     : (() => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; })();

   const allInvoices = await db.invoices
     .where('createdAt')
     .aboveOrEqual(startOfPeriod)
     .filter((inv: any) => !inv.deletedAt && (!activeBranchId || inv.branchId === activeBranchId))
     .toArray();

   let cashSales = 0;
   let cardSales = 0;
   let upiSales = 0;
   let creditSales = 0;
   let totalReturns = 0;
   let totalTax = 0;
   let totalDiscounts = 0;
   let invoiceCount = 0;
   let returnCount = 0;

   allInvoices.forEach((inv: Invoice) => {
     if (inv.type === 'return') {
       totalReturns += inv.grandTotal || 0;
       returnCount += 1;
       return;
     }
     if (inv.type === 'order') return;
     invoiceCount += 1;
     totalTax += inv.taxAmount || 0;
     totalDiscounts += inv.discountAmount || 0;

     if (inv.paymentMode === 'cash') cashSales += inv.grandTotal;
     else if (inv.paymentMode === 'card') cardSales += inv.grandTotal;
     else if (inv.paymentMode === 'upi') upiSales += inv.grandTotal;
     else if (inv.paymentMode === 'credit' || inv.paymentMode === 'pay_later') {
       cashSales += inv.paidAmount || 0;
       creditSales += inv.remainingAmount ?? (inv.grandTotal - (inv.paidAmount || 0));
     } else if (inv.paymentMode === 'split') {
       cashSales += inv.splitCashAmount || 0;
       cardSales += inv.splitCardAmount || 0;
     }
   });

   const openingFloat = activeShift?.openingFloat || 0;
   const expectedDrawerCash = Math.max(0, openingFloat + cashSales - totalReturns);
   const grossSales = cashSales + cardSales + upiSales + creditSales;
   const netSales = Math.max(0, grossSales - totalReturns);

   return {
     startOfPeriod,
     openingFloat,
     cashSales,
     cardSales,
     upiSales,
     creditSales,
     totalReturns,
     totalTax,
     totalDiscounts,
     invoiceCount,
     returnCount,
     expectedDrawerCash,
     grossSales,
     netSales,
   };
 }, [isShiftSummaryOpen, activeShift, activeBranchId]);

 const loadInvoiceForReturn = useCallback((inv: Invoice) => {
   setSelectedReturnInvoice(inv);
   setReturnReason(`Return for Invoice #${inv.invoiceNumber}`);
   setReturnItemsState(
     (inv.items || []).map(item => ({
       ...item,
       returnQty: item.quantity,
       maxQty: item.quantity,
       selected: true,
     }))
   );
 }, []);

 const handleProcessPosReturn = async (printCreditNote: boolean = true) => {
   if (!selectedReturnInvoice || isProcessingReturn) return;
   const chosen = returnItemsState.filter(i => i.selected && i.returnQty > 0);
   if (chosen.length === 0) {
     addToast('Select at least one item to return', 'warning');
     return;
   }
   setIsProcessingReturn(true);
   try {
     const lineResults = chosen.map(item =>
       calculateLineItem({
         price: item.price,
         quantity: item.returnQty,
         taxRate: item.taxRate ?? GLOBAL_TAX_RATE,
         taxType: item.taxType || 'exclusive',
         discount: 0,
         discountType: 'fixed',
       }, settings.applyTax)
     );
     const docTotals = calculateDocumentTotals(lineResults, 0, 'fixed', settings.applyTax);

     const finalItems: InvoiceItem[] = chosen.map((item, idx) => {
       const lf = lineResults[idx];
       return {
         itemId: item.itemId,
         name: item.name,
         arabicName: item.arabicName,
         quantity: item.returnQty,
         price: item.price,
         purchasePrice: item.purchasePrice,
         unit: item.unit,
         taxType: item.taxType || 'exclusive',
         taxRate: item.taxRate ?? GLOBAL_TAX_RATE,
         netAmount: lf.taxableAmount,
         unitPriceTaxable: lf.unitPriceTaxable,
         taxAmount: lf.taxAmount,
         total: lf.total,
       };
     });

     let createdReturn: Invoice | null = null;
     let createdReturnId: string | undefined;
     await db.transaction('rw', [db.invoices, db.items, db.customers], async () => {
       const lastInv = await db.invoices.orderBy('createdAt').last();
       let nextNum = 1;
       if (lastInv?.invoiceNumber) {
         const digits = lastInv.invoiceNumber.replace(/\D/g, '');
         const parsed = parseInt(digits, 10);
         if (!isNaN(parsed)) nextNum = parsed + 1;
       }
       const seqReturnNumber = `RET-${nextNum.toString().padStart(3, '0')}`;
       const metadata = createRecordMetadata();

       const returnDoc: Invoice = {
         ...metadata,
         zatcaUuid: metadata.id,
         branchId: activeBranchId || '',
         invoiceNumber: seqReturnNumber,
         originalInvoiceNumber: selectedReturnInvoice.invoiceNumber,
         customerName: selectedReturnInvoice.customerName || 'Walk-in Customer',
         customerId: selectedReturnInvoice.customerId,
         customerPhone: selectedReturnInvoice.customerPhone,
         customerVatNumber: selectedReturnInvoice.customerVatNumber,
         items: finalItems,
         subTotal: docTotals.subTotal,
         taxAmount: docTotals.taxAmount,
         discountAmount: docTotals.discountAmount,
         allowanceTotalAmount: docTotals.allowanceTotalAmount,
         chargeTotalAmount: docTotals.chargeTotalAmount,
         grandTotal: docTotals.grandTotal,
         paidAmount: docTotals.grandTotal,
         remainingAmount: 0,
         paymentMode: selectedReturnInvoice.paymentMode || 'cash',
         paymentStatus: 'paid',
         status: 'paid',
         type: 'return',
         shiftId: activeShift?.id,
         createdAt: new Date(),
         notes: returnReason || `Return for #${selectedReturnInvoice.invoiceNumber}`,
       };

       await db.invoices.add(returnDoc);
       createdReturn = returnDoc;
       createdReturnId = returnDoc.id;

       // Restore stock for returned quantities
       for (const item of finalItems) {
         const dbItem = await db.items.get(item.itemId);
         if (dbItem) {
           await db.items.update(item.itemId, {
             stock: (dbItem.stock || 0) + item.quantity,
           });
         }
       }

       // Adjust customer balance if credit customer
       if (selectedReturnInvoice.customerId && selectedReturnInvoice.customerId !== '0') {
         const cust = await db.customers.get(selectedReturnInvoice.customerId);
         if (cust) {
           await db.customers.update(selectedReturnInvoice.customerId, {
             balance: Math.max(0, (cust.balance || 0) - docTotals.grandTotal),
           });
         }
       }
     });

     if (createdReturn && printCreditNote) {
       if (!window.electron && createdReturnId) {
         await requestDeviceInvoicePcPrint(createdReturnId, { receipt: true });
         SyncEngine.syncNow().catch(() => {});
       } else {
         const savedBiz = localStorage.getItem('businessDetails');
         const biz = savedBiz ? JSON.parse(savedBiz) : { name: 'Billing App', address: '', phone: '' };
         generateInvoicePDF(createdReturn, biz).catch(console.error);
       }
     }

     addToast(`Return processed (${(createdReturn as Invoice | null)?.invoiceNumber})`, 'success');
     setIsReturnModalOpen(false);
     setSelectedReturnInvoice(null);
     setReturnSearchQuery('');
   } catch (err) {
     console.error('POS Return Error:', err);
     addToast('Failed to process return', 'error');
   } finally {
     setIsProcessingReturn(false);
   }
 };

 // --- Handlers ---
 const addToCart = useCallback((
   item: Item,
   overrideQty?: number,
   customOpts?: { selectedVariant?: string; selectedModifiers?: string[]; itemNote?: string; finalPrice?: number; bypassModal?: boolean }
 ) => {
  // If the item has configured variants or modifiers and we haven't picked them yet, open the Customization Modal
  const hasVariants = Array.isArray(item.variants) && item.variants.filter(v => v.name).length > 0;
  const hasModifiers = Array.isArray(item.modifiers) && item.modifiers.filter(m => m.name).length > 0;
  if ((hasVariants || hasModifiers) && !customOpts?.bypassModal && !overrideQty) {
    const firstVar = hasVariants ? item.variants![0] : undefined;
    setCustomizingItem({ item });
    setCustomVariant(firstVar ? firstVar.name : '');
    setCustomVariantPrice(firstVar ? firstVar.price : item.salePrice);
    setCustomModifiers([]);
    setCustomItemNote('');
    return;
  }

  const qtyToAdd = overrideQty || 1;
  const needsKitchen = resolveItemNeedsKitchen(item, (categories || []).find((c: any) => c.id === item.categoryId));
  const unitPrice = customOpts?.finalPrice !== undefined ? customOpts.finalPrice : item.salePrice;
  const variantLabel = customOpts?.selectedVariant || undefined;
  const modsList = customOpts?.selectedModifiers && customOpts.selectedModifiers.length > 0 ? customOpts.selectedModifiers : undefined;
  const noteText = customOpts?.itemNote || undefined;

  setCart(prev => {
  // If serial tracking is enabled for this item, always create new rows (do not merge)
  const isSerialTracked = settings.enableSerialTracking && item.trackSerial;

  const modsKey = (modsList || []).slice().sort().join('|');
  const existing = !isSerialTracked ? prev.find(i =>
    i.itemId === item.id &&
    (i.selectedVariant || '') === (variantLabel || '') &&
    ((i.selectedModifiers || []).slice().sort().join('|')) === modsKey &&
    (i.itemNote || '') === (noteText || '')
  ) : undefined;

  if (existing) {
  return prev.map((i: any) => {
  if (i === existing) {
  const newQuantity = i.quantity + qtyToAdd;
  return { ...i, quantity: newQuantity, total: newQuantity * i.price };
  }
  return i;
  });
  }

  //If we are adding multiple quantities of a serial tracked item at once (e.g., from scale or custom qty),
  // we must split it into multiple single-quantity rows so each can have a unique serial.
  if (isSerialTracked && qtyToAdd > 1) {
    const newItems = Array.from({ length: qtyToAdd }).map(() => ({
      itemId: item.id!,
      name: item.name,
      quantity: 1,
      price: unitPrice,
      purchasePrice: item.purchasePrice,
      total: unitPrice,
      unit: item.unit,
      image: item.image,
      taxType: item.taxType,
      taxRate: item.taxRate ?? GLOBAL_TAX_RATE,
      selectedVariant: variantLabel,
      selectedModifiers: modsList,
      itemNote: noteText,
      sendToKitchen: needsKitchen,
      trackSerial: true, // internal flag for POS logic
      serialNumber: '' // empty initially
    }));
    return [...prev, ...newItems];
  }

  return [...prev, {
  itemId: item.id!,
  name: item.name,
  quantity: qtyToAdd,
  price: unitPrice,
  purchasePrice: item.purchasePrice,
  total: qtyToAdd * unitPrice,
  unit: item.unit,
  image: item.image,
  taxType: item.taxType,
  taxRate: item.taxRate ?? GLOBAL_TAX_RATE,
  selectedVariant: variantLabel,
  selectedModifiers: modsList,
  itemNote: noteText,
  sendToKitchen: needsKitchen,
  ...(isSerialTracked ? { trackSerial: true, serialNumber: '' } : {})
  }];
  });
 }, [GLOBAL_TAX_RATE, settings.enableSerialTracking, categories]);

 const handleHoldBill = () => {
   if (cart.length === 0) return;
   setHoldName('');
   setIsHoldPromptOpen(true);
 };

 const confirmHoldBill = async () => {
   try {
     await db.heldBills.add({
       ...createRecordMetadata(),
       name: holdName.trim() || t('pos.unnamed_bill', 'Unnamed Bill'),
       cartItems: cart,
       customerId: customer.id !== '0' ? customer.id : null,
       orderType,
       kitchenNote,
       createdAt: new Date()
     } as any);
     
     // Clear current cart
     setCart([]);
     setCustomer({ name: 'Walk-in Customer', phone: '', id: '0', totalSpent: 0, balance: 0, vatNumber: '', branchId: '', updatedAt: new Date() });
     setKitchenNote('');
     setOrderType('dine_in');
     setIsHoldPromptOpen(false);
     addToast(t('pos.bill_held_success', 'Bill held successfully'), 'success');
   } catch (e) {
     addToast(t('common.error'), 'error');
   }
 };

 const cancelLinkedKots = async (heldBillId: string) => {
   // Remove the KOT linked to a held bill from the Kitchen Display (KDS)
   const linkedKots = await db.kots.filter(k => !k.deletedAt && k.heldBillId === heldBillId).toArray();
   for (const kot of linkedKots) {
     await db.kots.update(kot.id, softDeleteMetadata());
   }
 };

 const handleResumeBill = async (bill: HeldBill) => {
   try {
     // Old held bills may not have the sendToKitchen flag: fill it from item/category.
     setCart(await withResolvedKitchenFlags(bill.cartItems || []));
     setOrderType(bill.orderType || 'dine_in');
     setKitchenNote(bill.kitchenNote || '');
     if (bill.tableName) setActiveTableName(bill.tableName);
     const linkedPendingDeviceInvoice = await db.invoices
       .filter((inv: any) => !inv.deletedAt && inv.heldBillId === bill.id && inv.paymentStatus !== 'paid')
       .first();
     setEditingInvoice(linkedPendingDeviceInvoice || null);
     // Remember what is already in the kitchen so it is not sent again.
     setSessionSent(bill.sentItemKeys && Object.keys(bill.sentItemKeys).length > 0 ? { ...bill.sentItemKeys } : bill.kotStatus === 'sent' ? 'all' : null);
     
     if (bill.customerId && bill.customerId !== '0') {
       const cust = await db.customers.get(bill.customerId);
       if (cust) setCustomer(cust);
       else setCustomer({ name: 'Walk-in Customer', phone: '', id: '0', totalSpent: 0, balance: 0, vatNumber: '', branchId: '', updatedAt: new Date() });
     } else {
       setCustomer({ name: 'Walk-in Customer', phone: '', id: '0', totalSpent: 0, balance: 0, vatNumber: '', branchId: '', updatedAt: new Date() });
     }
     
     await db.heldBills.update(bill.id, softDeleteMetadata());
     await cancelLinkedKots(bill.id);
     SyncEngine.syncNow().catch(() => {});
     setIsHeldBillsOpen(false);
     addToast(t('pos.bill_resumed', 'Bill resumed'), 'success');
   } catch (e) {
     addToast(t('common.error'), 'error');
   }
 };

 const handleDeleteHeldBill = async (bill: HeldBill) => {
   try {
     await db.heldBills.update(bill.id, softDeleteMetadata());
     await cancelLinkedKots(bill.id);
     SyncEngine.syncNow().catch(() => {});
   } catch (e) {
     addToast(t('common.error'), 'error');
   }
 };
 

 const removeFromCart = useCallback((index: number) => setCart(prev => prev.filter((_, idx) => idx !== index)), []);

 const updateQuantity = useCallback((index: number, qty: number) => {
 if (qty < 0) return;
 setCart(prev => prev.map((i, idx) => idx === index ? { ...i, quantity: qty, total: qty * i.price } : i));
 }, []);

 const updatePrice = useCallback((index: number, price: number) => {
 if (price < 0) return;
 setCart(prev => prev.map((i, idx) => idx === index ? { ...i, price, total: i.quantity * price } : i));
 }, []);

 const selectCustomer = useCallback((c: Customer) => {
 setCustomer(c);
 setCustomerSearchTerm('');
 setShowCustomerSearch(false);
 }, []);

 const fetchScaleWeight = useCallback(async (index: number) => {
 try {
 const scales = await db.scales.where('status').equals('online').toArray();
 const scale = scales[0];
 if (!scale) {
 addToast(t('pos.no_scale_online', 'No online scale found. Check settings.'), 'error');
 return;
 }
 addToast(t('pos.reading_scale', 'Reading scale...'), 'info');
 const result = await scaleService.readWeight(scale);
 if (result.success && result.data !== undefined) {
 updateQuantity(index, result.data);
 addToast(t('pos.weight_fetched', 'Weight updated: {{weight}}kg', { weight: result.data }), 'success');
 } else {
 addToast(result.message || 'Failed to read weight', 'error');
 }
 } catch (error) {
 console.error('Scale fetch error:', error);
 addToast('Hardware communication error', 'error');
 }
 }, [addToast, t, updateQuantity]);

  const handleBarcodeLookup = useCallback(async (code: string) => {
    try {
      const upperCode = code.trim().toUpperCase();
      if (upperCode.startsWith('INV-')) {
        const inv = await db.invoices.where('invoiceNumber').equalsIgnoreCase(upperCode).first();
        if (inv) {
          setIsReturnModalOpen(true);
          loadInvoiceForReturn(inv);
          addToast(`Invoice #${inv.invoiceNumber} loaded for return`, 'info');
          if (searchInputRef.current) {
            setSearch('');
            searchInputRef.current.blur();
          }
          return;
        }
      }

      if (code.startsWith('SO-')) {
        const order = await db.invoices.where('invoiceNumber').equals(code).first();
        if (order && order.type === 'order') {
          if (order.paymentStatus !== 'paid') {
            setEditingInvoice(order);
            setCart(await withResolvedKitchenFlags(order.items.map((item: any) => ({
              itemId: item.itemId,
              name: item.name,
              quantity: item.quantity,
              price: item.price,
              purchasePrice: item.purchasePrice,
              total: item.total || (item.price * item.quantity),
              unit: item.unit,
              taxType: item.taxType,
              taxRate: item.taxRate,
              taxAmount: item.taxAmount,
              discountAmount: item.discountAmount,
              sendToKitchen: item.sendToKitchen
            }))));
            setKitchenNote(order.notes || '');
            setOrderType((order.orderType as any) || 'dine_in');
            
            if (order.customerId && order.customerId !== '0') {
              const c = await db.customers.get(order.customerId);
              if (c) setCustomer(c);
            }

            setIsCheckoutOpen(true);
            addToast(t('pos.order_loaded', 'Sales Order Loaded'), 'success');
          } else {
            addToast(t('pos.order_already_paid', 'This order is already paid'), 'warning');
          }
          if (searchInputRef.current) {
            setSearch('');
            searchInputRef.current.blur();
          }
          return;
        }
      }

      let isScaleBarcode = false;
      let scaleQty = 1;
      let lookupCode = code;
      let parsedPrice = 0;

      if (code.length === 13 && code.match(/^2[0-9]/)) {
        const itemCode = code.substring(2, 7);
        const dataStr = code.substring(7, 12);
        lookupCode = itemCode;
        parsedPrice = Number(dataStr) / 100;
        isScaleBarcode = true;
      }

      let item = await db.items.where('barcode').equals(code).first();
      let matchedAsScale = false;
      
      if (!item && isScaleBarcode) {
        item = await db.items.where('itemCode').equals(lookupCode).first();
        if (!item) item = await db.items.where('itemCode').equals(Number(lookupCode).toString()).first();
        if (item) matchedAsScale = true;
      }

      if (item) {
        if (matchedAsScale) {
          scaleQty = item.salePrice > 0 ? Number((parsedPrice / item.salePrice).toFixed(3)) : 1;
        }
        addToCart(item, matchedAsScale ? scaleQty : 1);
        addToast(t('pos.added_item', { name: item.name }), 'success');
        if (searchInputRef.current) {
          setSearch('');
          searchInputRef.current.blur();
        }
      } else {
        addToast(t('pos.item_not_found'), 'error');
      }
    } catch (err) {
      console.error("Barcode lookup failed", err);
      addToast(t('common.error') + ': Barcode lookup failed', 'error');
    }
  }, [addToCart, addToast, t, setCart, setKitchenNote, setOrderType, setCustomer, setIsCheckoutOpen, setSearch, loadInvoiceForReturn]);

 // --- Effects ---
 useEffect(() => {
 if (!initInvoice) return;
 const timer = setTimeout(async () => {
 setCart(await withResolvedKitchenFlags(initInvoice.items.map((item: any) => ({
 itemId: item.itemId,
 name: item.name,
 quantity: item.quantity,
 price: item.price,
 purchasePrice: item.purchasePrice,
 total: item.total || (item.price * item.quantity),
 unit: item.unit,
 taxType: item.taxType,
 taxRate: item.taxRate,
 taxAmount: item.taxAmount,
 discountAmount: item.discountAmount,
 sendToKitchen: item.sendToKitchen
 }))));
 setKitchenNote(initInvoice.notes || '');
 setOrderType((initInvoice.orderType as any) || 'dine_in');
 
 if (initInvoice.customerId && initInvoice.customerId !== '0') {
 db.customers.get(initInvoice.customerId).then(c => {
 if (c) setCustomer(c);
 });
 }

 const initBillId = (initInvoice as any).heldBillId;
 if ((initInvoice as any).orderSource === 'device') {
   setSessionSent('all');
 } else if (initBillId) {
   db.heldBills.get(initBillId).then(b => {
     if (b && !b.deletedAt) {
       setSessionSent(b.sentItemKeys && Object.keys(b.sentItemKeys).length > 0 ? { ...b.sentItemKeys } : b.kotStatus === 'sent' ? 'all' : null);
     }
   });
 }

 if (initState?.autoCheckout) {
 setIsCheckoutOpen(true);
 }

 navigate(location.pathname, { replace: true, state: {} });
 }, 0);
 return () => clearTimeout(timer);
 }, [initInvoice, navigate, location.pathname, initState]);

 useEffect(() => {
 if (settings.enableShiftManagement && user) {
 shiftService.getCurrentShift(user.id, activeBranchId).then(shift => {
 if (shift) {
 if (shift.id !== activeShiftIdRef.current) {
 activeShiftIdRef.current = shift.id;
 setActiveShift(shift);
 }
 } else {
 activeShiftIdRef.current = undefined;
 setShiftMode('open');
 setIsShiftModalOpen(true);
 }
 });
 }
  
 }, [settings.enableShiftManagement, user, activeBranchId]);

 useEffect(() => {
 registerShortcut({ id: 'pos-search', keys: ['F2'], description: 'Focus Search', action: () => searchInputRef.current?.focus() });
 registerShortcut({ id: 'pos-hold', keys: ['F3'], description: 'Hold Bill', action: () => handleHoldBill() });
 registerShortcut({ id: 'pos-retrieve', keys: ['F4'], description: 'Retrieve Held Bills', action: () => setIsHeldBillsOpen(true) });
 registerShortcut({ id: 'pos-discount', keys: ['F6'], description: 'Discount', action: () => setIsDiscountModalOpen(true) });
 registerShortcut({ id: 'pos-return', keys: ['F7'], description: 'Quick Scan-to-Return', action: () => { setSelectedReturnInvoice(null); setReturnSearchQuery(''); setIsReturnModalOpen(true); } });
 registerShortcut({ id: 'pos-checkout', keys: ['F9'], description: 'Checkout', action: () => setIsCheckoutOpen(true) });
 registerShortcut({ id: 'pos-void', keys: ['F10'], description: 'Void / Clear Cart', action: () => { setCart([]); setDiscountValue(0); } });
 // eslint-disable-next-line react-hooks/immutability -- handler is declared later in this component
 registerShortcut({ id: 'pos-quick-cash', keys: ['F12'], description: 'One-Tap Quick Cash Checkout', action: () => { void handleQuickCashCheckout(); } });
 registerShortcut({ id: 'pos-clear', keys: ['Delete'], description: 'Clear Cart', action: () => { setCart([]); setDiscountValue(0); } });
 if (settings.cafeMode) {
 registerShortcut({ id: 'pos-type', keys: ['F8'], description: 'Change Order Type', action: () => {
 const types: ('dine_in' | 'parcel' | 'pickup' | 'delivery' | 'room_service')[] = ['dine_in', 'parcel', 'pickup', 'delivery', 'room_service'];
 setOrderType(prev => types[(types.indexOf(prev) + 1) % types.length]);
 }});
 }
 return () => {
 unregisterShortcut('pos-search');
 unregisterShortcut('pos-hold');
 unregisterShortcut('pos-retrieve');
 unregisterShortcut('pos-discount');
 unregisterShortcut('pos-return');
 unregisterShortcut('pos-checkout');
 unregisterShortcut('pos-void');
 unregisterShortcut('pos-quick-cash');
 unregisterShortcut('pos-clear');
 unregisterShortcut('pos-type');
 };
 // eslint-disable-next-line react-hooks/exhaustive-deps
 }, [registerShortcut, unregisterShortcut]);

 useEffect(() => {
 const handleGlobalKeyDown = async (e: KeyboardEvent) => {
 const target = e.target as HTMLElement;
 const isInputField = target.tagName === 'INPUT' || target.tagName === 'TEXTAREA';
 const now = Date.now();
 const timeDelta = now - lastKeyTime.current;
 lastKeyTime.current = now;

 if (e.key === 'Enter') {
 if (barcodeBuffer.current.length >= 3) {
 e.preventDefault();
 e.stopPropagation();
 const code = barcodeBuffer.current.trim();
 barcodeBuffer.current = '';
 isScanningRef.current = false;
 if (isInputField && target instanceof HTMLInputElement) {
 const currentVal = target.value;
 if (currentVal.endsWith(code)) {
 target.value = currentVal.substring(0, currentVal.length - code.length);
 } else if (target === searchInputRef.current) setSearch('');
 }
 await handleBarcodeLookup(code);
 }
 barcodeBuffer.current = '';
 } else if (e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey) {
 if (timeDelta > 300) {
 barcodeBuffer.current = '';
 isScanningRef.current = false;
 }
 barcodeBuffer.current += e.key;
 if (barcodeBuffer.current.length >= 2 && timeDelta < 200) isScanningRef.current = true;
 if (isScanningRef.current && barcodeBuffer.current.length > 2) e.preventDefault();
 }
 };
 window.addEventListener('keydown', handleGlobalKeyDown, true);
 return () => window.removeEventListener('keydown', handleGlobalKeyDown, true);
 }, [handleBarcodeLookup]);

 // --- Derived ---
 const filteredItems = useMemo(() => items || [], [items]);

 useEffect(() => {
 const timer = setTimeout(() => {
 setVisibleItemsCount(50);
 if (itemsContainerRef.current) itemsContainerRef.current.scrollTop = 0;
 }, 0);
 return () => clearTimeout(timer);
 }, [debouncedSearch, selectedCategoryId]);

 const visibleItems = useMemo(() => filteredItems.slice(0, visibleItemsCount), [filteredItems, visibleItemsCount]);

 const filteredCustomers = useMemo(() => {
 if (!customers) return [];
 return customers.slice(0, 10);
 }, [customers]);

  // --- Recommendations Effect (debounced, only re-fetches when item IDs change) ---
 const cartCalculations = useMemo(() => {
 const lineResults = cart.map(item => calculateLineItem({
 price: item.price,
 quantity: item.quantity,
 taxRate: item.taxRate ?? GLOBAL_TAX_RATE,
 taxType: item.taxType || 'exclusive',
 discount: item.discountAmount || 0,
 discountType: 'fixed'
 }, settings.applyTax));
 return calculateDocumentTotals(lineResults, discountValue, discountType, settings.applyTax);
 }, [cart, settings.applyTax, discountValue, discountType, GLOBAL_TAX_RATE]);

 const cartSubTotal = cartCalculations.subTotal;
 const cartDiscount = cartCalculations.discountAmount;
 const cartTax = cartCalculations.taxAmount;
 const payableTotal = cartCalculations.grandTotal;

 // Clear the "sent to kitchen" memory when the cart is empty (a new order starts).
 useEffect(() => {
   if (cart.length === 0) setSessionSent(null);
 }, [cart.length]);

 // Kitchen ticket guard:
 // null = nothing sent yet (print the full ticket);
 // [] = all items are already in the kitchen (do not print);
 // non-empty = only these new items still need a kitchen ticket.
 const kitchenItemsToPrint = useMemo<InvoiceItem[] | null>(() => {
   // Lines marked "direct bill" never go to the kitchen printer.
   const kitchenCart = cart.filter(lineNeedsKitchen);
   let sentMap: Record<string, number> | 'all' | null = sessionSent ? (sessionSent === 'all' ? 'all' : { ...sessionSent }) : null;
   if (!sentMap && (editingInvoice as any)?.orderSource === 'device') sentMap = 'all';
   if (!sentMap) return kitchenCart;
   if (sentMap === 'all') return [];
   const delta: InvoiceItem[] = [];
   for (const item of kitchenCart) {
     const key = `${item.itemId}::${item.selectedVariant || ''}::${(item.selectedModifiers || []).join('|')}::${item.itemNote || ''}`;
     const already = sentMap[key] || 0;
     const diff = item.quantity - already;
     if (diff > 0) {
       delta.push({ ...item, quantity: diff, total: diff * item.price });
       sentMap[key] = already + diff;
     }
   }
   return delta;
 }, [sessionSent, editingInvoice, cart]);

 const handleScroll = () => {
 if (itemsContainerRef.current) {
 const { scrollTop, scrollHeight, clientHeight } = itemsContainerRef.current;
 if (scrollTop + clientHeight >= scrollHeight - 200) {
 setVisibleItemsCount(prev => Math.min(prev + 50, filteredItems.length));
 }
 }
 };
const handleCheckoutComplete = async (invoiceData: any): Promise<string> => {
 try {
 return await db.transaction('rw', [db.invoices, db.customers, db.items, db.recipes, db.stockMovements, db.folios, db.heldBills], async () => {
 const metadata = createRecordMetadata();
        const persistentUuid = editingInvoice?.zatcaUuid || invoiceData.zatcaUuid || editingInvoice?.id || metadata.id;
        const checkoutTableName = invoiceData.tableNumber || editingInvoice?.tableNumber;
        const checkoutZone = invoiceData.tableZone || editingInvoice?.tableZone
            || (checkoutTableName ? (settings.tables || []).find((t: any) => t.name === checkoutTableName)?.zone : undefined)
            || selectedTable?.zone;
        const finalData = editingInvoice 
            ? { 
                ...editingInvoice, 
                ...invoiceData, 
                tokenNumber: invoiceData.tokenNumber || editingInvoice.tokenNumber,
                heldBillId: editingInvoice.heldBillId,
                orderSource: editingInvoice.orderSource,
                tableZone: checkoutZone || editingInvoice.tableZone,
                zatcaUuid: persistentUuid,
                type: invoiceData.type || 'invoice',
                status: invoiceData.status || 'paid',
                paymentStatus: invoiceData.paymentStatus || 'paid',
                shiftId: activeShift?.id || editingInvoice.shiftId, 
                updatedAt: new Date() 
              }
            : { 
                ...invoiceData, 
                ...metadata, 
                ...(checkoutZone ? { tableZone: checkoutZone } : {}),
                ...(!window.electron ? {
                  createdOnDevice: true,
                  orderSource: 'device' as const,
                  deviceId: SyncEngine.getDeviceId(),
                  deviceName: SyncEngine.getDeviceName(),
                } : {}),
                zatcaUuid: persistentUuid,
                shiftId: activeShift?.id, 
                type: invoiceData.type || 'invoice', 
                status: invoiceData.status || (invoiceData.paymentStatus === 'paid' ? 'paid' : 'pending') 
              };

 console.log(
  `[ZATCA UUID TRACE] [STAGE: DB_PERSIST] ` +
  `invoiceNumber=${finalData.invoiceNumber} dbId=${finalData.id} zatcaUuid=${finalData.zatcaUuid}`
 );
 const id = await db.invoices.put(finalData);

 // Device order invoice paid: close its linked held bill.
 const linkedHeldBillId = (editingInvoice as any)?.heldBillId || finalData.heldBillId;
 if (linkedHeldBillId && finalData.paymentStatus === 'paid') {
   const linkedBill = await db.heldBills.get(linkedHeldBillId);
   if (linkedBill && !linkedBill.deletedAt) {
     await db.heldBills.update(linkedBill.id, softDeleteMetadata());
   }
 }

 const wasInvoice = editingInvoice?.type === 'invoice';
 const isInvoice = finalData.type === 'invoice';
 const isBecomingInvoice = isInvoice && !wasInvoice;
 const isEditingInvoice = isInvoice && wasInvoice;

 if (invoiceData.customerId && (isBecomingInvoice || isEditingInvoice)) {
 const c = await db.customers.get(invoiceData.customerId);
 if (c) {
 if (isBecomingInvoice) {
 const newPoints = Math.floor(invoiceData.grandTotal);
 const updatedPoints = Math.max(0, (c.loyaltyPoints || 0) - redeemedLoyaltyPoints + newPoints);
 await db.customers.update(invoiceData.customerId, { 
 totalSpent: (c.totalSpent || 0) + invoiceData.grandTotal, 
 balance: (c.balance || 0) + (invoiceData.remainingAmount || 0),
 loyaltyPoints: updatedPoints
 });
 } else {
  // Read the CURRENT invoice state from DB (not stale component state) to prevent
  // balance double-counting when payments were made after the invoice was loaded.
  const currentDbInvoice = await db.invoices.get(editingInvoice!.id);
  const currentGrandTotal = Number(invoiceData.grandTotal) || 0;
  const previousGrandTotal = Number(currentDbInvoice?.grandTotal ?? editingInvoice?.grandTotal) || 0;
  const totalDelta = currentGrandTotal - previousGrandTotal;

  const currentRemaining = Number(invoiceData.remainingAmount) || 0;
  const previousRemaining = Number(currentDbInvoice?.remainingAmount ?? editingInvoice?.remainingAmount) || 0;
  const balanceDelta = currentRemaining - previousRemaining;

  const pointsDelta = Math.floor(currentGrandTotal) - Math.floor(previousGrandTotal);

  await db.customers.update(invoiceData.customerId, {
  totalSpent: (c.totalSpent || 0) + totalDelta,
  balance: (c.balance || 0) + balanceDelta,
  loyaltyPoints: (c.loyaltyPoints || 0) + pointsDelta
  });
  }
 }
 }

 if (isBecomingInvoice || isEditingInvoice) {
 if (isBecomingInvoice) {
 for (const item of invoiceData.items) {
 const dbItem = await db.items.get(item.itemId);
 if (dbItem && dbItem.itemType !== 'recipe_dish') {
   await db.items.update(item.itemId, { stock: Math.max(0, dbItem.stock - item.quantity) });
 }
 }
 // Also apply Recipe BOM raw ingredient deduction for any recipe dishes sold
 await applyRecipeBomDeductionForSale(invoiceData.items, id as string, user?.name || user?.username);
 } else {
 const oldMap = new Map(editingInvoice?.items.map((i: any) => [i.itemId, i.quantity]) || []);
 const newMap = new Map(invoiceData.items.map((i: any) => [i.itemId, i.quantity]));
 const allIds = new Set([...oldMap.keys(), ...newMap.keys()]);
 for (const itemId of allIds) {
 const delta = (Number(newMap.get(itemId)) || 0) - (Number(oldMap.get(itemId)) || 0);
 if (delta !== 0) {
 const dbItem = await db.items.get(itemId);
 if (dbItem) await db.items.update(itemId, { stock: Math.max(0, dbItem.stock - delta) });
 }
 }
 }
 }
 return id as string;
 });
 } catch (error) {
 console.error("Save invoice failed:", error);
 throw error;
 }
 };

 // Keep active tab snapshot updated whenever cart state changes
 useEffect(() => {
   const timer = setTimeout(() => {
     setCartTabs(prev => prev.map(tab =>
       tab.id === activeTabId
         ? { ...tab, cart, customer, orderType, kitchenNote, discountValue, discountType, activeTableName }
         : tab
     ));
   }, 0);
   return () => clearTimeout(timer);
 // eslint-disable-next-line react-hooks/exhaustive-deps
 }, [cart, customer, orderType, kitchenNote, discountValue, discountType, activeTableName]);

 const handleSwitchCartTab = (targetTabId: string) => {
   if (targetTabId === activeTabId) return;
   const target = cartTabs.find(t => t.id === targetTabId);
   if (!target) return;
   setActiveTabId(target.id);
   setCart(target.cart);
   setCustomer(target.customer);
   setOrderType(target.orderType);
   setKitchenNote(target.kitchenNote);
   setDiscountValue(target.discountValue);
   setDiscountType(target.discountType);
   setActiveTableName(target.activeTableName);
 };

 const handleAddCartTab = () => {
   if (cartTabs.length >= 5) {
     addToast('Maximum 5 parallel carts allowed', 'warning');
     return;
   }
   const nextNum = cartTabs.length + 1;
   const newId = `tab-${Date.now()}`;
   const freshTab: CartSession = {
     id: newId,
     label: `#${nextNum}`,
     cart: [],
     customer: defaultWalkInCustomer,
     orderType: 'dine_in',
     kitchenNote: '',
     discountValue: 0,
     discountType: 'percentage',
     activeTableName: undefined,
   };
   setCartTabs(prev => [...prev, freshTab]);
   setActiveTabId(newId);
   setCart([]);
   setCustomer(defaultWalkInCustomer);
   setOrderType('dine_in');
   setKitchenNote('');
   setDiscountValue(0);
   setDiscountType('percentage');
   setActiveTableName(undefined);
 };

 const handleCloseCartTab = (tabId: string, e: React.MouseEvent) => {
   e.stopPropagation();
   if (cartTabs.length <= 1) {
     setCart([]);
     setDiscountValue(0);
     setKitchenNote('');
     setActiveTableName(undefined);
     setCustomer(defaultWalkInCustomer);
     return;
   }
   const remaining = cartTabs
     .filter(t => t.id !== tabId)
     .map((t, idx) => ({ ...t, label: `#${idx + 1}` }));
   setCartTabs(remaining);
   if (activeTabId === tabId) {
     const nextActive = remaining[remaining.length - 1];
     setActiveTabId(nextActive.id);
     setCart(nextActive.cart);
     setCustomer(nextActive.customer);
     setOrderType(nextActive.orderType);
     setKitchenNote(nextActive.kitchenNote);
     setDiscountValue(nextActive.discountValue);
     setDiscountType(nextActive.discountType);
     setActiveTableName(nextActive.activeTableName);
   }
 };

 const handleQuickCashCheckout = useCallback(async (tenderedAmount?: number) => {
   if (cart.length === 0 || isQuickCashProcessing) return;
   if (settings.enableShiftManagement && !activeShift) {
     addToast(t('pos.shift_required', 'Please open a shift first'), 'warning');
     return;
   }
   if (settings.enableSerialTracking) {
     const missingSerial = cart.find(i => i.trackSerial && !i.serialNumber);
     if (missingSerial) {
       addToast(`Please provide a serial number for ${missingSerial.name}`, 'error');
       return;
     }
   }

   const cashGiven = tenderedAmount !== undefined ? tenderedAmount : payableTotal;
   if (cashGiven < payableTotal) {
     addToast(`Tendered amount (${formatCurrency(cashGiven)}) is less than Total (${formatCurrency(payableTotal)})`, 'warning');
     return;
   }

   setIsQuickCashProcessing(true);
   try {
     const lineResults = cart.map(item => calculateLineItem({
       price: item.price,
       quantity: item.quantity,
       taxRate: item.taxRate ?? GLOBAL_TAX_RATE,
       taxType: item.taxType || 'exclusive',
       discount: item.discountAmount || 0,
       discountType: 'fixed',
     }, settings.applyTax));
     const totals = calculateDocumentTotals(lineResults, discountValue, discountType, settings.applyTax);

     const mappedItems = cart.map((item, idx) => {
       const lf = lineResults[idx];
       return {
         ...item,
         taxAmount: lf.taxAmount,
         netAmount: lf.taxableAmount,
         unitPriceTaxable: lf.unitPriceTaxable,
         total: lf.total,
         discountAmount: lf.discountAmount,
         taxRate: item.taxRate ?? GLOBAL_TAX_RATE,
         taxType: item.taxType || 'exclusive',
       };
     });

     const lastInvoice = await db.invoices.orderBy('createdAt').last();
     let nextNumber = 1;
     if (lastInvoice?.invoiceNumber) {
       const lastNumStr = lastInvoice.invoiceNumber.replace(/\D/g, '');
       const lastNum = parseInt(lastNumStr, 10);
       if (!isNaN(lastNum)) nextNumber = lastNum + 1;
     }
     const finalInvoiceNumber = editingInvoice?.invoiceNumber && !editingInvoice.invoiceNumber.startsWith('SO-')
       ? editingInvoice.invoiceNumber
       : `INV-${nextNumber.toString().padStart(3, '0')}`;

     let tokenNumber: string | undefined;
     const savedPrinterStr = localStorage.getItem('printerConfig');
     const currentPrinterCfg = savedPrinterStr ? JSON.parse(savedPrinterStr) : null;
     if (settings.cafeMode || currentPrinterCfg?.printToken) {
       const startOfToday = new Date();
       startOfToday.setHours(0, 0, 0, 0);
       const lastTokenInv = await db.invoices
         .where('createdAt').above(startOfToday)
         .filter((inv: any) => !!inv.tokenNumber)
         .last();
       let nextToken = 1;
       if (lastTokenInv?.tokenNumber) {
         const parsed = parseInt(lastTokenInv.tokenNumber, 10);
         if (!isNaN(parsed)) nextToken = parsed + 1;
       }
       tokenNumber = nextToken.toString().padStart(3, '0');
     }

     const currentTableName = activeTableName || selectedTable?.name || editingInvoice?.tableNumber;
     const invoiceData: Partial<Invoice> = {
       invoiceNumber: finalInvoiceNumber,
       tokenNumber,
       customerName: customer.name || 'Walk-in Customer',
       customerId: customer.id,
       customerVatNumber: customer.id !== '0' ? (customer.vatNumber || undefined) : undefined,
       items: mappedItems,
       subTotal: totals.subTotal,
       discountAmount: totals.discountAmount,
       allowanceTotalAmount: totals.allowanceTotalAmount,
       chargeTotalAmount: totals.chargeTotalAmount,
       taxAmount: totals.taxAmount,
       grandTotal: totals.grandTotal,
       paidAmount: Math.round(cashGiven * 100) / 100,
       remainingAmount: 0,
       paymentMode: 'cash',
       createdAt: new Date(),
       paymentStatus: 'paid',
       status: 'paid',
       type: 'invoice',
       taxRate: GLOBAL_TAX_RATE,
       notes: kitchenNote,
       orderType,
       tableNumber: orderType === 'dine_in' ? currentTableName : undefined,
     };

     const newId = await handleCheckoutComplete(invoiceData);
     const changeDue = Math.max(0, Math.round((cashGiven - totals.grandTotal) * 100) / 100);

     // Clear any held table bill for this table if completed
     if (currentTableName) {
       const heldForTable = await db.heldBills
         .where('branchId').equals(activeBranchId)
         .filter(b => !b.deletedAt && (b.tableName === currentTableName || b.name === currentTableName))
         .first();
       if (heldForTable) {
         await db.heldBills.update(heldForTable.id, softDeleteMetadata());
         await cancelLinkedKots(heldForTable.id);
         SyncEngine.syncNow().catch(() => {});
       }
     }

     if (!window.electron) {
       // Phone/tablet: save only. The PC gives the number and prints after sync.
       const kitchenTicketItems = (kitchenItemsToPrint === null ? mappedItems.filter(lineNeedsKitchen) : kitchenItemsToPrint).filter(lineNeedsKitchen);
       await requestDeviceInvoicePcPrint(newId, { receipt: true, kitchenItems: kitchenTicketItems });
       SyncEngine.syncNow().catch(() => {});
     } else {
       // Print receipt & kitchen ticket in background
       const savedBizStr = localStorage.getItem('businessDetails');
       const safeBiz = savedBizStr ? JSON.parse(savedBizStr) : { name: 'Billing App', address: '', phone: '', email: '' };
       const fullInv = { ...invoiceData, id: newId, zatcaUuid: newId } as Invoice;
       setTimeout(() => {
         const hasKitchenSlot = Array.isArray(currentPrinterCfg?.slots) && currentPrinterCfg.slots.some((s: any) => s.purpose === 'kitchen' && s.enabled !== false);
         // Already in the kitchen: do not print the same items again. Print only new items.
         const kitchenTicketItems = kitchenItemsToPrint === null ? mappedItems.filter(lineNeedsKitchen) : kitchenItemsToPrint;
         if ((hasKitchenSlot || currentPrinterCfg?.kitchen?.enabled) && kitchenTicketItems.length > 0) {
           generateKitchenTicketPDF({ ...fullInv, items: kitchenTicketItems }).catch(console.error);
         }
         generateInvoicePDF(fullInv, { ...safeBiz, taxRate: GLOBAL_TAX_RATE }).catch(console.error);
       }, 50);
     }

     addToast(
       window.electron
         ? (changeDue > 0
           ? `Paid ${formatCurrency(cashGiven)} (Cash) • Change Due: ${formatCurrency(changeDue)}`
           : `Quick Cash sale #${finalInvoiceNumber} completed!`)
         : `Sale saved. The PC will print the receipt after sync.`,
       'success'
     );

     // Reset current cart tab
     setCart([]);
     setCustomer(defaultWalkInCustomer);
     setSearch('');
     setKitchenNote('');
     setOrderType('dine_in');
     setEditingInvoice(null);
     setActiveTableName(undefined);
     setDiscountValue(0);
     setRedeemedLoyaltyPoints(0);
     setCouponCode('');
   } catch (err) {
     console.error('Quick Cash Error:', err);
     addToast('Quick cash checkout failed', 'error');
   } finally {
     setIsQuickCashProcessing(false);
   }
 // eslint-disable-next-line react-hooks/exhaustive-deps
 }, [cart, isQuickCashProcessing, settings, activeShift, payableTotal, GLOBAL_TAX_RATE, discountValue, discountType, editingInvoice, activeTableName, selectedTable, customer, kitchenNote, orderType, activeBranchId, formatCurrency, addToast, t, kitchenItemsToPrint]);

 // --- Access Control (After hooks) ---
 const getCategoryEmoji = (name: string = '') => {
   const lower = name.toLowerCase();
   if (lower.includes('food') || lower.includes('fruit') || lower.includes('veg')) return '🍴';
   if (lower.includes('bev') || lower.includes('drink') || lower.includes('juice') || lower.includes('coffee') || lower.includes('tea')) return '☕';
   if (lower.includes('dessert') || lower.includes('cake') || lower.includes('sweet') || lower.includes('ice')) return '🍰';
   if (lower.includes('snack') || lower.includes('chip')) return '🥨';
   if (lower.includes('fast') || lower.includes('burger') || lower.includes('pizza') || lower.includes('fries') || lower.includes('meal')) return '🍔';
   if (lower.includes('other')) return '•••';
   if (lower.includes('water')) return '🧴';
   return '📦';
 };

 const sortedCategories = useMemo(() => {
   if (!categories) return [];
   const preferredOrder = ['food', 'bev', 'dessert', 'snack', 'fast', 'other'];
   const getRank = (name: string = '') => {
     const lower = name.toLowerCase();
     const idx = preferredOrder.findIndex(key => lower.includes(key));
     return idx === -1 ? 99 : idx;
   };
   return [...categories].sort((a: any, b: any) => getRank(a.name) - getRank(b.name));
 }, [categories]);

 const updateCategoriesScrollState = useCallback(() => {
   const el = categoriesScrollRef.current;
   if (!el) return;
   setCanScrollCategoriesLeft(el.scrollLeft > 4);
   setCanScrollCategoriesRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
 }, []);

 useEffect(() => {
   updateCategoriesScrollState();
   const el = categoriesScrollRef.current;
   if (!el) return;
   const observer = new ResizeObserver(() => updateCategoriesScrollState());
   observer.observe(el);
   window.addEventListener('resize', updateCategoriesScrollState);
   return () => {
     observer.disconnect();
     window.removeEventListener('resize', updateCategoriesScrollState);
   };
 }, [sortedCategories, updateCategoriesScrollState]);

 const slideCategories = (direction: 'left' | 'right') => {
   const el = categoriesScrollRef.current;
   if (!el) return;
   el.scrollBy({ left: direction === 'left' ? -240 : 240, behavior: 'smooth' });
 };

 const handlePrintLastReceipt = async () => {
   try {
     const lastInv = await db.invoices.orderBy('createdAt').reverse().first();
     if (!lastInv) {
       addToast(t('pos.no_recent_invoice', 'No recent invoice found to print'), 'warning');
       return;
     }
     if (!window.electron) {
       await requestDeviceInvoicePcPrint(lastInv.id, { receipt: true });
       SyncEngine.syncNow().catch(() => {});
       addToast(`Receipt #${lastInv.invoiceNumber} will print on the PC.`, 'success');
       return;
     }
     const savedBiz = localStorage.getItem('businessDetails');
     const biz = savedBiz ? JSON.parse(savedBiz) : { name: 'Billing App', address: '', phone: '' };
     await generateInvoicePDF(lastInv, biz);
     addToast(t('pos.printing_receipt', `Printing receipt #${lastInv.invoiceNumber}`), 'success');
   } catch (err) {
     console.error('Print receipt error:', err);
     addToast('Failed to print receipt', 'error');
   }
 };

 const handleCalcInput = useCallback((val: string) => {
   if (val === 'C' || val === 'AC') {
     setCalcDisplay('0');
     setCalcPrev(null);
     setCalcOp(null);
     setCalcNewNum(true);
     return;
   }
   if (val === '⌫') {
     if (calcNewNum) return;
     setCalcDisplay(prev => (prev.length > 1 ? prev.slice(0, -1) : '0'));
     return;
   }
   if (val === '±') {
     setCalcDisplay(prev => (prev.startsWith('-') ? prev.slice(1) : prev !== '0' ? '-' + prev : prev));
     return;
   }
   if (val === '%') {
     const num = parseFloat(calcDisplay);
     if (!isNaN(num)) {
       setCalcDisplay(String(Number((num / 100).toFixed(6))));
       setCalcNewNum(true);
     }
     return;
   }
   if (['+', '-', '×', '÷'].includes(val)) {
     if (calcPrev !== null && calcOp && !calcNewNum) {
       const a = parseFloat(calcPrev);
       const b = parseFloat(calcDisplay);
       let res = b;
       if (calcOp === '+') res = a + b;
       if (calcOp === '-') res = a - b;
       if (calcOp === '×') res = a * b;
       if (calcOp === '÷') res = b !== 0 ? a / b : 0;
       const formatted = String(Number(res.toFixed(4)));
       setCalcDisplay(formatted);
       setCalcPrev(formatted);
     } else {
       setCalcPrev(calcDisplay);
     }
     setCalcOp(val);
     setCalcNewNum(true);
     return;
   }
   if (val === '=') {
     if (calcPrev !== null && calcOp) {
       const a = parseFloat(calcPrev);
       const b = parseFloat(calcDisplay);
       let res = b;
       if (calcOp === '+') res = a + b;
       if (calcOp === '-') res = a - b;
       if (calcOp === '×') res = a * b;
       if (calcOp === '÷') res = b !== 0 ? a / b : 0;
       setCalcDisplay(String(Number(res.toFixed(4))));
       setCalcPrev(null);
       setCalcOp(null);
       setCalcNewNum(true);
     }
     return;
   }
   if (val === '.') {
     if (calcNewNum) {
       setCalcDisplay('0.');
       setCalcNewNum(false);
     } else if (!calcDisplay.includes('.')) {
       setCalcDisplay(calcDisplay + '.');
     }
     return;
   }
   if (calcNewNum) {
     setCalcDisplay(val === '00' ? '0' : val);
     setCalcNewNum(val === '00');
   } else {
     if (calcDisplay.replace(/[-.]/g, '').length >= 12) return;
     setCalcDisplay(calcDisplay === '0' ? (val === '00' ? '0' : val) : calcDisplay + val);
   }
 }, [calcDisplay, calcPrev, calcOp, calcNewNum]);

 useEffect(() => {
   if (!isCalculatorOpen) return;
   const handleCalcKey = (e: KeyboardEvent) => {
     if (e.key >= '0' && e.key <= '9') { e.preventDefault(); handleCalcInput(e.key); }
     else if (e.key === '.') { e.preventDefault(); handleCalcInput('.'); }
     else if (e.key === '+') { e.preventDefault(); handleCalcInput('+'); }
     else if (e.key === '-') { e.preventDefault(); handleCalcInput('-'); }
     else if (e.key === '*') { e.preventDefault(); handleCalcInput('×'); }
     else if (e.key === '/') { e.preventDefault(); handleCalcInput('÷'); }
     else if (e.key === '%') { e.preventDefault(); handleCalcInput('%'); }
     else if (e.key === 'Enter' || e.key === '=') { e.preventDefault(); handleCalcInput('='); }
     else if (e.key === 'Backspace') { e.preventDefault(); handleCalcInput('⌫'); }
     else if (e.key === 'Delete' || e.key === 'c' || e.key === 'C') { e.preventDefault(); handleCalcInput('AC'); }
   };
   window.addEventListener('keydown', handleCalcKey);
   return () => window.removeEventListener('keydown', handleCalcKey);
 }, [isCalculatorOpen, handleCalcInput]);

 // Access Control (After all hooks)
 if (!hasPermission('pos_access')) {
   return (
     <div className="flex flex-col items-center justify-center h-[calc(100vh-10rem)] text-center p-4 md:p-8 bg-slate-50 dark:bg-slate-900 rounded-3xl border border-dashed border-slate-200 dark:border-slate-800">
       <ShieldOff size={48} className="text-slate-300 mb-4"/>
       <h2 className="text-xl font-bold text-slate-700 dark:text-slate-300">{t('common.access_denied')}</h2>
       <p className="text-slate-700">{t('pos.access_denied_msg')}</p>
     </div>
   );
 }

 // Order Taking Mode: show table selection screen first
 if (selectedTable === null) {
   return (
     <TableSelectionScreen
       onSelectTable={async (table) => {
         setSelectedTable(table ?? undefined);
         if (table) {
           setActiveTableName(table.name);
           const existingBill = await db.heldBills
             .where('branchId')
             .equals(activeBranchId)
             .filter(b => !b.deletedAt && (b.tableName === table.name || b.name === table.name))
             .first();
           if (existingBill) {
             setCart(await withResolvedKitchenFlags(existingBill.cartItems || []));
             setKitchenNote(existingBill.kitchenNote || '');
             setOrderType(existingBill.orderType || 'dine_in');
             const linkedPending = await db.invoices
               .filter((inv: any) => !inv.deletedAt && inv.heldBillId === existingBill.id && inv.paymentStatus !== 'paid')
               .first();
             setEditingInvoice(linkedPending || null);
             setSessionSent(existingBill.sentItemKeys && Object.keys(existingBill.sentItemKeys).length > 0 ? { ...existingBill.sentItemKeys } : existingBill.kotStatus === 'sent' ? 'all' : null);
             if (existingBill.customerId && existingBill.customerId !== '0') {
               const cust = await db.customers.get(existingBill.customerId);
               if (cust) setCustomer(cust);
             }
           } else {
             setCart([]);
             setKitchenNote('');
             setOrderType('dine_in');
             setEditingInvoice(null);
             setSessionSent(null);
           }
         } else {
           setActiveTableName(undefined);
           setCart([]);
           setKitchenNote('');
           setSessionSent(null);
         }
       }}
     />
   );
 }

 const handleSendOrPrintKOT = async () => {
   if (cart.length === 0) {
     addToast(t('pos.empty_cart', 'Add items to print KOT'), 'warning');
     return;
   }
   try {
     const currentTableName = activeTableName || selectedTable?.name;
     const existingHeldBill = currentTableName
       ? await db.heldBills
           .where('branchId')
           .equals(activeBranchId)
           .filter(b => !b.deletedAt && (b.tableName === currentTableName || b.name === currentTableName))
           .first()
       : undefined;

     // Compute delta items (new items or increased quantities since last KOT fire)
     const sentKeys = existingHeldBill?.sentItemKeys || {};
     const alreadySentToKitchen = !!(existingHeldBill && (existingHeldBill.kotStatus === 'sent' || Object.keys(sentKeys).length > 0));
     // Old bill marked as sent but with no item list: treat it as fully in the kitchen.
     if (alreadySentToKitchen && Object.keys(sentKeys).length === 0) {
       addToast(t('pos.already_sent_kitchen', 'Order already sent to kitchen'), 'info');
       return;
     }
     const prevSentMap: Record<string, number> = { ...sentKeys };
     const newSentMap: Record<string, number> = {};
     const deltaItems: InvoiceItem[] = [];

     for (const item of cart) {
       const itemKey = `${item.itemId}::${item.selectedVariant || ''}::${(item.selectedModifiers || []).join('|')}::${item.itemNote || ''}`;
       newSentMap[itemKey] = (newSentMap[itemKey] || 0) + item.quantity;
       const alreadySentQty = prevSentMap[itemKey] || 0;
       const diffQty = item.quantity - alreadySentQty;
       if (diffQty > 0) {
         deltaItems.push({ ...item, quantity: diffQty, total: diffQty * item.price });
         prevSentMap[itemKey] = alreadySentQty + diffQty;
       }
     }

     // Nothing new to cook: do not print or create a second kitchen ticket.
     if (deltaItems.length === 0) {
       addToast(t('pos.already_sent_kitchen', 'Order already sent to kitchen'), 'info');
       return;
     }
     // Category/item rule: lines marked "direct bill" skip the kitchen.
     const itemsToFire = deltaItems.filter(lineNeedsKitchen);

     // Create sequential KOT number
     const kotCount = await db.kots.count();
     const seqKotNumber = `KOT-${String(kotCount + 1).padStart(3, '0')}`;

     let heldBillId = existingHeldBill?.id;
     const orderSource: 'device' | 'pc' = window.electron ? 'pc' : 'device';
     const deviceInfo: { deviceId?: string; deviceName?: string } = window.electron
       ? {}
       : { deviceId: SyncEngine.getDeviceId(), deviceName: SyncEngine.getDeviceName() };
     const tableZone = selectedTable?.zone
       || (settings.tables || []).find((t: any) => t.name === currentTableName)?.zone
       || existingHeldBill?.tableZone;
     if (currentTableName) {
       if (existingHeldBill) {
         await db.heldBills.update(existingHeldBill.id, {
           cartItems: cart,
           kitchenNote,
           orderType,
           customerId: customer.id !== '0' ? customer.id : null,
           tableName: currentTableName,
           tableZone,
           orderSource,
           ...deviceInfo,
           waiterName: user?.name || user?.username,
           kotStatus: 'sent',
           sentItemKeys: newSentMap,
           updatedAt: new Date(),
         });
       } else {
         const meta = createRecordMetadata();
         heldBillId = meta.id;
         await db.heldBills.add({
           ...meta,
           name: currentTableName,
           tableName: currentTableName,
           tableZone,
           orderSource,
           ...deviceInfo,
           cartItems: cart,
           customerId: customer.id !== '0' ? customer.id : null,
           orderType,
           kitchenNote,
           waiterName: user?.name || user?.username,
           kotStatus: 'sent',
           sentItemKeys: newSentMap,
           createdAt: new Date(),
         } as any);
       }
     }

     const kotMetadata = createRecordMetadata();
     if (settings.enableKds !== false && itemsToFire.length > 0) {
       // Look up item kitchen stations
       const itemDocs = await db.items.where('id').anyOf(itemsToFire.map(i => i.itemId)).toArray();
       const stationMap = new Map(itemDocs.map(d => [d.id, d.kitchenStation || 'kitchen']));

       // Persist KOT to db.kots for live Kitchen Display System (KDS)
       await db.kots.add({
         ...kotMetadata,
         kotNumber: seqKotNumber,
         tableName: currentTableName,
         heldBillId,
         orderType,
         ...deviceInfo,
         waiterName: user?.name || user?.username,
         kitchenNote,
         status: 'queued',
         createdAt: new Date(),
         items: itemsToFire.map(it => ({
           itemId: it.itemId,
           name: it.name,
           arabicName: it.arabicName,
           quantity: it.quantity,
           selectedVariant: it.selectedVariant,
           selectedModifiers: it.selectedModifiers,
           itemNote: it.itemNote,
           station: (it.kitchenStation || stationMap.get(it.itemId) || 'kitchen') as any,
           status: 'queued',
         })),
       });
     }

     if (itemsToFire.length > 0) {
     const kotTicket: Invoice = {
       id: kotMetadata.id,
       branchId: activeBranchId,
       updatedAt: new Date(),
       createdAt: new Date(),
       invoiceNumber: currentTableName ? `${seqKotNumber} (${currentTableName})` : seqKotNumber,
       customerName: customer.name,
       items: itemsToFire,
       subTotal: cartSubTotal,
       taxAmount: cartTax,
       discountAmount: cartDiscount,
       grandTotal: payableTotal,
       paidAmount: 0,
       remainingAmount: payableTotal,
       paymentMode: 'pay_later',
       paymentStatus: 'pending',
       orderType,
       tableNumber: orderType === 'dine_in' ? currentTableName : undefined,
       notes: kitchenNote,
     };

     // Print KOT ticket
     await generateKitchenTicketPDF(kotTicket, true);
     }
     setSessionSent(newSentMap);
     SyncEngine.syncNow().catch(() => {});

     if (itemsToFire.length === 0) {
       addToast(currentTableName
         ? `No kitchen items — saved for direct billing (${currentTableName})`
         : 'No kitchen items — use Payment to bill directly', 'success');
     } else {
       const destination = settings.enableKds !== false ? 'KDS & Kitchen Printer' : 'Kitchen Printer';
       addToast(
         currentTableName
           ? `${seqKotNumber} (${itemsToFire.length} item(s)) sent to ${destination} for ${currentTableName}`
           : `${seqKotNumber} sent to ${destination}`,
         'success'
       );
     }
   } catch (err) {
     console.error('KOT print error:', err);
     addToast('Failed to send KOT', 'error');
   }
 };

 const handleSelectDineInTable = async (tableName: string) => {
   setActiveTableName(tableName);
   setOrderType('dine_in');
   setIsTableModalOpen(false);
   const existing = await db.heldBills
     .where('branchId')
     .equals(activeBranchId)
     .filter(b => !b.deletedAt && (b.tableName === tableName || b.name === tableName))
     .first();
   if (existing) {
     if (cart.length === 0 || window.confirm(`Load active order for ${tableName} (${existing.cartItems.length} items)?`)) {
       setCart(await withResolvedKitchenFlags(existing.cartItems || []));
       setKitchenNote(existing.kitchenNote || '');
       setSessionSent(existing.sentItemKeys && Object.keys(existing.sentItemKeys).length > 0 ? { ...existing.sentItemKeys } : existing.kotStatus === 'sent' ? 'all' : null);
       if (existing.customerId && existing.customerId !== '0') {
         const cust = await db.customers.get(existing.customerId);
         if (cust) setCustomer(cust);
       }
       addToast(`Loaded active order for ${tableName}`, 'info');
     }
   } else {
     addToast(`Assigned to ${tableName}`, 'success');
   }
 };

 // Checkout is shown as a full page instead of a modal
 if (isCheckoutOpen) {
   return (
     <CheckoutModal
       isOpen={true}
       onClose={(success) => {
         setIsCheckoutOpen(false);
         if (success) {
           setCart([]); setCustomer({ name: 'Walk-in Customer', phone: '', id: '0', totalSpent: 0, balance: 0, vatNumber: '', branchId: '', updatedAt: new Date() });
           setSearch(''); setKitchenNote(''); setOrderType('dine_in'); setEditingInvoice(null); setActiveTableName(undefined);
           setDiscountValue(0); setRedeemedLoyaltyPoints(0); setCouponCode('');
         }
         setTimeout(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); }, 50);
       }}
       subTotal={cartSubTotal}
       items={cart}
       customerName={customer.name}
       customerId={customer.id}
       customerVatNumber={customer.vatNumber}
       notes={kitchenNote}
       orderType={orderType}
       tableNumber={activeTableName || selectedTable?.name || editingInvoice?.tableNumber}
       onConfirm={handleCheckoutComplete}
       invoiceNumber={editingInvoice?.invoiceNumber}
       showPayLater={!initState?.hidePayLater && !editingInvoice}
       initialDiscountValue={discountValue}
       initialDiscountType={discountType}
       initialPaymentMode={checkoutPaymentMode}
       kitchenItemsToPrint={kitchenItemsToPrint}
     />
   );
 }

 return (
  <div className="flex flex-col h-full gap-2 sm:gap-3 overflow-hidden relative">

    {/* TOP BAR: Branch, Shift Status, Integrated Search Bar, F1-F6 Shortcuts, Notifications & User */}
    <div className="flex items-center justify-between gap-2 shrink-0">
      <div className="flex items-center gap-1.5 sm:gap-2.5 flex-1 min-w-0">
        {/* Sidebar Toggle */}
        <button
          type="button"
          onClick={() => window.dispatchEvent(new CustomEvent('app:toggle-sidebar'))}
          title="Show or hide the menu"
          aria-label="Show or hide the menu"
          className="p-2 bg-white dark:bg-slate-900 rounded-xl border border-slate-200/80 dark:border-slate-800 text-slate-700 dark:text-slate-200 shadow-sm shrink-0 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
        >
          <Menu size={18} />
        </button>

        {editingInvoice && (
          <button
            type="button"
            onClick={() => navigate('/sales')}
            className="flex items-center gap-1.5 px-2.5 sm:px-3.5 py-2 sm:py-2.5 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 rounded-xl font-bold text-xs border border-slate-200/80 dark:border-slate-800 shadow-sm hover:bg-slate-50 shrink-0"
          >
            <ArrowLeft size={15} />
            <span className="hidden sm:inline">{t('common.back')}</span>
          </button>
        )}

        {/* Branch Selector Pill */}
        <div className="flex items-center gap-1.5 sm:gap-2.5 px-2.5 sm:px-4 py-2 sm:py-2.5 bg-white dark:bg-slate-900 rounded-xl border border-slate-200/80 dark:border-slate-800 shadow-sm text-slate-800 dark:text-slate-100 font-bold text-xs sm:text-sm shrink-0">
          <Store size={15} className="text-slate-500 dark:text-slate-400 shrink-0" />
          <span className="truncate max-w-[100px] sm:max-w-[160px]">{activeBranch?.name && activeBranch.name !== 'Default Store' ? activeBranch.name : 'Main Branch'}</span>
          <ChevronDown size={14} className="text-slate-400 shrink-0" />
        </div>

        {/* Shift Active Status Pill */}
        <button
          type="button"
          onClick={() => {
            if (settings.enableShiftManagement && !activeShift) {
              setShiftMode('open');
              setIsShiftModalOpen(true);
            } else {
              setIsShiftSummaryOpen(true);
            }
          }}
          title="View Live Shift Summary (X-Report) & Cash Drawer"
          className={clsx(
            "flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3.5 py-2 sm:py-2.5 rounded-xl text-xs font-bold border shadow-sm transition-colors shrink-0",
            (!settings.enableShiftManagement || activeShift)
              ? "bg-emerald-50/90 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400 border-emerald-200/70 dark:border-emerald-800/50"
              : "bg-rose-50 text-rose-600 dark:bg-rose-950/40 dark:text-rose-400 border-rose-200 dark:border-rose-800/50"
          )}
        >
          <span className={clsx(
            "w-2 h-2 sm:w-2.5 sm:h-2.5 rounded-full shrink-0",
            (!settings.enableShiftManagement || activeShift) ? "bg-emerald-500" : "bg-rose-500"
          )} />
          <span className="hidden sm:inline">
            {(!settings.enableShiftManagement || activeShift) ? t('pos.shift_active', 'Shift Active') : t('pos.shift_required', 'Shift Required')}
          </span>
          <span className="hidden md:inline text-[11px] font-medium text-emerald-600/80 dark:text-emerald-400/80 ml-0.5">
            {activeShift?.openTime
              ? new Date(activeShift.openTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
              : '08:45 AM'}
          </span>
        </button>

        {/* Integrated Top Search Bar (Visible on md+ screens right inside the top bar) */}
        <div className="hidden md:flex flex-1 min-w-[200px] max-w-xl items-center bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-sm pl-4 pr-1.5 py-1.5 focus-within:ring-2 focus-within:ring-blue-500/20 focus-within:border-blue-500 transition-all">
          <Search className="text-slate-400 mr-2.5 shrink-0" size={16} />
          <input
            ref={searchInputRef}
            type="text"
            placeholder={t('pos.search_placeholder', 'Search for items... (F2)')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                const code = search.trim();
                if (code) {
                  e.preventDefault();
                  handleBarcodeLookup(code);
                }
              }
            }}
            className="w-full bg-transparent dark:text-white outline-none font-medium text-xs sm:text-sm placeholder:text-slate-400"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              className="p-1 text-slate-400 hover:text-slate-600"
            >
              <X size={14} />
            </button>
          )}
          <button
            type="button"
            onClick={() => searchInputRef.current?.focus()}
            title="Scan Barcode"
            className="w-9 h-8 rounded-xl bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 text-slate-700 dark:text-slate-200 flex items-center justify-center shrink-0 ml-1 border border-slate-200/60 dark:border-slate-700"
          >
            <ScanBarcode size={16} />
          </button>
        </div>

        {isWaiterMode && (
          <button
            type="button"
            onClick={() => setSelectedTable(null)}
            className="flex items-center gap-1.5 px-2.5 sm:px-3.5 py-2 sm:py-2.5 bg-orange-50 dark:bg-orange-950/40 text-orange-600 dark:text-orange-400 rounded-xl font-bold text-xs border border-orange-200 dark:border-orange-800 shadow-sm shrink-0"
          >
            <UtensilsCrossed size={14} />
            <span className="truncate max-w-[90px] sm:max-w-none">{selectedTable ? selectedTable.name : 'Direct Order'}</span>
          </button>
        )}
      </div>

      {/* Right Top Action Cards + Notification & User Profile */}
      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
        <div className="hidden lg:flex items-center gap-1.5 xl:gap-2">
          <button
            type="button"
            onClick={() => searchInputRef.current?.focus()}
            className="flex flex-col items-center justify-center w-16 h-13 bg-white dark:bg-slate-900 hover:bg-blue-50/50 dark:hover:bg-slate-800 rounded-xl border border-slate-200/80 dark:border-slate-800 shadow-sm transition-all"
          >
            <ScanBarcode size={15} className="text-slate-700 dark:text-slate-300 mb-0.5" />
            <span className="text-[10px] font-bold text-slate-700 dark:text-slate-200 leading-none">Scan</span>
            <span className="text-[9px] text-slate-400 font-semibold mt-0.5">(F1)</span>
          </button>

          <button
            type="button"
            onClick={handleHoldBill}
            disabled={cart.length === 0}
            className="flex flex-col items-center justify-center w-16 h-13 bg-white dark:bg-slate-900 hover:bg-blue-50/50 dark:hover:bg-slate-800 disabled:opacity-50 rounded-xl border border-slate-200/80 dark:border-slate-800 shadow-sm transition-all"
          >
            <PauseCircle size={15} className="text-slate-700 dark:text-slate-300 mb-0.5" />
            <span className="text-[10px] font-bold text-slate-700 dark:text-slate-200 leading-none">Hold</span>
            <span className="text-[9px] text-slate-400 font-semibold mt-0.5">(F3)</span>
          </button>

          <button
            type="button"
            onClick={() => setIsHeldBillsOpen(true)}
            className="relative flex flex-col items-center justify-center w-16 h-13 bg-white dark:bg-slate-900 hover:bg-blue-50/50 dark:hover:bg-slate-800 rounded-xl border border-slate-200/80 dark:border-slate-800 shadow-sm transition-all"
          >
            <ClipboardList size={15} className="text-slate-700 dark:text-slate-300 mb-0.5" />
            <span className="text-[10px] font-bold text-slate-700 dark:text-slate-200 leading-none">Orders</span>
            <span className="text-[9px] text-slate-400 font-semibold mt-0.5">(F4)</span>
            {heldBills.length > 0 && (
              <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-blue-600 text-white text-[9px] font-bold flex items-center justify-center">
                {heldBills.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              if (cart.length === 0) {
                addToast(t('pos.empty_cart', 'Add an item to adjust price'), 'info');
                return;
              }
              const lastIdx = cart.length - 1;
              const current = cart[lastIdx];
              const input = window.prompt(`Enter new price for ${current.name}:`, String(current.price));
              if (input !== null) {
                const parsed = parseFloat(input);
                if (!isNaN(parsed) && parsed >= 0) updatePrice(lastIdx, parsed);
              }
            }}
            className="flex flex-col items-center justify-center w-16 h-13 bg-white dark:bg-slate-900 hover:bg-blue-50/50 dark:hover:bg-slate-800 rounded-xl border border-slate-200/80 dark:border-slate-800 shadow-sm transition-all"
          >
            <Tag size={15} className="text-slate-700 dark:text-slate-300 mb-0.5" />
            <span className="text-[10px] font-bold text-slate-700 dark:text-slate-200 leading-none">Price</span>
            <span className="text-[9px] text-slate-400 font-semibold mt-0.5">(F5)</span>
          </button>

          <button
            type="button"
            onClick={() => setIsDiscountModalOpen(true)}
            className={clsx(
              "flex flex-col items-center justify-center w-16 h-13 rounded-xl border shadow-sm transition-all",
              discountValue > 0
                ? "bg-emerald-50 border-emerald-300 text-emerald-700 dark:bg-emerald-950/40 dark:border-emerald-700 dark:text-emerald-300"
                : "bg-white dark:bg-slate-900 hover:bg-blue-50/50 dark:hover:bg-slate-800 border-slate-200/80 dark:border-slate-800 text-slate-700 dark:text-slate-200"
            )}
          >
            <Percent size={15} className="mb-0.5" />
            <span className="text-[10px] font-bold leading-none">Discount</span>
            <span className="text-[9px] opacity-60 font-semibold mt-0.5">(F6)</span>
          </button>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2">
          <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200/80 dark:border-slate-800 shadow-sm p-0.5 sm:p-1">
            <NotificationBell />
          </div>
          <div className="flex items-center gap-1 sm:gap-1.5 bg-white dark:bg-slate-900 rounded-full p-1 sm:pr-2.5 border border-slate-200/80 dark:border-slate-800 shadow-sm">
            <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
              <img src="https://api.dicebear.com/7.x/avataaars/svg?seed=Felix" alt="User" className="w-full h-full object-cover" />
            </div>
            <ChevronDown size={14} className="text-slate-400 hidden sm:block" />
          </div>
        </div>
      </div>
    </div>

    {/* MAIN WORKSPACE: Left Catalog & Right Cart */}
    <div className="flex-1 flex flex-col lg:flex-row gap-3 min-h-0 overflow-hidden">
      {/* LEFT COLUMN: Categories, Products Grid, Bottom Action Bar */}
      <div className={clsx(
        // Keep the bottom action bar above the fixed "View Cart" bar on phones and tablets
        "flex-1 flex flex-col gap-2.5 sm:gap-3 min-w-0 min-h-0 overflow-hidden pb-[calc(env(safe-area-inset-bottom)+132px)] md:pb-[92px] lg:pb-0"
      )}>
        {/* Mobile-only Search Bar (< md screens) */}
        <div className="flex md:hidden items-center gap-2 shrink-0">
          <div className="flex-1 relative flex items-center bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-sm px-3.5 py-2 focus-within:ring-2 focus-within:ring-blue-500/20 focus-within:border-blue-500 transition-all">
            <Search className="text-slate-400 mr-2.5 shrink-0" size={17} />
            <input
              type="text"
              placeholder={t('pos.search_placeholder', 'Search for items... (F2)')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  const code = search.trim();
                  if (code) {
                    e.preventDefault();
                    handleBarcodeLookup(code);
                  }
                }
              }}
              className="w-full bg-transparent dark:text-white outline-none font-medium text-xs placeholder:text-slate-400"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="p-1 text-slate-400 hover:text-slate-600"
              >
                <X size={15} />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={async () => {
              if (Capacitor.isNativePlatform() && settings?.scannerType !== 'hardware') {
                try {
                  await BarcodeScanner.requestPermissions();
                  const result = await BarcodeScanner.scan();
                  if (result.barcodes.length > 0) {
                    const rawVal = result.barcodes[0].rawValue;
                    if (rawVal) {
                      setSearch(rawVal);
                      handleBarcodeLookup(rawVal);
                    }
                  }
                } catch {
                  addToast('Camera scan failed', 'error');
                }
              } else {
                searchInputRef.current?.focus();
              }
            }}
            title="Scan Barcode"
            className="w-10 h-10 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-sm flex items-center justify-center shrink-0 transition-colors"
          >
            <ScanBarcode size={18} />
          </button>
        </div>

        {/* Horizontal Category Cards Row */}
        <div className="relative flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => slideCategories('left')}
            disabled={!canScrollCategoriesLeft}
            title="Slide categories left"
            aria-label="Slide categories left"
            className="w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-md flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-50 shrink-0 disabled:opacity-30 disabled:pointer-events-none"
          >
            <ChevronRight size={15} className="rotate-180" />
          </button>
          <div
            ref={categoriesScrollRef}
            onScroll={updateCategoriesScrollState}
            {...categorySlider}
            className="flex-1 flex items-center gap-2 overflow-x-auto pos-scrollbar py-0.5"
          >
            <button
              type="button"
              onClick={() => setSelectedCategoryId(null)}
              className={clsx(
                "px-3 sm:px-4 py-2 rounded-2xl border flex flex-col items-center justify-center gap-1 min-w-[68px] sm:min-w-[82px] h-[58px] sm:h-[66px] shrink-0 transition-all duration-200 shadow-sm",
                selectedCategoryId === null
                  ? "bg-blue-600 text-white border-blue-600 shadow-md shadow-blue-600/25"
                  : "bg-white dark:bg-slate-900 border-slate-200/80 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-blue-300"
              )}
            >
              <LayoutGrid size={18} className={selectedCategoryId === null ? "text-white" : "text-blue-600"} />
              <span className="text-[11px] sm:text-xs font-bold leading-tight">{t('common.all', 'All')}</span>
            </button>

            {sortedCategories?.map((cat: any) => (
              <button
                type="button"
                key={cat.id}
                onClick={() => setSelectedCategoryId(cat.id)}
                className={clsx(
                  "px-3 sm:px-4 py-2 rounded-2xl border flex flex-col items-center justify-center gap-1 min-w-[76px] sm:min-w-[92px] h-[58px] sm:h-[66px] shrink-0 transition-all duration-200 shadow-sm",
                  selectedCategoryId === cat.id
                    ? "bg-blue-600 text-white border-blue-600 shadow-md shadow-blue-600/25"
                    : "bg-white dark:bg-slate-900 border-slate-200/80 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-blue-300"
                )}
              >
                <span className="text-lg sm:text-xl leading-none">{cat.icon || getCategoryEmoji(cat.name)}</span>
                <span className="text-[11px] sm:text-xs font-bold leading-tight truncate max-w-[78px] sm:max-w-[90px]">{cat.name}</span>
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => slideCategories('right')}
            disabled={!canScrollCategoriesRight}
            title="Slide categories right"
            aria-label="Slide categories right"
            className="w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-md flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-50 shrink-0 disabled:opacity-30 disabled:pointer-events-none"
          >
            <ChevronRight size={15} />
          </button>
        </div>

        {/* Product Items Grid */}
        <div
          ref={itemsContainerRef}
          onScroll={handleScroll}
          className="flex-1 overflow-y-auto content-start pr-1 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-2.5 sm:gap-3 pos-scrollbar"
        >
          {items === undefined ? null : visibleItems.length === 0 ? (
            <div className="col-span-full flex flex-col items-center justify-center text-center h-full min-h-[200px] px-4 py-8">
              <div className="w-14 h-14 rounded-2xl bg-blue-50 dark:bg-blue-950/40 border border-blue-100 dark:border-blue-900 flex items-center justify-center text-blue-600 dark:text-blue-400 mb-3">
                <PackageOpen size={26} />
              </div>
              {debouncedSearch ? (
                <>
                  <p className="text-sm font-extrabold text-slate-800 dark:text-slate-100">
                    {t('pos.no_search_results', 'No items match your search')}
                  </p>
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400 mt-1 max-w-sm">
                    {t('pos.no_search_results_hint', 'Try a different search term, or clear the search box.')}
                  </p>
                </>
              ) : totalMenuItems === 0 ? (
                <>
                  <p className="text-sm font-extrabold text-slate-800 dark:text-slate-100">
                    {t('pos.no_menu_items', 'No items in the menu yet')}
                  </p>
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400 mt-1 max-w-sm">
                    {t('pos.no_menu_items_hint', 'Add items in Inventory or Menu. They will appear here for sale.')}
                  </p>
                  <button
                    type="button"
                    onClick={() => navigate('/inventory')}
                    className="mt-3 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-sm shadow-blue-600/20 transition-colors"
                  >
                    {settings.cafeMode
                      ? t('pos.go_to_menu', 'Go to Menu')
                      : t('pos.go_to_inventory', 'Go to Inventory')}
                  </button>
                </>
              ) : (
                <>
                  <p className="text-sm font-extrabold text-slate-800 dark:text-slate-100">
                    {t('pos.no_category_items', 'No items in this category')}
                  </p>
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400 mt-1 max-w-sm">
                    {t('pos.no_category_items_hint', 'Pick another category, or add items in Inventory or Menu.')}
                  </p>
                  <button
                    type="button"
                    onClick={() => setSelectedCategoryId(null)}
                    className="mt-3 px-4 py-2 rounded-xl bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 text-xs font-bold transition-colors"
                  >
                    {t('pos.show_all_items', 'Show all items')}
                  </button>
                </>
              )}
            </div>
          ) : visibleItems?.map((item: any) => (
            <div key={item.id} className="h-full">
              {(settings.cafeMode || item.image) ? (
                <ItemCard item={item} onClick={addToCart} />
              ) : (
                <CompactItemCard item={item} onClick={addToCart} />
              )}
            </div>
          ))}
        </div>

        {/* Bottom 6 Action Buttons Bar */}
        <div
          {...actionBarSlider}
          className={clsx(
            "flex sm:grid sm:grid-cols-6 gap-2 overflow-x-auto sm:overflow-visible no-scrollbar shrink-0 pt-0.5",
            isWaiterMode && "hidden"
          )}
        >
          <button
            type="button"
            onClick={handleHoldBill}
            disabled={cart.length === 0}
            className="min-w-[82px] sm:min-w-0 bg-white dark:bg-slate-900 hover:bg-blue-50/40 dark:hover:bg-slate-800 disabled:opacity-50 py-2.5 px-2.5 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-sm flex flex-col items-center justify-center gap-0.5 transition-all shrink-0"
          >
            <PauseCircle size={18} className="text-blue-600 dark:text-blue-400" />
            <span className="text-[11px] sm:text-xs font-bold text-slate-800 dark:text-slate-100 leading-tight">Hold</span>
            <span className="text-[9px] sm:text-[10px] text-slate-400 font-semibold hidden sm:inline">(F3)</span>
          </button>

          <button
            type="button"
            onClick={() => setIsHeldBillsOpen(true)}
            className="min-w-[82px] sm:min-w-0 bg-white dark:bg-slate-900 hover:bg-blue-50/40 dark:hover:bg-slate-800 py-2.5 px-2.5 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-sm flex flex-col items-center justify-center gap-0.5 transition-all relative shrink-0"
          >
            <PlayCircle size={18} className="text-blue-600 dark:text-blue-400" />
            <span className="text-[11px] sm:text-xs font-bold text-slate-800 dark:text-slate-100 leading-tight">Retrieve</span>
            <span className="text-[9px] sm:text-[10px] text-slate-400 font-semibold hidden sm:inline">(F4)</span>
            {heldBills.length > 0 && (
              <span className="absolute top-1.5 right-1.5 w-4 h-4 rounded-full bg-blue-600 text-white text-[9px] font-bold flex items-center justify-center">
                {heldBills.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              if (cart.length === 0) return;
              setCart([]);
              setDiscountValue(0);
              setCouponCode('');
              setKitchenNote('');
              setEditingInvoice(null);
              addToast(t('pos.cart_cleared', 'Order voided'), 'info');
            }}
            disabled={cart.length === 0}
            className="min-w-[82px] sm:min-w-0 bg-white dark:bg-slate-900 hover:bg-rose-50/40 dark:hover:bg-slate-800 disabled:opacity-50 py-2.5 px-2.5 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-sm flex flex-col items-center justify-center gap-0.5 transition-all shrink-0"
          >
            <XCircle size={18} className="text-rose-500" />
            <span className="text-[11px] sm:text-xs font-bold text-slate-800 dark:text-slate-100 leading-tight">Void</span>
            <span className="text-[9px] sm:text-[10px] text-slate-400 font-semibold hidden sm:inline">(F10)</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setSelectedReturnInvoice(null);
              setReturnSearchQuery('');
              setIsReturnModalOpen(true);
            }}
            className="min-w-[82px] sm:min-w-0 bg-white dark:bg-slate-900 hover:bg-blue-50/40 dark:hover:bg-slate-800 py-2.5 px-2.5 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-sm flex flex-col items-center justify-center gap-0.5 transition-all shrink-0"
          >
            <RotateCcw size={18} className="text-slate-700 dark:text-slate-300" />
            <span className="text-[11px] sm:text-xs font-bold text-slate-800 dark:text-slate-100 leading-tight">Return</span>
            <span className="text-[9px] sm:text-[10px] text-slate-400 font-semibold hidden sm:inline">(F7)</span>
          </button>

          <button
            type="button"
            disabled={cart.length === 0 || (settings.enableShiftManagement && !activeShift)}
            onClick={() => {
              setCheckoutPaymentMode('pay_later');
              setIsCheckoutOpen(true);
            }}
            className="min-w-[92px] sm:min-w-0 bg-white dark:bg-slate-900 hover:bg-blue-50/40 dark:hover:bg-slate-800 disabled:opacity-50 py-2.5 px-2.5 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-sm flex flex-col items-center justify-center gap-0.5 transition-all shrink-0"
          >
            <FileText size={18} className="text-slate-700 dark:text-slate-300" />
            <span className="text-[11px] sm:text-xs font-bold text-slate-800 dark:text-slate-100 leading-tight truncate">Sale Order</span>
            <span className="text-[9px] sm:text-[10px] text-slate-400 font-semibold hidden sm:inline">(Pay Later)</span>
          </button>

          <div className="relative min-w-[82px] sm:min-w-0 shrink-0">
            <button
              type="button"
              onClick={() => setIsMoreMenuOpen(prev => !prev)}
              className={clsx(
                "w-full h-full py-2.5 px-2.5 rounded-2xl border shadow-sm flex flex-col items-center justify-center gap-0.5 transition-all",
                isMoreMenuOpen
                  ? "bg-blue-50/90 dark:bg-blue-950/40 border-blue-400 dark:border-blue-600 text-blue-600 dark:text-blue-400 ring-2 ring-blue-500/20"
                  : "bg-white dark:bg-slate-900 hover:bg-blue-50/40 dark:hover:bg-slate-800 border-slate-200/80 dark:border-slate-800 text-slate-800 dark:text-slate-100"
              )}
            >
              <MoreHorizontal size={18} className="text-blue-600 dark:text-blue-400" />
              <div className="flex items-center gap-1">
                <span className="text-[11px] sm:text-xs font-bold leading-tight">More</span>
                <ChevronDown size={12} className={clsx("transition-transform", isMoreMenuOpen && "rotate-180")} />
              </div>
            </button>

            {isMoreMenuOpen && (
              <>
                <div
                  className="fixed inset-0 z-40"
                  onClick={() => setIsMoreMenuOpen(false)}
                />
                <div className="absolute bottom-full right-0 mb-2.5 w-72 sm:w-80 bg-white dark:bg-slate-800 rounded-2xl border border-slate-200/90 dark:border-slate-700 shadow-2xl p-2 z-50 grid grid-cols-2 gap-1">
                  {/* Column 1 / Item 1: Add Customer */}
                  <button
                    type="button"
                    onClick={() => {
                      setIsMoreMenuOpen(false);
                      setIsCustomerFormOpen(true);
                    }}
                    className="px-3 py-2.5 text-left text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-slate-700/80 rounded-xl flex items-center gap-2.5 transition-colors"
                  >
                    <User size={15} className="text-blue-600 dark:text-blue-400 shrink-0" />
                    <span className="truncate">Add Customer</span>
                  </button>

                  {/* Column 2 / Item 2: Print Receipt */}
                  <button
                    type="button"
                    onClick={() => {
                      setIsMoreMenuOpen(false);
                      handlePrintLastReceipt();
                    }}
                    className="px-3 py-2.5 text-left text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-slate-700/80 rounded-xl flex items-center gap-2.5 transition-colors"
                  >
                    <Printer size={15} className="text-blue-600 dark:text-blue-400 shrink-0" />
                    <span className="truncate">Print Receipt</span>
                  </button>

                  {/* Column 1 / Item 3: Apply Coupon */}
                  <button
                    type="button"
                    onClick={() => {
                      setIsMoreMenuOpen(false);
                      setIsDiscountModalOpen(true);
                    }}
                    className="px-3 py-2.5 text-left text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-slate-700/80 rounded-xl flex items-center gap-2.5 transition-colors"
                  >
                    <Ticket size={15} className="text-blue-600 dark:text-blue-400 shrink-0" />
                    <span className="truncate">Apply Coupon</span>
                  </button>

                  {/* Column 2 / Item 4: Refresh Products */}
                  <button
                    type="button"
                    onClick={() => {
                      setIsMoreMenuOpen(false);
                      setRefreshKey(prev => prev + 1);
                      SyncEngine.syncNow().catch(() => {});
                      addToast(t('pos.products_refreshed', 'Products refreshed'), 'success');
                    }}
                    className="px-3 py-2.5 text-left text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-slate-700/80 rounded-xl flex items-center gap-2.5 transition-colors"
                  >
                    <RefreshCw size={15} className="text-blue-600 dark:text-blue-400 shrink-0" />
                    <span className="truncate">Refresh Products</span>
                  </button>

                  {/* Column 1 / Item 5: Add Note */}
                  <button
                    type="button"
                    onClick={() => {
                      setIsMoreMenuOpen(false);
                      setIsNoteModalOpen(true);
                    }}
                    className="px-3 py-2.5 text-left text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-slate-700/80 rounded-xl flex items-center gap-2.5 transition-colors"
                  >
                    <StickyNote size={15} className="text-blue-600 dark:text-blue-400 shrink-0" />
                    <span className="truncate">Add Note</span>
                  </button>

                  {/* Column 2 / Item 6: Cash Drawer */}
                  <button
                    type="button"
                    onClick={async () => {
                      setIsMoreMenuOpen(false);
                      const saved = localStorage.getItem('printerConfig');
                      if (!saved) return addToast('No printer config found', 'error');
                      const config = JSON.parse(saved);
                      const receiptSlot = Array.isArray(config.slots) ? config.slots.find((s: any) => s.purpose === 'receipt' && s.enabled !== false) : null;
                      const drawerPrinter = receiptSlot?.printerName || config.thermal?.printerName;
                      if (window.electron?.openCashDrawer && drawerPrinter) {
                        const ok = await window.electron.openCashDrawer(drawerPrinter);
                        if (ok) addToast('Cash drawer opened', 'success');
                        else addToast('Failed to open drawer', 'error');
                      } else {
                        addToast('Cash drawer not configured', 'info');
                      }
                    }}
                    className="px-3 py-2.5 text-left text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-slate-700/80 rounded-xl flex items-center gap-2.5 transition-colors"
                  >
                    <Archive size={15} className="text-blue-600 dark:text-blue-400 shrink-0" />
                    <span className="truncate">Cash Drawer</span>
                  </button>

                  {/* Column 1 / Item 7: Open Calculator */}
                  <button
                    type="button"
                    onClick={() => {
                      setIsMoreMenuOpen(false);
                      setIsCalculatorOpen(true);
                    }}
                    className="px-3 py-2.5 text-left text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-slate-700/80 rounded-xl flex items-center gap-2.5 transition-colors"
                  >
                    <Calculator size={15} className="text-blue-600 dark:text-blue-400 shrink-0" />
                    <span className="truncate">Open Calculator</span>
                  </button>

                  {/* Column 2 / Item 8: POS Settings */}
                  <button
                    type="button"
                    onClick={() => {
                      setIsMoreMenuOpen(false);
                      navigate('/settings');
                    }}
                    className="px-3 py-2.5 text-left text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-slate-700/80 rounded-xl flex items-center gap-2.5 transition-colors"
                  >
                    <Settings size={15} className="text-blue-600 dark:text-blue-400 shrink-0" />
                    <span className="truncate">POS Settings</span>
                  </button>

                  {/* Column 1 / Item 9: Table Map */}
                  <button
                    type="button"
                    onClick={() => {
                      setIsMoreMenuOpen(false);
                      setIsTableModalOpen(true);
                    }}
                    className="px-3 py-2.5 text-left text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-slate-700/80 rounded-xl flex items-center gap-2.5 transition-colors"
                  >
                    <UtensilsCrossed size={15} className="text-blue-600 dark:text-blue-400 shrink-0" />
                    <span className="truncate">Table Map</span>
                  </button>

                  {/* Column 2 / Item 10: Print KOT */}
                  <button
                    type="button"
                    onClick={() => {
                      setIsMoreMenuOpen(false);
                      handleSendOrPrintKOT();
                    }}
                    className="px-3 py-2.5 text-left text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-slate-700/80 rounded-xl flex items-center gap-2.5 transition-colors"
                  >
                    <ChefHat size={15} className="text-orange-500 shrink-0" />
                    <span className="truncate">Send / Print KOT</span>
                  </button>

                  {/* Column 1-2 Full Width / Item 11: Live Shift Summary (X-Report) */}
                  <button
                    type="button"
                    onClick={() => {
                      setIsMoreMenuOpen(false);
                      setIsShiftSummaryOpen(true);
                    }}
                    className="col-span-2 px-3 py-2.5 text-left text-xs font-extrabold text-emerald-700 dark:text-emerald-300 bg-emerald-50/70 dark:bg-emerald-950/40 hover:bg-emerald-100/80 dark:hover:bg-emerald-900/50 rounded-xl flex items-center justify-between gap-2 transition-colors border border-emerald-200/70 dark:border-emerald-800/60 mt-0.5"
                  >
                    <span className="flex items-center gap-2">
                      <Banknote size={15} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
                      <span className="truncate">Shift Summary & Drawer Count (X-Report)</span>
                    </span>
                    <ChevronRight size={14} className="shrink-0" />
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Mobile & Tablet (< lg) "View Cart" Floating Bar */}
      {!isMobileCartOpen && (
        <button
          type="button"
          onClick={() => setIsMobileCartOpen(true)}
          className="lg:hidden fixed bottom-[calc(env(safe-area-inset-bottom)+70px)] md:bottom-4 right-3 left-3 md:left-[calc(var(--sb-w,0rem)+1rem)] bg-blue-600 hover:bg-blue-700 text-white rounded-2xl shadow-xl shadow-blue-600/30 px-4 py-3 flex items-center justify-between z-40 active:scale-[0.99] transition-all"
        >
          <div className="flex items-center gap-3">
            <div className="relative bg-white/20 p-2 rounded-xl">
              <ShoppingCart size={20} />
              {cart.length > 0 && (
                <span className="absolute -top-1.5 -right-1.5 bg-rose-500 text-white text-[10px] font-bold w-5 h-5 rounded-full flex items-center justify-center border-2 border-blue-600">
                  {cart.reduce((sum, item) => sum + item.quantity, 0)}
                </span>
              )}
            </div>
            <div className="text-left">
              <div className="font-bold text-sm leading-tight">View Cart ({cart.length})</div>
              <div className="text-[10px] text-blue-100 font-medium">Tap to review & checkout</div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="font-extrabold text-base sm:text-lg">{formatCurrency(payableTotal)}</span>
            <ArrowRight size={18} />
          </div>
        </button>
      )}

      {/* RIGHT COLUMN: Cart Panel + Bottom Order Type Selector */}
      {isMobileCartOpen && (
        <div
          onClick={() => setIsMobileCartOpen(false)}
          className="lg:hidden fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-[65]"
        />
      )}
      <div
        className={clsx(
          "lg:w-[340px] xl:w-[380px] 2xl:w-[410px] h-full shrink-0 flex flex-col gap-2.5 z-[70] lg:z-20",
          isMobileCartOpen
            ? "fixed inset-y-0 right-0 w-full sm:w-[400px] md:w-[460px] bg-[#f3f6fb] dark:bg-slate-950 p-3 pb-[calc(env(safe-area-inset-bottom)+12px)] shadow-2xl"
            : "hidden lg:flex relative"
        )}
      >
        {/* Main White Cart Card */}
        <div className="flex-1 bg-white dark:bg-slate-900 rounded-3xl border border-slate-200/80 dark:border-slate-800 shadow-sm flex flex-col min-h-0 overflow-hidden">
          {/* Parallel Multi-Tab Carts Switcher Bar (#1, #2, +) */}
          <div
            {...cartTabsSlider}
            className="px-3 pt-2.5 pb-1.5 bg-slate-50/80 dark:bg-slate-900/60 border-b border-slate-100 dark:border-slate-800/80 flex items-center gap-1.5 overflow-x-auto no-scrollbar"
          >
            {cartTabs.map((tab, idx) => {
              const isActive = tab.id === activeTabId;
              const itemCount = isActive ? cart.length : tab.cart.length;
              return (
                <div
                  key={tab.id}
                  onClick={() => handleSwitchCartTab(tab.id)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') handleSwitchCartTab(tab.id); }}
                  className={clsx(
                    "group flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-[11px] font-extrabold cursor-pointer transition-all shrink-0 border select-none",
                    isActive
                      ? "bg-blue-600 text-white border-blue-600 shadow-sm shadow-blue-600/20"
                      : "bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200/80 dark:border-slate-700 hover:border-blue-300"
                  )}
                >
                  <span>{tab.label || `#${idx + 1}`}</span>
                  {itemCount > 0 && (
                    <span
                      className={clsx(
                        "px-1.5 py-0.2 rounded-full text-[10px] font-black",
                        isActive
                          ? "bg-white/20 text-white"
                          : "bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400"
                      )}
                    >
                      {itemCount}
                    </span>
                  )}
                  {cartTabs.length > 1 && (
                    <button
                      type="button"
                      onClick={(e) => handleCloseCartTab(tab.id, e)}
                      title="Close Cart Tab"
                      className={clsx(
                        "ml-0.5 p-0.5 rounded-full transition-colors",
                        isActive
                          ? "hover:bg-white/20 text-white/80 hover:text-white"
                          : "hover:bg-rose-100 dark:hover:bg-rose-950/50 text-slate-400 hover:text-rose-600"
                      )}
                    >
                      <X size={11} />
                    </button>
                  )}
                </div>
              );
            })}
            <button
              type="button"
              onClick={handleAddCartTab}
              title="New Parallel Customer Cart Tab"
              className="flex items-center gap-1 px-2.5 py-1 rounded-xl text-[11px] font-extrabold bg-white dark:bg-slate-800 hover:bg-blue-50 dark:hover:bg-slate-700 text-blue-600 dark:text-blue-400 border border-dashed border-blue-300 dark:border-blue-800 transition-colors shrink-0"
            >
              <Plus size={12} strokeWidth={2.5} />
              <span>New</span>
            </button>
          </div>

          {/* Cart Header */}
          <div className="px-4 py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 relative">
            <div className="flex items-center gap-2 min-w-0">
              <ShoppingCart size={18} className="text-blue-600 dark:text-blue-400 shrink-0" />
              <h2 className="font-extrabold text-base text-slate-900 dark:text-white tracking-tight truncate min-w-0">
                {t('pos.cart', 'Cart')} ({cart.length})
              </h2>
              {orderType === 'dine_in' && (
                <button
                  type="button"
                  onClick={() => setIsTableModalOpen(true)}
                  title="Select Dine-In Table"
                  className={clsx(
                    "px-2.5 py-1 rounded-full text-[11px] font-bold flex items-center gap-1 border transition-colors truncate shrink-0 max-w-[120px] min-w-0",
                    activeTableName || selectedTable?.name
                      ? "bg-amber-50 text-amber-700 border-amber-300 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-700"
                      : "bg-slate-100 hover:bg-blue-50 text-slate-600 hover:text-blue-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700"
                  )}
                >
                  <UtensilsCrossed size={11} className="shrink-0" />
                  <span className="truncate">{activeTableName || selectedTable?.name || 'Table'}</span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {/* Quick KOT Print Button */}
              {cart.length > 0 && (
                <button
                  type="button"
                  onClick={handleSendOrPrintKOT}
                  title="Send / Print Kitchen Order Ticket (KOT)"
                  className="p-1.5 rounded-full bg-orange-50 hover:bg-orange-100 text-orange-600 dark:bg-orange-950/50 dark:text-orange-400 border border-orange-200/80 dark:border-orange-800 transition-colors"
                >
                  <ChefHat size={15} />
                </button>
              )}

              {/* Customer Pill Selector */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setShowCustomerSearch(prev => !prev)}
                  className={clsx(
                    "flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold border transition-colors",
                    customer.id !== '0'
                      ? "bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/50 dark:text-blue-300 dark:border-blue-800"
                      : "bg-slate-100 hover:bg-slate-200/70 text-slate-700 border-slate-200/60 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700"
                  )}
                >
                  <User size={13} />
                  <span className="truncate max-w-[100px]">
                    {customer.id !== '0' ? customer.name : t('dashboard.customer', 'Customer')}
                  </span>
                  {customer.id !== '0' && (customer.loyaltyPoints || 0) > 0 && (
                    <span className="px-1.5 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950/70 text-amber-700 dark:text-amber-300 text-[10px] font-black shrink-0">
                      ⭐ {customer.loyaltyPoints}
                    </span>
                  )}
                </button>

                {showCustomerSearch && (
                  <div className="absolute right-0 top-full mt-2 w-64 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-xl p-2.5 z-[100]">
                    <div className="flex items-center gap-1.5 mb-2">
                      <div className="relative flex-1">
                        <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                        <input
                          autoFocus
                          type="text"
                          value={customerSearchTerm}
                          onChange={(e) => setCustomerSearchTerm(e.target.value)}
                          placeholder={t('pos.walk_in_customer', 'Search customer...')}
                          className="w-full pl-8 pr-2 py-1.5 text-xs font-semibold bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl outline-none dark:text-white"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setShowCustomerSearch(false);
                          setIsCustomerFormOpen(true);
                        }}
                        className="p-1.5 bg-blue-600 text-white rounded-xl hover:bg-blue-700"
                        title="Add Customer"
                      >
                        <UserPlus size={14} />
                      </button>
                    </div>
                    <div className="max-h-48 overflow-y-auto custom-scrollbar space-y-1">
                      <button
                        type="button"
                        onClick={() => selectCustomer({ name: 'Walk-in Customer', phone: '', id: '0', totalSpent: 0, balance: 0, vatNumber: '', branchId: '', updatedAt: new Date() })}
                        className="w-full p-2 text-left text-xs font-bold rounded-xl hover:bg-slate-100 dark:hover:bg-slate-700 flex items-center justify-between text-slate-700 dark:text-slate-200"
                      >
                        <span>{t('pos.walk_in_customer', 'Walk-in Customer')}</span>
                        <span className="text-[10px] text-slate-400">Default</span>
                      </button>
                      {filteredCustomers?.map((c: any) => (
                        <button
                          type="button"
                          key={c.id}
                          onClick={() => selectCustomer(c)}
                          className="w-full p-2 text-left text-xs font-bold rounded-xl hover:bg-slate-100 dark:hover:bg-slate-700 flex items-center justify-between text-slate-800 dark:text-slate-100"
                        >
                          <div className="truncate pr-2">
                            <div className="truncate flex items-center gap-1.5">
                              <span>{c.name}</span>
                              {(c.loyaltyPoints || 0) > 0 && (
                                <span className="px-1.5 py-0.2 rounded-full bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 text-[9px] font-black">
                                  ⭐ {c.loyaltyPoints} pts
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] text-slate-400 font-medium">{c.phone || 'No phone'}</div>
                          </div>
                          {c.balance > 0 && (
                            <span className="text-[10px] text-rose-500 font-bold shrink-0">{formatCurrency(c.balance)}</span>
                          )}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => {
                  if (cart.length > 0) {
                    setCart([]);
                    setDiscountValue(0);
                  }
                }}
                title="Clear Cart"
                className="p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <MoreVertical size={16} />
              </button>

              {/* Mobile / Tablet Close Button */}
              <button
                type="button"
                onClick={() => setIsMobileCartOpen(false)}
                className="lg:hidden p-1.5 bg-slate-100 dark:bg-slate-800 rounded-full text-slate-600 dark:text-slate-300"
              >
                <X size={16} />
              </button>
            </div>
          </div>

          {editingInvoice && (
            <div className="mx-3 mt-2 px-3 py-2 bg-amber-500/10 border border-amber-500/20 rounded-xl flex items-center justify-between">
              <span className="text-[10px] font-bold text-amber-700 dark:text-amber-400 uppercase">
                {t('pos.editing_mode')} #{editingInvoice.invoiceNumber}
              </span>
              <button
                type="button"
                onClick={() => {
                  setEditingInvoice(null);
                  setCart([]);
                  setCustomer({ name: 'Walk-in Customer', phone: '', id: '0', totalSpent: 0, balance: 0, vatNumber: '', branchId: '', updatedAt: new Date() });
                }}
                className="text-amber-600 hover:bg-amber-500/20 p-1 rounded-lg"
              >
                <XCircle size={15} />
              </button>
            </div>
          )}

          {/* Cart Items Scroll List */}
          <div className="flex-1 overflow-y-auto px-3 py-2 divide-y divide-slate-100 dark:divide-slate-800/80 pos-scrollbar">
            {cart.map((item, index) => (
              <CartItem
                key={`${item.itemId}-${index}`}
                item={{ ...item, unit: item.unit || 'unit' }}
                onRemove={() => removeFromCart(index)}
                onUpdateQuantity={(qty) => updateQuantity(index, qty)}
                onUpdatePrice={(price) => updatePrice(index, price)}
                onFetchScaleWeight={() => fetchScaleWeight(index)}
                onSetSerial={() => {
                  setSerialPromptIndex(index);
                  setSerialPromptValue(item.serialNumber || '');
                }}
                onCustomize={() => {
                  const catalogItem = filteredItems.find(i => i.id === item.itemId);
                  setCustomizingItem({ item: catalogItem, cartIndex: index });
                  setCustomVariant(item.selectedVariant || '');
                  setCustomVariantPrice(item.price);
                  setCustomModifiers((item.selectedModifiers || []).map(m => ({ name: m, price: 0 })));
                  setCustomItemNote(item.itemNote || '');
                }}
                onOpenNumpad={(mode) => {
                  setNumpadTarget({
                    index,
                    mode,
                    value: String(mode === 'quantity' ? item.quantity : item.price),
                    itemName: item.name,
                  });
                }}
              />
            ))}

            {cart.length === 0 && (
              <div className="h-full flex flex-col items-center justify-center py-10 text-center">
                <div className="w-16 h-16 bg-slate-50 dark:bg-slate-800/60 rounded-full flex items-center justify-center text-slate-300 dark:text-slate-500 mb-3">
                  <ShoppingCart size={30} strokeWidth={1.5} />
                </div>
                <p className="text-xs font-semibold text-slate-400 dark:text-slate-500">{t('pos.empty_cart', 'Your cart is empty')}</p>
              </div>
            )}
          </div>

          {/* Cart Totals & Payment Button Footer */}
          <div className="p-4 border-t border-slate-100 dark:border-slate-800 space-y-3 bg-white dark:bg-slate-900">
            {kitchenNote && (
              <button
                type="button"
                onClick={() => setIsNoteModalOpen(true)}
                className="w-full px-3 py-1.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-800/50 text-left flex items-center justify-between gap-2 text-xs text-amber-800 dark:text-amber-300"
              >
                <span className="truncate font-medium">📝 {kitchenNote}</span>
                <span className="text-[10px] font-bold uppercase shrink-0">Edit</span>
              </button>
            )}

            {/* Customer Loyalty Points Quick-Redeem Banner */}
            {customer.id !== '0' && (customer.loyaltyPoints || 0) > 0 && cart.length > 0 && (
              <div className="px-3 py-2 rounded-2xl bg-gradient-to-r from-amber-50 to-orange-50/70 dark:from-amber-950/40 dark:to-orange-950/30 border border-amber-200/80 dark:border-amber-800/60 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[11px] font-extrabold text-amber-900 dark:text-amber-200 flex items-center gap-1">
                    <Sparkles size={12} className="text-amber-500 shrink-0" />
                    <span className="truncate">
                      {customer.loyaltyPoints} Loyalty Pts ({formatCurrency((customer.loyaltyPoints || 0) * (settings.loyaltyPointValue ?? 0.05))})
                    </span>
                  </div>
                  <div className="text-[10px] text-amber-700/80 dark:text-amber-400/80 font-medium">
                    {redeemedLoyaltyPoints > 0
                      ? `Redeemed ${redeemedLoyaltyPoints} pts (-${formatCurrency(discountValue)})`
                      : `Earn +${Math.floor(payableTotal)} pts on this sale`}
                  </div>
                </div>
                {redeemedLoyaltyPoints > 0 ? (
                  <button
                    type="button"
                    onClick={() => {
                      setRedeemedLoyaltyPoints(0);
                      setDiscountValue(0);
                      addToast('Loyalty points redemption cancelled', 'info');
                    }}
                    className="px-2.5 py-1 rounded-xl bg-white dark:bg-slate-800 text-rose-600 dark:text-rose-400 text-[10px] font-extrabold border border-rose-200 dark:border-rose-800 shrink-0"
                  >
                    Undo
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      const ptVal = settings.loyaltyPointValue ?? 0.05;
                      const maxDiscount = Math.min(cartSubTotal, (customer.loyaltyPoints || 0) * ptVal);
                      const ptsUsed = Math.ceil(maxDiscount / ptVal);
                      if (maxDiscount <= 0) return;
                      setDiscountType('fixed');
                      setDiscountValue(Math.round(maxDiscount * 100) / 100);
                      setRedeemedLoyaltyPoints(ptsUsed);
                      addToast(`Redeemed ${ptsUsed} points for ${formatCurrency(maxDiscount)} off!`, 'success');
                    }}
                    className="px-2.5 py-1 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-[10px] font-extrabold shadow-sm shrink-0 transition-colors"
                  >
                    Redeem
                  </button>
                )}
              </div>
            )}
            <div className="space-y-2 text-xs sm:text-sm">
              {/* Subtotal */}
              <div className="flex justify-between items-center text-slate-600 dark:text-slate-400 font-medium">
                <span>{t('pos.subtotal', 'Subtotal')}</span>
                <span className="font-bold text-slate-900 dark:text-white">{formatCurrency(cartSubTotal)}</span>
              </div>

              {/* Discount Row */}
              <button
                type="button"
                onClick={() => setIsDiscountModalOpen(true)}
                className="w-full flex justify-between items-center text-slate-600 dark:text-slate-400 hover:text-emerald-600 transition-colors font-medium"
              >
                <span className="flex items-center gap-1.5">
                  <Tag size={13} className="text-emerald-500" />
                  <span>
                    {t('pos.discount', 'Discount')}
                    {discountType === 'percentage' && discountValue > 0 ? ` (${discountValue}%)` : ''}
                  </span>
                </span>
                <span className="font-bold text-emerald-600 dark:text-emerald-400">
                  -{formatCurrency(cartDiscount)}
                </span>
              </button>

              {/* VAT Row */}
              <div className="flex justify-between items-center text-slate-600 dark:text-slate-400 font-medium">
                <span className="flex items-center gap-1.5">
                  <Percent size={13} className="text-slate-400" />
                  <span>{settings.taxName || 'VAT'} ({GLOBAL_TAX_RATE}%)</span>
                </span>
                <span className="font-bold text-slate-900 dark:text-white">{formatCurrency(cartTax)}</span>
              </div>
            </div>

            {/* Highlighted Total Box */}
            <div className="flex justify-between items-center px-4 py-3 rounded-2xl bg-blue-50/80 dark:bg-slate-800/90 border border-blue-100/80 dark:border-slate-700">
              <span className="font-extrabold text-base text-slate-800 dark:text-slate-100">
                {t('pos.total', 'Total')}
              </span>
              <span className="font-extrabold text-xl sm:text-2xl text-slate-900 dark:text-white tracking-tight">
                {formatCurrency(payableTotal)}
              </span>
            </div>

            {/* One-Tap Quick Cash & Denomination Pills Bar */}
            {!isWaiterMode && cart.length > 0 && payableTotal > 0 && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[10px] font-extrabold uppercase tracking-wider text-slate-400 dark:text-slate-500 px-0.5">
                  <span className="flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                    <Banknote size={12} />
                    <span>One-Tap Quick Cash (F12)</span>
                  </span>
                  <span>Instant Receipt</span>
                </div>
                <div className="grid grid-cols-5 gap-1.5">
                  <button
                    type="button"
                    disabled={isQuickCashProcessing || (settings.enableShiftManagement && !activeShift)}
                    onClick={() => handleQuickCashCheckout(payableTotal)}
                    title="Instant Exact Cash Checkout (F12)"
                    className="col-span-1 py-2 px-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-extrabold text-[11px] shadow-sm shadow-emerald-600/20 active:scale-95 transition-all truncate"
                  >
                    Exact
                  </button>
                  {[50, 100, 200, 500].map((denom) => {
                    const isEnough = denom >= payableTotal;
                    return (
                      <button
                        key={denom}
                        type="button"
                        disabled={!isEnough || isQuickCashProcessing || (settings.enableShiftManagement && !activeShift)}
                        onClick={() => handleQuickCashCheckout(denom)}
                        title={
                          isEnough
                            ? `Quick Cash ${denom} (Change: ${formatCurrency(denom - payableTotal)})`
                            : `Amount below total (${formatCurrency(payableTotal)})`
                        }
                        className={clsx(
                          "py-2 px-1.5 rounded-xl font-extrabold text-xs border transition-all active:scale-95 truncate",
                          isEnough
                            ? "bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:hover:bg-emerald-900/60 dark:text-emerald-300 dark:border-emerald-800/80"
                            : "bg-slate-50 text-slate-300 border-slate-100 dark:bg-slate-800/40 dark:text-slate-600 dark:border-slate-800 cursor-not-allowed"
                        )}
                      >
                        {denom}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Proceed to Payment Button */}
            {isWaiterMode ? (
              <button
                type="button"
                onClick={async () => {
                  if (cart.length === 0) return;
                  try {
                    const tableName = selectedTable?.name ?? 'No Table';
                    const billName = selectedTable ? selectedTable.name : `Order ${Date.now()}`;
                    const existing = selectedTable
                      ? await db.heldBills.where('branchId').equals(activeBranchId).filter(b => !b.deletedAt && (b.tableName === selectedTable.name || b.name === selectedTable.name)).first()
                      : null;
                    const metadata = createRecordMetadata();
                    const heldBillId = existing ? existing.id : metadata.id;

                    // Delta items: only items new or increased since the last KOT
                    const sentKeys = existing?.sentItemKeys || {};
                    const alreadySentToKitchen = !!(existing && (existing.kotStatus === 'sent' || Object.keys(sentKeys).length > 0));
                    // Old bill marked as sent but with no item list: treat it as fully in the kitchen.
                    if (alreadySentToKitchen && Object.keys(sentKeys).length === 0) {
                      addToast('Order already sent to kitchen', 'info');
                      return;
                    }
                    const prevSentMap: Record<string, number> = { ...sentKeys };
                    const newSentMap: Record<string, number> = {};
                    const deltaItems: typeof cart = [];
                    for (const item of cart) {
                      const itemKey = `${item.itemId}::${item.selectedVariant || ''}::${(item.selectedModifiers || []).join('|')}::${item.itemNote || ''}`;
                      newSentMap[itemKey] = (newSentMap[itemKey] || 0) + item.quantity;
                      const alreadySentQty = prevSentMap[itemKey] || 0;
                      const diffQty = item.quantity - alreadySentQty;
                      if (diffQty > 0) {
                        deltaItems.push({ ...item, quantity: diffQty, total: diffQty * item.price });
                        prevSentMap[itemKey] = alreadySentQty + diffQty;
                      }
                    }
                    // Nothing new to cook: do not create or print a second kitchen ticket.
                    if (deltaItems.length === 0) {
                      addToast('Order already sent to kitchen', 'info');
                      return;
                    }
                    // Category/item rule: lines marked "direct bill" skip the kitchen.
                    const itemsToFire = deltaItems.filter(lineNeedsKitchen);

                    const deviceOrderSource: 'device' | 'pc' = window.electron ? 'pc' : 'device';
                    const deviceInfo: { deviceId?: string; deviceName?: string } = window.electron
                      ? {}
                      : { deviceId: SyncEngine.getDeviceId(), deviceName: SyncEngine.getDeviceName() };
                    const deviceTableZone = selectedTable?.zone
                      || (settings.tables || []).find((t: any) => t.name === selectedTable?.name)?.zone
                      || existing?.tableZone;

                    if (existing) {
                      await db.heldBills.update(existing.id, {
                        cartItems: cart,
                        kitchenNote,
                        orderType,
                        updatedAt: new Date(),
                        deletedAt: undefined,
                        tableName,
                        tableZone: deviceTableZone,
                        orderSource: deviceOrderSource,
                        ...deviceInfo,
                        tableCapacity: selectedTable?.capacity,
                        waiterName: user?.name || user?.username,
                        kotStatus: 'sent',
                        sentItemKeys: newSentMap,
                      });
                    } else {
                      await db.heldBills.add({
                        ...metadata,
                        name: billName,
                        cartItems: cart,
                        customerId: customer.id,
                        orderType,
                        kitchenNote,
                        tableZone: deviceTableZone,
                        orderSource: deviceOrderSource,
                        ...deviceInfo,
                        waiterName: user?.name || user?.username,
                        kotStatus: 'sent',
                        sentItemKeys: newSentMap,
                        createdAt: new Date(),
                        tableName,
                        tableCapacity: selectedTable?.capacity,
                      });
                    }

                    if (settings.enableKds !== false && itemsToFire.length > 0) {
                      // Create a KOT so the Kitchen Display (KDS) shows the order
                      const kotCount = await db.kots.count();
                      const seqKotNumber = `KOT-${String(kotCount + 1).padStart(3, '0')}`;
                      const itemDocs = await db.items.where('id').anyOf(itemsToFire.map(i => i.itemId)).toArray();
                      const stationMap = new Map(itemDocs.map(d => [d.id, d.kitchenStation || 'kitchen']));
                      await db.kots.add({
                        ...createRecordMetadata(),
                        kotNumber: seqKotNumber,
                        tableName: selectedTable?.name,
                        heldBillId,
                        orderType,
                        ...deviceInfo,
                        waiterName: user?.name || user?.username,
                        kitchenNote,
                        status: 'queued',
                        createdAt: new Date(),
                        items: itemsToFire.map(it => ({
                          itemId: it.itemId,
                          name: it.name,
                          arabicName: it.arabicName,
                          quantity: it.quantity,
                          selectedVariant: it.selectedVariant,
                          selectedModifiers: it.selectedModifiers,
                          itemNote: it.itemNote,
                          station: (it.kitchenStation || stationMap.get(it.itemId) || 'kitchen') as any,
                          status: 'queued',
                        })),
                      });
                    }

                    SyncEngine.syncNow().catch(() => {});
                    addToast(itemsToFire.length > 0 ? 'Order sent to kitchen!' : 'Order sent (direct bill)', 'success');
                    setCart([]);
                    setKitchenNote('');
                    setActiveTableName(undefined);
                    setIsMobileCartOpen(false);
                    setSelectedTable(null);
                  } catch {
                    addToast('Failed to send order', 'error');
                  }
                }}
                disabled={cart.length === 0}
                className="w-full py-3.5 px-5 rounded-2xl bg-orange-500 hover:bg-orange-600 disabled:bg-slate-300 dark:disabled:bg-slate-800 disabled:cursor-not-allowed text-white font-bold text-sm sm:text-base shadow-lg shadow-orange-500/25 flex items-center justify-center gap-2.5 active:scale-[0.99] transition-all"
              >
                <SendHorizontal size={18} />
                <span>Send to Kitchen</span>
                <ArrowRight size={18} />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  if (settings.enableSerialTracking) {
                    const missingSerial = cart.find(i => i.trackSerial && !i.serialNumber);
                    if (missingSerial) {
                      addToast(t('pos.serial_missing_error', `Please provide a serial number for ${missingSerial.name}`), 'error');
                      return;
                    }
                  }
                  setCheckoutPaymentMode('cash');
                  setIsCheckoutOpen(true);
                }}
                disabled={cart.length === 0 || (settings.enableShiftManagement && !activeShift)}
                className="w-full py-3.5 px-5 rounded-2xl bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 dark:disabled:bg-slate-800 disabled:text-slate-500 disabled:shadow-none disabled:cursor-not-allowed text-white font-bold text-sm sm:text-base shadow-lg shadow-blue-600/30 flex items-center justify-center gap-2.5 active:scale-[0.99] transition-all"
              >
                <CreditCard size={18} />
                <span>{t('pos.proceed_to_payment', 'Proceed to Payment')}</span>
                <ArrowRight size={18} />
              </button>
            )}
          </div>
        </div>

        {/* Bottom Order Type Selector Pill Bar: Dine-In | Takeaway | Delivery */}
        <div className="bg-white dark:bg-slate-900 p-1.5 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-sm grid grid-cols-3 gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              setOrderType('dine_in');
              setIsTableModalOpen(true);
            }}
            className={clsx(
              "py-2.5 px-3 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 transition-all",
              orderType === 'dine_in'
                ? "bg-blue-600 text-white shadow-md shadow-blue-600/25"
                : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            )}
          >
            <UtensilsCrossed size={14} />
            <span className="truncate">{activeTableName ? `Dine-In (${activeTableName})` : 'Dine-In'}</span>
          </button>

          <button
            type="button"
            onClick={() => setOrderType('parcel')}
            className={clsx(
              "py-2.5 px-3 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 transition-all",
              (orderType === 'parcel' || orderType === 'pickup')
                ? "bg-blue-600 text-white shadow-md shadow-blue-600/25"
                : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            )}
          >
            <ShoppingBag size={14} />
            <span>Takeaway</span>
          </button>

          <button
            type="button"
            onClick={() => setOrderType('delivery')}
            className={clsx(
              "py-2.5 px-3 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 transition-all",
              orderType === 'delivery'
                ? "bg-blue-600 text-white shadow-md shadow-blue-600/25"
                : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            )}
          >
            <Bike size={14} />
            <span>Delivery</span>
          </button>
        </div>
      </div>
    </div>

 <Modal isOpen={isDiscountModalOpen} onClose={() => setIsDiscountModalOpen(false)} title={t('pos.discount', 'Apply Coupon / Loyalty / Discount')}>
   <div className="p-4 space-y-4">
     {/* Saved Promo Coupons Bar */}
     <div className="space-y-2">
       <div className="flex items-center justify-between">
         <label className="text-xs font-extrabold text-slate-600 dark:text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
           <Ticket size={14} className="text-blue-600 dark:text-blue-400" />
           <span>Saved Promo Coupons</span>
         </label>
         <button
           type="button"
           onClick={() => setShowPromoCreator(prev => !prev)}
           className="text-[11px] font-bold text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-1"
         >
           <Plus size={12} />
           <span>{showPromoCreator ? 'Close Creator' : 'New Coupon'}</span>
         </button>
       </div>

       {/* Create New Saved Promo Coupon Inline Form */}
       {showPromoCreator && (
         <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 space-y-2.5">
           <div className="text-[11px] font-extrabold text-slate-700 dark:text-slate-200">Create Reusable Promo Coupon</div>
           <div className="grid grid-cols-3 gap-2">
             <input
               type="text"
               value={newPromoCode}
               onChange={(e) => setNewPromoCode(e.target.value.toUpperCase().replace(/\s+/g, ''))}
               placeholder="CODE (e.g. EID20)"
               className="p-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-extrabold uppercase outline-none dark:text-white"
             />
             <select
               value={newPromoType}
               onChange={(e) => setNewPromoType(e.target.value as 'percentage' | 'fixed')}
               className="p-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-bold outline-none dark:text-white"
             >
               <option value="percentage">Percentage (%)</option>
               <option value="fixed">Fixed ({settings.currency})</option>
             </select>
             <input
               type="number"
               min={1}
               value={newPromoValue}
               onChange={(e) => setNewPromoValue(e.target.value)}
               placeholder="Value (e.g. 20)"
               className="p-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-extrabold outline-none dark:text-white"
             />
           </div>
           <div className="flex justify-end">
             <button
               type="button"
               onClick={() => {
                 const cleanCode = newPromoCode.trim().toUpperCase();
                 const val = parseFloat(newPromoValue);
                 if (!cleanCode || isNaN(val) || val <= 0) {
                   addToast('Enter a valid coupon code and value', 'warning');
                   return;
                 }
                 const existingList = settings.promoCoupons || [];
                 const updated = [
                   ...existingList.filter(c => c.code !== cleanCode),
                   { code: cleanCode, type: newPromoType, value: val }
                 ];
                 updateSettings({ promoCoupons: updated });
                 setNewPromoCode('');
                 setNewPromoValue('');
                 setShowPromoCreator(false);
                 addToast(`Saved promo coupon ${cleanCode}`, 'success');
               }}
               className="px-3.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-extrabold"
             >
               Save Coupon
             </button>
           </div>
         </div>
       )}

       {/* Saved Coupon Chips */}
       <div className="flex flex-wrap gap-1.5">
         {(settings.promoCoupons || []).map((promo) => {
           const isApplied = couponCode === promo.code && discountValue === promo.value && discountType === promo.type;
           return (
             <div
               key={promo.code}
               className={clsx(
                 "group flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-extrabold transition-all cursor-pointer",
                 isApplied
                   ? "bg-emerald-600 text-white border-emerald-600 shadow-sm"
                   : "bg-slate-50 hover:bg-blue-50 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700"
               )}
               onClick={() => {
                 if (promo.minOrderAmount && cartSubTotal < promo.minOrderAmount) {
                   addToast(`Coupon ${promo.code} requires minimum order of ${formatCurrency(promo.minOrderAmount)}`, 'warning');
                   return;
                 }
                 setCouponCode(promo.code);
                 setDiscountType(promo.type);
                 setDiscountValue(promo.value);
                 setRedeemedLoyaltyPoints(0);
                 addToast(
                   `Applied ${promo.code} (${promo.type === 'percentage' ? `${promo.value}%` : formatCurrency(promo.value)} off)`,
                   'success'
                 );
               }}
             >
               <span>🏷️ {promo.code}</span>
               <span className={clsx("text-[10px] px-1.5 py-0.2 rounded-md", isApplied ? "bg-white/20 text-white" : "bg-blue-100/80 dark:bg-blue-950 text-blue-700 dark:text-blue-300")}>
                 {promo.type === 'percentage' ? `${promo.value}%` : formatCurrency(promo.value)}
               </span>
               <button
                 type="button"
                 title="Remove saved coupon"
                 onClick={(e) => {
                   e.stopPropagation();
                   updateSettings({
                     promoCoupons: (settings.promoCoupons || []).filter(c => c.code !== promo.code)
                   });
                 }}
                 className={clsx("opacity-60 hover:opacity-100 ml-0.5", isApplied ? "text-white" : "text-slate-400 hover:text-rose-500")}
               >
                 <X size={11} />
               </button>
             </div>
           );
         })}
       </div>
     </div>

     <div>
       <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1.5">
         Enter Coupon Code
       </label>
       <div className="flex gap-2">
         <input
           type="text"
           value={couponCode}
           onChange={(e) => setCouponCode(e.target.value.toUpperCase())}
           placeholder="e.g. WELCOME10, VIP20"
           className="flex-1 p-2.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl font-bold text-sm uppercase outline-none focus:ring-2 focus:ring-blue-500 dark:text-white"
         />
         <button
           type="button"
           onClick={() => {
             const code = couponCode.trim().toUpperCase();
             if (!code) return;
             const savedPromo = (settings.promoCoupons || []).find(p => p.code === code);
             if (savedPromo) {
               if (savedPromo.minOrderAmount && cartSubTotal < savedPromo.minOrderAmount) {
                 addToast(`Coupon ${savedPromo.code} requires minimum order of ${formatCurrency(savedPromo.minOrderAmount)}`, 'warning');
                 return;
               }
               setDiscountType(savedPromo.type);
               setDiscountValue(savedPromo.value);
               setRedeemedLoyaltyPoints(0);
               addToast(`Coupon ${savedPromo.code} applied!`, 'success');
               return;
             }
             const match = code.match(/(\d+)/);
             if (match) {
               setDiscountType('percentage');
               setDiscountValue(Math.min(100, parseInt(match[1], 10)));
               setRedeemedLoyaltyPoints(0);
               addToast(`Coupon ${code} applied!`, 'success');
             } else {
               setDiscountType('percentage');
               setDiscountValue(10);
               setRedeemedLoyaltyPoints(0);
               addToast(`Coupon ${code} applied (10% off)!`, 'success');
             }
           }}
           className="px-4 py-2 bg-slate-900 dark:bg-slate-700 text-white rounded-xl text-xs font-bold hover:bg-slate-800"
         >
           Redeem
         </button>
       </div>
     </div>

     <div className="flex bg-slate-100 dark:bg-slate-800 p-1 rounded-xl">
       <button
         type="button"
         onClick={() => setDiscountType('percentage')}
         className={clsx(
           "flex-1 py-2 rounded-lg text-xs font-bold transition-colors",
           discountType === 'percentage' ? "bg-white dark:bg-slate-700 text-blue-600 dark:text-white shadow-sm" : "text-slate-600 dark:text-slate-400"
         )}
       >
         Percentage (%)
       </button>
       <button
         type="button"
         onClick={() => setDiscountType('fixed')}
         className={clsx(
           "flex-1 py-2 rounded-lg text-xs font-bold transition-colors",
           discountType === 'fixed' ? "bg-white dark:bg-slate-700 text-blue-600 dark:text-white shadow-sm" : "text-slate-600 dark:text-slate-400"
         )}
       >
         Fixed Amount ({settings.currency})
       </button>
     </div>
     <div>
       <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1.5">
         {discountType === 'percentage' ? 'Discount Percentage (%)' : `Discount Amount (${settings.currency})`}
       </label>
       <input
         autoFocus
         type="number"
         min={0}
         value={discountValue || ''}
         onChange={(e) => setDiscountValue(Math.max(0, parseFloat(e.target.value) || 0))}
         onKeyDown={(e) => { if (e.key === 'Enter') setIsDiscountModalOpen(false); }}
         placeholder="0"
         className="w-full p-3 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl font-bold text-lg outline-none focus:ring-2 focus:ring-blue-500 dark:text-white"
       />
     </div>
     <div className="flex justify-end gap-2 pt-2">
       <button
         type="button"
         onClick={() => { setDiscountValue(0); setCouponCode(''); setIsDiscountModalOpen(false); }}
         className="px-4 py-2 rounded-xl text-xs font-bold text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
       >
         Clear
       </button>
       <button
         type="button"
         onClick={() => setIsDiscountModalOpen(false)}
         className="px-5 py-2 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white shadow-md shadow-blue-600/20"
       >
         Apply
       </button>
     </div>
   </div>
 </Modal>

 <Modal isOpen={isNoteModalOpen} onClose={() => setIsNoteModalOpen(false)} title={t('pos.add_note', 'Add Order / Kitchen Note')}>
   <div className="p-4 space-y-4">
     <div>
       <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1.5">
         Order Note / Special Instructions
       </label>
       <textarea
         autoFocus
         rows={3}
         value={kitchenNote}
         onChange={(e) => setKitchenNote(e.target.value)}
         placeholder={t('pos.kitchen_notes', 'e.g. No onions, extra spicy, pack separately...')}
         className="w-full p-3 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl font-medium text-sm outline-none focus:ring-2 focus:ring-blue-500 dark:text-white resize-none"
       />
     </div>
     <div className="flex justify-end gap-2">
       <button
         type="button"
         onClick={() => { setKitchenNote(''); setIsNoteModalOpen(false); }}
         className="px-4 py-2 rounded-xl text-xs font-bold text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
       >
         Clear Note
       </button>
       <button
         type="button"
         onClick={() => {
           setIsNoteModalOpen(false);
           if (kitchenNote.trim()) addToast('Note saved to order', 'success');
         }}
         className="px-5 py-2 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white shadow-md shadow-blue-600/20"
       >
         Save Note
       </button>
     </div>
   </div>
 </Modal>

 <Modal
   isOpen={isCalculatorOpen}
   onClose={() => setIsCalculatorOpen(false)}
   title="POS Calculator"
   maxWidth="sm"
   className="!rounded-3xl border border-slate-200/80 dark:border-slate-800 shadow-2xl"
 >
   <div className="p-5 bg-slate-50/50 dark:bg-slate-900 space-y-4">
     {/* Digital Display Screen */}
     <div className="bg-gradient-to-br from-[#141b2d] to-slate-900 text-white p-5 rounded-2xl shadow-inner border border-slate-800 flex flex-col justify-between min-h-[104px]">
       <div className="flex items-center justify-between text-xs text-slate-400 font-mono h-5">
         <span className="uppercase tracking-wider text-[10px] font-sans font-bold text-blue-400">
           {settings.currency || 'SAR'}
         </span>
         <span>
           {calcPrev !== null && calcOp ? `${calcPrev} ${calcOp}` : '\u00A0'}
         </span>
       </div>
       <div className="text-4xl font-extrabold tracking-tight text-right font-mono truncate mt-1">
         {calcDisplay}
       </div>
     </div>

     {/* Quick Actions Row */}
     <div className="flex gap-2">
       <button
         type="button"
         onClick={() => {
           navigator.clipboard?.writeText(calcDisplay);
           addToast(`Copied ${calcDisplay}`, 'info');
         }}
         className="flex-1 py-2 px-3 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 transition-colors"
       >
         Copy Result
       </button>
       <button
         type="button"
         onClick={() => {
           const val = parseFloat(calcDisplay);
           if (!isNaN(val) && val >= 0) {
             setDiscountType('fixed');
             setDiscountValue(val);
             setIsCalculatorOpen(false);
             addToast(`Applied ${formatCurrency(val)} as discount`, 'success');
           }
         }}
         className="flex-1 py-2 px-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 text-xs font-bold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 transition-colors"
       >
         Use as Discount
       </button>
     </div>

     {/* Keypad Grid */}
     <div className="grid grid-cols-4 gap-2.5">
       {[
         { label: 'AC', type: 'clear' },
         { label: '⌫', type: 'action' },
         { label: '%', type: 'action' },
         { label: '÷', type: 'operator' },
         { label: '7', type: 'num' },
         { label: '8', type: 'num' },
         { label: '9', type: 'num' },
         { label: '×', type: 'operator' },
         { label: '4', type: 'num' },
         { label: '5', type: 'num' },
         { label: '6', type: 'num' },
         { label: '-', type: 'operator' },
         { label: '1', type: 'num' },
         { label: '2', type: 'num' },
         { label: '3', type: 'num' },
         { label: '+', type: 'operator' },
         { label: '0', type: 'num' },
         { label: '00', type: 'num' },
         { label: '.', type: 'num' },
         { label: '=', type: 'equals' },
       ].map((btn) => (
         <button
           key={btn.label}
           type="button"
           onClick={() => handleCalcInput(btn.label)}
           className={clsx(
             "h-13 rounded-2xl font-bold text-base transition-all active:scale-95 flex items-center justify-center shadow-sm border",
             btn.type === 'clear'
               ? "bg-rose-50 hover:bg-rose-100 text-rose-600 border-rose-200/80 dark:bg-rose-950/50 dark:text-rose-400 dark:border-rose-800/60"
               : btn.type === 'action'
               ? "bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200/80 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700"
               : btn.type === 'operator'
               ? clsx(
                   "border-blue-200/80 dark:border-blue-800/60 text-lg",
                   calcOp === btn.label
                     ? "bg-blue-600 text-white"
                     : "bg-blue-50 hover:bg-blue-100 text-blue-600 dark:bg-blue-950/50 dark:text-blue-400"
                 )
               : btn.type === 'equals'
               ? "bg-blue-600 hover:bg-blue-700 text-white border-blue-600 shadow-md shadow-blue-600/25 text-xl"
               : "bg-white hover:bg-slate-50 text-slate-800 border-slate-200/80 dark:bg-slate-800 dark:hover:bg-slate-750 dark:text-white dark:border-slate-700"
           )}
         >
           {btn.label}
         </button>
       ))}
     </div>
   </div>
 </Modal>

 {isCustomerFormOpen && <CustomerForm onClose={() => setIsCustomerFormOpen(false)} onSave={() => setIsCustomerFormOpen(false)} />}
 
 <ShiftModal
 isOpen={isShiftModalOpen}
 mode={shiftMode}
 onClose={(success) => {
 setIsShiftModalOpen(false);
 if (success && user) shiftService.getCurrentShift(user.id, activeBranchId).then(setActiveShift);
 }}
 />

 <Modal isOpen={isHeldBillsOpen} onClose={() => setIsHeldBillsOpen(false)} title={t('pos.held_bills', 'Held Bills')}>
   <div className="max-h-[60vh] overflow-y-auto">
     {heldBills.length === 0 ? (
       <div className="text-center p-4 md:p-8 text-slate-500 font-medium">
         {t('pos.no_held_bills', 'No held bills at the moment.')}
       </div>
     ) : (
       <div className="space-y-3 p-4">
         {heldBills.map(bill => (
           <div key={bill.id} className="bg-slate-50 dark:bg-slate-800 p-4 rounded-xl border border-slate-200 dark:border-slate-700 flex justify-between items-center group">
             <div>
               <div className="font-bold text-slate-800 dark:text-white flex items-center gap-2">
                 <Archive size={16} className="text-emerald-500" />
                 {bill.name}
               </div>
               <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                 {bill.cartItems.length} items • {new Date(bill.createdAt).toLocaleTimeString()}
               </div>
             </div>
             <div className="flex gap-2">
               <button type="button" onClick={() => handleDeleteHeldBill(bill)} className="p-2 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-500/10 rounded-lg">
                 <Trash2 size={18} />
               </button>
               <button type="button" onClick={() => handleResumeBill(bill)} className="px-4 py-2 bg-emerald-500 hover:bg-emerald-600 text-white rounded-lg font-semibold text-sm flex items-center gap-2 transition-colors">
                 <PlayCircle size={16} /> Resume
               </button>
             </div>
           </div>
         ))}
       </div>
     )}
   </div>
 </Modal>

 <Modal isOpen={isHoldPromptOpen} onClose={() => setIsHoldPromptOpen(false)} title={t('pos.table_order', 'Table Order / Hold')}>
   <div className="p-4">
     <label className="block text-sm font-semibold text-slate-700 dark:text-slate-300 mb-2">
       {t('pos.hold_bill_name', 'Enter Table Number or Name (e.g. Table 4):')}
     </label>
     <input 
       autoFocus
       type="text" 
       className="w-full p-3 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none dark:text-white"
       value={holdName}
       onChange={(e) => setHoldName(e.target.value)}
       onKeyDown={(e) => {
         if (e.key === 'Enter') confirmHoldBill();
       }}
       placeholder={t('pos.unnamed_bill', 'Unnamed Bill')}
     />
     <div className="flex justify-end gap-3 mt-6">
       <button type="button" onClick={() => setIsHoldPromptOpen(false)} className="px-5 py-2.5 rounded-xl font-semibold text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors">
         {t('common.cancel', 'Cancel')}
       </button>
       <button type="button" onClick={confirmHoldBill} className="px-5 py-2.5 rounded-xl font-semibold bg-indigo-600 hover:bg-indigo-700 text-white shadow-lg shadow-indigo-600/30 transition-all">
         {t('pos.hold_bill', 'Hold Bill')}
       </button>
     </div>
   </div>
 </Modal>

 <Modal isOpen={serialPromptIndex !== null} onClose={() => setSerialPromptIndex(null)} title={t('pos.enter_serial', 'Enter Serial Number / IMEI')}>
   <div className="p-4">
     <label className="block text-sm font-semibold text-slate-700 dark:text-slate-300 mb-2">
       {t('pos.scan_serial', 'Scan or type the serial number for this item:')}
     </label>
     <input 
       autoFocus
       type="text" 
       className="w-full p-3 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none dark:text-white font-mono"
       value={serialPromptValue}
       onChange={(e) => setSerialPromptValue(e.target.value)}
       onKeyDown={(e) => {
         if (e.key === 'Enter') {
           if (!serialPromptValue.trim()) return;
           setCart(prev => {
             const copy = [...prev];
             if (serialPromptIndex !== null && copy[serialPromptIndex]) {
               copy[serialPromptIndex] = { ...copy[serialPromptIndex], serialNumber: serialPromptValue.trim() };
             }
             return copy;
           });
           setSerialPromptIndex(null);
         }
       }}
       placeholder="e.g. SN-948302849"
     />
     <div className="flex justify-end gap-3 mt-6">
       <button type="button" onClick={() => setSerialPromptIndex(null)} className="px-5 py-2.5 rounded-xl font-semibold text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors">
         {t('common.cancel', 'Cancel')}
       </button>
       <button 
         type="button" 
         onClick={() => {
           if (!serialPromptValue.trim()) return;
           setCart(prev => {
             const copy = [...prev];
             if (serialPromptIndex !== null && copy[serialPromptIndex]) {
               copy[serialPromptIndex] = { ...copy[serialPromptIndex], serialNumber: serialPromptValue.trim() };
             }
             return copy;
           });
           setSerialPromptIndex(null);
         }} 
         disabled={!serialPromptValue.trim()}
         className="px-5 py-2.5 rounded-xl font-semibold bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 text-white shadow-lg transition-all"
       >
         {t('common.save', 'Save')}
       </button>
     </div>
   </div>
 </Modal>

  {/* Visual Table Map Modal for Dine-In */}
  <Modal
    isOpen={isTableModalOpen}
    onClose={() => setIsTableModalOpen(false)}
    title="Dine-In Table Map"
    maxWidth="2xl"
    className="!rounded-3xl"
  >
    <div className="p-5 space-y-5 overflow-y-auto max-h-[75vh]">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-4 text-xs font-bold">
          <span className="flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" /> Free Table
          </span>
          <span className="flex items-center gap-1.5 text-amber-600 dark:text-amber-400">
            <span className="w-2.5 h-2.5 rounded-full bg-amber-500" /> Occupied / Active Order
          </span>
          <span className="flex items-center gap-1.5 text-blue-600 dark:text-blue-400">
            <span className="w-2.5 h-2.5 rounded-full bg-blue-600" /> Selected
          </span>
        </div>
        {activeTableName && (
          <button
            type="button"
            onClick={() => {
              setActiveTableName(undefined);
              setIsTableModalOpen(false);
            }}
            className="text-xs font-bold text-rose-500 hover:underline"
          >
            Clear Table Assignment
          </button>
        )}
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
        {(settings.tables && settings.tables.length > 0
          ? settings.tables
          : Array.from({ length: 8 }).map((_, i) => ({
              id: `default-${i + 1}`,
              name: `Table ${i + 1}`,
              capacity: i % 2 === 0 ? 4 : 6,
            }))
        ).map((tbl) => {
          const occupiedBill = heldBills.find(b => (b.tableName === tbl.name || b.name === tbl.name) && !b.deletedAt);
          const isOccupied = !!occupiedBill;
          const isSelected = activeTableName === tbl.name;
          const itemCount = occupiedBill?.cartItems?.reduce((sum: number, i: any) => sum + (Number(i.quantity) || 1), 0) || 0;

          return (
            <button
              key={tbl.id}
              type="button"
              onClick={() => handleSelectDineInTable(tbl.name)}
              className={clsx(
                "relative p-4 rounded-2xl border-2 flex flex-col items-center justify-center gap-1.5 transition-all active:scale-95 text-center",
                isSelected
                  ? "bg-blue-600 text-white border-blue-600 shadow-lg shadow-blue-600/25"
                  : isOccupied
                  ? "bg-amber-50 dark:bg-amber-950/30 border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200 hover:border-amber-400"
                  : "bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-800 dark:text-white hover:border-emerald-400"
              )}
            >
              {isOccupied && (
                <span className={clsx(
                  "absolute top-2 right-2 px-1.5 py-0.5 rounded-full text-[9px] font-extrabold",
                  isSelected ? "bg-white text-blue-600" : "bg-amber-500 text-white"
                )}>
                  {itemCount} items
                </span>
              )}
              <div className={clsx(
                "w-10 h-10 rounded-xl flex items-center justify-center",
                isSelected
                  ? "bg-white/20 text-white"
                  : isOccupied
                  ? "bg-amber-100 dark:bg-amber-900/50 text-amber-600 dark:text-amber-300"
                  : "bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400"
              )}>
                <UtensilsCrossed size={18} />
              </div>
              <div className="font-extrabold text-sm">{tbl.name}</div>
              <div className={clsx(
                "flex items-center gap-1 text-[10px] font-semibold",
                isSelected ? "text-blue-100" : "text-slate-400"
              )}>
                <Users size={11} /> {tbl.capacity} seats
              </div>
              <span className={clsx(
                "text-[9px] font-extrabold uppercase tracking-wider mt-0.5",
                isSelected ? "text-white" : isOccupied ? "text-amber-600 dark:text-amber-400" : "text-emerald-600 dark:text-emerald-400"
              )}>
                {isSelected ? 'Selected' : isOccupied ? 'Occupied' : 'Free'}
              </span>
            </button>
          );
        })}
      </div>

      {/* Add Quick Table Row */}
      <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center gap-2">
        <input
          type="text"
          value={newQuickTableName}
          onChange={(e) => setNewQuickTableName(e.target.value)}
          placeholder="Add new table (e.g. Table 9, VIP 1)..."
          className="flex-1 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-bold outline-none dark:text-white"
        />
        <button
          type="button"
          onClick={() => {
            const name = newQuickTableName.trim();
            if (!name) return;
            const currentTables = settings.tables && settings.tables.length > 0
              ? settings.tables
              : Array.from({ length: 8 }).map((_, i) => ({
                  id: `default-${i + 1}`,
                  name: `Table ${i + 1}`,
                  capacity: 4,
                }));
            const newTable: RestaurantTable = { id: `tbl-${Date.now()}`, name, capacity: 4 };
            updateSettings({ tables: [...currentTables, newTable] });
            setNewQuickTableName('');
            handleSelectDineInTable(name);
          }}
          className="px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-sm"
        >
          + Add & Select
        </button>
      </div>
    </div>
  </Modal>

  {/* Item Modifiers & Variants Customization Modal */}
  <Modal
    isOpen={customizingItem !== null}
    onClose={() => setCustomizingItem(null)}
    title={customizingItem?.item ? `Customize ${customizingItem.item.name}` : 'Customize Item'}
    maxWidth="md"
    className="!rounded-3xl"
  >
    {customizingItem && (
      <div className="p-5 space-y-5 overflow-y-auto max-h-[75vh]">
        {/* Size / Variants */}
        <div>
          <label className="block text-xs font-extrabold text-slate-700 dark:text-slate-200 uppercase tracking-wider mb-2.5">
            Select Size / Variant
          </label>
          <div className="grid grid-cols-3 gap-2">
            {(customizingItem.item?.variants && customizingItem.item.variants.filter(v => v.name).length > 0
              ? customizingItem.item.variants.filter(v => v.name)
              : [
                  { name: 'Regular', price: customizingItem.item?.salePrice ?? customVariantPrice },
                  { name: 'Medium', price: Number(((customizingItem.item?.salePrice ?? customVariantPrice) + 2).toFixed(2)) },
                  { name: 'Large', price: Number(((customizingItem.item?.salePrice ?? customVariantPrice) + 4).toFixed(2)) },
                ]
            ).map((v) => {
              const isChosen = customVariant === v.name || (!customVariant && v.name === 'Regular');
              return (
                <button
                  key={v.name}
                  type="button"
                  onClick={() => {
                    setCustomVariant(v.name);
                    setCustomVariantPrice(v.price);
                  }}
                  className={clsx(
                    "p-3 rounded-2xl border-2 text-center transition-all flex flex-col items-center gap-0.5",
                    isChosen
                      ? "bg-blue-600 text-white border-blue-600 shadow-md shadow-blue-600/20"
                      : "bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-blue-300"
                  )}
                >
                  <span className="font-bold text-xs">{v.name}</span>
                  <span className={clsx("text-[11px] font-extrabold", isChosen ? "text-blue-100" : "text-slate-500")}>
                    {formatCurrency(v.price)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Add-ons / Modifiers */}
        <div>
          <label className="block text-xs font-extrabold text-slate-700 dark:text-slate-200 uppercase tracking-wider mb-2.5">
            Add-ons & Customizations
          </label>
          <div className="grid grid-cols-2 gap-2">
            {(customizingItem.item?.modifiers && customizingItem.item.modifiers.filter(m => m.name).length > 0
              ? customizingItem.item.modifiers.filter(m => m.name)
              : [
                  { name: 'Extra Cheese', price: 2 },
                  { name: 'Spicy', price: 0 },
                  { name: 'No Sugar', price: 0 },
                  { name: 'Less Ice', price: 0 },
                  { name: 'Extra Sauce', price: 1 },
                  { name: 'No Onions', price: 0 },
                ]
            ).map((mod) => {
              const isSelected = customModifiers.some(m => m.name === mod.name);
              return (
                <button
                  key={mod.name}
                  type="button"
                  onClick={() => {
                    setCustomModifiers(prev =>
                      isSelected ? prev.filter(m => m.name !== mod.name) : [...prev, mod]
                    );
                  }}
                  className={clsx(
                    "p-2.5 px-3 rounded-xl border text-left flex items-center justify-between transition-all",
                    isSelected
                      ? "bg-blue-50 dark:bg-blue-950/50 border-blue-500 text-blue-700 dark:text-blue-300 font-bold"
                      : "bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 font-medium hover:bg-slate-50"
                  )}
                >
                  <span className="text-xs truncate">{mod.name}</span>
                  <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 shrink-0 ml-1">
                    {mod.price > 0 ? `+${formatCurrency(mod.price)}` : 'Free'}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Special Item Note */}
        <div>
          <label className="block text-xs font-extrabold text-slate-700 dark:text-slate-200 uppercase tracking-wider mb-1.5">
            Special Item Note
          </label>
          <input
            type="text"
            value={customItemNote}
            onChange={(e) => setCustomItemNote(e.target.value)}
            placeholder="e.g. Well done, serve warm..."
            className="w-full p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-semibold outline-none dark:text-white"
          />
        </div>

        {/* Confirm Button */}
        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={() => setCustomizingItem(null)}
            className="px-4 py-2.5 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => {
              const modsExtra = customModifiers.reduce((sum, m) => sum + (Number(m.price) || 0), 0);
              const basePrice = customVariantPrice || customizingItem.item?.salePrice || 0;
              const finalPrice = Number((basePrice + modsExtra).toFixed(2));
              const chosenMods = customModifiers.map(m => m.name);

              if (customizingItem.cartIndex !== undefined) {
                const idx = customizingItem.cartIndex;
                setCart(prev => prev.map((row, i) => i === idx ? {
                  ...row,
                  price: finalPrice,
                  total: Number((row.quantity * finalPrice).toFixed(2)),
                  selectedVariant: customVariant && customVariant !== 'Regular' ? customVariant : undefined,
                  selectedModifiers: chosenMods.length > 0 ? chosenMods : undefined,
                  itemNote: customItemNote.trim() || undefined,
                } : row));
              } else if (customizingItem.item) {
                addToCart(customizingItem.item, 1, {
                  selectedVariant: customVariant && customVariant !== 'Regular' ? customVariant : undefined,
                  selectedModifiers: chosenMods.length > 0 ? chosenMods : undefined,
                  itemNote: customItemNote.trim() || undefined,
                  finalPrice,
                  bypassModal: true,
                });
              }
              setCustomizingItem(null);
            }}
            className="px-6 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-md shadow-blue-600/25"
          >
            {customizingItem.cartIndex !== undefined ? 'Update Item' : 'Add to Cart'}
          </button>
        </div>
      </div>
    )}
  </Modal>

  {/* Quick Receipt Scan-to-Return (F7) Modal */}
  <Modal
    isOpen={isReturnModalOpen}
    onClose={() => setIsReturnModalOpen(false)}
    title="Quick Receipt Scan-to-Return (F7)"
    maxWidth="2xl"
    className="!rounded-3xl"
  >
    <div className="p-5 space-y-4 overflow-y-auto max-h-[80vh]">
      {!selectedReturnInvoice ? (
        <>
          {/* Search / Scan Invoice Input */}
          <div className="flex items-center gap-2">
            <div className="flex-1 relative">
              <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                autoFocus
                type="text"
                value={returnSearchQuery}
                onChange={(e) => setReturnSearchQuery(e.target.value)}
                onKeyDown={async (e) => {
                  if (e.key === 'Enter' && returnSearchQuery.trim()) {
                    const exact = await db.invoices
                      .where('invoiceNumber')
                      .equalsIgnoreCase(returnSearchQuery.trim())
                      .first();
                    if (exact) {
                      loadInvoiceForReturn(exact);
                    } else if (recentInvoicesForReturn.length === 1) {
                      loadInvoiceForReturn(recentInvoicesForReturn[0]);
                    }
                  }
                }}
                placeholder="Scan receipt barcode or type Invoice # (e.g. INV-001) or Customer..."
                className="w-full pl-10 pr-4 py-3 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-bold outline-none focus:ring-2 focus:ring-blue-500 dark:text-white"
              />
            </div>
            <button
              type="button"
              onClick={() => navigate('/sales?tab=return')}
              className="px-3.5 py-3 rounded-2xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold shrink-0"
            >
              Full Return History
            </button>
          </div>

          {/* Recent Invoices List */}
          <div className="space-y-2">
            <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400 px-1">
              {returnSearchQuery.trim() ? 'Matching Invoices' : 'Recent Paid Invoices'}
            </div>
            {recentInvoicesForReturn.length === 0 ? (
              <div className="text-center py-10 text-slate-400 text-xs font-semibold">
                No matching invoices found.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200/80 dark:border-slate-800 rounded-2xl overflow-hidden bg-white dark:bg-slate-900">
                {recentInvoicesForReturn.map((inv: Invoice) => (
                  <button
                    key={inv.id}
                    type="button"
                    onClick={() => loadInvoiceForReturn(inv)}
                    className="w-full p-3.5 hover:bg-blue-50/50 dark:hover:bg-slate-800/80 flex items-center justify-between gap-3 text-left transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-extrabold text-sm text-blue-600 dark:text-blue-400">
                          #{inv.invoiceNumber}
                        </span>
                        <span className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate">
                          {inv.customerName || 'Walk-in Customer'}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-400 font-medium mt-0.5">
                        {new Date(inv.createdAt).toLocaleString()} • {inv.items?.length || 0} items
                      </div>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <span className="font-extrabold text-sm text-slate-900 dark:text-white">
                        {formatCurrency(inv.grandTotal)}
                      </span>
                      <span className="px-3 py-1.5 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-300 text-xs font-bold">
                        Select →
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </>
      ) : (
        /* Selected Invoice Return Item Picker */
        <div className="space-y-4">
          <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700 flex items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <span className="px-2.5 py-0.5 rounded-full bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300 text-[10px] font-extrabold uppercase">
                  Returning
                </span>
                <span className="font-extrabold text-sm text-slate-900 dark:text-white">
                  #{selectedReturnInvoice.invoiceNumber}
                </span>
                <span className="text-xs text-slate-500 font-semibold">
                  ({selectedReturnInvoice.customerName})
                </span>
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5">
                Original Total: {formatCurrency(selectedReturnInvoice.grandTotal)} • {new Date(selectedReturnInvoice.createdAt).toLocaleString()}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSelectedReturnInvoice(null)}
              className="px-3 py-1.5 rounded-xl bg-white dark:bg-slate-700 border border-slate-200 dark:border-slate-600 text-xs font-bold text-slate-600 dark:text-slate-200 hover:bg-slate-100"
            >
              ← Change Invoice
            </button>
          </div>

          {/* Items to Return */}
          <div className="space-y-2">
            <div className="flex items-center justify-between px-1">
              <span className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
                Select Items & Quantities to Refund
              </span>
              <button
                type="button"
                onClick={() => {
                  const allSelected = returnItemsState.every(i => i.selected);
                  setReturnItemsState(prev => prev.map(i => ({ ...i, selected: !allSelected })));
                }}
                className="text-xs font-bold text-blue-600 hover:underline"
              >
                Toggle All
              </button>
            </div>

            <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl overflow-hidden bg-white dark:bg-slate-900">
              {returnItemsState.map((item, idx) => (
                <div key={idx} className="p-3 flex items-center justify-between gap-3">
                  <label className="flex items-center gap-3 flex-1 min-w-0 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={item.selected}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setReturnItemsState(prev => prev.map((row, i) => i === idx ? { ...row, selected: checked } : row));
                      }}
                      className="w-4 h-4 rounded text-blue-600 focus:ring-blue-500"
                    />
                    <div className="min-w-0">
                      <div className="font-bold text-sm text-slate-800 dark:text-white truncate">
                        {item.name}
                      </div>
                      <div className="text-xs text-slate-400 font-medium">
                        {formatCurrency(item.price)} each • Purchased: {item.maxQty}
                      </div>
                    </div>
                  </label>

                  {/* Return Qty Stepper */}
                  <div className="flex items-center gap-2 shrink-0">
                    <div className="flex items-center bg-slate-100 dark:bg-slate-800 rounded-full px-1 py-0.5 border border-slate-200 dark:border-slate-700">
                      <button
                        type="button"
                        onClick={() => {
                          setReturnItemsState(prev => prev.map((row, i) => i === idx ? {
                            ...row,
                            returnQty: Math.max(1, row.returnQty - 1),
                            selected: true,
                          } : row));
                        }}
                        className="w-6 h-6 rounded-full flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-white"
                      >
                        <Minus size={12} />
                      </button>
                      <span className="w-8 text-center text-xs font-extrabold text-slate-800 dark:text-white">
                        {item.returnQty}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setReturnItemsState(prev => prev.map((row, i) => i === idx ? {
                            ...row,
                            returnQty: Math.min(row.maxQty, row.returnQty + 1),
                            selected: true,
                          } : row));
                        }}
                        className="w-6 h-6 rounded-full flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-white"
                      >
                        <Plus size={12} />
                      </button>
                    </div>

                    <div className="w-20 text-right font-extrabold text-sm text-rose-600 dark:text-rose-400">
                      -{formatCurrency(item.selected ? item.price * item.returnQty : 0)}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Return Reason */}
          <div>
            <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">
              Return Reason / Note
            </label>
            <input
              type="text"
              value={returnReason}
              onChange={(e) => setReturnReason(e.target.value)}
              placeholder="e.g. Defective item, customer changed mind..."
              className="w-full p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-semibold outline-none dark:text-white"
            />
          </div>

          {/* Refund Total & Confirm Actions */}
          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row items-center justify-between gap-3">
            <div className="flex items-baseline gap-2">
              <span className="text-xs font-bold text-slate-500 uppercase">Total Refund:</span>
              <span className="text-xl font-extrabold text-rose-600 dark:text-rose-400">
                {formatCurrency(
                  returnItemsState
                    .filter(i => i.selected && i.returnQty > 0)
                    .reduce((sum, i) => {
                      const lf = calculateLineItem({
                        price: i.price,
                        quantity: i.returnQty,
                        taxRate: i.taxRate ?? GLOBAL_TAX_RATE,
                        taxType: i.taxType || 'exclusive',
                        discount: 0,
                        discountType: 'fixed',
                      }, settings.applyTax);
                      return sum + lf.total;
                    }, 0)
                )}
              </span>
            </div>

            <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
              <button
                type="button"
                disabled={isProcessingReturn}
                onClick={() => handleProcessPosReturn(false)}
                className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Refund Only
              </button>
              <button
                type="button"
                disabled={isProcessingReturn}
                onClick={() => handleProcessPosReturn(true)}
                className="px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold shadow-md shadow-rose-600/25 flex items-center gap-2"
              >
                <Printer size={14} />
                <span>Process Refund & Print Credit Note</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  </Modal>

  {/* Touch Numpad Modal for Fast Quantity / Price Override */}
  <Modal
    isOpen={numpadTarget !== null}
    onClose={() => setNumpadTarget(null)}
    title={
      numpadTarget
        ? `${numpadTarget.mode === 'quantity' ? 'Set Quantity' : 'Override Unit Price'} — ${numpadTarget.itemName}`
        : 'Touch Numpad'
    }
  >
    {numpadTarget && (
      <div className="space-y-3">
        {/* Display Screen */}
        <div className="p-3.5 rounded-2xl bg-slate-900 text-white flex items-center justify-between border border-slate-800 shadow-inner">
          <span className="text-xs font-bold uppercase tracking-wider text-slate-400">
            {numpadTarget.mode === 'quantity' ? 'Qty' : settings.currency}
          </span>
          <span className="text-2xl font-black tracking-tight font-mono">
            {numpadTarget.value || '0'}
          </span>
        </div>

        {/* Quick Multiplier Presets for Quantity */}
        {numpadTarget.mode === 'quantity' && (
          <div className="grid grid-cols-5 gap-1.5">
            {[1, 2, 3, 5, 10].map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => {
                  updateQuantity(numpadTarget.index, preset);
                  setNumpadTarget(null);
                }}
                className="py-2 rounded-xl bg-blue-50 hover:bg-blue-100 dark:bg-blue-950/50 dark:hover:bg-blue-900/60 text-blue-700 dark:text-blue-300 font-extrabold text-xs border border-blue-200/80 dark:border-blue-800 transition-all active:scale-95"
              >
                ×{preset}
              </button>
            ))}
          </div>
        )}

        {/* Touch Keypad Grid */}
        <div className="grid grid-cols-3 gap-2">
          {['7', '8', '9', '4', '5', '6', '1', '2', '3', '.', '0', '00'].map((digit) => (
            <button
              key={digit}
              type="button"
              onClick={() => {
                setNumpadTarget((prev) => {
                  if (!prev) return null;
                  if (digit === '.' && prev.value.includes('.')) return prev;
                  const nextVal =
                    prev.value === '0' && digit !== '.'
                      ? digit === '00'
                        ? '0'
                        : digit
                      : prev.value + digit;
                  return { ...prev, value: nextVal };
                });
              }}
              className="py-3.5 rounded-2xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-900 dark:text-white font-extrabold text-lg shadow-sm active:scale-95 transition-all"
            >
              {digit}
            </button>
          ))}
        </div>

        {/* Bottom Actions: Clear, Backspace, Apply */}
        <div className="grid grid-cols-4 gap-2 pt-1">
          <button
            type="button"
            onClick={() => setNumpadTarget((prev) => (prev ? { ...prev, value: '0' } : null))}
            className="py-3 rounded-xl bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400 font-extrabold text-xs border border-rose-200 dark:border-rose-800"
          >
            Clear
          </button>
          <button
            type="button"
            onClick={() =>
              setNumpadTarget((prev) => {
                if (!prev) return null;
                const sliced = prev.value.slice(0, -1);
                return { ...prev, value: sliced.length > 0 ? sliced : '0' };
              })
            }
            className="py-3 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-extrabold text-xs"
          >
            ⌫
          </button>
          <button
            type="button"
            onClick={() => {
              const parsed = parseFloat(numpadTarget.value);
              if (!isNaN(parsed) && parsed > 0) {
                if (numpadTarget.mode === 'quantity') {
                  updateQuantity(numpadTarget.index, parsed);
                } else {
                  updatePrice(numpadTarget.index, parsed);
                }
              }
              setNumpadTarget(null);
            }}
            className="col-span-2 py-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-extrabold text-sm shadow-md shadow-blue-600/25 active:scale-95 transition-all"
          >
            Apply {numpadTarget.mode === 'quantity' ? 'Quantity' : 'Price'}
          </button>
        </div>
      </div>
    )}
  </Modal>

  {/* Live Shift Summary (X-Report) & Drawer Cash Modal */}
  <Modal
    isOpen={isShiftSummaryOpen}
    onClose={() => setIsShiftSummaryOpen(false)}
    title="Live Shift Summary (X-Report) & Cash Drawer"
    maxWidth="lg"
  >
    <div className="p-4 sm:p-5 space-y-4">
      {/* Header Status Bar */}
      <div className="p-3.5 rounded-2xl bg-slate-900 text-white flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="w-3 h-3 rounded-full bg-emerald-400 animate-pulse" />
          <div>
            <div className="text-xs font-extrabold uppercase tracking-wider text-slate-300">
              {activeShift ? `Active Shift • ${user?.name || user?.username || 'Cashier'}` : "Today's Live POS Register"}
            </div>
            <div className="text-[11px] text-slate-400">
              Started: {liveShiftReport?.startOfPeriod ? new Date(liveShiftReport.startOfPeriod).toLocaleString() : 'Today'}
            </div>
          </div>
        </div>
        <div className="text-right">
          <div className="text-[10px] uppercase font-bold text-emerald-400">Expected Drawer Cash</div>
          <div className="text-xl font-black">
            {formatCurrency(liveShiftReport?.expectedDrawerCash || 0)}
          </div>
        </div>
      </div>

      {/* Main KPI Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700">
          <div className="text-[10px] font-bold uppercase text-slate-400">Opening Float</div>
          <div className="text-base font-extrabold text-slate-900 dark:text-white mt-0.5">
            {formatCurrency(liveShiftReport?.openingFloat || 0)}
          </div>
        </div>
        <div className="p-3 rounded-2xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/70 dark:border-emerald-800/50">
          <div className="text-[10px] font-bold uppercase text-emerald-600 dark:text-emerald-400">Cash Sales</div>
          <div className="text-base font-extrabold text-emerald-700 dark:text-emerald-300 mt-0.5">
            +{formatCurrency(liveShiftReport?.cashSales || 0)}
          </div>
        </div>
        <div className="p-3 rounded-2xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200/70 dark:border-blue-800/50">
          <div className="text-[10px] font-bold uppercase text-blue-600 dark:text-blue-400">Card + UPI</div>
          <div className="text-base font-extrabold text-blue-700 dark:text-blue-300 mt-0.5">
            {formatCurrency((liveShiftReport?.cardSales || 0) + (liveShiftReport?.upiSales || 0))}
          </div>
        </div>
        <div className="p-3 rounded-2xl bg-rose-50/70 dark:bg-rose-950/30 border border-rose-200/70 dark:border-rose-800/50">
          <div className="text-[10px] font-bold uppercase text-rose-600 dark:text-rose-400">
            Refunds ({liveShiftReport?.returnCount || 0})
          </div>
          <div className="text-base font-extrabold text-rose-700 dark:text-rose-300 mt-0.5">
            -{formatCurrency(liveShiftReport?.totalReturns || 0)}
          </div>
        </div>
      </div>

      {/* Detailed Breakdown Table */}
      <div className="p-4 rounded-2xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700 space-y-2.5 text-xs">
        <div className="font-extrabold text-slate-700 dark:text-slate-200 uppercase tracking-wider text-[11px] pb-1 border-b border-slate-100 dark:border-slate-700">
          Payment & Tax Breakdown ({liveShiftReport?.invoiceCount || 0} Invoices)
        </div>
        <div className="flex justify-between text-slate-600 dark:text-slate-300">
          <span>💵 Cash Collected</span>
          <span className="font-bold text-slate-900 dark:text-white">{formatCurrency(liveShiftReport?.cashSales || 0)}</span>
        </div>
        <div className="flex justify-between text-slate-600 dark:text-slate-300">
          <span>💳 Card / Mada / POS Machine</span>
          <span className="font-bold text-slate-900 dark:text-white">{formatCurrency(liveShiftReport?.cardSales || 0)}</span>
        </div>
        <div className="flex justify-between text-slate-600 dark:text-slate-300">
          <span>📱 UPI / Digital Wallet / Transfer</span>
          <span className="font-bold text-slate-900 dark:text-white">{formatCurrency(liveShiftReport?.upiSales || 0)}</span>
        </div>
        <div className="flex justify-between text-slate-600 dark:text-slate-300">
          <span>🕒 Credit / Pay Later (Unpaid Balance)</span>
          <span className="font-bold text-amber-600 dark:text-amber-400">{formatCurrency(liveShiftReport?.creditSales || 0)}</span>
        </div>
        <div className="flex justify-between text-slate-600 dark:text-slate-300 pt-1.5 border-t border-slate-100 dark:border-slate-700">
          <span>🏷️ Total Discounts Given</span>
          <span className="font-bold text-emerald-600">-{formatCurrency(liveShiftReport?.totalDiscounts || 0)}</span>
        </div>
        <div className="flex justify-between text-slate-600 dark:text-slate-300">
          <span>📊 Total {settings.taxName || 'VAT'} Collected</span>
          <span className="font-bold text-slate-900 dark:text-white">{formatCurrency(liveShiftReport?.totalTax || 0)}</span>
        </div>
        <div className="flex justify-between text-sm font-black text-slate-900 dark:text-white pt-2 border-t border-slate-200 dark:border-slate-700">
          <span>Net Shift Revenue (After Refunds)</span>
          <span className="text-blue-600 dark:text-blue-400">{formatCurrency(liveShiftReport?.netSales || 0)}</span>
        </div>
      </div>

      {/* Action Buttons: Open Drawer, Close Shift / Denomination Counter */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
        <button
          type="button"
          onClick={async () => {
            const saved = localStorage.getItem('printerConfig');
            if (!saved) return addToast('No printer config found', 'error');
            const config = JSON.parse(saved);
            const receiptSlot = Array.isArray(config.slots) ? config.slots.find((s: any) => s.purpose === 'receipt' && s.enabled !== false) : null;
            const drawerPrinter = receiptSlot?.printerName || config.thermal?.printerName;
            if (window.electron?.openCashDrawer && drawerPrinter) {
              const ok = await window.electron.openCashDrawer(drawerPrinter);
              if (ok) addToast('Cash drawer opened', 'success');
              else addToast('Failed to open drawer', 'error');
            } else {
              addToast('Cash drawer pulse sent', 'info');
            }
          }}
          className="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-extrabold flex items-center gap-2"
        >
          <Archive size={15} />
          <span>Open Physical Cash Drawer</span>
        </button>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setIsShiftSummaryOpen(false)}
            className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-600 dark:text-slate-300"
          >
            Continue Selling
          </button>
          <button
            type="button"
            onClick={() => {
              setIsShiftSummaryOpen(false);
              if (!settings.enableShiftManagement) {
                updateSettings({ enableShiftManagement: true });
              }
              setShiftMode(activeShift ? 'close' : 'open');
              setIsShiftModalOpen(true);
            }}
            className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-extrabold shadow-md shadow-blue-600/25 flex items-center gap-2"
          >
            <Calculator size={15} />
            <span>{activeShift ? 'Count Denominations & Close Shift' : 'Start Tracked Shift'}</span>
          </button>
        </div>
      </div>
    </div>
  </Modal>
 </div>
);
};

export default PosTerminal;
