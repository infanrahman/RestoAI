import { db, createRecordMetadata, updateRecordMetadata } from './db';
import type { SyncEntity, HeldBill } from './db';
import { processIncomingDeviceOrder, processIncomingDeviceInvoice } from './deviceOrderService';
import { Capacitor } from '@capacitor/core';

// Date fields stored in IndexedDB. JSON sync turns Date objects into ISO strings,
// so imported records must be converted back to Date objects for date filters to work.
const DATE_FIELDS = new Set([
  'updatedAt', 'deletedAt', 'createdAt', 'date', 'dueDate', 'timestamp',
  'openTime', 'closeTime', 'lastSync', 'completedAt', 'checkInDate', 'checkOutDate',
  'actualCheckIn', 'actualCheckOut', 'closedAt', 'idExpiryDate', 'joinDate',
  'checkInTime', 'checkOutTime', 'paidAt', 'printRequestedAt', 'printedOnPcAt',
  'kitchenPrintRequestedAt', 'kitchenPrintedOnPcAt',
]);
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

function reviveDates<T>(value: T, key?: string): T {
  if (typeof value === 'string') {
    if (key && DATE_FIELDS.has(key) && ISO_DATE_RE.test(value)) {
      const d = new Date(value);
      if (!isNaN(d.getTime())) return d as unknown as T;
    }
    return value;
  }
  if (Array.isArray(value)) return value.map(v => reviveDates(v)) as unknown as T;
  if (value && typeof value === 'object') {
    if (value instanceof Date) return value;
    const out: any = {};
    for (const [k, v] of Object.entries(value as any)) out[k] = reviveDates(v, k);
    return out;
  }
  return value;
}

function containsStringDate(value: any, key?: string): boolean {
  if (typeof value === 'string') return !!key && DATE_FIELDS.has(key) && ISO_DATE_RE.test(value);
  if (Array.isArray(value)) return value.some(v => containsStringDate(v));
  if (value && typeof value === 'object') {
    if (value instanceof Date) return false;
    return Object.entries(value).some(([k, v]) => containsStringDate(v, k));
  }
  return false;
}

export type ConnectionStatus = 'connected' | 'connecting' | 'disconnected';/** Set when the host rejects us with 401 (pairing token missing or wrong). */
export type SyncAuthError = 'required' | 'invalid' | null;

export class SyncAuthFailure extends Error {
  readonly kind: Exclude<SyncAuthError, null>;
  constructor(kind: Exclude<SyncAuthError, null>) {
    super(kind === 'required' ? 'Pairing token required' : 'Invalid pairing token');
    this.kind = kind;
  }
}

export class SyncEngine {
  private static syncInterval: any;
  private static isSyncing = false;
  private static hostUrl = typeof localStorage !== 'undefined' ? (localStorage.getItem('syncHostUrl') || '') : '';
  private static syncPin = typeof localStorage !== 'undefined' ? (localStorage.getItem('syncPin') || '') : '';
  private static _connectionStatus: ConnectionStatus = 'disconnected';
  private static _statusListeners: Array<(s: ConnectionStatus) => void> = [];
  private static _isDiscovering = false;
  private static _authError: SyncAuthError = null;
  private static _authListeners: Array<(e: SyncAuthError) => void> = [];
  private static _menuListeners: Array<() => void> = [];
  private static _masterUnsubs: Array<() => void> = [];

  /** Fires on a client device when the PC menu (items or categories) changed. */
  static onMenuUpdated(cb: () => void): () => void {
    this._menuListeners.push(cb);
    return () => {
      this._menuListeners = this._menuListeners.filter(l => l !== cb);
    };
  }

  private static notifyMenuUpdated() {
    this._menuListeners.forEach(cb => cb());
  }

  static getAuthError(): SyncAuthError {
    return this._authError;
  }

  static onAuthErrorChange(cb: (e: SyncAuthError) => void): () => void {
    this._authListeners.push(cb);
    return () => {
      this._authListeners = this._authListeners.filter(l => l !== cb);
    };
  }

  private static setAuthError(e: SyncAuthError) {
    if (this._authError === e) return;
    this._authError = e;
    this._authListeners.forEach(cb => cb(e));
  }

  // ---------------------------------------------------------
  // DEVICE IDENTITY — shown in the PC Connected Devices list
  // ---------------------------------------------------------
  static getDeviceId(): string {
    let id = localStorage.getItem('syncDeviceId');
    if (!id) {
      const rand = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `dev-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      id = rand;
      localStorage.setItem('syncDeviceId', id);
    }
    // Remember every ID this device has used, so orders stay linked after an ID change.
    try {
      const history = this.getDeviceIdHistory();
      if (!history.includes(id)) {
        localStorage.setItem('syncDeviceIdHistory', JSON.stringify([...history, id].slice(-10)));
      }
    } catch { /* ignore storage errors */ }
    return id;
  }

  static getDeviceIdHistory(): string[] {
    try {
      const raw = localStorage.getItem('syncDeviceIdHistory');
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
    } catch {
      return [];
    }
  }

  static getDeviceName(): string {
    let name = localStorage.getItem('syncDeviceName');
    if (!name) {
      const platform = Capacitor.getPlatform();
      const shortId = this.getDeviceId().replace(/[^a-zA-Z0-9]/g, '').slice(-4).toUpperCase();
      const base = platform === 'android' ? 'Android Device' : platform === 'ios' ? 'iPhone / iPad' : 'Mobile Device';
      name = shortId ? `${base} ${shortId}` : base;
      localStorage.setItem('syncDeviceName', name);
    }
    return name;
  }

  static setDeviceName(name: string) {
    const trimmed = (name || '').trim().slice(0, 60);
    localStorage.setItem('syncDeviceName', trimmed || 'Mobile Device');
  }

  private static authHeaders(): Record<string, string> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (this.syncPin) headers['X-Sync-Token'] = this.syncPin;
    headers['X-Device-Id'] = this.getDeviceId();
    headers['X-Device-Name'] = encodeURIComponent(this.getDeviceName());
    headers['X-Device-Platform'] = Capacitor.getPlatform();
    return headers;
  }

  private static async checkAuth(res: Response): Promise<void> {
    if (res.status !== 401) return;
    let code = '';
    try { code = (await res.json())?.code || ''; } catch { /* non-JSON body */ }
    throw new SyncAuthFailure(!this.syncPin || code === 'SYNC_TOKEN_REQUIRED' ? 'required' : 'invalid');
  }

  static setHostUrl(url: string, pin: string) {
    this.hostUrl = url;
    this.syncPin = pin;
    localStorage.setItem('syncHostUrl', url);
    localStorage.setItem('syncPin', pin);
    this.setAuthError(null);
  }

  static getHostInfo() {
    return { url: this.hostUrl, pin: this.syncPin };
  }

  static getConnectionStatus(): ConnectionStatus {
    return this._connectionStatus;
  }

  static onConnectionChange(cb: (status: ConnectionStatus) => void): () => void {
    this._statusListeners.push(cb);
    // Return unsubscribe function
    return () => {
      this._statusListeners = this._statusListeners.filter(l => l !== cb);
    };
  }

  private static setStatus(s: ConnectionStatus) {
    if (this._connectionStatus === s) return;
    this._connectionStatus = s;
    this._statusListeners.forEach(cb => cb(s));
  }

  // ---------------------------------------------------------
  // TEST CONNECTION — ping the saved host
  // ---------------------------------------------------------
  static async testConnection(): Promise<{ ok: boolean; latencyMs: number }> {
    if (!this.hostUrl) return { ok: false, latencyMs: 0 };
    const start = Date.now();
    try {
      const res = await fetch(`${this.hostUrl}/api/sync/ping`, {
        method: 'GET',
        signal: AbortSignal.timeout(5000),
      });
      const latencyMs = Date.now() - start;
      if (res.ok) {
        this.setStatus('connected');
        return { ok: true, latencyMs };
      }
      this.setStatus('disconnected');
      return { ok: false, latencyMs };
    } catch {
      this.setStatus('disconnected');
      return { ok: false, latencyMs: 0 };
    }
  }

  // ---------------------------------------------------------
  // AUTO DISCOVER & CONNECT — ZeroConf mDNS scan
  // ---------------------------------------------------------
  static async autoDiscoverAndConnect(): Promise<boolean> {
    if (window.electron) return false; // Only for mobile
    if (this._isDiscovering) return false;
    if (!Capacitor.isNativePlatform()) return false;

    this._isDiscovering = true;
    this.setStatus('connecting');

    try {
      // Dynamically import to avoid bundling issues on desktop
      const { ZeroConf } = await import('@mhaberler/capacitor-zeroconf-nsd');

      return await new Promise<boolean>((resolve) => {
        let found = false;
        let listenerHandle: { remove: () => Promise<void> } | null = null;

        const cleanup = async () => {
          try { await ZeroConf.unwatch({ type: '_billingapp._tcp.', domain: 'local.' }); } catch { /* ignore */ }
          try { await listenerHandle?.remove(); } catch { /* ignore */ }
          listenerHandle = null;
        };

        const timeout = setTimeout(async () => {
          if (!found) {
            await cleanup();
            this._isDiscovering = false;
            this.setStatus('disconnected');
            resolve(false);
          }
        }, 30000);

        ZeroConf.addListener('discover', async (result: any) => {
          if (found) return;
          if (result.action !== 'resolved') return;

          const ipv4 = result.service?.ipv4Addresses?.[0];
          const port = result.service?.port || 4500;
          // The host no longer advertises its pairing token over mDNS; reuse the one the user entered.
          // (Older hosts still put a PIN in the TXT record, so fall back to that.)
          const pin = this.syncPin || result.service?.txtRecord?.pin || result.service?.txt?.pin || '';

          if (!ipv4) return;

          const url = `http://${ipv4}:${port}`;

          // Test that the host is actually reachable
          try {
            const res = await fetch(`${url}/api/sync/ping`, {
              signal: AbortSignal.timeout(3000),
            });
            if (!res.ok) return;
          } catch {
            return; // Not reachable, keep scanning
          }

          found = true;
          clearTimeout(timeout);

          // Save and start sync
          this.setHostUrl(url, pin);
          this.setStatus('connected');
          this.startClientSync(5000);

          await cleanup();
          this._isDiscovering = false;
          resolve(true);
        }).then(handle => { listenerHandle = handle; });

        ZeroConf.watch({ type: '_billingapp._tcp.', domain: 'local.' }).catch(async () => {
          clearTimeout(timeout);
          await cleanup();
          this._isDiscovering = false;
          this.setStatus('disconnected');
          resolve(false);
        });
      });
    } catch (e) {
      console.error('[SyncEngine] Auto-discovery failed:', e);
      this._isDiscovering = false;
      this.setStatus('disconnected');
      return false;
    }
  }

  // ---------------------------------------------------------
  // STARTUP — call this on app mount (mobile only)
  // ---------------------------------------------------------
  static async initMobileSync(): Promise<void> {
    if (window.electron) return;

    if (this.hostUrl) {
      // Already paired — test if still reachable
      this.setStatus('connecting');
      const { ok } = await this.testConnection();
      if (ok) {
        this.startClientSync(5000);
        return;
      }
      // Saved host is gone. Keep retrying the saved address so the device
      // reconnects by itself when the PC comes back, and try to rediscover too.
      console.warn('[SyncEngine] Saved host unreachable, retrying and re-discovering...');
      this.startClientSync(5000);
    }

    // No host or host went away — run auto-discovery
    this.autoDiscoverAndConnect();
  }

  // ---------------------------------------------------------
  // MASTER MODE (Runs in Electron Renderer)
  // ---------------------------------------------------------
  static initMasterListeners() {
    if (!window.electron?.sync) return;

    // Clean up any previously registered IPC listeners so mode switches never duplicate handlers.
    if (this._masterUnsubs.length > 0) {
      this._masterUnsubs.forEach(unsub => {
        try { unsub(); } catch { /* ignore */ }
      });
      this._masterUnsubs = [];
    }

    console.log('[SyncEngine] Initializing Master Mode IPC Listeners');

    const unsubPull = window.electron.sync.onPullRequest(async (payload: { reqId: string, payload: { lastSync: string } }) => {
      const { reqId, payload: requestData } = payload;
      try {
        const lastSyncTime = requestData.lastSync ? new Date(requestData.lastSync) : new Date(0);
        const data = await this.exportModifiedSince(lastSyncTime);
        window.electron!.sync.sendPullResponse(reqId, data);
      } catch (e: any) {
        window.electron!.sync.sendPullResponse(reqId, undefined, e.message);
      }
    });
    if (typeof unsubPull === 'function') this._masterUnsubs.push(unsubPull);

    const unsubPush = window.electron.sync.onPushRequest(async (payload: { reqId: string, payload: { changes: any } }) => {
      const { reqId, payload: requestData } = payload;
      try {
        await this.importChanges(requestData.changes);
        window.electron!.sync.sendPushResponse(reqId, { success: true, timestamp: new Date().toISOString() });
      } catch (e: any) {
        window.electron!.sync.sendPushResponse(reqId, undefined, e.message);
      }
    });
    if (typeof unsubPush === 'function') this._masterUnsubs.push(unsubPush);

    // Public Guest QR Menu Request Listener
    const unsubGuestMenu = window.electron.sync.onGuestMenuRequest?.(async (payload: { reqId: string; payload: { table?: string; room?: string } }) => {
      const { reqId } = payload;
      try {
        const items = await db.items
          .filter(i => !i.deletedAt && i.itemType !== 'raw_ingredient' && (i.salePrice || 0) > 0)
          .toArray();
        const categories = await db.categories.filter(c => !c.deletedAt).toArray();
        const rawBiz = localStorage.getItem('businessDetails');
        const biz = rawBiz ? JSON.parse(rawBiz) : { name: 'Hotel & Cafe Digital Menu' };
        const rawSettings = localStorage.getItem('appSettings');
        const settings = rawSettings ? JSON.parse(rawSettings) : { currency: '$', decimals: 2 };

        // Public LAN endpoint: expose only what the menu page needs.
        // Never send cost, stock, supplier or tax data to a guest device.
        window.electron!.sync.sendGuestMenuResponse?.(reqId, {
          businessName: biz.name || 'Hotel & Cafe Digital Menu',
          currency: settings.currency || '$',
          decimals: settings.decimals ?? 2,
          categories: categories.map(c => ({
            id: c.id,
            name: c.name,
            description: c.description,
            color: c.color,
            icon: c.icon,
          })),
          items: items.map(i => ({
            id: i.id,
            name: i.name,
            arabicName: i.arabicName,
            salePrice: i.salePrice,
            categoryId: i.categoryId,
            image: i.image,
            unit: i.unit,
            variants: i.variants,
            modifiers: i.modifiers,
            kitchenStation: i.kitchenStation,
            itemType: i.itemType,
          })),
        });
      } catch (e: any) {
        window.electron!.sync.sendGuestMenuResponse?.(reqId, undefined, e.message);
      }
    });
    if (typeof unsubGuestMenu === 'function') this._masterUnsubs.push(unsubGuestMenu);

    // Public Guest Self-Order Submission Listener
    const unsubGuestOrder = window.electron.sync.onGuestOrderRequest?.(async (payload: {
      reqId: string;
      payload: {
        tableName?: string;
        roomNumber?: string;
        guestName?: string;
        kitchenNote?: string;
        items: Array<{
          itemId: string;
          name: string;
          arabicName?: string;
          quantity: number;
          price: number;
          selectedVariant?: string;
          selectedModifiers?: string[];
          itemNote?: string;
          kitchenStation?: string;
        }>;
      };
    }) => {
      const { reqId, payload: orderReq } = payload;
      try {
        // Basic input validation for the public guest endpoint.
        for (const key of ['tableName', 'roomNumber', 'guestName', 'kitchenNote'] as const) {
          const value: any = (orderReq as any)[key];
          if (typeof value === 'string' && value.length > 200) {
            (orderReq as any)[key] = value.slice(0, 200);
          }
        }

        const rawItems = Array.isArray(orderReq.items) ? orderReq.items : [];
        if (rawItems.length === 0) throw new Error('INVALID_ORDER: no items');
        if (rawItems.length > 100) throw new Error('INVALID_ORDER: too many items (maximum 100)');

        // Never trust names or prices from the guest device. Read them from the local DB.
        const requestedIds = Array.from(new Set(
          rawItems.map(it => String(it?.itemId || '')).filter(Boolean)
        ));
        const pricedItems = requestedIds.length > 0
          ? await db.items.where('id').anyOf(requestedIds).toArray()
          : [];
        const itemById = new Map(
          pricedItems.filter(i => !i.deletedAt).map(i => [i.id, i])
        );

        const allKots = await db.kots.toArray();
        let maxQrSeq = 0;
        for (const k of allKots) {
          const m = String(k.kotNumber || '').match(/^KOT-QR-(\d+)$/);
          if (m) {
            const n = parseInt(m[1], 10);
            if (!isNaN(n) && n > maxQrSeq) maxQrSeq = n;
          }
        }
        const kotNumber = `KOT-QR-${String(maxQrSeq + 1).padStart(3, '0')}`;
        const isRoomService = Boolean(orderReq.roomNumber);
        const targetLabel = isRoomService
          ? `Room ${orderReq.roomNumber}`
          : orderReq.tableName || 'QR Counter Order';

        const mappedInvoiceItems: any[] = [];
        for (const it of rawItems) {
          const dbItem = itemById.get(String(it?.itemId || ''));
          if (!dbItem) continue;
          const quantity = Math.min(100, Math.max(1, Math.floor(Number(it.quantity) || 1)));
          let unitPrice = Number(dbItem.salePrice) || 0;

          // Resolve authoritative variant price from DB
          let validatedVariant: string | undefined;
          if (typeof it.selectedVariant === 'string' && it.selectedVariant.trim()) {
            const matchedVariant = (dbItem.variants || []).find(v => v.name === it.selectedVariant);
            if (matchedVariant) {
              validatedVariant = matchedVariant.name;
              unitPrice = Number(matchedVariant.price) || unitPrice;
            }
          }

          // Resolve authoritative modifier prices from DB
          let validatedModifiers: string[] | undefined;
          if (Array.isArray(it.selectedModifiers) && it.selectedModifiers.length > 0) {
            const modMap = new Map((dbItem.modifiers || []).map(m => [m.name, Number(m.price) || 0]));
            const validMods: string[] = [];
            for (const rawMod of it.selectedModifiers.slice(0, 20)) {
              const modName = String(rawMod);
              if (modMap.has(modName)) {
                validMods.push(modName);
                unitPrice += modMap.get(modName) || 0;
              }
            }
            if (validMods.length > 0) validatedModifiers = validMods;
          }

          const price = Number(unitPrice.toFixed(2));
          mappedInvoiceItems.push({
            itemId: dbItem.id,
            name: dbItem.name,
            arabicName: dbItem.arabicName,
            quantity,
            price,
            total: Number((quantity * price).toFixed(2)),
            selectedVariant: validatedVariant,
            selectedModifiers: validatedModifiers,
            itemNote: typeof it.itemNote === 'string' ? it.itemNote.slice(0, 200) : undefined,
            kitchenStation: dbItem.kitchenStation || 'kitchen',
          });
        }

        if (mappedInvoiceItems.length === 0) {
          throw new Error('INVALID_ORDER: no valid items');
        }

        // 1. Update or create HeldBill for the Table so the floor plan shows it occupied
        let heldBillId: string | undefined;
        if (orderReq.tableName) {
          const existingBill = await db.heldBills
            .filter(b => !b.deletedAt && (b.tableName === orderReq.tableName || b.name === orderReq.tableName))
            .first();

          if (existingBill) {
            heldBillId = existingBill.id;
            const mergedCart = [...(existingBill.cartItems || []), ...mappedInvoiceItems];
            await db.heldBills.update(existingBill.id, {
              cartItems: mergedCart,
              kotStatus: 'sent',
              kitchenNote: [existingBill.kitchenNote, orderReq.kitchenNote].filter(Boolean).join(' | '),
              ...updateRecordMetadata(),
            });
          } else {
            const hbMeta = createRecordMetadata();
            heldBillId = hbMeta.id;
            await db.heldBills.add({
              ...hbMeta,
              name: orderReq.tableName,
              tableName: orderReq.tableName,
              cartItems: mappedInvoiceItems,
              customerId: null,
              orderType: 'dine_in',
              kitchenNote: orderReq.kitchenNote || '',
              waiterName: 'QR Self-Order',
              kotStatus: 'sent',
              createdAt: new Date(),
            });
          }
        }

        // 2. If Room Service QR, also post directly to the active Room Folio if room is currently checked-in
        if (orderReq.roomNumber) {
          const openFolio = await db.folios
            .filter(f => !f.deletedAt && f.roomNumber === orderReq.roomNumber && f.status === 'open')
            .first();
          if (openFolio) {
            const subTotal = mappedInvoiceItems.reduce((s, i) => s + i.total, 0);
            const rawSettings = localStorage.getItem('appSettings');
            const settings = rawSettings ? JSON.parse(rawSettings) : { applyTax: false, taxRate: 15 };
            const taxAmount = settings.applyTax ? Number(((subTotal * (settings.taxRate ?? 15)) / 100).toFixed(2)) : 0;
            const totalAmount = Number((subTotal + taxAmount).toFixed(2));
            const summary = mappedInvoiceItems.map(i => `${i.quantity}x ${i.name}`).join(', ');

            const updatedCharges = [
              ...(openFolio.charges || []),
              {
                id: `qr-${Date.now()}`,
                date: new Date(),
                category: 'room_service' as const,
                description: `QR Room Service (${kotNumber}): ${summary}`,
                amount: subTotal,
                taxAmount,
                totalAmount,
                postedBy: 'Guest QR Self-Order',
              },
            ];
            const totalCharges = Number(updatedCharges.reduce((s, c) => s + c.totalAmount, 0).toFixed(2));
            const totalTax = Number(updatedCharges.reduce((s, c) => s + c.taxAmount, 0).toFixed(2));
            const balance = Number((totalCharges - openFolio.totalPayments).toFixed(2));

            await db.folios.update(openFolio.id, {
              charges: updatedCharges,
              totalCharges,
              totalTax,
              balance,
              ...updateRecordMetadata(),
            });
          }
        }

        // 3. Create live KOT ticket for Kitchen Display System (KDS)
        const kotMeta = createRecordMetadata();
        await db.kots.add({
          ...kotMeta,
          kotNumber,
          tableName: orderReq.tableName,
          roomNumber: orderReq.roomNumber,
          heldBillId,
          orderType: isRoomService ? 'room_service' : 'dine_in',
          waiterName: orderReq.guestName ? `Guest: ${orderReq.guestName}` : 'QR Self-Order',
          kitchenNote: orderReq.kitchenNote,
          status: 'queued',
          createdAt: new Date(),
          items: mappedInvoiceItems.map(it => ({
            itemId: it.itemId,
            name: it.name,
            arabicName: it.arabicName,
            quantity: it.quantity,
            selectedVariant: it.selectedVariant,
            selectedModifiers: it.selectedModifiers,
            itemNote: it.itemNote,
            station: (it.kitchenStation || 'kitchen') as any,
            status: 'queued',
          })),
        });

        // 4. Create POS Notification Alert
        await db.notifications.add({
          ...createRecordMetadata(),
          title: `New QR Self-Order: ${targetLabel}`,
          message: `${kotNumber} (${mappedInvoiceItems.length} items) received from ${targetLabel}`,
          type: 'info',
          date: new Date(),
          read: false,
          referenceId: kotMeta.id,
          referenceType: 'kot',
        });

        window.electron!.sync.sendGuestOrderResponse?.(reqId, {
          ok: true,
          kotNumber,
          targetLabel,
        });
      } catch (e: any) {
        window.electron!.sync.sendGuestOrderResponse?.(reqId, undefined, e.message);
      }
    });
    if (typeof unsubGuestOrder === 'function') this._masterUnsubs.push(unsubGuestOrder);

    // Mobile / Tablet LAN ZATCA Phase 2 Delegation Listener
    const unsubZatca = window.electron.sync.onZatcaRequest?.(async (payload: { reqId: string; payload: { action?: string; invoice?: any } }) => {
      const { reqId, payload: reqData } = payload;
      try {
        if (reqData?.action === 'status') {
          const cfg = window.electron?.zatca?.getConfig ? await window.electron.zatca.getConfig() : null;
          window.electron!.sync.sendZatcaResponse?.(reqId, {
            status: cfg?.status || 'NOT_ONBOARDED',
            environment: cfg?.environment || 'PRODUCTION',
          });
          return;
        }
        if (reqData?.action === 'issue' && reqData.invoice) {
          const revived = reviveDates(reqData.invoice);
          if (revived?.id) {
            const existing = await db.invoices.get(revived.id);
            if (!existing) {
              await db.invoices.put(revived);
            }
          }
          const { signAndReportZatcaDocument } = await import('./zatcaXml');
          const outcome = await signAndReportZatcaDocument(revived);
          window.electron!.sync.sendZatcaResponse?.(reqId, outcome);
          return;
        }
        window.electron!.sync.sendZatcaResponse?.(reqId, undefined, 'Unsupported ZATCA delegation action');
      } catch (e: any) {
        window.electron!.sync.sendZatcaResponse?.(reqId, undefined, e?.message || 'ZATCA delegation failed');
      }
    });
    if (typeof unsubZatca === 'function') this._masterUnsubs.push(unsubZatca);
  }

  // ---------------------------------------------------------
  // CLIENT MODE (Runs in Browser / Mobile)
  // ---------------------------------------------------------
  static startClientSync(intervalMs: number = 5000) {
    if (window.electron) return;
    if (this.syncInterval) clearInterval(this.syncInterval);

    console.log(`[SyncEngine] Starting Client Mode Background Sync every ${intervalMs}ms`);
    this.syncInterval = setInterval(() => this.performClientSync(), intervalMs);
    setTimeout(() => this.performClientSync(), 1000);
  }

  static stopClientSync() {
    if (this.syncInterval) {
      clearInterval(this.syncInterval);
      this.syncInterval = null;
    }
  }

  private static syncQueued = false;

  static async syncNow(): Promise<void> {
    if (window.electron) return;
    if (this.isSyncing) {
      // A sync is running; run one more right after it so new orders go out fast.
      this.syncQueued = true;
      return;
    }
    await this.performClientSync();
  }

  private static async performClientSync() {
    if (!this.hostUrl) return;
    if (this.isSyncing) {
      this.syncQueued = true;
      return;
    }
    this.isSyncing = true;

    try {
      const lastSync = localStorage.getItem('lastSyncTime') || new Date(0).toISOString();
      const currentSyncTime = new Date().toISOString();

      const pullRes = await fetch(`${this.hostUrl}/api/sync/pull`, {
        method: 'POST',
        headers: this.authHeaders(),
        body: JSON.stringify({ lastSync }),
        signal: AbortSignal.timeout(15000),
      });
      await this.checkAuth(pullRes);
      if (!pullRes.ok) throw new Error('Pull failed');
      const pullServerDate = pullRes.headers.get('date');
      const incomingChanges = await pullRes.json();

      if (Object.keys(incomingChanges).some(k => Array.isArray(incomingChanges[k]) ? incomingChanges[k].length > 0 : Boolean(incomingChanges[k]))) {
        await this.importChanges(incomingChanges);
      }

      const lastPush = localStorage.getItem('lastPushTime') || new Date(0).toISOString();
      const outgoingChanges = await this.exportModifiedSince(new Date(lastPush));

      let hasChanges = false;
      for (const table of this.getSyncableTables()) {
        if (Array.isArray(outgoingChanges[table]) && outgoingChanges[table].length > 0) {
          hasChanges = true;
        }
      }

      let pushServerTime: string | null = null;
      if (hasChanges) {
        const pushRes = await fetch(`${this.hostUrl}/api/sync/push`, {
          method: 'POST',
          headers: this.authHeaders(),
          body: JSON.stringify({ changes: outgoingChanges }),
          signal: AbortSignal.timeout(15000),
        });
        await this.checkAuth(pushRes);
        if (!pushRes.ok) throw new Error('Push failed');
        const pushData = await pushRes.json().catch(() => null);
        if (pushData && typeof pushData.timestamp === 'string') pushServerTime = pushData.timestamp;
      }

      // Use the PC clock for the pull cursor, so a phone clock that is ahead or behind
      // cannot hide new PC records (for example a new invoice with a token).
      // Step back 5 seconds to overlap the pull window; duplicates are ignored on import.
      const pcTime = pushServerTime
        ? new Date(pushServerTime)
        : pullServerDate ? new Date(pullServerDate) : null;
      const nextPullCursor = pcTime && !isNaN(pcTime.getTime())
        ? new Date(pcTime.getTime() - 5000).toISOString()
        : currentSyncTime;
      localStorage.setItem('lastSyncTime', nextPullCursor);
      // Push cursor uses this device's own record times, so it stays on the device clock.
      localStorage.setItem('lastPushTime', currentSyncTime);
      this.setAuthError(null);
      this.setStatus('connected');
    } catch (e) {
      if (e instanceof SyncAuthFailure) {
        this.setAuthError(e.kind);
        // Stop hammering the host until the user enters a valid token.
        this.stopClientSync();
      }
      console.error('[SyncEngine] Sync Error:', e);
      this.setStatus('disconnected');
    } finally {
      this.isSyncing = false;
      if (this.syncQueued) {
        this.syncQueued = false;
        setTimeout(() => { void this.performClientSync(); }, 0);
      }
    }
  }

  // ---------------------------------------------------------
  // CORE DB HELPERS
  // ---------------------------------------------------------

  private static getSyncableTables() {
    return [
      'items', 'customers', 'invoices', 'expenses', 'purchases',
      'suppliers', 'customerPayments', 'purchasePayments',
      'cashEntries', 'cashParties', 'categories', 'heldBills',
      'kots', 'recipes', 'stockMovements', 'roomTypes', 'rooms',
      'reservations', 'folios', 'housekeepingTasks', 'accounts',
      'journalEntries', 'employees', 'attendance', 'payrolls', 'quickPaySales'
    ];
  }

  static async exportModifiedSince(date: Date): Promise<any> {
    const changes: any = {};
    const tables = this.getSyncableTables();

    await db.transaction('r', tables.map(t => (db as any)[t]), async () => {
      for (const tableName of tables) {
        const table = (db as any)[tableName];
        const records = await table.filter((r: SyncEntity) => new Date(r.updatedAt) > date).toArray();
        changes[tableName] = records;
      }
    });

    // Also include configured restaurant tables and display settings from the
    // Master PC so devices see the same floor plan, menu currency/tax and format.
    if (typeof window !== 'undefined' && window.electron) {
      try {
        const rawSettings = localStorage.getItem('appSettings');
        if (rawSettings) {
          const parsed = JSON.parse(rawSettings);
          if (Array.isArray(parsed.tables)) {
            changes._appTables = parsed.tables;
          }
          const shared: any = {};
          const keys = ['currency', 'decimals', 'dateFormat', 'cafeMode', 'applyTax', 'taxRate', 'taxName', 'enableKds', 'enableHotelPms', 'enableQuickPay'];
          for (const key of keys) {
            if (parsed[key] !== undefined) shared[key] = parsed[key];
          }
          if (Array.isArray(parsed.tables)) shared.tables = parsed.tables;
          if (Object.keys(shared).length > 0) changes._appSettings = shared;
        }
        // Printed logo size and font: the PC prints the receipts, so devices use its choice.
        const rawPrinterConfig = localStorage.getItem('printerConfig');
        if (rawPrinterConfig) {
          const printerCfg = JSON.parse(rawPrinterConfig);
          if (printerCfg?.branding && typeof printerCfg.branding === 'object') {
            changes._printBranding = printerCfg.branding;
          }
        }
      } catch {
        // Ignore malformed localStorage
      }
    }

    return changes;
  }

  /**
   * One-time repair: convert date strings left by older sync imports back to Date objects.
   * Without this, IndexedDB date-range queries (reports) find no synced records.
   */
  static async repairSyncedDates(): Promise<number> {
    const flag = 'syncDatesRepaired_v1';
    if (localStorage.getItem(flag)) return 0;
    let fixed = 0;
    const tables = this.getSyncableTables();
    try {
      await db.transaction('rw', tables.map(t => (db as any)[t]), async () => {
        for (const tableName of tables) {
          const table = (db as any)[tableName];
          const records = await table.toArray();
          const updates: any[] = [];
          for (const rec of records) {
            if (containsStringDate(rec)) updates.push(reviveDates(rec));
          }
          if (updates.length > 0) {
            await table.bulkPut(updates);
            fixed += updates.length;
          }
        }
      });
      localStorage.setItem(flag, '1');
    } catch (e) {
      console.error('[SyncEngine] Date repair failed:', e);
    }
    return fixed;
  }

  static async importChanges(changes: any): Promise<void> {
    // Display settings from the Master PC (tables, currency, tax, cafe mode).
    if (typeof window !== 'undefined' && !window.electron && changes?._appSettings && typeof changes._appSettings === 'object') {
      try {
        const incoming = changes._appSettings;
        const rawSettings = localStorage.getItem('appSettings');
        const parsed = rawSettings ? JSON.parse(rawSettings) : {};
        let changed = false;
        const keys = ['currency', 'decimals', 'dateFormat', 'cafeMode', 'applyTax', 'taxRate', 'taxName', 'enableKds', 'enableHotelPms', 'enableQuickPay', 'tables'];
        for (const key of keys) {
          if (incoming[key] === undefined) continue;
          if (JSON.stringify(parsed[key]) !== JSON.stringify(incoming[key])) {
            parsed[key] = incoming[key];
            changed = true;
          }
        }
        if (changed) {
          localStorage.setItem('appSettings', JSON.stringify(parsed));
          window.dispatchEvent(new CustomEvent('appSettings:synced', { detail: parsed }));
          if (Array.isArray(incoming.tables)) {
            window.dispatchEvent(new CustomEvent('appSettings:tables-synced', { detail: incoming.tables }));
          }
        }
      } catch {
        // Ignore settings sync error
      }
    }

    // Printed logo size and font chosen on the Master PC (devices do not print).
    if (typeof window !== 'undefined' && !window.electron && changes?._printBranding && typeof changes._printBranding === 'object') {
      try {
        const rawPrinter = localStorage.getItem('printerConfig');
        const parsedPrinter = rawPrinter ? JSON.parse(rawPrinter) : {};
        if (JSON.stringify(parsedPrinter.branding) !== JSON.stringify(changes._printBranding)) {
          parsedPrinter.branding = changes._printBranding;
          localStorage.setItem('printerConfig', JSON.stringify(parsedPrinter));
          window.dispatchEvent(new CustomEvent('printerConfig:branding-synced', { detail: changes._printBranding }));
        }
      } catch {
        // Ignore branding sync error
      }
    }

    if (typeof window !== 'undefined' && !window.electron && Array.isArray(changes?._appTables)) {
      try {
        const rawSettings = localStorage.getItem('appSettings');
        const parsed = rawSettings ? JSON.parse(rawSettings) : {};
        const currentTablesJson = JSON.stringify(parsed.tables || []);
        const incomingTablesJson = JSON.stringify(changes._appTables);
        if (currentTablesJson !== incomingTablesJson) {
          parsed.tables = changes._appTables;
          localStorage.setItem('appSettings', JSON.stringify(parsed));
          window.dispatchEvent(new CustomEvent('appSettings:tables-synced', { detail: changes._appTables }));
        }
      } catch {
        // Ignore settings sync error
      }
    }

    const tables = Object.keys(changes).filter(t => this.getSyncableTables().includes(t));
    if (tables.length === 0) return;

    const deviceOrdersToProcess: Array<{ bill: HeldBill; previous?: HeldBill }> = [];
    const deviceInvoicesToProcess: Array<{ invoice: any; previous?: any }> = [];
    let menuUpdated = false;

    await db.transaction('rw', tables.map(t => (db as any)[t]), async () => {
      for (const tableName of tables) {
        const records: SyncEntity[] = changes[tableName];
        if (!records || records.length === 0) continue;

        const table = (db as any)[tableName];
        const existingRecords = await table.where('id').anyOf(records.map(r => r.id)).toArray();
        const existingMap = new Map(existingRecords.map((r: any) => [r.id, r]));

        const toPut = [];
        const newInvoicesToPrint: any[] = [];

        for (const rawRecord of records) {
          const record = reviveDates(rawRecord);
          const existing = existingMap.get(record.id) as SyncEntity | undefined;

          if (tableName === 'quickPaySales' && existing) {
            const exQp = existing as any;
            const inQp = record as any;
            const exIssued = exQp.status !== 'draft' || Boolean(exQp.issuedAt);
            const exFinalZatca = exQp.zatcaStatus === 'REPORTED' || exQp.zatcaStatus === 'CLEARED';
            const inFinalZatca = inQp.zatcaStatus === 'REPORTED' || inQp.zatcaStatus === 'CLEARED';

            if (exIssued) {
              // Never overwrite issued Quick Pay financial figures, invoice number, or delete an issued record.
              // Only merge monotonic state progressions (e.g. status -> credited, or ZATCA -> REPORTED/CLEARED).
              if (new Date(record.updatedAt) > new Date(existing.updatedAt) || (!exFinalZatca && inFinalZatca)) {
                toPut.push({
                  ...exQp,
                  status: inQp.status === 'credited' ? 'credited' : exQp.status,
                  zatcaStatus: exFinalZatca ? exQp.zatcaStatus : inQp.zatcaStatus,
                  zatcaXml: exFinalZatca ? exQp.zatcaXml : (inQp.zatcaXml || exQp.zatcaXml),
                  zatcaHash: exFinalZatca ? exQp.zatcaHash : (inQp.zatcaHash || exQp.zatcaHash),
                  zatcaIcv: exQp.zatcaIcv ?? inQp.zatcaIcv,
                  zatcaPih: exQp.zatcaPih ?? inQp.zatcaPih,
                  zatcaQrBase64: exFinalZatca ? exQp.zatcaQrBase64 : (inQp.zatcaQrBase64 || exQp.zatcaQrBase64),
                  zatcaWarnings: inQp.zatcaWarnings ?? exQp.zatcaWarnings,
                  zatcaError: exFinalZatca ? undefined : inQp.zatcaError,
                  submissionHistory: Array.isArray(inQp.submissionHistory) && inQp.submissionHistory.length >= (exQp.submissionHistory?.length || 0)
                    ? inQp.submissionHistory
                    : exQp.submissionHistory,
                  updatedAt: new Date(Math.max(new Date(record.updatedAt).getTime(), new Date(existing.updatedAt).getTime())),
                });
              }
              continue;
            }
          }

          if (!existing || new Date(record.updatedAt) > new Date(existing.updatedAt)) {
            toPut.push(record);

            if (window.electron && !record.deletedAt) {
              const rec = record as any;
              if (tableName === 'invoices') {
                // Phone/tablet invoices: number + print on the PC after sync.
                deviceInvoicesToProcess.push({ invoice: rec, previous: existing as any });
              }
              if (!existing && tableName === 'invoices' && rec.items && rec.items.length > 0 && !rec.createdOnDevice) {
                newInvoicesToPrint.push(rec);
              } else if (!existing && tableName === 'heldBills' && rec.cartItems && rec.cartItems.length > 0 && rec.orderSource !== 'device' && rec.kotStatus !== 'sent') {
                // Only print a new order that has not reached the kitchen yet.
                newInvoicesToPrint.push({
                  ...rec,
                  invoiceNumber: `TABLE: ${rec.name}`,
                  items: rec.cartItems,
                  notes: rec.kitchenNote
                });
              }
            }
          }
        }

        if (toPut.length > 0) {
          await table.bulkPut(toPut);

          if (typeof window !== 'undefined' && !window.electron && (tableName === 'items' || tableName === 'categories')) {
            menuUpdated = true;
          }

          if (typeof window !== 'undefined' && window.electron && tableName === 'heldBills') {
            for (const rec of toPut) {
              const bill = rec as any as HeldBill;
              if (bill.orderSource !== 'device') continue;
              // A deleted bill from a device cancels its unpaid invoice on the PC.
              if (bill.deletedAt || bill.kotStatus === 'sent') {
                deviceOrdersToProcess.push({ bill, previous: existingMap.get(bill.id) as any });
              }
            }
          }

          if (newInvoicesToPrint.length > 0) {
            setTimeout(async () => {
              try {
                const { generateKitchenTicketPDF } = await import('./invoiceGenerator');
                for (const inv of newInvoicesToPrint) {
                  console.log('[SyncEngine] Triggering Kitchen Print for incoming remote order:', inv.id);
                  await generateKitchenTicketPDF(inv as any);
                }
              } catch (e) {
                console.error('[SyncEngine] Remote Kitchen Print Failed', e);
              }
            }, 100);
          }
        }
      }
    });

    // Client device: tell open screens that the PC menu changed.
    if (menuUpdated) {
      this.notifyMenuUpdated();
    }

    // PC master: create the invoice + token for waiter device orders and print the kitchen ticket.
    if (typeof window !== 'undefined' && window.electron && deviceOrdersToProcess.length > 0) {
      setTimeout(async () => {
        try {
          const { generateKitchenTicketPDF } = await import('./invoiceGenerator');
          for (const { bill, previous } of deviceOrdersToProcess) {
            const result = await processIncomingDeviceOrder(bill, previous);
            if (!result) continue;
            if (result.itemsToPrint.length > 0) {
              await generateKitchenTicketPDF({ ...result.invoice, items: result.itemsToPrint });
            }
          }
        } catch (e) {
          console.error('[SyncEngine] Device order processing failed', e);
        }
      }, 100);
    }

    // PC master: number and print invoices that a phone/tablet saved and sent.
    if (typeof window !== 'undefined' && window.electron && deviceInvoicesToProcess.length > 0) {
      SyncEngine.queueDeviceInvoices(deviceInvoicesToProcess);
    }
  }

  // One at a time, so two device invoices never get the same number or print twice.
  private static deviceInvoiceQueue: Promise<void> = Promise.resolve();

  private static queueDeviceInvoices(items: Array<{ invoice: any; previous?: any }>) {
    SyncEngine.deviceInvoiceQueue = SyncEngine.deviceInvoiceQueue
      .then(async () => {
        for (const { invoice, previous } of items) {
          try {
            await processIncomingDeviceInvoice(invoice, previous);
          } catch (e) {
            console.error('[SyncEngine] Device invoice processing failed', e);
          }
        }
      })
      .catch(() => {});
    return SyncEngine.deviceInvoiceQueue;
  }
}
