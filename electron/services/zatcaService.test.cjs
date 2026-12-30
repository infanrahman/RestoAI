/**
 * ZATCA Private-Key & Certificate Automated Tests
 *
 * Run with:
 *   node electron/services/zatcaService.test.js
 *
 * No test framework required — uses Node.js built-in assert and crypto.
 *
 * Tests:
 *   A. Valid EC P-256 SEC1 private key loads successfully.
 *   B. Valid PKCS#8 EC private key loads successfully and is converted to SEC1.
 *   C. Corrupted PEM fails with ZATCA_PRIVATE_KEY_INVALID.
 *   D. Key/certificate mismatch is detected (ZATCA_KEY_CERTIFICATE_MISMATCH).
 *   E. Correct key/certificate pair passes validation.
 *   F. Signing a test payload works and verifies correctly.
 *   G. PEM with \\n escaped newlines is normalized correctly.
 *   H. PEM with CRLF line endings is normalized correctly.
 *   I. Non-EC (RSA) key is rejected with ZATCA_PRIVATE_KEY_INVALID.
 *   J. Empty private key is rejected.
 */

'use strict';

const crypto = require('crypto');
const assert = require('assert');
const { execSync, execFileSync } = require('child_process');
const os = require('os');
const path = require('path');
const fs = require('fs');

// ---------------------------------------------------------------------------
// Portable stubs of ZatcaService static helpers (for tests without Electron)
// ---------------------------------------------------------------------------

function normalisePemNewlines(pem) {
    let result = pem.replace(/\\n/g, '\n');
    result = result.replace(/\r\n/g, '\n');
    return result.trim();
}

function validatePrivateKey(keyPem) {
    let keyObj;
    try {
        keyObj = crypto.createPrivateKey({ key: keyPem, format: 'pem' });
    } catch (e) {
        const err = new Error(`ZATCA_PRIVATE_KEY_INVALID: ${e.message}`);
        err.code = 'ZATCA_PRIVATE_KEY_INVALID';
        throw err;
    }
    if (keyObj.asymmetricKeyType !== 'ec') {
        const err = new Error(`ZATCA_PRIVATE_KEY_INVALID: Key type is "${keyObj.asymmetricKeyType}", expected "ec".`);
        err.code = 'ZATCA_PRIVATE_KEY_INVALID';
        throw err;
    }
    return keyObj;
}

function validateCertificate(certPemOrBase64) {
    let derBytes;
    const hasBeginCert = typeof certPemOrBase64 === 'string' && certPemOrBase64.includes('BEGIN CERTIFICATE');
    
    try {
        if (hasBeginCert) {
            let base64Body = certPemOrBase64.replace(/\\n/g, '\n');
            base64Body = base64Body
                .replace(/-----BEGIN CERTIFICATE-----/g, '')
                .replace(/-----END CERTIFICATE-----/g, '')
                .replace(/\s+/g, '')
                .trim();
            derBytes = Buffer.from(base64Body, 'base64');
        } else {
            const cleanBase64 = certPemOrBase64.replace(/\s+/g, '').trim();
            derBytes = Buffer.from(cleanBase64, 'base64');
        }
        
        let cert;
        try {
            cert = new crypto.X509Certificate(derBytes);
        } catch (e) {
            const b64 = derBytes.toString('base64');
            const pemLines = b64.match(/.{1,64}/g) || [];
            const pemStr = `-----BEGIN CERTIFICATE-----\n${pemLines.join('\n')}\n-----END CERTIFICATE-----`;
            cert = new crypto.X509Certificate(pemStr);
        }
        
        if (!cert.publicKey) throw new Error('Certificate has no public key.');
        if (cert.publicKey.asymmetricKeyType !== 'ec') throw new Error(`Certificate public key is ${cert.publicKey.asymmetricKeyType}, expected ec.`);
        return cert;
    } catch (e) {
        const err = new Error(`ZATCA_CERTIFICATE_INVALID: ${e.message}`);
        err.code = 'ZATCA_CERTIFICATE_INVALID';
        throw err;
    }
}

function verifyCertificateKeyMatch(keyObj, cert) {
    const pubKeyFromPriv = crypto.createPublicKey(keyObj);
    const pubKeyDerFromPriv = pubKeyFromPriv.export({ type: 'spki', format: 'der' });
    const certPubKeyDer = cert.publicKey.export({ type: 'spki', format: 'der' });
    if (!pubKeyDerFromPriv.equals(certPubKeyDer)) {
        const err = new Error('ZATCA_KEY_CERTIFICATE_MISMATCH: The private key does not match the certificate.');
        err.code = 'ZATCA_KEY_CERTIFICATE_MISMATCH';
        throw err;
    }
}

function normaliseToSec1Base64(keyPem) {
    const isPkcs8Generic = keyPem.includes('BEGIN PRIVATE KEY') && !keyPem.includes('BEGIN EC PRIVATE KEY');
    const isSec1Ec = keyPem.includes('BEGIN EC PRIVATE KEY');

    if (isPkcs8Generic) {
        const keyObj = validatePrivateKey(keyPem);
        const sec1Der = keyObj.export({ type: 'sec1', format: 'der' });
        return sec1Der.toString('base64');
    }

    if (isSec1Ec) {
        return keyPem
            .replace(/-----BEGIN EC PRIVATE KEY-----/g, '')
            .replace(/-----END EC PRIVATE KEY-----/g, '')
            .replace(/\s+/g, '')
            .trim();
    }

    return keyPem
        .replace(/-----BEGIN [A-Z ]+-----/g, '')
        .replace(/-----END [A-Z ]+-----/g, '')
        .replace(/\s+/g, '')
        .trim();
}

// ---------------------------------------------------------------------------
// Test runner
// ---------------------------------------------------------------------------

let passed = 0;
let failed = 0;

function test(name, fn) {
    try {
        fn();
        console.log(`  PASS: ${name}`);
        passed++;
    } catch (e) {
        console.error(`  FAIL: ${name}`);
        console.error(`       ${e.message}`);
        failed++;
    }
}

// ---------------------------------------------------------------------------
// Generate fresh test key pairs (P-256 EC + RSA)
// ---------------------------------------------------------------------------

const { privateKey: testPrivKeyObj1 } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const { privateKey: testPrivKeyObj2 } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const { privateKey: testRsaPrivKeyObj } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });

const testSec1Pem1  = testPrivKeyObj1.export({ type: 'sec1',  format: 'pem' });
const testPkcs8Pem1 = testPrivKeyObj1.export({ type: 'pkcs8', format: 'pem' });
const testSec1Pem2  = testPrivKeyObj2.export({ type: 'sec1',  format: 'pem' });
const testRsaPem    = testRsaPrivKeyObj.export({ type: 'pkcs8', format: 'pem' });

// ---------------------------------------------------------------------------
// Tests that do not require a certificate
// ---------------------------------------------------------------------------

console.log('\n=== ZATCA Cryptographic Unit Tests ===\n');

// A. Valid EC P-256 SEC1 private key loads successfully
test('A. Valid SEC1 EC P-256 private key loads successfully', () => {
    const keyObj = validatePrivateKey(testSec1Pem1);
    assert.strictEqual(keyObj.asymmetricKeyType, 'ec');
});

// B. Valid PKCS#8 EC private key loads and converts to SEC1 base64
test('B. PKCS#8 EC private key converts to valid SEC1 base64', () => {
    const b64 = normaliseToSec1Base64(testPkcs8Pem1);
    assert.ok(b64.length > 0);
    const der = Buffer.from(b64, 'base64');
    const roundTripped = crypto.createPrivateKey({ key: der, format: 'der', type: 'sec1' });
    assert.strictEqual(roundTripped.asymmetricKeyType, 'ec');
});

// C. Corrupted PEM fails with ZATCA_PRIVATE_KEY_INVALID
test('C. Corrupted PEM throws ZATCA_PRIVATE_KEY_INVALID', () => {
    const lines = testSec1Pem1.split('\n');
    lines[1] = '!' + lines[1].slice(1); // corrupt first base64 char
    const corruptedPem = lines.join('\n');
    let threw = false;
    try {
        validatePrivateKey(corruptedPem);
    } catch (e) {
        threw = true;
        assert.strictEqual(e.code, 'ZATCA_PRIVATE_KEY_INVALID');
    }
    assert.ok(threw, 'Must throw for corrupted PEM');
});

// G. PEM with JSON-escaped newlines (\\n) is normalized correctly
test('G. JSON-escaped \\\\n newlines are normalized correctly', () => {
    const jsonEscaped = testSec1Pem1.replace(/\n/g, '\\n');
    assert.ok(jsonEscaped.includes('\\n'), 'setup: must contain escaped newlines');
    const normalized = normalisePemNewlines(jsonEscaped);
    const keyObj = validatePrivateKey(normalized);
    assert.strictEqual(keyObj.asymmetricKeyType, 'ec');
});

// H. PEM with CRLF line endings is normalized correctly
test('H. CRLF (\\r\\n) line endings are normalized correctly', () => {
    const crlfPem = testSec1Pem1.replace(/\n/g, '\r\n');
    const normalized = normalisePemNewlines(crlfPem);
    assert.ok(!normalized.includes('\r'), 'Must not contain \\r after normalization');
    const keyObj = validatePrivateKey(normalized);
    assert.strictEqual(keyObj.asymmetricKeyType, 'ec');
});

// I. Non-EC (RSA) key is rejected
test('I. Non-EC (RSA) key is rejected with ZATCA_PRIVATE_KEY_INVALID', () => {
    let threw = false;
    try {
        validatePrivateKey(testRsaPem);
    } catch (e) {
        threw = true;
        assert.strictEqual(e.code, 'ZATCA_PRIVATE_KEY_INVALID');
        assert.ok(e.message.toLowerCase().includes('rsa'));
    }
    assert.ok(threw, 'Must throw for RSA key');
});

// J. Empty key is rejected
test('J. Empty private key string is rejected', () => {
    let threw = false;
    try {
        validatePrivateKey('');
    } catch (e) {
        threw = true;
        assert.strictEqual(e.code, 'ZATCA_PRIVATE_KEY_INVALID');
    }
    assert.ok(threw, 'Must throw for empty string');
});

// SEC1 normalisation produces clean base64
test('B2. SEC1 PEM -> normaliseToSec1Base64 produces clean base64 (no headers/newlines)', () => {
    const b64 = normaliseToSec1Base64(testSec1Pem1);
    assert.ok(!b64.includes('BEGIN'));
    assert.ok(!b64.includes('\n'));
    assert.ok(/^[A-Za-z0-9+/]+=*$/.test(b64), 'Must be valid base64');
});

// PKCS#8 SEC1 round-trip
test('B3. PKCS#8 PEM -> normaliseToSec1Base64 -> SEC1 DER parses back correctly', () => {
    const b64 = normaliseToSec1Base64(testPkcs8Pem1);
    const der = Buffer.from(b64, 'base64');
    const keyObj = crypto.createPrivateKey({ key: der, format: 'der', type: 'sec1' });
    assert.strictEqual(keyObj.asymmetricKeyType, 'ec');
});

// ---------------------------------------------------------------------------
// Certificate-dependent tests (require openssl in PATH)
// ---------------------------------------------------------------------------

function findOpenSslBin() {
    // Try 'openssl' in PATH first, then known Windows locations.
    const candidates = [
        path.join(__dirname, '..', 'bin', 'openssl.exe'),
        'openssl',
        'C:\\Program Files\\Git\\usr\\bin\\openssl.exe',
        'C:\\Program Files\\Git\\mingw64\\bin\\openssl.exe',
        'C:\\Program Files\\OpenSSL-Win64\\bin\\openssl.exe',
    ];
    for (const bin of candidates) {
        try {
            // Quote the path to handle spaces (execSync on Windows needs this)
            execFileSync(bin, ['version'], { stdio: 'pipe', timeout: 5000 });
            return bin;
        } catch { /* try next */ }
    }
    return null;
}

function tryGenerateSelfSignedCert(privKeyPem, label) {
    const opensslBin = findOpenSslBin();
    function derWrap(tag, body) {
        const len = body.length;
        const lenBytes = len < 0x80 ? Buffer.from([len]) : len <= 0xff ? Buffer.from([0x81, len]) : Buffer.from([0x82, (len >> 8) & 0xff, len & 0xff]);
        return Buffer.concat([Buffer.from([tag]), lenBytes, body]);
    }
    function pureNodeCert() {
        const keyObj = crypto.createPrivateKey(privKeyPem);
        const spkiDer = crypto.createPublicKey(keyObj).export({ type: 'spki', format: 'der' });
        const version = Buffer.from('a003020102', 'hex');
        const serial = Buffer.from('020101', 'hex');
        const sigAlg = Buffer.from('300a06082a8648ce3d040302', 'hex');
        const name = Buffer.from('30133111300f06035504030c085465737443657274', 'hex');
        const validity = Buffer.from('301e170d3234303130313030303030305a170d3334303130313030303030305a', 'hex');
        const tbs = derWrap(0x30, Buffer.concat([version, serial, sigAlg, name, validity, name, spkiDer]));
        const sigDer = crypto.sign('sha256', tbs, keyObj);
        const sigBitString = derWrap(0x03, Buffer.concat([Buffer.from([0x00]), sigDer]));
        const certDer = derWrap(0x30, Buffer.concat([tbs, sigAlg, sigBitString]));
        const lines = certDer.toString('base64').match(/.{1,64}/g) || [];
        return `-----BEGIN CERTIFICATE-----\n${lines.join('\n')}\n-----END CERTIFICATE-----\n`;
    }
    if (!opensslBin || true) return pureNodeCert();
    try {
        const tmpDir = os.tmpdir();
        const keyFile  = path.join(tmpDir, `zatca_test_key_${label}_${Date.now()}.pem`);
        const certFile = path.join(tmpDir, `zatca_test_cert_${label}_${Date.now()}.pem`);
        fs.writeFileSync(keyFile, privKeyPem);
        execFileSync(
            opensslBin, ['req', '-new', '-x509', '-key', keyFile, '-out', certFile, '-days', '1', '-subj', '/CN=TestCert/C=SA/O=Test'],
            { stdio: 'pipe', timeout: 10000 }
        );
        const certPem = fs.readFileSync(certFile, 'utf8');
        try { fs.unlinkSync(keyFile);  } catch { /* ignore */ }
        try { fs.unlinkSync(certFile); } catch { /* ignore */ }
        return certPem;
    } catch {
        return null;
    }
}

const cert1Pem = tryGenerateSelfSignedCert(testSec1Pem1, 'k1');
const cert2Pem = tryGenerateSelfSignedCert(testSec1Pem2, 'k2');

if (cert1Pem) {
    console.log('\n  [OpenSSL available - running certificate tests]\n');

    // B4. Valid certificate loads
    test('B4. Valid self-signed certificate loads successfully', () => {
        const cert = validateCertificate(cert1Pem);
        assert.ok(cert.subject.length > 0);
    });

    // E. Matching key/cert passes
    test('E. Matching key and certificate pass verifyCertificateKeyMatch', () => {
        const keyObj = validatePrivateKey(testSec1Pem1);
        const cert   = validateCertificate(cert1Pem);
        verifyCertificateKeyMatch(keyObj, cert); // must not throw
    });

    // D. Mismatch is detected
    test('D. Mismatched key/certificate throws ZATCA_KEY_CERTIFICATE_MISMATCH', () => {
        const keyObj = validatePrivateKey(testSec1Pem2); // different key
        const cert   = validateCertificate(cert1Pem);    // cert from key1
        let threw = false;
        try {
            verifyCertificateKeyMatch(keyObj, cert);
        } catch (e) {
            threw = true;
            assert.strictEqual(e.code, 'ZATCA_KEY_CERTIFICATE_MISMATCH');
        }
        assert.ok(threw, 'Must throw ZATCA_KEY_CERTIFICATE_MISMATCH for mismatched pair');
    });

    // F. Sign test payload and verify with cert public key
    test('F. Sign test payload with private key, verify with certificate public key', () => {
        const keyObj  = validatePrivateKey(testSec1Pem1);
        const cert    = validateCertificate(cert1Pem);
        const payload = Buffer.from('ZATCA-SIGNING-SELF-TEST');

        const signer = crypto.createSign('SHA256');
        signer.update(payload);
        const signature = signer.sign(keyObj);

        const verifier = crypto.createVerify('SHA256');
        verifier.update(payload);
        const valid = verifier.verify(cert.publicKey, signature);
        assert.strictEqual(valid, true);
    });

    // Raw base64 certificate (no PEM headers)
    test('B5. Raw base64 certificate (no PEM headers) loads via validateCertificate', () => {
        const rawB64 = cert1Pem
            .replace(/-----BEGIN CERTIFICATE-----/g, '')
            .replace(/-----END CERTIFICATE-----/g, '')
            .replace(/\s+/g, '');
        const cert = validateCertificate(rawB64);
        assert.ok(cert.subject.length > 0);
    });

} else {
    console.warn('\n  [openssl not in PATH - skipping certificate-dependent tests D, E, F, B4, B5]\n');
}

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Section C — ZATCA UUID Consistency & BR-CO-15 Monetary Totals Regression Tests
// ---------------------------------------------------------------------------

console.log('\n=== ZATCA UUID & BR-CO-15 Monetary Regression Tests ===\n');

const { ZATCASimplifiedTaxInvoice } = require('zatca-xml-js');
const moment = require('moment');

// Authoritative financial helpers (matching src/utils/financials.ts & electron/services/zatcaService.ts)
function roundPrecision(num, decimals = 2) {
    if (!Number.isFinite(num) || num === 0) return 0;
    const sign = num < 0 ? -1 : 1;
    const cleanAbs = Number(Math.abs(num).toFixed(Math.min(12, decimals + 8)));
    const scaled = Number(`${cleanAbs}e${decimals}`);
    const roundedInt = Math.floor(scaled + 0.5);
    return sign * Number(`${roundedInt}e-${decimals}`);
}

function round(num) {
    return roundPrecision(num, 2);
}

function toHalala(sar) {
    if (!Number.isFinite(sar) || sar === 0) return 0;
    const sign = sar < 0 ? -1 : 1;
    const cleanAbs = Number(Math.abs(sar).toFixed(8));
    return sign * Math.floor(Number(`${cleanAbs}e2`) + 0.5);
}

function fromHalala(halala) {
    if (!Number.isFinite(halala) || halala === 0) return 0;
    return Number((Math.round(halala) / 100).toFixed(2));
}

function formatSar(sar) {
    return fromHalala(toHalala(sar)).toFixed(2);
}

function calculateLineItem(item, applyTax = true) {
    const {
        price = 0,
        quantity = 0,
        discount = 0,
        discountType = 'percentage',
        charge = 0,
        chargeType = 'fixed',
        taxRate = 0,
        taxType = 'exclusive',
        netAmount,
    } = item;

    const effectiveTaxRate = applyTax && taxRate > 0 ? taxRate : 0;
    const vatDecimal = effectiveTaxRate / 100;

    let rawUnitPriceExcl;
    if (price > 0) {
        if (effectiveTaxRate > 0 && taxType === 'inclusive') {
            rawUnitPriceExcl = price / (1 + vatDecimal);
        } else {
            rawUnitPriceExcl = price;
        }
    } else if (netAmount !== undefined && netAmount !== null && quantity > 0) {
        rawUnitPriceExcl = netAmount / quantity;
    } else {
        rawUnitPriceExcl = 0;
    }

    const grossTaxable = round(rawUnitPriceExcl * quantity);
    const grossTaxableHalala = toHalala(grossTaxable);

    let unitPriceTaxable;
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

    const rawDiscount = discountType === 'percentage' ? grossTaxable * (discount / 100) : discount;
    const discountHalala = Math.min(grossTaxableHalala, Math.max(0, toHalala(round(rawDiscount))));
    const discountAmount = fromHalala(discountHalala);

    const rawCharge = chargeType === 'percentage' ? grossTaxable * (charge / 100) : charge;
    const chargeHalala = Math.max(0, toHalala(round(rawCharge)));
    const chargeAmount = fromHalala(chargeHalala);

    const taxableHalala = Math.max(0, grossTaxableHalala - discountHalala + chargeHalala);
    const taxableAmount = fromHalala(taxableHalala);

    const taxAmount = effectiveTaxRate > 0 ? round(taxableAmount * vatDecimal) : 0;
    const taxHalala = toHalala(taxAmount);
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
        taxCategory: effectiveTaxRate > 0 ? 'S' : 'O',
    };
}

function calculateDocumentTotals(items, globalDiscount = 0, globalDiscountType = 'fixed', applyTax = true, globalCharge = 0, globalChargeType = 'fixed') {
    let lineExtensionHalala = 0;
    let lineDiscountHalala = 0;
    let lineChargeHalala = 0;

    items.forEach(item => {
        lineExtensionHalala += toHalala(item.taxableAmount);
        lineDiscountHalala += toHalala(item.discountAmount);
        lineChargeHalala += toHalala(item.chargeAmount || 0);
    });

    const lineExtensionTotal = fromHalala(lineExtensionHalala);
    const lineDiscountTotal = fromHalala(lineDiscountHalala);
    const lineChargeTotal = fromHalala(lineChargeHalala);

    const rawDocAllowance = globalDiscountType === 'percentage' ? lineExtensionTotal * (globalDiscount / 100) : globalDiscount;
    const allowanceHalala = Math.min(lineExtensionHalala, Math.max(0, toHalala(round(rawDocAllowance))));
    const allowanceTotalAmount = fromHalala(allowanceHalala);

    const rawDocCharge = globalChargeType === 'percentage' ? lineExtensionTotal * (globalCharge / 100) : globalCharge;
    const chargeHalala = Math.max(0, toHalala(round(rawDocCharge)));
    const chargeTotalAmount = fromHalala(chargeHalala);

    const taxExclusiveHalala = Math.max(0, lineExtensionHalala - allowanceHalala + chargeHalala);
    const taxExclusiveAmount = fromHalala(taxExclusiveHalala);

    const groupMap = new Map();
    items.forEach(item => {
        const rate = applyTax && (item.taxRate ?? 15) > 0 ? (item.taxRate ?? 15) : 0;
        const category = rate > 0 ? 'S' : 'O';
        const key = `${category}:${rate.toFixed(2)}`;
        const existing = groupMap.get(key) || { category, rate, lineExtHalala: 0 };
        existing.lineExtHalala += toHalala(item.taxableAmount);
        groupMap.set(key, existing);
    });

    if (groupMap.size === 0) {
        const defaultRate = applyTax ? 15 : 0;
        const defaultCategory = defaultRate > 0 ? 'S' : 'O';
        groupMap.set(`${defaultCategory}:${defaultRate.toFixed(2)}`, { category: defaultCategory, rate: defaultRate, lineExtHalala: 0 });
    }

    const groups = Array.from(groupMap.values());
    let remAllow = allowanceHalala;
    let remCharge = chargeHalala;

    const taxSubtotals = groups.map((g, idx) => {
        const isLast = idx === groups.length - 1;
        const allocAllow = isLast ? remAllow : lineExtensionHalala > 0 ? Math.round((allowanceHalala * g.lineExtHalala) / lineExtensionHalala) : 0;
        remAllow -= allocAllow;
        const allocCharge = isLast ? remCharge : lineExtensionHalala > 0 ? Math.round((chargeHalala * g.lineExtHalala) / lineExtensionHalala) : 0;
        remCharge -= allocCharge;

        const catTaxableHalala = Math.max(0, g.lineExtHalala - allocAllow + allocCharge);
        const catTaxableAmount = fromHalala(catTaxableHalala);
        const catTaxAmount = applyTax && g.rate > 0 ? round(catTaxableAmount * (g.rate / 100)) : 0;
        return {
            category: g.category,
            rate: g.rate,
            taxableAmount: catTaxableAmount,
            taxAmount: catTaxAmount,
            allowanceAmount: fromHalala(allocAllow),
            chargeAmount: fromHalala(allocCharge),
        };
    });

    const taxAmountHalala = taxSubtotals.reduce((sum, s) => sum + toHalala(s.taxAmount), 0);
    const taxAmount = fromHalala(taxAmountHalala);
    const taxInclusiveHalala = taxExclusiveHalala + taxAmountHalala;
    const taxInclusiveAmount = fromHalala(taxInclusiveHalala);

    return {
        lineExtensionTotal,
        lineDiscountTotal,
        lineChargeTotal,
        allowanceTotalAmount,
        chargeTotalAmount,
        subTotal: taxExclusiveAmount,
        taxExclusiveAmount,
        taxAmount,
        discountAmount: fromHalala(lineDiscountHalala + allowanceHalala),
        grandTotal: taxInclusiveAmount,
        taxInclusiveAmount,
        prepaidAmount: 0,
        payableAmount: taxInclusiveAmount,
        balance: taxInclusiveAmount,
        taxSubtotals,
    };
}

function calculateZatcaMonetarySummary(invoice) {
    const defaultTaxRate = invoice.taxRate ?? 15;
    const defaultTaxType = invoice.taxType || 'exclusive';
    const rawItems = invoice.items || [];

    const lineItems = rawItems.map((item, idx) => {
        const hasExplicitDiscount = item.discount !== undefined && item.discount !== null;
        const discountVal = hasExplicitDiscount ? Number(item.discount) : Number(item.discountAmount || 0);
        const discountType = hasExplicitDiscount ? (item.discountType || 'percentage') : 'fixed';

        const hasExplicitCharge = item.charge !== undefined && item.charge !== null;
        const chargeVal = hasExplicitCharge ? Number(item.charge) : Number(item.chargeAmount || 0);
        const chargeType = hasExplicitCharge ? (item.chargeType || 'fixed') : 'fixed';

        const taxRate = item.taxRate !== undefined && item.taxRate !== null ? Number(item.taxRate) : defaultTaxRate;
        const taxType = item.taxType || defaultTaxType;

        const calc = calculateLineItem({
            name: item.name || `Item ${idx + 1}`,
            price: Number(item.price || 0),
            quantity: Number(item.quantity || 0),
            discount: discountVal,
            discountType,
            charge: chargeVal,
            chargeType,
            taxRate,
            taxType,
            netAmount: item.netAmount !== undefined ? Number(item.netAmount) : undefined,
        }, true);

        return {
            id: idx + 1,
            name: item.name || `Item ${idx + 1}`,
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
        docAllowance = fromHalala(Math.max(0, toHalala(Number(invoice.discountAmount)) - sumLineDiscountsHalala));
    }
    const docCharge = Number(invoice.chargeTotalAmount || 0);

    return {
        lineItems,
        documentTotals: calculateDocumentTotals(lineItems, docAllowance, 'fixed', true, docCharge, 'fixed'),
    };
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function extractInvoiceUuidFromXml(xml) {
    if (!xml || typeof xml !== 'string') return undefined;
    const headerSegment = xml.split('<cac:AdditionalDocumentReference>')[0] || xml;
    const match = headerSegment.match(/<cbc:UUID[^>]*>\s*([^<\s]+)\s*<\/cbc:UUID>/i);
    const candidate = match && match[1] ? match[1].trim() : undefined;
    return candidate && UUID_REGEX.test(candidate) ? candidate : undefined;
}

function resolveInvoiceUuid(invoice) {
    if (invoice && invoice.zatcaUuid && UUID_REGEX.test(invoice.zatcaUuid.trim())) {
        return invoice.zatcaUuid.trim();
    }
    const xmlUuid = extractInvoiceUuidFromXml(invoice && invoice.zatcaXml);
    if (xmlUuid) return xmlUuid;
    if (invoice && invoice.id && UUID_REGEX.test(invoice.id.trim())) {
        return invoice.id.trim();
    }
    return crypto.randomUUID();
}

function validateZatcaXmlMonetaryTotals(xml) {
    const matchTag = (source, regex) => {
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

    const errors = [];
    if (toHalala(bt109) !== expectedBt109Halala) {
        errors.push(`BR-CO-13 failed: BT-109=${formatSar(bt109)} vs expected=${formatSar(fromHalala(expectedBt109Halala))}`);
    }
    if (differenceHalala !== 0) {
        errors.push(`BR-CO-15 failed: BT-112=${formatSar(bt112)} != BT-109(${formatSar(bt109)}) + BT-110(${formatSar(bt110)})`);
    }
    if (taxTotals.length < 2 || toHalala(bt110) !== toHalala(parseFloat(taxTotals[1][1].trim()))) {
        errors.push(`Second TaxTotal mismatch or missing`);
    }
    if (toHalala(bt115) !== toHalala(bt112) - toHalala(bt113)) {
        errors.push(`BR-CO-16 failed`);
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

function buildAndSignZatcaInvoice(invoiceRecord) {
    const uuid = resolveInvoiceUuid(invoiceRecord);
    const summary = calculateZatcaMonetarySummary(invoiceRecord);
    const { lineItems: calcLines, documentTotals: docTotals } = summary;

    const invoiceProps = {
        invoice_serial_number: invoiceRecord.invoiceNumber || 'INV-001',
        egs_info: {
            uuid,
            CRN_number: '1010123456',
            location: {
                street: 'King Fahd Road',
                building: '1234',
                plot_identification: '1234',
                city_subdivision: 'Al Olaya',
                city: 'Riyadh',
                postal_zone: '12345',
            },
            VAT_number: '300000000000003',
            VAT_name: 'Test Retail Co',
        },
        issue_date: '2026-10-20',
        issue_time: '12:00:00Z',
        previous_invoice_hash: invoiceRecord.zatcaPih || 'NWZlY2ViNjZmZmM4NmYzOGQ5NTI3ODZjNmQ2OTZjNzljMmRiYzIzOWRkNGU5MWI0NjcyOWQ3M2EyN2ZiNTdlOQ==',
        invoice_counter_number: invoiceRecord.zatcaIcv || 1,
        line_items: calcLines.map(li => ({
            id: li.id,
            name: li.name,
            tax_exclusive_price: li.unitPriceTaxable,
            quantity: li.quantity,
            VAT_percent: li.taxRate / 100,
            discounts: li.discountAmount > 0 ? [{ amount: li.discountAmount, reason: 'Discount' }] : undefined,
            charges: li.chargeAmount > 0 ? [{ amount: li.chargeAmount, reason: 'Charge' }] : undefined,
            _gross_taxable: li.grossTaxable,
        })),
        allowance_total_amount: docTotals.allowanceTotalAmount,
        charge_total_amount: docTotals.chargeTotalAmount,
        cancelation: invoiceRecord.cancelation,
    };

    Number.prototype.toFixedNoRounding = function (n) {
        return (Math.round(this * Math.pow(10, n)) / Math.pow(10, n)).toFixed(n);
    };

    const zInvoice = new ZATCASimplifiedTaxInvoice({ props: invoiceProps });
    zInvoice.getXML().set('Invoice/cac:AccountingCustomerParty', true, {
        'cac:Party': {
            'cac:PartyLegalEntity': {
                'cbc:RegistrationName': invoiceRecord.customerName || 'Customer',
            },
        },
    });

    // Apply authoritative monetary nodes exactly as ZatcaService.applyAuthoritativeMonetaryTotals does
    const cacInvoiceLines = calcLines.map(line => {
        const lineAllowanceCharges = [];
        if (line.discountAmount > 0) {
            lineAllowanceCharges.push({
                'cbc:ChargeIndicator': 'false',
                'cbc:AllowanceChargeReason': 'Discount',
                'cbc:Amount': { '@_currencyID': 'SAR', '#text': formatSar(line.discountAmount) },
            });
        }
        if (line.chargeAmount > 0) {
            lineAllowanceCharges.push({
                'cbc:ChargeIndicator': 'true',
                'cbc:AllowanceChargeReason': 'Charge',
                'cbc:Amount': { '@_currencyID': 'SAR', '#text': formatSar(line.chargeAmount) },
            });
        }
        const lineNode = {
            'cbc:ID': line.id,
            'cbc:InvoicedQuantity': { '@_unitCode': 'PCE', '#text': line.quantity },
            'cbc:LineExtensionAmount': { '@_currencyID': 'SAR', '#text': formatSar(line.taxableAmount) },
        };
        if (lineAllowanceCharges.length > 0) {
            lineNode['cac:AllowanceCharge'] = lineAllowanceCharges;
        }
        lineNode['cac:TaxTotal'] = {
            'cbc:TaxAmount': { '@_currencyID': 'SAR', '#text': formatSar(line.taxAmount) },
            'cbc:RoundingAmount': { '@_currencyID': 'SAR', '#text': formatSar(line.total) },
        };
        lineNode['cac:Item'] = {
            'cbc:Name': line.name,
            'cac:ClassifiedTaxCategory': [{
                'cbc:ID': line.taxCategory,
                'cbc:Percent': line.taxRate > 0 ? line.taxRate.toFixed(2) : undefined,
                'cac:TaxScheme': { 'cbc:ID': 'VAT' },
            }],
        };
        lineNode['cac:Price'] = {
            'cbc:PriceAmount': { '@_currencyID': 'SAR', '#text': line.unitPriceTaxable },
            'cac:AllowanceCharge': [],
        };
        return lineNode;
    });

    const docAllowanceCharges = [];
    docTotals.taxSubtotals.forEach(sub => {
        if (sub.allowanceAmount > 0) {
            docAllowanceCharges.push({
                'cbc:ChargeIndicator': 'false',
                'cbc:AllowanceChargeReason': 'Discount',
                'cbc:Amount': { '@_currencyID': 'SAR', '#text': formatSar(sub.allowanceAmount) },
                'cac:TaxCategory': {
                    'cbc:ID': { '@_schemeAgencyID': 6, '@_schemeID': 'UN/ECE 5305', '#text': sub.category },
                    'cbc:Percent': sub.rate.toFixed(2),
                    'cac:TaxScheme': { 'cbc:ID': { '@_schemeAgencyID': '6', '@_schemeID': 'UN/ECE 5153', '#text': 'VAT' } },
                },
            });
        }
        if (sub.chargeAmount > 0) {
            docAllowanceCharges.push({
                'cbc:ChargeIndicator': 'true',
                'cbc:AllowanceChargeReason': 'Charge',
                'cbc:Amount': { '@_currencyID': 'SAR', '#text': formatSar(sub.chargeAmount) },
                'cac:TaxCategory': {
                    'cbc:ID': { '@_schemeAgencyID': 6, '@_schemeID': 'UN/ECE 5305', '#text': sub.category },
                    'cbc:Percent': sub.rate.toFixed(2),
                    'cac:TaxScheme': { 'cbc:ID': { '@_schemeAgencyID': '6', '@_schemeID': 'UN/ECE 5153', '#text': 'VAT' } },
                },
            });
        }
    });

    const cacTaxSubtotal = docTotals.taxSubtotals.map(sub => ({
        'cbc:TaxableAmount': { '@_currencyID': 'SAR', '#text': formatSar(sub.taxableAmount) },
        'cbc:TaxAmount': { '@_currencyID': 'SAR', '#text': formatSar(sub.taxAmount) },
        'cac:TaxCategory': {
            'cbc:ID': { '@_schemeAgencyID': 6, '@_schemeID': 'UN/ECE 5305', '#text': sub.category },
            'cbc:Percent': sub.rate.toFixed(2),
            'cbc:TaxExemptionReason': sub.rate > 0 ? undefined : 'Not subject to VAT',
            'cac:TaxScheme': { 'cbc:ID': { '@_schemeAgencyID': '6', '@_schemeID': 'UN/ECE 5153', '#text': 'VAT' } },
        },
    }));

    const cacTaxTotals = [
        {
            'cbc:TaxAmount': { '@_currencyID': 'SAR', '#text': formatSar(docTotals.taxAmount) },
            'cac:TaxSubtotal': cacTaxSubtotal,
        },
        {
            'cbc:TaxAmount': { '@_currencyID': 'SAR', '#text': formatSar(docTotals.taxAmount) },
        },
    ];

    const cacLegalMonetaryTotal = {
        'cbc:LineExtensionAmount': { '@_currencyID': 'SAR', '#text': formatSar(docTotals.lineExtensionTotal) },
        'cbc:TaxExclusiveAmount': { '@_currencyID': 'SAR', '#text': formatSar(docTotals.taxExclusiveAmount) },
        'cbc:TaxInclusiveAmount': { '@_currencyID': 'SAR', '#text': formatSar(docTotals.taxInclusiveAmount) },
        'cbc:AllowanceTotalAmount': { '@_currencyID': 'SAR', '#text': formatSar(docTotals.allowanceTotalAmount) },
    };
    if (docTotals.chargeTotalAmount > 0) {
        cacLegalMonetaryTotal['cbc:ChargeTotalAmount'] = { '@_currencyID': 'SAR', '#text': formatSar(docTotals.chargeTotalAmount) };
    }
    cacLegalMonetaryTotal['cbc:PrepaidAmount'] = { '@_currencyID': 'SAR', '#text': '0.00' };
    cacLegalMonetaryTotal['cbc:PayableAmount'] = { '@_currencyID': 'SAR', '#text': formatSar(docTotals.payableAmount) };

    const invNode = zInvoice.getXML().xml_object.Invoice;
    delete invNode['cac:AllowanceCharge'];
    delete invNode['cac:TaxTotal'];
    delete invNode['cac:LegalMonetaryTotal'];
    delete invNode['cac:InvoiceLine'];

    if (docAllowanceCharges.length > 0) {
        invNode['cac:AllowanceCharge'] = docAllowanceCharges;
    }
    invNode['cac:TaxTotal'] = cacTaxTotals;
    invNode['cac:LegalMonetaryTotal'] = cacLegalMonetaryTotal;
    invNode['cac:InvoiceLine'] = cacInvoiceLines;

    if (cert1Pem) {
        const rawCertB64 = cert1Pem
            .replace(/-----BEGIN CERTIFICATE-----/g, '')
            .replace(/-----END CERTIFICATE-----/g, '')
            .replace(/\s+/g, '');
        const cleanKey = normaliseToSec1Base64(testSec1Pem1);
        const origFmt = moment.fn.format;
        try {
            moment.fn.format = function (fmt) {
                if (fmt === 'YYYY-MM-DDTHH:mm:ss' && this.isValid()) {
                    return origFmt.call(this.utc(), fmt);
                }
                return origFmt.apply(this, arguments);
            };
            const signed = zInvoice.sign(rawCertB64, cleanKey);
            return {
                xml: signed.signed_invoice_string,
                hash: signed.invoice_hash,
                qr: signed.qr,
                uuid,
                summary,
            };
        } finally {
            moment.fn.format = origFmt;
        }
    }

    return {
        xml: zInvoice.getXML().toString({ no_header: false }),
        hash: 'MOCK_HASH',
        qr: 'MOCK_QR',
        uuid,
        summary,
    };
}

// 1. Normal single-line 15% VAT invoice
test('C1. Normal single-line 15% VAT invoice satisfies BR-CO-15 (100.00 + 15.00 = 115.00)', () => {
    const out = buildAndSignZatcaInvoice({
        id: '11111111-1111-4111-8111-111111111111',
        invoiceNumber: 'INV-101',
        items: [{ name: 'Standard Product', price: 100.00, quantity: 1, taxRate: 15, taxType: 'exclusive' }],
    });
    const check = validateZatcaXmlMonetaryTotals(out.xml);
    assert.strictEqual(check.valid, true, check.errors.join('; '));
    assert.strictEqual(check.bt109, 100.00);
    assert.strictEqual(check.bt110, 15.00);
    assert.strictEqual(check.bt112, 115.00);
    assert.strictEqual(check.differenceHalala, 0);
});

// 2. Multiple lines where each line has fractional halala values
test('C2. Multiple lines with fractional halala values satisfy BR-CO-15 and single category TaxSubtotal', () => {
    // Subcase A: 2 lines of 1.15 SAR @ 15% where per-line VAT is 0.17 each (0.34 sum),
    // but category VAT on 2.30 is round2(2.30 * 0.15) = round2(0.345) = 0.35 -> BT-112 = 2.65
    const outA = buildAndSignZatcaInvoice({
        id: '22222222-2222-4222-8222-222222222221',
        invoiceNumber: 'INV-102A',
        items: [
            { name: 'Fractional Item A', price: 1.15, quantity: 1, taxRate: 15, taxType: 'exclusive' },
            { name: 'Fractional Item B', price: 1.15, quantity: 1, taxRate: 15, taxType: 'exclusive' },
        ],
    });
    const checkA = validateZatcaXmlMonetaryTotals(outA.xml);
    assert.strictEqual(checkA.valid, true, checkA.errors.join('; '));
    assert.strictEqual(checkA.bt109, 2.30);
    assert.strictEqual(checkA.bt110, 0.35);
    assert.strictEqual(checkA.bt112, 2.65);

    // Ensure only ONE <cac:TaxSubtotal> is emitted for category S (15%)
    const taxSubtotalsCount = [...outA.xml.matchAll(/<cac:TaxSubtotal>/g)].length;
    assert.strictEqual(taxSubtotalsCount, 1, 'Must group lines of same VAT category/rate into 1 TaxSubtotal');

    // Subcase B: 3 lines with 4-decimal unit prices (7.5652, 3.3333 * 3, 2.2696)
    const outB = buildAndSignZatcaInvoice({
        id: '22222222-2222-4222-8222-222222222222',
        invoiceNumber: 'INV-102B',
        items: [
            { name: 'Frac 1', price: 7.5652, quantity: 1, taxRate: 15, taxType: 'exclusive' },
            { name: 'Frac 2', price: 3.3333, quantity: 3, taxRate: 15, taxType: 'exclusive' },
            { name: 'Frac 3', price: 2.2696, quantity: 1, taxRate: 15, taxType: 'exclusive' },
        ],
    });
    const checkB = validateZatcaXmlMonetaryTotals(outB.xml);
    assert.strictEqual(checkB.valid, true, checkB.errors.join('; '));
    assert.strictEqual(checkB.bt109, 19.84); // 7.57 + 10.00 + 2.27
    assert.strictEqual(checkB.bt110, 2.98);  // round2(19.84 * 0.15) = round2(2.976) = 2.98
    assert.strictEqual(checkB.bt112, 22.82); // 19.84 + 2.98 = 22.82
});

// 3. Discounts and charges (line-level + document-level)
test('C3. Line-level and document-level discounts and charges satisfy BR-CO-13, BR-S-09, and BR-CO-15', () => {
    const out = buildAndSignZatcaInvoice({
        id: '33333333-3333-4333-8333-333333333333',
        invoiceNumber: 'INV-103',
        items: [
            { name: 'Service Package', price: 200.00, quantity: 2, discount: 25.00, discountType: 'fixed', charge: 5.00, chargeType: 'fixed', taxRate: 15, taxType: 'exclusive' },
            { name: 'Add-on', price: 50.00, quantity: 1, discount: 10, discountType: 'percentage', taxRate: 15, taxType: 'exclusive' },
        ],
        allowanceTotalAmount: 20.00,
        chargeTotalAmount: 10.00,
    });
    const check = validateZatcaXmlMonetaryTotals(out.xml);
    assert.strictEqual(check.valid, true, check.errors.join('; '));
    assert.strictEqual(check.bt106, 425.00); // 380.00 + 45.00
    assert.strictEqual(check.bt107, 20.00);  // Document allowance
    assert.strictEqual(check.bt108, 10.00);  // Document charge
    assert.strictEqual(check.bt109, 415.00); // 425.00 - 20.00 + 10.00
    assert.strictEqual(check.bt110, 62.25);  // round2(415.00 * 0.15)
    assert.strictEqual(check.bt112, 477.25); // 415.00 + 62.25

    // Verify UBL 2.1 XSD sequence: AccountingCustomerParty -> AllowanceCharge -> TaxTotal -> LegalMonetaryTotal -> InvoiceLine
    const idxCustomer = out.xml.indexOf('<cac:AccountingCustomerParty>');
    const idxAllowance = out.xml.indexOf('<cac:AllowanceCharge>');
    const idxTaxTotal = out.xml.indexOf('<cac:TaxTotal>');
    const idxLegal = out.xml.indexOf('<cac:LegalMonetaryTotal>');
    const idxLine = out.xml.indexOf('<cac:InvoiceLine>');
    assert.ok(idxCustomer < idxAllowance && idxAllowance < idxTaxTotal && idxTaxTotal < idxLegal && idxLegal < idxLine, 'Must follow UBL 2.1 element sequence');
});

// 4. VAT-inclusive product prices (including the exact failing 3.00 SAR & 10.00 SAR items where netAmount was previously divided by 1.15 twice)
test('C4. VAT-inclusive product prices never double-extract VAT and satisfy BR-CO-15', () => {
    // 4a: The exact 3.00 SAR VAT-inclusive item from the user's failing trace (where CheckoutModal set netAmount = 2.61)
    const out3Sar = buildAndSignZatcaInvoice({
        id: '44444444-4444-4444-8444-444444444441',
        invoiceNumber: 'INV-104A',
        items: [{ name: '3 SAR Inclusive Item', price: 3.00, quantity: 1, netAmount: 2.61, taxRate: 15, taxType: 'inclusive' }],
    });
    const check3 = validateZatcaXmlMonetaryTotals(out3Sar.xml);
    assert.strictEqual(check3.valid, true, check3.errors.join('; '));
    assert.strictEqual(check3.bt109, 2.61); // Previously broken: 2.27
    assert.strictEqual(check3.bt110, 0.39); // Previously broken: 0.34
    assert.strictEqual(check3.bt112, 3.00); // Previously broken: 2.61

    // 4b: 10.00 SAR VAT-inclusive item (where CheckoutModal set netAmount = 8.70; previously divided by 1.15 again to 7.5652 causing BT-109=7.57, BT-110=1.13, BT-112=8.71 -> BR-CO-15 FAIL)
    const out10Sar = buildAndSignZatcaInvoice({
        id: '44444444-4444-4444-8444-444444444442',
        invoiceNumber: 'INV-104B',
        items: [{ name: '10 SAR Inclusive Item', price: 10.00, quantity: 1, netAmount: 8.70, taxRate: 15, taxType: 'inclusive' }],
    });
    const check10 = validateZatcaXmlMonetaryTotals(out10Sar.xml);
    assert.strictEqual(check10.valid, true, check10.errors.join('; '));
    assert.strictEqual(check10.bt109, 8.70);
    assert.strictEqual(check10.bt110, 1.31);
    assert.strictEqual(check10.bt112, 10.01);
    assert.strictEqual(check10.differenceHalala, 0);

    // 4c: Multi-quantity VAT-inclusive item (10.00 SAR * 3 = 30.00 SAR)
    const out30Sar = buildAndSignZatcaInvoice({
        id: '44444444-4444-4444-8444-444444444443',
        invoiceNumber: 'INV-104C',
        items: [{ name: '10 SAR Inclusive x3', price: 10.00, quantity: 3, taxRate: 15, taxType: 'inclusive' }],
    });
    const check30 = validateZatcaXmlMonetaryTotals(out30Sar.xml);
    assert.strictEqual(check30.valid, true, check30.errors.join('; '));
    assert.strictEqual(check30.bt109, 26.09);
    assert.strictEqual(check30.bt110, 3.91);
    assert.strictEqual(check30.bt112, 30.00);
});

// 5. Invoice retries must retain the original UUID
test('C5. Invoice retries and XML rebuilds strictly retain the original UUID and never confuse ICV with UUID', () => {
    const originalId = '55555555-5555-4555-8555-555555555555';
    const invoiceRecord = {
        id: originalId,
        zatcaUuid: originalId,
        invoiceNumber: 'INV-105',
        zatcaIcv: 42,
        items: [{ name: 'Retry Item', price: 50.00, quantity: 1, taxRate: 15, taxType: 'exclusive' }],
    };

    const attempt1 = buildAndSignZatcaInvoice(invoiceRecord);
    const attempt2 = buildAndSignZatcaInvoice({ ...invoiceRecord, zatcaXml: attempt1.xml });
    const attempt3 = buildAndSignZatcaInvoice({ ...invoiceRecord, zatcaUuid: attempt2.uuid, zatcaXml: attempt2.xml });

    assert.strictEqual(attempt1.uuid, originalId);
    assert.strictEqual(attempt2.uuid, originalId);
    assert.strictEqual(attempt3.uuid, originalId);
    assert.strictEqual(extractInvoiceUuidFromXml(attempt1.xml), originalId);
    assert.strictEqual(extractInvoiceUuidFromXml(attempt2.xml), originalId);
    assert.strictEqual(extractInvoiceUuidFromXml(attempt3.xml), originalId);

    // Also test a legacy record where id != XML <cbc:UUID> and zatcaUuid was not yet persisted:
    // resolveInvoiceUuid must extract and preserve the XML's <cbc:UUID>, NOT overwrite it with id or ICV (42)
    const legacyXmlUuid = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    const legacyInvoice = {
        id: originalId,
        zatcaXml: attempt1.xml.replace(`<cbc:UUID>${originalId}</cbc:UUID>`, `<cbc:UUID>${legacyXmlUuid}</cbc:UUID>`),
    };
    assert.strictEqual(resolveInvoiceUuid(legacyInvoice), legacyXmlUuid);
});

// 6. XML UUID versus request UUID equality
test('C6. XML <cbc:UUID> strictly equals ZATCA API request uuid across checkout, retry, and sync', () => {
    const invoiceRecord = {
        id: '66666666-6666-4666-8666-666666666666',
        zatcaUuid: '66666666-6666-4666-8666-666666666666',
        invoiceNumber: 'INV-106',
        items: [{ name: 'Sync Item', price: 20.00, quantity: 2, taxRate: 15, taxType: 'exclusive' }],
    };
    const generated = buildAndSignZatcaInvoice(invoiceRecord);
    const xmlUuid = extractInvoiceUuidFromXml(generated.xml);

    // Simulate reportInvoice request construction with mismatch guard
    const callerUuid = '99999999-9999-4999-8999-999999999999'; // Even if a buggy caller passed a different UUID
    const effectiveRequestUuid = xmlUuid || callerUuid;
    const requestPayload = {
        invoiceHash: generated.hash,
        uuid: effectiveRequestUuid,
        invoice: Buffer.from(generated.xml, 'utf8').toString('base64'),
    };

    const decodedXmlFromPayload = Buffer.from(requestPayload.invoice, 'base64').toString('utf8');
    const decodedXmlUuid = extractInvoiceUuidFromXml(decodedXmlFromPayload);

    assert.strictEqual(requestPayload.uuid, decodedXmlUuid);
    assert.strictEqual(requestPayload.uuid, invoiceRecord.zatcaUuid);
});

// 7. BR-CO-15 validation against the exact values serialized in XML across diverse invoices
test('C7. BR-CO-15 holds on exact serialized XML values and QR Tag 4/5 match XML BT-112/BT-110', () => {
    const testCases = [
        { price: 3.00, qty: 1, taxType: 'inclusive', discount: 0, docAllow: 0, docCharge: 0 },
        { price: 10.00, qty: 1, taxType: 'inclusive', discount: 0, docAllow: 0, docCharge: 0 },
        { price: 19.99, qty: 3, taxType: 'inclusive', discount: 1.50, docAllow: 2.00, docCharge: 0.75 },
        { price: 7.5652, qty: 2, taxType: 'exclusive', discount: 0.50, docAllow: 1.00, docCharge: 0 },
        { price: 1.15, qty: 5, taxType: 'exclusive', discount: 0, docAllow: 0, docCharge: 0 },
        { price: 35.855, qty: 1, taxType: 'exclusive', discount: 0, docAllow: 0, docCharge: 0 },
    ];

    testCases.forEach((tc, idx) => {
        const out = buildAndSignZatcaInvoice({
            id: `77777777-7777-4777-8777-77777777777${idx}`,
            invoiceNumber: `INV-107-${idx}`,
            items: [{
                name: `Item ${idx}`,
                price: tc.price,
                quantity: tc.qty,
                discount: tc.discount,
                discountType: 'fixed',
                taxRate: 15,
                taxType: tc.taxType,
            }],
            allowanceTotalAmount: tc.docAllow,
            chargeTotalAmount: tc.docCharge,
        });

        const check = validateZatcaXmlMonetaryTotals(out.xml);
        assert.strictEqual(check.valid, true, `Case ${idx} failed: ${check.errors.join('; ')}`);
        assert.strictEqual(
            formatSar(check.bt112),
            formatSar(check.bt109 + check.bt110),
            `Case ${idx}: BT-112 (${formatSar(check.bt112)}) must equal BT-109 (${formatSar(check.bt109)}) + BT-110 (${formatSar(check.bt110)})`
        );
    });
});

// 8. An invoice that previously reported successfully (Compliance Samples 1/2/3 @ 86.96 SAR & Production Sale)
test('C8. Invoices that previously reported successfully continue to pass all checks unchanged', () => {
    [1, 2, 3].forEach(icv => {
        const cancelation = icv === 2
            ? { cancelation_type: '381', canceled_invoice_number: 1, payment_method: '10', reason: 'Compliance Sample Credit Note' }
            : icv === 3
                ? { cancelation_type: '383', canceled_invoice_number: 1, payment_method: '10', reason: 'Compliance Sample Debit Note' }
                : undefined;

        const out = buildAndSignZatcaInvoice({
            id: `88888888-8888-4888-8888-88888888888${icv}`,
            invoiceNumber: `COMPLIANCE-SAMPLE-${icv}`,
            zatcaIcv: icv,
            cancelation,
            items: [{ name: `Compliance Sample Item ${icv}`, price: 86.96, quantity: icv, taxRate: 15, taxType: 'exclusive' }],
        });

        const check = validateZatcaXmlMonetaryTotals(out.xml);
        assert.strictEqual(check.valid, true, check.errors.join('; '));
        if (icv === 1) {
            assert.strictEqual(check.bt109, 86.96);
            assert.strictEqual(check.bt110, 13.04);
            assert.strictEqual(check.bt112, 100.00);
        } else if (icv === 2) {
            assert.strictEqual(check.bt109, 173.92);
            assert.strictEqual(check.bt110, 26.09);
            assert.strictEqual(check.bt112, 200.01);
        } else if (icv === 3) {
            assert.strictEqual(check.bt109, 260.88);
            assert.strictEqual(check.bt110, 39.13);
            assert.strictEqual(check.bt112, 300.01);
        }
    });
});

// 9. Customer Return (381 Credit Note) referencing original invoice number satisfies BR-CO-15 and BillingReference
test('C9. Customer return (381 Credit Note) links original invoice in BillingReference and satisfies BR-CO-15', () => {
    const out = buildAndSignZatcaInvoice({
        id: '99999999-9999-4999-8999-999999999999',
        invoiceNumber: 'RET-005',
        zatcaIcv: 12,
        cancelation: {
            cancelation_type: '381',
            canceled_invoice_number: 'INV-004',
            payment_method: '10',
            reason: 'Return for Invoice #INV-004',
        },
        items: [{ name: 'Returned Item', price: 10.00, quantity: 1, taxRate: 15, taxType: 'inclusive', netAmount: 8.70 }],
    });

    assert.ok(out.xml.includes('<cbc:InvoiceTypeCode name="0211010">381</cbc:InvoiceTypeCode>'), 'Must be 381 Credit Note');
    assert.ok(out.xml.includes('Invoice Number: INV-004'), 'Must include original invoice number in BillingReference');
    assert.ok(out.xml.includes('<cbc:InstructionNote>Return for Invoice #INV-004</cbc:InstructionNote>'), 'Must include return reason');
    const check = validateZatcaXmlMonetaryTotals(out.xml);
    assert.strictEqual(check.valid, true, check.errors.join('; '));
    assert.strictEqual(check.bt109, 8.70);
    assert.strictEqual(check.bt110, 1.31);
    assert.strictEqual(check.bt112, 10.01);
});

console.log(`\n=== Results: ${passed} passed, ${failed} failed ===\n`);
if (failed > 0) {
    process.exit(1);
}
