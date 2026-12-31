import QRCode from 'qrcode';

/**
 * ZATCA TLV Encoding implementation
 * Tags:
 * 1. Seller Name
 * 2. VAT Registration Number
 * 3. Timestamp
 * 4. Invoice Total (with VAT)
 * 5. VAT Total
 */

const getTLV = (tag: number, value: string): Uint8Array => {
  const encoder = new TextEncoder();
  const valueBytes = encoder.encode(value);
  const length = valueBytes.length;

  // Support both short-form (< 128) and BER/DER multi-byte lengths if UTF-8 seller name is long
  if (length < 128) {
    const tlv = new Uint8Array(2 + length);
    tlv[0] = tag;
    tlv[1] = length;
    tlv.set(valueBytes, 2);
    return tlv;
  } else if (length < 256) {
    const tlv = new Uint8Array(3 + length);
    tlv[0] = tag;
    tlv[1] = 0x81;
    tlv[2] = length;
    tlv.set(valueBytes, 3);
    return tlv;
  } else {
    const tlv = new Uint8Array(4 + length);
    tlv[0] = tag;
    tlv[1] = 0x82;
    tlv[2] = (length >> 8) & 0xff;
    tlv[3] = length & 0xff;
    tlv.set(valueBytes, 4);
    return tlv;
  }
};

export const generateZatcaQR = async (
  sellerName: string,
  vatRegistrationNumber: string,
  timestamp: string, // ISO 8601 format (YYYY-MM-DDTHH:mm:ssZ)
  invoiceTotal: string,
  vatTotal: string
): Promise<string> => {
  const safeSeller = (sellerName || '').trim() || 'Seller';
  const safeVat = (vatRegistrationNumber || '').trim();
  const tlv1 = getTLV(1, safeSeller);
  const tlv2 = getTLV(2, safeVat);
  const tlv3 = getTLV(3, timestamp);
  const tlv4 = getTLV(4, invoiceTotal);
  const tlv5 = getTLV(5, vatTotal);

  // Concatenate all TLVs
  const totalLength = tlv1.length + tlv2.length + tlv3.length + tlv4.length + tlv5.length;
  const fullArray = new Uint8Array(totalLength);

  let offset = 0;
  [tlv1, tlv2, tlv3, tlv4, tlv5].forEach(buf => {
    fullArray.set(buf, offset);
    offset += buf.length;
  });

  // Convert Uint8Array to Base64
  let binaryString = '';
  for (let i = 0; i < fullArray.length; i++) {
    binaryString += String.fromCharCode(fullArray[i]);
  }
  const base64TLV = btoa(binaryString);

  // Generate QR Code from the Base64 TLV
  try {
    return await QRCode.toDataURL(base64TLV, { margin: 1 });
  } catch (err) {
    console.error("QR Generation failed", err);
    return '';
  }
};

/**
 * Returns ZATCA-compliant ISO 8601 UTC timestamp without fractional milliseconds (e.g. 2026-12-05T12:00:00Z)
 */
export const formatZatcaDate = (date: Date) => {
  const validDate = date instanceof Date && !isNaN(date.getTime()) ? date : new Date();
  return validDate.toISOString().replace(/\.\d{3}Z$/, 'Z');
};
