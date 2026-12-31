import express from 'express';
import cors from 'cors';
import path from 'path';
import os from 'os';
import fs from 'fs';
import { Server } from 'http';
import { BrowserWindow, ipcMain, app } from 'electron';
import { randomUUID } from 'crypto';
import { SYNC_TOKEN_HEADER, generateSyncToken, loadOrCreateSyncToken, saveSyncToken, verifySyncToken } from './syncAuth';

interface DeviceActivity {
  id: string;
  time: string;
  type: 'pull' | 'push' | 'auth_error' | 'error';
  summary: string;
  tables?: Record<string, number>;
  records?: number;
  invoiceCount?: number;
  salesTotal?: number;
  durationMs?: number;
}

interface DeviceRecord {
  id: string;
  name: string;
  platform: string;
  ip: string;
  userAgent: string;
  firstSeen: string;
  lastSeen: string;
  pullCount: number;
  pushCount: number;
  recordsPulled: number;
  recordsPushed: number;
  invoiceCount: number;
  salesTotal: number;
  invoiceSales?: Record<string, number>;
  activities: DeviceActivity[];
}

/** Count records in a sync payload, grouped by table. Keys starting with "_" (settings) are not records. */
function summarizeChanges(changes: any): { tables: Record<string, number>; records: number } {
  const tables: Record<string, number> = {};
  let records = 0;
  if (changes && typeof changes === 'object') {
    for (const [key, value] of Object.entries(changes)) {
      if (key.startsWith('_')) continue;
      if (!Array.isArray(value) || value.length === 0) continue;
      tables[key] = value.length;
      records += value.length;
    }
  }
  return { tables, records };
}

function describeTables(tables: Record<string, number>): string {
  const parts = Object.entries(tables).map(([name, count]) => `${name} (${count})`);
  if (parts.length === 0) return 'no records';
  const shown = parts.slice(0, 6).join(', ');
  return parts.length > 6 ? `${shown}, +${parts.length - 6} more` : shown;
}

export class SyncServer {
  private app: express.Express;
  private server: Server | null = null;
  private mainWindow: BrowserWindow | null = null;
  private bonjourService: any = null;
  // Persistent pairing token (stored in userData/sync-token.json). Required on pull/push.
  private pairingToken: string | null = null;
  private pendingRequests: Map<string, { resolve: (value: any) => void; reject: (reason?: any) => void }> = new Map();
  // Connected device registry (stored in userData/connected-devices.json)
  private devices: Record<string, DeviceRecord> = {};
  private devicesLoaded = false;
  private devicesFile = '';

  constructor() {
    this.app = express();
    this.app.use(cors());
    // Size limits are per route: sync payloads need room, public guest posts do not.
    this.app.use('/api/sync', express.json({ limit: '50mb' }));
    this.app.use('/api/zatca', express.json({ limit: '10mb' }));

    // Let the PC React UI query / regenerate the pairing token & LAN IP
    ipcMain.handle('sync:get-pin', () => this.getToken());
    ipcMain.handle('sync:get-lan-ip', () => this.getLocalLanIp());
    ipcMain.handle('sync:regenerate-token', () => {
      this.pairingToken = saveSyncToken(app.getPath('userData'), generateSyncToken());
      return this.pairingToken;
    });
    ipcMain.handle('sync:get-devices', () => this.getDevicesSnapshot());

    // Auth guard for data endpoints. Token comes from the X-Sync-Token header;
    // legacy clients that send it as body.pin are still accepted.
    const requireToken: express.RequestHandler = (req, res, next) => {
      const presented = req.get(SYNC_TOKEN_HEADER) ?? req.body?.pin;
      if (!presented) {
        this.trackRequest(req, {
          type: 'auth_error',
          summary: 'Connection rejected: pairing token required',
        });
        return res.status(401).json({ error: 'Pairing token required', code: 'SYNC_TOKEN_REQUIRED' });
      }
      if (!verifySyncToken(presented, this.getToken())) {
        this.trackRequest(req, {
          type: 'auth_error',
          summary: 'Connection rejected: invalid pairing token',
        });
        return res.status(401).json({ error: 'Invalid pairing token', code: 'SYNC_TOKEN_INVALID' });
      }
      next();
    };

    // Listen for renderer responses
    ipcMain.on('sync:pull:response', (event, { reqId, data, error }) => {
      const p = this.pendingRequests.get(reqId);
      if (p) {
        if (error) p.reject(new Error(error));
        else p.resolve(data);
        this.pendingRequests.delete(reqId);
      }
    });

    ipcMain.on('sync:push:response', (event, { reqId, data, error }) => {
      const p = this.pendingRequests.get(reqId);
      if (p) {
        if (error) p.reject(new Error(error));
        else p.resolve(data);
        this.pendingRequests.delete(reqId);
      }
    });

    ipcMain.on('sync:guest:menu:response', (event, { reqId, data, error }) => {
      const p = this.pendingRequests.get(reqId);
      if (p) {
        if (error) p.reject(new Error(error));
        else p.resolve(data);
        this.pendingRequests.delete(reqId);
      }
    });

    ipcMain.on('sync:guest:order:response', (event, { reqId, data, error }) => {
      const p = this.pendingRequests.get(reqId);
      if (p) {
        if (error) p.reject(new Error(error));
        else p.resolve(data);
        this.pendingRequests.delete(reqId);
      }
    });

    ipcMain.on('sync:zatca:response', (event, { reqId, data, error }) => {
      const p = this.pendingRequests.get(reqId);
      if (p) {
        if (error) p.reject(new Error(error));
        else p.resolve(data);
        this.pendingRequests.delete(reqId);
      }
    });

    // Mobile / Tablet Capacitor terminals delegate ZATCA Phase 2 signing & submission here
    this.app.post('/api/zatca/issue', requireToken, async (req, res) => {
      try {
        const data = await this.askRenderer('sync:zatca:request', {
          action: 'issue',
          invoice: req.body?.invoice,
        });
        res.json(data);
      } catch (e: any) {
        res.status(500).json({ error: e.message });
      }
    });

    this.app.post('/api/zatca/status', requireToken, async (_req, res) => {
      try {
        const data = await this.askRenderer('sync:zatca:request', { action: 'status' });
        res.json(data);
      } catch (e: any) {
        res.status(500).json({ error: e.message });
      }
    });

    // Public Guest Self-Ordering Endpoints (No Pairing PIN required — Scoped strictly to Menu Read & Guest KOT Creation)
    this.app.get('/api/guest/menu', async (req, res) => {
      try {
        const data = await this.askRenderer('sync:guest:menu:request', {
          table: req.query.table || '',
          room: req.query.room || '',
        });
        res.json(data);
      } catch (e: any) {
        res.status(500).json({ error: e.message });
      }
    });

    this.app.post('/api/guest/order', express.json({ limit: '100kb' }), async (req, res) => {
      try {
        const data = await this.askRenderer('sync:guest:order:request', req.body);
        res.json(data);
      } catch (e: any) {
        res.status(500).json({ error: e.message });
      }
    });

    // Tablets will hit this to fetch records updated after `lastSync`
    this.app.post('/api/sync/pull', requireToken, async (req, res) => {
      const startedAt = Date.now();
      try {
        const data = await this.askRenderer('sync:pull:request', req.body);
        const summary = summarizeChanges(data);
        const device = this.touchDevice(req);
        // Keep a heartbeat entry (at most one per minute) so the PC shows recent activity.
        const lastActivityAt = device.activities[0]?.time
          ? new Date(device.activities[0].time).getTime()
          : 0;
        const logHeartbeat = summary.records === 0 && Date.now() - lastActivityAt > 60000;
        this.trackRequest(req, {
          type: 'pull',
          summary: summary.records > 0
            ? `Received ${summary.records} record(s): ${describeTables(summary.tables)}`
            : logHeartbeat
            ? 'Device connected — synced with PC (no new records)'
            : undefined,
          tables: summary.records > 0 ? summary.tables : undefined,
          records: summary.records,
          durationMs: Date.now() - startedAt,
          increments: { pullCount: 1, recordsPulled: summary.records },
        });
        res.json(data);
      } catch (e: any) {
        this.trackRequest(req, {
          type: 'error',
          summary: `Pull failed: ${e.message}`,
          durationMs: Date.now() - startedAt,
          increments: { pullCount: 1 },
        });
        res.status(500).json({ error: e.message });
      }
    });

    // Tablets will hit this to push their local offline records
    this.app.post('/api/sync/push', requireToken, async (req, res) => {
      const startedAt = Date.now();
      try {
        const changes = req.body?.changes;
        const data = await this.askRenderer('sync:push:request', req.body);
        const summary = summarizeChanges(changes);
        const device = this.touchDevice(req);
        const { invoiceCount, salesTotal } = this.countPushedInvoices(device, changes);
        const parts: string[] = [];
        if (summary.records > 0) parts.push(`Sent ${summary.records} record(s): ${describeTables(summary.tables)}`);
        const pushedHeldBills = Array.isArray(changes?.heldBills) ? changes.heldBills : [];
        const pushedBills = pushedHeldBills.filter((b: any) => b && !b.deletedAt && Array.isArray(b.cartItems) && b.cartItems.length > 0);
        const pushedDeletedBills = pushedHeldBills.filter((b: any) => b && b.deletedAt);
        const orderText = pushedBills.slice(0, 3).map((b: any) => {
          const qty = b.cartItems.reduce((s: number, it: any) => s + (Number(it.quantity) || 0), 0);
          const label = b.tableName || b.name || 'Order';
          return `${label} (${qty} item${qty === 1 ? '' : 's'})`;
        }).join(', ');
        if (orderText) parts.push(`Order: ${orderText}`);
        if (pushedDeletedBills.length > 0) parts.push(`${pushedDeletedBills.length} order(s) removed`);
        if (invoiceCount > 0) parts.push(`${invoiceCount} sale(s) total ${salesTotal.toFixed(2)}`);
        if (parts.length === 0) parts.push('Pushed changes (no records)');
        this.trackRequest(req, {
          type: 'push',
          summary: parts.join(' · '),
          tables: summary.records > 0 ? summary.tables : undefined,
          records: summary.records,
          invoiceCount,
          salesTotal,
          durationMs: Date.now() - startedAt,
          increments: { pushCount: 1, recordsPushed: summary.records },
        });
        res.json(data);
      } catch (e: any) {
        this.trackRequest(req, {
          type: 'error',
          summary: `Push failed: ${e.message}`,
          durationMs: Date.now() - startedAt,
          increments: { pushCount: 1 },
        });
        res.status(500).json({ error: e.message });
      }
    });

    this.app.get('/api/sync/ping', (req, res) => {
      res.json({ ok: true, timestamp: Date.now(), authRequired: true });
    });

    // Serve static files from the Vite build so tablets can load the app natively over LAN
    // app.getAppPath() points to the root directory where resources are unpacked.
    // We assume dist is a sibling to dist-electron.
    const distPath = path.join(app.getAppPath(), 'dist');
    this.app.use(express.static(distPath));
    
    // Fallback for React Router (Single Page Application)
    this.app.use((req, res, next) => {
        if (req.method === 'GET' && !req.url.startsWith('/api')) {
            res.sendFile(path.join(distPath, 'index.html'));
        } else {
            next();
        }
    });
  }

  // ---------------------------------------------------------
  // CONNECTED DEVICE TRACKING
  // ---------------------------------------------------------
  private ensureDevicesLoaded() {
    if (this.devicesLoaded) return;
    this.devicesLoaded = true;
    try {
      this.devicesFile = path.join(app.getPath('userData'), 'connected-devices.json');
      if (fs.existsSync(this.devicesFile)) {
        const parsed = JSON.parse(fs.readFileSync(this.devicesFile, 'utf8'));
        if (parsed && typeof parsed === 'object') {
          for (const d of Object.values(parsed) as any[]) {
            if (d && d.id) {
              this.devices[d.id] = {
                ...d,
                activities: Array.isArray(d.activities) ? d.activities : [],
                invoiceSales: d.invoiceSales && typeof d.invoiceSales === 'object' ? d.invoiceSales : {},
              };
            }
          }
        }
      }
    } catch (e) {
      console.error('[SyncServer] Failed to load connected devices', e);
    }
  }

  private saveDevices() {
    try {
      if (!this.devicesFile) this.ensureDevicesLoaded();
      if (this.devicesFile) {
        fs.writeFileSync(this.devicesFile, JSON.stringify(this.devices));
      }
    } catch (e) {
      console.error('[SyncServer] Failed to save connected devices', e);
    }
  }

  private identifyDevice(req: express.Request) {
    const header = (name: string) => {
      const v = req.headers[name];
      return Array.isArray(v) ? v[0] : (v || '');
    };
    let ip = req.ip || req.socket?.remoteAddress || 'unknown';
    if (ip.startsWith('::ffff:')) ip = ip.slice(7);
    if (ip === '::1') ip = '127.0.0.1';
    const userAgent = String(header('user-agent') || '');
    const platform = (String(header('x-device-platform') || '').trim().slice(0, 40)) || 'unknown';
    const rawName = String(header('x-device-name') || '');
    let name = rawName;
    try { name = decodeURIComponent(rawName); } catch { /* keep raw */ }
    name = name.trim().slice(0, 80);
    let id = String(header('x-device-id') || '').trim().slice(0, 120);
    if (!id) id = `unknown-${ip}`;
    if (!name) {
      const label = platform !== 'unknown'
        ? platform.charAt(0).toUpperCase() + platform.slice(1)
        : 'LAN';
      name = /Android|iPhone|iPad|Mobile/i.test(userAgent) ? `${label} Device` : `${label} Client`;
    }
    return { id, name, platform, ip, userAgent };
  }

  private touchDevice(req: express.Request): DeviceRecord {
    this.ensureDevicesLoaded();
    const info = this.identifyDevice(req);
    const now = new Date().toISOString();
    let device = this.devices[info.id];
    if (!device) {
      device = {
        id: info.id,
        name: info.name,
        platform: info.platform,
        ip: info.ip,
        userAgent: info.userAgent,
        firstSeen: now,
        lastSeen: now,
        pullCount: 0,
        pushCount: 0,
        recordsPulled: 0,
        recordsPushed: 0,
        invoiceCount: 0,
        salesTotal: 0,
        invoiceSales: {},
        activities: [],
      };
      this.devices[info.id] = device;
    } else {
      if (info.name) device.name = info.name;
      if (info.platform) device.platform = info.platform;
      device.ip = info.ip;
      if (info.userAgent) device.userAgent = info.userAgent;
    }
    device.lastSeen = now;
    return device;
  }

  private countPushedInvoices(device: DeviceRecord, changes: any): { invoiceCount: number; salesTotal: number } {
    const invoices = Array.isArray(changes?.invoices) ? changes.invoices : [];
    if (!device.invoiceSales) device.invoiceSales = {};
    let invoiceCount = 0;
    let salesTotal = 0;
    for (const inv of invoices) {
      if (!inv || !inv.id) continue;
      const isSale = !inv.deletedAt && inv.type !== 'order' && inv.type !== 'return';
      const prev = Number(device.invoiceSales[inv.id]) || 0;
      const next = isSale ? Number(inv.grandTotal ?? 0) || 0 : 0;
      if (next !== prev) salesTotal += next - prev;
      if (isSale && prev === 0) invoiceCount += 1;
      device.invoiceSales[inv.id] = next;
    }
    return {
      invoiceCount,
      salesTotal: Math.round(salesTotal * 100) / 100,
    };
  }

  private trackRequest(
    req: express.Request,
    opts: {
      type: DeviceActivity['type'];
      summary?: string;
      tables?: Record<string, number>;
      records?: number;
      invoiceCount?: number;
      salesTotal?: number;
      durationMs?: number;
      increments?: Partial<Pick<DeviceRecord, 'pullCount' | 'pushCount' | 'recordsPulled' | 'recordsPushed'>>;
    },
  ) {
    const device = this.touchDevice(req);
    const inc = opts.increments || {};
    if (inc.pullCount) device.pullCount += inc.pullCount;
    if (inc.pushCount) device.pushCount += inc.pushCount;
    if (inc.recordsPulled) device.recordsPulled += inc.recordsPulled;
    if (inc.recordsPushed) device.recordsPushed += inc.recordsPushed;
    if (opts.type === 'push') {
      if (opts.invoiceCount) device.invoiceCount += opts.invoiceCount;
      if (opts.salesTotal) device.salesTotal = Number((device.salesTotal + opts.salesTotal).toFixed(2));
    }
    if (opts.summary) {
      device.activities.unshift({
        id: randomUUID(),
        time: new Date().toISOString(),
        type: opts.type,
        summary: opts.summary,
        tables: opts.tables,
        records: opts.records,
        invoiceCount: opts.invoiceCount,
        salesTotal: opts.salesTotal,
        durationMs: opts.durationMs,
      });
      if (device.activities.length > 200) device.activities.length = 200;
    }
    this.saveDevices();
  }

  private getDevicesSnapshot() {
    this.ensureDevicesLoaded();
    const now = Date.now();
    return Object.values(this.devices)
      .map(d => {
        const { invoiceSales, ...rest } = d;
        void invoiceSales;
        return {
          ...rest,
          online: now - new Date(d.lastSeen).getTime() < 30000,
          activities: Array.isArray(d.activities) ? d.activities.slice(0, 200) : [],
        };
      })
      .sort((a, b) => new Date(b.lastSeen).getTime() - new Date(a.lastSeen).getTime());
  }

  private getToken(): string {
    if (!this.pairingToken) this.pairingToken = loadOrCreateSyncToken(app.getPath('userData'));
    return this.pairingToken;
  }

  private getLocalLanIp(): string {
    try {
      const nets = os.networkInterfaces();
      for (const name of Object.keys(nets)) {
        for (const net of nets[name] || []) {
          if (net.family === 'IPv4' && !net.internal) {
            return net.address;
          }
        }
      }
    } catch { /* interface lookup failed, fall back to localhost */ }
    return 'localhost';
  }

  private askRenderer(channel: string, payload: any): Promise<any> {
    return new Promise((resolve, reject) => {
      if (!this.mainWindow || this.mainWindow.isDestroyed()) return reject(new Error('No main window linked to SyncServer'));
      const reqId = randomUUID();
      this.pendingRequests.set(reqId, { resolve, reject });
      this.mainWindow.webContents.send(channel, { reqId, payload });
      // Timeout after 30 seconds
      setTimeout(() => {
        if (this.pendingRequests.has(reqId)) {
          this.pendingRequests.get(reqId)?.reject(new Error('Sync request timed out waiting for Renderer DB'));
          this.pendingRequests.delete(reqId);
        }
      }, 30000);
    });
  }

  start(port: number, window: BrowserWindow) {
    this.mainWindow = window;
    if (this.server) return;
    this.server = this.app.listen(port, '0.0.0.0', () => {
      console.log(`[SyncServer] Running on port ${port}`);
    });
    
    // Start Bonjour broadcast. The pairing token is deliberately NOT advertised:
    // anything in the TXT record is readable by every device on the LAN.
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const Bonjour = require('bonjour-service');
        const bonjour = new Bonjour.Bonjour();
        this.bonjourService = bonjour.publish({
            name: `BillingApp-Host`,
            type: 'billingapp',
            port: port,
            txt: { app: 'billing', version: '2.1', auth: 'token' }
        });
        console.log('[SyncServer] Bonjour broadcast started as _billingapp._tcp');
    } catch(e) {
        console.error('[SyncServer] Bonjour failed to start', e);
    }
  }

  stop() {
    if (this.server) {
      this.server.close();
      this.server = null;
    }
    if (this.bonjourService) {
        this.bonjourService.stop();
    }
  }
}
