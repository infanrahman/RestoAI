import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { useTranslation } from 'react-i18next';
import clsx from 'clsx';
import {
  UtensilsCrossed, ChevronDown, Search, X, Plus, Minus, Trash2,
  SendHorizontal, ShoppingBag, Bike, Wifi, WifiOff, Loader2,
  LayoutGrid, PackageOpen, StickyNote, ArrowLeft, Menu,
} from 'lucide-react';
import { db, createRecordMetadata, type InvoiceItem, type Item } from '../../services/db';
import type { RestaurantTable } from '../../contexts/SettingsContext';
import { calculateLineItem, calculateDocumentTotals } from '../../utils/financials';
import { useSettings } from '../../contexts/SettingsContext';
import { useAuth } from '../../contexts/AuthContext';
import { useNotification } from '../../contexts/NotificationContext';
import { SyncEngine } from '../../services/syncEngine';
import { useSyncStatus } from '../../App';
import { lineNeedsKitchen, resolveItemNeedsKitchen, withResolvedKitchenFlags } from '../../services/kitchenRouting';
import TableSelectionScreen from './TableSelectionScreen';

const PAGE_SIZE = 60;

const CATEGORY_EMOJI = (name = '') => {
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

const itemKey = (item: InvoiceItem) =>
  `${item.itemId}::${item.selectedVariant || ''}::${(item.selectedModifiers || []).join('|')}::${item.itemNote || ''}`;

/** Simple touch tile for one menu item. Memoized so taps stay fast on big menus. */
const ItemTile = React.memo(({ item, qty, formatCurrency, onTap }: {
  item: Item;
  qty: number;
  formatCurrency: (n: number) => string;
  onTap: (item: Item) => void;
}) => (
  <button
    type="button"
    onClick={() => onTap(item)}
    className="relative bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-2 flex flex-col text-left active:scale-[0.97] transition-transform shadow-sm"
  >
    {qty > 0 && (
      <span className="absolute top-1.5 right-1.5 z-10 min-w-[20px] h-5 px-1 rounded-full bg-orange-500 text-white text-[11px] font-extrabold flex items-center justify-center shadow">
        {qty}
      </span>
    )}
    <div className="w-full aspect-[4/3] rounded-xl bg-slate-50 dark:bg-slate-800/60 flex items-center justify-center overflow-hidden mb-1.5">
      {item.image ? (
        <img src={item.image} alt={item.name} loading="lazy" className="w-full h-full object-contain" />
      ) : (
        <span className="text-lg font-extrabold text-orange-500/80 uppercase">{item.name?.slice(0, 2)}</span>
      )}
    </div>
    <h3 className="text-xs sm:text-sm font-bold text-slate-800 dark:text-white line-clamp-2 leading-tight">
      {item.name}
    </h3>
    {item.arabicName && (
      <p className="text-[10px] sm:text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-1 font-arabic font-semibold" dir="rtl">
        {item.arabicName}
      </p>
    )}
    <div className="mt-1.5 flex items-center justify-between gap-1">
      <span className="text-xs sm:text-sm font-extrabold text-slate-900 dark:text-white truncate">
        {formatCurrency(item.salePrice)}
      </span>
      <span className="w-6 h-6 rounded-full bg-orange-500 text-white flex items-center justify-center shrink-0">
        <Plus size={13} strokeWidth={3} />
      </span>
    </div>
  </button>
));
ItemTile.displayName = 'ItemTile';

const DeviceOrderScreen: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { t } = useTranslation();
  const { settings, formatCurrency } = useSettings();
  const { activeBranchId, user } = useAuth();
  const { addToast } = useNotification();
  const syncStatus = useSyncStatus();

  // undefined = table picker, null = direct order, object = selected table
  const [selectedTable, setSelectedTable] = useState<RestaurantTable | null | undefined>(undefined);
  const [showTablePicker, setShowTablePicker] = useState(true);

  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(null);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const gridRef = useRef<HTMLDivElement>(null);

  const [cart, setCart] = useState<InvoiceItem[]>([]);
  const [kitchenNote, setKitchenNote] = useState('');
  const [orderType, setOrderType] = useState<'dine_in' | 'parcel' | 'pickup' | 'delivery'>('dine_in');
  const [existingBillId, setExistingBillId] = useState<string | null>(null);
  const [isCartOpen, setIsCartOpen] = useState(false);
  const [isSending, setIsSending] = useState(false);

  // Customization sheet (variants / modifiers)
  const [customizingItem, setCustomizingItem] = useState<Item | null>(null);
  const [customVariant, setCustomVariant] = useState('');
  const [customVariantPrice, setCustomVariantPrice] = useState(0);
  const [customMods, setCustomMods] = useState<string[]>([]);
  const [customNote, setCustomNote] = useState('');

  const taxRate = Number(settings.taxRate ?? 15);
  const applyTax = !!settings.applyTax;

  // Load the menu once, then filter in memory (no DB queries per keystroke).
  // Same rule as the PC menu: hide deleted items, raw ingredients and items with no price.
  const items = useLiveQuery(async () => {
    const all = await db.items
      .filter((i: any) => !i.deletedAt && i.itemType !== 'raw_ingredient' && (Number(i.salePrice) || 0) > 0)
      .toArray();
    return all as Item[];
  }, []);
  const categories = useLiveQuery(async () => {
    const all = await db.categories.filter((c: any) => !c.deletedAt).toArray();
    return all as any[];
  }, []);

  const sortedCategories = useMemo(() => {
    if (!categories) return [];
    const preferred = ['food', 'bev', 'dessert', 'snack', 'fast', 'other'];
    const rank = (name = '') => {
      const idx = preferred.findIndex(k => name.toLowerCase().includes(k));
      return idx === -1 ? 99 : idx;
    };
    const usedCategoryIds = new Set((items || []).map(i => i.categoryId).filter(Boolean));
    return [...categories]
      .filter(c => usedCategoryIds.has(c.id))
      .sort((a, b) => rank(a.name) - rank(b.name));
  }, [categories, items]);

  const filteredItems = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    const list = items || [];
    if (!q && selectedCategoryId === null) return list;
    return list.filter(i => {
      if (selectedCategoryId !== null && i.categoryId !== selectedCategoryId) return false;
      if (!q) return true;
      return (i.name || '').toLowerCase().includes(q)
        || (i.arabicName || '').toLowerCase().includes(q)
        || (i.barcode || '').includes(q);
    });
  }, [items, deferredSearch, selectedCategoryId]);

  const visibleItems = useMemo(() => filteredItems.slice(0, visibleCount), [filteredItems, visibleCount]);

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
    gridRef.current?.scrollTo({ top: 0 });
  }, [deferredSearch, selectedCategoryId]);

  // When the PC connection comes up, pull the latest menu from the PC right away.
  useEffect(() => {
    if (syncStatus === 'connected') {
      SyncEngine.syncNow().catch(() => {});
    }
  }, [syncStatus]);

  // Tell the waiter when the PC changed the menu (items or categories).
  useEffect(() => SyncEngine.onMenuUpdated(() => {
    addToast(t('takeOrder.menu_updated', { defaultValue: 'Menu updated from PC' }), 'info');
  }), [addToast, t]);

  const cartQty = useMemo(() => {
    const map: Record<string, number> = {};
    for (const it of cart) map[it.itemId] = (map[it.itemId] || 0) + it.quantity;
    return map;
  }, [cart]);

  const totals = useMemo(() => {
    const lines = cart.map(item => calculateLineItem({
      price: item.price,
      quantity: item.quantity,
      taxRate: item.taxRate ?? taxRate,
      taxType: item.taxType || 'exclusive',
      discount: 0,
      discountType: 'fixed',
    }, applyTax));
    return calculateDocumentTotals(lines, 0, 'fixed', applyTax);
  }, [cart, applyTax, taxRate]);

  const cartCount = useMemo(() => cart.reduce((sum, i) => sum + i.quantity, 0), [cart]);

  const addItemToCart = useCallback((item: Item, opts?: {
    price?: number;
    variant?: string;
    modifiers?: string[];
    note?: string;
  }) => {
    const unitPrice = opts?.price ?? item.salePrice;
    const needsKitchen = resolveItemNeedsKitchen(item, (categories || []).find((c: any) => c.id === item.categoryId));
    const variant = opts?.variant;
    const mods = opts?.modifiers && opts.modifiers.length > 0 ? opts.modifiers : undefined;
    const note = opts?.note || undefined;
    setCart(prev => {
      const modsKey = (mods || []).slice().sort().join('|');
      const idx = prev.findIndex(i =>
        i.itemId === item.id &&
        (i.selectedVariant || '') === (variant || '') &&
        (i.selectedModifiers || []).slice().sort().join('|') === modsKey &&
        (i.itemNote || '') === (note || '')
      );
      if (idx >= 0) {
        return prev.map((row, n) => n === idx
          ? { ...row, quantity: row.quantity + 1, total: (row.quantity + 1) * row.price }
          : row);
      }
      return [...prev, {
        itemId: item.id!,
        name: item.name,
        quantity: 1,
        price: unitPrice,
        purchasePrice: item.purchasePrice,
        total: unitPrice,
        unit: item.unit,
        image: item.image,
        taxType: item.taxType,
        taxRate: item.taxRate ?? taxRate,
        selectedVariant: variant,
        selectedModifiers: mods,
        itemNote: note,
        kitchenStation: item.kitchenStation,
        sendToKitchen: needsKitchen,
      }];
    });
  }, [taxRate, categories]);

  const handleItemTap = useCallback((item: Item) => {
    const variants = (item.variants || []).filter(v => v.name);
    const modifiers = (item.modifiers || []).filter(m => m.name);
    if (variants.length > 0 || modifiers.length > 0) {
      const first = variants[0];
      setCustomizingItem(item);
      setCustomVariant(first?.name || '');
      setCustomVariantPrice(first ? Number(first.price) : item.salePrice);
      setCustomMods([]);
      setCustomNote('');
      return;
    }
    addItemToCart(item);
  }, [addItemToCart]);

  const updateQty = useCallback((index: number, qty: number) => {
    setCart(prev => {
      if (qty <= 0) return prev.filter((_, idx) => idx !== index);
      return prev.map((row, idx) => idx === index
        ? { ...row, quantity: qty, total: qty * row.price }
        : row);
    });
  }, []);

  const resetOrder = useCallback(() => {
    setCart([]);
    setKitchenNote('');
    setExistingBillId(null);
    setOrderType('dine_in');
  }, []);

  const closeCart = useCallback(() => {
    if (isSending) return;
    setIsCartOpen(false);
  }, [isSending]);

  // Edit an existing order: load its items and table, then open the menu.
  useEffect(() => {
    const state = location.state as { editHeldBillId?: string } | null;
    const editId = state?.editHeldBillId;
    if (!editId) return;
    let cancelled = false;
    (async () => {
      try {
        const bill = await db.heldBills.get(editId);
        if (bill && !bill.deletedAt && !cancelled) {
          // Old held bills may not have the sendToKitchen flag: fill it from item/category.
          const resolvedCart = await withResolvedKitchenFlags(bill.cartItems || []);
          if (cancelled) return;
          setCart(resolvedCart);
          setKitchenNote(bill.kitchenNote || '');
          setExistingBillId(bill.id || null);
          const ot = bill.orderType || 'dine_in';
          setOrderType(ot === 'delivery' ? 'delivery' : (ot === 'parcel' || ot === 'pickup') ? 'parcel' : 'dine_in');
          const tblName = bill.tableName && bill.tableName !== 'No Table' ? bill.tableName : undefined;
          const found = tblName ? (settings.tables || []).find((tb: any) => tb.name === tblName) : undefined;
          setSelectedTable(found || (tblName ? { id: `tbl-${tblName}`, name: tblName, capacity: bill.tableCapacity || 4, zone: bill.tableZone } as RestaurantTable : null));
          setShowTablePicker(false);
        }
      } finally {
        navigate(location.pathname, { replace: true, state: null });
      }
    })();
    return () => { cancelled = true; };
  }, [location.pathname, location.state, navigate, settings.tables]);

  const handleSelectOrderType = useCallback((type: 'parcel' | 'delivery') => {
    resetOrder();
    setSelectedTable(null);
    setOrderType(type);
    setShowTablePicker(false);
  }, [resetOrder]);

  const handleSelectTable = useCallback(async (table: RestaurantTable | null) => {
    if (!table) {
      resetOrder();
      setOrderType('parcel');
      setSelectedTable(null);
      setShowTablePicker(false);
      return;
    }
    // Same table already open with unsent items: just close the picker.
    if (selectedTable && selectedTable.name === table.name && cart.length > 0) {
      setShowTablePicker(false);
      return;
    }
    const existing = await db.heldBills
      .where('branchId').equals(activeBranchId)
      .filter((b: any) => !b.deletedAt && (b.tableName === table.name || b.name === table.name))
      .first();
    if (existing) {
      setCart(await withResolvedKitchenFlags(existing.cartItems || []));
      setKitchenNote(existing.kitchenNote || '');
      setExistingBillId(existing.id);
    } else {
      resetOrder();
    }
    setOrderType('dine_in');
    setSelectedTable(table);
    setShowTablePicker(false);
  }, [activeBranchId, cart.length, resetOrder, selectedTable]);

  const sendToKitchen = useCallback(async () => {
    if (cart.length === 0 || isSending) return;
    setIsSending(true);
    try {
      const tableName = selectedTable?.name;
      // Takeaway/Delivery edit: send the cart back to the same bill that was loaded for edit.
      const editingBill = !selectedTable && existingBillId ? await db.heldBills.get(existingBillId) : null;
      const existing = selectedTable
        ? await db.heldBills
          .where('branchId').equals(activeBranchId)
          .filter((b: any) => !b.deletedAt && (b.tableName === selectedTable.name || b.name === selectedTable.name))
          .first()
        : editingBill && !editingBill.deletedAt
          ? editingBill
          : null;

      const metadata = createRecordMetadata();
      const billId = existing?.id || metadata.id;
      const sentKeys = existing?.sentItemKeys || {};
      const alreadySentToKitchen = !!(existing && (existing.kotStatus === 'sent' || Object.keys(sentKeys).length > 0));
      // Old bill marked as sent but with no item list: treat it as fully in the kitchen.
      if (alreadySentToKitchen && Object.keys(sentKeys).length === 0) {
        addToast(t('takeOrder.already_sent_kitchen', { defaultValue: 'Order already sent to kitchen' }), 'info');
        return;
      }
      const prevSent: Record<string, number> = { ...sentKeys };
      const newSent: Record<string, number> = {};
      const deltaItems: InvoiceItem[] = [];
      for (const item of cart) {
        const key = itemKey(item);
        newSent[key] = (newSent[key] || 0) + item.quantity;
        const already = prevSent[key] || 0;
        const diff = item.quantity - already;
        if (diff > 0) {
          deltaItems.push({ ...item, quantity: diff, total: diff * item.price });
          prevSent[key] = already + diff;
        }
      }
      const deviceId = SyncEngine.getDeviceId();
      const deviceName = SyncEngine.getDeviceName();
      const waiterName = user?.name || user?.username || deviceName;
      const tableZone = selectedTable?.zone
        || (settings.tables || []).find((t: any) => t.name === tableName)?.zone
        || existing?.tableZone;
      const billTableName = tableName || 'No Table';
      const billOrderType = selectedTable ? 'dine_in' : orderType;

      // Nothing new to cook: still persist cart reductions/removals or kitchen note edits without re-printing a KOT.
      if (deltaItems.length === 0) {
        const cartChanged = existing && (
          JSON.stringify(existing.cartItems || []) !== JSON.stringify(cart) ||
          (existing.kitchenNote || '') !== (kitchenNote || '')
        );
        if (existing && cartChanged) {
          await db.heldBills.update(existing.id, {
            cartItems: cart,
            kitchenNote,
            orderType: billOrderType,
            updatedAt: new Date(),
            name: tableName || existing.name,
            tableName: billTableName,
            tableZone,
            orderSource: 'device',
            deviceId,
            deviceName,
            tableCapacity: selectedTable?.capacity,
            waiterName,
            sentItemKeys: newSent,
          } as any);
          resetOrder();
          setIsCartOpen(false);
          setSelectedTable(undefined);
          setShowTablePicker(true);
          SyncEngine.syncNow().catch(() => {});
          addToast(t('takeOrder.order_updated', { defaultValue: 'Order updated' }), 'success');
          return;
        }
        addToast(t('takeOrder.already_sent_kitchen', { defaultValue: 'Order already sent to kitchen' }), 'info');
        return;
      }
      // Category/item rule: lines marked "direct bill" skip the kitchen (KOT, KDS, kitchen printer).
      const itemsToFire = deltaItems.filter(lineNeedsKitchen);

      if (existing) {
        await db.heldBills.update(existing.id, {
          cartItems: cart,
          kitchenNote,
          orderType: billOrderType,
          updatedAt: new Date(),
          deletedAt: undefined,
          name: tableName || existing.name,
          tableName: billTableName,
          tableZone,
          orderSource: 'device',
          deviceId,
          deviceName,
          tableCapacity: selectedTable?.capacity,
          waiterName,
          kotStatus: 'sent',
          sentItemKeys: newSent,
        } as any);
      } else {
        await db.heldBills.add({
          ...metadata,
          name: tableName || `Order ${Date.now()}`,
          cartItems: cart,
          customerId: null,
          orderType: billOrderType,
          kitchenNote,
          tableName: billTableName,
          tableCapacity: selectedTable?.capacity,
          tableZone,
          orderSource: 'device',
          deviceId,
          deviceName,
          waiterName,
          kotStatus: 'sent',
          sentItemKeys: newSent,
          createdAt: new Date(),
        } as any);
      }

      if (settings.enableKds !== false && itemsToFire.length > 0) {
        const shortDev = deviceId.replace(/[^a-zA-Z0-9]/g, '').slice(-3).toUpperCase() || 'DEV';
        const allKots = await db.kots.toArray();
        let maxSeq = 0;
        for (const k of allKots) {
          const m = String(k.kotNumber || '').match(/(\d+)\s*$/);
          if (m) {
            const n = parseInt(m[1], 10);
            if (!isNaN(n) && n > maxSeq) maxSeq = n;
          }
        }
        const seqKotNumber = `KOT-${shortDev}-${String(maxSeq + 1).padStart(3, '0')}`;
        await db.kots.add({
          ...createRecordMetadata(),
          kotNumber: seqKotNumber,
          tableName: tableName,
          heldBillId: billId,
          orderType: billOrderType,
          deviceId,
          deviceName,
          waiterName,
          kitchenNote,
          status: 'queued',
          createdAt: new Date(),
          items: itemsToFire.map(it => ({
            itemId: it.itemId,
            name: it.name,
            quantity: it.quantity,
            selectedVariant: it.selectedVariant,
            selectedModifiers: it.selectedModifiers,
            itemNote: it.itemNote,
            station: (it.kitchenStation || 'kitchen') as any,
            status: 'queued' as const,
          })),
        } as any);
      }

      // Clear the screen first, then sync in the background for a fast feel.
      resetOrder();
      setIsCartOpen(false);
      setSelectedTable(undefined);
      setShowTablePicker(true);
      SyncEngine.syncNow().catch(() => {});
      if (itemsToFire.length === 0) {
        addToast(tableName ? `${t('takeOrder.sent_direct_bill', { defaultValue: 'Order sent (direct bill)' })} · ${tableName}` : t('takeOrder.sent_direct_bill', { defaultValue: 'Order sent (direct bill)' }), 'success');
      } else {
        addToast(tableName ? `${t('takeOrder.order_sent', { defaultValue: 'Order sent' })} · ${tableName}` : t('takeOrder.order_sent_kitchen', { defaultValue: 'Order sent to kitchen' }), 'success');
      }
    } catch (err) {
      console.error('Device order send failed:', err);
      addToast(t('takeOrder.order_failed', { defaultValue: 'Order could not be sent. Try again.' }), 'error');
    } finally {
      setIsSending(false);
    }
  }, [activeBranchId, addToast, cart, existingBillId, isSending, kitchenNote, orderType, resetOrder, selectedTable, settings.enableKds, settings.tables, t, user]);

  // --- Table picker ---
  if (showTablePicker) {
    return (
      <div className="h-full min-h-0 overflow-hidden">
        <TableSelectionScreen
          onSelectTable={handleSelectTable}
          onSelectOrderType={handleSelectOrderType}
          onBack={() => { if (selectedTable !== undefined) setShowTablePicker(false); }}
        />
      </div>
    );
  }

  const hasMenu = (items || []).length > 0;
  const syncIcon = syncStatus === 'connected'
    ? <Wifi size={16} className="text-emerald-600" />
    : syncStatus === 'connecting'
      ? <Loader2 size={16} className="text-amber-500 animate-spin" />
      : <WifiOff size={16} className="text-slate-500" />;

  return (
    <div className="flex flex-col h-full min-h-0 gap-2 overflow-hidden">
      {/* Header: menu button, back to serve step, table chip, sync button */}
      <div className="flex items-center gap-2 shrink-0">
        {!window.electron && (
          <button
            type="button"
            onClick={() => window.dispatchEvent(new CustomEvent('app:toggle-sidebar'))}
            title={t('takeOrder.menu', { defaultValue: 'Menu' })}
            aria-label={t('takeOrder.menu', { defaultValue: 'Menu' })}
            className="w-11 h-11 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shadow-sm flex items-center justify-center shrink-0 text-slate-700 dark:text-slate-200 active:scale-95 transition-transform"
          >
            <Menu size={19} />
          </button>
        )}
        <button
          type="button"
          onClick={() => setShowTablePicker(true)}
          title={t('takeOrder.back', { defaultValue: 'Back' })}
          aria-label={t('takeOrder.back', { defaultValue: 'Back' })}
          className="w-11 h-11 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shadow-sm flex items-center justify-center shrink-0 text-slate-700 dark:text-slate-200 active:scale-95 transition-transform"
        >
          <ArrowLeft size={19} />
        </button>
        <button
          type="button"
          onClick={() => setShowTablePicker(true)}
          className="flex-1 min-w-0 flex items-center gap-2 px-3 py-2.5 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-sm active:scale-[0.99] transition-transform"
        >
          <UtensilsCrossed size={17} className="text-orange-500 shrink-0" />
          <span className="font-extrabold text-sm text-slate-900 dark:text-white truncate">
            {selectedTable
              ? selectedTable.name
              : orderType === 'delivery'
                ? t('takeOrder.delivery', { defaultValue: 'Delivery' })
                : t('takeOrder.takeaway', { defaultValue: 'Takeaway' })}
          </span>
          {existingBillId && (
            <span className="px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 text-[10px] font-extrabold shrink-0">
              Active
            </span>
          )}
          <ChevronDown size={16} className="ml-auto text-slate-400 shrink-0" />
        </button>

        <button
          type="button"
          onClick={() => navigate('/settings')}
          title="Sync status"
          className="w-11 h-11 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shadow-sm flex items-center justify-center shrink-0 active:scale-95 transition-transform"
        >
          {syncIcon}
        </button>
      </div>

      {/* Search */}
      <div className="flex items-center gap-2 shrink-0 px-3 py-2 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-sm">
        <Search size={17} className="text-slate-400 shrink-0" />
        <input
          type="text"
          inputMode="search"
          placeholder={t('takeOrder.search_menu', { defaultValue: 'Search menu...' })}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="flex-1 min-w-0 bg-transparent outline-none text-sm font-medium text-slate-900 dark:text-white placeholder:text-slate-400"
        />
        {search && (
          <button type="button" onClick={() => setSearch('')} className="p-1 text-slate-400">
            <X size={16} />
          </button>
        )}
      </div>

      {/* Categories */}
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar shrink-0 py-0.5">
        <button
          type="button"
          onClick={() => setSelectedCategoryId(null)}
          className={clsx(
            'px-3 py-1.5 rounded-full text-xs font-extrabold whitespace-nowrap shrink-0 border transition-colors flex items-center gap-1',
            selectedCategoryId === null
              ? 'bg-orange-500 text-white border-orange-500'
              : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200/80 dark:border-slate-800'
          )}
        >
          <LayoutGrid size={12} /> {t('takeOrder.all', { defaultValue: 'All' })}
        </button>
        {sortedCategories.map((cat: any) => (
          <button
            type="button"
            key={cat.id}
            onClick={() => setSelectedCategoryId(cat.id)}
            className={clsx(
              'px-3 py-1.5 rounded-full text-xs font-extrabold whitespace-nowrap shrink-0 border transition-colors flex items-center gap-1',
              selectedCategoryId === cat.id
                ? 'bg-orange-500 text-white border-orange-500'
                : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200/80 dark:border-slate-800'
            )}
          >
            <span>{cat.icon || CATEGORY_EMOJI(cat.name)}</span>
            <span>{cat.name}</span>
          </button>
        ))}
      </div>

      {/* Menu grid */}
      <div
        ref={gridRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          if (el.scrollTop + el.clientHeight >= el.scrollHeight - 240) {
            setVisibleCount(prev => (prev < filteredItems.length ? prev + PAGE_SIZE : prev));
          }
        }}
        className="flex-1 min-h-0 overflow-y-auto grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-2 content-start pb-1 pos-scrollbar"
      >
        {items === undefined ? (
          <div className="col-span-full flex items-center justify-center h-full min-h-[180px] text-slate-400">
            <Loader2 size={26} className="animate-spin" />
          </div>
        ) : visibleItems.length === 0 ? (
          <div className="col-span-full flex flex-col items-center justify-center text-center h-full min-h-[180px] px-4">
            <PackageOpen size={26} className="text-slate-300 mb-2" />
            <p className="text-sm font-extrabold text-slate-700 dark:text-slate-200">
              {deferredSearch ? t('takeOrder.no_match', { defaultValue: 'No items match your search' }) : !hasMenu ? t('takeOrder.no_menu', { defaultValue: 'No items in the menu yet' }) : t('takeOrder.no_category', { defaultValue: 'No items in this category' })}
            </p>
            {deferredSearch || selectedCategoryId !== null ? (
              <button
                type="button"
                onClick={() => { setSearch(''); setSelectedCategoryId(null); }}
                className="mt-3 px-4 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200"
              >
                {t('takeOrder.show_all', { defaultValue: 'Show all items' })}
              </button>
            ) : null}
          </div>
        ) : visibleItems.map((item: Item) => (
          <ItemTile
            key={item.id}
            item={item}
            qty={cartQty[item.id!] || 0}
            formatCurrency={formatCurrency}
            onTap={handleItemTap}
          />
        ))}
      </div>

      {/* Bottom cart bar */}
      <button
        type="button"
        disabled={cart.length === 0}
        onClick={() => setIsCartOpen(true)}
        className={clsx(
          'shrink-0 w-full rounded-2xl px-4 py-3 flex items-center justify-between shadow-lg transition-all active:scale-[0.99]',
          cart.length > 0
            ? 'bg-orange-500 hover:bg-orange-600 text-white shadow-orange-500/25'
            : 'bg-white dark:bg-slate-900 text-slate-400 border border-slate-200/80 dark:border-slate-800 shadow-none'
        )}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <span className={clsx(
            'w-8 h-8 rounded-xl flex items-center justify-center shrink-0',
            cart.length > 0 ? 'bg-white/20' : 'bg-slate-100 dark:bg-slate-800'
          )}>
            <ShoppingBag size={17} />
          </span>
          <div className="text-left min-w-0">
            <div className="font-extrabold text-sm leading-tight truncate">
              {cart.length > 0 ? `${t('takeOrder.review_order', { defaultValue: 'Review Order' })} (${cartCount})` : t('takeOrder.tap_items', { defaultValue: 'Tap items to add' })}
            </div>
            {cart.length > 0 && (
              <div className="text-[11px] font-medium text-orange-100 truncate">
                {selectedTable ? selectedTable.name : orderType === 'delivery' ? t('takeOrder.delivery', { defaultValue: 'Delivery' }) : t('takeOrder.takeaway', { defaultValue: 'Takeaway' })}
              </div>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {cart.length > 0 && (
            <span className="font-extrabold text-base">{formatCurrency(totals.grandTotal)}</span>
          )}
          {cart.length > 0 && <ChevronDown size={18} className="rotate-180" />}
        </div>
      </button>

      {/* Cart sheet */}
      {isCartOpen && (
        <div className="fixed inset-0 z-[85] flex flex-col justify-end">
          <div className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm" onClick={closeCart} />
          <div className="relative bg-white dark:bg-slate-900 rounded-t-3xl shadow-2xl w-full max-w-2xl mx-auto flex flex-col max-h-[90vh] pb-[env(safe-area-inset-bottom)]">
            <div className="flex justify-center pt-2.5 pb-1 shrink-0">
              <div className="w-10 h-1 bg-slate-200 dark:bg-slate-700 rounded-full" />
            </div>
            <div className="px-4 pb-3 flex items-center justify-between gap-2 shrink-0 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2 min-w-0">
                <button
                  type="button"
                  onClick={closeCart}
                  title={t('takeOrder.back', { defaultValue: 'Back' })}
                  aria-label={t('takeOrder.back', { defaultValue: 'Back' })}
                  className="w-8 h-8 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center shrink-0"
                >
                  <ArrowLeft size={16} />
                </button>
                <div className="min-w-0">
                  <h2 className="font-extrabold text-base text-slate-900 dark:text-white truncate">
                    {selectedTable
                      ? selectedTable.name
                      : orderType === 'delivery'
                        ? t('takeOrder.delivery', { defaultValue: 'Delivery' })
                        : t('takeOrder.takeaway', { defaultValue: 'Takeaway' })}
                  </h2>
                  <p className="text-[11px] font-semibold text-slate-400">
                    {t('takeOrder.items_count', { count: cartCount, defaultValue: '{{count}} item(s)' })}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {cart.length > 0 && (
                  <button
                    type="button"
                    onClick={() => { resetOrder(); if (!selectedTable) setOrderType('parcel'); }}
                    className="px-3 py-1.5 rounded-xl text-xs font-bold text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                  >
                    {t('takeOrder.clear', { defaultValue: 'Clear' })}
                  </button>
                )}
                <button
                  type="button"
                  onClick={closeCart}
                  className="p-1.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300"
                >
                  <X size={17} />
                </button>
              </div>
            </div>

            {/* Items */}
            <div className="flex-1 min-h-0 overflow-y-auto px-4 divide-y divide-slate-100 dark:divide-slate-800">
              {cart.length === 0 ? (
                <div className="py-10 text-center text-sm font-semibold text-slate-400">
                  {t('takeOrder.no_items', { defaultValue: 'No items yet' })}
                </div>
              ) : cart.map((item, index) => (
                <div key={`${item.itemId}-${index}`} className="py-2.5 flex items-center gap-2">
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-bold text-slate-800 dark:text-slate-100 truncate">{item.name}</div>
                    {(item.selectedVariant || (item.selectedModifiers && item.selectedModifiers.length > 0) || item.itemNote) && (
                      <div className="text-[11px] font-semibold text-slate-400 truncate">
                        {[item.selectedVariant, ...(item.selectedModifiers || []), item.itemNote].filter(Boolean).join(' · ')}
                      </div>
                    )}
                    <div className="text-xs font-bold text-slate-500 dark:text-slate-400 mt-0.5">
                      {formatCurrency(item.total)}
                    </div>
                  </div>
                  <div className="flex items-center bg-slate-100 dark:bg-slate-800 rounded-full px-1 py-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => updateQty(index, item.quantity - 1)}
                      className="w-7 h-7 rounded-full flex items-center justify-center text-slate-700 dark:text-slate-200 active:bg-white dark:active:bg-slate-700"
                    >
                      <Minus size={13} strokeWidth={2.5} />
                    </button>
                    <span className="w-7 text-center text-sm font-extrabold text-slate-900 dark:text-white">
                      {item.quantity}
                    </span>
                    <button
                      type="button"
                      onClick={() => updateQty(index, item.quantity + 1)}
                      className="w-7 h-7 rounded-full flex items-center justify-center text-slate-700 dark:text-slate-200 active:bg-white dark:active:bg-slate-700"
                    >
                      <Plus size={13} strokeWidth={2.5} />
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => updateQty(index, 0)}
                    className="p-2 text-rose-400 active:text-rose-600 shrink-0"
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              ))}
            </div>

            {/* Note + direct order type + totals + send */}
            <div className="px-4 pt-3 pb-4 space-y-3 shrink-0 border-t border-slate-100 dark:border-slate-800">
              {!selectedTable && (
                <div className="grid grid-cols-2 gap-2">
                  {([
                    { id: 'parcel', label: t('takeOrder.takeaway', { defaultValue: 'Takeaway' }), icon: ShoppingBag },
                    { id: 'delivery', label: t('takeOrder.delivery', { defaultValue: 'Delivery' }), icon: Bike },
                  ] as const).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setOrderType(opt.id)}
                      className={clsx(
                        'py-2 rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 border transition-colors',
                        orderType === opt.id
                          ? 'bg-orange-500 text-white border-orange-500'
                          : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800'
                      )}
                    >
                      <opt.icon size={14} /> {opt.label}
                    </button>
                  ))}
                </div>
              )}

              <div className="flex items-center gap-2 px-3 py-2 bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-200/80 dark:border-slate-800">
                <StickyNote size={15} className="text-slate-400 shrink-0" />
                <input
                  type="text"
                  value={kitchenNote}
                  onChange={(e) => setKitchenNote(e.target.value)}
                  placeholder={t('takeOrder.kitchen_note', { defaultValue: 'Kitchen note (optional)' })}
                  className="flex-1 min-w-0 bg-transparent outline-none text-xs font-semibold text-slate-800 dark:text-white placeholder:text-slate-400"
                />
              </div>

              <div className="flex items-center justify-between text-xs font-bold text-slate-500 dark:text-slate-400">
                <span>{applyTax ? `${t('takeOrder.subtotal', { defaultValue: 'Subtotal' })} (${t('takeOrder.tax', { defaultValue: 'tax' })} ${taxRate}%)` : t('takeOrder.total', { defaultValue: 'Total' })}</span>
                <span className="text-base font-extrabold text-slate-900 dark:text-white">{formatCurrency(totals.grandTotal)}</span>
              </div>

              <button
                type="button"
                onClick={sendToKitchen}
                disabled={cart.length === 0 || isSending}
                className="w-full py-3.5 rounded-2xl bg-orange-500 hover:bg-orange-600 disabled:bg-slate-200 dark:disabled:bg-slate-800 disabled:text-slate-400 disabled:cursor-not-allowed text-white font-extrabold text-base shadow-lg shadow-orange-500/25 flex items-center justify-center gap-2 active:scale-[0.99] transition-all"
              >
                {isSending ? <Loader2 size={18} className="animate-spin" /> : <SendHorizontal size={18} />}
                <span>{isSending ? t('takeOrder.sending', { defaultValue: 'Sending...' }) : t('takeOrder.send_kitchen', { defaultValue: 'Send to Kitchen' })}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Customization sheet */}
      {customizingItem && (
        <div className="fixed inset-0 z-[90] flex flex-col justify-end">
          <div className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm" onClick={() => setCustomizingItem(null)} />
          <div className="relative bg-white dark:bg-slate-900 rounded-t-3xl shadow-2xl w-full max-w-lg mx-auto flex flex-col max-h-[88vh] pb-[env(safe-area-inset-bottom)]">
            <div className="flex justify-center pt-2.5 pb-1 shrink-0">
              <div className="w-10 h-1 bg-slate-200 dark:bg-slate-700 rounded-full" />
            </div>
            <div className="px-4 pb-3 flex items-center justify-between gap-2 shrink-0">
              <h2 className="font-extrabold text-base text-slate-900 dark:text-white truncate">{customizingItem.name}</h2>
              <button
                type="button"
                onClick={() => setCustomizingItem(null)}
                className="p-1.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 shrink-0"
              >
                <X size={17} />
              </button>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto px-4 space-y-4">
              {(customizingItem.variants || []).filter(v => v.name).length > 0 && (
                <div>
                  <label className="block text-[11px] font-extrabold uppercase tracking-wider text-slate-500 mb-2">{t('takeOrder.size_option', { defaultValue: 'Size / Option' })}</label>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {(customizingItem.variants || []).filter(v => v.name).map(v => {
                      const chosen = customVariant === v.name;
                      return (
                        <button
                          key={v.name}
                          type="button"
                          onClick={() => { setCustomVariant(v.name); setCustomVariantPrice(Number(v.price)); }}
                          className={clsx(
                            'p-2.5 rounded-xl border-2 text-center transition-colors',
                            chosen
                              ? 'bg-orange-500 text-white border-orange-500'
                              : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                          )}
                        >
                          <div className="text-xs font-bold truncate">{v.name}</div>
                          <div className={clsx('text-[11px] font-extrabold', chosen ? 'text-orange-100' : 'text-slate-500')}>
                            {formatCurrency(v.price)}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {(customizingItem.modifiers || []).filter(m => m.name).length > 0 && (
                <div>
                  <label className="block text-[11px] font-extrabold uppercase tracking-wider text-slate-500 mb-2">{t('takeOrder.add_ons', { defaultValue: 'Add-ons' })}</label>
                  <div className="grid grid-cols-2 gap-2">
                    {(customizingItem.modifiers || []).filter(m => m.name).map(m => {
                      const chosen = customMods.includes(m.name);
                      return (
                        <button
                          key={m.name}
                          type="button"
                          onClick={() => setCustomMods(prev => chosen ? prev.filter(n => n !== m.name) : [...prev, m.name])}
                          className={clsx(
                            'p-2.5 rounded-xl border text-left flex items-center justify-between transition-colors',
                            chosen
                              ? 'bg-orange-50 dark:bg-orange-950/40 border-orange-500 text-orange-700 dark:text-orange-300 font-bold'
                              : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 font-medium'
                          )}
                        >
                          <span className="text-xs truncate">{m.name}</span>
                          <span className="text-[11px] font-bold text-slate-400 shrink-0 ml-1">
                            {Number(m.price) > 0 ? `+${formatCurrency(Number(m.price))}` : 'Free'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div>
                <label className="block text-[11px] font-extrabold uppercase tracking-wider text-slate-500 mb-2">{t('takeOrder.item_note', { defaultValue: 'Item Note' })}</label>
                <input
                  type="text"
                  value={customNote}
                  onChange={(e) => setCustomNote(e.target.value)}
                  placeholder="e.g. No onions, extra spicy"
                  className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-semibold text-slate-900 dark:text-white outline-none"
                />
              </div>
            </div>
            <div className="p-4 shrink-0 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => {
                  const mods = (customizingItem.modifiers || []).filter(m => m.name && customMods.includes(m.name));
                  const extra = mods.reduce((sum, m) => sum + (Number(m.price) || 0), 0);
                  const base = customVariantPrice || customizingItem.salePrice || 0;
                  addItemToCart(customizingItem, {
                    price: Number((base + extra).toFixed(2)),
                    variant: customVariant && customVariant !== 'Regular' ? customVariant : undefined,
                    modifiers: mods.map(m => m.name),
                    note: customNote.trim() || undefined,
                  });
                  setCustomizingItem(null);
                }}
                className="w-full py-3.5 rounded-2xl bg-orange-500 hover:bg-orange-600 text-white font-extrabold text-base shadow-lg shadow-orange-500/25 flex items-center justify-center gap-2 active:scale-[0.99] transition-all"
              >
                <Plus size={18} strokeWidth={2.5} />
                <span>{t('takeOrder.add_to_order', { defaultValue: 'Add to Order' })}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default DeviceOrderScreen;
