import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import 'fake-indexeddb/auto';
import express from 'express';
import http from 'http';

const store = vi.hoisted(() => {
  const map = new Map<string, string>();
  if (typeof globalThis.localStorage === 'undefined') {
    (globalThis as any).localStorage = {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => map.set(k, String(v)),
      removeItem: (k: string) => map.delete(k),
      clear: () => map.clear(),
    };
  }
  return map;
});

import { db, createRecordMetadata } from './db';
import { SyncEngine } from './syncEngine';
import { generateSyncToken, verifySyncToken, SYNC_TOKEN_HEADER } from '../../electron/services/syncAuth';

describe('Device Sync Connection End-to-End', () => {
  let server: http.Server | null = null;
  let baseUrl = '';
  let token = '';
  let pullHandler: ((body: any) => Promise<any>) | null = null;
  let pushHandler: ((body: any) => Promise<any>) | null = null;

  beforeEach(async () => {
    store.clear();
    await db.items.clear();
    await db.heldBills.clear();
    await db.invoices.clear();

    token = generateSyncToken();
    const app = express();
    app.use('/api/sync', express.json({ limit: '5mb' }));

    const requireToken: express.RequestHandler = (req, res, next) => {
      const presented = req.get(SYNC_TOKEN_HEADER) ?? req.body?.pin;
      if (!presented) {
        return res.status(401).json({ error: 'Pairing token required', code: 'SYNC_TOKEN_REQUIRED' });
      }
      if (!verifySyncToken(presented, token)) {
        return res.status(401).json({ error: 'Invalid pairing token', code: 'SYNC_TOKEN_INVALID' });
      }
      next();
    };

    app.get('/api/sync/ping', (_req, res) => {
      res.json({ ok: true, timestamp: Date.now(), authRequired: true });
    });

    app.post('/api/sync/pull', requireToken, async (req, res) => {
      const data = pullHandler ? await pullHandler(req.body) : {};
      res.json(data);
    });

    app.post('/api/sync/push', requireToken, async (req, res) => {
      const data = pushHandler ? await pushHandler(req.body) : { success: true, timestamp: new Date().toISOString() };
      res.json(data);
    });

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server!.address() as any;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    (globalThis as any).window = {
      dispatchEvent: vi.fn(),
    };
  });

  afterEach(async () => {
    SyncEngine.stopClientSync();
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = null;
    }
    pullHandler = null;
    pushHandler = null;
    delete (globalThis as any).window;
  });

  it('pings host and transitions connection status to connected', async () => {
    SyncEngine.setHostUrl(baseUrl, token);
    const res = await SyncEngine.testConnection();
    expect(res.ok).toBe(true);
    expect(res.latencyMs).toBeGreaterThanOrEqual(0);
    expect(SyncEngine.getConnectionStatus()).toBe('connected');
  });

  it('rejects sync with wrong pairing token and sets authError to invalid', async () => {
    SyncEngine.setHostUrl(baseUrl, 'WRONG-TOKEN');
    await SyncEngine.syncNow();
    expect(SyncEngine.getAuthError()).toBe('invalid');
    expect(SyncEngine.getConnectionStatus()).toBe('disconnected');
  });

  it('pulls menu items from PC host, revives Date fields, and pushes local device order', async () => {
    const serverItem = {
      ...createRecordMetadata(),
      name: 'Cappuccino',
      barcode: 'CAP001',
      salePrice: 18,
      purchasePrice: 5,
      taxType: 'inclusive' as const,
      taxRate: 15,
      stock: 50,
      minStock: 5,
    };

    const pushedPayloads: any[] = [];
    pullHandler = async () => ({ items: [serverItem] });
    pushHandler = async (body) => {
      pushedPayloads.push(body.changes);
      return { success: true, timestamp: new Date().toISOString() };
    };

    // Add a local waiter heldBill on the device
    const localBill = {
      ...createRecordMetadata(),
      name: 'Table 4',
      tableName: 'Table 4',
      orderSource: 'device' as const,
      kotStatus: 'sent' as const,
      cartItems: [{ itemId: serverItem.id, name: 'Cappuccino', quantity: 2, price: 18, total: 36 }],
      customerId: null,
      createdAt: new Date(),
    };
    await db.heldBills.add(localBill as any);

    SyncEngine.setHostUrl(baseUrl, token);
    await SyncEngine.syncNow();

    expect(SyncEngine.getConnectionStatus()).toBe('connected');
    expect(SyncEngine.getAuthError()).toBeNull();

    // Verify pulled item was saved locally with Date revived
    const savedItem = await db.items.get(serverItem.id);
    expect(savedItem?.name).toBe('Cappuccino');
    expect(savedItem?.updatedAt).toBeInstanceOf(Date);

    // Verify local heldBill was pushed to the PC host
    expect(pushedPayloads.length).toBeGreaterThan(0);
    const pushedBills = pushedPayloads.flatMap((c) => c.heldBills || []);
    expect(pushedBills.some((b: any) => b.id === localBill.id && b.tableName === 'Table 4')).toBe(true);
  });

  it('does not duplicate master IPC listeners when initMasterListeners is called repeatedly', () => {
    const unsubPull = vi.fn();
    const unsubPush = vi.fn();
    const unsubMenu = vi.fn();
    const unsubOrder = vi.fn();

    (globalThis as any).window = {
      electron: {
        sync: {
          onPullRequest: vi.fn(() => unsubPull),
          onPushRequest: vi.fn(() => unsubPush),
          onGuestMenuRequest: vi.fn(() => unsubMenu),
          onGuestOrderRequest: vi.fn(() => unsubOrder),
          sendPullResponse: vi.fn(),
          sendPushResponse: vi.fn(),
          sendGuestMenuResponse: vi.fn(),
          sendGuestOrderResponse: vi.fn(),
        },
      },
    };

    SyncEngine.initMasterListeners();
    SyncEngine.initMasterListeners();

    // Second call must have unsubscribed the first set of listeners
    expect(unsubPull).toHaveBeenCalledTimes(1);
    expect(unsubPush).toHaveBeenCalledTimes(1);
    expect(unsubMenu).toHaveBeenCalledTimes(1);
    expect(unsubOrder).toHaveBeenCalledTimes(1);
  });
});
