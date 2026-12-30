import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  Menu,
  ShoppingBag,
  Bike,
  UtensilsCrossed,
  Users,
  Plus,
  CheckCircle2,
  ChefHat,
  Clock,
  ArrowRightLeft,
  Merge,
  Sparkles,
  Flame,
  Bell,
} from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, updateRecordMetadata, softDeleteMetadata, type HeldBill } from '../../services/db';
import { useSettings, type RestaurantTable } from '../../contexts/SettingsContext';
import { useAuth } from '../../contexts/AuthContext';
import { useNotification } from '../../contexts/NotificationContext';
import { SyncEngine } from '../../services/syncEngine';
import { useTranslation } from 'react-i18next';
import clsx from 'clsx';

interface TableSelectionScreenProps {
  onSelectTable: (table: RestaurantTable | null) => void | Promise<void>;
  onSelectOrderType?: (type: 'parcel' | 'delivery') => void;
  onBack?: () => void;
}

const DEFAULT_ZONES = ['All Zones', 'Main Hall', 'Outdoor Patio', 'VIP Lounge', 'Family Section'];

const TableSelectionScreen: React.FC<TableSelectionScreenProps> = ({ onSelectTable, onSelectOrderType, onBack }) => {
  const navigate = useNavigate();
  const { t } = useTranslation();
  const { settings, updateSettings, formatCurrency } = useSettings();
  const { activeBranchId } = useAuth();
  const { addToast } = useNotification();

  const tables = useMemo(() => settings.tables || [], [settings.tables]);
  const [selectedZone, setSelectedZone] = useState<string>('All Zones');

  // Table Operation Modals: Transfer / Merge / Quick Add Table
  const [operationMode, setOperationMode] = useState<'none' | 'transfer' | 'merge'>('none');
  const [sourceTableName, setSourceTableName] = useState<string | null>(null);
  const [isAddTableOpen, setIsAddTableOpen] = useState(false);
  const [newTableName, setNewTableName] = useState('');
  const [newTableCapacity, setNewTableCapacity] = useState(4);
  const [newTableZone, setNewTableZone] = useState('Main Hall');

  // Load all active held bills (active table orders)
  const heldBillsQuery = useLiveQuery(async () => {
    if (!activeBranchId) return [];
    const bills = await db.heldBills
      .where('branchId')
      .equals(activeBranchId)
      .toArray();
    return bills.filter(b => !b.deletedAt);
  }, [activeBranchId]);
  const heldBills = useMemo(() => heldBillsQuery || [], [heldBillsQuery]);

  // Load active KOTs to reflect real-time kitchen status on each table
  const activeKotsQuery = useLiveQuery(async () => {
    const kots = await db.kots
      .filter(k => !k.deletedAt && (!activeBranchId || k.branchId === activeBranchId))
      .toArray();
    return kots;
  }, [activeBranchId]);
  const activeKots = useMemo(() => activeKotsQuery || [], [activeKotsQuery]);

  // Build occupancy & kitchen status map: tableName → status details
  const occupancyMap = useMemo(() => {
    const map = new Map<
      string,
      {
        bill: HeldBill;
        itemCount: number;
        runningTotal: number;
        createdAt: Date;
        kotStatus: 'none' | 'sent' | 'preparing' | 'ready' | 'served' | 'bill_printed';
        waiterName?: string;
      }
    >();

    for (const bill of heldBills) {
      const key = bill.tableName || bill.name;
      if (key) {
        const itemCount =
          bill.cartItems?.reduce((sum: number, item: any) => sum + (Number(item.quantity) || 1), 0) ?? 0;
        const runningTotal =
          bill.cartItems?.reduce(
            (sum: number, item: any) => sum + (Number(item.total) || Number(item.price) * Number(item.quantity) || 0),
            0
          ) ?? 0;

        // Check latest KOT for this table
        const tableKots = activeKots.filter(k => k.tableName === key);
        let derivedKotStatus: 'none' | 'sent' | 'preparing' | 'ready' | 'served' | 'bill_printed' =
          bill.kotStatus || 'sent';

        if (tableKots.some(k => k.status === 'ready')) {
          derivedKotStatus = 'ready';
        } else if (tableKots.some(k => k.status === 'preparing')) {
          derivedKotStatus = 'preparing';
        } else if (tableKots.some(k => k.status === 'queued')) {
          derivedKotStatus = 'sent';
        }

        map.set(key, {
          bill,
          itemCount,
          runningTotal,
          createdAt: bill.createdAt,
          kotStatus: derivedKotStatus,
          waiterName: bill.waiterName,
        });
      }
    }
    return map;
  }, [heldBills, activeKots]);

  const zones = useMemo(() => {
    const dynamicZones = new Set<string>(DEFAULT_ZONES);
    tables.forEach(t => {
      if (t.zone) dynamicZones.add(t.zone);
    });
    return Array.from(dynamicZones);
  }, [tables]);

  const filteredTables = useMemo(() => {
    if (selectedZone === 'All Zones') return tables;
    return tables.filter(t => (t.zone || 'Main Hall') === selectedZone);
  }, [tables, selectedZone]);

  const getElapsedText = (date: Date) => {
    const mins = Math.max(0, Math.floor((new Date().getTime() - new Date(date).getTime()) / 60000));
    if (mins < 1) return 'Just seated';
    if (mins < 60) return `${mins}m`;
    return `${Math.floor(mins / 60)}h ${mins % 60}m`;
  };

  // Handle Table Transfer or Merge when operationMode is active
  const handleTableClick = async (table: RestaurantTable) => {
    if (operationMode === 'none') {
      onSelectTable(table);
      return;
    }

    if (!sourceTableName) {
      const occ = occupancyMap.get(table.name);
      if (!occ) {
        addToast(`Select an occupied table first to ${operationMode}.`, 'warning');
        return;
      }
      setSourceTableName(table.name);
      addToast(
        `Selected ${table.name}. Now tap destination table to ${operationMode}.`,
        'info'
      );
      return;
    }

    if (sourceTableName === table.name) {
      setSourceTableName(null);
      setOperationMode('none');
      return;
    }

    const sourceOcc = occupancyMap.get(sourceTableName);
    const destOcc = occupancyMap.get(table.name);

    if (!sourceOcc) {
      setOperationMode('none');
      setSourceTableName(null);
      return;
    }

    if (operationMode === 'transfer') {
      if (destOcc) {
        addToast(`${table.name} is already occupied! Use Merge Tables instead.`, 'warning');
        return;
      }
      await db.heldBills.update(sourceOcc.bill.id, {
        name: table.name,
        tableName: table.name,
        tableCapacity: table.capacity,
        tableZone: table.zone || 'Main Hall',
        ...updateRecordMetadata(),
      });
      // Update any active KOTs pointing to sourceTableName
      const kotsToMove = activeKots.filter(k => k.tableName === sourceTableName);
      for (const kot of kotsToMove) {
        await db.kots.update(kot.id, {
          tableName: table.name,
          ...updateRecordMetadata(),
        });
      }
      addToast(`Transferred order from ${sourceTableName} → ${table.name}`, 'success');
      setOperationMode('none');
      setSourceTableName(null);
      SyncEngine.syncNow().catch(() => {});
      return;
    }

    if (operationMode === 'merge') {
      if (!destOcc) {
        addToast(`Destination ${table.name} is empty! Use Transfer Table instead.`, 'warning');
        return;
      }
      // Combine items from sourceOcc.bill into destOcc.bill
      const combinedItems = [...(destOcc.bill.cartItems || [])];
      for (const srcItem of sourceOcc.bill.cartItems || []) {
        const match = combinedItems.find(
          i =>
            i.itemId === srcItem.itemId &&
            (i.selectedVariant || '') === (srcItem.selectedVariant || '') &&
            (i.itemNote || '') === (srcItem.itemNote || '')
        );
        if (match) {
          match.quantity += srcItem.quantity;
          match.total = match.quantity * match.price;
        } else {
          combinedItems.push({ ...srcItem });
        }
      }

      await db.heldBills.update(destOcc.bill.id, {
        cartItems: combinedItems,
        kitchenNote: [destOcc.bill.kitchenNote, sourceOcc.bill.kitchenNote].filter(Boolean).join(' | '),
        ...updateRecordMetadata(),
      });
      await db.heldBills.update(sourceOcc.bill.id, softDeleteMetadata());

      addToast(`Merged ${sourceTableName} into ${table.name}`, 'success');
      setOperationMode('none');
      setSourceTableName(null);
      SyncEngine.syncNow().catch(() => {});
    }
  };

  const handleQuickAddTable = () => {
    const trimmed = newTableName.trim();
    if (!trimmed) return;
    if (tables.some(t => t.name.toLowerCase() === trimmed.toLowerCase())) {
      addToast('Table with this name already exists', 'warning');
      return;
    }
    const newT: RestaurantTable = {
      id: `tbl-${Date.now()}`,
      name: trimmed,
      capacity: Number(newTableCapacity) || 4,
      zone: newTableZone || 'Main Hall',
    };
    updateSettings({ tables: [...tables, newT] });
    setNewTableName('');
    setIsAddTableOpen(false);
    addToast(`Added ${trimmed} (${newT.zone})`, 'success');
  };

  const handleSeedDefaultFloorPlan = () => {
    const seeded: RestaurantTable[] = [
      { id: 't-1', name: 'Table 1', capacity: 2, zone: 'Main Hall' },
      { id: 't-2', name: 'Table 2', capacity: 4, zone: 'Main Hall' },
      { id: 't-3', name: 'Table 3', capacity: 4, zone: 'Main Hall' },
      { id: 't-4', name: 'Table 4', capacity: 6, zone: 'Main Hall' },
      { id: 't-5', name: 'Patio 1', capacity: 4, zone: 'Outdoor Patio' },
      { id: 't-6', name: 'Patio 2', capacity: 4, zone: 'Outdoor Patio' },
      { id: 't-7', name: 'VIP Room 1', capacity: 8, zone: 'VIP Lounge' },
      { id: 't-8', name: 'Family Majlis 1', capacity: 10, zone: 'Family Section' },
    ];
    updateSettings({ tables: seeded });
    addToast('Loaded 8-table multi-zone restaurant floor plan!', 'success');
  };

  const occupiedCount = heldBills.filter(b => b.tableName).length;
  const readyCount = Array.from(occupancyMap.values()).filter(o => o.kotStatus === 'ready').length;

  return (
    <div className="flex flex-col h-full bg-slate-50 dark:bg-slate-950 pb-[env(safe-area-inset-bottom)]">
      {/* Header */}
      <div className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-4 pt-4 pb-3 shrink-0 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            {!window.electron && (
              <button
                type="button"
                onClick={() => window.dispatchEvent(new CustomEvent('app:toggle-sidebar'))}
                title={t('takeOrder.menu', { defaultValue: 'Menu' })}
                aria-label={t('takeOrder.menu', { defaultValue: 'Menu' })}
                className="w-9 h-9 rounded-2xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center active:scale-95 transition-transform"
              >
                <Menu size={18} className="text-slate-700 dark:text-slate-300" />
              </button>
            )}
            <button
              type="button"
              onClick={() => { if (onBack) onBack(); else navigate(-1); }}
              title={t('takeOrder.back', { defaultValue: 'Back' })}
              aria-label={t('takeOrder.back', { defaultValue: 'Back' })}
              className="w-9 h-9 rounded-2xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center active:scale-95 transition-transform"
            >
              <ArrowLeft size={18} className="text-slate-700 dark:text-slate-300" />
            </button>
            <div>
              <h1 className="text-lg font-extrabold text-slate-900 dark:text-white leading-tight">
                {t('takeOrder.choose_service', { defaultValue: 'Choose how to serve' })}
              </h1>
              <p className="text-xs font-semibold text-orange-600 dark:text-orange-400">
                {t('takeOrder.step_service', { defaultValue: 'Step 1 of 3 · Select table or takeaway' })}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {t('takeOrder.tables_occupied', { count: occupiedCount, total: tables.length, defaultValue: '{{count}} of {{total}} tables occupied' })}
                {readyCount > 0 && (
                  <span className="ml-2 text-emerald-600 dark:text-emerald-400 font-bold">
                    • {readyCount} table(s) food READY for pickup!
                  </span>
                )}
              </p>
            </div>
          </div>

          {/* Action Toolbar: Transfer / Merge / KDS / Add Table */}
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => {
                setOperationMode(prev => (prev === 'transfer' ? 'none' : 'transfer'));
                setSourceTableName(null);
              }}
              className={clsx(
                'px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 border transition-all',
                operationMode === 'transfer'
                  ? 'bg-blue-600 text-white border-blue-600 shadow-md'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
              )}
            >
              <ArrowRightLeft size={13} />
              {operationMode === 'transfer'
                ? sourceTableName
                  ? `Transfer ${sourceTableName} → ...`
                  : 'Tap Occupied Table'
                : 'Transfer Table'}
            </button>

            <button
              type="button"
              onClick={() => {
                setOperationMode(prev => (prev === 'merge' ? 'none' : 'merge'));
                setSourceTableName(null);
              }}
              className={clsx(
                'px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 border transition-all',
                operationMode === 'merge'
                  ? 'bg-purple-600 text-white border-purple-600 shadow-md'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
              )}
            >
              <Merge size={13} />
              {operationMode === 'merge'
                ? sourceTableName
                  ? `Merge ${sourceTableName} + ...`
                  : 'Tap 1st Table'
                : 'Merge Tables'}
            </button>

            {window.electron && settings.enableKds !== false && (
            <button
              type="button"
              onClick={() => navigate('/kds')}
              className="px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 bg-orange-500/10 text-orange-600 dark:text-orange-400 border border-orange-500/30 hover:bg-orange-500/20"
            >
              <ChefHat size={14} /> Live KDS
            </button>
            )}

            <button
              type="button"
              onClick={() => setIsAddTableOpen(true)}
              className="px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1 bg-emerald-600 text-white hover:bg-emerald-500"
            >
              <Plus size={14} /> Add Table
            </button>

            {onSelectOrderType ? (
              <>
                <button
                  type="button"
                  onClick={() => onSelectOrderType('parcel')}
                  className="px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:border-orange-400"
                >
                  <ShoppingBag size={14} /> {t('takeOrder.takeaway', { defaultValue: 'Takeaway' })}
                </button>
                <button
                  type="button"
                  onClick={() => onSelectOrderType('delivery')}
                  className="px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:border-orange-400"
                >
                  <Bike size={14} /> {t('takeOrder.delivery', { defaultValue: 'Delivery' })}
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => onSelectTable(null)}
                className="px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 bg-orange-500 hover:bg-orange-600 text-white shadow-sm"
              >
                <Plus size={14} /> Direct Order
              </button>
            )}
          </div>
        </div>

        {/* Zone Filter Tabs & Status Legend */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            {zones.map(zone => (
              <button
                key={zone}
                type="button"
                onClick={() => setSelectedZone(zone)}
                className={clsx(
                  'px-3 py-1 rounded-xl text-xs font-bold whitespace-nowrap transition-all',
                  selectedZone === zone
                    ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 shadow-sm'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-200'
                )}
              >
                {zone}
              </button>
            ))}
          </div>

          {/* Status Legend */}
          <div className="hidden sm:flex items-center gap-3 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            <span className="flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" /> Free
            </span>
            <span className="flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-full bg-amber-500" /> Seated / Ordering
            </span>
            <span className="flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-full bg-blue-500" /> Cooking in KDS
            </span>
            <span className="flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 ring-2 ring-emerald-500/40" /> Food Ready
            </span>
          </div>
        </div>
      </div>

      {/* Table Grid */}
      <div className="flex-1 overflow-y-auto p-4">
        {tables.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-64 text-center px-6 bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800">
            <div className="w-16 h-16 bg-orange-500/10 rounded-2xl flex items-center justify-center mb-3 text-orange-500">
              <UtensilsCrossed size={28} />
            </div>
            <p className="font-bold text-slate-800 dark:text-white text-base">No Restaurant Tables Configured</p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-sm">
              Generate our pre-configured multi-zone floor plan with one click or add custom tables.
            </p>
            <div className="flex items-center gap-3 mt-4">
              <button
                type="button"
                onClick={handleSeedDefaultFloorPlan}
                className="px-4 py-2.5 rounded-xl bg-orange-500 hover:bg-orange-600 text-white font-bold text-xs flex items-center gap-1.5 shadow-lg shadow-orange-500/20"
              >
                <Sparkles size={15} /> Load Default 8-Table Floor Plan
              </button>
              <button
                type="button"
                onClick={() => setIsAddTableOpen(true)}
                className="px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-bold text-xs"
              >
                + Custom Table
              </button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-2.5 sm:gap-3.5">
            {filteredTables.map(table => {
              const occupancy = occupancyMap.get(table.name);
              const isOccupied = !!occupancy;
              const isSelectedSource = sourceTableName === table.name;
              const isFoodReady = occupancy?.kotStatus === 'ready';
              const isCooking = occupancy?.kotStatus === 'preparing';

              return (
                <button
                  key={table.id}
                  type="button"
                  onClick={() => handleTableClick(table)}
                  className={clsx(
                    'relative flex flex-col justify-between rounded-2xl border-2 p-4 min-h-[140px] active:scale-[0.98] transition-all text-left',
                    isSelectedSource
                      ? 'ring-4 ring-blue-500 border-blue-600 bg-blue-50 dark:bg-blue-950/40'
                      : isFoodReady
                      ? 'bg-emerald-50/90 dark:bg-emerald-950/40 border-emerald-500 shadow-lg shadow-emerald-500/10'
                      : isCooking
                      ? 'bg-blue-50/80 dark:bg-blue-950/30 border-blue-400 dark:border-blue-700'
                      : isOccupied
                      ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-300 dark:border-amber-700'
                      : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-emerald-400 dark:hover:border-emerald-700'
                  )}
                >
                  {/* Top Row: Zone Badge & Status Pill */}
                  <div className="flex items-center justify-between w-full gap-1">
                    <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
                      {table.zone || 'Main Hall'}
                    </span>

                    {!isOccupied ? (
                      <span className="text-[10px] font-extrabold text-emerald-600 dark:text-emerald-400 uppercase tracking-wider flex items-center gap-1">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" /> Free
                      </span>
                    ) : isFoodReady ? (
                      <span className="px-2 py-0.5 rounded-full bg-emerald-500 text-white text-[10px] font-extrabold uppercase flex items-center gap-1 animate-bounce">
                        <Bell size={10} /> Ready!
                      </span>
                    ) : isCooking ? (
                      <span className="px-2 py-0.5 rounded-full bg-blue-600 text-white text-[10px] font-bold uppercase flex items-center gap-1">
                        <Flame size={10} /> Cooking
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded-full bg-amber-500 text-white text-[10px] font-bold">
                        {occupancy.itemCount} items
                      </span>
                    )}
                  </div>

                  {/* Middle: Table Name & Seats */}
                  <div className="my-2">
                    <div className="flex items-center gap-2">
                      <p className="font-extrabold text-base text-slate-900 dark:text-white leading-tight">
                        {table.name}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 mt-1 text-xs text-slate-500 dark:text-slate-400">
                      <span className="flex items-center gap-1">
                        <Users size={12} /> {table.capacity} seats
                      </span>
                      {isOccupied && (
                        <span className="flex items-center gap-1 text-amber-600 dark:text-amber-400 font-semibold">
                          • <Clock size={11} /> {getElapsedText(occupancy.createdAt)}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Bottom Row: Running Total or Available Prompt */}
                  <div className="w-full pt-2 border-t border-slate-200/70 dark:border-slate-800 flex items-center justify-between">
                    {isOccupied ? (
                      <>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400 font-medium truncate">
                          {occupancy.waiterName || 'Active Order'}
                        </span>
                        <span className="font-mono font-black text-sm text-slate-900 dark:text-white">
                          {formatCurrency(occupancy.runningTotal)}
                        </span>
                      </>
                    ) : (
                      <span className="text-[11px] text-slate-400 dark:text-slate-500 flex items-center gap-1">
                        <CheckCircle2 size={12} className="text-emerald-500" /> Tap to seat guests
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {/* Skip table — takeaway or delivery order without a table */}
        <button
          type="button"
          onClick={() => (onSelectOrderType ? onSelectOrderType('parcel') : onSelectTable(null))}
          className="mt-4 w-full flex items-center justify-center gap-2 py-3.5 rounded-2xl border-2 border-dashed border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 font-bold text-sm hover:border-blue-500 active:bg-slate-100 dark:active:bg-slate-800 transition-colors"
        >
          <ShoppingBag size={16} />
          {t('takeOrder.no_table', { defaultValue: 'No Table (Takeaway / Delivery)' })}
        </button>
      </div>

      {/* Quick Add Table Modal */}
      {isAddTableOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl">
            <h3 className="text-lg font-bold text-slate-900 dark:text-white">Add Floor Table</h3>
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-bold uppercase text-slate-500 mb-1">Table Name / Number</label>
                <input
                  type="text"
                  value={newTableName}
                  onChange={e => setNewTableName(e.target.value)}
                  placeholder="e.g. Table 9 or VIP 2"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold uppercase text-slate-500 mb-1">Dining Zone</label>
                  <select
                    value={newTableZone}
                    onChange={e => setNewTableZone(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white text-sm"
                  >
                    <option value="Main Hall">Main Hall</option>
                    <option value="Outdoor Patio">Outdoor Patio</option>
                    <option value="VIP Lounge">VIP Lounge</option>
                    <option value="Family Section">Family Section</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold uppercase text-slate-500 mb-1">Seat Capacity</label>
                  <input
                    type="number"
                    min={1}
                    max={30}
                    value={newTableCapacity}
                    onChange={e => setNewTableCapacity(Number(e.target.value))}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white text-sm"
                  />
                </div>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setIsAddTableOpen(false)}
                className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-xs font-bold"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleQuickAddTable}
                className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold"
              >
                Save Table
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default TableSelectionScreen;
