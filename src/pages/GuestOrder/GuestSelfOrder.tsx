import React, { useState, useEffect, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  db,
  createRecordMetadata,
  updateRecordMetadata,
  type Item,
  type Category,
} from '../../services/db';
import {
  UtensilsCrossed,
  BedDouble,
  Plus,
  Minus,
  Send,
  CheckCircle2,
  Search,
  ChefHat,
  X,
} from 'lucide-react';
import clsx from 'clsx';

interface GuestCartLine {
  item: Item;
  quantity: number;
  selectedVariant?: string;
  selectedModifiers: string[];
  unitPrice: number;
  itemNote?: string;
}

const GuestSelfOrder: React.FC = () => {
  const [searchParams] = useSearchParams();
  const tableParam = searchParams.get('table') || '';
  const roomParam = searchParams.get('room') || '';

  const [businessName, setBusinessName] = useState('Hotel & Cafe Digital Menu');
  const [currency, setCurrency] = useState('$');
  const [decimals, setDecimals] = useState(2);
  const [categories, setCategories] = useState<Category[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [loading, setLoading] = useState(true);

  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [cart, setCart] = useState<GuestCartLine[]>([]);
  const [isCartDrawerOpen, setIsCartDrawerOpen] = useState(false);
  const [guestName, setGuestName] = useState('');
  const [kitchenNote, setKitchenNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [orderError, setOrderError] = useState<string | null>(null);
  const [submittedOrder, setSubmittedOrder] = useState<{
    kotNumber: string;
    targetLabel: string;
    itemCount: number;
    total: number;
  } | null>(null);

  const formatPrice = (val: number) => `${currency}${(Number(val) || 0).toFixed(decimals)}`;

  // Load menu: either from Local DB (when previewed on Desktop Master PC) or from /api/guest/menu over LAN Wi-Fi
  useEffect(() => {
    const loadMenu = async () => {
      setLoading(true);
      try {
        if (!window.electron) {
          // Guest Smartphone Browser over LAN HTTP
          const res = await fetch(
            `/api/guest/menu?table=${encodeURIComponent(tableParam)}&room=${encodeURIComponent(roomParam)}`
          );
          if (res.ok) {
            const data = await res.json();
            setBusinessName(data.businessName || 'Hotel & Cafe Digital Menu');
            setCurrency(data.currency || '$');
            setDecimals(data.decimals ?? 2);
            setCategories(data.categories || []);
            setItems(data.items || []);
            setLoading(false);
            return;
          }
        }

        // Local Desktop Preview fallback (reads directly from local Dexie DB)
        const localItems = await db.items
          .filter(i => !i.deletedAt && i.itemType !== 'raw_ingredient' && (i.salePrice || 0) > 0)
          .toArray();
        const localCats = await db.categories.filter(c => !c.deletedAt).toArray();
        const rawBiz = localStorage.getItem('businessDetails');
        const biz = rawBiz ? JSON.parse(rawBiz) : {};
        const rawSettings = localStorage.getItem('appSettings');
        const settings = rawSettings ? JSON.parse(rawSettings) : {};

        setBusinessName(biz.name || 'Hotel & Cafe Digital Menu');
        setCurrency(settings.currency || '$');
        setDecimals(settings.decimals ?? 2);
        setCategories(localCats);
        setItems(localItems);
      } catch (err) {
        console.error('Failed to load guest menu:', err);
      } finally {
        setLoading(false);
      }
    };
    loadMenu();
  }, [tableParam, roomParam]);

  const filteredItems = useMemo(() => {
    return items.filter(it => {
      if (selectedCategoryId !== 'all' && it.categoryId !== selectedCategoryId) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        return (
          (it.name || '').toLowerCase().includes(q) ||
          (it.arabicName || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [items, selectedCategoryId, search]);

  const addToCart = (item: Item) => {
    setCart(prev => {
      const idx = prev.findIndex(line => line.item.id === item.id);
      if (idx > -1) {
        const copy = [...prev];
        copy[idx] = { ...copy[idx], quantity: copy[idx].quantity + 1 };
        return copy;
      }
      return [
        ...prev,
        {
          item,
          quantity: 1,
          selectedModifiers: [],
          unitPrice: Number(item.salePrice) || 0,
        },
      ];
    });
  };

  const updateCartQty = (itemId: string, delta: number) => {
    setCart(prev =>
      prev
        .map(line =>
          line.item.id === itemId ? { ...line, quantity: Math.max(0, line.quantity + delta) } : line
        )
        .filter(line => line.quantity > 0)
    );
  };

  const getItemQtyInCart = (itemId: string) => {
    return cart.find(l => l.item.id === itemId)?.quantity || 0;
  };

  const totalCartItems = useMemo(() => cart.reduce((s, l) => s + l.quantity, 0), [cart]);
  const totalCartAmount = useMemo(
    () => cart.reduce((s, l) => s + l.quantity * l.unitPrice, 0),
    [cart]
  );

  const handlePlaceOrder = async () => {
    if (cart.length === 0 || submitting) return;
    setSubmitting(true);
    setOrderError(null);
    try {
      const orderPayload = {
        tableName: tableParam || undefined,
        roomNumber: roomParam || undefined,
        guestName: guestName.trim() || undefined,
        kitchenNote: kitchenNote.trim() || undefined,
        items: cart.map(line => ({
          itemId: line.item.id,
          name: line.item.name,
          arabicName: line.item.arabicName,
          quantity: line.quantity,
          price: line.unitPrice,
          selectedVariant: line.selectedVariant,
          selectedModifiers: line.selectedModifiers,
          itemNote: line.itemNote,
          kitchenStation: line.item.kitchenStation || 'kitchen',
        })),
      };

      if (!window.electron) {
        const res = await fetch('/api/guest/order', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(orderPayload),
        });
        if (res.ok) {
          const result = await res.json();
          setSubmittedOrder({
            kotNumber: result.kotNumber,
            targetLabel: result.targetLabel,
            itemCount: totalCartItems,
            total: totalCartAmount,
          });
          setCart([]);
          setIsCartDrawerOpen(false);
          setSubmitting(false);
          return;
        }

        // The guest phone must never fall back to its own empty local DB.
        // It would create an order that never reaches the kitchen.
        let message = 'Could not send your order. Please tell the staff.';
        try {
          const body = await res.json();
          if (body?.error) message = body.error;
        } catch { /* non-JSON error body */ }
        setOrderError(message);
        setSubmitting(false);
        return;
      }

      // Local Desktop / Preview direct DB execution
      const kotCount = await db.kots.count();
      const kotNumber = `KOT-QR-${String(kotCount + 1).padStart(3, '0')}`;
      const isRoom = Boolean(roomParam);
      const targetLabel = isRoom ? `Room ${roomParam}` : tableParam || 'Counter Order';

      const mappedInvoiceItems = orderPayload.items.map(it => ({
        itemId: it.itemId,
        name: it.name,
        arabicName: it.arabicName,
        quantity: it.quantity,
        price: it.price,
        total: it.quantity * it.price,
        kitchenStation: (it.kitchenStation || 'kitchen') as any,
      }));

      let heldBillId: string | undefined;
      if (tableParam) {
        const existingBill = await db.heldBills
          .filter(b => !b.deletedAt && (b.tableName === tableParam || b.name === tableParam))
          .first();
        if (existingBill) {
          heldBillId = existingBill.id;
          await db.heldBills.update(existingBill.id, {
            cartItems: [...(existingBill.cartItems || []), ...mappedInvoiceItems],
            kotStatus: 'sent',
            ...updateRecordMetadata(),
          });
        } else {
          const hbMeta = createRecordMetadata();
          heldBillId = hbMeta.id;
          await db.heldBills.add({
            ...hbMeta,
            name: tableParam,
            tableName: tableParam,
            cartItems: mappedInvoiceItems,
            customerId: null,
            orderType: 'dine_in',
            kitchenNote: kitchenNote.trim(),
            waiterName: 'QR Self-Order',
            kotStatus: 'sent',
            createdAt: new Date(),
          });
        }
      }

      if (roomParam) {
        const openFolio = await db.folios
          .filter(f => !f.deletedAt && f.roomNumber === roomParam && f.status === 'open')
          .first();
        if (openFolio) {
          const summary = mappedInvoiceItems.map(i => `${i.quantity}x ${i.name}`).join(', ');
          const updatedCharges = [
            ...(openFolio.charges || []),
            {
              id: `qr-${Date.now()}`,
              date: new Date(),
              category: 'room_service' as const,
              description: `QR Room Service (${kotNumber}): ${summary}`,
              amount: totalCartAmount,
              taxAmount: 0,
              totalAmount: totalCartAmount,
              postedBy: 'Guest QR Self-Order',
            },
          ];
          const totalCharges = Number(updatedCharges.reduce((s, c) => s + c.totalAmount, 0).toFixed(2));
          await db.folios.update(openFolio.id, {
            charges: updatedCharges,
            totalCharges,
            balance: Number((totalCharges - openFolio.totalPayments).toFixed(2)),
            ...updateRecordMetadata(),
          });
        }
      }

      await db.kots.add({
        ...createRecordMetadata(),
        kotNumber,
        tableName: tableParam || undefined,
        roomNumber: roomParam || undefined,
        heldBillId,
        orderType: isRoom ? 'room_service' : 'dine_in',
        waiterName: guestName.trim() ? `Guest: ${guestName.trim()}` : 'QR Self-Order',
        kitchenNote: kitchenNote.trim(),
        status: 'queued',
        createdAt: new Date(),
        items: mappedInvoiceItems.map(it => ({
          itemId: it.itemId,
          name: it.name,
          arabicName: it.arabicName,
          quantity: it.quantity,
          station: it.kitchenStation,
          status: 'queued',
        })),
      });

      setSubmittedOrder({
        kotNumber,
        targetLabel,
        itemCount: totalCartItems,
        total: totalCartAmount,
      });
      setCart([]);
      setIsCartDrawerOpen(false);
    } catch (err) {
      console.error('Guest order failed:', err);
      setOrderError('Could not send your order. Please tell the staff.');
    } finally {
      setSubmitting(false);
    }
  };

  if (submittedOrder) {
    return (
      <div className="min-h-screen bg-slate-950 text-white flex flex-col items-center justify-center p-6 text-center">
        <div className="w-20 h-20 rounded-full bg-emerald-500/20 border-2 border-emerald-500 flex items-center justify-center text-emerald-400 mb-5 animate-bounce">
          <CheckCircle2 size={42} />
        </div>
        <span className="px-3 py-1 rounded-full bg-emerald-500/10 text-emerald-400 text-xs font-bold uppercase tracking-widest border border-emerald-500/20">
          Sent Directly to Kitchen KDS
        </span>
        <h1 className="text-3xl font-black mt-3">Order Received!</h1>
        <p className="text-slate-400 text-sm mt-1 max-w-sm">
          Our chefs and baristas have started preparing your order for{' '}
          <strong className="text-white">{submittedOrder.targetLabel}</strong>.
        </p>

        <div className="mt-6 bg-slate-900 border border-slate-800 rounded-2xl p-5 w-full max-w-sm space-y-2 text-left">
          <div className="flex justify-between text-xs text-slate-400">
            <span>Kitchen Ticket #:</span>
            <span className="font-mono font-bold text-emerald-400">{submittedOrder.kotNumber}</span>
          </div>
          <div className="flex justify-between text-xs text-slate-400">
            <span>Destination:</span>
            <span className="font-bold text-white">{submittedOrder.targetLabel}</span>
          </div>
          <div className="flex justify-between text-xs text-slate-400">
            <span>Items Ordered:</span>
            <span className="font-bold text-white">{submittedOrder.itemCount} item(s)</span>
          </div>
          <div className="flex justify-between text-sm font-black pt-2 border-t border-slate-800">
            <span>Order Total:</span>
            <span className="font-mono text-emerald-400">{formatPrice(submittedOrder.total)}</span>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setSubmittedOrder(null)}
          className="mt-6 px-6 py-3 rounded-2xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs uppercase tracking-wider"
        >
          Order More Items
        </button>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white pb-28">
      {/* Sticky Top Hero Banner */}
      <div className="sticky top-0 z-30 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 px-4 py-3.5 shadow-sm">
        <div className="max-w-3xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-orange-500 text-white flex items-center justify-center shadow-md">
              {roomParam ? <BedDouble size={20} /> : <UtensilsCrossed size={20} />}
            </div>
            <div>
              <h1 className="font-extrabold text-base leading-tight">{businessName}</h1>
              <div className="flex items-center gap-1.5 mt-0.5">
                {roomParam ? (
                  <span className="px-2 py-0.5 rounded-full bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 text-[10px] font-black uppercase">
                    🛎️ Hotel Room Service • Room {roomParam}
                  </span>
                ) : tableParam ? (
                  <span className="px-2 py-0.5 rounded-full bg-orange-500/10 text-orange-600 dark:text-orange-400 text-[10px] font-black uppercase">
                    🍽️ Dine-In • {tableParam}
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 text-[10px] font-black uppercase">
                    📱 Digital Self-Ordering Menu
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Search & Category Pills */}
        <div className="max-w-3xl mx-auto mt-3 space-y-2.5">
          <div className="relative">
            <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search dishes, drinks, desserts..."
              className="w-full pl-9 pr-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-semibold outline-none"
            />
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
            <button
              type="button"
              onClick={() => setSelectedCategoryId('all')}
              className={clsx(
                'px-3.5 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition-all',
                selectedCategoryId === 'all'
                  ? 'bg-orange-500 text-white shadow-sm'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
              )}
            >
              All Menu ({items.length})
            </button>
            {categories.map(cat => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setSelectedCategoryId(cat.id)}
                className={clsx(
                  'px-3.5 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition-all',
                  selectedCategoryId === cat.id
                    ? 'bg-orange-500 text-white shadow-sm'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                )}
              >
                {cat.name}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Menu Grid */}
      <div className="max-w-3xl mx-auto p-4">
        {loading ? (
          <div className="py-20 text-center text-slate-400 text-sm">Loading digital menu...</div>
        ) : filteredItems.length === 0 ? (
          <div className="py-20 text-center text-slate-400 text-sm">No dishes found in this category.</div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            {filteredItems.map(item => {
              const qty = getItemQtyInCart(item.id);
              return (
                <div
                  key={item.id}
                  className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-3.5 flex items-center justify-between gap-3 shadow-sm"
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    {item.image ? (
                      <img
                        src={item.image}
                        alt={item.name}
                        className="w-16 h-16 rounded-xl object-cover shrink-0 border border-slate-100 dark:border-slate-800"
                      />
                    ) : (
                      <div className="w-16 h-16 rounded-xl bg-orange-500/10 text-orange-500 flex items-center justify-center shrink-0">
                        <ChefHat size={24} />
                      </div>
                    )}
                    <div className="min-w-0">
                      <h3 className="font-bold text-sm text-slate-900 dark:text-white truncate">
                        {item.name}
                      </h3>
                      {item.arabicName && (
                        <p className="text-xs text-slate-400 truncate" dir="rtl">
                          {item.arabicName}
                        </p>
                      )}
                      <p className="font-mono font-black text-sm text-orange-600 dark:text-orange-400 mt-1">
                        {formatPrice(item.salePrice)}
                      </p>
                    </div>
                  </div>

                  {qty === 0 ? (
                    <button
                      type="button"
                      onClick={() => addToCart(item)}
                      className="px-3.5 py-2 rounded-xl bg-orange-500 hover:bg-orange-600 text-white text-xs font-bold flex items-center gap-1 shrink-0 shadow-sm"
                    >
                      <Plus size={14} /> Add
                    </button>
                  ) : (
                    <div className="flex items-center gap-2 bg-slate-100 dark:bg-slate-800 rounded-xl p-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => updateCartQty(item.id, -1)}
                        className="w-7 h-7 rounded-lg bg-white dark:bg-slate-700 flex items-center justify-center text-slate-700 dark:text-white"
                      >
                        <Minus size={13} />
                      </button>
                      <span className="font-mono font-black text-xs w-5 text-center">{qty}</span>
                      <button
                        type="button"
                        onClick={() => updateCartQty(item.id, 1)}
                        className="w-7 h-7 rounded-lg bg-orange-500 text-white flex items-center justify-center"
                      >
                        <Plus size={13} />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Floating Bottom Cart Bar */}
      {totalCartItems > 0 && (
        <div className="fixed bottom-4 inset-x-4 max-w-3xl mx-auto z-40">
          <button
            type="button"
            onClick={() => setIsCartDrawerOpen(true)}
            className="w-full py-4 px-5 rounded-2xl bg-orange-500 hover:bg-orange-600 text-white shadow-2xl shadow-orange-500/30 flex items-center justify-between font-bold"
          >
            <div className="flex items-center gap-2.5">
              <span className="w-7 h-7 rounded-lg bg-white/20 font-mono text-xs font-black flex items-center justify-center">
                {totalCartItems}
              </span>
              <span className="text-sm">View Order & Send to Kitchen</span>
            </div>
            <span className="font-mono text-base font-black">{formatPrice(totalCartAmount)}</span>
          </button>
        </div>
      )}

      {/* Cart Checkout Sheet */}
      {isCartDrawerOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white dark:bg-slate-900 rounded-t-3xl sm:rounded-3xl max-w-lg w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <h3 className="text-lg font-black">Confirm Your Order</h3>
                <p className="text-xs text-slate-500">
                  {roomParam
                    ? `Charging to Hotel Room ${roomParam} Folio`
                    : tableParam
                    ? `Serving at ${tableParam}`
                    : 'Counter Pickup Order'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsCartDrawerOpen(false)}
                className="p-1.5 rounded-xl bg-slate-100 dark:bg-slate-800"
              >
                <X size={18} />
              </button>
            </div>

            <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-60 overflow-y-auto">
              {cart.map(line => (
                <div key={line.item.id} className="py-2.5 flex items-center justify-between gap-3">
                  <div>
                    <p className="font-bold text-xs">{line.item.name}</p>
                    <span className="text-[11px] font-mono text-slate-400">
                      {formatPrice(line.unitPrice)} × {line.quantity}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => updateCartQty(line.item.id, -1)}
                      className="w-6 h-6 rounded bg-slate-100 dark:bg-slate-800 flex items-center justify-center"
                    >
                      <Minus size={12} />
                    </button>
                    <span className="font-mono text-xs font-bold w-4 text-center">{line.quantity}</span>
                    <button
                      type="button"
                      onClick={() => updateCartQty(line.item.id, 1)}
                      className="w-6 h-6 rounded bg-orange-500 text-white flex items-center justify-center"
                    >
                      <Plus size={12} />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className="space-y-3 pt-2">
              <input
                type="text"
                value={guestName}
                onChange={e => setGuestName(e.target.value)}
                placeholder="Your Name (Optional)"
                className="w-full p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold"
              />
              <textarea
                rows={2}
                value={kitchenNote}
                onChange={e => setKitchenNote(e.target.value)}
                placeholder="Special requests (e.g. No sugar, extra spicy, oat milk)..."
                className="w-full p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"
              />
            </div>

            <div className="p-3.5 rounded-2xl bg-slate-100 dark:bg-slate-800 flex items-center justify-between">
              <span className="text-xs font-bold">Total Order Amount</span>
              <span className="font-mono font-black text-lg text-orange-500">
                {formatPrice(totalCartAmount)}
              </span>
            </div>

            {orderError && (
              <div className="p-3 rounded-xl bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 text-red-600 dark:text-red-400 text-xs font-semibold">
                {orderError}
              </div>
            )}

            <button
              type="button"
              onClick={handlePlaceOrder}
              disabled={submitting}
              className="w-full py-3.5 rounded-2xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-extrabold text-xs uppercase tracking-wider flex items-center justify-center gap-2 shadow-lg"
            >
              <Send size={15} />
              {submitting ? 'Sending Order to Kitchen...' : 'Fire Order to Kitchen Now'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default GuestSelfOrder;
