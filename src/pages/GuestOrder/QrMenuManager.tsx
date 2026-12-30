import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import QRCode from 'qrcode';
import { db } from '../../services/db';
import { useSettings } from '../../contexts/SettingsContext';
import { printContent } from '../../services/printerService';
import {
  QrCode,
  UtensilsCrossed,
  BedDouble,
  Printer,
  ExternalLink,
  Wifi,
} from 'lucide-react';
import clsx from 'clsx';

interface QrTarget {
  id: string;
  label: string;
  subLabel: string;
  type: 'table' | 'room';
  queryKey: 'table' | 'room';
  queryValue: string;
  url: string;
  qrDataUrl?: string;
}

const QrMenuManager: React.FC = () => {
  const navigate = useNavigate();
  const { settings } = useSettings();

  const [lanIp, setLanIp] = useState<string>('192.168.1.100');
  const [port, setPort] = useState<string>('4500');
  const [activeTab, setActiveTab] = useState<'tables' | 'rooms'>('tables');
  const [qrMap, setQrMap] = useState<Record<string, string>>({});

  const roomsQuery = useLiveQuery(() => db.rooms.filter(r => !r.deletedAt).toArray(), []);
  const rooms = useMemo(() => roomsQuery || [], [roomsQuery]);
  const tables = useMemo(() => settings.tables || [], [settings.tables]);

  useEffect(() => {
    const detectIp = async () => {
      if (window.electron?.sync?.getLanIp) {
        try {
          const ip = await window.electron.sync.getLanIp();
          if (ip && ip !== 'localhost') {
            setLanIp(ip);
            return;
          }
        } catch { /* ignore */ }
      }
      if (window.location.hostname && window.location.hostname !== 'localhost') {
        setLanIp(window.location.hostname);
      }
    };
    detectIp();
  }, []);

  const baseUrl = useMemo(() => `http://${lanIp.trim() || 'localhost'}:${port.trim() || '4500'}`, [lanIp, port]);

  const targets: QrTarget[] = useMemo(() => {
    if (activeTab === 'tables') {
      const list =
        tables.length > 0
          ? tables
          : [
              { id: 't1', name: 'Table 1', capacity: 4, zone: 'Main Hall' },
              { id: 't2', name: 'Table 2', capacity: 4, zone: 'Main Hall' },
              { id: 't3', name: 'Table 3', capacity: 6, zone: 'Main Hall' },
              { id: 't4', name: 'Patio 1', capacity: 4, zone: 'Outdoor Patio' },
            ];
      return list.map(t => ({
        id: `tbl-${t.name}`,
        label: t.name,
        subLabel: `${t.zone || 'Main Hall'} • ${t.capacity} Seats`,
        type: 'table',
        queryKey: 'table',
        queryValue: t.name,
        url: `${baseUrl}/#/guest-order?table=${encodeURIComponent(t.name)}`,
      }));
    } else {
      const list =
        rooms.length > 0
          ? rooms
          : [
              { id: 'r101', roomNumber: '101', floor: '1st Floor', roomTypeName: 'Standard Queen' } as any,
              { id: 'r102', roomNumber: '102', floor: '1st Floor', roomTypeName: 'Deluxe King' } as any,
              { id: 'r201', roomNumber: '201', floor: '2nd Floor', roomTypeName: 'Executive Suite' } as any,
            ];
      return list.map(r => ({
        id: `rm-${r.roomNumber}`,
        label: `Room ${r.roomNumber}`,
        subLabel: `${r.floor} • ${r.roomTypeName}`,
        type: 'room',
        queryKey: 'room',
        queryValue: r.roomNumber,
        url: `${baseUrl}/#/guest-order?room=${encodeURIComponent(r.roomNumber)}`,
      }));
    }
  }, [activeTab, tables, rooms, baseUrl]);

  // Generate QR DataURLs whenever targets change
  useEffect(() => {
    let cancelled = false;
    const buildQrs = async () => {
      const nextMap: Record<string, string> = {};
      for (const target of targets) {
        try {
          const dataUrl = await QRCode.toDataURL(target.url, {
            width: 320,
            margin: 1,
            color: { dark: '#0f172a', light: '#ffffff' },
          });
          nextMap[target.id] = dataUrl;
        } catch { /* ignore */ }
      }
      if (!cancelled) setQrMap(nextMap);
    };
    buildQrs();
    return () => {
      cancelled = true;
    };
  }, [targets]);

  const handlePrintQrTentCards = async (toPrint: QrTarget[]) => {
    const rawBiz = localStorage.getItem('businessDetails');
    const biz = rawBiz ? JSON.parse(rawBiz) : { name: 'Hotel & Cafe Digital Menu' };

    const cardsHtml = toPrint
      .map(t => {
        const qrImg = qrMap[t.id] || '';
        return `
        <div class="card">
          <div class="badge">${t.type === 'room' ? 'HOTEL ROOM SERVICE' : 'DINE-IN TABLE ORDER'}</div>
          <div class="biz">${biz.name || 'Hotel & Cafe ERP'}</div>
          <div class="title">${t.label}</div>
          <div class="sub">${t.subLabel}</div>
          <img class="qr" src="${qrImg}" alt="${t.label}" />
          <div class="scan-cta">SCAN WITH PHONE CAMERA TO ORDER</div>
          <div class="url">${t.url}</div>
        </div>`;
      })
      .join('');

    const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>QR Tent Cards</title>
  <style>
    body { font-family: 'Segoe UI', Tahoma, sans-serif; margin: 16px; background: #fff; color: #0f172a; }
    .grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 20px; }
    .card { border: 2px solid #0f172a; border-radius: 20px; padding: 22px; text-align: center; page-break-inside: avoid; }
    .badge { display: inline-block; background: #0f172a; color: #fff; font-size: 10px; font-weight: 800; padding: 4px 10px; border-radius: 99px; letter-spacing: 1px; }
    .biz { font-size: 13px; font-weight: 700; color: #475569; margin-top: 8px; text-transform: uppercase; }
    .title { font-size: 28px; font-weight: 900; margin-top: 4px; }
    .sub { font-size: 11px; color: #64748b; margin-bottom: 12px; }
    .qr { width: 190px; height: 190px; margin: 8px auto; display: block; }
    .scan-cta { font-size: 12px; font-weight: 800; background: #f1f5f9; padding: 8px; border-radius: 10px; margin-top: 8px; }
    .url { font-family: monospace; font-size: 9px; color: #94a3b8; margin-top: 6px; word-break: break-all; }
  </style>
</head>
<body>
  <div class="grid">${cardsHtml}</div>
</body>
</html>`;

    await printContent(html, { silent: false, pageSize: 'A4' });
  };

  return (
    <div className="space-y-6 pb-10 max-w-[1600px] mx-auto">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 bg-white dark:bg-slate-800 p-6 rounded-3xl border border-slate-200 dark:border-slate-700 shadow-sm">
        <div className="flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-2xl bg-orange-500/10 border border-orange-500/20 flex items-center justify-center text-orange-500">
            <QrCode size={26} />
          </div>
          <div>
            <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white tracking-tight">
              QR Digital Menu & Guest Self-Ordering Hub
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Print Table & Hotel Room QR Tent Cards — Guests scan with their phone camera to browse the menu and send orders straight to your KDS & Room Folios!
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() =>
              navigate(
                activeTab === 'tables'
                  ? `/guest-order?table=${encodeURIComponent(targets[0]?.queryValue || 'Table 1')}`
                  : `/guest-order?room=${encodeURIComponent(targets[0]?.queryValue || '101')}`
              )
            }
            className="px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 text-slate-800 dark:text-white text-xs font-bold flex items-center gap-1.5"
          >
            <ExternalLink size={14} /> Preview Live Guest Mobile Menu
          </button>
          <button
            type="button"
            onClick={() => handlePrintQrTentCards(targets)}
            className="px-4 py-2.5 rounded-xl bg-orange-500 hover:bg-orange-600 text-white text-xs font-bold flex items-center gap-1.5 shadow-md"
          >
            <Printer size={15} /> Print All {targets.length} QR Tent Cards (A4)
          </button>
        </div>
      </div>

      {/* Host Network Configuration Bar */}
      <div className="bg-white dark:bg-slate-800 p-4 rounded-2xl border border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('tables')}
            className={clsx(
              'px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition-all',
              activeTab === 'tables'
                ? 'bg-orange-500 text-white shadow-sm'
                : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300'
            )}
          >
            <UtensilsCrossed size={15} /> Restaurant Table QRs ({tables.length || 4})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('rooms')}
            className={clsx(
              'px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition-all',
              activeTab === 'rooms'
                ? 'bg-indigo-600 text-white shadow-sm'
                : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300'
            )}
          >
            <BedDouble size={15} /> Hotel Room Service QRs ({rooms.length || 3})
          </button>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-600 dark:text-emerald-400">
            <Wifi size={15} /> Host Wi-Fi IP:
          </div>
          <input
            type="text"
            value={lanIp}
            onChange={e => setLanIp(e.target.value)}
            placeholder="192.168.1.100"
            className="w-36 px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-mono font-bold dark:text-white"
          />
          <span className="text-xs text-slate-400">:</span>
          <input
            type="text"
            value={port}
            onChange={e => setPort(e.target.value)}
            className="w-16 px-2.5 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-mono font-bold dark:text-white"
          />
        </div>
      </div>

      {/* QR Tent Cards Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-5">
        {targets.map(target => (
          <div
            key={target.id}
            className="bg-white dark:bg-slate-800 rounded-3xl border-2 border-slate-200 dark:border-slate-700 p-5 flex flex-col items-center text-center shadow-sm hover:border-orange-500 transition-all"
          >
            <span
              className={clsx(
                'px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider',
                target.type === 'room'
                  ? 'bg-indigo-100 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300'
                  : 'bg-orange-100 text-orange-700 dark:bg-orange-950/60 dark:text-orange-300'
              )}
            >
              {target.type === 'room' ? 'Hotel Room Service' : 'Dine-In Table Menu'}
            </span>

            <h3 className="text-xl font-black text-slate-900 dark:text-white mt-2">
              {target.label}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">{target.subLabel}</p>

            <div className="my-4 p-3 bg-white rounded-2xl border border-slate-200 shadow-inner">
              {qrMap[target.id] ? (
                <img src={qrMap[target.id]} alt={target.label} className="w-40 h-40 object-contain" />
              ) : (
                <div className="w-40 h-40 flex items-center justify-center text-xs text-slate-400">
                  Generating QR...
                </div>
              )}
            </div>

            <div className="w-full flex items-center gap-2 mt-auto">
              <button
                type="button"
                onClick={() =>
                  navigate(`/guest-order?${target.queryKey}=${encodeURIComponent(target.queryValue)}`)
                }
                className="flex-1 py-2 rounded-xl bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 text-slate-800 dark:text-white text-xs font-bold flex items-center justify-center gap-1"
              >
                <ExternalLink size={13} /> Test Order
              </button>
              <button
                type="button"
                onClick={() => handlePrintQrTentCards([target])}
                className="flex-1 py-2 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-bold flex items-center justify-center gap-1"
              >
                <Printer size={13} /> Print Tent
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

export default QrMenuManager;
