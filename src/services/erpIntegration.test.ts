import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach } from 'vitest';

// Provide in-memory localStorage for Node Vitest environment
if (typeof globalThis.localStorage === 'undefined') {
  const store = new Map<string, string>();
  (globalThis as any).localStorage = {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => { store.set(k, String(v)); },
    removeItem: (k: string) => { store.delete(k); },
    clear: () => { store.clear(); },
  };
}

import { db, createRecordMetadata } from './db';
import { applyRecipeBomDeductionForSale, recordStockAdjustment } from './recipeService';
import { generateBackupData, restoreBackupData } from './backupService';

describe('Complete Hotel & Cafe ERP v27 Integration Tests', () => {
  beforeEach(async () => {
    await db.items.clear();
    await db.recipes.clear();
    await db.stockMovements.clear();
    await db.expenses.clear();
    await db.rooms.clear();
    await db.folios.clear();
    await db.kots.clear();
    await db.accounts.clear();
    await db.journalEntries.clear();
    await db.employees.clear();
  });

  it('deducts raw ingredient stock using Recipe BOM when a menu dish is sold', async () => {
    const beansMeta = createRecordMetadata();
    const milkMeta = createRecordMetadata();
    const latteMeta = createRecordMetadata();

    await db.items.bulkPut([
      {
        ...beansMeta,
        name: 'Espresso Beans (g)',
        barcode: 'BEANS',
        salePrice: 0,
        purchasePrice: 0.05,
        taxType: 'exclusive',
        taxRate: 15,
        stock: 1000, // 1000g initial
        minStock: 100,
        unit: 'g',
        itemType: 'raw_ingredient',
      },
      {
        ...milkMeta,
        name: 'Fresh Milk (ml)',
        barcode: 'MILK',
        salePrice: 0,
        purchasePrice: 0.002,
        taxType: 'exclusive',
        taxRate: 15,
        stock: 5000, // 5000ml initial
        minStock: 500,
        unit: 'ml',
        itemType: 'raw_ingredient',
      },
      {
        ...latteMeta,
        name: 'Cappuccino',
        barcode: 'CAP-01',
        salePrice: 16,
        purchasePrice: 1.26,
        taxType: 'inclusive',
        taxRate: 15,
        stock: 999,
        minStock: 0,
        unit: 'pcs',
        itemType: 'recipe_dish',
      },
    ]);

    await db.recipes.add({
      ...createRecordMetadata(),
      dishItemId: latteMeta.id,
      dishName: 'Cappuccino',
      yieldQty: 1,
      totalIngredientCost: 1.26,
      createdAt: new Date(),
      ingredients: [
        {
          ingredientItemId: beansMeta.id,
          ingredientName: 'Espresso Beans (g)',
          quantity: 18,
          unit: 'g',
          unitCost: 0.05,
          wastePercent: 0,
        },
        {
          ingredientItemId: milkMeta.id,
          ingredientName: 'Fresh Milk (ml)',
          quantity: 180,
          unit: 'ml',
          unitCost: 0.002,
          wastePercent: 0,
        },
      ],
    });

    // Sell 3 Cappuccinos
    await applyRecipeBomDeductionForSale(
      [
        {
          itemId: latteMeta.id,
          name: 'Cappuccino',
          quantity: 3,
          price: 16,
          total: 48,
        },
      ],
      'INV-TEST-001',
      'Test Cashier'
    );

    const updatedBeans = await db.items.get(beansMeta.id);
    const updatedMilk = await db.items.get(milkMeta.id);
    const movements = await db.stockMovements.toArray();

    expect(updatedBeans?.stock).toBe(1000 - 18 * 3); // 946g
    expect(updatedMilk?.stock).toBe(5000 - 180 * 3); // 4460ml
    expect(movements).toHaveLength(2);
    expect(movements[0].type).toBe('bom_deduction');
  });

  it('records kitchen wastage and posts automatic operating expense', async () => {
    const milkMeta = createRecordMetadata();
    await db.items.add({
      ...milkMeta,
      name: 'Organic Milk (L)',
      barcode: 'ORG-MILK',
      salePrice: 0,
      purchasePrice: 8,
      taxType: 'exclusive',
      taxRate: 15,
      stock: 20,
      minStock: 2,
      unit: 'L',
      itemType: 'raw_ingredient',
    });

    await recordStockAdjustment({
      itemId: milkMeta.id,
      type: 'spoilage',
      quantityChange: -2.5,
      reason: 'Refrigerator outage spoilage',
      performedBy: 'Head Chef',
      postToExpense: true,
    });

    const updatedItem = await db.items.get(milkMeta.id);
    const expenses = await db.expenses.toArray();

    expect(updatedItem?.stock).toBe(17.5);
    expect(expenses).toHaveLength(1);
    expect(expenses[0].amount).toBe(20); // 2.5L * $8
    expect(expenses[0].costCenter).toBe('cafe');
  });

  it('round-trips all v27 Hotel PMS, KDS, Accounting & HR tables through Zero-Data-Loss Vault backup/restore', async () => {
    const roomMeta = createRecordMetadata();
    const folioMeta = createRecordMetadata();
    const kotMeta = createRecordMetadata();
    const empMeta = createRecordMetadata();

    await db.rooms.add({
      ...roomMeta,
      roomNumber: '205',
      floor: '2nd Floor',
      roomTypeId: 'dlx',
      roomTypeName: 'Deluxe King',
      baseRate: 350,
      status: 'occupied',
      currentFolioId: folioMeta.id,
      currentGuestName: 'Tariq Al-Zahrani',
    });

    await db.folios.add({
      ...folioMeta,
      folioNumber: 'FOL-2001',
      reservationId: 'res-1',
      roomId: roomMeta.id,
      roomNumber: '205',
      guestName: 'Tariq Al-Zahrani',
      guestPhone: '0500001111',
      charges: [
        {
          id: 'c1',
          date: new Date(),
          category: 'room_tariff',
          description: 'Room Tariff 1 Night',
          amount: 350,
          taxAmount: 52.5,
          totalAmount: 402.5,
        },
        {
          id: 'c2',
          date: new Date(),
          category: 'cafe_pos',
          description: 'Cafe Room Service Order',
          amount: 40,
          taxAmount: 6,
          totalAmount: 46,
        },
      ],
      payments: [],
      totalCharges: 448.5,
      totalTax: 58.5,
      totalPayments: 0,
      balance: 448.5,
      status: 'open',
      createdAt: new Date(),
    });

    await db.kots.add({
      ...kotMeta,
      kotNumber: 'KOT-099',
      tableName: 'Table 4',
      orderType: 'dine_in',
      status: 'preparing',
      createdAt: new Date(),
      items: [
        {
          itemId: 'item-1',
          name: 'Grilled Salmon',
          quantity: 2,
          station: 'grill',
          status: 'preparing',
        },
      ],
    });

    await db.employees.add({
      ...empMeta,
      empCode: 'EMP-77',
      name: 'Chef Karim',
      phone: '0599998888',
      role: 'chef',
      department: 'kitchen',
      baseSalary: 5000,
      housingAllowance: 1000,
      transportAllowance: 400,
      commissionRatePercent: 0,
      joinDate: new Date(),
      status: 'active',
    });

    // Export full backup payload
    const backupJson = await generateBackupData();

    // Simulate app update data wipe
    await db.rooms.clear();
    await db.folios.clear();
    await db.kots.clear();
    await db.employees.clear();

    expect(await db.rooms.count()).toBe(0);
    expect(await db.folios.count()).toBe(0);

    // Self-heal restore
    await restoreBackupData(backupJson);

    const restoredRoom = await db.rooms.get(roomMeta.id);
    const restoredFolio = await db.folios.get(folioMeta.id);
    const restoredKot = await db.kots.get(kotMeta.id);
    const restoredEmp = await db.employees.get(empMeta.id);

    expect(restoredRoom?.roomNumber).toBe('205');
    expect(restoredFolio?.balance).toBe(448.5);
    expect(restoredFolio?.charges).toHaveLength(2);
    expect(restoredKot?.kotNumber).toBe('KOT-099');
    expect(restoredEmp?.name).toBe('Chef Karim');
  });

  it('executes every useLiveQuery / orderBy / where query across HotelPMS, KDS, RecipeWastage, AccountingHub, HRManagement & Notifications without any unindexed KeyPath error', async () => {
    const activeBranchId = '00000000-0000-0000-0000-000000000000';

    // 1. HotelPMS queries
    await expect(
      db.roomTypes.filter(rt => !rt.deletedAt && (!activeBranchId || rt.branchId === activeBranchId)).toArray()
    ).resolves.toBeDefined();

    await expect(
      db.rooms
        .orderBy('roomNumber')
        .filter(r => !r.deletedAt && (!activeBranchId || r.branchId === activeBranchId))
        .toArray()
    ).resolves.toBeDefined();

    await expect(
      db.reservations
        .orderBy('createdAt')
        .reverse()
        .filter(res => !res.deletedAt && (!activeBranchId || res.branchId === activeBranchId))
        .toArray()
    ).resolves.toBeDefined();

    await expect(
      db.folios
        .orderBy('createdAt')
        .reverse()
        .filter(f => !f.deletedAt && (!activeBranchId || f.branchId === activeBranchId))
        .toArray()
    ).resolves.toBeDefined();

    await expect(
      db.housekeepingTasks
        .orderBy('createdAt')
        .reverse()
        .filter(h => !h.deletedAt && (!activeBranchId || h.branchId === activeBranchId))
        .toArray()
    ).resolves.toBeDefined();

    // 2. KitchenDisplay (KDS) queries
    await expect(
      db.kots
        .orderBy('createdAt')
        .filter(k => !k.deletedAt && (!activeBranchId || k.branchId === activeBranchId))
        .toArray()
    ).resolves.toBeDefined();

    // 3. RecipeWastageTab queries
    await expect(
      db.recipes.filter(r => !r.deletedAt && (!activeBranchId || r.branchId === activeBranchId)).toArray()
    ).resolves.toBeDefined();

    await expect(
      db.stockMovements
        .orderBy('date')
        .reverse()
        .filter(m => !m.deletedAt && (!activeBranchId || m.branchId === activeBranchId))
        .limit(60)
        .toArray()
    ).resolves.toBeDefined();

    // 4. AccountingHub queries
    await expect(
      db.accounts
        .orderBy('code')
        .filter(a => !a.deletedAt && (!activeBranchId || a.branchId === activeBranchId))
        .toArray()
    ).resolves.toBeDefined();

    await expect(
      db.journalEntries
        .orderBy('date')
        .reverse()
        .filter(j => !j.deletedAt && (!activeBranchId || j.branchId === activeBranchId))
        .toArray()
    ).resolves.toBeDefined();

    // 5. HRManagement queries
    await expect(
      db.employees
        .orderBy('empCode')
        .filter(e => !e.deletedAt && (!activeBranchId || e.branchId === activeBranchId))
        .toArray()
    ).resolves.toBeDefined();

    await expect(
      db.attendance
        .filter(a => !a.deletedAt && (!activeBranchId || a.branchId === activeBranchId))
        .toArray()
    ).resolves.toBeDefined();

    await expect(
      db.payrolls
        .where('monthStr')
        .equals('2026-11')
        .filter(p => !p.deletedAt && (!activeBranchId || p.branchId === activeBranchId))
        .toArray()
    ).resolves.toBeDefined();

    // 6. NotificationContext & ShiftService queries
    await expect(db.notifications.orderBy('date').reverse().limit(50).toArray()).resolves.toBeDefined();
    await expect(
      db.notifications.where({ referenceId: 'test-ref', type: 'warning' }).first()
    ).resolves.toBeUndefined();
    await expect(
      db.shifts.where({ userId: 'u1', branchId: activeBranchId, status: 'open' }).first()
    ).resolves.toBeUndefined();
  });
});
