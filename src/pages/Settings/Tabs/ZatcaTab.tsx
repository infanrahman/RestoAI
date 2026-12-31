import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  ShieldCheck,
  Loader2,
  CheckCircle,
  XCircle,
  AlertTriangle,
  ChevronRight,
  RefreshCw,
  Upload,
  Lock,
  Download,
  KeyRound,
} from 'lucide-react';
import {
  generateCSR,
  requestComplianceCSID,
  runComplianceChecks,
  getProductionCSID,
  renewProductionCSID,
  type ZatcaConfig,
  type ZatcaEnvironment,
} from '../../../services/zatcaApi';
import {
  generateComplianceSampleInvoice,
  getRequiredComplianceSampleDescriptors,
  localValidateSample,
} from '../../../services/zatcaComplianceSamples';
import { isKsaVatGroup, isValidKsaVat, ZATCA_GENESIS_PIH } from '../../../services/zatcaXml';
import { resolveStoredBusinessDetails } from '../../../services/db';
import { useNotification } from '../../../contexts/NotificationContext';
import ConfirmationModal from '../../../components/UI/ConfirmationModal';

type Phase = 'OFF' | 'READY_FOR_OTP' | 'ACTIVATING' | 'LIVE' | 'ERROR';

interface StatusLog {
  msg: string;
  ok: boolean;
}

const loadConfig = async (): Promise<ZatcaConfig | null> => {
  if (window.electron?.zatca) {
    const c = await window.electron.zatca.getConfig();
    if (c) return c;
  }
  const s = localStorage.getItem('zatca_config');
  return s ? JSON.parse(s) : null;
};

const persistConfig = async (cfg: ZatcaConfig) => {
  if (window.electron?.zatca) {
    await window.electron.zatca.saveConfig(cfg);
  } else {
    throw new Error('ZATCA EGS credential storage requires the Master Electron Desktop POS.');
  }
};

const EMPTY_CONFIG: ZatcaConfig = {
  csr: '',
  privateKey: '',
  status: 'NOT_ONBOARDED',
  environment: 'PRODUCTION',
  invoiceTypes: '1100',
};

const ZatcaTab: React.FC = () => {
  const { t } = useTranslation();
  const { addToast } = useNotification();
  const navigate = useNavigate();

  const [config, setConfig] = useState<ZatcaConfig>(EMPTY_CONFIG);
  const [phase, setPhase] = useState<Phase>('OFF');
  const [selectedEnv, setSelectedEnv] = useState<ZatcaEnvironment>('PRODUCTION');
  const [selectedScope, setSelectedScope] = useState<'1100' | '0100'>('1100');
  const [vatGroupTin, setVatGroupTin] = useState('');
  const [sellerVatPreview, setSellerVatPreview] = useState('');
  const [otp, setOtp] = useState('');
  const [busy, setBusy] = useState(false);
  const [logs, setLogs] = useState<StatusLog[]>([]);
  const [error, setError] = useState('');
  const [isResetConfirmOpen, setIsResetConfirmOpen] = useState(false);

  // Certificate health & renewal state
  const [certInfo, setCertInfo] = useState<{
    valid: boolean;
    subject?: string;
    validTo?: string;
    daysRemaining?: number;
    curve?: string;
  } | null>(null);
  const [showRenewal, setShowRenewal] = useState(false);
  const [renewalOtp, setRenewalOtp] = useState('');

  // Encrypted EGS Disaster-Recovery Backup / Restore
  const [backupPassphrase, setBackupPassphrase] = useState('');
  const [showEncryptedBackup, setShowEncryptedBackup] = useState(false);
  const bundleFileRef = useRef<HTMLInputElement>(null);

  // Manual PEM / CSID Restore panel
  const [showRestore, setShowRestore] = useState(false);
  const [restoreMode, setRestoreMode] = useState<'LIVE' | 'COMPLIANCE_OBTAINED'>('LIVE');
  const [restoreKey, setRestoreKey] = useState('');
  const [restoreCsid, setRestoreCsid] = useState('');
  const [restoreSecret, setRestoreSecret] = useState('');
  const [restoreRequestId, setRestoreRequestId] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const log = (msg: string, ok = true) => setLogs((p) => [...p, { msg, ok }]);

  const refreshCertMetadata = async (cfg: ZatcaConfig) => {
    const activeCert = cfg.status === 'LIVE' ? cfg.productionCsid : cfg.complianceCsid;
    if (activeCert && window.electron?.zatca?.getCertInfo) {
      const info = await window.electron.zatca.getCertInfo(activeCert);
      setCertInfo(info);
    } else {
      setCertInfo(null);
    }
  };

  useEffect(() => {
    resolveStoredBusinessDetails().then((biz) => {
      setSellerVatPreview((biz.gstin || biz.vatNo || '').trim());
      if (biz.vatGroupMemberTin) setVatGroupTin(biz.vatGroupMemberTin);
    });
    loadConfig().then((cfg) => {
      if (!cfg) return;
      setConfig(cfg);
      if (cfg.environment) setSelectedEnv(cfg.environment);
      if (cfg.invoiceTypes) setSelectedScope(cfg.invoiceTypes);
      if (cfg.vatGroupMemberTin) setVatGroupTin(cfg.vatGroupMemberTin);
      if (cfg.status === 'LIVE') setPhase('LIVE');
      else if (cfg.status !== 'NOT_ONBOARDED') setPhase('READY_FOR_OTP');
      void refreshCertMetadata(cfg);
    });
  }, []);

  const requiresVatGroupTin = isKsaVatGroup(sellerVatPreview);

  /* ── Step 1: Generate secp256k1 CSR ─────────────────────────────────── */
  const handleEnable = async () => {
    setError('');
    setBusy(true);
    setLogs([]);
    try {
      const biz = await resolveStoredBusinessDetails();
      const vatNo = (biz.gstin || biz.vatNo || '').trim();

      if (!isValidKsaVat(vatNo)) {
        setError(
          t(
            'zatca.vat_missing',
            'Valid 15-digit Saudi VAT number (starting and ending with 3) is required in Business Profile.'
          )
        );
        setBusy(false);
        return;
      }

      if (isKsaVatGroup(vatNo) && vatGroupTin.replace(/\D/g, '').length !== 10) {
        setError(
          'Your VAT number belongs to a VAT Group (11th digit is 1). Please enter your 10-digit Group Member TIN below.'
        );
        setBusy(false);
        return;
      }

      const deviceUuid = crypto.randomUUID();
      log(`Generating secp256k1 ECDSA key pair & CSR (${selectedEnv}, title=${selectedScope})...`);
      const keys = await generateCSR({
        commonName: biz.name || 'POS-Device',
        organizationName: biz.name || 'My Business',
        organizationUnitName: biz.city ? `${biz.name} - ${biz.city}` : biz.name || 'Main Branch',
        organizationUnitTin: isKsaVatGroup(vatNo) ? vatGroupTin.replace(/\D/g, '') : undefined,
        countryName: 'SA',
        serialNumber: deviceUuid,
        solutionName: 'BillingPro',
        registeredAddress: [biz.buildingNumber, biz.streetName || biz.address, biz.district, biz.city]
          .filter(Boolean)
          .join(', ') || 'Riyadh',
        businessCategory: 'Retail',
        vatNumber: vatNo,
        invoiceTypes: selectedScope,
        environment: selectedEnv,
      });
      log('Device cryptographic identity (secp256k1) created');

      const newCfg: ZatcaConfig = {
        ...EMPTY_CONFIG,
        csr: keys.csr,
        privateKey: keys.privateKey,
        status: 'CSR_GENERATED',
        environment: selectedEnv,
        invoiceTypes: selectedScope,
        vatGroupMemberTin: isKsaVatGroup(vatNo) ? vatGroupTin.replace(/\D/g, '') : undefined,
        deviceUuid,
      };
      await persistConfig(newCfg);
      setConfig(newCfg);
      setPhase('READY_FOR_OTP');
      addToast('Device CSR generated — enter your Fatoora OTP to activate ZATCA.', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Setup failed';
      setError(msg);
      log(`Error: ${msg}`, false);
      setPhase('OFF');
    } finally {
      setBusy(false);
    }
  };

  /* ── Step 2: OTP → Compliance CSID → 6 (or 3) Samples → Production CSID ─ */
  const handleActivate = async () => {
    if (!otp.trim()) {
      setError('Please enter the 6-digit OTP from the ZATCA Fatoora portal.');
      return;
    }
    setError('');
    setBusy(true);
    setPhase('ACTIVATING');
    setLogs([]);

    try {
      const biz = await resolveStoredBusinessDetails();
      const activeEnv: ZatcaEnvironment = config.environment || selectedEnv || 'PRODUCTION';
      const activeScope: '1100' | '0100' = config.invoiceTypes || selectedScope || '1100';

      const normalizedProfile = {
        sellerName: biz.name?.trim(),
        vatNumber: (biz.gstin || biz.vatNo)?.trim(),
        crn: biz.crNo?.trim(),
        sellerPartyIdScheme: biz.partyIdScheme || 'CRN',
        street: (biz.streetName || biz.address)?.trim(),
        buildingNumber: biz.buildingNumber?.trim(),
        district: (biz.district || biz.citySubdivisionName)?.trim(),
        city: (biz.city || biz.cityName)?.trim(),
        postalCode: (biz.pincode || biz.postalZone)?.trim(),
        countryCode: 'SA',
      };

      const requiredFields = [
        'sellerName',
        'vatNumber',
        'crn',
        'street',
        'buildingNumber',
        'district',
        'city',
        'postalCode',
      ] as const;
      const missingFields = requiredFields.filter((f) => !normalizedProfile[f]);
      if (missingFields.length > 0) {
        throw new Error(
          `Business Profile incomplete for ZATCA onboarding. Missing: ${missingFields.join(', ')}. Please update Settings → Business Profile first.`
        );
      }

      // Step A — Compliance CSID
      log(`Requesting Compliance CSID from ZATCA (${activeEnv})...`);
      const compliance = await requestComplianceCSID(otp.trim(), config.csr, activeEnv);
      log('Compliance CSID received');

      const cfg1: ZatcaConfig = {
        ...config,
        complianceCsid: compliance.csid,
        complianceSecret: compliance.secret,
        requestId: compliance.requestId,
        status: 'COMPLIANCE_OBTAINED',
        environment: activeEnv,
        invoiceTypes: activeScope,
      };
      await persistConfig(cfg1);
      setConfig(cfg1);

      // Step B — Run all required compliance check documents (6 for 1100, 3 for 0100)
      const descriptors = getRequiredComplianceSampleDescriptors(activeScope);
      let previousHash = ZATCA_GENESIS_PIH;

      for (const desc of descriptors) {
        const sample = await generateComplianceSampleInvoice({
          sellerName: normalizedProfile.sellerName!,
          vatNumber: normalizedProfile.vatNumber!,
          crn: normalizedProfile.crn!,
          sellerPartyIdScheme: normalizedProfile.sellerPartyIdScheme,
          street: normalizedProfile.street!,
          buildingNumber: normalizedProfile.buildingNumber!,
          citySubdivision: normalizedProfile.district!,
          city: normalizedProfile.city!,
          postalZone: normalizedProfile.postalCode!,
          countryCode: normalizedProfile.countryCode,
          privateKeyPem: cfg1.privateKey,
          complianceCsid: compliance.csid,
          invoiceIndex: desc.icv,
          subtype: desc.subtype,
          docKind: desc.docKind,
          previousInvoiceHash: previousHash,
        });
        log(`[${desc.icv}/${descriptors.length}] Generated ${desc.label}`);

        localValidateSample(sample, normalizedProfile.crn!, normalizedProfile.vatNumber!);
        log(`[${desc.icv}/${descriptors.length}] Local XAdES & QR TLV validation passed`);

        const checkRes = await runComplianceChecks(
          compliance.csid,
          compliance.secret,
          [sample],
          activeEnv
        );
        if (checkRes.warnings.length > 0) {
          log(
            `[${desc.icv}/${descriptors.length}] ZATCA accepted with ${checkRes.warnings.length} non-blocking warning(s)`
          );
        } else {
          log(`[${desc.icv}/${descriptors.length}] ZATCA compliance check PASSED`);
        }

        previousHash = sample.hash;
      }

      // Step C — Exchange for Production CSID
      log('Requesting Production CSID...');
      const prod = await getProductionCSID(
        compliance.requestId,
        compliance.csid,
        compliance.secret,
        activeEnv
      );
      log('Production CSID issued and encrypted via OS safeStorage');

      const cfgFinal: ZatcaConfig = {
        ...cfg1,
        productionCsid: prod.productionCsid,
        productionSecret: prod.productionSecret,
        requestId: prod.requestId || compliance.requestId,
        status: 'LIVE',
        lastRenewedAt: new Date().toISOString(),
      };
      await persistConfig(cfgFinal);
      setConfig(cfgFinal);
      await refreshCertMetadata(cfgFinal);
      setPhase('LIVE');
      setOtp('');
      addToast(
        `ZATCA Phase 2 is now LIVE (${activeEnv})! Remember to export an encrypted EGS backup below.`,
        'success'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Activation failed';
      setError(msg);
      log(`Error: ${msg}`, false);
      setPhase('READY_FOR_OTP');
    } finally {
      setBusy(false);
    }
  };

  /* ── Renew Production CSID In-Place (PATCH /production/csids) ────────── */
  const handleRenewCsid = async () => {
    if (!renewalOtp.trim() || renewalOtp.trim().length < 4) {
      setError('Enter a valid renewal OTP from the Fatoora portal.');
      return;
    }
    if (!config.productionCsid || !config.productionSecret || !config.csr) {
      setError('Current Production CSID, Secret, or CSR is missing — cannot renew in-place.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const renewed = await renewProductionCSID(
        renewalOtp.trim(),
        config.csr,
        config.productionCsid,
        config.productionSecret,
        config.environment || 'PRODUCTION'
      );
      const updatedCfg: ZatcaConfig = {
        ...config,
        productionCsid: renewed.productionCsid,
        productionSecret: renewed.productionSecret,
        requestId: renewed.requestId || config.requestId,
        lastRenewedAt: new Date().toISOString(),
      };
      await persistConfig(updatedCfg);
      setConfig(updatedCfg);
      await refreshCertMetadata(updatedCfg);
      setRenewalOtp('');
      setShowRenewal(false);
      localStorage.setItem('zatca_egs_backed_up', 'false');
      addToast('Production CSID renewed without interrupting your ICV hash chain!', 'success');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'CSID renewal failed');
    } finally {
      setBusy(false);
    }
  };

  /* ── Export / Import Passphrase-Encrypted EGS Bundle (.zatca.enc) ────── */
  const handleExportEncryptedBundle = async () => {
    if (!window.electron?.zatca?.exportEncryptedBundle) {
      setError('Encrypted EGS bundle export requires the Electron Desktop app.');
      return;
    }
    if (backupPassphrase.length < 8) {
      setError('Choose a backup passphrase of at least 8 characters.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const bundleJson = await window.electron.zatca.exportEncryptedBundle(backupPassphrase);
      const blob = new Blob([bundleJson], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `ZATCA_EGS_Credentials_${new Date().toISOString().slice(0, 10)}.zatca.enc`;
      a.click();
      URL.revokeObjectURL(url);
      localStorage.setItem('zatca_egs_backed_up', 'true');
      setBackupPassphrase('');
      addToast('Encrypted EGS credentials backup downloaded (.zatca.enc). Store it safely!', 'success');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to export EGS bundle');
    } finally {
      setBusy(false);
    }
  };

  const handleImportEncryptedBundle = async (file: File) => {
    if (!window.electron?.zatca?.importEncryptedBundle) {
      setError('Encrypted EGS bundle import requires the Electron Desktop app.');
      return;
    }
    if (!backupPassphrase) {
      setError('Enter the backup passphrase first, then choose your .zatca.enc file.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const text = await file.text();
      const restored = (await window.electron.zatca.importEncryptedBundle(
        text,
        backupPassphrase
      )) as ZatcaConfig;
      setConfig(restored);
      if (restored.environment) setSelectedEnv(restored.environment);
      if (restored.invoiceTypes) setSelectedScope(restored.invoiceTypes);
      setPhase(restored.status === 'LIVE' ? 'LIVE' : 'READY_FOR_OTP');
      await refreshCertMetadata(restored);
      localStorage.setItem('zatca_egs_backed_up', 'true');
      setBackupPassphrase('');
      setShowEncryptedBackup(false);
      addToast('Encrypted EGS credentials restored and key/certificate pair verified!', 'success');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to restore EGS bundle');
    } finally {
      setBusy(false);
    }
  };

  /* ── Disable / Reset ─────────────────────────────────────────────────── */
  const handleDisable = () => setIsResetConfirmOpen(true);

  const confirmReset = async () => {
    setIsResetConfirmOpen(false);
    const reset = { ...EMPTY_CONFIG };
    await persistConfig(reset);
    setConfig(reset);
    setCertInfo(null);
    setPhase('OFF');
    setLogs([]);
    setOtp('');
    setError('');
    addToast('ZATCA device configuration has been reset.', 'info');
  };

  /* ── Manual PEM / CSID Restore ───────────────────────────────────────── */
  const handleRestore = async () => {
    if (!restoreKey.trim() || !restoreCsid.trim()) {
      setError('EC Private Key and CSID certificate are required.');
      return;
    }
    if (restoreMode === 'LIVE' && !restoreSecret.trim()) {
      setError('API Secret is required when restoring a LIVE Production CSID.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const restored: ZatcaConfig = {
        ...config,
        privateKey: restoreKey.trim(),
        ...(restoreMode === 'LIVE'
          ? {
              productionCsid: restoreCsid.trim(),
              productionSecret: restoreSecret.trim(),
            }
          : {
              complianceCsid: restoreCsid.trim(),
              complianceSecret: restoreSecret.trim() || undefined,
            }),
        requestId: restoreRequestId.trim() || undefined,
        status: restoreMode,
        environment: selectedEnv,
        invoiceTypes: selectedScope,
      };
      await persistConfig(restored);
      setConfig(restored);
      await refreshCertMetadata(restored);
      setPhase(restoreMode === 'LIVE' ? 'LIVE' : 'READY_FOR_OTP');
      setShowRestore(false);
      setRestoreKey('');
      setRestoreCsid('');
      setRestoreSecret('');
      setRestoreRequestId('');
      addToast(
        restoreMode === 'LIVE'
          ? 'Production CSID restored — ZATCA is LIVE!'
          : 'Compliance CSID restored — enter OTP to complete onboarding.',
        'success'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Restore failed.');
    } finally {
      setBusy(false);
    }
  };

  const isLive = phase === 'LIVE';
  const isOff = phase === 'OFF';
  const isOtpPhase = phase === 'READY_FOR_OTP' || phase === 'ERROR';
  const isActivating = phase === 'ACTIVATING';

  return (
    <div className="max-w-xl mx-auto py-8 space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-xl font-semibold dark:text-white tracking-tight">ZATCA E-Invoicing</h2>
          <p className="text-sm text-slate-700 dark:text-slate-300 mt-0.5">
            Saudi Arabia — Phase 2 Integration (secp256k1)
          </p>
          <button
            type="button"
            onClick={() => navigate('/zatca')}
            className="mt-2 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-bold hover:opacity-90"
          >
            Open ZATCA Center <ChevronRight size={14} />
          </button>
        </div>
        {isLive && (
          <span className="flex items-center gap-2 px-3 py-1.5 bg-emerald-500/10 border border-emerald-500/30 rounded-full text-xs font-semibold text-emerald-600 dark:text-emerald-400 uppercase tracking-wider">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
            Live ({config.environment})
          </span>
        )}
      </div>

      {/* Main Onboarding & Status Card */}
      <div className="rounded-2xl border-2 border-slate-100 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="flex items-center justify-between px-6 py-5">
          <div className="flex items-center gap-3">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center ${
                isLive ? 'bg-emerald-500' : 'bg-slate-200 dark:bg-slate-700'
              }`}
            >
              <ShieldCheck size={20} className={isLive ? 'text-white' : 'text-slate-600'} />
            </div>
            <div>
              <p className="font-bold dark:text-white text-sm">ZATCA Phase 2 EGS Unit</p>
              <p className="text-xs text-slate-700 dark:text-slate-300">
                {isLive
                  ? `${config.environment} • Scope ${config.invoiceTypes || '1100'}`
                  : isOtpPhase
                    ? `CSR Ready (${config.environment} • ${config.invoiceTypes || '1100'}) — Enter OTP`
                    : isActivating
                      ? 'Running ZATCA compliance checks...'
                      : 'Configure environment & toggle ON to generate secp256k1 CSR'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={isLive ? handleDisable : isOff ? handleEnable : undefined}
            disabled={busy || isOtpPhase || isActivating}
            aria-label="Toggle ZATCA"
            className={`relative w-14 h-7 rounded-full focus:outline-none ${
              isLive
                ? 'bg-emerald-500'
                : isOtpPhase || isActivating
                  ? 'bg-slate-900 dark:bg-white'
                  : 'bg-slate-200 dark:bg-slate-700'
            } disabled:cursor-default`}
          >
            <span
              className={`absolute top-0.5 left-0.5 w-6 h-6 rounded-full bg-white shadow transition-transform ${
                isLive || isOtpPhase || isActivating ? 'translate-x-7' : 'translate-x-0'
              }`}
            />
          </button>
        </div>

        {/* Pre-Onboarding Configuration (shown when OFF) */}
        {isOff && !busy && (
          <div className="px-6 pb-5 pt-2 border-t border-slate-100 dark:border-slate-800 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1 uppercase">
                  Fatoora Environment
                </label>
                <select
                  value={selectedEnv}
                  onChange={(e) => setSelectedEnv(e.target.value as ZatcaEnvironment)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold dark:text-white"
                >
                  <option value="PRODUCTION">Production (Live Core)</option>
                  <option value="SIMULATION">Simulation (Fatoora Testing)</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1 uppercase">
                  Invoice Types (CSR Title)
                </label>
                <select
                  value={selectedScope}
                  onChange={(e) => setSelectedScope(e.target.value as '1100' | '0100')}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold dark:text-white"
                >
                  <option value="1100">Both B2B &amp; B2C (1100 — 6 Checks)</option>
                  <option value="0100">B2C Retail Only (0100 — 3 Checks)</option>
                </select>
              </div>
            </div>

            {requiresVatGroupTin && (
              <div>
                <label className="block text-[11px] font-bold text-amber-700 dark:text-amber-300 mb-1 uppercase">
                  10-Digit VAT Group Member TIN (Mandatory for Group VAT) *
                </label>
                <input
                  type="text"
                  maxLength={10}
                  value={vatGroupTin}
                  onChange={(e) => setVatGroupTin(e.target.value.replace(/\D/g, '').slice(0, 10))}
                  placeholder="e.g. 3000000000"
                  className="w-full px-3 py-2 rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50/40 dark:bg-slate-800 text-xs font-mono font-bold dark:text-white"
                />
              </div>
            )}
          </div>
        )}

        {!isOff && <div className="border-t border-slate-100 dark:border-slate-800" />}

        {busy && isOff && (
          <div className="px-6 py-5 flex items-center gap-3 text-sm text-slate-700 dark:text-slate-300">
            <Loader2 size={16} className="animate-spin text-slate-900 dark:text-white shrink-0" />
            Generating secp256k1 cryptographic identity...
          </div>
        )}

        {/* Step: OTP Input */}
        {isOtpPhase && (
          <div className="px-6 py-5 space-y-4">
            <div className="flex items-start gap-3 p-3.5 bg-slate-100 dark:bg-slate-800 rounded-xl border border-slate-300 dark:border-slate-600">
              <ChevronRight size={16} className="text-slate-900 dark:text-white shrink-0 mt-0.5" />
              <p className="text-xs text-slate-900 dark:text-white leading-relaxed">
                Open <strong>fatoora.zatca.gov.sa</strong> ({config.environment === 'SIMULATION' ? 'Simulation Portal' : 'Production Portal'}), generate a 6-digit onboarding OTP, and enter it below. All{' '}
                <strong>{(config.invoiceTypes || '1100') === '1100' ? '6 B2C+B2B' : '3 B2C'}</strong> compliance samples will be validated automatically.
              </p>
            </div>

            <input
              type="text"
              value={otp}
              onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
              onKeyDown={(e) => e.key === 'Enter' && !busy && otp.trim().length >= 4 && handleActivate()}
              placeholder="000000"
              maxLength={6}
              className="w-full px-4 py-4 rounded-xl border-2 border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 dark:text-white focus:border-slate-900 dark:focus:border-white outline-none font-mono text-2xl tracking-[0.5em] text-center"
            />

            <button
              type="button"
              onClick={handleActivate}
              disabled={busy || otp.trim().length < 4}
              className="w-full py-3.5 bg-slate-900 dark:bg-white hover:bg-slate-800 dark:hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed text-white dark:text-slate-900 rounded-xl font-bold flex items-center justify-center gap-2"
            >
              {busy ? (
                <>
                  <Loader2 size={16} className="animate-spin" /> Activating...
                </>
              ) : (
                <>
                  <ShieldCheck size={16} /> Activate ZATCA ({config.environment})
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleDisable}
              disabled={busy}
              className="w-full py-2 text-xs font-semibold text-slate-600 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-900/10 rounded-xl flex items-center justify-center gap-1.5 disabled:opacity-40"
            >
              <XCircle size={13} /> Reset &amp; Change Environment / Scope
            </button>
          </div>
        )}

        {/* Live Logs */}
        {(isActivating || logs.length > 0) && (
          <div className="px-6 py-5 space-y-3">
            <div className="bg-slate-950 rounded-xl p-4 space-y-2 max-h-56 overflow-y-auto">
              {logs.map((l, i) => (
                <div key={i} className={`text-xs font-mono ${l.ok ? 'text-emerald-400' : 'text-red-400'}`}>
                  {l.msg}
                </div>
              ))}
              {busy && (
                <div className="flex items-center gap-2 text-xs font-mono text-slate-400">
                  <Loader2 size={12} className="animate-spin" /> Please wait...
                </div>
              )}
            </div>
          </div>
        )}

        {/* Step: LIVE */}
        {isLive && (
          <div className="px-6 py-5 space-y-4">
            <div className="flex items-center gap-3 p-4 bg-emerald-50 dark:bg-emerald-900/20 rounded-xl border border-emerald-200 dark:border-emerald-800/40">
              <CheckCircle size={20} className="text-emerald-500 shrink-0" />
              <div className="flex-1">
                <p className="text-sm font-bold text-emerald-800 dark:text-emerald-200">
                  ZATCA Phase 2 Active ({config.environment})
                </p>
                <p className="text-xs text-slate-700 dark:text-slate-300 mt-0.5">
                  B2B invoices clear synchronously; B2C invoices report in real time with offline queue protection.
                </p>
                {certInfo?.valid && (
                  <p className="text-[11px] font-mono text-slate-600 dark:text-slate-400 mt-1.5">
                    Curve: <strong>{certInfo.curve || 'secp256k1'}</strong> • Expires:{' '}
                    <strong>{certInfo.validTo}</strong>{' '}
                    {certInfo.daysRemaining !== undefined && (
                      <span
                        className={
                          certInfo.daysRemaining <= 30
                            ? 'text-rose-600 font-bold'
                            : 'text-emerald-700 dark:text-emerald-300'
                        }
                      >
                        ({certInfo.daysRemaining}d remaining)
                      </span>
                    )}
                  </p>
                )}
              </div>
            </div>

            {/* In-Place CSID Renewal */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-700 p-3.5 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-800 dark:text-white flex items-center gap-1.5">
                  <RefreshCw size={13} /> Production CSID Renewal (No Chain Reset)
                </span>
                <button
                  type="button"
                  onClick={() => setShowRenewal((v) => !v)}
                  className="text-xs font-bold text-indigo-600 dark:text-indigo-400 hover:underline"
                >
                  {showRenewal ? 'Cancel' : 'Renew with OTP'}
                </button>
              </div>
              {showRenewal && (
                <div className="flex gap-2 pt-1">
                  <input
                    type="text"
                    maxLength={6}
                    value={renewalOtp}
                    onChange={(e) => setRenewalOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="6-digit Renewal OTP"
                    className="flex-1 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-xs font-mono font-bold dark:text-white"
                  />
                  <button
                    type="button"
                    disabled={busy || renewalOtp.length < 4}
                    onClick={handleRenewCsid}
                    className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold disabled:opacity-40"
                  >
                    Renew CSID
                  </button>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={handleDisable}
              className="w-full py-2.5 text-xs font-semibold text-red-500 hover:bg-red-50 dark:hover:bg-red-900/10 rounded-xl flex items-center justify-center gap-2"
            >
              <XCircle size={14} /> Disable &amp; Reset ZATCA EGS
            </button>
          </div>
        )}
      </div>

      {/* Error Banner */}
      {error && (
        <div className="flex gap-3 p-4 bg-red-50 dark:bg-red-900/10 border border-red-200 dark:border-red-800/40 rounded-2xl">
          <AlertTriangle size={18} className="text-red-500 shrink-0 mt-0.5" />
          <p className="text-sm text-red-700 dark:text-red-400 whitespace-pre-line">{error}</p>
        </div>
      )}

      {/* Passphrase-Encrypted EGS Disaster-Recovery Backup & Restore (.zatca.enc) */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 overflow-hidden">
        <button
          type="button"
          onClick={() => setShowEncryptedBackup((v) => !v)}
          className="w-full flex items-center justify-between px-5 py-3.5 text-sm text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
        >
          <span className="flex items-center gap-2 font-bold text-xs">
            <KeyRound size={15} className="text-indigo-600" />
            Encrypted EGS Disaster-Recovery Backup (.zatca.enc)
          </span>
          <span className="text-xs opacity-60">{showEncryptedBackup ? '▲' : '▼'}</span>
        </button>

        {showEncryptedBackup && (
          <div className="px-5 pb-5 pt-2 space-y-3 border-t border-slate-100 dark:border-slate-800">
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              OS key encryption (<code className="font-mono">safeStorage</code>) is bound to this Windows user account. Export an AES-256-GCM passphrase-protected <code className="font-mono">.zatca.enc</code> file so you can restore your Production CSID &amp; private key onto new POS hardware if this PC ever fails.
            </p>
            <input
              type="password"
              value={backupPassphrase}
              onChange={(e) => setBackupPassphrase(e.target.value)}
              placeholder="Passphrase (min 8 characters)..."
              className="w-full px-3 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-mono dark:text-white"
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={busy || !config.privateKey || backupPassphrase.length < 8}
                onClick={handleExportEncryptedBundle}
                className="py-2.5 px-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-40"
              >
                <Download size={14} /> Export Encrypted EGS Key
              </button>
              <button
                type="button"
                disabled={busy || !backupPassphrase}
                onClick={() => bundleFileRef.current?.click()}
                className="py-2.5 px-3 rounded-xl border border-slate-300 dark:border-slate-600 text-slate-800 dark:text-white text-xs font-bold flex items-center justify-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40"
              >
                <Upload size={14} /> Restore .zatca.enc File
              </button>
              <input
                ref={bundleFileRef}
                type="file"
                accept=".enc,.json"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleImportEncryptedBundle(file);
                  e.target.value = '';
                }}
              />
            </div>
          </div>
        )}
      </div>

      {/* Manual PEM / CSID Restore */}
      {!isLive && (
        <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 overflow-hidden">
          <button
            type="button"
            onClick={() => setShowRestore((v) => !v)}
            className="w-full flex items-center justify-between px-5 py-3.5 text-sm text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <span className="flex items-center gap-2 font-semibold text-xs">
              <Lock size={14} />
              Manual PEM / Fatoora SDK Credential Import
            </span>
            <span className="text-xs opacity-50">{showRestore ? '▲' : '▼'}</span>
          </button>

          {showRestore && (
            <div className="px-5 pb-5 pt-2 space-y-3 bg-slate-50 dark:bg-slate-900">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setRestoreMode('LIVE')}
                  className={`py-2 rounded-lg text-xs font-bold border ${
                    restoreMode === 'LIVE'
                      ? 'bg-emerald-600 text-white border-emerald-600'
                      : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  Production CSID (Go LIVE)
                </button>
                <button
                  type="button"
                  onClick={() => setRestoreMode('COMPLIANCE_OBTAINED')}
                  className={`py-2 rounded-lg text-xs font-bold border ${
                    restoreMode === 'COMPLIANCE_OBTAINED'
                      ? 'bg-amber-600 text-white border-amber-600'
                      : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  Compliance CSID
                </button>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1 uppercase">
                  EC Private Key (secp256k1 PEM)
                </label>
                <textarea
                  value={restoreKey}
                  onChange={(e) => setRestoreKey(e.target.value)}
                  placeholder={'-----BEGIN EC PRIVATE KEY-----\n...\n-----END EC PRIVATE KEY-----'}
                  rows={3}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 dark:text-white text-xs font-mono outline-none resize-none"
                />
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  className="mt-1 flex items-center gap-1.5 text-xs text-slate-900 dark:text-white hover:underline font-semibold"
                >
                  <Upload size={11} /> Upload .pem / .key file
                </button>
                <input
                  ref={fileRef}
                  type="file"
                  accept=".pem,.key,.txt"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    const reader = new FileReader();
                    reader.onload = (ev) => {
                      const txt = ev.target?.result as string;
                      if (txt) setRestoreKey(txt.trim());
                    };
                    reader.readAsText(file);
                  }}
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1 uppercase">
                  {restoreMode === 'LIVE' ? 'Production CSID (Base64 / PEM)' : 'Compliance CSID'}
                </label>
                <textarea
                  value={restoreCsid}
                  onChange={(e) => setRestoreCsid(e.target.value)}
                  placeholder="Paste binarySecurityToken or PEM certificate..."
                  rows={2}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 dark:text-white text-xs font-mono outline-none resize-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1 uppercase">
                    API Secret {restoreMode === 'LIVE' ? '*' : '(optional)'}
                  </label>
                  <input
                    type="password"
                    value={restoreSecret}
                    onChange={(e) => setRestoreSecret(e.target.value)}
                    placeholder="CSID secret"
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 dark:text-white text-xs font-mono outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1 uppercase">
                    Request ID (optional)
                  </label>
                  <input
                    type="text"
                    value={restoreRequestId}
                    onChange={(e) => setRestoreRequestId(e.target.value)}
                    placeholder="requestID"
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 dark:text-white text-xs font-mono outline-none"
                  />
                </div>
              </div>

              <button
                type="button"
                onClick={handleRestore}
                disabled={busy || !restoreKey.trim() || !restoreCsid.trim()}
                className="w-full py-2.5 bg-amber-500 hover:bg-amber-600 disabled:opacity-40 text-white rounded-xl font-bold flex items-center justify-center gap-2 text-sm"
              >
                {busy ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
                Import Credentials
              </button>
            </div>
          )}
        </div>
      )}

      <ConfirmationModal
        isOpen={isResetConfirmOpen}
        onClose={() => setIsResetConfirmOpen(false)}
        onConfirm={confirmReset}
        title={t('zatca.reset_title', 'Reset ZATCA Integration')}
        message={t(
          'zatca.reset_confirm_message',
          'This will clear the local EGS certificate and private key from this PC. Export an Encrypted EGS Backup (.zatca.enc) first if you may need these credentials again.'
        )}
        confirmText={t('zatca.reset_btn', 'Reset & Disable')}
        cancelText={t('common.cancel', 'Cancel')}
        variant="danger"
      />
    </div>
  );
};

export default ZatcaTab;
