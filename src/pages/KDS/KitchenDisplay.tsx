import React, { useState, useMemo, useEffect } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  db,
  updateRecordMetadata,
  createRecordMetadata,
  type KotTicket,
  type KotTicketItem,
} from '../../services/db';
import { useAuth } from '../../contexts/AuthContext';
import { useNotification } from '../../contexts/NotificationContext';
import { SyncEngine } from '../../services/syncEngine';
import {
  ChefHat,
  Clock,
  CheckCircle2,
  Flame,
  Coffee,
  UtensilsCrossed,
  Bell,
  RotateCcw,
  Check,
  AlertTriangle,
  History,
  BedDouble,
  ShoppingBag,
  Bike,
} from 'lucide-react';
import clsx from 'clsx';

type StationFilter = 'all' | 'kitchen' | 'barista' | 'grill' | 'bakery';
type StatusTab = 'active' | 'completed';

const KitchenDisplay: React.FC = () => {
  const { activeBranchId } = useAuth();
  const { addToast } = useNotification();

  const [stationFilter, setStationFilter] = useState<StationFilter>('all');
  const [statusTab, setStatusTab] = useState<StatusTab>('active');
  const [nowMs, setNowMs] = useState<number>(() => new Date().getTime());

  // Tick every 10 seconds to update live SLA timers
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 10000);
    return () => clearInterval(timer);
  }, []);

  const allKotsQuery = useLiveQuery(async () => {
    const list = await db.kots
      .orderBy('createdAt')
      .filter(k => !k.deletedAt && (!activeBranchId || k.branchId === activeBranchId))
      .toArray();
    return list;
  }, [activeBranchId]);
  const allKots = useMemo(() => allKotsQuery || [], [allKotsQuery]);

  const filteredKots = useMemo(() => {
    return allKots
      .filter(kot => {
        if (statusTab === 'active') {
          return kot.status === 'queued' || kot.status === 'preparing';
        }
        return kot.status === 'ready' || kot.status === 'served';
      })
      .filter(kot => {
        if (stationFilter === 'all') return true;
        return (kot.items || []).some(item => (item.station || 'kitchen') === stationFilter);
      })
      .sort((a, b) => {
        if (statusTab === 'active') {
          return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
        }
        return new Date(b.completedAt || b.createdAt).getTime() - new Date(a.completedAt || a.createdAt).getTime();
      });
  }, [allKots, stationFilter, statusTab]);

  // Metrics
  const stats = useMemo(() => {
    const active = allKots.filter(k => k.status === 'queued' || k.status === 'preparing');
    const queuedCount = active.filter(k => k.status === 'queued').length;
    const preparingCount = active.filter(k => k.status === 'preparing').length;
    const readyTodayCount = allKots.filter(k => k.status === 'ready' || k.status === 'served').length;
    const overdueCount = active.filter(k => (nowMs - new Date(k.createdAt).getTime()) > 15 * 60 * 1000).length;
    return { queuedCount, preparingCount, readyTodayCount, overdueCount };
  }, [allKots, nowMs]);

  const getElapsedMinutes = (date: Date) => {
    const diff = Math.max(0, nowMs - new Date(date).getTime());
    return Math.floor(diff / 60000);
  };

  const handleToggleItemStatus = async (kot: KotTicket, itemIdx: number) => {
    const updatedItems: KotTicketItem[] = (kot.items || []).map((it, idx) => {
      if (idx !== itemIdx) return it;
      const nextStatus = it.status === 'ready' ? 'preparing' : 'ready';
      return { ...it, status: nextStatus };
    });

    const allReady = updatedItems.every(it => it.status === 'ready' || it.status === 'voided');
    const anyPreparingOrReady = updatedItems.some(it => it.status === 'preparing' || it.status === 'ready');
    const nextKotStatus: KotTicket['status'] = allReady
      ? 'ready'
      : anyPreparingOrReady
      ? 'preparing'
      : 'queued';

    await db.kots.update(kot.id, {
      items: updatedItems,
      status: nextKotStatus,
      ...(allReady ? { completedAt: new Date() } : {}),
      ...updateRecordMetadata(),
    });

    // Also update heldBill kotStatus if linked
    if (kot.heldBillId) {
      await db.heldBills.update(kot.heldBillId, {
        kotStatus: allReady ? 'ready' : 'preparing',
        ...updateRecordMetadata(),
      });
    }

    if (allReady) {
      await db.notifications.add({
        ...createRecordMetadata(),
        title: `Order Ready: ${kot.tableName || kot.roomNumber || kot.kotNumber}`,
        message: `${kot.kotNumber} (${kot.items.length} items) is ready for pickup!`,
        type: 'success',
        date: new Date(),
        read: false,
        referenceId: kot.id,
        referenceType: 'kot',
      });
      addToast(`${kot.kotNumber} bumped & waiter notified!`, 'success');
    }
    SyncEngine.syncNow().catch(() => {});
  };

  const handleStartPrep = async (kot: KotTicket) => {
    const updatedItems = (kot.items || []).map(it =>
      it.status === 'queued' ? { ...it, status: 'preparing' as const } : it
    );
    await db.kots.update(kot.id, {
      status: 'preparing',
      items: updatedItems,
      ...updateRecordMetadata(),
    });
    if (kot.heldBillId) {
      await db.heldBills.update(kot.heldBillId, {
        kotStatus: 'preparing',
        ...updateRecordMetadata(),
      });
    }
    addToast(`Started preparing ${kot.kotNumber}`, 'info');
    SyncEngine.syncNow().catch(() => {});
  };

  const handleBumpTicket = async (kot: KotTicket) => {
    const updatedItems = (kot.items || []).map(it => ({ ...it, status: 'ready' as const }));
    await db.kots.update(kot.id, {
      status: 'ready',
      items: updatedItems,
      completedAt: new Date(),
      ...updateRecordMetadata(),
    });

    if (kot.heldBillId) {
      await db.heldBills.update(kot.heldBillId, {
        kotStatus: 'ready',
        ...updateRecordMetadata(),
      });
    }

    await db.notifications.add({
      ...createRecordMetadata(),
      title: `KOT Ready: ${kot.tableName || (kot.roomNumber ? `Room ${kot.roomNumber}` : kot.kotNumber)}`,
      message: `${kot.kotNumber} is ready at the kitchen pass.`,
      type: 'success',
      date: new Date(),
      read: false,
      referenceId: kot.id,
      referenceType: 'kot',
    });

    addToast(`${kot.kotNumber} marked READY!`, 'success');
    SyncEngine.syncNow().catch(() => {});
  };

  const handleRecallTicket = async (kot: KotTicket) => {
    const updatedItems = (kot.items || []).map(it => ({ ...it, status: 'preparing' as const }));
    await db.kots.update(kot.id, {
      status: 'preparing',
      items: updatedItems,
      ...updateRecordMetadata(),
    });
    if (kot.heldBillId) {
      await db.heldBills.update(kot.heldBillId, {
        kotStatus: 'preparing',
        ...updateRecordMetadata(),
      });
    }
    addToast(`${kot.kotNumber} recalled to active queue`, 'info');
    SyncEngine.syncNow().catch(() => {});
  };

  const getOrderTypeBadge = (kot: KotTicket) => {
    if (kot.orderType === 'room_service' || kot.roomNumber) {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-indigo-500/20 text-indigo-300 border border-indigo-500/30">
          <BedDouble size={12} /> Room {kot.roomNumber || 'Service'}
        </span>
      );
    }
    if (kot.orderType === 'parcel' || kot.orderType === 'pickup') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30">
          <ShoppingBag size={12} /> Takeaway
        </span>
      );
    }
    if (kot.orderType === 'delivery') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-purple-500/20 text-purple-300 border border-purple-500/30">
          <Bike size={12} /> Delivery
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
        <UtensilsCrossed size={12} /> {kot.tableName || 'Dine-In'}
      </span>
    );
  };

  return (
    <div className="flex flex-col h-full bg-slate-950 text-slate-100 overflow-hidden">
      {/* Top KDS Command Bar */}
      <div className="bg-slate-900 border-b border-slate-800 px-4 py-3 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-orange-500/20 border border-orange-500/30 flex items-center justify-center text-orange-400">
            <ChefHat size={22} />
          </div>
          <div>
            <h1 className="text-lg font-extrabold tracking-tight text-white flex items-center gap-2">
              Kitchen Display System (KDS)
              <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider bg-emerald-500/20 text-emerald-400 rounded-full border border-emerald-500/30">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-ping" /> Live
              </span>
            </h1>
            <p className="text-xs text-slate-400">
              Tap individual items as they finish cooking, or bump entire ticket when ready
            </p>
          </div>
        </div>

        {/* Live Counters */}
        <div className="flex items-center gap-2 flex-wrap">
          <div className="px-3 py-1.5 rounded-xl bg-slate-800/80 border border-slate-700 flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-amber-400" />
            <span className="text-xs text-slate-400">New Queued:</span>
            <span className="text-sm font-black text-white">{stats.queuedCount}</span>
          </div>
          <div className="px-3 py-1.5 rounded-xl bg-slate-800/80 border border-slate-700 flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-blue-400" />
            <span className="text-xs text-slate-400">Cooking:</span>
            <span className="text-sm font-black text-white">{stats.preparingCount}</span>
          </div>
          {stats.overdueCount > 0 && (
            <div className="px-3 py-1.5 rounded-xl bg-rose-950/60 border border-rose-700/60 flex items-center gap-1.5 text-rose-300 animate-pulse">
              <AlertTriangle size={14} />
              <span className="text-xs font-bold">{stats.overdueCount} Delayed (&gt;15m)</span>
            </div>
          )}
          <div className="px-3 py-1.5 rounded-xl bg-emerald-950/40 border border-emerald-800/50 flex items-center gap-2">
            <CheckCircle2 size={14} className="text-emerald-400" />
            <span className="text-xs text-emerald-300">Completed:</span>
            <span className="text-sm font-black text-emerald-400">{stats.readyTodayCount}</span>
          </div>
        </div>

        {/* Station & Status Filters */}
        <div className="flex items-center gap-2 flex-wrap">
          <div className="bg-slate-800 p-1 rounded-xl flex items-center gap-1">
            {[
              { id: 'all', label: 'All Stations', icon: UtensilsCrossed },
              { id: 'kitchen', label: 'Hot Kitchen', icon: Flame },
              { id: 'barista', label: 'Barista / Cafe', icon: Coffee },
              { id: 'grill', label: 'Grill & BBQ', icon: Flame },
            ].map(st => (
              <button
                key={st.id}
                type="button"
                onClick={() => setStationFilter(st.id as StationFilter)}
                className={clsx(
                  'px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all',
                  stationFilter === st.id
                    ? 'bg-orange-500 text-white shadow-md'
                    : 'text-slate-400 hover:text-white'
                )}
              >
                <st.icon size={13} />
                {st.label}
              </button>
            ))}
          </div>

          <div className="bg-slate-800 p-1 rounded-xl flex items-center gap-1">
            <button
              type="button"
              onClick={() => setStatusTab('active')}
              className={clsx(
                'px-3 py-1.5 rounded-lg text-xs font-bold transition-all',
                statusTab === 'active' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'
              )}
            >
              Active Queue ({stats.queuedCount + stats.preparingCount})
            </button>
            <button
              type="button"
              onClick={() => setStatusTab('completed')}
              className={clsx(
                'px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1 transition-all',
                statusTab === 'completed' ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-white'
              )}
            >
              <History size={13} /> Bumped ({stats.readyTodayCount})
            </button>
          </div>
        </div>
      </div>

      {/* KDS Ticket Board */}
      <div className="flex-1 overflow-y-auto p-4">
        {filteredKots.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center py-20">
            <div className="w-20 h-20 rounded-3xl bg-slate-900 border border-slate-800 flex items-center justify-center text-slate-600 mb-4">
              <ChefHat size={40} />
            </div>
            <h2 className="text-xl font-bold text-slate-400">
              {statusTab === 'active' ? 'All Caught Up — No Active Kitchen Orders' : 'No Completed Orders Yet'}
            </h2>
            <p className="text-sm text-slate-500 mt-1 max-w-md">
              New orders fired from POS terminals or Waiter handheld devices will appear here automatically in real time.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 items-start">
            {filteredKots.map(kot => {
              const elapsedMins = getElapsedMinutes(kot.createdAt);
              const isOverdue = statusTab === 'active' && elapsedMins >= 15;
              const isWarning = statusTab === 'active' && elapsedMins >= 8 && elapsedMins < 15;

              const headerColor =
                statusTab === 'completed'
                  ? 'bg-emerald-900/40 border-emerald-700/50'
                  : isOverdue
                  ? 'bg-rose-900/60 border-rose-600'
                  : isWarning
                  ? 'bg-amber-900/50 border-amber-600'
                  : kot.status === 'preparing'
                  ? 'bg-blue-900/50 border-blue-600'
                  : 'bg-slate-800 border-slate-700';

              const visibleItems = (kot.items || []).filter(
                it => stationFilter === 'all' || (it.station || 'kitchen') === stationFilter
              );

              return (
                <div
                  key={kot.id}
                  className={clsx(
                    'rounded-2xl border-2 bg-slate-900 flex flex-col overflow-hidden shadow-xl transition-all',
                    isOverdue
                      ? 'border-rose-600 shadow-rose-900/20'
                      : isWarning
                      ? 'border-amber-500/80'
                      : kot.status === 'preparing'
                      ? 'border-blue-500/80'
                      : 'border-slate-800'
                  )}
                >
                  {/* Ticket Header */}
                  <div className={clsx('px-4 py-3 border-b flex items-center justify-between', headerColor)}>
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-black text-base text-white">{kot.kotNumber}</span>
                        {getOrderTypeBadge(kot)}
                      </div>
                      <div className="flex items-center gap-2 mt-1 text-[11px] text-slate-300">
                        <span>{new Date(kot.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                        {kot.waiterName && <span>• Waiter: {kot.waiterName}</span>}
                      </div>
                    </div>

                    {/* Timer Pill */}
                    <div
                      className={clsx(
                        'px-2.5 py-1 rounded-xl font-mono text-xs font-extrabold flex items-center gap-1',
                        statusTab === 'completed'
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : isOverdue
                          ? 'bg-rose-600 text-white animate-pulse'
                          : isWarning
                          ? 'bg-amber-500 text-slate-950'
                          : 'bg-slate-950/60 text-slate-200'
                      )}
                    >
                      <Clock size={12} />
                      {elapsedMins}m
                    </div>
                  </div>

                  {/* Global Ticket Kitchen Note */}
                  {kot.kitchenNote && (
                    <div className="px-4 py-2 bg-amber-950/40 border-b border-amber-800/40 text-amber-300 text-xs font-semibold flex items-start gap-2">
                      <Bell size={14} className="shrink-0 mt-0.5 text-amber-400" />
                      <span>Note: {kot.kitchenNote}</span>
                    </div>
                  )}

                  {/* Items List */}
                  <div className="divide-y divide-slate-800/80 p-2">
                    {visibleItems.map((item, idx) => {
                      const isDone = item.status === 'ready' || item.status === 'served';
                      return (
                        <button
                          key={`${item.itemId}-${idx}`}
                          type="button"
                          onClick={() => statusTab === 'active' && handleToggleItemStatus(kot, idx)}
                          className={clsx(
                            'w-full text-left px-3 py-2.5 rounded-xl flex items-start justify-between gap-3 transition-colors',
                            isDone
                              ? 'bg-emerald-950/20 text-slate-500'
                              : 'hover:bg-slate-800/70 text-white'
                          )}
                        >
                          <div className="flex items-start gap-3">
                            <span
                              className={clsx(
                                'w-7 h-7 rounded-lg font-mono text-sm font-black flex items-center justify-center shrink-0',
                                isDone
                                  ? 'bg-emerald-900/40 text-emerald-400'
                                  : 'bg-orange-500/20 text-orange-400 border border-orange-500/30'
                              )}
                            >
                              {item.quantity}×
                            </span>
                            <div>
                              <p
                                className={clsx(
                                  'font-bold text-sm leading-snug',
                                  isDone && 'line-through text-slate-500'
                                )}
                              >
                                {item.name}
                              </p>
                              {item.selectedVariant && (
                                <span className="inline-block mt-0.5 text-[11px] font-semibold text-blue-400">
                                  Variant: {item.selectedVariant}
                                </span>
                              )}
                              {item.selectedModifiers && item.selectedModifiers.length > 0 && (
                                <div className="flex flex-wrap gap-1 mt-1">
                                  {item.selectedModifiers.map(mod => (
                                    <span
                                      key={mod}
                                      className="px-1.5 py-0.5 rounded bg-slate-800 text-[10px] text-amber-300 font-medium"
                                    >
                                      + {mod}
                                    </span>
                                  ))}
                                </div>
                              )}
                              {item.itemNote && (
                                <p className="text-[11px] text-rose-400 font-semibold mt-1">
                                  * {item.itemNote}
                                </p>
                              )}
                            </div>
                          </div>

                          <div
                            className={clsx(
                              'w-6 h-6 rounded-full flex items-center justify-center shrink-0 mt-0.5 border',
                              isDone
                                ? 'bg-emerald-500 border-emerald-400 text-slate-950'
                                : 'border-slate-700 text-transparent'
                            )}
                          >
                            <Check size={14} strokeWidth={3} />
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {/* Ticket Footer Actions */}
                  <div className="p-3 bg-slate-950/60 border-t border-slate-800/80 flex items-center gap-2 mt-auto">
                    {statusTab === 'active' ? (
                      <>
                        {kot.status === 'queued' && (
                          <button
                            type="button"
                            onClick={() => handleStartPrep(kot)}
                            className="flex-1 py-2.5 px-3 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs flex items-center justify-center gap-1.5 transition-colors"
                          >
                            <Flame size={15} /> Start Cooking
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleBumpTicket(kot)}
                          className="flex-1 py-2.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs flex items-center justify-center gap-1.5 transition-colors shadow-lg shadow-emerald-600/20"
                        >
                          <CheckCircle2 size={15} /> Bump Ready
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleRecallTicket(kot)}
                        className="w-full py-2 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold text-xs flex items-center justify-center gap-1.5 transition-colors"
                      >
                        <RotateCcw size={14} /> Recall to Active Board
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

export default KitchenDisplay;
