/**
 * Authoritative financial calculation pipeline for consistent VAT and total handling.
 * Enforces ZATCA Phase 2 / EN 16931 rules (BR-CO-10..16, BR-S-08..09, BR-KSA-50..51)
 * using deterministic Half-Up decimal rounding and integer-halala (1 SAR = 100 halalas) arithmetic.
 */

export type ZatcaTaxCategory = 'S' | 'Z' | 'E' | 'O';

export const ZATCA_EXEMPTION_PRESETS: Record<'Z' | 'E' | 'O', { code: string; reason: string; label: string }[]> = {
  Z: [
    { code: 'VATEX-SA-32', reason: 'Export of goods', label: 'Export of goods (VATEX-SA-32)' },
    { code: 'VATEX-SA-33', reason: 'Export of services', label: 'Export of services (VATEX-SA-33)' },
    { code: 'VATEX-SA-34-1', reason: 'International transport of Goods', label: 'International transport (VATEX-SA-34-1)' },
    { code: 'VATEX-SA-35', reason: 'Medicines and medical equipment', label: 'Qualifying medicines & medical equipment (VATEX-SA-35)' },
    { code: 'VATEX-SA-36', reason: 'Qualifying metals', label: 'Qualifying investment metals (VATEX-SA-36)' },
    { code: 'VATEX-SA-EDU', reason: 'Private education to citizen', label: 'Private education to Saudi citizen (VATEX-SA-EDU)' },
    { code: 'VATEX-SA-HEA', reason: 'Private healthcare to citizen', label: 'Private healthcare to Saudi citizen (VATEX-SA-HEA)' },
  ],
  E: [
    { code: 'VATEX-SA-29', reason: 'Financial services mentioned in Article 29 of the VAT Regulations', label: 'Financial services — Art. 29 (VATEX-SA-29)' },
    { code: 'VATEX-SA-29-7', reason: 'Life insurance services mentioned in Article 29 of the VAT Regulations', label: 'Life insurance — Art. 29(7) (VATEX-SA-29-7)' },
    { code: 'VATEX-SA-30', reason: 'Real estate transactions mentioned in Article 30 of the VAT Regulations', label: 'Residential real estate — Art. 30 (VATEX-SA-30)' },
  ],
  O: [
    { code: 'VATEX-SA-OOS', reason: 'Not subject to VAT', label: 'Out of scope / Not subject to VAT (VATEX-SA-OOS)' },
  ],
};

export const resolveZatcaExemptionMeta = (
  category: ZatcaTaxCategory,
  code?: string,
  reason?: string
): { exemptionCode?: string; exemptionReason?: string } => {
  if (category === 'S') return {};
  const presets = ZATCA_EXEMPTION_PRESETS[category];
  const matched = code ? presets.find((p) => p.code === code) : undefined;
  const resolvedCode = (code && code.trim()) || presets[0].code;
  const resolvedReason = (reason && reason.trim()) || matched?.reason || presets[0].reason;
  return {
    exemptionCode: resolvedCode,
    exemptionReason: resolvedReason,
  };
};

export interface LineItem {
  name?: string;
  arabicName?: string;
  price: number;
  quantity: number;
  discount?: number; // Percentage or fixed amount
  discountType?: 'percentage' | 'fixed';
  charge?: number; // Optional line-level charge (percentage or fixed)
  chargeType?: 'percentage' | 'fixed';
  taxRate: number;
  taxType: 'inclusive' | 'exclusive';
  zatcaTaxCategory?: ZatcaTaxCategory;
  zatcaExemptionCode?: string;
  zatcaExemptionReason?: string;
  netAmount?: number; // Fallback only when price is 0/omitted
}

export interface LineResult {
  grossTaxable: number; // Gross line amount before line discount/charge (2 decimals)
  taxableAmount: number; // BT-131: LineExtensionAmount (2 decimals)
  taxAmount: number; // KSA-11: Line VAT amount (2 decimals)
  discountAmount: number; // BT-136: Line allowance amount (2 decimals)
  chargeAmount: number; // BT-141: Line charge amount (2 decimals)
  total: number; // KSA-12: RoundingAmount = taxableAmount + taxAmount (2 decimals)
  unitPriceTaxable: number; // BT-146: PriceAmount before tax (2 to 6 decimals)
  taxRate: number; // Effective VAT percentage (e.g. 15 or 0)
  taxCategory: ZatcaTaxCategory; // UN/ECE 5305 category ('S', 'Z', 'E', 'O')
  taxExemptionCode?: string; // Mandatory VATEX-SA-* code when category is Z/E/O
  taxExemptionReason?: string; // Mandatory exemption reason text when category is Z/E/O
}

export interface TaxCategoryBreakdown {
  category: ZatcaTaxCategory;
  rate: number;
  exemptionCode?: string;
  exemptionReason?: string;
  taxableAmount: number; // BT-116: Category taxable base (2 decimals)
  taxAmount: number; // BT-117: Category VAT amount = round(BT-116 * rate / 100) (2 decimals)
  allowanceAmount: number; // Document-level allowance allocated to this category (2 decimals)
  chargeAmount: number; // Document-level charge allocated to this category (2 decimals)
}

export interface DocumentTotalsResult {
  lineExtensionTotal: number; // BT-106: Sum of InvoiceLine/LineExtensionAmount (BT-131)
  lineDiscountTotal: number; // Sum of line-level discounts (BT-136)
  lineChargeTotal: number; // Sum of line-level charges (BT-141)
  allowanceTotalAmount: number; // BT-107: Document-level AllowanceTotalAmount
  chargeTotalAmount: number; // BT-108: Document-level ChargeTotalAmount
  subTotal: number; // BT-109: TaxExclusiveAmount = BT-106 - BT-107 + BT-108
  taxExclusiveAmount: number; // BT-109: Alias for subTotal
  taxAmount: number; // BT-110: Document TaxAmount = sum(BT-117)
  discountAmount: number; // Total discount (line discounts + document allowance)
  grandTotal: number; // BT-112: TaxInclusiveAmount = BT-109 + BT-110 (BR-CO-15)
  taxInclusiveAmount: number; // BT-112: Alias for grandTotal
  prepaidAmount: number; // BT-113: PrepaidAmount (0.00)
  payableAmount: number; // BT-115: PayableAmount = BT-112 - BT-113
  balance: number; // Alias for payableAmount
  taxSubtotals: TaxCategoryBreakdown[]; // BG-23: VAT breakdown grouped by category/rate
}

/**
 * Resolves the effective VAT rate for an item given global tax settings.
 * - Returns 0 when global `applyTax` is disabled or the item is explicitly marked `taxExempt`.
 * - Uses the item's positive `taxRate` when set (> 0).
 * - Falls back to `globalTaxRate` when `applyTax` is enabled and the item has no explicit rate (0/undefined).
 */
export const resolveEffectiveItemTaxRate = (
  item: { taxRate?: number | null; taxExempt?: boolean; zatcaTaxCategory?: ZatcaTaxCategory },
  globalTaxRate: number = 15,
  applyTax: boolean = true
): number => {
  if (!applyTax) return 0;
  if (item.taxExempt) return 0;
  if (item.zatcaTaxCategory && item.zatcaTaxCategory !== 'S') return 0;
  if (item.taxRate !== undefined && item.taxRate !== null && Number(item.taxRate) === 0 && item.zatcaTaxCategory) {
    return 0;
  }
  if (item.taxRate !== undefined && item.taxRate !== null && Number(item.taxRate) > 0) {
    return Number(item.taxRate);
  }
  return Number(globalTaxRate) > 0 ? Number(globalTaxRate) : 0;
};

/**
 * Deterministic Half-Up decimal rounding to `decimals` places.
 * Normalizes IEEE-754 binary float representation noise before shifting,
 * so halfway values (e.g. 1.305, 0.345, 35.855) always round half-up away from zero.
 */
export const roundPrecision = (num: number, decimals: number = 2): number => {
  if (!Number.isFinite(num) || num === 0) return 0;
  const sign = num < 0 ? -1 : 1;
  const cleanAbs = Number(Math.abs(num).toFixed(Math.min(12, decimals + 8)));
  const scaled = Number(`${cleanAbs}e${decimals}`);
  const roundedInt = Math.floor(scaled + 0.5);
  return sign * Number(`${roundedInt}e-${decimals}`);
};

/**
 * Rounds a monetary SAR amount to exactly 2 decimal places (1 halala precision) using Half-Up.
 */
export const round = (num: number): number => {
  return roundPrecision(num, 2);
};

/**
 * Converts a SAR amount to integer halalas (1 SAR = 100 halalas).
 */
export const toHalala = (sar: number): number => {
  if (!Number.isFinite(sar) || sar === 0) return 0;
  const sign = sar < 0 ? -1 : 1;
  const cleanAbs = Number(Math.abs(sar).toFixed(8));
  return sign * Math.floor(Number(`${cleanAbs}e2`) + 0.5);
};

/**
 * Converts integer halalas back to a 2-decimal SAR number.
 */
export const fromHalala = (halala: number): number => {
  if (!Number.isFinite(halala) || halala === 0) return 0;
  return Number((Math.round(halala) / 100).toFixed(2));
};

/**
 * Formats a SAR number as a 2-decimal string ("0.00") for UBL XML serialization.
 */
export const formatSar = (sar: number): string => {
  return fromHalala(toHalala(sar)).toFixed(2);
};

/**
 * Calculates authoritative financial values for a single line item.
 *
 * Rules enforced:
 * - Gross line tax-exclusive amount = round2(unitPriceExcl * quantity)
 * - BT-131 (LineExtensionAmount / taxableAmount) = grossTaxable - lineDiscount + lineCharge
 * - KSA-11 (Line TaxAmount / taxAmount) = round2(BT-131 * (taxRate / 100)) [BR-KSA-50]
 * - KSA-12 (Line RoundingAmount / total) = BT-131 + KSA-11 [BR-KSA-51]
 * - BT-146 (PriceAmount / unitPriceTaxable): 2 decimals when exact for quantity, up to 6 decimals
 *   when needed so that round2(PriceAmount * quantity) === grossTaxable [BR-KSA-EN16931-11].
 */
export const calculateLineItem = (item: LineItem, applyTax: boolean = true): LineResult => {
  const {
    price = 0,
    quantity = 0,
    discount = 0,
    discountType = 'percentage',
    charge = 0,
    chargeType = 'fixed',
    taxRate = 0,
    taxType = 'exclusive',
    zatcaTaxCategory,
    zatcaExemptionCode,
    zatcaExemptionReason,
    netAmount,
  } = item;

  const isExplicitZeroCategory = zatcaTaxCategory === 'Z' || zatcaTaxCategory === 'E' || zatcaTaxCategory === 'O';
  const effectiveTaxRate = applyTax && !isExplicitZeroCategory && taxRate > 0 ? taxRate : 0;
  const resolvedCategory: ZatcaTaxCategory =
    effectiveTaxRate > 0
      ? 'S'
      : (zatcaTaxCategory === 'Z' || zatcaTaxCategory === 'E' || zatcaTaxCategory === 'O' ? zatcaTaxCategory : 'Z');
  const exemptionMeta = resolveZatcaExemptionMeta(resolvedCategory, zatcaExemptionCode, zatcaExemptionReason);
  const vatDecimal = effectiveTaxRate / 100;

  // 1. Determine raw tax-exclusive unit price
  // IMPORTANT: When `price > 0` is present, always derive from `price` and `taxType`.
  // Never divide an already-extracted `netAmount` by (1 + vatDecimal) a second time.
  let rawUnitPriceExcl: number;
  if (price > 0) {
    if (effectiveTaxRate > 0 && taxType === 'inclusive') {
      rawUnitPriceExcl = price / (1 + vatDecimal);
    } else {
      rawUnitPriceExcl = price;
    }
  } else if (netAmount !== undefined && netAmount !== null && quantity > 0) {
    // Fallback only when unit price is 0/omitted: netAmount on persisted items is already tax-exclusive
    rawUnitPriceExcl = netAmount / quantity;
  } else {
    rawUnitPriceExcl = 0;
  }

  // 2. Gross tax-exclusive line amount (rounded to 2 decimals / integer halalas)
  const grossTaxable = round(rawUnitPriceExcl * quantity);
  const grossTaxableHalala = toHalala(grossTaxable);

  // 3. Determine BT-146 PriceAmount so round2(PriceAmount * quantity) === grossTaxable
  let unitPriceTaxable: number;
  if (quantity <= 0) {
    unitPriceTaxable = round(rawUnitPriceExcl);
  } else {
    const candidate2Dec = roundPrecision(rawUnitPriceExcl, 2);
    if (toHalala(round(candidate2Dec * quantity)) === grossTaxableHalala) {
      unitPriceTaxable = candidate2Dec;
    } else {
      const candidate4Dec = roundPrecision(rawUnitPriceExcl, 4);
      if (toHalala(round(candidate4Dec * quantity)) === grossTaxableHalala) {
        unitPriceTaxable = candidate4Dec;
      } else {
        unitPriceTaxable = roundPrecision(rawUnitPriceExcl, 6);
      }
    }
  }

  // 4. Line-level discount (BT-136) and charge (BT-141) in integer halalas
  const rawDiscount = discountType === 'percentage'
    ? grossTaxable * (discount / 100)
    : discount;
  const discountHalala = Math.min(grossTaxableHalala, Math.max(0, toHalala(round(rawDiscount))));
  const discountAmount = fromHalala(discountHalala);

  const rawCharge = chargeType === 'percentage'
    ? grossTaxable * (charge / 100)
    : charge;
  const chargeHalala = Math.max(0, toHalala(round(rawCharge)));
  const chargeAmount = fromHalala(chargeHalala);

  // 5. Net LineExtensionAmount (BT-131) in integer halalas
  const taxableHalala = Math.max(0, grossTaxableHalala - discountHalala + chargeHalala);
  const taxableAmount = fromHalala(taxableHalala);

  // 6. Line VAT Amount (KSA-11) per BR-KSA-50: round2(BT-131 * taxRate / 100)
  const taxAmount = effectiveTaxRate > 0 ? round(taxableAmount * vatDecimal) : 0;
  const taxHalala = toHalala(taxAmount);

  // 7. Line RoundingAmount (KSA-12) per BR-KSA-51: BT-131 + KSA-11
  const total = fromHalala(taxableHalala + taxHalala);

  return {
    grossTaxable,
    taxableAmount,
    taxAmount,
    discountAmount,
    chargeAmount,
    total,
    unitPriceTaxable,
    taxRate: effectiveTaxRate,
    taxCategory: resolvedCategory,
    taxExemptionCode: exemptionMeta.exemptionCode,
    taxExemptionReason: exemptionMeta.exemptionReason,
  };
};

/**
 * Aggregates line item results into authoritative document-level totals.
 *
 * Enforces:
 * - BT-106 (LineExtensionAmount) = sum(BT-131) [BR-CO-10]
 * - BT-107 (AllowanceTotalAmount) = document-level allowance [BR-CO-11]
 * - BT-108 (ChargeTotalAmount) = document-level charge [BR-CO-12]
 * - BT-109 (TaxExclusiveAmount / subTotal) = BT-106 - BT-107 + BT-108 [BR-CO-13]
 * - BT-116 (TaxSubtotal/TaxableAmount) = category net taxable amount [BR-S-08]
 * - BT-117 (TaxSubtotal/TaxAmount) = round2(BT-116 * rate / 100) [BR-S-09]
 * - BT-110 (TaxTotal/TaxAmount) = sum(BT-117) [BR-CO-14]
 * - BT-112 (TaxInclusiveAmount / grandTotal) = BT-109 + BT-110 [BR-CO-15]
 * - BT-115 (PayableAmount) = BT-112 - BT-113 [BR-CO-16]
 */
export const calculateDocumentTotals = (
  items: LineResult[],
  globalDiscount: number = 0,
  globalDiscountType: 'percentage' | 'fixed' = 'fixed',
  applyTax: boolean = true,
  globalCharge: number = 0,
  globalChargeType: 'percentage' | 'fixed' = 'fixed'
): DocumentTotalsResult => {
  let lineExtensionHalala = 0;
  let lineDiscountHalala = 0;
  let lineChargeHalala = 0;

  items.forEach(item => {
    lineExtensionHalala += toHalala(item.taxableAmount);
    lineDiscountHalala += toHalala(item.discountAmount);
    lineChargeHalala += toHalala(item.chargeAmount ?? 0);
  });

  const lineExtensionTotal = fromHalala(lineExtensionHalala);
  const lineDiscountTotal = fromHalala(lineDiscountHalala);
  const lineChargeTotal = fromHalala(lineChargeHalala);

  // Document-level Allowance (BT-107)
  const rawDocAllowance = globalDiscountType === 'percentage'
    ? lineExtensionTotal * (globalDiscount / 100)
    : globalDiscount;
  const allowanceHalala = Math.min(
    lineExtensionHalala,
    Math.max(0, toHalala(round(rawDocAllowance)))
  );
  const allowanceTotalAmount = fromHalala(allowanceHalala);

  // Document-level Charge (BT-108)
  const rawDocCharge = globalChargeType === 'percentage'
    ? lineExtensionTotal * (globalCharge / 100)
    : globalCharge;
  const chargeHalala = Math.max(0, toHalala(round(rawDocCharge)));
  const chargeTotalAmount = fromHalala(chargeHalala);

  // BT-109: TaxExclusiveAmount = BT-106 - BT-107 + BT-108 (BR-CO-13)
  const taxExclusiveHalala = Math.max(0, lineExtensionHalala - allowanceHalala + chargeHalala);
  const taxExclusiveAmount = fromHalala(taxExclusiveHalala);

  // Group lines by VAT category, rate, and exemption code for BG-23 (cac:TaxSubtotal)
  const groupMap = new Map<
    string,
    { category: ZatcaTaxCategory; rate: number; exemptionCode?: string; exemptionReason?: string; lineExtHalala: number }
  >();
  items.forEach(item => {
    const rate = applyTax && (item.taxRate ?? 15) > 0 ? (item.taxRate ?? 15) : 0;
    const category: ZatcaTaxCategory = rate > 0 ? 'S' : (item.taxCategory && item.taxCategory !== 'S' ? item.taxCategory : 'Z');
    const exMeta = resolveZatcaExemptionMeta(category, item.taxExemptionCode, item.taxExemptionReason);
    const key = `${category}:${rate.toFixed(2)}:${exMeta.exemptionCode || ''}`;
    const existing = groupMap.get(key) || {
      category,
      rate,
      exemptionCode: exMeta.exemptionCode,
      exemptionReason: exMeta.exemptionReason,
      lineExtHalala: 0,
    };
    existing.lineExtHalala += toHalala(item.taxableAmount);
    groupMap.set(key, existing);
  });

  if (groupMap.size === 0) {
    const defaultRate = applyTax ? 15 : 0;
    const defaultCategory: ZatcaTaxCategory = defaultRate > 0 ? 'S' : 'Z';
    const exMeta = resolveZatcaExemptionMeta(defaultCategory);
    groupMap.set(`${defaultCategory}:${defaultRate.toFixed(2)}:${exMeta.exemptionCode || ''}`, {
      category: defaultCategory,
      rate: defaultRate,
      exemptionCode: exMeta.exemptionCode,
      exemptionReason: exMeta.exemptionReason,
      lineExtHalala: 0,
    });
  }

  const groups = Array.from(groupMap.values());
  let remainingAllowanceHalala = allowanceHalala;
  let remainingChargeHalala = chargeHalala;

  const taxSubtotals: TaxCategoryBreakdown[] = groups.map((g, idx) => {
    const isLast = idx === groups.length - 1;
    const allocAllowanceHalala = isLast
      ? remainingAllowanceHalala
      : lineExtensionHalala > 0
        ? Math.round((allowanceHalala * g.lineExtHalala) / lineExtensionHalala)
        : 0;
    remainingAllowanceHalala -= allocAllowanceHalala;

    const allocChargeHalala = isLast
      ? remainingChargeHalala
      : lineExtensionHalala > 0
        ? Math.round((chargeHalala * g.lineExtHalala) / lineExtensionHalala)
        : 0;
    remainingChargeHalala -= allocChargeHalala;

    const catTaxableHalala = Math.max(0, g.lineExtHalala - allocAllowanceHalala + allocChargeHalala);
    const catTaxableAmount = fromHalala(catTaxableHalala);
    // BR-S-09: Category tax amount = round2(BT-116 * (rate / 100))
    const catTaxAmount = applyTax && g.rate > 0 ? round(catTaxableAmount * (g.rate / 100)) : 0;

    return {
      category: g.category,
      rate: g.rate,
      exemptionCode: g.exemptionCode,
      exemptionReason: g.exemptionReason,
      taxableAmount: catTaxableAmount,
      taxAmount: catTaxAmount,
      allowanceAmount: fromHalala(allocAllowanceHalala),
      chargeAmount: fromHalala(allocChargeHalala),
    };
  });

  // BT-110: Document TaxAmount = sum(BT-117) (BR-CO-14)
  const taxAmountHalala = taxSubtotals.reduce((sum, s) => sum + toHalala(s.taxAmount), 0);
  const taxAmount = fromHalala(taxAmountHalala);

  // BT-112: TaxInclusiveAmount = BT-109 + BT-110 (BR-CO-15)
  const taxInclusiveHalala = taxExclusiveHalala + taxAmountHalala;
  const taxInclusiveAmount = fromHalala(taxInclusiveHalala);

  const prepaidAmount = 0;
  const payableAmount = taxInclusiveAmount;
  const discountAmount = fromHalala(lineDiscountHalala + allowanceHalala);

  return {
    lineExtensionTotal,
    lineDiscountTotal,
    lineChargeTotal,
    allowanceTotalAmount,
    chargeTotalAmount,
    subTotal: taxExclusiveAmount,
    taxExclusiveAmount,
    taxAmount,
    discountAmount,
    grandTotal: taxInclusiveAmount,
    taxInclusiveAmount,
    prepaidAmount,
    payableAmount,
    balance: payableAmount,
    taxSubtotals,
  };
};

/**
 * Authoritative single-pipeline ZATCA monetary summary calculator from an Invoice record or payload.
 * Used identically before XML generation, inside XML signing, and for validation diagnostics.
 */
export const calculateZatcaMonetarySummary = (invoice: {
  items?: Array<any>;
  taxRate?: number;
  taxType?: 'inclusive' | 'exclusive';
  discountAmount?: number;
  allowanceTotalAmount?: number;
  chargeTotalAmount?: number;
}) => {
  const defaultTaxRate = invoice.taxRate ?? 15;
  const defaultTaxType = invoice.taxType || 'exclusive';
  const rawItems = invoice.items || [];

  const lineItems = rawItems.map((item, idx) => {
    const hasExplicitDiscount = item.discount !== undefined && item.discount !== null;
    const discountVal = hasExplicitDiscount ? Number(item.discount) : Number(item.discountAmount || 0);
    const discountType: 'percentage' | 'fixed' = hasExplicitDiscount
      ? (item.discountType || 'percentage')
      : 'fixed';

    const hasExplicitCharge = item.charge !== undefined && item.charge !== null;
    const chargeVal = hasExplicitCharge ? Number(item.charge) : Number(item.chargeAmount || 0);
    const chargeType: 'percentage' | 'fixed' = hasExplicitCharge
      ? (item.chargeType || 'fixed')
      : 'fixed';

    const isItemExempt = Boolean(item.taxExempt) || (item.zatcaTaxCategory && item.zatcaTaxCategory !== 'S');
    const taxRate = isItemExempt
      ? 0
      : item.taxRate !== undefined && item.taxRate !== null
        ? Number(item.taxRate)
        : defaultTaxRate;
    const taxType: 'inclusive' | 'exclusive' = item.taxType || defaultTaxType;
    const itemCategory: ZatcaTaxCategory | undefined =
      item.zatcaTaxCategory || (taxRate === 0 ? (item.taxExempt ? 'E' : 'Z') : 'S');

    const calc = calculateLineItem(
      {
        name: item.name || `Item ${idx + 1}`,
        arabicName: item.arabicName || item.nameAr,
        price: Number(item.price || 0),
        quantity: Number(item.quantity || 0),
        discount: discountVal,
        discountType,
        charge: chargeVal,
        chargeType,
        taxRate,
        taxType,
        zatcaTaxCategory: itemCategory,
        zatcaExemptionCode: item.zatcaExemptionCode,
        zatcaExemptionReason: item.zatcaExemptionReason,
        netAmount: item.netAmount !== undefined ? Number(item.netAmount) : undefined,
      },
      true
    );

    return {
      id: idx + 1,
      name: item.name || `Item ${idx + 1}`,
      arabicName: item.arabicName || item.nameAr,
      quantity: Number(item.quantity || 0),
      originalPrice: Number(item.price || 0),
      taxType,
      ...calc,
    };
  });

  const sumLineDiscountsHalala = lineItems.reduce((sum, li) => sum + toHalala(li.discountAmount), 0);

  let docAllowance = 0;
  if (invoice.allowanceTotalAmount !== undefined && invoice.allowanceTotalAmount !== null) {
    docAllowance = Number(invoice.allowanceTotalAmount);
  } else if (invoice.discountAmount !== undefined && invoice.discountAmount !== null) {
    // `invoice.discountAmount` in DB includes both line discounts and document-level discount
    const docAllowanceHalala = Math.max(0, toHalala(Number(invoice.discountAmount)) - sumLineDiscountsHalala);
    docAllowance = fromHalala(docAllowanceHalala);
  }

  const docCharge = Number(invoice.chargeTotalAmount || 0);

  const documentTotals = calculateDocumentTotals(
    lineItems,
    docAllowance,
    'fixed',
    true,
    docCharge,
    'fixed'
  );

  return {
    lineItems,
    documentTotals,
  };
};
