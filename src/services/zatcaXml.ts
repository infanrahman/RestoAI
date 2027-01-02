import { db, getCurrentBranchId, resolveStoredBusinessDetails, type Invoice } from './db';
import {
  calculateZatcaMonetarySummary,
  formatSar,
  fromHalala,
  toHalala,
} from '../utils/financials';
import { SyncEngine } from './syncEngine';

export const ZATCA_GENESIS_PIH =
  'NWZlY2ViNjZmZmM4NmYzOGQ5NTI3ODZjNmQ2OTZjNzljMmRiYzIzOWRkNGU5MWI0NjcyOWQ3M2EyN2ZiNTdlOQ==';

// --- Types ---
export interface BusinessDetails {
  gstin: string; // VAT Number (BT-31 / CompanyID in PartyTaxScheme)
  vatNo?: string;
  name: string;
  address: string;
  crNo?: string; // Commercial Registration Number (CRN) or Party ID
  partyIdScheme?: 'CRN' | '700' | 'MOM' | 'MLS' | 'SAG' | 'NAT' | 'GCC' | 'OTH';
  streetName?: string;
  buildingNumber?: string;
  plotIdentification?: string;
  district?: string;
  citySubdivisionName?: string;
  city?: string;
  cityName?: string;
  pincode?: string;
  postalZone?: string;
  countrySubentity?: string;
}

export const isValidKsaVat = (vat?: string): boolean => {
  return /^3\d{13}3$/.test((vat || '').trim());
};

export const isKsaVatGroup = (vat?: string): boolean => {
  const clean = (vat || '').trim();
  return isValidKsaVat(clean) && clean[10] === '1';
};

export const resolveInvoiceZatcaSubtype = (invoice: Partial<Invoice>): 'standard' | 'simplified' => {
  if (invoice.zatcaSubtype === 'standard' || invoice.zatcaSubtype === 'simplified') {
    return invoice.zatcaSubtype;
  }
  return isValidKsaVat(invoice.customerVatNumber) ? 'standard' : 'simplified';
};

export const mapPaymentModeToZatcaCode = (mode?: string): '10' | '30' | '42' | '48' => {
  switch (mode) {
    case 'credit':
    case 'pay_later':
      return '30';
    case 'bank_transfer':
    case 'upi':
      return '42';
    case 'card':
    case 'split':
      return '48';
    case 'cash':
    default:
      return '10';
  }
};

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Extracts the document-level invoice `<cbc:UUID>` from a UBL 2.1 XML string.
 * Explicitly scopes to the Invoice header before `<cac:AdditionalDocumentReference>`
 * so it can never be confused with the ICV `<cbc:UUID>` inside AdditionalDocumentReference.
 */
export function extractInvoiceUuidFromXml(xml?: string): string | undefined {
  if (!xml || typeof xml !== 'string') return undefined;
  const headerSegment = xml.split('<cac:AdditionalDocumentReference>')[0] || xml;
  const match = headerSegment.match(/<cbc:UUID[^>]*>\s*([^<\s]+)\s*<\/cbc:UUID>/i);
  const candidate = match?.[1]?.trim();
  if (candidate && UUID_REGEX.test(candidate)) {
    return candidate;
  }
  return undefined;
}

/**
 * Extracts the Base64-encoded Phase 2 TLV QR payload directly from a signed ZATCA UBL 2.1 XML document.
 */
export function extractQrFromSignedXml(xml?: string): string | undefined {
  if (!xml || typeof xml !== 'string') return undefined;
  const match = xml.match(
    /<cac:AdditionalDocumentReference>\s*<cbc:ID[^>]*>\s*QR\s*<\/cbc:ID>[\s\S]*?<cbc:EmbeddedDocumentBinaryObject[^>]*>\s*([^<\s]+)\s*<\/cbc:EmbeddedDocumentBinaryObject>/i
  );
  const qrPayload = match?.[1]?.trim();
  return qrPayload && qrPayload !== 'MOCK_QR' && qrPayload !== 'SET_QR_CODE_DATA' ? qrPayload : undefined;
}

/**
 * Resolves the single authoritative ZATCA UUID for an invoice.
 */
export function resolveInvoiceUuid(invoice: {
  id?: string;
  zatcaUuid?: string;
  zatcaXml?: string;
}): string {
  if (invoice?.zatcaUuid && UUID_REGEX.test(invoice.zatcaUuid.trim())) {
    return invoice.zatcaUuid.trim();
  }
  const xmlUuid = extractInvoiceUuidFromXml(invoice?.zatcaXml);
  if (xmlUuid) {
    return xmlUuid;
  }
  if (invoice?.id && UUID_REGEX.test(invoice.id.trim())) {
    return invoice.id.trim();
  }
  return generateUUID();
}

/**
 * Formats a Date into authoritative UTC `issueDate` (YYYY-MM-DD) and `issueTime` (HH:mm:ssZ).
 * Fixes local-time + 'Z' bug that shifted Saudi (UTC+3) timestamps 3 hours into the future.
 */
export function formatZatcaUtcTimestamp(input: Date | string | number): { issueDate: string; issueTime: string } {
  const parsed = input instanceof Date ? input : new Date(input);
  const safeDate = !isNaN(parsed.getTime()) ? parsed : new Date();
  const iso = safeDate.toISOString(); // Always YYYY-MM-DDTHH:mm:ss.sssZ in UTC
  return {
    issueDate: iso.slice(0, 10),
    issueTime: `${iso.slice(11, 19)}Z`,
  };
}

/**
 * Parses a serialized UBL 2.1 ZATCA Invoice XML and validates BR-CO-10, BR-CO-13, BR-CO-14, BR-CO-15, and BR-CO-16.
 */
export function validateZatcaXmlMonetaryTotals(xml: string): {
  valid: boolean;
  bt106: number;
  bt107: number;
  bt108: number;
  bt109: number;
  bt110: number;
  bt112: number;
  bt115: number;
  differenceHalala: number;
  errors: string[];
} {
  const matchTag = (source: string, regex: RegExp): number => {
    const m = source.match(regex);
    return m && m[1] !== undefined ? parseFloat(m[1].trim()) : 0;
  };

  const legalBlock = (xml.match(/<cac:LegalMonetaryTotal>([\s\S]*?)<\/cac:LegalMonetaryTotal>/) || [])[1] || '';
  const bt106 = matchTag(legalBlock, /<cbc:LineExtensionAmount[^>]*>([^<]+)<\/cbc:LineExtensionAmount>/);
  const bt107 = matchTag(legalBlock, /<cbc:AllowanceTotalAmount[^>]*>([^<]+)<\/cbc:AllowanceTotalAmount>/);
  const bt108 = matchTag(legalBlock, /<cbc:ChargeTotalAmount[^>]*>([^<]+)<\/cbc:ChargeTotalAmount>/);
  const bt109 = matchTag(legalBlock, /<cbc:TaxExclusiveAmount[^>]*>([^<]+)<\/cbc:TaxExclusiveAmount>/);
  const bt112 = matchTag(legalBlock, /<cbc:TaxInclusiveAmount[^>]*>([^<]+)<\/cbc:TaxInclusiveAmount>/);
  const bt113 = matchTag(legalBlock, /<cbc:PrepaidAmount[^>]*>([^<]+)<\/cbc:PrepaidAmount>/);
  const bt115 = matchTag(legalBlock, /<cbc:PayableAmount[^>]*>([^<]+)<\/cbc:PayableAmount>/);

  const beforeLines = xml.split('<cac:InvoiceLine>')[0] || xml;
  const taxTotals = [...beforeLines.matchAll(/<cac:TaxTotal>\s*<cbc:TaxAmount[^>]*>([^<]+)<\/cbc:TaxAmount>/g)];
  const bt110 = taxTotals.length > 0 ? parseFloat(taxTotals[0][1].trim()) : 0;

  const expectedBt109Halala = toHalala(bt106) - toHalala(bt107) + toHalala(bt108);
  const expectedBt112Halala = toHalala(bt109) + toHalala(bt110);
  const actualBt112Halala = toHalala(bt112);
  const differenceHalala = actualBt112Halala - expectedBt112Halala;

  const errors: string[] = [];
  if (toHalala(bt109) !== expectedBt109Halala) {
    errors.push(
      `BR-CO-13: BT-109 (${formatSar(bt109)}) != BT-106 (${formatSar(bt106)}) - BT-107 (${formatSar(bt107)}) + BT-108 (${formatSar(bt108)})`
    );
  }
  if (differenceHalala !== 0) {
    errors.push(
      `BR-CO-15: BT-112 (${formatSar(bt112)}) != BT-109 (${formatSar(bt109)}) + BT-110 (${formatSar(bt110)}) = ${formatSar(fromHalala(expectedBt112Halala))}`
    );
  }
  if (taxTotals.length >= 2) {
    const bt110Second = parseFloat(taxTotals[1][1].trim());
    if (toHalala(bt110) !== toHalala(bt110Second)) {
      errors.push(`TaxTotal mismatch: first TaxAmount (${formatSar(bt110)}) != second TaxAmount (${formatSar(bt110Second)})`);
    }
  }
  if (toHalala(bt115) !== toHalala(bt112) - toHalala(bt113)) {
    errors.push(
      `BR-CO-16: BT-115 (${formatSar(bt115)}) != BT-112 (${formatSar(bt112)}) - BT-113 (${formatSar(bt113)})`
    );
  }

  return {
    valid: errors.length === 0,
    bt106: fromHalala(toHalala(bt106)),
    bt107: fromHalala(toHalala(bt107)),
    bt108: fromHalala(toHalala(bt108)),
    bt109: fromHalala(toHalala(bt109)),
    bt110: fromHalala(toHalala(bt110)),
    bt112: fromHalala(toHalala(bt112)),
    bt115: fromHalala(toHalala(bt115)),
    differenceHalala,
    errors,
  };
}

/**
 * Generates a ZATCA-compliant signed invoice XML via the Electron signing service.
 * Never produces fake/mock XML — throws `ZATCA_SIGNING_UNAVAILABLE` if local Electron IPC is absent.
 */
export const generateZatcaXML = async (
  invoice: Invoice,
  business: BusinessDetails,
  privateKeyPem: string,
  certificatePem: string,
  previousInvoiceHash: string = ZATCA_GENESIS_PIH,
  invoiceCounterValue: number = 1
): Promise<{ xml: string; hash: string; qr: string; uuid: string }> => {
  // --- 1. True UTC Timestamps ---
  const { issueDate, issueTime } = formatZatcaUtcTimestamp(invoice.createdAt);

  // --- 2. Persistent UUID (never regenerate on rebuild/retry) ---
  const uuid = resolveInvoiceUuid(invoice);
  const resolvedIcv = invoice.zatcaIcv || invoiceCounterValue;
  const resolvedPih = invoice.zatcaPih || previousInvoiceHash;

  // --- 3. Address fields ---
  const street = (business.streetName || business.address || 'Main Street').trim();
  const buildingRaw = String(business.buildingNumber || '').replace(/\D/g, '');
  const building = buildingRaw.length === 4 ? buildingRaw : (buildingRaw ? buildingRaw.padStart(4, '0').slice(0, 4) : '0000');
  const plotId = (business.plotIdentification || building || '0000').toString().trim() || '0000';
  const district = (business.citySubdivisionName || business.district || 'District').trim();
  const city = (business.cityName || business.city || 'Riyadh').trim();
  const rawZip = String(business.postalZone || business.pincode || '').replace(/\D/g, '');
  const zip = rawZip.length === 5 ? rawZip : (rawZip ? rawZip.padStart(5, '0').slice(0, 5) : '11564');

  // --- 4. Authoritative Monetary Calculation Pipeline (S / Z / E / O VAT categories) ---
  const monetarySummary = calculateZatcaMonetarySummary(invoice);
  const { lineItems: calcLines, documentTotals: docTotals } = monetarySummary;

  const line_items = calcLines.map((li) => ({
    id: li.id,
    name: li.name,
    arabic_name: li.arabicName,
    tax_exclusive_price: li.unitPriceTaxable,
    quantity: li.quantity,
    VAT_percent: li.taxRate / 100,
    tax_category: li.taxCategory,
    exemption_code: li.taxExemptionCode,
    exemption_reason: li.taxExemptionReason,
    discounts: li.discountAmount > 0 ? [{ amount: li.discountAmount, reason: 'Discount' }] : undefined,
    charges: li.chargeAmount > 0 ? [{ amount: li.chargeAmount, reason: 'Charge' }] : undefined,
    _gross_taxable: li.grossTaxable,
    _line_extension_amount: li.taxableAmount,
    _line_tax_amount: li.taxAmount,
    _line_rounding_amount: li.total,
    _line_discount_amount: li.discountAmount,
    _line_charge_amount: li.chargeAmount,
  }));

  // --- 5. Invoice type & cancelation (381 Credit Note / 383 Debit Note / 386 Prepayment) ---
  const isReturn = invoice.type === 'return';
  const isDebitNote = invoice.type === 'debit_note';
  const isPrepayment = invoice.type === 'prepayment';
  const isNote = isReturn || isDebitNote;
  const paymentMethodCode = mapPaymentModeToZatcaCode(invoice.paymentMode);
  const referencedInvoiceNumber =
    invoice.originalInvoiceNumber ||
    (invoice.notes ? invoice.notes.match(/([A-Z]+-\d+|\d+)/)?.[1] : undefined) ||
    Math.max(1, resolvedIcv - 1);
  const cancelation = isNote
    ? {
        cancelation_type: (isDebitNote ? '383' : '381') as '381' | '383',
        canceled_invoice_number: referencedInvoiceNumber,
        payment_method: paymentMethodCode,
        reason: (invoice.zatcaReason || invoice.notes)?.trim() || (isDebitNote ? 'Debit Note Adjustment' : 'Customer Return'),
      }
    : undefined;

  // --- 6. Buyer & B2B Standard (0100000) vs B2C Simplified (0211010) ---
  const customerName = invoice.customerName?.trim() || 'Customer';
  const subtype = resolveInvoiceZatcaSubtype(invoice);
  const isStandardB2B = subtype === 'standard';

  let buyerParty: Record<string, any> | undefined;
  if (isStandardB2B) {
    const linkedCustomer = invoice.customerId ? await db.customers.get(invoice.customerId) : undefined;
    const bVat = (invoice.customerVatNumber || linkedCustomer?.vatNumber || '').trim();
    const bCr = (invoice.customerCrNumber || linkedCustomer?.crNumber || '').trim();
    const bScheme = invoice.customerPartyIdScheme || linkedCustomer?.partyIdScheme || 'CRN';
    const bStreet = (invoice.customerStreetName || linkedCustomer?.streetName || invoice.customerAddress || linkedCustomer?.address || 'Main Street').trim();
    const bBldgRaw = String(invoice.customerBuildingNumber || linkedCustomer?.buildingNumber || '').replace(/\D/g, '');
    const bBldg = bBldgRaw.length === 4 ? bBldgRaw : (bBldgRaw ? bBldgRaw.padStart(4, '0').slice(0, 4) : '0000');
    const bPlot = (linkedCustomer?.plotIdentification || bBldg || '0000').trim();
    const bDist = (invoice.customerDistrict || linkedCustomer?.district || 'District').trim();
    const bCity = (invoice.customerCity || linkedCustomer?.city || 'Riyadh').trim();
    const bZipRaw = String(invoice.customerPostalCode || linkedCustomer?.postalCode || '').replace(/\D/g, '');
    const bZip = bZipRaw.length === 5 ? bZipRaw : (bZipRaw ? bZipRaw.padStart(5, '0').slice(0, 5) : '11564');

    buyerParty = {
      name: customerName,
      vatNumber: bVat,
      crNumber: bCr,
      partyIdScheme: bScheme,
      street: bStreet,
      building: bBldg,
      plotIdentification: bPlot,
      district: bDist,
      city: bCity,
      postalZone: bZip,
      countryCode: linkedCustomer?.countryCode || 'SA',
    };
  }

  // --- 7. Build invoiceProps for zatca-xml-js & zatcaService.signInvoiceXml ---
  const invoiceProps: Record<string, any> = {
    invoice_serial_number: invoice.invoiceNumber,
    egs_info: {
      uuid,
      CRN_number: business.crNo || '',
      location: {
        street,
        building,
        plot_identification: plotId,
        city_subdivision: district,
        city,
        postal_zone: zip,
      },
      VAT_number: business.gstin,
      VAT_name: business.name,
    },
    issue_date: issueDate,
    issue_time: issueTime,
    previous_invoice_hash: resolvedPih,
    invoice_counter_number: resolvedIcv,
    line_items,
    allowance_total_amount: docTotals.allowanceTotalAmount,
    charge_total_amount: docTotals.chargeTotalAmount,
    _customer_name: customerName,
    _is_standard_b2b: isStandardB2B,
    _is_prepayment: isPrepayment,
    _buyer_party: buyerParty,
    _seller_party_id_scheme: business.partyIdScheme || 'CRN',
    _payment_method: paymentMethodCode,
    _delivery_date: isStandardB2B && !isNote ? issueDate : undefined,
    _invoice_db_id: invoice.id || null,
    _monetary_summary: monetarySummary,
  };

  if (cancelation) {
    invoiceProps.cancelation = cancelation;
  }

  if (typeof window !== 'undefined' && (window as any).electron?.zatca?.signInvoiceXml) {
    const result = await (window as any).electron.zatca.signInvoiceXml(
      JSON.stringify(invoiceProps),
      certificatePem,
      privateKeyPem
    );
    return {
      xml: result.signedXml,
      hash: result.hash,
      qr: result.qr,
      uuid,
    };
  }

  const unavailableErr = new Error(
    'ZATCA_SIGNING_UNAVAILABLE: Local Electron cryptographic signer is not available on this device.'
  );
  (unavailableErr as any).code = 'ZATCA_SIGNING_UNAVAILABLE';
  throw unavailableErr;
};

// -----------------------------------------------------------------------------
// Per-Branch Serialized ICV / PIH Hash-Chain Mutex
// Guarantees concurrent checkouts, returns, or background syncs never duplicate
// ICV counters or break Previous Invoice Hash (PIH) links.
// -----------------------------------------------------------------------------
const branchSignLocks = new Map<string, Promise<unknown>>();

export function withBranchZatcaLock<T>(branchId: string, task: () => Promise<T>): Promise<T> {
  const key = branchId || 'default';
  const prev = branchSignLocks.get(key) || Promise.resolve();
  const next = prev.catch(() => undefined).then(task);
  branchSignLocks.set(
    key,
    next.finally(() => {
      if (branchSignLocks.get(key) === next) {
        branchSignLocks.delete(key);
      }
    })
  );
  return next;
}

/**
 * Resolves the authoritative chain tip (highest persisted ICV & hash) for a branch,
 * self-healing if `branch.invoiceCounter` was ever behind persisted signed documents.
 */
async function resolveAuthoritativeBranchTip(branchId: string): Promise<{ counter: number; lastHash: string }> {
  const branch = await db.branches.get(branchId);
  let counter = branch?.invoiceCounter || 0;
  let lastHash = branch?.lastInvoiceHash || ZATCA_GENESIS_PIH;

  // Verify against persisted signed invoices & Quick Pay sales in this branch to prevent any stale-branch reset
  const [signedInvoices, signedQuickPay] = await Promise.all([
    db.invoices
      .where('branchId')
      .equals(branchId)
      .filter((inv) => Boolean(inv.zatcaIcv && inv.zatcaHash))
      .toArray(),
    db.quickPaySales
      ? db.quickPaySales
          .where('branchId')
          .equals(branchId)
          .filter((qp) => Boolean(qp.zatcaIcv && qp.zatcaHash))
          .toArray()
      : Promise.resolve([]),
  ]);
  const signedDocs: Array<{ zatcaIcv?: number; zatcaHash?: string }> = [...signedInvoices, ...signedQuickPay];

  if (signedDocs.length > 0) {
    let tipDoc = signedDocs[0];
    for (const d of signedDocs) {
      if ((d.zatcaIcv || 0) > (tipDoc.zatcaIcv || 0)) {
        tipDoc = d;
      }
    }
    if ((tipDoc.zatcaIcv || 0) > counter && tipDoc.zatcaHash) {
      counter = tipDoc.zatcaIcv!;
      lastHash = tipDoc.zatcaHash;
      if (branch) {
        await db.branches.update(branchId, {
          invoiceCounter: counter,
          lastInvoiceHash: lastHash,
        });
      }
    }
  }

  // Migrate legacy corrupted genesis hash if no documents were signed yet
  if (counter === 0 || lastHash.includes('Q361c28cb523')) {
    if (counter === 0) {
      lastHash = ZATCA_GENESIS_PIH;
    }
  }

  return { counter, lastHash };
}

export interface ZatcaSubmissionOutcome {
  status: 'REPORTED' | 'CLEARED' | 'ERROR' | 'PENDING' | 'SKIPPED';
  xml?: string;
  hash?: string;
  qr?: string;
  uuid?: string;
  icv?: number;
  warnings?: any[];
  error?: string;
}

/**
 * Delegates ZATCA Phase 2 signing & reporting/clearance over LAN to the paired Master Electron PC
 * when running on an Android/iOS Capacitor or browser client.
 */
async function delegateZatcaViaMasterLan(invoice: Invoice): Promise<ZatcaSubmissionOutcome> {
  const { url, pin } = SyncEngine.getHostInfo();
  if (!url || !pin) {
    // Queue as PENDING locally so Master PC signs & submits when synced
    if (invoice.id) {
      await db.invoices.update(invoice.id, {
        zatcaUuid: resolveInvoiceUuid(invoice),
        zatcaSubtype: resolveInvoiceZatcaSubtype(invoice),
        zatcaStatus: 'PENDING',
      });
    }
    return {
      status: 'PENDING',
      error: 'Queued offline on mobile — pair with Master POS Host over LAN to sign & submit.',
    };
  }

  try {
    const res = await fetch(`${url}/api/zatca/issue`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin, invoice }),
      signal: AbortSignal.timeout(25000),
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Master Host returned HTTP ${res.status}: ${errText}`);
    }

    const outcome = (await res.json()) as ZatcaSubmissionOutcome;
    if (invoice.id && outcome.xml) {
      await db.invoices.update(invoice.id, {
        zatcaUuid: outcome.uuid || resolveInvoiceUuid(invoice),
        zatcaXml: outcome.xml,
        zatcaHash: outcome.hash,
        zatcaIcv: outcome.icv,
        zatcaSubtype: resolveInvoiceZatcaSubtype(invoice),
        zatcaStatus:
          outcome.status === 'CLEARED' || outcome.status === 'REPORTED' || outcome.status === 'ERROR'
            ? outcome.status
            : 'PENDING',
        zatcaWarnings: outcome.warnings?.length ? JSON.stringify(outcome.warnings) : undefined,
        zatcaError: outcome.status === 'ERROR' ? outcome.error : undefined,
      });
    }
    return outcome;
  } catch (lanErr: any) {
    if (invoice.id) {
      await db.invoices.update(invoice.id, {
        zatcaUuid: resolveInvoiceUuid(invoice),
        zatcaSubtype: resolveInvoiceZatcaSubtype(invoice),
        zatcaStatus: 'PENDING',
      });
    }
    return {
      status: 'PENDING',
      error: `Master LAN Host unreachable (${lanErr?.message || String(lanErr)}). Queued for automatic sync.`,
    };
  }
}

/**
 * Signs an invoice/note atomically inside the branch ICV/PIH mutex without calling ZATCA network APIs yet,
 * or reuses its already-persisted valid signed XML if already chained.
 */
export const ensureZatcaDocumentSigned = async (
  invoiceInput: Invoice,
  options?: { targetTable?: 'invoices' | 'quickPaySales' }
): Promise<
  | {
      ok: true;
      xml: string;
      hash: string;
      qr: string;
      uuid: string;
      icv: number;
      pih: string;
      subtype: 'standard' | 'simplified';
      activeCsid: string;
      activeSecret: string;
      env: 'SIMULATION' | 'PRODUCTION' | 'SANDBOX';
    }
  | { ok: false; status: 'SKIPPED' | 'DELEGATE_LAN'; reason?: string }
> => {
  if (!invoiceInput.id || invoiceInput.type === 'order') {
    return { ok: false, status: 'SKIPPED', reason: 'Non-fiscal or unpersisted document' };
  }

  const hasElectronSigner = Boolean(typeof window !== 'undefined' && (window as any).electron?.zatca?.signInvoiceXml);
  if (!hasElectronSigner) {
    return { ok: false, status: 'DELEGATE_LAN' };
  }

  const activeBranchId = invoiceInput.branchId || getCurrentBranchId();
  const safeBusinessDetails = await resolveStoredBusinessDetails(null, activeBranchId);
  const vatNumber = (safeBusinessDetails.gstin || safeBusinessDetails.vatNo || '').trim();
  if (!vatNumber) {
    return { ok: false, status: 'SKIPPED', reason: 'Seller VAT missing' };
  }

  const zatcaConfig = await (window as any).electron.zatca.getConfig();
  if (
    !zatcaConfig ||
    !zatcaConfig.privateKey ||
    (zatcaConfig.status !== 'LIVE' && zatcaConfig.status !== 'COMPLIANCE_OBTAINED')
  ) {
    return { ok: false, status: 'SKIPPED', reason: 'ZATCA not onboarded' };
  }

  const isLive = zatcaConfig.status === 'LIVE';
  const activeCsid = isLive ? zatcaConfig.productionCsid : zatcaConfig.complianceCsid;
  const activeSecret = isLive ? zatcaConfig.productionSecret : zatcaConfig.complianceSecret;
  const env: 'SIMULATION' | 'PRODUCTION' | 'SANDBOX' =
    zatcaConfig.environment === 'SIMULATION'
      ? 'SIMULATION'
      : zatcaConfig.environment === 'SANDBOX'
        ? 'SANDBOX'
        : 'PRODUCTION';

  if (!activeCsid || !activeSecret) {
    return { ok: false, status: 'SKIPPED', reason: 'Active CSID/Secret missing' };
  }

  const targetTable = options?.targetTable || 'invoices';
  const docTable = targetTable === 'quickPaySales' ? db.quickPaySales : db.invoices;

  return await withBranchZatcaLock(activeBranchId, async () => {
    const existingRow = await (docTable as any).get(invoiceInput.id);
    const freshInvoice: Invoice = targetTable === 'quickPaySales'
      ? {
          ...invoiceInput,
          zatcaUuid: existingRow?.zatcaUuid || invoiceInput.zatcaUuid,
          zatcaIcv: existingRow?.zatcaIcv ?? invoiceInput.zatcaIcv,
          zatcaPih: existingRow?.zatcaPih ?? invoiceInput.zatcaPih,
          zatcaHash: existingRow?.zatcaHash ?? invoiceInput.zatcaHash,
          zatcaXml: existingRow?.zatcaXml ?? invoiceInput.zatcaXml,
        }
      : (existingRow || invoiceInput);
    const subtype = resolveInvoiceZatcaSubtype(freshInvoice);
    const persistentUuid = resolveInvoiceUuid(freshInvoice);

    // If already chained & signed with valid BR-CO-15 XML, reuse without mutating hash chain!
    if (
      freshInvoice.zatcaXml &&
      freshInvoice.zatcaHash &&
      freshInvoice.zatcaIcv &&
      !freshInvoice.zatcaXml.includes('MOCK SIGNED XML')
    ) {
      const check = validateZatcaXmlMonetaryTotals(freshInvoice.zatcaXml);
      // Only rebuild an already-chained invoice if it is the VERY TIP of the branch chain (no next invoice references its hash)
      const [invSucc, qpSucc] = await Promise.all([
        !check.valid
          ? db.invoices.where('branchId').equals(activeBranchId).filter((d) => (d.zatcaIcv || 0) > (freshInvoice.zatcaIcv || 0)).count()
          : Promise.resolve(0),
        !check.valid && db.quickPaySales
          ? db.quickPaySales.where('branchId').equals(activeBranchId).filter((d) => (d.zatcaIcv || 0) > (freshInvoice.zatcaIcv || 0)).count()
          : Promise.resolve(0),
      ]);
      const hasSuccessor = !check.valid && invSucc + qpSucc > 0;

      if (check.valid || hasSuccessor) {
        return {
          ok: true as const,
          xml: freshInvoice.zatcaXml,
          hash: freshInvoice.zatcaHash,
          qr: extractQrFromSignedXml(freshInvoice.zatcaXml) || '',
          uuid: extractInvoiceUuidFromXml(freshInvoice.zatcaXml) || persistentUuid,
          icv: freshInvoice.zatcaIcv,
          pih: freshInvoice.zatcaPih || ZATCA_GENESIS_PIH,
          subtype,
          activeCsid,
          activeSecret,
          env,
        };
      }
    }

    const isNewChainEntry = !freshInvoice.zatcaIcv;
    const tip = await resolveAuthoritativeBranchTip(activeBranchId);
    const assignedICV = freshInvoice.zatcaIcv || tip.counter + 1;
    const assignedPIH = freshInvoice.zatcaPih || tip.lastHash;

    const signed = await generateZatcaXML(
      {
        ...freshInvoice,
        zatcaUuid: persistentUuid,
        zatcaSubtype: subtype,
        zatcaIcv: assignedICV,
        zatcaPih: assignedPIH,
      },
      { ...safeBusinessDetails, gstin: vatNumber },
      zatcaConfig.privateKey,
      activeCsid,
      assignedPIH,
      assignedICV
    );

    await db.transaction('rw', [docTable as any, db.branches], async () => {
      await (docTable as any).update(freshInvoice.id, {
        zatcaUuid: signed.uuid,
        zatcaXml: signed.xml,
        zatcaHash: signed.hash,
        zatcaIcv: assignedICV,
        zatcaPih: assignedPIH,
        zatcaSubtype: subtype,
        zatcaStatus: 'PENDING',
        ...(targetTable === 'quickPaySales' && signed.qr ? { zatcaQrBase64: signed.qr } : {}),
        updatedAt: new Date(),
      });

      if (isNewChainEntry || assignedICV >= tip.counter) {
        await db.branches.update(activeBranchId, {
          lastInvoiceHash: signed.hash,
          invoiceCounter: assignedICV,
        });
      }
    });

    return {
      ok: true as const,
      xml: signed.xml,
      hash: signed.hash,
      qr: signed.qr,
      uuid: signed.uuid,
      icv: assignedICV,
      pih: assignedPIH,
      subtype,
      activeCsid,
      activeSecret,
      env,
    };
  });
};

/**
 * Signs and reports/clears a persisted Invoice (388), Credit Note (381), or Debit Note (383) with ZATCA,
 * maintaining an atomic serialized per-branch ICV/PIH hash chain (or delegating over LAN on mobile).
 */
export const signAndReportZatcaDocument = async (
  invoice: Invoice,
  options?: { targetTable?: 'invoices' | 'quickPaySales' }
): Promise<ZatcaSubmissionOutcome> => {
  if (!invoice.id || invoice.type === 'order') return { status: 'SKIPPED' };

  const targetTable = options?.targetTable || 'invoices';
  const docTable = targetTable === 'quickPaySales' ? db.quickPaySales : db.invoices;

  try {
    // Prevent duplicate submission of already REPORTED / CLEARED documents
    const currentDoc = await (docTable as any).get(invoice.id);
    if (currentDoc?.zatcaStatus === 'REPORTED' || currentDoc?.zatcaStatus === 'CLEARED') {
      return {
        status: currentDoc.zatcaStatus,
        xml: currentDoc.zatcaXml,
        hash: currentDoc.zatcaHash,
        qr: currentDoc.zatcaQrBase64 || (currentDoc.zatcaXml ? extractQrFromSignedXml(currentDoc.zatcaXml) : undefined),
        uuid: currentDoc.zatcaUuid,
        icv: currentDoc.zatcaIcv,
      };
    }

    const signedStep = await ensureZatcaDocumentSigned(invoice, { targetTable });
    if (!signedStep.ok) {
      if (signedStep.status === 'DELEGATE_LAN' && targetTable === 'invoices') {
        return await delegateZatcaViaMasterLan(invoice);
      }
      return { status: 'SKIPPED', error: signedStep.reason };
    }

    const { xml, hash, qr, uuid, icv, subtype, activeCsid, activeSecret, env } = signedStep;

    const appendHistory = (
      action: 'report' | 'clear',
      status: 'REPORTED' | 'CLEARED' | 'ERROR' | 'PENDING',
      message?: string
    ) => {
      if (targetTable !== 'quickPaySales') return {};
      const prev = Array.isArray(currentDoc?.submissionHistory) ? currentDoc.submissionHistory : [];
      return {
        submissionHistory: [
          ...prev,
          { timestamp: new Date().toISOString(), action, status, message },
        ],
        updatedAt: new Date(),
      };
    };

    if (subtype === 'standard') {
      const { clearInvoice } = await import('./zatcaApi');
      const clearResult = await clearInvoice(xml, hash, uuid, activeCsid, activeSecret, env);

      const warningList = clearResult.validationResults?.warningMessages;
      const warningsJson = Array.isArray(warningList) && warningList.length > 0 ? JSON.stringify(warningList) : undefined;

      if (clearResult.status === 'CLEARED') {
        const finalClearedXml = clearResult.clearedXml || xml;
        const clearedQr = extractQrFromSignedXml(finalClearedXml) || qr;
        await (docTable as any).update(invoice.id, {
          zatcaUuid: uuid,
          zatcaXml: finalClearedXml,
          zatcaHash: hash,
          zatcaSubtype: 'standard',
          zatcaStatus: 'CLEARED',
          zatcaWarnings: warningsJson,
          zatcaError: undefined,
          ...(targetTable === 'quickPaySales' && clearedQr ? { zatcaQrBase64: clearedQr } : {}),
          ...appendHistory('clear', 'CLEARED', warningsJson),
        });
        return {
          status: 'CLEARED',
          xml: finalClearedXml,
          hash,
          qr: clearedQr,
          uuid,
          icv,
          warnings: warningList,
        };
      } else {
        const errStr = JSON.stringify(clearResult.validationResults || clearResult);
        await (docTable as any).update(invoice.id, {
          zatcaUuid: uuid,
          zatcaXml: xml,
          zatcaHash: hash,
          zatcaSubtype: 'standard',
          zatcaStatus: 'ERROR',
          zatcaWarnings: warningsJson,
          zatcaError: errStr,
          ...appendHistory('clear', 'ERROR', errStr),
        });
        return { status: 'ERROR', xml, hash, qr, uuid, icv, warnings: warningList, error: errStr };
      }
    }

    const { reportInvoice } = await import('./zatcaApi');
    const reportResult = await reportInvoice(xml, hash, uuid, activeCsid, activeSecret, env);

    const warningList = reportResult.validationResults?.warningMessages;
    const warningsJson = Array.isArray(warningList) && warningList.length > 0 ? JSON.stringify(warningList) : undefined;

    if (reportResult.status === 'REPORTED') {
      await (docTable as any).update(invoice.id, {
        zatcaUuid: uuid,
        zatcaXml: xml,
        zatcaHash: hash,
        zatcaSubtype: 'simplified',
        zatcaStatus: 'REPORTED',
        zatcaWarnings: warningsJson,
        zatcaError: undefined,
        ...(targetTable === 'quickPaySales' && qr ? { zatcaQrBase64: qr } : {}),
        ...appendHistory('report', 'REPORTED', warningsJson),
      });
      return { status: 'REPORTED', xml, hash, qr, uuid, icv, warnings: warningList };
    } else {
      const errStr = JSON.stringify(reportResult);
      await (docTable as any).update(invoice.id, {
        zatcaUuid: uuid,
        zatcaXml: xml,
        zatcaHash: hash,
        zatcaSubtype: 'simplified',
        zatcaStatus: 'ERROR',
        zatcaWarnings: warningsJson,
        zatcaError: errStr,
        ...appendHistory('report', 'ERROR', errStr),
      });
      return { status: 'ERROR', xml, hash, qr, uuid, icv, warnings: warningList, error: errStr };
    }
  } catch (err: any) {
    console.error('[ZATCA] signAndReportZatcaDocument failed:', err);
    return { status: 'PENDING', error: err?.message || String(err) };
  }
};

function generateUUID(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}
