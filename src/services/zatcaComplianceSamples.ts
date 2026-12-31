import { ZATCA_GENESIS_PIH } from './zatcaXml';

export interface ComplianceSampleOptions {
  sellerName: string;
  vatNumber: string;
  crn: string;
  sellerPartyIdScheme?: 'CRN' | '700' | 'MOM' | 'MLS' | 'SAG' | 'NAT' | 'GCC' | 'OTH';
  street: string;
  buildingNumber: string;
  citySubdivision: string;
  city: string;
  postalZone: string;
  countryCode: string;
  privateKeyPem: string;
  complianceCsid: string;
  invoiceIndex?: number; // 1..6
  previousInvoiceHash?: string;
  subtype?: 'simplified' | 'standard';
  docKind?: '388' | '381' | '383';
}

export interface SampleInvoice {
  xml: string;
  hash: string;
  uuid: string;
  label: string;
  subtype: 'simplified' | 'standard';
  docKind: '388' | '381' | '383';
}

export interface ComplianceSampleDescriptor {
  icv: number;
  subtype: 'simplified' | 'standard';
  docKind: '388' | '381' | '383';
  label: string;
}

export function getRequiredComplianceSampleDescriptors(
  invoiceTypes: '1100' | '0100' = '1100'
): ComplianceSampleDescriptor[] {
  const simplified: ComplianceSampleDescriptor[] = [
    { icv: 1, subtype: 'simplified', docKind: '388', label: 'Simplified Tax Invoice (0211010 / 388)' },
    { icv: 2, subtype: 'simplified', docKind: '381', label: 'Simplified Credit Note (0211010 / 381)' },
    { icv: 3, subtype: 'simplified', docKind: '383', label: 'Simplified Debit Note (0211010 / 383)' },
  ];
  if (invoiceTypes === '0100') {
    return simplified;
  }
  return [
    ...simplified,
    { icv: 4, subtype: 'standard', docKind: '388', label: 'Standard B2B Tax Invoice (0100000 / 388)' },
    { icv: 5, subtype: 'standard', docKind: '381', label: 'Standard B2B Credit Note (0100000 / 381)' },
    { icv: 6, subtype: 'standard', docKind: '383', label: 'Standard B2B Debit Note (0100000 / 383)' },
  ];
}

function generateUUID(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export const generateComplianceSampleInvoice = async (
  opts: ComplianceSampleOptions
): Promise<SampleInvoice> => {
  const now = new Date();
  const isoStr = now.toISOString();
  const issueDate = isoStr.substring(0, 10);
  const issueTime = isoStr.substring(11, 19) + 'Z';

  const uuid = generateUUID();
  const icv = opts.invoiceIndex || 1;
  const subtype: 'simplified' | 'standard' =
    opts.subtype || (icv >= 4 ? 'standard' : 'simplified');
  const docKind: '388' | '381' | '383' =
    opts.docKind ||
    (icv === 2 || icv === 5 ? '381' : icv === 3 || icv === 6 ? '383' : '388');

  const quantity = 1;
  const unitPrice = 100.0;
  const prevHash = opts.previousInvoiceHash || ZATCA_GENESIS_PIH;

  const refSerial =
    subtype === 'standard' ? 'COMPLIANCE-SAMPLE-4' : 'COMPLIANCE-SAMPLE-1';

  let cancelation:
    | {
        cancelation_type: '381' | '383';
        canceled_invoice_number: string;
        payment_method: '10';
        reason: string;
      }
    | undefined;

  if (docKind === '381') {
    cancelation = {
      cancelation_type: '381',
      canceled_invoice_number: refSerial,
      payment_method: '10',
      reason: 'In case of goods or services refund',
    };
  } else if (docKind === '383') {
    cancelation = {
      cancelation_type: '383',
      canceled_invoice_number: refSerial,
      payment_method: '10',
      reason: 'Amendment of the supply value which is pre-agreed upon between the supplier and consumer',
    };
  }

  const cleanBldg = String(opts.buildingNumber || '').replace(/\D/g, '');
  const building = cleanBldg.length === 4 ? cleanBldg : cleanBldg.padStart(4, '0').slice(0, 4) || '1234';
  const cleanZip = String(opts.postalZone || '').replace(/\D/g, '');
  const postalZone = cleanZip.length === 5 ? cleanZip : cleanZip.padStart(5, '0').slice(0, 5) || '12345';

  const isStandardB2B = subtype === 'standard';
  const buyerParty = isStandardB2B
    ? {
        name: 'ZATCA Compliance B2B Buyer Co',
        vatNumber: '399999999800003',
        crNumber: '1010999999',
        partyIdScheme: 'CRN',
        street: 'King Fahd Road',
        building: '4321',
        plotIdentification: '4321',
        district: 'Al Olaya',
        city: 'Riyadh',
        postalZone: '12211',
        countryCode: 'SA',
      }
    : undefined;

  const invoiceProps: Record<string, any> = {
    invoice_serial_number: `COMPLIANCE-SAMPLE-${icv}`,
    egs_info: {
      uuid,
      CRN_number: opts.crn,
      location: {
        street: opts.street || 'Main Street',
        building,
        plot_identification: building,
        city_subdivision: opts.citySubdivision || 'Al Olaya',
        city: opts.city || 'Riyadh',
        postal_zone: postalZone,
      },
      VAT_number: opts.vatNumber,
      VAT_name: opts.sellerName,
    },
    issue_date: issueDate,
    issue_time: issueTime,
    previous_invoice_hash: prevHash,
    invoice_counter_number: icv,
    line_items: [
      {
        id: 1,
        name: `Compliance Sample Item ${icv}`,
        tax_exclusive_price: unitPrice,
        quantity,
        VAT_percent: 0.15,
        tax_category: 'S',
      },
    ],
    cancelation,
    _customer_name: isStandardB2B ? 'ZATCA Compliance B2B Buyer Co' : 'Walk-in Customer',
    _is_standard_b2b: isStandardB2B,
    _buyer_party: buyerParty,
    _seller_party_id_scheme: opts.sellerPartyIdScheme || 'CRN',
    _payment_method: '10',
    _delivery_date: isStandardB2B && !cancelation ? issueDate : undefined,
  };

  if (typeof window !== 'undefined' && (window as any).electron?.zatca?.signInvoiceXml) {
    const result = await (window as any).electron.zatca.signInvoiceXml(
      JSON.stringify(invoiceProps),
      opts.complianceCsid,
      opts.privateKeyPem
    );
    return {
      xml: result.signedXml,
      hash: result.hash,
      uuid,
      label: `${subtype === 'standard' ? 'Standard B2B' : 'Simplified B2C'} ${docKind}`,
      subtype,
      docKind,
    };
  }

  throw new Error('ZATCA_SIGNING_UNAVAILABLE: Electron signing service is not available.');
};

function base64ToUint8Array(base64: string): Uint8Array {
  const normalized = base64.replace(/\s/g, '');
  const binary = atob(normalized);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function decodeZatcaTLV(base64: string): Map<number, Uint8Array> {
  if (!base64) throw new Error('QR payload is empty');
  const cleanBase64 = base64.startsWith('data:') ? base64.split(',')[1] : base64;
  const bytes = base64ToUint8Array(cleanBase64);
  if (bytes.length === 0) throw new Error('QR payload is empty after decode');

  const tags = new Map<number, Uint8Array>();
  let offset = 0;

  while (offset < bytes.length) {
    if (offset + 2 > bytes.length) {
      throw new Error('Malformed TLV: not enough bytes for tag and length');
    }
    const tag = bytes[offset];
    let length = bytes[offset + 1];
    let headerLen = 2;
    if (length === 0x81) {
      length = bytes[offset + 2];
      headerLen = 3;
    } else if (length === 0x82) {
      length = (bytes[offset + 2] << 8) | bytes[offset + 3];
      headerLen = 4;
    }
    if (offset + headerLen + length > bytes.length) {
      throw new Error(`Malformed TLV: length ${length} exceeds remaining bytes`);
    }
    const value = bytes.slice(offset + headerLen, offset + headerLen + length);
    tags.set(tag, value);
    offset += headerLen + length;
  }

  return tags;
}

function decodeUtf8(bytes: Uint8Array): string {
  return new TextDecoder('utf-8').decode(bytes);
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export const localValidateSample = (
  sample: SampleInvoice,
  expectedCrn: string,
  expectedVat: string
): { valid: boolean; checks: Record<string, boolean> } => {
  const xml = sample.xml;
  const invoiceHash = sample.hash;
  const errors: string[] = [];
  const checks: Record<string, boolean> = {
    xmlValid: true,
    invoiceTypeValid: false,
    sellerVatValid: false,
    sellerCrnValid: false,
    prepaidAmountAbsent: true,
    qrDecoded: false,
    qrTag1Valid: false,
    qrTag2Valid: false,
    qrTag3Valid: false,
    qrTag4Valid: false,
    qrTag5Valid: false,
    qrTag6Valid: false,
    qrTag7Valid: false,
    qrTag8Valid: false,
    qrTag9Valid: false,
    qrHashMatchesInvoiceHash: false,
    qrSignatureMatchesInvoiceSignature: false,
  };

  if (xml.includes('cbc:PrepaidAmount')) {
    const prepaidMatch = xml.match(/<cbc:PrepaidAmount[^>]*>([^<]+)<\/cbc:PrepaidAmount>/);
    const prepaidValue = prepaidMatch ? parseFloat(prepaidMatch[1]) : 0;
    if (prepaidValue !== 0) {
      errors.push(`BR-KSA-80: PrepaidAmount is ${prepaidValue} but must be 0 for non-prepaid invoices`);
      checks.prepaidAmountAbsent = false;
    }
  }

  // Accept both Standard (01xxxxx) and Simplified (02xxxxx) InvoiceTypeCode names
  const expectedPrefix = sample.subtype === 'standard' ? '01' : '02';
  const typeRegex = new RegExp(`<cbc:InvoiceTypeCode[^>]*name="${expectedPrefix}\\d{5}"[^>]*>(388|381|383)<\\/cbc:InvoiceTypeCode>`);
  if (typeRegex.test(xml)) {
    checks.invoiceTypeValid = true;
  } else {
    errors.push(`InvoiceTypeCode does not match subtype=${sample.subtype} (expected name="${expectedPrefix}xxxxx" with 388/381/383)`);
  }

  if (!xml.includes(expectedCrn)) {
    errors.push(`Seller Party ID (${expectedCrn}) not found in XML`);
  } else {
    checks.sellerCrnValid = true;
  }

  if (!xml.includes(expectedVat)) {
    errors.push(`Seller VAT (${expectedVat}) not found in XML`);
  } else {
    checks.sellerVatValid = true;
  }

  const timeMatch = xml.match(/<cbc:IssueTime>([^<]+)<\/cbc:IssueTime>/);
  const issueTime = timeMatch ? timeMatch[1] : null;
  const dateMatch = xml.match(/<cbc:IssueDate>([^<]+)<\/cbc:IssueDate>/);
  const issueDate = dateMatch ? dateMatch[1] : null;

  if (!issueTime || !issueDate) {
    errors.push('IssueTime or IssueDate missing from XML.');
    checks.xmlValid = false;
  }

  const timeStr = issueTime && !issueTime.endsWith('Z') ? `${issueTime}Z` : issueTime;
  const expectedQrTimestamp = issueDate && timeStr ? `${issueDate}T${timeStr}` : null;

  const sellerNameMatch = xml.match(/<cac:AccountingSupplierParty>[\s\S]*?<cbc:RegistrationName>([^<]+)<\/cbc:RegistrationName>/);
  const expectedSellerName = sellerNameMatch ? sellerNameMatch[1] : null;

  const taxInclusiveMatch = xml.match(/<cac:LegalMonetaryTotal>[\s\S]*?<cbc:TaxInclusiveAmount[^>]*>([^<]+)<\/cbc:TaxInclusiveAmount>/);
  const expectedTotal = taxInclusiveMatch ? taxInclusiveMatch[1] : null;

  const taxTotalMatch = xml.match(/<cac:TaxTotal>\s*<cbc:TaxAmount[^>]*>([^<]+)<\/cbc:TaxAmount>/);
  const expectedVatTotal = taxTotalMatch ? taxTotalMatch[1] : null;

  const signatureMatch = xml.match(/<(?:ds:)?SignatureValue[^>]*>([^<]+)<\/(?:ds:)?SignatureValue>/);
  const invoiceSignature = signatureMatch ? signatureMatch[1] : null;

  const certMatch = xml.match(/<ds:X509Certificate[^>]*>([^<]+)<\/ds:X509Certificate>/);
  const xmlCertificate = certMatch ? certMatch[1].replace(/\s+/g, '') : null;

  const qrMatch = xml.match(/<cbc:ID>QR<\/cbc:ID>[\s\S]*?<cbc:EmbeddedDocumentBinaryObject[^>]*>([^<]+)<\/cbc:EmbeddedDocumentBinaryObject>/);
  const qrBase64 = qrMatch ? qrMatch[1] : null;

  if (!qrBase64 || qrBase64 === 'SET_QR_CODE_DATA') {
    errors.push('QR Code missing or not generated.');
  } else {
    try {
      const tags = decodeZatcaTLV(qrBase64);
      checks.qrDecoded = true;

      const tag1Name = tags.has(1) ? decodeUtf8(tags.get(1)!) : null;
      const tag2Vat = tags.has(2) ? decodeUtf8(tags.get(2)!) : null;
      const tag3Time = tags.has(3) ? decodeUtf8(tags.get(3)!) : null;
      const tag4Total = tags.has(4) ? decodeUtf8(tags.get(4)!) : null;
      const tag5VatTotal = tags.has(5) ? decodeUtf8(tags.get(5)!) : null;
      const tag6Bytes = tags.get(6);
      const tag6HashBase64 = tag6Bytes ? bytesToBase64(tag6Bytes) : null;
      const tag6String = tag6Bytes ? decodeUtf8(tag6Bytes) : null;
      const tag7Bytes = tags.get(7);
      const tag7SigBase64 = tag7Bytes ? bytesToBase64(tag7Bytes) : null;
      const tag7String = tag7Bytes ? decodeUtf8(tag7Bytes) : null;

      if (tag1Name === expectedSellerName) checks.qrTag1Valid = true;
      else errors.push(`QR Seller Name mismatch (${tag1Name} vs ${expectedSellerName})`);

      if (tag2Vat === expectedVat) checks.qrTag2Valid = true;
      else errors.push(`QR VAT mismatch (${tag2Vat} vs ${expectedVat})`);

      if (tag3Time === expectedQrTimestamp) checks.qrTag3Valid = true;
      else errors.push(`QR timestamp mismatch (${tag3Time} vs ${expectedQrTimestamp})`);

      if (tag4Total === expectedTotal) checks.qrTag4Valid = true;
      else errors.push(`QR Total mismatch (${tag4Total} vs ${expectedTotal})`);

      if (tag5VatTotal === expectedVatTotal) checks.qrTag5Valid = true;
      else errors.push(`QR VAT Total mismatch (${tag5VatTotal} vs ${expectedVatTotal})`);

      if (tag6HashBase64 === invoiceHash || tag6String === invoiceHash) {
        checks.qrTag6Valid = true;
        checks.qrHashMatchesInvoiceHash = true;
      } else {
        errors.push(`QR Hash mismatch`);
      }

      if (tag7SigBase64 === invoiceSignature || tag7String === invoiceSignature) {
        checks.qrTag7Valid = true;
        checks.qrSignatureMatchesInvoiceSignature = true;
      } else {
        errors.push(`QR Signature mismatch`);
      }

      if (tags.has(8) && tags.get(8)!.length > 0 && xmlCertificate) {
        checks.qrTag8Valid = true;
      } else {
        errors.push('QR Tag 8 (ECDSA public key) missing');
      }

      if (tags.has(9) && tags.get(9)!.length > 0) {
        checks.qrTag9Valid = true;
      } else {
        errors.push('QR Tag 9 (ZATCA CA signature) missing');
      }
    } catch (e) {
      errors.push(`Failed to decode QR: ${e}`);
    }
  }

  const valid = Object.values(checks).every((val) => val === true);
  if (!valid) {
    const failedChecks = Object.keys(checks).filter((k) => !checks[k]);
    throw new Error(
      `ZATCA_LOCAL_VALIDATION_FAILED (${sample.label})\nFailed checks: ${failedChecks.join(', ')}\n${errors.join('\n')}`
    );
  }

  return { valid, checks };
};
