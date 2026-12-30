import { db } from './db';

// Current backup format version — 2.1.0 adds scaleLogs and all business settings
const BACKUP_VERSION = '2.1.0';

// All saved settings that belong to the business (not to one device/session).
// Device keys like syncDeviceId, token and currentUser stay on the device.
const BACKUP_SETTING_KEYS = [
  'businessDetails', 'printerConfig', 'appSettings',
  'zatca_config', 'zatca_enabled', 'reminderSettings', 'businessProfile',
  'whatsapp_config', 'scheduled_report_config', 'syncPin', 'syncHostUrl',
  'currentBranchId', 'autoBackupPath', 'autoBackupEnabled',
] as const;

export interface BackupData {
  items: any[];
  invoices: any[];
  expenses: any[];
  purchases: any[];
  customers: any[];
  suppliers: any[];
  customerPayments: any[];
  users: any[];
  activityLogs: any[];
  notifications: any[];
  cashEntries: any[];
  cashParties: any[];
  purchasePayments: any[];
  categories?: any[];
  spreadsheets?: any[];
  scales?: any[];
  scaleLogs?: any[];
  branches?: any[];
  shifts?: any[];
  heldBills?: any[];
  // ERP v27 tables
  kots?: any[];
  recipes?: any[];
  stockMovements?: any[];
  roomTypes?: any[];
  rooms?: any[];
  reservations?: any[];
  folios?: any[];
  housekeepingTasks?: any[];
  accounts?: any[];
  journalEntries?: any[];
  employees?: any[];
  attendance?: any[];
  payrolls?: any[];
  businessDetails: string | null;
  printerConfig: string | null;
  appSettings?: string | null;
  settings?: Record<string, string | null>;
  timestamp: number;
  version: string;
  schemaVersion?: number;
}

const validateBackupData = (data: unknown): data is BackupData => {
  if (!data || typeof data !== 'object') return false;
  const d = data as Record<string, unknown>;

  const requiredArrayFields = ['items', 'invoices', 'expenses', 'purchases', 'customers', 'suppliers', 'customerPayments', 'users'];
  for (const field of requiredArrayFields) {
    if (!Array.isArray(d[field])) {
      console.error(`Backup validation failed: "${field}" is missing or not an array.`);
      return false;
    }
  }

  if (typeof d['timestamp'] !== 'number' || !isFinite(d['timestamp'] as number)) {
    console.error('Backup validation failed: "timestamp" is invalid.');
    return false;
  }

  return true;
};

export const generateBackupData = async (): Promise<string> => {
  const exportData: BackupData = {
    items: await db.items.toArray(),
    invoices: await db.invoices.toArray(),
    expenses: await db.expenses.toArray(),
    purchases: await db.purchases.toArray(),
    customers: await db.customers.toArray(),
    suppliers: await db.suppliers.toArray(),
    customerPayments: await db.customerPayments.toArray(),
    users: await db.users.toArray(),
    activityLogs: await db.activityLogs.toArray(),
    notifications: await db.notifications.toArray(),
    cashEntries: await db.cashEntries.toArray(),
    cashParties: await db.cashParties.toArray(),
    purchasePayments: await db.purchasePayments.toArray(),
    categories: await db.categories.toArray(),
    spreadsheets: await db.spreadsheets.toArray(),
    scales: await db.scales.toArray(),
    scaleLogs: await db.scaleLogs.toArray(),
    branches: await db.branches.toArray(),
    shifts: await db.shifts.toArray(),
    heldBills: await db.heldBills.toArray(),
    kots: await db.kots.toArray(),
    recipes: await db.recipes.toArray(),
    stockMovements: await db.stockMovements.toArray(),
    roomTypes: await db.roomTypes.toArray(),
    rooms: await db.rooms.toArray(),
    reservations: await db.reservations.toArray(),
    folios: await db.folios.toArray(),
    housekeepingTasks: await db.housekeepingTasks.toArray(),
    accounts: await db.accounts.toArray(),
    journalEntries: await db.journalEntries.toArray(),
    employees: await db.employees.toArray(),
    attendance: await db.attendance.toArray(),
    payrolls: await db.payrolls.toArray(),
    businessDetails: localStorage.getItem('businessDetails'),
    printerConfig: localStorage.getItem('printerConfig'),
    appSettings: localStorage.getItem('appSettings'),
    settings: BACKUP_SETTING_KEYS.reduce((acc, key) => {
      acc[key] = localStorage.getItem(key);
      return acc;
    }, {} as Record<string, string | null>),
    timestamp: Date.now(),
    version: BACKUP_VERSION,
    schemaVersion: 28,
  };
  return JSON.stringify(exportData, null, 2);
};

export const restoreBackupData = async (jsonContent: string) => {
  let data: unknown;
  try {
    data = JSON.parse(jsonContent);
  } catch {
    throw new Error('Invalid backup file: could not parse JSON.');
  }

  if (!validateBackupData(data)) {
    throw new Error('Invalid backup file: required fields are missing or malformed.');
  }

  const toDate = (v: any) => {
    if (!v) return v;
    const d = new Date(v);
    return isNaN(d.getTime()) ? v : d;
  };
  const fixDates = (arr: any[], dateFields: string[]) => (arr || []).map((item: any) => {
    const newItem = { ...item };
    dateFields.forEach(f => {
      if (newItem[f]) newItem[f] = toDate(newItem[f]);
    });
    return newItem;
  });

  const d: any = data;

  // Every table, with the date fields that must become real Date objects again
  // (JSON stores dates as text, and sync/soft-delete logic needs Date objects).
  const tables: [any, string[]][] = [
    [db.items, ['updatedAt', 'deletedAt']],
    [db.invoices, ['createdAt', 'dueDate', 'updatedAt', 'deletedAt', 'printRequestedAt', 'printedOnPcAt', 'kitchenPrintRequestedAt', 'kitchenPrintedOnPcAt']],
    [db.expenses, ['date', 'updatedAt', 'deletedAt']],
    [db.purchases, ['date', 'orderDate', 'dueDate', 'updatedAt', 'deletedAt']],
    [db.customers, ['createdAt', 'updatedAt', 'deletedAt']],
    [db.suppliers, ['updatedAt', 'deletedAt']],
    [db.customerPayments, ['date', 'updatedAt', 'deletedAt']],
    [db.users, ['updatedAt', 'deletedAt']],
    [db.activityLogs, ['timestamp', 'updatedAt', 'deletedAt']],
    [db.notifications, ['date', 'updatedAt', 'deletedAt']],
    [db.cashEntries, ['date', 'updatedAt', 'deletedAt']],
    [db.cashParties, ['createdAt', 'updatedAt', 'deletedAt']],
    [db.purchasePayments, ['date', 'updatedAt', 'deletedAt']],
    [db.categories, ['createdAt', 'updatedAt', 'deletedAt']],
    [db.spreadsheets, ['createdAt', 'updatedAt', 'deletedAt']],
    [db.scales, ['lastSync', 'createdAt', 'updatedAt', 'deletedAt']],
    [db.scaleLogs, ['createdAt', 'updatedAt', 'deletedAt']],
    [db.branches, ['updatedAt', 'deletedAt']],
    [db.shifts, ['openTime', 'closeTime', 'startTime', 'endTime', 'updatedAt', 'deletedAt']],
    [db.heldBills, ['createdAt', 'updatedAt', 'deletedAt']],
    [db.kots, ['createdAt', 'completedAt', 'updatedAt', 'deletedAt']],
    [db.recipes, ['createdAt', 'updatedAt', 'deletedAt']],
    [db.stockMovements, ['date', 'updatedAt', 'deletedAt']],
    [db.roomTypes, ['updatedAt', 'deletedAt']],
    [db.rooms, ['updatedAt', 'deletedAt']],
    [db.reservations, ['checkInDate', 'checkOutDate', 'actualCheckIn', 'actualCheckOut', 'createdAt', 'updatedAt', 'deletedAt']],
    [db.folios, ['createdAt', 'closedAt', 'updatedAt', 'deletedAt']],
    [db.housekeepingTasks, ['createdAt', 'completedAt', 'updatedAt', 'deletedAt']],
    [db.accounts, ['updatedAt', 'deletedAt']],
    [db.journalEntries, ['date', 'createdAt', 'updatedAt', 'deletedAt']],
    [db.employees, ['joinDate', 'idExpiryDate', 'updatedAt', 'deletedAt']],
    [db.attendance, ['checkInTime', 'checkOutTime', 'updatedAt', 'deletedAt']],
    [db.payrolls, ['paidAt', 'createdAt', 'updatedAt', 'deletedAt']],
  ];

  // Restore replaces the data: clear each table, then put back the backup records.
  // An earlier restore only added missing records, so changed records never came back.
  await db.transaction('rw', tables.map(([t]) => t), async () => {
    for (const [table, dateFields] of tables) {
      const name: string = table.name;
      const records = fixDates(d[name] || [], dateFields);
      await table.clear();
      if (records.length > 0) {
        await table.bulkAdd(records);
      }
    }
  });

  // Restore saved business settings (logo, printer, ZATCA, branch, etc.)
  const savedSettings: Record<string, any> = d.settings || {};
  for (const key of BACKUP_SETTING_KEYS) {
    let value = savedSettings[key];
    // Old backup files (before 2.1.0) keep these three keys on the top level
    if (value === undefined) {
      if (key === 'businessDetails') value = d.businessDetails;
      else if (key === 'printerConfig') value = d.printerConfig;
      else if (key === 'appSettings') value = d.appSettings;
    }
    if (value === undefined || value === null) continue;
    const str = typeof value === 'string' ? value : JSON.stringify(value);
    if (str) localStorage.setItem(key, str);
  }

  const currentBranchId = localStorage.getItem('currentBranchId');
  const dbBranches = await db.branches.toArray();
  if (dbBranches.length > 0) {
    const exists = dbBranches.some(b => b.id === currentBranchId);
    if (!exists) {
      localStorage.setItem('currentBranchId', dbBranches[0].id);
    }
  }

  return true;
};

export type AutoBackupResult =
  | { status: 'skipped'; reason: 'disabled' | 'no_path' | 'not_due' | 'no_electron' }
  | { status: 'success'; timestamp: number }
  | { status: 'error'; message: string };

export const checkAndPerformAutoBackup = async (): Promise<AutoBackupResult> => {
  try {
    const enabled = localStorage.getItem('autoBackupEnabled') === 'true';
    const path = localStorage.getItem('autoBackupPath');
    const lastBackup = localStorage.getItem('lastAutoBackupTime');

    if (!enabled) return { status: 'skipped', reason: 'disabled' };
    if (!path) return { status: 'skipped', reason: 'no_path' };

    const now = Date.now();
    const twentyFourHours = 24 * 60 * 60 * 1000;

    if (lastBackup && (now - parseInt(lastBackup)) <= twentyFourHours) {
      return { status: 'skipped', reason: 'not_due' };
    }

    const electron = (window as any).electron;
    if (!electron || !electron.saveAutoBackup) {
      return { status: 'skipped', reason: 'no_electron' };
    }

    const data = await generateBackupData();
    const success = await electron.saveAutoBackup(path, data);

    if (success) {
      localStorage.setItem('lastAutoBackupTime', now.toString());
      return { status: 'success', timestamp: now };
    } else {
      return { status: 'error', message: 'Failed to write backup file. Check folder permissions.' };
    }
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Unknown error';
    return { status: 'error', message: msg };
  }
};

// =========================================================================
// ZERO-DATA-LOSS EXTERNAL PERSISTENT VAULT ENGINE
// Automatically mirrors IndexedDB to Documents\HotelERP_Vault\vault.primary.json
// and self-heals on startup if an app update or uninstall ever cleared %APPDATA%.
// =========================================================================

export const syncToExternalVault = async (createSnapshotTag?: string): Promise<boolean> => {
  try {
    if (!window.electron?.vault) return false;
    const itemCount = await db.items.count();
    const invoiceCount = await db.invoices.count();
    const roomCount = await db.rooms.count();
    const userCount = await db.users.count();

    // Never overwrite a populated external vault with an empty uninitialized database
    if (itemCount === 0 && invoiceCount === 0 && roomCount === 0 && userCount <= 1) {
      const status = await window.electron.vault.getStatus();
      if (status.exists && (status.totalRecords || 0) > 2) {
        return false;
      }
    }

    const payload = await generateBackupData();
    if (createSnapshotTag) {
      const res = await window.electron.vault.snapshot(payload, createSnapshotTag);
      return res.ok;
    } else {
      const res = await window.electron.vault.write(payload);
      return res.ok;
    }
  } catch (e) {
    console.warn('[VaultEngine] Sync to external vault skipped:', e);
    return false;
  }
};

export const checkAndSelfHealFromVault = async (): Promise<{ healed: boolean; restoredRecords: number }> => {
  try {
    if (!window.electron?.vault) return { healed: false, restoredRecords: 0 };

    const status = await window.electron.vault.getStatus();
    if (!status.exists || !status.totalRecords || status.totalRecords === 0) {
      return { healed: false, restoredRecords: 0 };
    }

    // Check if local IndexedDB was wiped by an installer update or profile reset
    const localItems = await db.items.count();
    const localInvoices = await db.invoices.count();
    const localCustomers = await db.customers.count();
    const localRooms = await db.rooms.count();
    const localTotal = localItems + localInvoices + localCustomers + localRooms;

    if (localTotal === 0 && status.totalRecords > 1) {
      console.log('[VaultEngine] Local database appears empty while External Vault has data. Self-healing now...');
      const rawJson = await window.electron.vault.read();
      if (rawJson) {
        await restoreBackupData(rawJson);
        return { healed: true, restoredRecords: status.totalRecords };
      }
    }

    // Also create a snapshot if schema version or app version changed
    const lastSchemaSnap = localStorage.getItem('vault_last_schema_snap');
    if (lastSchemaSnap !== '27' && localTotal > 0) {
      await syncToExternalVault('schema_v27_upgrade');
      localStorage.setItem('vault_last_schema_snap', '27');
    }

    return { healed: false, restoredRecords: 0 };
  } catch (e) {
    console.error('[VaultEngine] Self-heal check failed:', e);
    return { healed: false, restoredRecords: 0 };
  }
};
