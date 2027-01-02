import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../../services/db';
import { resetDeviceData } from '../../../services/deviceReset';
import { WifiOff, Server, Lock, Trash2, RefreshCw, CheckCircle2, Loader2, ChevronDown, ChevronUp, Clock, Copy, KeyRound, AlertTriangle, Users, Smartphone, Activity, BarChart3, Wifi, QrCode, ScanLine } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import QRCode from 'qrcode';
import { BarcodeScanner, BarcodeFormat } from '@capacitor-mlkit/barcode-scanning';
import { SyncEngine } from '../../../services/syncEngine';
import { buildSyncQrPayload, normalizeSyncHostUrl, parseSyncQrPayload } from '../../../utils/syncQr';
import { useSettings } from '../../../contexts/SettingsContext';
import { Capacitor } from '@capacitor/core';
import type { SyncDeviceInfo, SyncDeviceActivity } from '../../../types/electron';
import Modal from '../../../components/UI/Modal';

function formatWhen(iso: string): string {
  try {
    const d = new Date(iso);
    const now = new Date();
    const sameDay = d.toDateString() === now.toDateString();
    return sameDay ? d.toLocaleTimeString() : d.toLocaleString();
  } catch {
    return iso;
  }
}

function relativeTime(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  if (diff < 5000) return 'just now';
  if (diff < 60000) return `${Math.floor(diff / 1000)}s ago`;
  if (diff < 3600000) return `${Math.floor(diff / 60000)} min ago`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)} h ago`;
  return `${Math.floor(diff / 86400000)} d ago`;
}

export default function NetworkSyncTab() {
  const { t, i18n } = useTranslation();
  const { formatCurrency } = useSettings();
  const isMaster = !!window.electron;
  const hostInfo = SyncEngine.getHostInfo();

  // Master (PC) state
  const [hostPin, setHostPin] = useState('');
  const [hostLanIp, setHostLanIp] = useState('');
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [copied, setCopied] = useState(false);
  const [authError, setAuthError] = useState(SyncEngine.getAuthError());
  const [devices, setDevices] = useState<SyncDeviceInfo[]>([]);
  const [expandedDevice, setExpandedDevice] = useState<string | null>(null);

  // Client (Mobile) state
  const [connectionStatus, setConnectionStatus] = useState(SyncEngine.getConnectionStatus());
  const [isRetrying, setIsRetrying] = useState(false);
  const [isScanningQr, setIsScanningQr] = useState(false);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [manualUrl, setManualUrl] = useState(hostInfo.url);
  const [manualPin, setManualPin] = useState(hostInfo.pin);
  const [lastSyncTime, setLastSyncTime] = useState<string | null>(() => localStorage.getItem('lastSyncTime'));
  const [deviceName, setDeviceName] = useState(() => SyncEngine.getDeviceName());
  const [showManualSuccess, setShowManualSuccess] = useState(false);
  const [manualError, setManualError] = useState<{ title: string; message: string } | null>(null);
  const pendingManualRef = useRef(false);
  const manualTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [manualAttempt, setManualAttempt] = useState(0);
  const [isManualConnecting, setIsManualConnecting] = useState(false);
  const [isResetting, setIsResetting] = useState(false);

  const clearManualTimer = () => {
    if (manualTimerRef.current) {
      clearTimeout(manualTimerRef.current);
      manualTimerRef.current = null;
    }
  };

  // Show success or error for a manually added device.
  useEffect(() => {
    if (!pendingManualRef.current) return;
    if (connectionStatus === 'connected') {
      pendingManualRef.current = false;
      clearManualTimer();
      setIsManualConnecting(false);
      setShowManualSuccess(true);
    } else if (authError) {
      pendingManualRef.current = false;
      clearManualTimer();
      setIsManualConnecting(false);
      setManualError({
        title: authError === 'required' ? t('sync.pin_required_title', { defaultValue: 'Pairing PIN Required' }) : t('sync.pin_wrong_title', { defaultValue: 'Wrong Pairing PIN' }),
        message: authError === 'required' ? t('sync.tokenRequired') : t('sync.tokenInvalid'),
      });
    }
  }, [connectionStatus, authError, t, manualAttempt]);

  useEffect(() => () => clearManualTimer(), []);

  // Orders made on each sync device (PC master): linked by deviceId saved on the invoice.
  const deviceInvoices = useLiveQuery(async () => {
    const invs = await db.invoices
      .filter((inv: any) => !inv.deletedAt && !!inv.deviceId && inv.type !== 'return' && inv.status !== 'cancelled')
      .toArray();
    return invs.map((inv: any) => ({
      id: inv.id,
      deviceId: inv.deviceId,
      invoiceNumber: inv.invoiceNumber,
      tokenNumber: inv.tokenNumber,
      tableNumber: inv.tableNumber,
      tableZone: inv.tableZone,
      grandTotal: Number(inv.grandTotal) || 0,
      paymentStatus: inv.paymentStatus,
      createdAt: new Date(inv.createdAt),
    }));
  }, []) || [];

  const ordersByDevice = useMemo(() => {
    const map: Record<string, typeof deviceInvoices> = {};
    for (const inv of deviceInvoices) {
      if (!map[inv.deviceId]) map[inv.deviceId] = [];
      map[inv.deviceId].push(inv);
    }
    for (const key of Object.keys(map)) {
      map[key].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    }
    return map;
  }, [deviceInvoices]);

  const loadDevices = useCallback(async () => {
    if (!window.electron?.sync?.getDevices) return;
    try {
      const list = await window.electron.sync.getDevices();
      setDevices(Array.isArray(list) ? list : []);
    } catch (e) {
      console.warn('[NetworkSync] Failed to load connected devices', e);
    }
  }, []);

  useEffect(() => {
    if (isMaster) {
      window.electron?.sync.getPin().then((pin: string) => setHostPin(pin));
      window.electron?.sync.getLanIp?.().then((ip: string) => setHostLanIp(ip || ''));
      loadDevices();
      const timer = setInterval(loadDevices, 3000);
      return () => clearInterval(timer);
    }
    // Subscribe to live connection status
    const unsub = SyncEngine.onConnectionChange(s => setConnectionStatus(s));
    const unsubAuth = SyncEngine.onAuthErrorChange(e => setAuthError(e));
    const syncTimer = setInterval(() => {
      setLastSyncTime(localStorage.getItem('lastSyncTime'));
    }, 3000);
    return () => { unsub(); unsubAuth(); clearInterval(syncTimer); };
  }, [isMaster, loadDevices]);

  // Generate scannable QR code on PC whenever LAN IP or Pairing PIN updates
  useEffect(() => {
    if (!isMaster || !hostPin || !hostLanIp) {
      setQrDataUrl('');
      return;
    }
    const payload = buildSyncQrPayload(hostLanIp, hostPin, 4500);
    if (!payload) {
      setQrDataUrl('');
      return;
    }
    let cancelled = false;
    QRCode.toDataURL(payload, {
      width: 220,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: { dark: '#0f172a', light: '#ffffff' },
    })
      .then(url => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(err => {
        console.warn('[NetworkSync] Failed to generate pairing QR code', err);
        if (!cancelled) setQrDataUrl('');
      });
    return () => { cancelled = true; };
  }, [isMaster, hostLanIp, hostPin]);

  const handleRetryConnect = useCallback(async () => {
    setIsRetrying(true);
    setLatencyMs(null);
    try {
      if (hostInfo.url) {
        const { ok, latencyMs: ms } = await SyncEngine.testConnection();
        if (ok) {
          setLatencyMs(ms);
          SyncEngine.startClientSync(5000);
        } else {
          // Saved host is gone — run auto-discovery
          await SyncEngine.autoDiscoverAndConnect();
        }
      } else {
        await SyncEngine.autoDiscoverAndConnect();
      }
    } finally {
      setIsRetrying(false);
    }
  }, [hostInfo.url]);

  const handleForgetPC = () => {
    SyncEngine.stopClientSync();
    SyncEngine.setHostUrl('', '');
    setManualUrl('');
    setManualPin('');
    // Start fresh auto-discovery
    if (Capacitor.isNativePlatform()) {
      SyncEngine.autoDiscoverAndConnect();
    }
  };

  const handleRegenerateToken = async () => {
    if (!window.confirm(t('sync.regenerateConfirm'))) return;
    const token = await window.electron?.sync.regenerateToken();
    if (token) setHostPin(token);
  };

  const handleCopyToken = async () => {
    try {
      await navigator.clipboard.writeText(hostPin);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch (e) {
      console.warn('[NetworkSync] Clipboard copy failed', e);
    }
  };

  const connectWithCredentials = (rawUrl: string, rawPin: string) => {
    const trimmedPin = rawPin.trim();
    const normalizedUrl = normalizeSyncHostUrl(rawUrl, 4500);
    if (!normalizedUrl || !trimmedPin || isManualConnecting) return;
    setManualUrl(normalizedUrl);
    setManualPin(trimmedPin);
    setManualError(null);
    pendingManualRef.current = true;
    setIsManualConnecting(true);
    setManualAttempt(a => a + 1);
    clearManualTimer();
    manualTimerRef.current = setTimeout(() => {
      if (!pendingManualRef.current) return;
      pendingManualRef.current = false;
      setIsManualConnecting(false);
      setManualError({
        title: t('sync.connection_failed_title', { defaultValue: 'Connection Failed' }),
        message: t('sync.connection_failed_msg', { defaultValue: 'Could not connect to the PC. Check the IP address, the PIN and that both devices are on the same Wi-Fi.' }),
      });
    }, 10000);
    SyncEngine.setHostUrl(normalizedUrl, trimmedPin);
    SyncEngine.stopClientSync();
    SyncEngine.startClientSync(5000);
  };

  const handleManualConnect = () => {
    connectWithCredentials(manualUrl, manualPin);
  };

  const handleScanPairingQr = async () => {
    if (isScanningQr || isManualConnecting) return;
    if (!Capacitor.isNativePlatform()) {
      setManualError({
        title: t('sync.qr_mobile_only_title', { defaultValue: 'Mobile Scanner Only' }),
        message: t('sync.qr_mobile_only_msg', { defaultValue: 'QR scanning is available in the Android / iOS app. Use Advanced / Manual Setup in a browser.' }),
      });
      return;
    }

    setIsScanningQr(true);
    try {
      if (Capacitor.getPlatform() === 'android') {
        const mod = await BarcodeScanner.isGoogleBarcodeScannerModuleAvailable();
        if (!mod.available) {
          await BarcodeScanner.installGoogleBarcodeScannerModule();
        }
      }

      const result = await BarcodeScanner.scan({
        formats: [BarcodeFormat.QrCode],
      });

      const rawValue = result.barcodes?.[0]?.rawValue || '';
      if (!rawValue) return;

      const parsed = parseSyncQrPayload(rawValue);
      if (!parsed) {
        setManualError({
          title: t('sync.qr_invalid_title', { defaultValue: 'Invalid Pairing QR Code' }),
          message: t('sync.qr_invalid_msg', { defaultValue: 'Please scan the pairing QR code shown on your PC under Settings → Local Sync & Network.' }),
        });
        return;
      }

      connectWithCredentials(parsed.url, parsed.pin);
    } catch (e: any) {
      const msg = String(e?.message || e || '');
      if (/cancel/i.test(msg)) return;
      console.warn('[NetworkSync] QR scan failed', e);
      setManualError({
        title: t('sync.qr_failed_title', { defaultValue: 'QR Scan Failed' }),
        message: msg || t('sync.qr_failed_msg', { defaultValue: 'Could not open the camera scanner. Check camera permission or use Advanced / Manual Setup.' }),
      });
    } finally {
      setIsScanningQr(false);
    }
  };

  const handleDeviceNameChange = (value: string) => {
    setDeviceName(value);
    SyncEngine.setDeviceName(value);
  };

  // Wipe local data on this device. The PC data is not touched. Pairing and device identity stay.
  const handleResetDevice = async () => {
    if (isResetting) return;
    const ok = window.confirm(t('sync.reset_confirm', { defaultValue: 'Reset this device? All local data on this device will be deleted. The PC data stays safe.' }));
    if (!ok) return;
    setIsResetting(true);
    try {
      SyncEngine.stopClientSync();
      await resetDeviceData();
      window.location.reload();
    } catch (e) {
      console.error('[NetworkSync] Device reset failed', e);
      setIsResetting(false);
      setManualError({
        title: t('sync.reset_failed_title', { defaultValue: 'Reset Failed' }),
        message: t('sync.reset_failed_msg', { defaultValue: 'The device could not be reset. Close and open the app, then try again.' }),
      });
    }
  };

  if (isMaster) {
    const onlineCount = devices.filter(d => d.online).length;
    return (
      <div className="p-6 md:p-8 space-y-8">
        <div>
          <h2 className="text-xl font-bold text-slate-900 dark:text-white mb-1">Network Sync Server</h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            This PC is acting as the sync server. Mobile devices on the same Wi-Fi will auto-connect.
          </p>
        </div>

        <div className="bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800 p-6 rounded-2xl flex flex-col items-center text-center gap-4">
          <div className="w-16 h-16 bg-blue-100 dark:bg-blue-900/50 rounded-2xl flex items-center justify-center">
            <Server size={32} className="text-blue-600 dark:text-blue-400" />
          </div>
          <div>
            <h3 className="font-bold text-slate-900 dark:text-white text-lg">Master Server Active</h3>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
              Broadcasting presence on local network. Mobile devices will detect and connect automatically.
            </p>
          </div>

          <div className="w-full grid grid-cols-1 md:grid-cols-2 gap-4 items-stretch">
            {/* Scannable Pairing QR Code */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-5 rounded-xl flex flex-col items-center justify-center gap-3">
              <p className="text-xs font-bold text-slate-500 uppercase tracking-widest flex items-center gap-1.5">
                <QrCode size={14} /> {t('sync.scan_qr_title', { defaultValue: 'Scan QR to Connect' })}
              </p>
              {qrDataUrl ? (
                <div className="p-2.5 bg-white rounded-xl border border-slate-200 shadow-sm">
                  <img
                    src={qrDataUrl}
                    alt="PC Pairing QR Code"
                    className="w-44 h-44 object-contain"
                  />
                </div>
              ) : (
                <div className="w-44 h-44 rounded-xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-xs text-slate-400">
                  {t('sync.generating_qr', { defaultValue: 'Generating QR...' })}
                </div>
              )}
              {hostLanIp && (
                <p className="text-xs font-mono font-semibold text-slate-600 dark:text-slate-300">
                  http://{hostLanIp}:4500
                </p>
              )}
              <p className="text-xs text-slate-400">
                {t('sync.scan_qr_hint', { defaultValue: 'Open the mobile app → Settings → Local Sync & Network → Scan PC QR Code.' })}
              </p>
            </div>

            {/* Pairing PIN fallback */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-5 rounded-xl flex flex-col items-center justify-center">
              <p className="text-xs font-bold text-slate-500 uppercase tracking-widest mb-2 flex items-center justify-center gap-1.5">
                <KeyRound size={14} /> {t('sync.pairingToken')}
              </p>
              <p className="font-mono font-bold text-blue-600 dark:text-blue-400 text-2xl md:text-3xl tracking-[0.2em] break-all select-all">
                {hostPin || '----'}
              </p>
              <p className="text-xs text-slate-400 mt-2">{t('sync.pairingTokenHint')}</p>
              <div className="flex justify-center gap-2 mt-4">
                <button
                  type="button"
                  onClick={handleCopyToken}
                  disabled={!hostPin}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 disabled:opacity-50"
                >
                  <Copy size={14} /> {copied ? t('sync.copied') : t('sync.copy')}
                </button>
                <button
                  type="button"
                  onClick={handleRegenerateToken}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold bg-red-50 dark:bg-red-950/30 text-red-600 dark:text-red-400 border border-red-200 dark:border-red-900"
                >
                  <RefreshCw size={14} /> {t('sync.regenerate')}
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Connected Devices */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl p-5">
          <div className="flex items-center justify-between gap-3 mb-4">
            <div className="flex items-center gap-2">
              <Users size={18} className="text-blue-600 dark:text-blue-400" />
              <h3 className="font-bold text-slate-900 dark:text-white text-base">
                Connected Devices ({devices.length})
              </h3>
              {onlineCount > 0 && (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800">
                  {onlineCount} online
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={loadDevices}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200"
            >
              <RefreshCw size={13} /> Refresh
            </button>
          </div>

          {devices.length === 0 ? (
            <div className="flex flex-col items-center justify-center text-center py-10 px-4 rounded-xl border border-dashed border-slate-200 dark:border-slate-700">
              <Smartphone size={28} className="text-slate-400 mb-2" />
              <p className="text-sm font-bold text-slate-700 dark:text-slate-200">No devices connected yet</p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-md">
                Connect a phone or tablet to this PC in Settings → Local Sync &amp; Network. It will appear here with its activity and report.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {devices.map(device => {
                const isOpen = expandedDevice === device.id;
                const activities: SyncDeviceActivity[] = device.activities || [];
                const deviceOrders = ordersByDevice[device.id] || [];
                const deviceOrdersCount = deviceOrders.length;
                const deviceOrdersTotal = deviceOrders.reduce((s, o) => s + o.grandTotal, 0);
                return (
                  <div
                    key={device.id}
                    className="border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden"
                  >
                    <div className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0">
                        <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                          device.online
                            ? 'bg-emerald-100 dark:bg-emerald-900/40 text-emerald-600 dark:text-emerald-400'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-500'
                        }`}>
                          <Smartphone size={20} />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <p className="font-bold text-slate-900 dark:text-white text-sm truncate">{device.name}</p>
                            <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                              device.online
                                ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800'
                                : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-700'
                            }`}>
                              <span className={`w-1.5 h-1.5 rounded-full ${device.online ? 'bg-emerald-500' : 'bg-slate-400'}`} />
                              {device.online ? 'Online' : 'Offline'}
                            </span>
                          </div>
                          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 break-all">
                            {device.ip} · {device.platform} · Last seen {relativeTime(device.lastSeen)}
                          </p>
                          <p className="text-[11px] text-slate-400 mt-0.5 break-all">
                            Device ID: <span className="font-mono">{device.id}</span>
                          </p>
                          <p className="text-[11px] text-slate-400 mt-0.5">
                            First connected {formatWhen(device.firstSeen)}
                          </p>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => setExpandedDevice(isOpen ? null : device.id)}
                        className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 shrink-0"
                      >
                        <Activity size={13} /> Activity &amp; Report ({activities.length})
                        {isOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                      </button>
                    </div>

                    {/* Quick stats */}
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 px-4 pb-4">
                      <div className="rounded-lg bg-slate-50 dark:bg-slate-800/60 p-2.5">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Syncs (pull)</p>
                        <p className="text-sm font-extrabold text-slate-900 dark:text-white">{device.pullCount}</p>
                      </div>
                      <div className="rounded-lg bg-slate-50 dark:bg-slate-800/60 p-2.5">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Syncs (push)</p>
                        <p className="text-sm font-extrabold text-slate-900 dark:text-white">{device.pushCount}</p>
                      </div>
                      <div className="rounded-lg bg-slate-50 dark:bg-slate-800/60 p-2.5">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Records in</p>
                        <p className="text-sm font-extrabold text-slate-900 dark:text-white">{device.recordsPulled}</p>
                      </div>
                      <div className="rounded-lg bg-slate-50 dark:bg-slate-800/60 p-2.5">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Records out</p>
                        <p className="text-sm font-extrabold text-slate-900 dark:text-white">{device.recordsPushed}</p>
                      </div>
                      <div className="rounded-lg bg-slate-50 dark:bg-slate-800/60 p-2.5">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Orders taken</p>
                        <p className="text-sm font-extrabold text-slate-900 dark:text-white">{deviceOrdersCount || device.invoiceCount}</p>
                      </div>
                      <div className="rounded-lg bg-slate-50 dark:bg-slate-800/60 p-2.5">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Order total</p>
                        <p className="text-sm font-extrabold text-slate-900 dark:text-white">{formatCurrency(deviceOrdersCount ? deviceOrdersTotal : (device.salesTotal || 0))}</p>
                      </div>
                    </div>

                    {isOpen && (
                      <div className="border-t border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-950/40 p-4 space-y-4">
                        {/* Device report */}
                        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-4">
                          <p className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5 mb-3">
                            <BarChart3 size={13} /> Device Report
                          </p>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1.5 text-xs">
                            <div className="flex justify-between gap-3">
                              <span className="text-slate-500">Device name</span>
                              <span className="font-bold text-slate-800 dark:text-slate-100 truncate">{device.name}</span>
                            </div>
                            <div className="flex justify-between gap-3">
                              <span className="text-slate-500">Device ID</span>
                              <span className="font-mono font-bold text-slate-800 dark:text-slate-100 break-all text-right">{device.id}</span>
                            </div>
                            <div className="flex justify-between gap-3">
                              <span className="text-slate-500">IP address</span>
                              <span className="font-mono font-bold text-slate-800 dark:text-slate-100">{device.ip}</span>
                            </div>
                            <div className="flex justify-between gap-3">
                              <span className="text-slate-500">Platform</span>
                              <span className="font-bold text-slate-800 dark:text-slate-100">{device.platform}</span>
                            </div>
                            <div className="flex justify-between gap-3">
                              <span className="text-slate-500">Last sync</span>
                              <span className="font-bold text-slate-800 dark:text-slate-100">{formatWhen(device.lastSeen)}</span>
                            </div>
                            <div className="flex justify-between gap-3">
                              <span className="text-slate-500">Total records received from PC</span>
                              <span className="font-bold text-slate-800 dark:text-slate-100">{device.recordsPulled}</span>
                            </div>
                            <div className="flex justify-between gap-3">
                              <span className="text-slate-500">Total records sent to PC</span>
                              <span className="font-bold text-slate-800 dark:text-slate-100">{device.recordsPushed}</span>
                            </div>
                            <div className="flex justify-between gap-3">
                              <span className="text-slate-500">Orders taken on this device</span>
                              <span className="font-bold text-slate-800 dark:text-slate-100">{deviceOrdersCount || device.invoiceCount}</span>
                            </div>
                            <div className="flex justify-between gap-3">
                              <span className="text-slate-500">Order amount from this device</span>
                              <span className="font-bold text-emerald-600 dark:text-emerald-400">{formatCurrency(deviceOrdersCount ? deviceOrdersTotal : (device.salesTotal || 0))}</span>
                            </div>
                          </div>
                        </div>

                        {/* Orders from this device */}
                        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-4">
                          <p className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-3">
                            Orders from this Device ({deviceOrdersCount})
                          </p>
                          {deviceOrders.length === 0 ? (
                            <p className="text-xs text-slate-500 dark:text-slate-400">No orders from this device yet.</p>
                          ) : (
                            <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                              {deviceOrders.slice(0, 50).map(order => (
                                <div key={order.id} className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs">
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      <span className="font-mono font-bold text-slate-800 dark:text-slate-100">{order.invoiceNumber}</span>
                                      {order.tokenNumber && <span className="px-1.5 py-0.5 rounded bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300 text-[10px] font-bold">Token #{order.tokenNumber}</span>}
                                      <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold uppercase ${order.paymentStatus === 'paid' ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300' : 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300'}`}>{order.paymentStatus}</span>
                                    </div>
                                    <div className="text-slate-500 dark:text-slate-400 mt-0.5">
                                      {order.tableNumber || '-'}{order.tableZone ? ` · ${order.tableZone}` : ''} · {formatWhen(order.createdAt.toISOString())}
                                    </div>
                                  </div>
                                  <span className="font-bold text-slate-900 dark:text-white shrink-0">{formatCurrency(order.grandTotal)}</span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        {/* Activity log */}
                        <div>
                          <p className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5 mb-2">
                            <Activity size={13} /> Activity Log
                          </p>
                          {activities.length === 0 ? (
                            <p className="text-xs text-slate-500 dark:text-slate-400">No activity recorded yet.</p>
                          ) : (
                            <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                              {activities.map(act => (
                                <div
                                  key={act.id}
                                  className={`rounded-lg border p-3 text-xs ${
                                    act.type === 'error' || act.type === 'auth_error'
                                      ? 'border-red-200 dark:border-red-900 bg-red-50/60 dark:bg-red-950/20'
                                      : act.type === 'push'
                                      ? 'border-blue-200 dark:border-blue-900 bg-blue-50/50 dark:bg-blue-950/20'
                                      : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900'
                                  }`}
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="font-bold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                                      {act.type === 'push' && <Wifi size={12} className="text-blue-500" />}
                                      {act.type === 'pull' && <RefreshCw size={12} className="text-emerald-500" />}
                                      {(act.type === 'error' || act.type === 'auth_error') && <AlertTriangle size={12} className="text-red-500" />}
                                      {act.type === 'push' ? 'Sent to PC' : act.type === 'pull' ? 'Received from PC' : 'Connection problem'}
                                    </span>
                                    <span className="text-[10px] text-slate-400 flex items-center gap-1 shrink-0">
                                      <Clock size={10} /> {formatWhen(act.time)}
                                    </span>
                                  </div>
                                  <p className="text-slate-600 dark:text-slate-300 mt-1 break-words">{act.summary}</p>
                                  {act.tables && Object.keys(act.tables).length > 0 && (
                                    <div className="flex flex-wrap gap-1 mt-1.5">
                                      {Object.entries(act.tables).map(([table, count]) => (
                                        <span
                                          key={table}
                                          className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-semibold text-slate-600 dark:text-slate-300"
                                        >
                                          {table}: {count}
                                        </span>
                                      ))}
                                    </div>
                                  )}
                                  {typeof act.salesTotal === 'number' && act.salesTotal !== 0 && (
                                    <p className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400 mt-1">
                                      Sale amount: {formatCurrency(act.salesTotal)}
                                    </p>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    );
  }

  // --- CLIENT (MOBILE) VIEW ---
  const paired = !!hostInfo.url;

  return (
    <div className="p-4 sm:p-5 md:p-8 space-y-5 sm:space-y-6 w-full max-w-lg mx-auto">
      <div>
        <h2 className="text-xl font-bold text-slate-900 dark:text-white mb-1">
          {t('sync.connect_title', { defaultValue: 'Connect to PC' })}
        </h2>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          {t('sync.connect_sub', { defaultValue: 'Auto-connects to the PC software on the same Wi-Fi. No setup required.' })}
        </p>
      </div>

      {/* Language switcher on the device */}
      <div className="border border-slate-200 dark:border-slate-700 rounded-2xl p-5 space-y-2">
        <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider">
          {t('settings.general.language_label', { defaultValue: 'System Language' })}
        </label>
        <select
          value={(i18n.language || 'en').split('-')[0]}
          onChange={(e) => i18n.changeLanguage(e.target.value)}
          className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-4 py-3 text-sm font-semibold outline-none focus:ring-2 focus:ring-blue-500 dark:text-white"
        >
          <option value="en">English (US)</option>
          <option value="hi">Hindi (हिन्दी)</option>
          <option value="bn">Bengali (বাংলা)</option>
          <option value="ar">Arabic (العربية)</option>
        </select>
      </div>

      {/* Live Status Card */}
      <div className={`rounded-2xl border p-5 flex items-center gap-4 ${
        connectionStatus === 'connected'
          ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800'
          : connectionStatus === 'connecting'
          ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800'
          : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700'
      }`}>
        <div className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 ${
          connectionStatus === 'connected' ? 'bg-emerald-100 dark:bg-emerald-900/50'
          : connectionStatus === 'connecting' ? 'bg-amber-100 dark:bg-amber-900/50'
          : 'bg-slate-100 dark:bg-slate-700'
        }`}>
          {connectionStatus === 'connected' && <CheckCircle2 size={24} className="text-emerald-600 dark:text-emerald-400" />}
          {connectionStatus === 'connecting' && <Loader2 size={24} className="text-amber-600 dark:text-amber-400 animate-spin" />}
          {connectionStatus === 'disconnected' && <WifiOff size={24} className="text-slate-500" />}
        </div>

        <div className="flex-1 min-w-0">
          <p className="font-bold text-slate-900 dark:text-white">
            {connectionStatus === 'connected' ? t('sync.connected_pc', { defaultValue: 'Connected to PC' }) :
             connectionStatus === 'connecting' ? t('sync.searching_pc', { defaultValue: 'Searching for PC...' }) :
             t('sync.not_connected', { defaultValue: 'Not Connected' })}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
            {connectionStatus === 'connected' && hostInfo.url
              ? `${hostInfo.url}${latencyMs != null ? ` · ${latencyMs}ms` : ''}`
              : connectionStatus === 'connecting'
              ? t('sync.scanning_wifi', { defaultValue: 'Scanning Wi-Fi for PC software...' })
              : t('sync.same_wifi_hint', { defaultValue: 'Make sure both devices are on the same Wi-Fi' })}
          </p>
        </div>
      </div>

      {authError && (
        <div role="alert" className="flex items-start gap-2 rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 p-4 text-sm text-red-700 dark:text-red-300">
          <AlertTriangle size={18} className="shrink-0 mt-0.5" />
          <span>{authError === 'required' ? t('sync.tokenRequired') : t('sync.tokenInvalid')}</span>
        </div>
      )}

      {/* Last Sync */}
      {lastSyncTime && connectionStatus === 'connected' && (
        <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
          <Clock size={12} />
          <span>{t('sync.last_sync', { defaultValue: 'Last sync' })}: {new Date(lastSyncTime).toLocaleTimeString()}</span>
        </div>
      )}

      {/* Device name shown on PC */}
      <div className="border border-slate-200 dark:border-slate-700 rounded-2xl p-5 space-y-2">
        <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider">{t('sync.device_name', { defaultValue: 'Device Name' })}</label>
        <input
          type="text"
          value={deviceName}
          onChange={e => handleDeviceNameChange(e.target.value)}
          maxLength={60}
          placeholder={t('sync.device_name_placeholder', { defaultValue: 'e.g. Waiter Phone 1' })}
          className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-4 py-3 text-sm font-semibold outline-none focus:ring-2 focus:ring-blue-500 dark:text-white"
        />
        <p className="text-xs text-slate-400">{t('sync.device_name_hint', { defaultValue: 'This name shows on the PC in Connected Devices.' })}</p>
      </div>

      {/* Primary One-Tap QR Pairing Button (Mobile/Tablet) */}
      <button
        type="button"
        onClick={handleScanPairingQr}
        disabled={isScanningQr || isManualConnecting}
        className="w-full flex items-center justify-center gap-2.5 bg-blue-600 hover:bg-blue-700 text-white px-5 py-3.5 rounded-2xl font-bold text-sm shadow-sm transition-all disabled:opacity-60 active:scale-[0.98]"
      >
        {isScanningQr || isManualConnecting ? (
          <>
            <Loader2 size={18} className="animate-spin" />
            {isScanningQr
              ? t('sync.opening_scanner', { defaultValue: 'Opening QR Scanner...' })
              : t('sync.connecting', { defaultValue: 'Connecting...' })}
          </>
        ) : (
          <>
            <ScanLine size={18} />
            {t('sync.scan_pc_qr', { defaultValue: 'Scan PC QR Code to Connect' })}
          </>
        )}
      </button>

      {/* Action Buttons */}
      <div className="flex gap-3">
        <button
          onClick={handleRetryConnect}
          disabled={isRetrying}
          className="flex-1 flex items-center justify-center gap-2 bg-slate-900 dark:bg-white text-white dark:text-slate-900 px-4 py-3 rounded-xl font-bold text-sm transition-opacity disabled:opacity-50 active:scale-[0.98]"
        >
          {isRetrying
            ? <><Loader2 size={16} className="animate-spin" /> {t('sync.searching', { defaultValue: 'Searching...' })}</>
            : <><RefreshCw size={16} /> {paired ? t('sync.reconnect', { defaultValue: 'Reconnect' }) : t('sync.search_pc', { defaultValue: 'Search for PC' })}</>
          }
        </button>

        {paired && (
          <button
            onClick={handleForgetPC}
            className="flex items-center gap-2 px-4 py-3 rounded-xl font-bold text-sm text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 active:scale-[0.98] transition-transform"
          >
            <Trash2 size={16} /> {t('sync.forget', { defaultValue: 'Forget' })}
          </button>
        )}
      </div>

      {/* Advanced / Manual Setup (collapsed) */}
      <div className="border border-slate-200 dark:border-slate-700 rounded-2xl overflow-hidden">
        <button
          type="button"
          onClick={() => setShowAdvanced(v => !v)}
          className="w-full flex items-center justify-between px-5 py-4 text-sm font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
        >
          <span>{t('sync.advanced', { defaultValue: 'Advanced / Manual Setup' })}</span>
          {showAdvanced ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
        </button>

        {(showAdvanced || authError) && (
          <div className="px-5 pb-5 space-y-4 border-t border-slate-200 dark:border-slate-700">
            <p className="text-xs text-slate-500 dark:text-slate-400 pt-3">
              {t('sync.manualHint')}
            </p>
            <div>
              <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-1.5">{t('sync.host_url', { defaultValue: 'Host URL' })}</label>
              <input
                type="text"
                placeholder="e.g. http://192.168.1.15:4500"
                className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-4 py-3 text-sm font-semibold outline-none focus:ring-2 focus:ring-blue-500 dark:text-white"
                value={manualUrl}
                onChange={e => setManualUrl(e.target.value)}
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-1.5">{t('sync.pairingToken')}</label>
              <div className="flex gap-3">
                <div className="relative flex-1">
                  <Lock className="absolute left-3 top-3.5 text-slate-400" size={16} />
                  <input
                    type="text"
                    autoCapitalize="characters"
                    autoComplete="off"
                    placeholder={t('sync.tokenPlaceholder')}
                    className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl pl-9 pr-4 py-3 text-sm font-mono font-bold outline-none focus:ring-2 focus:ring-blue-500 dark:text-white tracking-widest"
                    value={manualPin}
                    onChange={e => setManualPin(e.target.value)}
                  />
                </div>
                <button
                  onClick={handleManualConnect}
                  disabled={!manualUrl || !manualPin || isManualConnecting}
                  className="bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white px-5 py-3 rounded-xl font-bold text-sm transition-colors flex items-center gap-1.5 min-w-[110px] justify-center"
                >
                  {isManualConnecting
                    ? <><Loader2 size={15} className="animate-spin" /> {t('sync.connecting', { defaultValue: 'Connecting...' })}</>
                    : t('sync.connect', { defaultValue: 'Connect' })}
                </button>
              </div>
            </div>
            {isManualConnecting && (
              <div className="flex items-center gap-2 text-xs font-bold text-blue-600 dark:text-blue-400">
                <Loader2 size={14} className="animate-spin" />
                {t('sync.connecting_pc', { defaultValue: 'Connecting to the PC. Please wait...' })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Reset device: wipe local data, then pull a fresh menu from the PC */}
      <div className="border border-red-200 dark:border-red-900 rounded-2xl p-5 space-y-3">
        <div className="flex items-center gap-2">
          <AlertTriangle size={16} className="text-red-500" />
          <h3 className="font-bold text-sm text-slate-900 dark:text-white">
            {t('sync.reset_device', { defaultValue: 'Reset Device' })}
          </h3>
        </div>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          {t('sync.reset_device_hint', { defaultValue: 'Delete all local data on this device. The PC data is not changed. The device connects again and loads a fresh menu from the PC.' })}
        </p>
        <button
          type="button"
          onClick={handleResetDevice}
          disabled={isResetting}
          className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-xl font-bold text-sm text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 active:scale-[0.98] transition-transform disabled:opacity-60"
        >
          {isResetting
            ? <><Loader2 size={16} className="animate-spin" /> {t('sync.resetting', { defaultValue: 'Resetting...' })}</>
            : <><Trash2 size={16} /> {t('sync.reset_device', { defaultValue: 'Reset Device' })}</>}
        </button>
      </div>

      {/* Success modal after manual connect */}
      <Modal isOpen={showManualSuccess} onClose={() => setShowManualSuccess(false)} maxWidth="sm">
        <div className="p-6 flex flex-col items-center text-center gap-3">
          <div className="w-14 h-14 rounded-full bg-emerald-100 dark:bg-emerald-900/40 flex items-center justify-center">
            <CheckCircle2 size={30} className="text-emerald-600 dark:text-emerald-400" />
          </div>
          <h3 className="text-lg font-bold text-slate-900 dark:text-white">{t('sync.added_title', { defaultValue: 'Device Added Successfully' })}</h3>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {t('sync.added_msg', { device: deviceName || t('sync.this_device', { defaultValue: 'This device' }), defaultValue: '{{device}} is connected to the PC and will now sync data.' })}
          </p>
          {hostInfo.url && (
            <p className="text-xs font-mono font-semibold text-slate-600 dark:text-slate-300 break-all">
              {hostInfo.url}
            </p>
          )}
          <button
            type="button"
            onClick={() => setShowManualSuccess(false)}
            className="mt-3 w-full bg-blue-600 hover:bg-blue-700 text-white px-4 py-3 rounded-xl font-bold text-sm transition-colors"
          >
            {t('sync.done', { defaultValue: 'Done' })}
          </button>
        </div>
      </Modal>

      {/* Error modal for a manually added device (wrong PIN or no connection) */}
      <Modal isOpen={!!manualError} onClose={() => setManualError(null)} maxWidth="sm">
        <div className="p-6 flex flex-col items-center text-center gap-3">
          <div className="w-14 h-14 rounded-full bg-red-100 dark:bg-red-900/40 flex items-center justify-center">
            <AlertTriangle size={30} className="text-red-600 dark:text-red-400" />
          </div>
          <h3 className="text-lg font-bold text-slate-900 dark:text-white">{manualError?.title}</h3>
          <p className="text-sm text-slate-500 dark:text-slate-400">{manualError?.message}</p>
          <button
            type="button"
            onClick={() => setManualError(null)}
            className="mt-3 w-full bg-slate-900 dark:bg-white text-white dark:text-slate-900 px-4 py-3 rounded-xl font-bold text-sm transition-colors"
          >
            {t('sync.close', { defaultValue: 'Close' })}
          </button>
        </div>
      </Modal>
    </div>
  );
}
