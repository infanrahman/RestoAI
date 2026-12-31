export interface SyncDeviceActivity {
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

export interface SyncDeviceInfo {
  id: string;
  name: string;
  platform: string;
  ip: string;
  userAgent: string;
  firstSeen: string;
  lastSeen: string;
  online: boolean;
  pullCount: number;
  pushCount: number;
  recordsPulled: number;
  recordsPushed: number;
  invoiceCount: number;
  salesTotal: number;
  activities: SyncDeviceActivity[];
}

export interface ElectronAPI {
 print: (content: string, options?: { printerName?: string; silent?: boolean; copies?: number; pageSize?: string; landscape?: boolean; margins?: any }) => Promise<boolean>;
 getPrinters: () => Promise<Electron.PrinterInfo[]>;
 backupData: (data: string) => Promise<boolean>;
 restoreData: () => Promise<string | null>;
 downloadPDF: (html: string, filename: string, silent?: boolean) => Promise<boolean>;
 saveFileSilently: (buffer: ArrayBuffer, filename: string) => Promise<boolean>;
  exportReportPDF?: (options: { html: string; filename: string; landscape?: boolean; footerLeft?: string; footerRight?: string }) => Promise<{ success: boolean; canceled?: boolean; filePath?: string; error?: string }>;
  saveReportFile?: (options: { buffer: ArrayBuffer; filename: string; filterName?: string; extensions?: string[] }) => Promise<{ success: boolean; canceled?: boolean; filePath?: string; error?: string }>;
 openExternal: (url: string) => Promise<boolean>;
 getLicenseStatus: () => Promise<{ status: 'ok' | 'expired' | 'pirated' | 'trial'; remainingDays: number; machineId: string; expiryDate?: string }>;
 activateLicense: (key: string) => Promise<boolean>;
 resetLicense: () => Promise<boolean>;
 signToken: (payload: string) => Promise<string>;
 verifyToken: (token: string) => Promise<string | null>;
 printThermal: (html: string, options?: any) => Promise<boolean>;
 printThermalRaw: (data: any, printerName: string) => Promise<boolean>;
 openCashDrawer: (printerName: string) => Promise<boolean>;
 scanNetworkScales: (port?: number) => Promise<{ ip: string; port: number }[]>;
 testScaleConnection: (ip: string, port: number) => Promise<boolean>;

 // Scale Direct TCP
 scaleConnect: (ip: string, port?: number) => Promise<{ success: boolean; message: string }>;
 scaleSyncTime: (ip: string, port?: number, timeStr?: string) => Promise<{ success: boolean; message: string }>;
 scaleUploadPLU: (ip: string, port: number | undefined, product: any) => Promise<{ success: boolean; message: string }>;
 scaleDeletePLU: (ip: string, port: number | undefined, pluNumber: string) => Promise<{ success: boolean; message: string }>;
 scaleDownloadPLU: (ip: string, port?: number) => Promise<{ success: boolean; message: string; data?: string }>;
 scaleReadWeight: (ip: string, port?: number) => Promise<{ success: boolean; message: string; data?: number }>;
 scaleFullSync: (ip: string, port: number | undefined, products: any[]) => Promise<{ success: boolean; message: string }>;
 scaleIncrementalSync: (ip: string, port: number | undefined, products: any[]) => Promise<{ success: boolean; message: string }>;
 scaleSyncHotkeys: (ip: string, port: number | undefined, hotkeys: any[]) => Promise<{ success: boolean; message: string }>;

 // Backup & Drive
 selectBackupFolder: () => Promise<string | null>;
 saveAutoBackup: (folderPath: string, data: string, filename?: string) => Promise<boolean>;
 
 googleDrive: {
 login: () => Promise<boolean>;
 logout: () => Promise<boolean>;
 getStatus: () => Promise<{ isAuthenticated: boolean; user?: any }>;
 upload: (filename: string, content: string) => Promise<boolean>;
 setConfig: (config: any) => Promise<boolean>;
 getConfig: () => Promise<any>;
 };

 // Sync Server
 sync: {
 getPin: () => Promise<string>;
 getDevices?: () => Promise<SyncDeviceInfo[]>;
 getLanIp?: () => Promise<string>;
 regenerateToken: () => Promise<string>;
 onPullRequest: (callback: (data: any) => void) => () => void;
 sendPullResponse: (reqId: string, data?: any, error?: string) => void;
 onPushRequest: (callback: (data: any) => void) => () => void;
 sendPushResponse: (reqId: string, data?: any, error?: string) => void;
 onGuestMenuRequest?: (callback: (data: any) => void) => () => void;
 sendGuestMenuResponse?: (reqId: string, data?: any, error?: string) => void;
 onGuestOrderRequest?: (callback: (data: any) => void) => () => void;
 sendGuestOrderResponse?: (reqId: string, data?: any, error?: string) => void;
 onZatcaRequest?: (callback: (data: any) => void) => () => void;
 sendZatcaResponse?: (reqId: string, data?: any, error?: string) => void;
 };

 // ZATCA
 zatca: {
 getConfig: () => Promise<any>;
 saveConfig: (config: any) => Promise<boolean>;
 request?: (options: any) => Promise<{ ok: boolean; status: number; text: string }>;
 generateCSR?: (options: any) => Promise<{ csr: string; privateKey: string }>;
 signHash?: (hashBase64: string, privateKeyPem: string) => Promise<string>;
 signInvoiceXml?: (unsignedXml: string, certificatePem: string, privateKeyPem: string) => Promise<{ signedXml: string; hash: string; qr: string }>;
 getCertInfo?: (csid: string) => Promise<any>;
 exportEncryptedBundle?: (passphrase: string) => Promise<string>;
 importEncryptedBundle?: (bundleJson: string, passphrase: string) => Promise<any>;
 runDiagnostic?: () => Promise<Record<string, any>>;
 };

 // Persistent External Data Vault
 vault?: {
 write: (jsonPayload: string) => Promise<{ ok: boolean; path: string; error?: string }>;
 read: () => Promise<string | null>;
 snapshot: (jsonPayload: string, tag?: string) => Promise<{ ok: boolean; snapshotPath?: string }>;
 getStatus: () => Promise<{
   exists: boolean;
   vaultPath: string;
   lastSavedAt?: number;
   appVersion?: string;
   schemaVersion?: number;
   totalRecords?: number;
   snapshotCount: number;
 }>;
 };
}


declare global {
 interface Window {
 electron?: ElectronAPI;
 }
}
