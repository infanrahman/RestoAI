import { describe, it, expect, vi, afterEach } from 'vitest';
import crypto from 'crypto';
import {
  ZATCA_GENESIS_PIH,
  extractInvoiceUuidFromXml,
  resolveInvoiceUuid,
  validateZatcaXmlMonetaryTotals,
  generateZatcaXML,
} from './zatcaXml';
import type { Invoice } from './db';

describe('ZATCA XML, UUID, PIH, UTC, and Address Pipeline', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    if (typeof window !== 'undefined') {
      delete (window as any).electron;
    }
  });

  it('uses the official ZATCA Genesis PIH: base64(sha256_hex("0"))', () => {
    const expectedHex = crypto.createHash('sha256').update('0').digest('hex');
    const expectedB64 = Buffer.from(expectedHex, 'utf8').toString('base64');
    expect(ZATCA_GENESIS_PIH).toBe(expectedB64);
    expect(Buffer.from(ZATCA_GENESIS_PIH, 'base64').toString('utf8')).toMatch(/^[0-9a-f]{64}$/);
  });

  it('extractInvoiceUuidFromXml extracts document UUID and never confuses it with ICV', () => {
    const docUuid = '11111111-2222-4333-8444-555555555555';
    const sampleXml = `<?xml version="1.0" encoding="UTF-8"?>
<Invoice>
  <cbc:ID>INV-001</cbc:ID>
  <cbc:UUID>${docUuid}</cbc:UUID>
  <cac:AdditionalDocumentReference>
    <cbc:ID>ICV</cbc:ID>
    <cbc:UUID>42</cbc:UUID>
  </cac:AdditionalDocumentReference>
</Invoice>`;
    expect(extractInvoiceUuidFromXml(sampleXml)).toBe(docUuid);
  });

  it('resolveInvoiceUuid strictly preserves zatcaUuid -> XML UUID -> invoice.id -> generated UUID v4', () => {
    const persisted = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    const xmlUuid = '11111111-2222-4333-8444-555555555555';
    const dbId = '99999999-8888-4777-8666-555555555555';
    const xml = `<Invoice><cbc:UUID>${xmlUuid}</cbc:UUID><cac:AdditionalDocumentReference><cbc:ID>ICV</cbc:ID><cbc:UUID>7</cbc:UUID></cac:AdditionalDocumentReference></Invoice>`;

    // 1. Priority: zatcaUuid
    expect(resolveInvoiceUuid({ id: dbId, zatcaUuid: persisted, zatcaXml: xml })).toBe(persisted);
    // 2. Priority: XML <cbc:UUID> when zatcaUuid missing
    expect(resolveInvoiceUuid({ id: dbId, zatcaXml: xml })).toBe(xmlUuid);
    // 3. Priority: valid UUID invoice.id
    expect(resolveInvoiceUuid({ id: dbId })).toBe(dbId);
    // 4. Fallback: generates valid RFC 4122 UUID v4
    const generated = resolveInvoiceUuid({ id: 'legacy-numeric-123' });
    expect(generated).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  });

  it('generateZatcaXML emits strict UTC timestamps, maps district/city/pincode, and passes persistent UUID to Electron signer', async () => {
    const capturedProps: any[] = [];
    const fixedUuid = '22222222-3333-4444-8555-666666666666';
    const createdAt = new Date('2026-12-30T21:45:10.000Z'); // 2026-12-31 00:45:10 in UTC+3 (KSA)

    (globalThis as any).window = {
      electron: {
        zatca: {
          signInvoiceXml: vi.fn(async (propsJson: string) => {
            const parsed = JSON.parse(propsJson);
            capturedProps.push(parsed);
            return {
              signedXml: `<Invoice><cbc:UUID>${parsed.egs_info.uuid}</cbc:UUID><cac:AdditionalDocumentReference><cbc:ID>ICV</cbc:ID><cbc:UUID>${parsed.invoice_counter_number}</cbc:UUID></cac:AdditionalDocumentReference></Invoice>`,
              hash: 'MOCK_HASH_BASE64',
              qr: 'MOCK_QR_BASE64',
            };
          }),
        },
      },
    };

    const invoice: Invoice = {
      id: '99999999-9999-4999-8999-999999999999',
      branchId: '00000000-0000-0000-0000-000000000000',
      updatedAt: createdAt,
      createdAt,
      invoiceNumber: 'INV-101',
      zatcaUuid: fixedUuid,
      customerName: 'Test Buyer',
      items: [
        {
          itemId: 'item-1',
          name: 'Espresso',
          quantity: 2,
          price: 11.5,
          total: 23,
          taxType: 'inclusive',
          taxRate: 15,
        },
      ],
      subTotal: 20,
      taxAmount: 3,
      discountAmount: 0,
      grandTotal: 23,
      paidAmount: 23,
      remainingAmount: 0,
      paymentMode: 'cash',
      paymentStatus: 'paid',
      type: 'invoice',
    };

    const result = await generateZatcaXML(
      invoice,
      {
        gstin: '310122393500003',
        name: 'Cafe Test LLC',
        address: 'King Fahd Rd',
        crNo: '1010010000',
        buildingNumber: '4321',
        district: 'Al Olaya',
        city: 'Jeddah',
        pincode: '21442',
      },
      'MOCK_KEY',
      'MOCK_CERT'
    );

    expect(capturedProps).toHaveLength(1);
    const props = capturedProps[0];

    // Persistent UUID must win over invoice.id
    expect(props.egs_info.uuid).toBe(fixedUuid);
    expect(result.uuid).toBe(fixedUuid);

    // Strict UTC date & time (never local-time + 'Z')
    expect(props.issue_date).toBe('2026-12-30');
    expect(props.issue_time).toBe('21:45:10Z');

    // Official genesis PIH
    expect(props.previous_invoice_hash).toBe(ZATCA_GENESIS_PIH);

    // Business address fields mapped from district/city/pincode
    expect(props.egs_info.location.city_subdivision).toBe('Al Olaya');
    expect(props.egs_info.location.city).toBe('Jeddah');
    expect(props.egs_info.location.postal_zone).toBe('21442');
    expect(props.egs_info.location.building).toBe('4321');
  });

  it('validateZatcaXmlMonetaryTotals passes compliant BR-CO-13/15/16 XML and catches mismatches', () => {
    const validXml = `<Invoice>
      <cac:TaxTotal><cbc:TaxAmount currencyID="SAR">15.00</cbc:TaxAmount></cac:TaxTotal>
      <cac:TaxTotal><cbc:TaxAmount currencyID="SAR">15.00</cbc:TaxAmount></cac:TaxTotal>
      <cac:LegalMonetaryTotal>
        <cbc:LineExtensionAmount currencyID="SAR">100.00</cbc:LineExtensionAmount>
        <cbc:AllowanceTotalAmount currencyID="SAR">0.00</cbc:AllowanceTotalAmount>
        <cbc:TaxExclusiveAmount currencyID="SAR">100.00</cbc:TaxExclusiveAmount>
        <cbc:TaxInclusiveAmount currencyID="SAR">115.00</cbc:TaxInclusiveAmount>
        <cbc:PrepaidAmount currencyID="SAR">0.00</cbc:PrepaidAmount>
        <cbc:PayableAmount currencyID="SAR">115.00</cbc:PayableAmount>
      </cac:LegalMonetaryTotal>
    </Invoice>`;

    const ok = validateZatcaXmlMonetaryTotals(validXml);
    expect(ok.valid).toBe(true);
    expect(ok.differenceHalala).toBe(0);
    expect(ok.errors).toEqual([]);

    const brokenXml = validXml.replace('>115.00</cbc:TaxInclusiveAmount>', '>115.01</cbc:TaxInclusiveAmount>');
    const bad = validateZatcaXmlMonetaryTotals(brokenXml);
    expect(bad.valid).toBe(false);
    expect(bad.differenceHalala).toBe(1);
    expect(bad.errors.some(e => e.includes('BR-CO-15'))).toBe(true);
  });
});
