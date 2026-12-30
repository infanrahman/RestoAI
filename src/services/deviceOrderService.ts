import { db, createRecordMetadata, updateRecordMetadata, type HeldBill, type Invoice, type InvoiceItem } from './db';
import { calculateLineItem, calculateDocumentTotals } from '../utils/financials';
import { applyRecipeBomDeductionForSale } from './recipeService';
import { filterKitchenLines } from './kitchenRouting';

/** True when a table zone is outdoors (for example "Outdoor Patio"). */
export const isOutdoorZone = (zone?: string): boolean =>
  /outdoor|patio|terrace/i.test(zone || '');

const readAppSettings = (): any => {
  try {
    const raw = localStorage.getItem('appSettings');
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
};

/** Zone of a table from the saved floor plan settings. */
export const getTableZoneFromSettings = (tableName?: string): string | undefined => {
  if (!tableName) return undefined;
  const settings = readAppSettings();
  const found = (settings.tables || []).find((t: any) => t?.name === tableName);
  return found?.zone || undefined;
};

/** Zone stored on an invoice, falling back to the saved table floor plan. */
export const resolveInvoiceZone = (inv: Pick<Invoice, 'tableZone' | 'tableNumber'>): string | undefined =>
  inv.tableZone || getTableZoneFromSettings(inv.tableNumber);

/** Zone of a held bill, falling back to the saved table floor plan. */
export const resolveBillZone = (bill: Pick<HeldBill, 'tableZone' | 'tableName'>): string | undefined =>
  bill.tableZone || getTableZoneFromSettings(bill.tableName);

const lineKey = (item: InvoiceItem) =>
  `${item.itemId}::${item.selectedVariant || ''}::${(item.selectedModifiers || []).join('|')}::${item.itemNote || ''}`;

/** Next invoice number, with the configured prefix. Uses the highest number so numbers never repeat. */
export const getNextInvoiceNumber = async (prefix?: string): Promise<string> => {
  const settings = readAppSettings();
  const invPrefix = prefix || settings.invoicePrefix || 'INV-';
  const all = await db.invoices.toArray();
  let maxNumber = 0;
  for (const inv of all) {
    const match = String(inv.invoiceNumber || '').match(/(\d+)\s*$/);
    if (match) {
      const parsed = parseInt(match[1], 10);
      if (!isNaN(parsed) && parsed > maxNumber) maxNumber = parsed;
    }
  }
  return `${invPrefix}${String(maxNumber + 1).padStart(3, '0')}`;
};

/** Next daily token number (resets at midnight), like cafe mode tokens. */
export const getNextTokenNumber = async (): Promise<string> => {
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const todaysInvoices = await db.invoices.where('createdAt').above(startOfToday).toArray();
  let maxToken = 0;
  for (const inv of todaysInvoices) {
    const parsed = parseInt(String(inv.tokenNumber || ''), 10);
    if (!isNaN(parsed) && parsed > maxToken) maxToken = parsed;
  }
  return String(maxToken + 1).padStart(3, '0');
};

/**
 * Phone/tablet: ask the PC to print this invoice after sync.
 * The phone saves the invoice; the PC prints it when the record reaches the PC.
 */
export const requestDeviceInvoicePcPrint = async (
  invoiceId: string,
  opts: { receipt?: boolean; kitchenItems?: InvoiceItem[] } = {}
): Promise<void> => {
  const inv = await db.invoices.get(invoiceId);
  if (!inv) return;
  const now = new Date();
  const patch: Partial<Invoice> = { ...updateRecordMetadata() };
  if (opts.receipt) patch.printRequestedAt = now;
  const kitchenItems = await filterKitchenLines(opts.kitchenItems || []);
  if (kitchenItems.length > 0) {
    patch.kitchenPrintItems = kitchenItems;
    patch.kitchenPrintRequestedAt = now;
  }
  await db.invoices.update(invoiceId, patch as any);
};

/**
 * PC master side: a phone/tablet saved an invoice and synced it to the PC.
 * 1. Give it the official invoice number and token.
 * 2. Print the receipt on the PC receipt printer (when the phone asked for it).
 * 3. Print a kitchen ticket for the new kitchen items (when the phone asked for it).
 */
export const processIncomingDeviceInvoice = async (
  incoming: Invoice,
  previous?: Invoice | null
): Promise<void> => {
  const id = incoming?.id;
  if (!id) return;
  let inv = await db.invoices.get(id);
  if (!inv || inv.deletedAt) return;

  // Official number: new device invoices, and device orders (SO-) that became invoices.
  const isDeviceCreated = inv.createdOnDevice === true && inv.numberAssignedByPc !== true;
  const orderBecameInvoice = previous?.type === 'order' && inv.type === 'invoice' && inv.numberAssignedByPc !== true;
  if (inv.type !== 'return' && (isDeviceCreated || orderBecameInvoice)) {
    const prefix = inv.type === 'order' ? 'SO-' : 'INV-';
    const invoiceNumber = await getNextInvoiceNumber(prefix);
    const tokenNumber = await getNextTokenNumber();
    await db.invoices.update(id, {
      ...updateRecordMetadata(),
      invoiceNumber,
      tokenNumber,
      numberAssignedByPc: true,
    } as any);
    inv = (await db.invoices.get(id))!;
    if (!inv) return;
  }

  const { generateInvoicePDF, generateKitchenTicketPDF } = await import('./invoiceGenerator');
  const settings = readAppSettings();
  const rawBiz = localStorage.getItem('businessDetails');
  const biz = rawBiz ? JSON.parse(rawBiz) : { name: 'Billing App', address: '', phone: '', email: '' };

  // Customer receipt requested by the device.
  const requestAt = inv.printRequestedAt ? new Date(inv.printRequestedAt).getTime() : 0;
  const printedAt = inv.printedOnPcAt ? new Date(inv.printedOnPcAt).getTime() : 0;
  if (requestAt > 0 && requestAt > printedAt && inv.type !== 'order') {
    await generateInvoicePDF(inv, { ...biz, taxRate: Number(inv.taxRate ?? settings.taxRate ?? 15) });
    await db.invoices.update(id, { ...updateRecordMetadata(), printedOnPcAt: new Date() } as any);
    inv = (await db.invoices.get(id))!;
    if (!inv) return;
  }

  // Kitchen ticket requested by the device (only new kitchen items, direct-bill lines skipped).
  const kitchenAt = inv.kitchenPrintRequestedAt ? new Date(inv.kitchenPrintRequestedAt).getTime() : 0;
  const kitchenDoneAt = inv.kitchenPrintedOnPcAt ? new Date(inv.kitchenPrintedOnPcAt).getTime() : 0;
  const kitchenItems = Array.isArray(inv.kitchenPrintItems) ? await filterKitchenLines(inv.kitchenPrintItems) : [];
  if (kitchenAt > 0 && kitchenAt > kitchenDoneAt && kitchenItems.length > 0) {
    await generateKitchenTicketPDF({ ...inv, items: kitchenItems });
    await db.invoices.update(id, { ...updateRecordMetadata(), kitchenPrintedOnPcAt: new Date() } as any);
  }
};

const buildItemsAndTotals = (cartItems: InvoiceItem[], applyTax: boolean, taxRate: number) => {
  const lineResults = cartItems.map(item => calculateLineItem({
    price: item.price,
    quantity: item.quantity,
    taxRate: item.taxRate ?? taxRate,
    taxType: item.taxType || 'exclusive',
    discount: item.discountAmount || 0,
    discountType: 'fixed',
  }, applyTax));
  const totals = calculateDocumentTotals(lineResults, 0, 'fixed', applyTax);
  const items: InvoiceItem[] = cartItems.map((item, idx) => {
    const lf = lineResults[idx];
    return {
      ...item,
      taxType: item.taxType || 'exclusive',
      taxRate: item.taxRate ?? taxRate,
      taxAmount: lf.taxAmount,
      netAmount: lf.taxableAmount,
      unitPriceTaxable: lf.unitPriceTaxable,
      total: lf.total,
      discountAmount: lf.discountAmount,
    };
  });
  return { items, totals };
};

export interface DeviceOrderResult {
  invoice: Invoice;
  created: boolean;
  itemsToPrint: InvoiceItem[];
}

/**
 * PC master side: when a waiter device sends an order, create (or update) its
 * invoice with a token number right away. Returns the items to send to the
 * kitchen printer on the PC.
 */
export const processIncomingDeviceOrder = async (
  bill: HeldBill,
  previousBill?: HeldBill
): Promise<DeviceOrderResult | null> => {
  if (!bill) return null;
  if (bill.orderSource !== 'device') return null;

  // The device deleted this order: cancel its unpaid invoice on the PC and restore direct item stock.
  if (bill.deletedAt) {
    const linked = await db.invoices
      .filter((inv: Invoice) => !inv.deletedAt && inv.heldBillId === bill.id)
      .first();
    if (linked && linked.paymentStatus !== 'paid' && linked.status !== 'cancelled') {
      await db.invoices.update(linked.id!, {
        ...updateRecordMetadata(),
        status: 'cancelled',
      } as any);
      for (const item of linked.items || []) {
        const dbItem = await db.items.get(item.itemId);
        if (dbItem && dbItem.itemType !== 'recipe_dish') {
          await db.items.update(item.itemId, {
            stock: (dbItem.stock || 0) + (Number(item.quantity) || 0),
            ...updateRecordMetadata(),
          });
        }
      }
    }
    return null;
  }

  if (bill.kotStatus !== 'sent' && !previousBill) return null;

  const cartItems: InvoiceItem[] = Array.isArray(bill.cartItems) ? bill.cartItems : [];
  if (cartItems.length === 0) return null;

  const settings = readAppSettings();
  const applyTax = settings.applyTax !== false;
  const taxRate = Number(settings.taxRate ?? 15);
  const { items, totals } = buildItemsAndTotals(cartItems, applyTax, taxRate);
  const zone = resolveBillZone(bill);

  const existing = await db.invoices
    .filter((inv: Invoice) => !inv.deletedAt && inv.heldBillId === bill.id)
    .first();

  if (!existing) {
    const meta = createRecordMetadata();
    const invoiceNumber = await getNextInvoiceNumber();
    const tokenNumber = await getNextTokenNumber();
    const invoice: Invoice = {
      ...meta,
      zatcaUuid: meta.id,
      invoiceNumber,
      tokenNumber,
      customerName: 'Walk-in Customer',
      customerId: bill.customerId || undefined,
      items,
      subTotal: totals.subTotal,
      taxAmount: totals.taxAmount,
      discountAmount: totals.discountAmount,
      allowanceTotalAmount: totals.allowanceTotalAmount,
      chargeTotalAmount: totals.chargeTotalAmount,
      grandTotal: totals.grandTotal,
      paidAmount: 0,
      remainingAmount: totals.grandTotal,
      paymentMode: 'pay_later',
      paymentStatus: 'pending',
      status: 'pending',
      type: 'invoice',
      taxRate,
      orderType: bill.orderType || 'dine_in',
      tableNumber: bill.tableName && bill.tableName !== 'No Table' ? bill.tableName : undefined,
      tableZone: zone,
      waiterName: bill.waiterName,
      notes: bill.kitchenNote,
      heldBillId: bill.id,
      orderSource: 'device',
      deviceId: bill.deviceId,
      deviceName: bill.deviceName,
      createdAt: new Date(),
    };

    await db.invoices.add(invoice);

    // Stock leaves the shelf when the invoice is made.
    for (const item of items) {
      const dbItem = await db.items.get(item.itemId);
      if (dbItem && dbItem.itemType !== 'recipe_dish') {
        await db.items.update(item.itemId, {
          stock: Math.max(0, (dbItem.stock || 0) - item.quantity),
          ...updateRecordMetadata(),
        });
      }
    }
    await applyRecipeBomDeductionForSale(items, invoice.id!, bill.waiterName);

    // Items marked "direct bill" (category/item switch) skip the kitchen printer.
    return { invoice, created: true, itemsToPrint: await filterKitchenLines(items) };
  }

  // Invoice already made: only update while it is still unpaid.
  if (existing.paymentStatus === 'paid') return null;

  // Find added quantities for a new kitchen ticket.
  const prevQty = new Map<string, number>();
  for (const item of existing.items || []) {
    const key = lineKey(item);
    prevQty.set(key, (prevQty.get(key) || 0) + item.quantity);
  }
  const itemsToPrint: InvoiceItem[] = [];
  for (const item of items) {
    const key = lineKey(item);
    const already = prevQty.get(key) || 0;
    const delta = item.quantity - already;
    if (delta > 0) {
      itemsToPrint.push({ ...item, quantity: delta });
      prevQty.set(key, already + delta);
    }
  }

  // Deduct stock for added quantities only.
  const oldQty = new Map<string, number>();
  for (const item of existing.items || []) {
    const key = lineKey(item);
    oldQty.set(key, (oldQty.get(key) || 0) + item.quantity);
  }
  const addedItems: InvoiceItem[] = [];
  for (const item of items) {
    const key = lineKey(item);
    const before = oldQty.get(key) || 0;
    const delta = item.quantity - before;
    if (delta > 0) {
      addedItems.push({ ...item, quantity: delta });
      oldQty.set(key, before + delta);
      const dbItem = await db.items.get(item.itemId);
      if (dbItem && dbItem.itemType !== 'recipe_dish') {
        await db.items.update(item.itemId, {
          stock: Math.max(0, (dbItem.stock || 0) - delta),
          ...updateRecordMetadata(),
        });
      }
    }
  }
  if (addedItems.length > 0) {
    await applyRecipeBomDeductionForSale(addedItems, existing.id!, bill.waiterName);
  }

  const updated: Invoice = {
    ...existing,
    ...updateRecordMetadata(),
    items,
    subTotal: totals.subTotal,
    taxAmount: totals.taxAmount,
    discountAmount: totals.discountAmount,
    allowanceTotalAmount: totals.allowanceTotalAmount,
    chargeTotalAmount: totals.chargeTotalAmount,
    grandTotal: totals.grandTotal,
    remainingAmount: Math.max(0, Number((totals.grandTotal - (existing.paidAmount || 0)).toFixed(2))),
    tableNumber: bill.tableName && bill.tableName !== 'No Table' ? bill.tableName : existing.tableNumber,
    tableZone: zone || existing.tableZone,
    waiterName: bill.waiterName || existing.waiterName,
    deviceId: bill.deviceId || existing.deviceId,
    deviceName: bill.deviceName || existing.deviceName,
    notes: bill.kitchenNote || existing.notes,
  };
  await db.invoices.put(updated);

  return { invoice: updated, created: false, itemsToPrint: await filterKitchenLines(itemsToPrint) };
};
