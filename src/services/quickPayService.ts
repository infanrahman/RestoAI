import { v4 as uuidv4 } from 'uuid';
import {
  db,
  createRecordMetadata,
  softDeleteMetadata,
  getCurrentBranchId,
  type QuickPayLineItem,
  type QuickPaySale,
  type Invoice,
} from './db';
import { calculateLineItem } from '../utils/financials';
import { roundMoney } from './reports/businessOverviewService';
import { generateZatcaQR } from './zatca';
import { generateInvoicePDF } from './invoiceGenerator';
import { signAndReportZatcaDocument, type ZatcaSubmissionOutcome } from './zatcaXml';

export type QuickPayErrorCode =
  | 'QUICK_PAY_DISABLED'
  | 'QUICK_PAY_PERMISSION_DENIED'
  | 'QUICK_PAY_INVALID_INPUT'
  | 'QUICK_PAY_INVALID_TAX_CLASSIFICATION'
  | 'QUICK_PAY_NOT_FOUND'
  | 'QUICK_PAY_ISSUED_IMMUTABLE'
  | 'QUICK_PAY_ALREADY_CREDITED'
  | 'QUICK_PAY_INVALID_STATE';

export class QuickPayError extends Error {
  code: QuickPayErrorCode;
  constructor(code: QuickPayErrorCode, message: string) {
    super(message);
    this.name = 'QuickPayError';
    this.code = code;
  }
}

export const ZATCA_EXEMPTION_CODES: Record<'Z' | 'E' | 'O', { code: string; reason: string }[]> = {
  Z: [
    { code: 'VATEX-SA-32', reason: 'Export of goods' },
    { code: 'VATEX-SA-33', reason: 'Export of services' },
    { code: 'VATEX-SA-34-1', reason: 'International transport of goods' },
    { code: 'VATEX-SA-35', reason: 'Medicines and medical equipment' },
    { code: 'VATEX-SA-EDU', reason: 'Private education to citizen' },
    { code: 'VATEX-SA-HEA', reason: 'Private healthcare to citizen' },
  ],
  E: [
    { code: 'VATEX-SA-29', reason: 'Financial services mentioned in Article 29 of VAT Regulations' },
    { code: 'VATEX-SA-29-7', reason: 'Life insurance contract' },
    { code: 'VATEX-SA-30', reason: 'Real estate transactions mentioned in Article 30' },
  ],
  O: [
    { code: 'VATEX-SA-OOS', reason: 'Not subject to VAT (Out of scope)' },
  ],
};

export interface CreateQuickPayLineInput {
  name: string;
  quantity: number;
  unitPrice: number;
  taxCategory: 'S' | 'Z' | 'E' | 'O';
  taxRate?: number; // Defaults to 15 for 'S', 0 for Z/E/O
  taxType?: 'inclusive' | 'exclusive';
  taxExemptionCode?: string;
  taxExemptionReason?: string;
}

export interface CreateQuickPaySaleInput {
  customerName?: string;
  customerPhone?: string;
  customerVatNumber?: string;
  items: CreateQuickPayLineInput[];
  paymentMode: 'cash' | 'card' | 'upi';
  notes?: string;
  asDraft?: boolean; // Drafts can be deleted before issuance; issued invoices are permanently immutable
  branchId?: string;
  cashierId?: string;
  cashierName?: string;
  deviceId?: string;
  userRole?: string;
  userPermissions?: string[];
  sellerName?: string;
  sellerVatNumber?: string;
}

export interface QuickPayStatutoryTaxSummary {
  count: number;
  taxableCount: number;
  standard: { amount: number; vat: number };
  zero: { amount: number; vat: number };
  exempt: { amount: number; vat: number };
  outOfScope: { amount: number; vat: number };
  returnStandard: { amount: number; vat: number };
  returnZero: { amount: number; vat: number };
  returnExempt: { amount: number; vat: number };
  grossSales: number;
  outputVat: number;
  netSales: number;
}

// Serialized per-branch numbering lock to prevent concurrent invoice-number collisions
const branchSeqLocks = new Map<string, Promise<unknown>>();
async function withQuickPayBranchLock<T>(branchId: string, fn: () => Promise<T>): Promise<T> {
  const key = branchId || '__default__';
  const prev = branchSeqLocks.get(key) || Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  branchSeqLocks.set(key, prev.then(() => gate));
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (branchSeqLocks.get(key) === gate) {
      branchSeqLocks.delete(key);
    }
  }
}

export const isQuickPayEnabled = (): boolean => {
  if (typeof localStorage === 'undefined') return false;
  try {
    const raw = localStorage.getItem('appSettings');
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    return parsed?.enableQuickPay === true;
  } catch {
    return false;
  }
};

const assertQuickPayEnabled = () => {
  if (!isQuickPayEnabled()) {
    throw new QuickPayError(
      'QUICK_PAY_DISABLED',
      'Quick Pay Sales is disabled in Settings. Enable it under Settings → General to access this feature.'
    );
  }
};

const assertPermission = (
  action: 'use' | 'delete' | 'credit',
  userRole?: string,
  userPermissions?: string[]
) => {
  if (userRole === undefined && userPermissions === undefined) return;
  if (userRole === 'admin') return;
  const perms = userPermissions || [];
  if (action === 'use' && (perms.includes('sales_add') || perms.includes('pos_access') || perms.includes('quick_pay_use'))) {
    return;
  }
  if ((action === 'delete' || action === 'credit') && (perms.includes('sales_delete') || perms.includes('quick_pay_delete'))) {
    return;
  }
  throw new QuickPayError(
    'QUICK_PAY_PERMISSION_DENIED',
    `You do not have permission to ${action} Quick Pay Sales.`
  );
};

const validateTaxClassification = (line: CreateQuickPayLineInput) => {
  const cat = line.taxCategory;
  if (cat === 'S') {
    const rate = line.taxRate !== undefined ? Number(line.taxRate) : 15;
    if (!Number.isFinite(rate) || rate <= 0) {
      throw new QuickPayError(
        'QUICK_PAY_INVALID_TAX_CLASSIFICATION',
        `Standard-rated item "${line.name}" must have a positive VAT rate.`
      );
    }
    return { rate, code: undefined, reason: undefined };
  }

  const allowed = ZATCA_EXEMPTION_CODES[cat];
  const code = (line.taxExemptionCode || '').trim();
  const matched = allowed.find(c => c.code === code);
  if (!matched) {
    throw new QuickPayError(
      'QUICK_PAY_INVALID_TAX_CLASSIFICATION',
      `Item "${line.name}" with tax category "${cat}" requires a valid statutory ZATCA exemption code (${allowed.map(a => a.code).join(', ')}).`
    );
  }
  return {
    rate: 0,
    code: matched.code,
    reason: (line.taxExemptionReason || '').trim() || matched.reason,
  };
};

/**
 * Generates a collision-free invoice number across BOTH `db.quickPaySales` and `db.invoices`
 * inside a serialized branch lock, preserving all historical invoice numbers.
 */
export const generateUniqueQuickPayNumber = async (
  branchId: string,
  kind: 'invoice' | 'credit_note' | 'draft' = 'invoice'
): Promise<string> => {
  const now = new Date();
  const datePart = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
  const prefix =
    kind === 'draft'
      ? `QPDRF-${datePart}-`
      : kind === 'credit_note'
      ? `QPCN-${datePart}-`
      : `QP-${datePart}-`;

  const existingNumbers = new Set<string>();
  let maxSeq = 0;

  const [qpAll, invAll] = await Promise.all([
    db.quickPaySales.where('branchId').equals(branchId).toArray(),
    db.invoices.where('branchId').equals(branchId).toArray(),
  ]);

  for (const row of [...qpAll, ...invAll]) {
    const num = (row.invoiceNumber || '').trim();
    if (!num) continue;
    existingNumbers.add(num.toUpperCase());
    if (num.toUpperCase().startsWith(prefix.toUpperCase())) {
      const tail = num.slice(prefix.length).replace(/\D/g, '');
      const parsed = parseInt(tail, 10);
      if (!isNaN(parsed) && parsed > maxSeq) maxSeq = parsed;
    }
  }

  let next = maxSeq + 1;
  let candidate = `${prefix}${String(next).padStart(4, '0')}`;
  while (existingNumbers.has(candidate.toUpperCase())) {
    next += 1;
    candidate = `${prefix}${String(next).padStart(4, '0')}`;
  }
  return candidate;
};

/** Maps a QuickPaySale into the canonical Invoice structure used by ZATCA XML & PDF printing. */
export const toPrintableInvoice = (sale: QuickPaySale): Invoice => {
  const isCreditNote = sale.documentType === 'credit_note';
  return {
    id: sale.id,
    branchId: sale.branchId,
    invoiceNumber: sale.invoiceNumber,
    customerName: sale.customerName,
    customerPhone: sale.customerPhone,
    customerVatNumber: sale.customerVatNumber,
    items: sale.items.map(it => ({
      itemId: it.id,
      name: it.name,
      quantity: it.quantity,
      price: it.unitPrice,
      total: it.total,
      taxType: it.taxType,
      taxRate: it.taxRate,
      taxAmount: it.taxAmount,
      netAmount: it.netAmount,
      zatcaTaxCategory: it.taxCategory,
      zatcaExemptionCode: it.taxExemptionCode,
      zatcaExemptionReason: it.taxExemptionReason,
    })),
    subTotal: sale.subTotal,
    netAmount: sale.subTotal,
    taxAmount: sale.taxAmount,
    discountAmount: 0,
    grandTotal: sale.grandTotal,
    paidAmount: sale.grandTotal,
    remainingAmount: 0,
    paymentMode: sale.paymentMode,
    paymentStatus: 'paid',
    type: isCreditNote ? 'return' : 'invoice',
    originalInvoiceNumber: sale.originalInvoiceNumber,
    zatcaReason: sale.creditReason,
    status: sale.status === 'draft' ? 'draft' : 'completed',
    notes: sale.notes ? `[Quick Pay] ${sale.notes}` : '[Quick Pay]',
    createdAt: new Date(sale.createdAt),
    updatedAt: new Date(sale.updatedAt || sale.createdAt),
    zatcaUuid: sale.zatcaUuid,
    zatcaIcv: sale.zatcaIcv,
    zatcaPih: sale.zatcaPih,
    zatcaHash: sale.zatcaHash,
    zatcaXml: sale.zatcaXml,
    zatcaSubtype: sale.zatcaSubtype,
    zatcaStatus: sale.zatcaStatus === 'NOT_APPLICABLE' ? undefined : sale.zatcaStatus,
    cashierId: sale.cashierId,
    cashierName: sale.cashierName,
  };
};

const isIssuedRecord = (sale: QuickPaySale): boolean =>
  sale.status !== 'draft' || Boolean(sale.issuedAt);

const resolveZatcaSubtype = (customerVatNumber?: string): 'standard' | 'simplified' => {
  const cleanVat = (customerVatNumber || '').replace(/\D/g, '');
  return cleanVat.length === 15 ? 'standard' : 'simplified';
};

export const quickPayService = {
  isEnabled: isQuickPayEnabled,

  async createSale(input: CreateQuickPaySaleInput): Promise<QuickPaySale> {
    assertQuickPayEnabled();
    assertPermission('use', input.userRole, input.userPermissions);

    if (!input.items || input.items.length === 0) {
      throw new QuickPayError('QUICK_PAY_INVALID_INPUT', 'At least one manual item or service is required.');
    }

    const branchId = input.branchId || getCurrentBranchId();
    const isDraft = Boolean(input.asDraft);

    const computedLines: QuickPayLineItem[] = input.items.map(raw => {
      const name = (raw.name || '').trim();
      const quantity = Number(raw.quantity) || 0;
      const unitPrice = Number(raw.unitPrice) || 0;
      if (!name || quantity <= 0 || unitPrice <= 0) {
        throw new QuickPayError(
          'QUICK_PAY_INVALID_INPUT',
          'Each Quick Pay line item requires a name, positive quantity, and positive unit price.'
        );
      }

      const { rate, code, reason } = validateTaxClassification(raw);
      const taxType = raw.taxType || 'inclusive';
      const calc = calculateLineItem({
        price: unitPrice,
        quantity,
        taxRate: rate,
        taxType,
        discount: 0,
        discountType: 'fixed',
      });

      return {
        id: uuidv4(),
        name,
        quantity,
        unitPrice: roundMoney(unitPrice),
        taxType,
        taxRate: rate,
        taxCategory: raw.taxCategory,
        taxExemptionCode: code,
        taxExemptionReason: reason,
        netAmount: roundMoney(calc.taxableAmount),
        taxAmount: roundMoney(calc.taxAmount),
        total: roundMoney(calc.total),
      };
    });

    const subTotal = roundMoney(computedLines.reduce((s, l) => s + l.netAmount, 0));
    const taxAmount = roundMoney(computedLines.reduce((s, l) => s + l.taxAmount, 0));
    const grandTotal = roundMoney(computedLines.reduce((s, l) => s + l.total, 0));
    const isTaxable = computedLines.some(l => l.taxCategory === 'S' && l.taxRate > 0);
    const zatcaUuid = uuidv4();
    const zatcaSubtype = resolveZatcaSubtype(input.customerVatNumber);

    let sellerName = input.sellerName || '';
    let sellerVat = input.sellerVatNumber || '';
    if ((!sellerName || !sellerVat) && typeof localStorage !== 'undefined') {
      try {
        const bp = JSON.parse(localStorage.getItem('businessDetails') || localStorage.getItem('businessProfile') || '{}');
        sellerName = sellerName || bp.name || bp.shopName || bp.businessName || 'Business';
        sellerVat = sellerVat || bp.vatNo || bp.vatNumber || bp.gstin || '';
      } catch {
        // ignore
      }
    }

    return await withQuickPayBranchLock(branchId, async () => {
      const now = new Date();
      const invoiceNumber = await generateUniqueQuickPayNumber(branchId, isDraft ? 'draft' : 'invoice');
      const zatcaQrBase64 =
        !isDraft && sellerVat && isTaxable
          ? await generateZatcaQR(sellerName || 'Business', sellerVat, now.toISOString(), grandTotal.toFixed(2), taxAmount.toFixed(2))
          : undefined;

      const record: QuickPaySale = {
        ...createRecordMetadata(),
        branchId,
        invoiceNumber,
        documentType: 'invoice',
        customerName: (input.customerName || '').trim() || 'Walk-in Customer',
        customerPhone: (input.customerPhone || '').trim() || undefined,
        customerVatNumber: (input.customerVatNumber || '').trim() || undefined,
        items: computedLines,
        subTotal,
        taxAmount,
        grandTotal,
        paymentMode: input.paymentMode,
        status: isDraft ? 'draft' : 'issued',
        issuedAt: isDraft ? undefined : now,
        notes: (input.notes || '').trim() || undefined,
        cashierId: input.cashierId,
        cashierName: input.cashierName,
        deviceId: input.deviceId,
        createdAt: now,
        isTaxable,
        zatcaUuid,
        zatcaSubtype,
        zatcaStatus: isDraft ? 'NOT_APPLICABLE' : isTaxable ? 'PENDING' : 'NOT_APPLICABLE',
        zatcaQrBase64,
        submissionHistory: [],
      };

      await db.quickPaySales.add(record);

      await db.activityLogs.add({
        ...createRecordMetadata(),
        branchId,
        userId: input.cashierId || 'system',
        username: input.cashierName || 'system',
        action: isDraft ? 'quick_pay_draft_create' : 'quick_pay_issue',
        details: `${isDraft ? 'Saved Quick Pay draft' : 'Issued Quick Pay'} ${invoiceNumber} (${grandTotal.toFixed(2)}, VAT ${taxAmount.toFixed(2)}, ${computedLines.length} manual items)`,
        timestamp: now,
      } as any);

      return record;
    });
  },

  /** Converts a Quick Pay draft into an immutable issued electronic invoice. */
  async issueDraft(
    draftId: string,
    actor: { userId?: string; username?: string; userRole?: string; userPermissions?: string[]; sellerName?: string; sellerVatNumber?: string }
  ): Promise<QuickPaySale> {
    assertQuickPayEnabled();
    assertPermission('use', actor.userRole, actor.userPermissions);

    const draft = await db.quickPaySales.get(draftId);
    if (!draft || draft.deletedAt) {
      throw new QuickPayError('QUICK_PAY_NOT_FOUND', 'Quick Pay draft not found.');
    }
    if (isIssuedRecord(draft)) {
      throw new QuickPayError('QUICK_PAY_INVALID_STATE', `Quick Pay ${draft.invoiceNumber} is already issued.`);
    }

    return await withQuickPayBranchLock(draft.branchId, async () => {
      const now = new Date();
      const invoiceNumber = await generateUniqueQuickPayNumber(draft.branchId, 'invoice');
      let sellerName = actor.sellerName || '';
      let sellerVat = actor.sellerVatNumber || '';
      if ((!sellerName || !sellerVat) && typeof localStorage !== 'undefined') {
        try {
          const bp = JSON.parse(localStorage.getItem('businessDetails') || localStorage.getItem('businessProfile') || '{}');
          sellerName = sellerName || bp.name || bp.shopName || bp.businessName || 'Business';
          sellerVat = sellerVat || bp.vatNo || bp.vatNumber || bp.gstin || '';
        } catch {
          // ignore
        }
      }

      const zatcaQrBase64 =
        sellerVat && draft.isTaxable
          ? await generateZatcaQR(sellerName || 'Business', sellerVat, now.toISOString(), draft.grandTotal.toFixed(2), draft.taxAmount.toFixed(2))
          : draft.zatcaQrBase64;

      const updates: Partial<QuickPaySale> = {
        invoiceNumber,
        status: 'issued',
        issuedAt: now,
        zatcaStatus: draft.isTaxable ? 'PENDING' : 'NOT_APPLICABLE',
        zatcaQrBase64,
        updatedAt: now,
      };

      await db.quickPaySales.update(draftId, updates);
      await db.activityLogs.add({
        ...createRecordMetadata(),
        branchId: draft.branchId,
        userId: actor.userId || 'system',
        username: actor.username || 'system',
        action: 'quick_pay_issue',
        details: `Issued draft ${draft.invoiceNumber} as ${invoiceNumber} (${draft.grandTotal.toFixed(2)})`,
        timestamp: now,
      } as any);

      return { ...draft, ...updates };
    });
  },

  /**
   * Issues an immutable 381 Credit Note referencing an issued Quick Pay invoice.
   * Preserves original invoice data, XML, and QR evidence untouched.
   */
  async issueCreditNote(
    originalSaleId: string,
    actor: { reason: string; userId?: string; username?: string; userRole?: string; userPermissions?: string[]; sellerName?: string; sellerVatNumber?: string }
  ): Promise<QuickPaySale> {
    assertQuickPayEnabled();
    assertPermission('credit', actor.userRole, actor.userPermissions);

    const reason = (actor.reason || '').trim();
    if (!reason) {
      throw new QuickPayError('QUICK_PAY_INVALID_INPUT', 'A statutory reason (InstructionNote) is required to issue a credit note.');
    }

    const original = await db.quickPaySales.get(originalSaleId);
    if (!original || original.deletedAt) {
      throw new QuickPayError('QUICK_PAY_NOT_FOUND', 'Original Quick Pay invoice not found.');
    }
    if (!isIssuedRecord(original)) {
      throw new QuickPayError('QUICK_PAY_INVALID_STATE', 'Draft transactions cannot be credited; delete the draft instead.');
    }
    if (original.documentType === 'credit_note') {
      throw new QuickPayError('QUICK_PAY_INVALID_STATE', 'Cannot issue a credit note against another credit note.');
    }
    if (original.status === 'credited') {
      throw new QuickPayError('QUICK_PAY_ALREADY_CREDITED', `Quick Pay ${original.invoiceNumber} has already been credited.`);
    }

    return await withQuickPayBranchLock(original.branchId, async () => {
      const now = new Date();
      const cnNumber = await generateUniqueQuickPayNumber(original.branchId, 'credit_note');
      const zatcaUuid = uuidv4();

      const creditNote: QuickPaySale = {
        ...createRecordMetadata(),
        branchId: original.branchId,
        invoiceNumber: cnNumber,
        documentType: 'credit_note',
        customerName: original.customerName,
        customerPhone: original.customerPhone,
        customerVatNumber: original.customerVatNumber,
        items: original.items.map(it => ({ ...it, id: uuidv4() })),
        subTotal: original.subTotal,
        taxAmount: original.taxAmount,
        grandTotal: original.grandTotal,
        paymentMode: original.paymentMode,
        status: 'issued',
        issuedAt: now,
        originalSaleId: original.id,
        originalInvoiceNumber: original.invoiceNumber,
        creditReason: reason,
        notes: `Credit Note for ${original.invoiceNumber}: ${reason}`,
        cashierId: actor.userId,
        cashierName: actor.username,
        createdAt: now,
        isTaxable: original.isTaxable,
        zatcaUuid,
        zatcaSubtype: original.zatcaSubtype || resolveZatcaSubtype(original.customerVatNumber),
        zatcaStatus: original.isTaxable ? 'PENDING' : 'NOT_APPLICABLE',
        submissionHistory: [],
      };

      await db.transaction('rw', [db.quickPaySales, db.activityLogs], async () => {
        await db.quickPaySales.add(creditNote);
        // Preserve original invoice amounts, items, XML, hash, and QR untouched; only mark status = 'credited'
        await db.quickPaySales.update(original.id, {
          status: 'credited',
          updatedAt: now,
        });
        await db.activityLogs.add({
          ...createRecordMetadata(),
          branchId: original.branchId,
          userId: actor.userId || 'system',
          username: actor.username || 'system',
          action: 'quick_pay_credit_note',
          details: `Issued Credit Note ${cnNumber} for ${original.invoiceNumber} (${original.grandTotal.toFixed(2)}) — Reason: ${reason}`,
          timestamp: now,
        } as any);
      });

      return creditNote;
    });
  },

  /** Submits an issued taxable Quick Pay invoice or credit note to ZATCA Phase 2 (Clearance for B2B, Reporting for B2C). */
  async submitToZatca(saleId: string): Promise<ZatcaSubmissionOutcome> {
    const sale = await db.quickPaySales.get(saleId);
    if (!sale || sale.deletedAt) {
      throw new QuickPayError('QUICK_PAY_NOT_FOUND', 'Quick Pay transaction not found.');
    }
    if (!isIssuedRecord(sale) || !sale.isTaxable) {
      return { status: 'SKIPPED', error: 'Draft or non-taxable transaction does not require ZATCA Phase 2 submission.' };
    }
    if (sale.zatcaStatus === 'REPORTED' || sale.zatcaStatus === 'CLEARED') {
      return {
        status: sale.zatcaStatus,
        xml: sale.zatcaXml,
        hash: sale.zatcaHash,
        qr: sale.zatcaQrBase64,
        uuid: sale.zatcaUuid,
        icv: sale.zatcaIcv,
      };
    }

    const printable = toPrintableInvoice(sale);
    return await signAndReportZatcaDocument(printable, { targetTable: 'quickPaySales' });
  },

  async listSales(options: {
    branchId?: string;
    isMaster?: boolean;
    search?: string;
    startDate?: Date;
    endDate?: Date;
    userRole?: string;
    userPermissions?: string[];
  } = {}): Promise<QuickPaySale[]> {
    assertQuickPayEnabled();
    assertPermission('use', options.userRole, options.userPermissions);

    const branchId = options.branchId || getCurrentBranchId();
    const source = options.isMaster
      ? db.quickPaySales
      : db.quickPaySales.where('branchId').equals(branchId);

    const rows = await source.filter(q => !q.deletedAt).toArray();
    const qLower = (options.search || '').trim().toLowerCase();

    return rows
      .filter(sale => {
        const d = new Date(sale.createdAt);
        if (options.startDate && d < options.startDate) return false;
        if (options.endDate && d > options.endDate) return false;
        if (qLower) {
          const matchesHeader =
            sale.invoiceNumber.toLowerCase().includes(qLower) ||
            (sale.customerName || '').toLowerCase().includes(qLower) ||
            (sale.customerPhone || '').toLowerCase().includes(qLower) ||
            (sale.originalInvoiceNumber || '').toLowerCase().includes(qLower);
          const matchesItem = (sale.items || []).some(it => it.name.toLowerCase().includes(qLower));
          return matchesHeader || matchesItem;
        }
        return true;
      })
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  },

  /**
   * Strict statutory immutability:
   * - ONLY unissued drafts (`status === 'draft'` and `!issuedAt`) may be deleted.
   * - ANY issued invoice (whether PENDING, ERROR/rejected, REPORTED, CLEARED, or NOT_APPLICABLE)
   *   MUST NEVER be deleted — use `issueCreditNote()` instead.
   */
  async deleteSale(
    id: string,
    actor: { userId?: string; username?: string; reason?: string; userRole?: string; userPermissions?: string[] }
  ): Promise<void> {
    assertQuickPayEnabled();
    assertPermission('delete', actor.userRole, actor.userPermissions);

    const sale = await db.quickPaySales.get(id);
    if (!sale || sale.deletedAt) {
      throw new QuickPayError('QUICK_PAY_NOT_FOUND', 'Quick Pay transaction not found.');
    }

    if (isIssuedRecord(sale)) {
      throw new QuickPayError(
        'QUICK_PAY_ISSUED_IMMUTABLE',
        `Issued Quick Pay ${sale.invoiceNumber} (${sale.zatcaStatus}) cannot be deleted or altered. Issue a Credit Note instead to preserve statutory records.`
      );
    }

    const reason = (actor.reason || '').trim() || 'Draft discarded before issuance';
    await db.quickPaySales.update(id, {
      ...softDeleteMetadata(),
      status: 'voided',
      deletedBy: actor.username || actor.userId || 'user',
      deleteReason: reason,
    });

    await db.activityLogs.add({
      ...createRecordMetadata(),
      branchId: sale.branchId,
      userId: actor.userId || 'system',
      username: actor.username || 'system',
      action: 'quick_pay_draft_delete',
      details: `Deleted unissued Quick Pay draft ${sale.invoiceNumber} (${sale.grandTotal.toFixed(2)}) — Reason: ${reason}`,
      timestamp: new Date(),
    } as any);
  },

  /** Always reproduces the exact original issued invoice (including preserved UUID, ICV, QR & Credit Note reference). */
  async reprintSale(sale: QuickPaySale, businessDetails: any): Promise<void> {
    assertQuickPayEnabled();
    const fresh = (await db.quickPaySales.get(sale.id)) || sale;
    await generateInvoicePDF(toPrintableInvoice(fresh), businessDetails);
  },

  /**
   * Statutory VAT summary for issued Quick Pay invoices and credit notes.
   * Properly classifies S (standard), Z (zero-rated), E (exempt), and O (out-of-scope — never treated as taxable).
   * Remains available for statutory VAT reporting even if the Quick Pay UI toggle is later disabled.
   */
  async getStatutoryTaxSummary(
    start: Date,
    end: Date,
    branchId?: string,
    isMaster = false
  ): Promise<QuickPayStatutoryTaxSummary> {
    const activeBranch = branchId || getCurrentBranchId();
    const source = isMaster
      ? db.quickPaySales
      : db.quickPaySales.where('branchId').equals(activeBranch);

    const rows = await source
      .filter(q => {
        if (q.deletedAt || q.status === 'draft' || q.status === 'voided') return false;
        const d = new Date(q.issuedAt || q.createdAt);
        return d >= start && d <= end;
      })
      .toArray();

    const summary: QuickPayStatutoryTaxSummary = {
      count: rows.length,
      taxableCount: 0,
      standard: { amount: 0, vat: 0 },
      zero: { amount: 0, vat: 0 },
      exempt: { amount: 0, vat: 0 },
      outOfScope: { amount: 0, vat: 0 },
      returnStandard: { amount: 0, vat: 0 },
      returnZero: { amount: 0, vat: 0 },
      returnExempt: { amount: 0, vat: 0 },
      grossSales: 0,
      outputVat: 0,
      netSales: 0,
    };

    for (const r of rows) {
      const isCredit = r.documentType === 'credit_note';
      if (r.isTaxable) summary.taxableCount += 1;

      for (const line of r.items || []) {
        const net = roundMoney(line.netAmount || 0);
        const vat = roundMoney(line.taxAmount || 0);
        if (line.taxCategory === 'S') {
          if (isCredit) {
            summary.returnStandard.amount = roundMoney(summary.returnStandard.amount + net);
            summary.returnStandard.vat = roundMoney(summary.returnStandard.vat + vat);
          } else {
            summary.standard.amount = roundMoney(summary.standard.amount + net);
            summary.standard.vat = roundMoney(summary.standard.vat + vat);
          }
        } else if (line.taxCategory === 'Z') {
          if (isCredit) {
            summary.returnZero.amount = roundMoney(summary.returnZero.amount + net);
          } else {
            summary.zero.amount = roundMoney(summary.zero.amount + net);
          }
        } else if (line.taxCategory === 'E') {
          if (isCredit) {
            summary.returnExempt.amount = roundMoney(summary.returnExempt.amount + net);
          } else {
            summary.exempt.amount = roundMoney(summary.exempt.amount + net);
          }
        } else if (line.taxCategory === 'O') {
          // Out-of-scope: tracked separately, NEVER included in taxable VAT sales
          summary.outOfScope.amount = roundMoney(summary.outOfScope.amount + (isCredit ? -net : net));
        }
      }
    }

    const netStd = roundMoney(summary.standard.amount - summary.returnStandard.amount);
    const netZero = roundMoney(summary.zero.amount - summary.returnZero.amount);
    const netVat = roundMoney(summary.standard.vat - summary.returnStandard.vat);

    summary.netSales = roundMoney(netStd + netZero);
    summary.outputVat = netVat;
    summary.grossSales = roundMoney(summary.netSales + summary.outputVat);

    return summary;
  },
};
