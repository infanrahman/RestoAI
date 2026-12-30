import React, { useState, useMemo } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { v4 as uuidv4 } from 'uuid';
import {
  db,
  createRecordMetadata,
  updateRecordMetadata,
  type Room,
  type RoomType,
  type Reservation,
  type Folio,
  type FolioCharge,
  type FolioPayment,
} from '../../services/db';
import { useSettings } from '../../contexts/SettingsContext';
import { useAuth } from '../../contexts/AuthContext';
import { useNotification } from '../../contexts/NotificationContext';
import { SyncEngine } from '../../services/syncEngine';
import { printHotelFolioStatement } from '../../services/erpPrintService';
import {
  BedDouble,
  Calendar,
  KeyRound,
  LogOut,
  Plus,
  Sparkles,
  CheckCircle2,
  Receipt,
  Brush,
  Wrench,
  CreditCard,
  Banknote,
  Moon,
  X,
  Search,
  UtensilsCrossed,
  Printer,
} from 'lucide-react';
import clsx from 'clsx';

type PmsTab = 'rack' | 'reservations' | 'folios' | 'housekeeping';

const HotelPMS: React.FC = () => {
  const { formatCurrency, settings } = useSettings();
  const { activeBranchId, user } = useAuth();
  const { addToast } = useNotification();

  const [activeTab, setActiveTab] = useState<PmsTab>('rack');
  const [floorFilter, setFloorFilter] = useState<string>('All Floors');
  const [searchQuery, setSearchQuery] = useState('');

  // Live DB Queries
  const roomTypes = useLiveQuery(
    () => db.roomTypes.filter(rt => !rt.deletedAt && (!activeBranchId || rt.branchId === activeBranchId)).toArray(),
    [activeBranchId]
  ) || [];

  const roomsQuery = useLiveQuery(
    () =>
      db.rooms
        .orderBy('roomNumber')
        .filter(r => !r.deletedAt && (!activeBranchId || r.branchId === activeBranchId))
        .toArray(),
    [activeBranchId]
  );
  const rooms = useMemo(() => roomsQuery || [], [roomsQuery]);

  const reservations = useLiveQuery(
    () =>
      db.reservations
        .orderBy('createdAt')
        .reverse()
        .filter(res => !res.deletedAt && (!activeBranchId || res.branchId === activeBranchId))
        .toArray(),
    [activeBranchId]
  ) || [];

  const foliosQuery = useLiveQuery(
    () =>
      db.folios
        .orderBy('createdAt')
        .reverse()
        .filter(f => !f.deletedAt && (!activeBranchId || f.branchId === activeBranchId))
        .toArray(),
    [activeBranchId]
  );
  const folios = useMemo(() => foliosQuery || [], [foliosQuery]);

  const housekeepingTasks = useLiveQuery(
    () =>
      db.housekeepingTasks
        .orderBy('createdAt')
        .reverse()
        .filter(h => !h.deletedAt && (!activeBranchId || h.branchId === activeBranchId))
        .toArray(),
    [activeBranchId]
  ) || [];

  // Modals State
  const [isCheckInModalOpen, setIsCheckInModalOpen] = useState(false);
  const [selectedRoomForAction, setSelectedRoomForAction] = useState<Room | null>(null);
  const [selectedFolio, setSelectedFolio] = useState<Folio | null>(null);
  const [isAddRoomModalOpen, setIsAddRoomModalOpen] = useState(false);

  // Check-In / Reservation Form State
  const [guestName, setGuestName] = useState('');
  const [guestPhone, setGuestPhone] = useState('');
  const [guestIdType, setGuestIdType] = useState<'national_id' | 'passport' | 'iqama' | 'driving_license'>('national_id');
  const [guestIdNumber, setGuestIdNumber] = useState('');
  const [nationality, setNationality] = useState('Saudi Arabia');
  const [nights, setNights] = useState(1);
  const [adults, setAdults] = useState(2);
  const [nightlyRate, setNightlyRate] = useState(250);
  const [advancePaid, setAdvancePaid] = useState(0);
  const [bookingMode, setBookingMode] = useState<'walk_in_checkin' | 'reservation'>('walk_in_checkin');

  // Folio Extra Charge & Payment Form
  const [chargeDesc, setChargeDesc] = useState('');
  const [chargeCategory, setChargeCategory] = useState<FolioCharge['category']>('room_service');
  const [chargeAmount, setChargeAmount] = useState<number>(0);
  const [paymentAmount, setPaymentAmount] = useState<number>(0);
  const [paymentMode, setPaymentMode] = useState<FolioPayment['paymentMode']>('cash');

  // Add Room Form
  const [newRoomNumber, setNewRoomNumber] = useState('');
  const [newRoomFloor, setNewRoomFloor] = useState('1st Floor');
  const [newRoomTypeName, setNewRoomTypeName] = useState('Deluxe King');
  const [newRoomRate, setNewRoomRate] = useState(250);

  // Seed Default Hotel Setup (12 Rooms across 3 Floors)
  const handleSeedDefaultHotel = async () => {
    const stdTypeMeta = createRecordMetadata();
    const dlxTypeMeta = createRecordMetadata();
    const steTypeMeta = createRecordMetadata();

    const defaultTypes: RoomType[] = [
      {
        ...stdTypeMeta,
        name: 'Standard Queen',
        code: 'STD',
        baseRate: 200,
        maxOccupancy: 2,
        extraBedRate: 50,
        amenities: ['Wi-Fi', 'Smart TV', 'Coffee Maker'],
      },
      {
        ...dlxTypeMeta,
        name: 'Deluxe King',
        code: 'DLX',
        baseRate: 320,
        maxOccupancy: 3,
        extraBedRate: 75,
        amenities: ['Wi-Fi', 'Smart TV', 'Mini-Bar', 'City View'],
      },
      {
        ...steTypeMeta,
        name: 'Executive Suite',
        code: 'STE',
        baseRate: 550,
        maxOccupancy: 4,
        extraBedRate: 100,
        amenities: ['Wi-Fi', 'Living Lounge', 'Jacuzzi', 'Complimentary Breakfast'],
      },
    ];

    const defaultRooms: Room[] = [
      { ...createRecordMetadata(), roomNumber: '101', floor: '1st Floor', roomTypeId: stdTypeMeta.id, roomTypeName: 'Standard Queen', baseRate: 200, status: 'vacant_clean' },
      { ...createRecordMetadata(), roomNumber: '102', floor: '1st Floor', roomTypeId: stdTypeMeta.id, roomTypeName: 'Standard Queen', baseRate: 200, status: 'vacant_clean' },
      { ...createRecordMetadata(), roomNumber: '103', floor: '1st Floor', roomTypeId: dlxTypeMeta.id, roomTypeName: 'Deluxe King', baseRate: 320, status: 'vacant_clean' },
      { ...createRecordMetadata(), roomNumber: '104', floor: '1st Floor', roomTypeId: dlxTypeMeta.id, roomTypeName: 'Deluxe King', baseRate: 320, status: 'vacant_dirty' },
      { ...createRecordMetadata(), roomNumber: '201', floor: '2nd Floor', roomTypeId: dlxTypeMeta.id, roomTypeName: 'Deluxe King', baseRate: 320, status: 'vacant_clean' },
      { ...createRecordMetadata(), roomNumber: '202', floor: '2nd Floor', roomTypeId: dlxTypeMeta.id, roomTypeName: 'Deluxe King', baseRate: 320, status: 'vacant_clean' },
      { ...createRecordMetadata(), roomNumber: '203', floor: '2nd Floor', roomTypeId: steTypeMeta.id, roomTypeName: 'Executive Suite', baseRate: 550, status: 'vacant_clean' },
      { ...createRecordMetadata(), roomNumber: '204', floor: '2nd Floor', roomTypeId: steTypeMeta.id, roomTypeName: 'Executive Suite', baseRate: 550, status: 'vacant_clean' },
      { ...createRecordMetadata(), roomNumber: '301', floor: '3rd Floor', roomTypeId: steTypeMeta.id, roomTypeName: 'Executive Suite', baseRate: 550, status: 'vacant_clean' },
      { ...createRecordMetadata(), roomNumber: '302', floor: '3rd Floor', roomTypeId: steTypeMeta.id, roomTypeName: 'Executive Suite', baseRate: 550, status: 'maintenance' },
    ];

    await db.transaction('rw', [db.roomTypes, db.rooms], async () => {
      await db.roomTypes.bulkPut(defaultTypes);
      await db.rooms.bulkPut(defaultRooms);
    });

    addToast('Initialized 10 Hotel Rooms across 3 Floors!', 'success');
    SyncEngine.syncNow().catch(() => {});
  };

  // KPIs
  const stats = useMemo(() => {
    const total = rooms.length;
    const occupied = rooms.filter(r => r.status === 'occupied').length;
    const vacantClean = rooms.filter(r => r.status === 'vacant_clean').length;
    const vacantDirty = rooms.filter(r => r.status === 'vacant_dirty').length;
    const occupancyRate = total > 0 ? Math.round((occupied / total) * 100) : 0;
    const openFolioReceivables = folios
      .filter(f => f.status === 'open')
      .reduce((sum, f) => sum + (Number(f.balance) || 0), 0);
    return { total, occupied, vacantClean, vacantDirty, occupancyRate, openFolioReceivables };
  }, [rooms, folios]);

  const floors = useMemo(() => {
    const set = new Set<string>(['All Floors']);
    rooms.forEach(r => set.add(r.floor));
    return Array.from(set);
  }, [rooms]);

  const filteredRooms = useMemo(() => {
    return rooms.filter(r => {
      if (floorFilter !== 'All Floors' && r.floor !== floorFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          r.roomNumber.toLowerCase().includes(q) ||
          r.roomTypeName.toLowerCase().includes(q) ||
          (r.currentGuestName || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [rooms, floorFilter, searchQuery]);

  const openCheckInWizard = (room: Room) => {
    setSelectedRoomForAction(room);
    setGuestName('');
    setGuestPhone('');
    setGuestIdNumber('');
    setNights(1);
    setAdults(2);
    setNightlyRate(room.baseRate || 250);
    setAdvancePaid(0);
    setBookingMode('walk_in_checkin');
    setIsCheckInModalOpen(true);
  };

  const handleConfirmCheckInOrReservation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRoomForAction) return;
    if (!guestName.trim() || !guestPhone.trim()) {
      addToast('Guest name and phone are required', 'warning');
      return;
    }

    const taxRate = settings.applyTax ? (settings.taxRate ?? 15) : 0;
    const baseRoomTotal = Number(nightlyRate) * Number(nights);
    const roomTax = Number(((baseRoomTotal * taxRate) / 100).toFixed(2));
    const grossRoomTotal = Number((baseRoomTotal + roomTax).toFixed(2));

    const checkInDate = new Date();
    const checkOutDate = new Date(checkInDate.getTime() + Number(nights) * 24 * 60 * 60 * 1000);

    const resMeta = createRecordMetadata();
    const folioMeta = createRecordMetadata();
    const resCount = await db.reservations.count();
    const bookingNumber = `RES-${String(resCount + 1001)}`;
    const folioNumber = `FOL-${String(resCount + 1001)}`;

    const isImmediateCheckIn = bookingMode === 'walk_in_checkin';

    const initialCharges: FolioCharge[] = [
      {
        id: uuidv4(),
        date: new Date(),
        category: 'room_tariff',
        description: `Room Tariff (${nights} Night${nights > 1 ? 's' : ''} @ ${formatCurrency(nightlyRate)}/night)`,
        amount: baseRoomTotal,
        taxAmount: roomTax,
        totalAmount: grossRoomTotal,
        postedBy: user?.name || user?.username || 'Front Desk',
      },
    ];

    const initialPayments: FolioPayment[] =
      Number(advancePaid) > 0
        ? [
            {
              id: uuidv4(),
              date: new Date(),
              amount: Number(advancePaid),
              paymentMode: 'cash',
              reference: 'Check-In Advance Deposit',
              receivedBy: user?.name || user?.username || 'Front Desk',
            },
          ]
        : [];

    const reservationDoc: Reservation = {
      ...resMeta,
      bookingNumber,
      guestName: guestName.trim(),
      guestPhone: guestPhone.trim(),
      guestIdType,
      guestIdNumber: guestIdNumber.trim() || 'N/A',
      nationality,
      roomId: selectedRoomForAction.id,
      roomNumber: selectedRoomForAction.roomNumber,
      roomTypeId: selectedRoomForAction.roomTypeId,
      roomTypeName: selectedRoomForAction.roomTypeName,
      checkInDate,
      checkOutDate,
      actualCheckIn: isImmediateCheckIn ? new Date() : undefined,
      nights: Number(nights),
      adults: Number(adults),
      children: 0,
      nightlyRate: Number(nightlyRate),
      totalRoomCharge: grossRoomTotal,
      advancePaid: Number(advancePaid) || 0,
      status: isImmediateCheckIn ? 'checked_in' : 'confirmed',
      folioId: isImmediateCheckIn ? folioMeta.id : undefined,
      createdAt: new Date(),
    };

    await db.transaction('rw', [db.reservations, db.folios, db.rooms, db.customers], async () => {
      await db.reservations.add(reservationDoc);

      if (isImmediateCheckIn) {
        const folioDoc: Folio = {
          ...folioMeta,
          folioNumber,
          reservationId: resMeta.id,
          roomId: selectedRoomForAction.id,
          roomNumber: selectedRoomForAction.roomNumber,
          guestName: guestName.trim(),
          guestPhone: guestPhone.trim(),
          charges: initialCharges,
          payments: initialPayments,
          totalCharges: grossRoomTotal,
          totalTax: roomTax,
          totalPayments: Number(advancePaid) || 0,
          balance: Number((grossRoomTotal - (Number(advancePaid) || 0)).toFixed(2)),
          status: 'open',
          createdAt: new Date(),
        };
        await db.folios.add(folioDoc);

        await db.rooms.update(selectedRoomForAction.id, {
          status: 'occupied',
          currentReservationId: resMeta.id,
          currentFolioId: folioMeta.id,
          currentGuestName: guestName.trim(),
          ...updateRecordMetadata(),
        });
      } else {
        await db.rooms.update(selectedRoomForAction.id, {
          status: 'reserved',
          currentReservationId: resMeta.id,
          currentGuestName: guestName.trim(),
          ...updateRecordMetadata(),
        });
      }
    });

    setIsCheckInModalOpen(false);
    addToast(
      isImmediateCheckIn
        ? `Checked in ${guestName} to Room ${selectedRoomForAction.roomNumber} (Folio ${folioNumber})`
        : `Reservation ${bookingNumber} confirmed for Room ${selectedRoomForAction.roomNumber}`,
      'success'
    );
    SyncEngine.syncNow().catch(() => {});
  };

  const handleOpenRoomFolio = async (room: Room) => {
    if (!room.currentFolioId) {
      const f = folios.find(fol => fol.roomId === room.id && fol.status === 'open');
      if (f) {
        setSelectedFolio(f);
        return;
      }
      addToast('No active open folio for this room', 'info');
      return;
    }
    const f = await db.folios.get(room.currentFolioId);
    if (f) setSelectedFolio(f);
  };

  const handleAddFolioCharge = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFolio || chargeAmount <= 0) return;

    const taxRate = settings.applyTax ? (settings.taxRate ?? 15) : 0;
    const taxAmt = Number(((Number(chargeAmount) * taxRate) / 100).toFixed(2));
    const totalAmt = Number((Number(chargeAmount) + taxAmt).toFixed(2));

    const newCharge: FolioCharge = {
      id: uuidv4(),
      date: new Date(),
      category: chargeCategory,
      description: chargeDesc.trim() || `${chargeCategory.replace('_', ' ').toUpperCase()} Charge`,
      amount: Number(chargeAmount),
      taxAmount: taxAmt,
      totalAmount: totalAmt,
      postedBy: user?.name || user?.username || 'Front Desk',
    };

    const updatedCharges = [...(selectedFolio.charges || []), newCharge];
    const totalCharges = Number(updatedCharges.reduce((s, c) => s + c.totalAmount, 0).toFixed(2));
    const totalTax = Number(updatedCharges.reduce((s, c) => s + c.taxAmount, 0).toFixed(2));
    const balance = Number((totalCharges - selectedFolio.totalPayments).toFixed(2));

    await db.folios.update(selectedFolio.id, {
      charges: updatedCharges,
      totalCharges,
      totalTax,
      balance,
      ...updateRecordMetadata(),
    });

    const refreshed = await db.folios.get(selectedFolio.id);
    if (refreshed) setSelectedFolio(refreshed);
    setChargeDesc('');
    setChargeAmount(0);
    addToast(`Posted ${formatCurrency(totalAmt)} to Room ${selectedFolio.roomNumber} Folio`, 'success');
    SyncEngine.syncNow().catch(() => {});
  };

  const handleAddFolioPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFolio || paymentAmount <= 0) return;

    const newPayment: FolioPayment = {
      id: uuidv4(),
      date: new Date(),
      amount: Number(paymentAmount),
      paymentMode,
      reference: `Folio Settlement (${paymentMode.toUpperCase()})`,
      receivedBy: user?.name || user?.username || 'Front Desk',
    };

    const updatedPayments = [...(selectedFolio.payments || []), newPayment];
    const totalPayments = Number(updatedPayments.reduce((s, p) => s + p.amount, 0).toFixed(2));
    const balance = Number((selectedFolio.totalCharges - totalPayments).toFixed(2));

    await db.folios.update(selectedFolio.id, {
      payments: updatedPayments,
      totalPayments,
      balance,
      ...updateRecordMetadata(),
    });

    const refreshed = await db.folios.get(selectedFolio.id);
    if (refreshed) setSelectedFolio(refreshed);
    setPaymentAmount(0);
    addToast(`Recorded payment of ${formatCurrency(newPayment.amount)}`, 'success');
    SyncEngine.syncNow().catch(() => {});
  };

  const handleCheckOutAndSettleFolio = async (folio: Folio) => {
    if (folio.balance > 0.01) {
      addToast(`Please collect remaining balance of ${formatCurrency(folio.balance)} before check-out.`, 'warning');
      return;
    }

    const lastInv = await db.invoices.orderBy('createdAt').last();
    let nextNum = 1;
    if (lastInv?.invoiceNumber) {
      const parsed = parseInt(lastInv.invoiceNumber.replace(/\D/g, ''), 10);
      if (!isNaN(parsed)) nextNum = parsed + 1;
    }
    const invNumber = `INV-HTL-${String(nextNum).padStart(3, '0')}`;
    const invMeta = createRecordMetadata();

    await db.transaction(
      'rw',
      [db.folios, db.reservations, db.rooms, db.housekeepingTasks, db.invoices],
      async () => {
        await db.folios.update(folio.id, {
          status: 'settled',
          closedAt: new Date(),
          ...updateRecordMetadata(),
        });

        if (folio.reservationId) {
          await db.reservations.update(folio.reservationId, {
            status: 'checked_out',
            actualCheckOut: new Date(),
            ...updateRecordMetadata(),
          });
        }

        await db.rooms.update(folio.roomId, {
          status: 'vacant_dirty',
          currentFolioId: undefined,
          currentReservationId: undefined,
          currentGuestName: undefined,
          ...updateRecordMetadata(),
        });

        // Create automatic Housekeeping Check-Out Cleaning Task
        const roomDoc = await db.rooms.get(folio.roomId);
        await db.housekeepingTasks.add({
          ...createRecordMetadata(),
          roomId: folio.roomId,
          roomNumber: folio.roomNumber,
          floor: roomDoc?.floor || '1st Floor',
          taskType: 'checkout_clean',
          priority: 'high',
          status: 'pending',
          notes: `Auto-triggered on check-out of guest ${folio.guestName}`,
          createdAt: new Date(),
        });

        // Generate official consolidated Hotel Tax Invoice for ZATCA & Sales Reports
        await db.invoices.add({
          ...invMeta,
          zatcaUuid: invMeta.id,
          invoiceNumber: invNumber,
          customerName: folio.guestName,
          customerPhone: folio.guestPhone,
          roomId: folio.roomId,
          roomNumber: folio.roomNumber,
          folioId: folio.id,
          costCenter: 'hotel',
          items: (folio.charges || []).map(c => ({
            itemId: c.id,
            name: `[Room ${folio.roomNumber}] ${c.description}`,
            quantity: 1,
            price: c.amount,
            taxAmount: c.taxAmount,
            total: c.totalAmount,
          })),
          subTotal: Number((folio.totalCharges - folio.totalTax).toFixed(2)),
          taxAmount: folio.totalTax,
          discountAmount: 0,
          grandTotal: folio.totalCharges,
          paidAmount: folio.totalCharges,
          remainingAmount: 0,
          paymentMode: 'cash',
          paymentStatus: 'paid',
          status: 'paid',
          type: 'invoice',
          createdAt: new Date(),
          notes: `Consolidated Hotel Folio #${folio.folioNumber} Check-Out`,
        });
      }
    );

    setSelectedFolio(null);
    addToast(
      `Checked out Room ${folio.roomNumber}! Invoice ${invNumber} generated & Housekeeping notified.`,
      'success'
    );
    SyncEngine.syncNow().catch(() => {});
  };

  // Night Audit: Post 1 night room tariff to all currently occupied rooms
  const handleRunNightAudit = async () => {
    const occupiedRooms = rooms.filter(r => r.status === 'occupied');
    if (occupiedRooms.length === 0) {
      addToast('No occupied rooms to run Night Audit on.', 'info');
      return;
    }

    const taxRate = settings.applyTax ? (settings.taxRate ?? 15) : 0;
    let postedCount = 0;

    await db.transaction('rw', [db.folios], async () => {
      for (const rm of occupiedRooms) {
        const folio = rm.currentFolioId
          ? await db.folios.get(rm.currentFolioId)
          : folios.find(f => f.roomId === rm.id && f.status === 'open');
        if (!folio) continue;

        const baseAmt = Number(rm.baseRate) || 250;
        const taxAmt = Number(((baseAmt * taxRate) / 100).toFixed(2));
        const totalAmt = Number((baseAmt + taxAmt).toFixed(2));

        const nightCharge: FolioCharge = {
          id: uuidv4(),
          date: new Date(),
          category: 'room_tariff',
          description: `Night Audit Room Tariff (${new Date().toLocaleDateString()})`,
          amount: baseAmt,
          taxAmount: taxAmt,
          totalAmount: totalAmt,
          postedBy: 'Night Audit Engine',
        };

        const updatedCharges = [...(folio.charges || []), nightCharge];
        const totalCharges = Number(updatedCharges.reduce((s, c) => s + c.totalAmount, 0).toFixed(2));
        const totalTax = Number(updatedCharges.reduce((s, c) => s + c.taxAmount, 0).toFixed(2));
        const balance = Number((totalCharges - folio.totalPayments).toFixed(2));

        await db.folios.update(folio.id, {
          charges: updatedCharges,
          totalCharges,
          totalTax,
          balance,
          ...updateRecordMetadata(),
        });
        postedCount++;
      }
    });

    addToast(`Night Audit completed: Posted room tariff to ${postedCount} occupied room folio(s).`, 'success');
    SyncEngine.syncNow().catch(() => {});
  };

  const handleMarkRoomClean = async (room: Room) => {
    await db.rooms.update(room.id, {
      status: 'vacant_clean',
      ...updateRecordMetadata(),
    });
    // Mark any pending housekeeping tasks for this room as completed
    const pendingTasks = housekeepingTasks.filter(t => t.roomId === room.id && t.status !== 'completed');
    for (const task of pendingTasks) {
      await db.housekeepingTasks.update(task.id, {
        status: 'completed',
        completedAt: new Date(),
        ...updateRecordMetadata(),
      });
    }
    addToast(`Room ${room.roomNumber} marked Vacant & Clean!`, 'success');
    SyncEngine.syncNow().catch(() => {});
  };

  const handleCreateNewRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRoomNumber.trim()) return;
    await db.rooms.add({
      ...createRecordMetadata(),
      roomNumber: newRoomNumber.trim(),
      floor: newRoomFloor,
      roomTypeId: roomTypes[0]?.id || 'default',
      roomTypeName: newRoomTypeName,
      baseRate: Number(newRoomRate) || 250,
      status: 'vacant_clean',
    });
    setNewRoomNumber('');
    setIsAddRoomModalOpen(false);
    addToast(`Added Room ${newRoomNumber}`, 'success');
  };

  return (
    <div className="space-y-6 pb-10 max-w-[1600px] mx-auto">
      {/* Top Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 bg-white dark:bg-slate-800 p-6 rounded-3xl border border-slate-200 dark:border-slate-700 shadow-sm">
        <div className="flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-2xl bg-indigo-600/10 border border-indigo-500/20 flex items-center justify-center text-indigo-600 dark:text-indigo-400">
            <BedDouble size={26} />
          </div>
          <div>
            <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white tracking-tight">
              Hotel Property Management (PMS) & Guest Folios
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Live Room Rack, Walk-In & Reservation Check-In, POS Room Service Folio Posting, Night Audit & Housekeeping
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {rooms.length === 0 && (
            <button
              type="button"
              onClick={handleSeedDefaultHotel}
              className="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold flex items-center gap-1.5 shadow-md"
            >
              <Sparkles size={15} /> Seed 10-Room Hotel Floor Plan
            </button>
          )}
          <button
            type="button"
            onClick={handleRunNightAudit}
            className="px-4 py-2.5 rounded-xl bg-slate-900 dark:bg-slate-700 hover:bg-slate-800 text-white text-xs font-bold flex items-center gap-1.5"
          >
            <Moon size={14} /> Run Night Audit
          </button>
          <button
            type="button"
            onClick={() => setIsAddRoomModalOpen(true)}
            className="px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold flex items-center gap-1.5"
          >
            <Plus size={15} /> Add Room
          </button>
        </div>
      </div>

      {/* KPI Ribbon */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
        <div className="bg-white dark:bg-slate-800 p-4 rounded-2xl border border-slate-200 dark:border-slate-700">
          <span className="text-[10px] font-bold uppercase text-slate-400">Occupancy Rate</span>
          <p className="text-2xl font-black text-indigo-600 dark:text-indigo-400 mt-1">
            {stats.occupancyRate}%
          </p>
          <span className="text-[11px] text-slate-500">{stats.occupied} of {stats.total} rooms occupied</span>
        </div>
        <div className="bg-white dark:bg-slate-800 p-4 rounded-2xl border border-slate-200 dark:border-slate-700">
          <span className="text-[10px] font-bold uppercase text-emerald-500">Vacant Clean</span>
          <p className="text-2xl font-black text-emerald-600 dark:text-emerald-400 mt-1">
            {stats.vacantClean}
          </p>
          <span className="text-[11px] text-slate-500">Ready for immediate check-in</span>
        </div>
        <div className="bg-white dark:bg-slate-800 p-4 rounded-2xl border border-slate-200 dark:border-slate-700">
          <span className="text-[10px] font-bold uppercase text-blue-500">Occupied Rooms</span>
          <p className="text-2xl font-black text-blue-600 dark:text-blue-400 mt-1">
            {stats.occupied}
          </p>
          <span className="text-[11px] text-slate-500">Active guest folios open</span>
        </div>
        <div className="bg-white dark:bg-slate-800 p-4 rounded-2xl border border-slate-200 dark:border-slate-700">
          <span className="text-[10px] font-bold uppercase text-amber-500">Dirty / Housekeeping</span>
          <p className="text-2xl font-black text-amber-600 dark:text-amber-400 mt-1">
            {stats.vacantDirty}
          </p>
          <span className="text-[11px] text-slate-500">Awaiting room cleaning</span>
        </div>
        <div className="bg-white dark:bg-slate-800 p-4 rounded-2xl border border-slate-200 dark:border-slate-700 col-span-2 sm:col-span-1">
          <span className="text-[10px] font-bold uppercase text-purple-500">Open Folio Balance</span>
          <p className="text-2xl font-black text-purple-600 dark:text-purple-400 mt-1 font-mono">
            {formatCurrency(stats.openFolioReceivables)}
          </p>
          <span className="text-[11px] text-slate-500">Includes Cafe & Room charges</span>
        </div>
      </div>

      {/* Main Module Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-slate-800 p-3 rounded-2xl border border-slate-200 dark:border-slate-700">
        <div className="flex items-center gap-1.5 flex-wrap">
          {[
            { id: 'rack', label: `Interactive Room Rack (${rooms.length})`, icon: BedDouble },
            { id: 'folios', label: `Active Guest Folios (${folios.filter(f => f.status === 'open').length})`, icon: Receipt },
            { id: 'reservations', label: `Reservations (${reservations.length})`, icon: Calendar },
            { id: 'housekeeping', label: `Housekeeping Board (${stats.vacantDirty})`, icon: Brush },
          ].map(tab => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id as PmsTab)}
              className={clsx(
                'px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition-all',
                activeTab === tab.id
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
              )}
            >
              <tab.icon size={15} />
              {tab.label}
            </button>
          ))}
        </div>

        {activeTab === 'rack' && (
          <div className="flex items-center gap-2">
            <div className="relative">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder="Search room or guest..."
                className="pl-8 pr-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs dark:text-white"
              />
            </div>
            <select
              value={floorFilter}
              onChange={e => setFloorFilter(e.target.value)}
              className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-bold dark:text-white"
            >
              {floors.map(f => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* TAB 1: ROOM RACK */}
      {activeTab === 'rack' && (
        <div>
          {rooms.length === 0 ? (
            <div className="bg-white dark:bg-slate-800 rounded-3xl p-12 text-center border border-slate-200 dark:border-slate-700">
              <BedDouble size={44} className="mx-auto text-indigo-500 mb-3" />
              <h3 className="text-lg font-bold text-slate-900 dark:text-white">No Hotel Rooms Configured Yet</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-md mx-auto">
                Click below to populate a 10-room multi-floor hotel structure with Standard, Deluxe, and Executive Suite tariffs.
              </p>
              <button
                type="button"
                onClick={handleSeedDefaultHotel}
                className="mt-5 px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold inline-flex items-center gap-2"
              >
                <Sparkles size={15} /> Seed 10-Room Hotel Setup
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4">
              {filteredRooms.map(room => {
                const openFolio = folios.find(f => f.roomId === room.id && f.status === 'open');
                const isOccupied = room.status === 'occupied';
                const isDirty = room.status === 'vacant_dirty';
                const isMaint = room.status === 'maintenance';

                return (
                  <div
                    key={room.id}
                    className={clsx(
                      'rounded-2xl border-2 p-4 flex flex-col justify-between min-h-[180px] transition-all shadow-sm',
                      isOccupied
                        ? 'bg-blue-50/70 dark:bg-blue-950/30 border-blue-400 dark:border-blue-700'
                        : isDirty
                        ? 'bg-amber-50/70 dark:bg-amber-950/30 border-amber-400 dark:border-amber-700'
                        : isMaint
                        ? 'bg-slate-100 dark:bg-slate-900 border-slate-300 dark:border-slate-800 opacity-75'
                        : 'bg-white dark:bg-slate-800 border-emerald-300 dark:border-emerald-800/80'
                    )}
                  >
                    <div>
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-slate-200/70 dark:bg-slate-700 text-slate-600 dark:text-slate-300">
                          {room.floor}
                        </span>
                        <span
                          className={clsx(
                            'text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full',
                            isOccupied
                              ? 'bg-blue-600 text-white'
                              : isDirty
                              ? 'bg-amber-500 text-white'
                              : isMaint
                              ? 'bg-slate-600 text-white'
                              : 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300'
                          )}
                        >
                          {room.status.replace('_', ' ')}
                        </span>
                      </div>

                      <div className="mt-3 flex items-baseline justify-between">
                        <h3 className="text-2xl font-black text-slate-900 dark:text-white">
                          Room {room.roomNumber}
                        </h3>
                        <span className="font-mono text-xs font-bold text-slate-500 dark:text-slate-400">
                          {formatCurrency(room.baseRate)}/nt
                        </span>
                      </div>
                      <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                        {room.roomTypeName}
                      </p>

                      {isOccupied && (
                        <div className="mt-3 p-2.5 rounded-xl bg-white/80 dark:bg-slate-900/80 border border-blue-200 dark:border-blue-800">
                          <p className="text-xs font-extrabold text-slate-900 dark:text-white truncate">
                            👤 {room.currentGuestName || openFolio?.guestName || 'Checked-In Guest'}
                          </p>
                          {openFolio && (
                            <div className="flex items-center justify-between mt-1 text-[11px]">
                              <span className="text-slate-500">Folio Balance:</span>
                              <span className="font-mono font-black text-blue-600 dark:text-blue-400">
                                {formatCurrency(openFolio.balance)}
                              </span>
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="pt-3 mt-3 border-t border-slate-200/60 dark:border-slate-700/60 flex items-center gap-2">
                      {room.status === 'vacant_clean' && (
                        <button
                          type="button"
                          onClick={() => openCheckInWizard(room)}
                          className="w-full py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center justify-center gap-1.5"
                        >
                          <KeyRound size={14} /> Walk-In Check-In
                        </button>
                      )}
                      {isOccupied && (
                        <button
                          type="button"
                          onClick={() => handleOpenRoomFolio(room)}
                          className="w-full py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold flex items-center justify-center gap-1.5"
                        >
                          <Receipt size={14} /> Manage Folio / Check-Out
                        </button>
                      )}
                      {isDirty && (
                        <button
                          type="button"
                          onClick={() => handleMarkRoomClean(room)}
                          className="w-full py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold flex items-center justify-center gap-1.5"
                        >
                          <CheckCircle2 size={14} /> Mark Inspected & Clean
                        </button>
                      )}
                      {isMaint && (
                        <button
                          type="button"
                          onClick={() => handleMarkRoomClean(room)}
                          className="w-full py-2 rounded-xl bg-slate-700 hover:bg-slate-600 text-white text-xs font-bold flex items-center justify-center gap-1.5"
                        >
                          <Wrench size={14} /> Return to Service
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: ACTIVE GUEST FOLIOS */}
      {activeTab === 'folios' && (
        <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 overflow-hidden">
          <div className="p-4 border-b border-slate-200 dark:border-slate-700 flex items-center justify-between">
            <h3 className="font-bold text-sm text-slate-900 dark:text-white">
              Guest Folios & Room Ledger (Includes Cafe / Restaurant Room Postings)
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-900/60 text-slate-500 uppercase text-[10px]">
                <tr>
                  <th className="p-3.5">Folio #</th>
                  <th className="p-3.5">Room</th>
                  <th className="p-3.5">Guest Name</th>
                  <th className="p-3.5">Status</th>
                  <th className="p-3.5 text-right">Total Charges</th>
                  <th className="p-3.5 text-right">Paid</th>
                  <th className="p-3.5 text-right">Balance Due</th>
                  <th className="p-3.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-700/60">
                {folios.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="p-8 text-center text-slate-400">
                      No guest folios created yet. Check in a room to open a folio.
                    </td>
                  </tr>
                ) : (
                  folios.map(f => (
                    <tr key={f.id} className="hover:bg-slate-50 dark:hover:bg-slate-700/30">
                      <td className="p-3.5 font-mono font-bold text-indigo-600 dark:text-indigo-400">
                        {f.folioNumber}
                      </td>
                      <td className="p-3.5 font-extrabold text-slate-900 dark:text-white">
                        Room {f.roomNumber}
                      </td>
                      <td className="p-3.5 font-semibold text-slate-800 dark:text-slate-200">
                        {f.guestName} ({f.guestPhone})
                      </td>
                      <td className="p-3.5">
                        <span
                          className={clsx(
                            'px-2 py-0.5 rounded-full text-[10px] font-bold uppercase',
                            f.status === 'open'
                              ? 'bg-blue-100 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                              : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                          )}
                        >
                          {f.status}
                        </span>
                      </td>
                      <td className="p-3.5 text-right font-mono font-bold">
                        {formatCurrency(f.totalCharges)}
                      </td>
                      <td className="p-3.5 text-right font-mono text-emerald-600">
                        {formatCurrency(f.totalPayments)}
                      </td>
                      <td className="p-3.5 text-right font-mono font-black text-rose-600 dark:text-rose-400">
                        {formatCurrency(f.balance)}
                      </td>
                      <td className="p-3.5 text-right">
                        <button
                          type="button"
                          onClick={() => setSelectedFolio(f)}
                          className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white font-bold text-xs"
                        >
                          Open Folio
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: RESERVATIONS */}
      {activeTab === 'reservations' && (
        <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-900/60 text-slate-500 uppercase text-[10px]">
                <tr>
                  <th className="p-3.5">Booking #</th>
                  <th className="p-3.5">Guest</th>
                  <th className="p-3.5">ID / Passport</th>
                  <th className="p-3.5">Room</th>
                  <th className="p-3.5">Check-In</th>
                  <th className="p-3.5">Nights</th>
                  <th className="p-3.5">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-700/60">
                {reservations.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="p-8 text-center text-slate-400">
                      No reservations recorded yet.
                    </td>
                  </tr>
                ) : (
                  reservations.map(res => (
                    <tr key={res.id}>
                      <td className="p-3.5 font-mono font-bold">{res.bookingNumber}</td>
                      <td className="p-3.5 font-bold text-slate-900 dark:text-white">
                        {res.guestName} • {res.guestPhone}
                      </td>
                      <td className="p-3.5 font-mono text-slate-500">
                        {res.guestIdType.toUpperCase()}: {res.guestIdNumber}
                      </td>
                      <td className="p-3.5 font-bold">Room {res.roomNumber}</td>
                      <td className="p-3.5">{new Date(res.checkInDate).toLocaleDateString()}</td>
                      <td className="p-3.5">{res.nights}</td>
                      <td className="p-3.5">
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-indigo-100 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300">
                          {res.status.replace('_', ' ')}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: HOUSEKEEPING BOARD */}
      {activeTab === 'housekeeping' && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {rooms.filter(r => r.status === 'vacant_dirty' || r.status === 'maintenance').length === 0 ? (
            <div className="col-span-full bg-white dark:bg-slate-800 rounded-2xl p-10 text-center border border-slate-200 dark:border-slate-700">
              <CheckCircle2 size={36} className="mx-auto text-emerald-500 mb-2" />
              <p className="font-bold text-slate-800 dark:text-white">All Rooms Are Inspected & Clean!</p>
            </div>
          ) : (
            rooms
              .filter(r => r.status === 'vacant_dirty' || r.status === 'maintenance')
              .map(rm => (
                <div
                  key={rm.id}
                  className="bg-white dark:bg-slate-800 p-5 rounded-2xl border-2 border-amber-400 dark:border-amber-700 flex items-center justify-between"
                >
                  <div>
                    <span className="text-[10px] font-bold uppercase text-amber-600">
                      {rm.status === 'maintenance' ? 'Maintenance Required' : 'Needs Check-Out Cleaning'}
                    </span>
                    <h4 className="text-xl font-black text-slate-900 dark:text-white mt-0.5">
                      Room {rm.roomNumber} ({rm.floor})
                    </h4>
                    <p className="text-xs text-slate-500">{rm.roomTypeName}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleMarkRoomClean(rm)}
                    className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5"
                  >
                    <CheckCircle2 size={15} /> Mark Clean
                  </button>
                </div>
              ))
          )}
        </div>
      )}

      {/* WALK-IN CHECK-IN MODAL */}
      {isCheckInModalOpen && selectedRoomForAction && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleConfirmCheckInOrReservation}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl max-w-lg w-full p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-indigo-600">
                  {selectedRoomForAction.roomTypeName} • {selectedRoomForAction.floor}
                </span>
                <h3 className="text-xl font-black text-slate-900 dark:text-white">
                  Check-In Room {selectedRoomForAction.roomNumber}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsCheckInModalOpen(false)}
                className="p-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-500"
              >
                <X size={18} />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-bold uppercase text-slate-500 mb-1">
                  Guest Full Name *
                </label>
                <input
                  type="text"
                  value={guestName}
                  onChange={e => setGuestName(e.target.value)}
                  placeholder="Enter Guest Name"
                  className="w-full p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold dark:text-white"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-bold uppercase text-slate-500 mb-1">
                  Mobile Phone *
                </label>
                <input
                  type="text"
                  value={guestPhone}
                  onChange={e => setGuestPhone(e.target.value)}
                  placeholder="05XXXXXXXX"
                  className="w-full p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold dark:text-white"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-bold uppercase text-slate-500 mb-1">
                  Nationality
                </label>
                <input
                  type="text"
                  value={nationality}
                  onChange={e => setNationality(e.target.value)}
                  className="w-full p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-bold uppercase text-slate-500 mb-1">
                  ID / Passport Type
                </label>
                <select
                  value={guestIdType}
                  onChange={e => setGuestIdType(e.target.value as any)}
                  className="w-full p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold dark:text-white"
                >
                  <option value="national_id">National ID</option>
                  <option value="iqama">Resident Iqama</option>
                  <option value="passport">Passport</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold uppercase text-slate-500 mb-1">
                  ID / Passport Number
                </label>
                <input
                  type="text"
                  value={guestIdNumber}
                  onChange={e => setGuestIdNumber(e.target.value)}
                  placeholder="10XXXXXXXX"
                  className="w-full p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-mono font-bold dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-bold uppercase text-slate-500 mb-1">
                  Stay Duration (Nights)
                </label>
                <input
                  type="number"
                  min={1}
                  value={nights}
                  onChange={e => setNights(Number(e.target.value) || 1)}
                  className="w-full p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-bold uppercase text-slate-500 mb-1">
                  Nightly Rate ({settings.currency})
                </label>
                <input
                  type="number"
                  min={0}
                  value={nightlyRate}
                  onChange={e => setNightlyRate(Number(e.target.value) || 0)}
                  className="w-full p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-mono font-bold dark:text-white"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-bold uppercase text-slate-500 mb-1">
                  Advance Deposit Paid at Check-In ({settings.currency})
                </label>
                <input
                  type="number"
                  min={0}
                  value={advancePaid}
                  onChange={e => setAdvancePaid(Number(e.target.value) || 0)}
                  className="w-full p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-mono font-bold dark:text-white"
                />
              </div>
            </div>

            <div className="p-3.5 rounded-2xl bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800 flex items-center justify-between">
              <span className="text-xs font-bold text-indigo-900 dark:text-indigo-200">
                Total Room Charge ({nights} Night{nights > 1 ? 's' : ''})
              </span>
              <span className="font-mono font-black text-lg text-indigo-700 dark:text-indigo-300">
                {formatCurrency(
                  nights * nightlyRate * (1 + (settings.applyTax ? (settings.taxRate ?? 15) : 0) / 100)
                )}
              </span>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setIsCheckInModalOpen(false)}
                className="px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-xs font-bold"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-6 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5"
              >
                <KeyRound size={15} /> Complete Check-In & Open Folio
              </button>
            </div>
          </form>
        </div>
      )}

      {/* GUEST FOLIO DETAIL & CHECK-OUT MODAL */}
      {selectedFolio && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl max-w-4xl w-full p-6 space-y-5 max-h-[92vh] overflow-y-auto shadow-2xl">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
              <div>
                <div className="flex items-center gap-2">
                  <span className="px-2.5 py-0.5 rounded-full text-xs font-black bg-blue-600 text-white">
                    Room {selectedFolio.roomNumber}
                  </span>
                  <span className="font-mono text-xs font-bold text-slate-400">
                    {selectedFolio.folioNumber}
                  </span>
                </div>
                <h3 className="text-xl font-black text-slate-900 dark:text-white mt-1">
                  Guest Folio: {selectedFolio.guestName} ({selectedFolio.guestPhone})
                </h3>
              </div>

              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => printHotelFolioStatement(selectedFolio, formatCurrency)}
                  className="px-3.5 py-2 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 text-xs font-bold flex items-center gap-1.5"
                >
                  <Printer size={14} /> Print Folio Statement
                </button>
                <div className="text-right">
                  <span className="text-[10px] font-bold uppercase text-slate-400 block">
                    Net Balance Due
                  </span>
                  <span
                    className={clsx(
                      'font-mono text-2xl font-black',
                      selectedFolio.balance > 0 ? 'text-rose-600' : 'text-emerald-600'
                    )}
                  >
                    {formatCurrency(selectedFolio.balance)}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedFolio(null)}
                  className="p-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-500"
                >
                  <X size={18} />
                </button>
              </div>
            </div>

            {/* Charges & Payments Columns */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
              {/* Left 2 Cols: Itemized Folio Charges */}
              <div className="lg:col-span-2 space-y-3">
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Itemized Room & Cafe / POS Charges ({selectedFolio.charges?.length || 0})
                </h4>
                <div className="border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 uppercase text-[10px]">
                      <tr>
                        <th className="p-3">Date</th>
                        <th className="p-3">Category</th>
                        <th className="p-3">Description</th>
                        <th className="p-3 text-right">Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {(selectedFolio.charges || []).map(ch => (
                        <tr key={ch.id}>
                          <td className="p-3 font-mono text-slate-400">
                            {new Date(ch.date).toLocaleString([], {
                              month: 'short',
                              day: '2-digit',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </td>
                          <td className="p-3">
                            <span
                              className={clsx(
                                'px-2 py-0.5 rounded text-[10px] font-bold uppercase inline-flex items-center gap-1',
                                ch.category === 'cafe_pos' || ch.category === 'room_service'
                                  ? 'bg-orange-100 text-orange-700 dark:bg-orange-950/60 dark:text-orange-300'
                                  : 'bg-blue-100 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                              )}
                            >
                              {(ch.category === 'cafe_pos' || ch.category === 'room_service') && (
                                <UtensilsCrossed size={10} />
                              )}
                              {ch.category.replace('_', ' ')}
                            </span>
                          </td>
                          <td className="p-3 font-semibold text-slate-800 dark:text-slate-200">
                            {ch.description}
                          </td>
                          <td className="p-3 text-right font-mono font-bold text-slate-900 dark:text-white">
                            {formatCurrency(ch.totalAmount)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Payments History */}
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 pt-2">
                  Payments & Deposits Received ({selectedFolio.payments?.length || 0})
                </h4>
                <div className="border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
                  <table className="w-full text-left text-xs">
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {(selectedFolio.payments || []).length === 0 ? (
                        <tr>
                          <td className="p-3 text-center text-slate-400">No payments recorded yet.</td>
                        </tr>
                      ) : (
                        (selectedFolio.payments || []).map(p => (
                          <tr key={p.id}>
                            <td className="p-3 font-mono text-slate-400">
                              {new Date(p.date).toLocaleString()}
                            </td>
                            <td className="p-3 font-bold uppercase">{p.paymentMode}</td>
                            <td className="p-3 text-slate-500">{p.reference}</td>
                            <td className="p-3 text-right font-mono font-bold text-emerald-600">
                              +{formatCurrency(p.amount)}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Right Col: Post Charge / Collect Payment / Check-Out */}
              {selectedFolio.status === 'open' && (
                <div className="space-y-4">
                  {/* Post Extra Charge */}
                  <form
                    onSubmit={handleAddFolioCharge}
                    className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-3"
                  >
                    <h5 className="text-xs font-extrabold uppercase text-slate-700 dark:text-slate-200">
                      + Post Room Charge (Mini-Bar / Laundry)
                    </h5>
                    <select
                      value={chargeCategory}
                      onChange={e => setChargeCategory(e.target.value as any)}
                      className="w-full p-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold dark:text-white"
                    >
                      <option value="room_service">Room Service / F&B</option>
                      <option value="minibar">Mini-Bar</option>
                      <option value="laundry">Laundry & Dry Cleaning</option>
                      <option value="room_tariff">Extra Bed / Late Check-Out</option>
                      <option value="damage_fee">Damage / Misc Fee</option>
                    </select>
                    <input
                      type="text"
                      placeholder="Description..."
                      value={chargeDesc}
                      onChange={e => setChargeDesc(e.target.value)}
                      className="w-full p-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs dark:text-white"
                    />
                    <div className="flex gap-2">
                      <input
                        type="number"
                        step="0.01"
                        placeholder="Amount"
                        value={chargeAmount || ''}
                        onChange={e => setChargeAmount(Number(e.target.value))}
                        className="flex-1 p-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono font-bold dark:text-white"
                      />
                      <button
                        type="submit"
                        className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold"
                      >
                        Post
                      </button>
                    </div>
                  </form>

                  {/* Collect Payment */}
                  <form
                    onSubmit={handleAddFolioPayment}
                    className="p-4 rounded-2xl bg-emerald-50/60 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-800/60 space-y-3"
                  >
                    <h5 className="text-xs font-extrabold uppercase text-emerald-800 dark:text-emerald-300 flex items-center justify-between">
                      <span>Collect Folio Payment</span>
                      <button
                        type="button"
                        onClick={() => setPaymentAmount(Math.max(0, selectedFolio.balance))}
                        className="text-[10px] underline text-emerald-600"
                      >
                        Fill Balance ({formatCurrency(selectedFolio.balance)})
                      </button>
                    </h5>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setPaymentMode('cash')}
                        className={clsx(
                          'py-1.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1 border',
                          paymentMode === 'cash'
                            ? 'bg-emerald-600 text-white border-emerald-600'
                            : 'bg-white dark:bg-slate-900 text-slate-600 border-slate-300'
                        )}
                      >
                        <Banknote size={13} /> Cash
                      </button>
                      <button
                        type="button"
                        onClick={() => setPaymentMode('card')}
                        className={clsx(
                          'py-1.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1 border',
                          paymentMode === 'card'
                            ? 'bg-blue-600 text-white border-blue-600'
                            : 'bg-white dark:bg-slate-900 text-slate-600 border-slate-300'
                        )}
                      >
                        <CreditCard size={13} /> Card
                      </button>
                    </div>
                    <div className="flex gap-2">
                      <input
                        type="number"
                        step="0.01"
                        placeholder="Payment Amount"
                        value={paymentAmount || ''}
                        onChange={e => setPaymentAmount(Number(e.target.value))}
                        className="flex-1 p-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono font-bold dark:text-white"
                      />
                      <button
                        type="submit"
                        className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold"
                      >
                        Pay
                      </button>
                    </div>
                  </form>

                  {/* Final Check-Out Button */}
                  <button
                    type="button"
                    onClick={() => handleCheckOutAndSettleFolio(selectedFolio)}
                    className="w-full py-3.5 rounded-2xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-extrabold text-xs uppercase tracking-wider flex items-center justify-center gap-2 shadow-lg"
                  >
                    <LogOut size={16} /> Settle Folio & Check-Out Guest
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ADD ROOM MODAL */}
      {isAddRoomModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateNewRoom}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl max-w-md w-full p-6 space-y-4 shadow-2xl"
          >
            <h3 className="text-lg font-black text-slate-900 dark:text-white">Add Hotel Room</h3>
            <div>
              <label className="block text-xs font-bold uppercase text-slate-500 mb-1">Room Number</label>
              <input
                type="text"
                value={newRoomNumber}
                onChange={e => setNewRoomNumber(e.target.value)}
                placeholder="e.g. 305"
                className="w-full p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold dark:text-white"
                required
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold uppercase text-slate-500 mb-1">Floor</label>
                <select
                  value={newRoomFloor}
                  onChange={e => setNewRoomFloor(e.target.value)}
                  className="w-full p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold dark:text-white"
                >
                  <option value="1st Floor">1st Floor</option>
                  <option value="2nd Floor">2nd Floor</option>
                  <option value="3rd Floor">3rd Floor</option>
                  <option value="4th Floor">4th Floor</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold uppercase text-slate-500 mb-1">Nightly Rate</label>
                <input
                  type="number"
                  value={newRoomRate}
                  onChange={e => setNewRoomRate(Number(e.target.value))}
                  className="w-full p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-mono font-bold dark:text-white"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-bold uppercase text-slate-500 mb-1">Room Category</label>
              <input
                type="text"
                value={newRoomTypeName}
                onChange={e => setNewRoomTypeName(e.target.value)}
                className="w-full p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold dark:text-white"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setIsAddRoomModalOpen(false)}
                className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-bold"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-5 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold"
              >
                Save Room
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

export default HotelPMS;
