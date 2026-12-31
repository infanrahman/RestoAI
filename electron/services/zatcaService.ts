import { app, safeStorage } from 'electron';
import fs from 'fs/promises';
import fsSync from 'fs';
import path from 'path';
import { exec, execFileSync } from 'child_process';
import os from 'os';
import crypto from 'crypto';
import moment from 'moment';

export const ZATCA_GENESIS_PIH =
    'NWZlY2ViNjZmZmM4NmYzOGQ5NTI3ODZjNmQ2OTZjNzljMmRiYzIzOWRkNGU5MWI0NjcyOWQ3M2EyN2ZiNTdlOQ==';

export type ZatcaTaxCategory = 'S' | 'Z' | 'E' | 'O';
export type ZatcaPartyIdScheme = 'CRN' | '700' | 'MOM' | 'MLS' | 'SAG' | 'NAT' | 'GCC' | 'OTH';

export interface ZatcaConfig {
    csr: string;
    privateKey: string;
    complianceCsid?: string;
    complianceSecret?: string;
    productionCsid?: string;
    productionSecret?: string;
    requestId?: string;
    status: 'NOT_ONBOARDED' | 'CSR_GENERATED' | 'COMPLIANCE_OBTAINED' | 'CHECKED' | 'LIVE';
    environment: 'SIMULATION' | 'PRODUCTION' | 'SANDBOX';
    invoiceTypes?: '1100' | '0100';
    vatGroupMemberTin?: string;
    deviceUuid?: string;
    lastRenewedAt?: string;
}

export class ZatcaService {
    private configPath: string;

    constructor() {
        this.configPath = path.join(app.getPath('userData'), 'zatca_config.enc.json');
    }

    /**
     * Loads the ZATCA config, decrypting sensitive fields.
     */
    async getConfig(): Promise<ZatcaConfig | null> {
        try {
            const data = await fs.readFile(this.configPath, 'utf8');
            const config = JSON.parse(data);

            // Decrypt sensitive fields if safeStorage is available
            if (safeStorage.isEncryptionAvailable()) {
                if (config.privateKey && config.privateKey.startsWith('enc:')) {
                    config.privateKey = this.decryptField(config.privateKey);
                }
                if (config.complianceSecret && config.complianceSecret.startsWith('enc:')) {
                    config.complianceSecret = this.decryptField(config.complianceSecret);
                }
                if (config.productionSecret && config.productionSecret.startsWith('enc:')) {
                    config.productionSecret = this.decryptField(config.productionSecret);
                }
            }

            return config;
        } catch (error) {
            // File doesn't exist or is corrupted
            return null;
        }
    }

    /**
     * Saves the ZATCA config, encrypting sensitive fields.
     * Throws if the file cannot be written — callers must handle the error.
     * Also reads back the file after writing to verify it was persisted.
     */
    async saveConfig(config: ZatcaConfig): Promise<boolean> {
        const configToSave = { ...config };

        // Encrypt sensitive fields if safeStorage is available
        if (safeStorage.isEncryptionAvailable()) {
            if (configToSave.privateKey && !configToSave.privateKey.startsWith('enc:')) {
                configToSave.privateKey = this.encryptField(configToSave.privateKey);
            }
            if (configToSave.complianceSecret && !configToSave.complianceSecret.startsWith('enc:')) {
                configToSave.complianceSecret = this.encryptField(configToSave.complianceSecret);
            }
            if (configToSave.productionSecret && !configToSave.productionSecret.startsWith('enc:')) {
                configToSave.productionSecret = this.encryptField(configToSave.productionSecret);
            }
        }

        // Write the file — let the error propagate so the caller knows it failed
        await fs.writeFile(this.configPath, JSON.stringify(configToSave, null, 2), 'utf8');

        // Read back immediately to verify the file is actually on disk
        try {
            await fs.access(this.configPath);
        } catch {
            throw new Error(`ZATCA config was written but cannot be verified at: ${this.configPath}`);
        }

        console.log(`[ZATCA] Config saved and verified at: ${this.configPath}`);
        return true;
    }


    private encryptField(value: string): string {
        try {
            const encrypted = safeStorage.encryptString(value);
            return 'enc:' + encrypted.toString('base64');
        } catch (e) {
            console.error('Encryption failed for ZATCA field:', e);
            return value; // Fallback to plaintext if encryption fails (should we?)
        }
    }

    private decryptField(encryptedValue: string): string {
        try {
            if (!encryptedValue) return '';
            if (!encryptedValue.startsWith('enc:')) {
                return encryptedValue;
            }
            const base64 = encryptedValue.replace('enc:', '');
            const buffer = Buffer.from(base64, 'base64');
            return safeStorage.decryptString(buffer);
        } catch (e) {
            console.error('Decryption failed for ZATCA field:', e);
            return ''; // Return empty on failure to prevent using stale/broken keys
        }
    }

    private async findOpenSSLPath(): Promise<string> {
        // 1. Try bundled OpenSSL in resources (packed) or electron/bin (dev)
        const isPackaged = app.isPackaged;
        const bundledPath = isPackaged
            ? path.join(process.resourcesPath, 'bin', 'openssl.exe')
            : path.join(app.getAppPath(), 'electron', 'bin', 'openssl.exe');

        try {
            await fs.access(bundledPath);
            return bundledPath;
        } catch {
            // Ignore and fallback to system OpenSSL
        }

        // 2. Try system PATH openssl
        try {
            await new Promise<void>((resolve, reject) => {
                exec('openssl version', (err) => {
                    if (err) reject(err);
                    else resolve();
                });
            });
            return 'openssl';
        } catch {
            // Ignore and try specific paths
        }

        // 3. Try standard installation folders
        const paths = [
            'C:\\Program Files\\OpenSSL-Win64\\bin\\openssl.exe',
            'C:\\Program Files\\Git\\mingw64\\bin\\openssl.exe',
            'C:\\Program Files\\Git\\usr\\bin\\openssl.exe',
            'C:\\Program Files (x86)\\Git\\usr\\bin\\openssl.exe',
        ];

        for (const p of paths) {
            try {
                await fs.access(p);
                return p;
            } catch {
                // Ignore and check next
            }
        }

        throw new Error('OpenSSL not found. Please ensure Git is installed at C:\\Program Files\\Git or openssl is in your system PATH.');
    }

    private sanitizeCnfValue(val: string): string {
        if (!val) return '';
        return val.replace(/["\\#\n\r,=]/g, ' ').trim();
    }

    /**
     * Pure-Node ASN.1 DER PKCS#10 CSR builder for secp256k1 (fallback when OpenSSL binary is absent).
     */
    private static generateCsrPureNodeSecp256k1(params: {
        countryName: string;
        organizationName: string;
        organizationalUnit: string;
        commonName: string;
        templateName: string;
        formattedSerialNumber: string;
        vatNumber: string;
        invoiceTypes: string;
        registeredAddress: string;
        businessCategory: string;
    }): { csr: string; privateKey: string } {
        const { privateKey: privKeyObj, publicKey: pubKeyObj } = crypto.generateKeyPairSync('ec', {
            namedCurve: 'secp256k1',
        });
        const privateKey = privKeyObj.export({ type: 'sec1', format: 'pem' }) as string;
        const spkiDer = pubKeyObj.export({ type: 'spki', format: 'der' }) as Buffer;

        const derLen = (len: number): Buffer => {
            if (len < 0x80) return Buffer.from([len]);
            if (len <= 0xff) return Buffer.from([0x81, len]);
            return Buffer.from([0x82, (len >> 8) & 0xff, len & 0xff]);
        };
        const derWrap = (tag: number, body: Buffer): Buffer =>
            Buffer.concat([Buffer.from([tag]), derLen(body.length), body]);
        const encodeOid = (oid: string): Buffer => {
            const parts = oid.split('.').map((n) => parseInt(n, 10));
            const bytes: number[] = [40 * parts[0] + parts[1]];
            for (let i = 2; i < parts.length; i++) {
                let v = parts[i];
                const stack: number[] = [v & 0x7f];
                v = Math.floor(v / 128);
                while (v > 0) {
                    stack.push((v & 0x7f) | 0x80);
                    v = Math.floor(v / 128);
                }
                bytes.push(...stack.reverse());
            }
            return derWrap(0x06, Buffer.from(bytes));
        };
        const rdnEntry = (oid: string, value: string, printable = false): Buffer => {
            const strBuf = Buffer.from(value, 'utf8');
            const valNode = derWrap(printable ? 0x13 : 0x0c, strBuf);
            return derWrap(0x31, derWrap(0x30, Buffer.concat([encodeOid(oid), valNode])));
        };

        const subjectDer = derWrap(
            0x30,
            Buffer.concat([
                rdnEntry('2.5.4.6', params.countryName, true),
                rdnEntry('2.5.4.10', params.organizationName),
                rdnEntry('2.5.4.11', params.organizationalUnit),
                rdnEntry('2.5.4.3', params.commonName),
            ])
        );

        const templateExtValue = derWrap(0x0c, Buffer.from(params.templateName, 'utf8'));
        const extTemplate = derWrap(
            0x30,
            Buffer.concat([encodeOid('1.3.6.1.4.1.311.20.2'), derWrap(0x04, templateExtValue)])
        );

        const dirNameSeq = derWrap(
            0x30,
            Buffer.concat([
                rdnEntry('2.5.4.4', params.formattedSerialNumber),
                rdnEntry('0.9.2342.19200300.100.1.1', params.vatNumber),
                rdnEntry('2.5.4.12', params.invoiceTypes),
                rdnEntry('2.5.4.26', params.registeredAddress),
                rdnEntry('2.5.4.15', params.businessCategory),
            ])
        );
        const generalNameDir = derWrap(0xa4, dirNameSeq);
        const sanValue = derWrap(0x30, generalNameDir);
        const extSan = derWrap(0x30, Buffer.concat([encodeOid('2.5.29.17'), derWrap(0x04, sanValue)]));

        const extReqAttr = derWrap(
            0x30,
            Buffer.concat([
                encodeOid('1.2.840.113549.1.9.14'),
                derWrap(0x31, derWrap(0x30, Buffer.concat([extTemplate, extSan]))),
            ])
        );
        const attributes = derWrap(0xa0, extReqAttr);

        const cri = derWrap(
            0x30,
            Buffer.concat([Buffer.from([0x02, 0x01, 0x00]), subjectDer, spkiDer, attributes])
        );

        const sigDer = crypto.sign('sha256', cri, privKeyObj);
        const sigAlg = derWrap(0x30, encodeOid('1.2.840.10045.4.3.2'));
        const sigBitStr = derWrap(0x03, Buffer.concat([Buffer.from([0x00]), sigDer]));
        const csrDer = derWrap(0x30, Buffer.concat([cri, sigAlg, sigBitStr]));
        const csrLines = csrDer.toString('base64').match(/.{1,64}/g) || [];
        const csr = `-----BEGIN CERTIFICATE REQUEST-----\n${csrLines.join('\n')}\n-----END CERTIFICATE REQUEST-----\n`;
        return { csr, privateKey };
    }

    /**
     * Generates a ZATCA-compliant secp256k1 ECDSA key pair and CSR.
     */
    async generateCSR(options: {
        commonName: string;
        organizationName: string;
        organizationUnitName: string;
        organizationUnitTin?: string;
        countryName: string;
        serialNumber: string;
        solutionName?: string;
        appVersion?: string;
        registeredAddress: string;
        businessCategory: string;
        vatNumber: string;
        invoiceTypes?: '1100' | '0100';
        environment: 'PRODUCTION' | 'SIMULATION' | 'SANDBOX';
    }): Promise<{ csr: string; privateKey: string }> {
        const cleanVat = (options.vatNumber || '').trim();
        if (!/^3\d{13}3$/.test(cleanVat)) {
            throw new Error(`Invalid KSA VAT Registration Number "${cleanVat}". Must be 15 digits starting and ending with 3.`);
        }

        const isVatGroup = cleanVat[10] === '1';
        let resolvedOU = (options.organizationUnitName || options.organizationName || 'Main Branch').trim();
        if (isVatGroup) {
            const memberTin = (options.organizationUnitTin || '').replace(/\D/g, '');
            if (memberTin.length !== 10) {
                throw new Error(
                    'ZATCA_VAT_GROUP_TIN_REQUIRED: VAT number belongs to a VAT Group (11th digit is 1). ' +
                    'ZATCA requires the 10-digit Group Member TIN in CSR Organizational Unit (OU).'
                );
            }
            resolvedOU = memberTin;
        }

        const templateName =
            options.environment === 'PRODUCTION'
                ? 'ZATCA-Code-Signing'
                : options.environment === 'SANDBOX'
                    ? 'TSTZATCA-Code-Signing'
                    : 'PREZATCA-Code-Signing';

        const envPrefix =
            options.environment === 'PRODUCTION'
                ? 'PRD'
                : options.environment === 'SANDBOX'
                    ? 'TST'
                    : 'SIM';
        const rawSolution = (options.solutionName || 'BillingPro').replace(/[^A-Za-z0-9_-]/g, '') || 'BillingPro';
        const rawVersion = (options.appVersion || app?.getVersion?.() || '3.0.33').replace(/[^A-Za-z0-9._-]/g, '') || '3.0.33';

        let cleanUUID = '';
        if (options.serialNumber) {
            const match = options.serialNumber.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
            if (match) cleanUUID = match[0];
        }
        if (!cleanUUID) {
            cleanUUID = crypto.randomUUID();
        }
        const formattedSerialNumber = `1-${rawSolution}|2-${rawVersion}|3-${cleanUUID}`;
        const formattedCommonName = `${envPrefix}-${rawSolution}-${cleanVat}`;
        const invoiceTypes = options.invoiceTypes === '0100' ? '0100' : '1100';
        const cleanCountry = (options.countryName || 'SA').trim().slice(0, 2).toUpperCase() || 'SA';
        const cleanOrg = this.sanitizeCnfValue(options.organizationName || 'My Business') || 'My Business';
        const cleanOU = this.sanitizeCnfValue(resolvedOU) || 'Main Branch';
        const cleanAddress = this.sanitizeCnfValue(options.registeredAddress || 'Riyadh') || 'Riyadh';
        const cleanCategory = this.sanitizeCnfValue(options.businessCategory || 'Retail') || 'Retail';

        let opensslPath: string | null = null;
        try {
            opensslPath = await this.findOpenSSLPath();
        } catch {
            opensslPath = null;
        }

        if (!opensslPath) {
            return ZatcaService.generateCsrPureNodeSecp256k1({
                countryName: cleanCountry,
                organizationName: cleanOrg,
                organizationalUnit: cleanOU,
                commonName: formattedCommonName,
                templateName,
                formattedSerialNumber,
                vatNumber: cleanVat,
                invoiceTypes,
                registeredAddress: cleanAddress,
                businessCategory: cleanCategory,
            });
        }

        const tempDir = os.tmpdir();
        const timestamp = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        const configPath = path.join(tempDir, `zatca_config_${timestamp}.cnf`);
        const keyPath = path.join(tempDir, `zatca_key_${timestamp}.pem`);
        const csrPath = path.join(tempDir, `zatca_csr_${timestamp}.csr`);

        try {
            const cnfContent = `oid_section = OIDs
[ OIDs ]
certificateTemplateName = 1.3.6.1.4.1.311.20.2

[ req ]
default_bits = 2048
distinguished_name = dn
req_extensions = req_ext
prompt = no
default_md = sha256
utf8 = yes
string_mask = utf8only

[ req_ext ]
certificateTemplateName = ASN1:UTF8String:${templateName}
subjectAltName = ASN1:SEQUENCE:san_seq

[ dn ]
C=${cleanCountry}
O=${cleanOrg}
OU=${cleanOU}
CN=${this.sanitizeCnfValue(formattedCommonName)}

[ san_seq ]
dir = EXPLICIT:4,SEQUENCE:dir_rdns

[ dir_rdns ]
s1 = SET:rdn_sn
s2 = SET:rdn_uid
s3 = SET:rdn_title
s4 = SET:rdn_addr
s5 = SET:rdn_cat

[ rdn_sn ]
seq = SEQUENCE:av_sn
[ av_sn ]
oid = OID:2.5.4.4
val = FORMAT:UTF8,UTF8:${this.sanitizeCnfValue(formattedSerialNumber)}

[ rdn_uid ]
seq = SEQUENCE:av_uid
[ av_uid ]
oid = OID:0.9.2342.19200300.100.1.1
val = FORMAT:UTF8,UTF8:${cleanVat}

[ rdn_title ]
seq = SEQUENCE:av_title
[ av_title ]
oid = OID:2.5.4.12
val = FORMAT:UTF8,UTF8:${invoiceTypes}

[ rdn_addr ]
seq = SEQUENCE:av_addr
[ av_addr ]
oid = OID:2.5.4.26
val = FORMAT:UTF8,UTF8:${cleanAddress}

[ rdn_cat ]
seq = SEQUENCE:av_cat
[ av_cat ]
oid = OID:2.5.4.15
val = FORMAT:UTF8,UTF8:${cleanCategory}
`;

            await fs.writeFile(configPath, cnfContent, 'utf8');
            const execEnv = { ...process.env, OPENSSL_CONF: configPath };

            await new Promise<void>((resolve, reject) => {
                exec(`"${opensslPath}" ecparam -name secp256k1 -genkey -noout -out "${keyPath}"`, { env: execEnv }, (err, _stdout, stderr) => {
                    if (err) {
                        console.error('ZATCA OpenSSL secp256k1 key generation failed:', stderr);
                        reject(new Error(`Failed to generate secp256k1 EC private key: ${stderr || err.message}`));
                    } else resolve();
                });
            });

            await new Promise<void>((resolve, reject) => {
                exec(`"${opensslPath}" req -new -utf8 -sha256 -key "${keyPath}" -extensions req_ext -config "${configPath}" -out "${csrPath}"`, { env: execEnv }, (err, _stdout, stderr) => {
                    if (err) {
                        console.error('ZATCA OpenSSL CSR generation failed:', stderr);
                        reject(new Error(`Failed to generate CSR: ${stderr || err.message}`));
                    } else resolve();
                });
            });

            const privateKey = await fs.readFile(keyPath, 'utf8');
            const csr = await fs.readFile(csrPath, 'utf8');

            return { csr, privateKey };
        } catch (openSslErr) {
            console.warn('[ZATCA] OpenSSL CSR generation failed, falling back to pure-Node secp256k1 PKCS#10 generator:', openSslErr);
            return ZatcaService.generateCsrPureNodeSecp256k1({
                countryName: cleanCountry,
                organizationName: cleanOrg,
                organizationalUnit: cleanOU,
                commonName: formattedCommonName,
                templateName,
                formattedSerialNumber,
                vatNumber: cleanVat,
                invoiceTypes,
                registeredAddress: cleanAddress,
                businessCategory: cleanCategory,
            });
        } finally {
            try { await fs.unlink(configPath); } catch { /* ignore temp cleanup */ }
            try { await fs.unlink(keyPath); } catch { /* ignore temp cleanup */ }
            try { await fs.unlink(csrPath); } catch { /* ignore temp cleanup */ }
        }
    }

    private findOpenSSLPathSync(): string {
        const isPackaged = Boolean(app?.isPackaged);
        const candidates = [
            isPackaged && process.resourcesPath ? path.join(process.resourcesPath, 'bin', 'openssl.exe') : '',
            app?.getAppPath ? path.join(app.getAppPath(), 'electron', 'bin', 'openssl.exe') : '',
            path.join(process.cwd(), 'electron', 'bin', 'openssl.exe'),
        ].filter(Boolean);

        for (const p of candidates) {
            try {
                if (fsSync.existsSync(p)) return p;
            } catch {
                // continue
            }
        }
        return 'openssl';
    }

    /**
     * Electron's embedded BoringSSL drops secp256k1 support (OID 1.3.132.0.10), throwing
     * PUBLIC_KEY_DECODE_ERROR / DECODE_ERROR. Detects this so we transparently fall back
     * to our bundled OpenSSL 3 binary for secp256k1 operations.
     */
    private static isBoringSslUnsupportedCurveError(err: unknown): boolean {
        const msg = String((err as any)?.message || err || '');
        return /PUBLIC_KEY_DECODE_ERROR|OPENSSL_internal:DECODE_ERROR|DECODE_ERROR|unsupported.*curve/i.test(msg);
    }

    /**
     * Extracts SubjectPublicKeyInfo (SPKI) DER and curve name from an X.509 certificate,
     * working in both Node OpenSSL and Electron BoringSSL (where cert.publicKey throws on secp256k1).
     */
    private extractCertPublicKeyInfo(cert: crypto.X509Certificate, der: Buffer): {
        spkiDer: Buffer;
        curve: string;
        asymmetricKeyType: string;
        keyObject?: crypto.KeyObject;
    } {
        try {
            const pk = cert.publicKey;
            if (pk) {
                const spkiDer = pk.export({ type: 'spki', format: 'der' }) as Buffer;
                return {
                    spkiDer,
                    curve: pk.asymmetricKeyDetails?.namedCurve || 'secp256k1',
                    asymmetricKeyType: pk.asymmetricKeyType || 'ec',
                    keyObject: pk,
                };
            }
        } catch (err) {
            if (!ZatcaService.isBoringSslUnsupportedCurveError(err)) {
                throw err;
            }
        }

        // BoringSSL secp256k1 fallback: extract SPKI DER via @fidm/x509 (pure JS ASN.1 parser, zero subprocess)
        const pem = `-----BEGIN CERTIFICATE-----\n${der.toString('base64').replace(/(.{64})/g, '$1\n').trim()}\n-----END CERTIFICATE-----`;
        const { Certificate } = require('@fidm/x509');
        const fidmCert = Certificate.fromPEM(Buffer.from(pem, 'utf8'));
        const spkiDer: Buffer = Buffer.from(fidmCert.publicKeyRaw);
        const algoOid = String(fidmCert.publicKey?.oid || '');
        const isEc = algoOid === '1.2.840.10045.2.1' || fidmCert.publicKey?.algo === 'ecEncryption';
        // secp256k1 OID 1.3.132.0.10 in DER: 06 05 2b 81 04 00 0a
        // prime256v1 OID 1.2.840.10045.3.1.7 in DER: 06 08 2a 86 48 ce 3d 03 01 07
        const spkiHex = spkiDer.toString('hex');
        const curve = spkiHex.includes('06052b8104000a')
            ? 'secp256k1'
            : spkiHex.includes('06082a8648ce3d030107')
            ? 'prime256v1'
            : 'secp256k1';

        return {
            spkiDer,
            curve,
            asymmetricKeyType: isEc ? 'ec' : (fidmCert.publicKey?.algo || 'unknown'),
        };
    }

    /**
     * Validates an EC private key PEM and returns its SPKI public key DER.
     * Falls back transparently to bundled OpenSSL 3 when Electron's BoringSSL rejects secp256k1.
     */
    private validatePrivateKeyWithSpki(keyPem: string): {
        keyObj: crypto.KeyObject | null;
        spkiDer: Buffer;
        useOpenSsl: boolean;
    } {
        try {
            const keyObj = crypto.createPrivateKey({ key: keyPem, format: 'pem' });
            if (keyObj.asymmetricKeyType !== 'ec') {
                const err = new Error(
                    `ZATCA_PRIVATE_KEY_INVALID: Key type is "${keyObj.asymmetricKeyType}" but ZATCA requires "ec" (secp256k1). ` +
                    `Please re-generate the ZATCA CSR to create a fresh EC key pair.`
                );
                (err as any).code = 'ZATCA_PRIVATE_KEY_INVALID';
                throw err;
            }
            const spkiDer = crypto.createPublicKey(keyObj).export({ type: 'spki', format: 'der' }) as Buffer;
            console.log('[ZATCA] Private key validated — asymmetricKeyType: ec');
            return { keyObj, spkiDer, useOpenSsl: false };
        } catch (e) {
            if ((e as any)?.code === 'ZATCA_PRIVATE_KEY_INVALID') throw e;
            if (!ZatcaService.isBoringSslUnsupportedCurveError(e)) {
                const err = new Error(
                    `ZATCA_PRIVATE_KEY_INVALID: Cannot parse private key PEM. ` +
                    `The key may be corrupted or have invalid newlines. ` +
                    `Internal: ${(e as Error).message}`
                );
                (err as any).code = 'ZATCA_PRIVATE_KEY_INVALID';
                throw err;
            }
        }

        // BoringSSL secp256k1 fallback: validate & export SPKI public key via bundled OpenSSL (key piped via stdin, never on disk)
        try {
            const opensslPath = this.findOpenSSLPathSync();
            const spkiDer = execFileSync(opensslPath, ['pkey', '-pubout', '-outform', 'DER'], {
                input: Buffer.from(keyPem, 'utf8'),
                timeout: 10000,
                windowsHide: true,
            });
            if (!spkiDer || spkiDer.length < 40) {
                throw new Error('OpenSSL returned empty public key.');
            }
            console.log('[ZATCA] Private key validated via bundled OpenSSL (secp256k1 BoringSSL fallback) ✓');
            return { keyObj: null, spkiDer: Buffer.from(spkiDer), useOpenSsl: true };
        } catch (osslErr) {
            const err = new Error(
                `ZATCA_PRIVATE_KEY_INVALID: Cannot parse secp256k1 private key PEM via OpenSSL. ` +
                `Internal: ${(osslErr as Error).message}`
            );
            (err as any).code = 'ZATCA_PRIVATE_KEY_INVALID';
            throw err;
        }
    }

    /**
     * Signs raw bytes with ECDSA-SHA256 using Node crypto or bundled OpenSSL (for secp256k1 under Electron BoringSSL).
     */
    private signPayloadEcSha256(payload: Buffer, keyPem: string, keyObj: crypto.KeyObject | null): Buffer {
        if (keyObj) {
            const signer = crypto.createSign('SHA256');
            signer.update(payload);
            return signer.sign(keyObj);
        }

        const opensslPath = this.findOpenSSLPathSync();
        const tmpKey = path.join(os.tmpdir(), `zatca_k_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.pem`);
        try {
            fsSync.writeFileSync(tmpKey, keyPem, { mode: 0o600 });
            return execFileSync(opensslPath, ['dgst', '-sha256', '-sign', tmpKey], {
                input: payload,
                timeout: 15000,
                windowsHide: true,
            });
        } finally {
            try { fsSync.unlinkSync(tmpKey); } catch { /* ignore */ }
        }
    }

    /**
     * Verifies an ECDSA-SHA256 signature against a certificate's SPKI public key (Node crypto or bundled OpenSSL).
     */
    private verifyPayloadEcSha256(payload: Buffer, signature: Buffer, spkiDer: Buffer, keyObject?: crypto.KeyObject): boolean {
        if (keyObject) {
            const verifier = crypto.createVerify('SHA256');
            verifier.update(payload);
            return verifier.verify(keyObject, signature);
        }

        const opensslPath = this.findOpenSSLPathSync();
        const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        const tmpPub = path.join(os.tmpdir(), `zatca_pub_${suffix}.pem`);
        const tmpSig = path.join(os.tmpdir(), `zatca_sig_${suffix}.bin`);
        try {
            const spkiPem = `-----BEGIN PUBLIC KEY-----\n${spkiDer.toString('base64').replace(/(.{64})/g, '$1\n').trim()}\n-----END PUBLIC KEY-----\n`;
            fsSync.writeFileSync(tmpPub, spkiPem, 'utf8');
            fsSync.writeFileSync(tmpSig, signature);
            const out = execFileSync(opensslPath, ['dgst', '-sha256', '-verify', tmpPub, '-signature', tmpSig], {
                input: payload,
                timeout: 15000,
                windowsHide: true,
                encoding: 'utf8',
            });
            return /Verified OK/i.test(out);
        } catch {
            return false;
        } finally {
            try { fsSync.unlinkSync(tmpPub); } catch { /* ignore */ }
            try { fsSync.unlinkSync(tmpSig); } catch { /* ignore */ }
        }
    }

    signHash(hashBase64: string, privateKeyPem: string): string {
        try {
            let key = privateKeyPem;
            if (key.startsWith('enc:')) {
                key = this.decryptField(key);
            }
            key = ZatcaService.normalisePemNewlines(key);
            const { keyObj } = this.validatePrivateKeyWithSpki(key);
            const signature = this.signPayloadEcSha256(Buffer.from(hashBase64, 'utf8'), key, keyObj);
            return signature.toString('base64');
        } catch (error) {
            console.error('ZATCA ECDSA signing failed:', error);
            throw new Error(`Signing failed: ${(error as Error).message}`);
        }
    }

    /**
     * Normalises PEM newlines:
     * 1. Converts JSON-escaped "\\n" (two characters) back to real newlines.
     * 2. Converts Windows CRLF "\r\n" to Unix LF "\n".
     * This is safe on any PEM string because it only touches whitespace,
     * never the Base64 body itself.
     */
    static normalisePemNewlines(pem: string): string {
        // Replace JSON-escaped newlines (literal backslash-n) with real newlines.
        // This can happen if the PEM was double-serialised as a JSON string.
        let result = pem.replace(/\\n/g, '\n');
        // Replace Windows CRLF with Unix LF so header matching is consistent.
        result = result.replace(/\r\n/g, '\n');
        return result.trim();
    }

    /**
     * Validates an EC private key PEM and returns the KeyObject.
     * Throws a typed ZATCA_PRIVATE_KEY_INVALID error if the key is invalid.
     * Never logs the key material itself.
     */
    private validatePrivateKey(keyPem: string): crypto.KeyObject {
        let keyObj: crypto.KeyObject;
        try {
            keyObj = crypto.createPrivateKey({ key: keyPem, format: 'pem' });
        } catch (e) {
            const err = new Error(
                `ZATCA_PRIVATE_KEY_INVALID: Cannot parse private key PEM. ` +
                `The key may be corrupted or have invalid newlines. ` +
                `Internal: ${(e as Error).message}`
            );
            (err as any).code = 'ZATCA_PRIVATE_KEY_INVALID';
            throw err;
        }

        if (keyObj.asymmetricKeyType !== 'ec') {
            const err = new Error(
                `ZATCA_PRIVATE_KEY_INVALID: Key type is "${keyObj.asymmetricKeyType}" but ZATCA requires "ec" (secp256k1). ` +
                `Please re-generate the ZATCA CSR to create a fresh EC key pair.`
            );
            (err as any).code = 'ZATCA_PRIVATE_KEY_INVALID';
            throw err;
        }

        console.log('[ZATCA] Private key validated — asymmetricKeyType:', keyObj.asymmetricKeyType);
        return keyObj;
    }

    /**
     * Parses and decodes a ZATCA binarySecurityToken, detecting potential double-Base64 encoding.
     */
    private decodeZatcaCertificate(binarySecurityToken: string): { cert: crypto.X509Certificate; canonicalBase64: string; der: Buffer } {
        if (!binarySecurityToken) {
            const err = new Error('ZATCA_CERTIFICATE_INVALID: Certificate is empty.');
            (err as any).code = 'ZATCA_CERTIFICATE_INVALID';
            throw err;
        }

        // 1. Normalize JSON escaped newlines
        let normalizedStr = binarySecurityToken.replace(/\\r\\n/g, '\n').replace(/\\n/g, '\n');

        // 2 & 3. Remove PEM headers and whitespace
        normalizedStr = normalizedStr
            .replace(/-----BEGIN CERTIFICATE-----/g, '')
            .replace(/-----END CERTIFICATE-----/g, '')
            .replace(/\s+/g, '')
            .trim();

        // 4. Strictly validate outer Base64
        if (!/^[A-Za-z0-9+/]*={0,2}$/.test(normalizedStr)) {
            const err = new Error('ZATCA_CERTIFICATE_INVALID: Outer certificate is not valid Base64.');
            (err as any).code = 'ZATCA_CERTIFICATE_INVALID';
            throw err;
        }

        // 5. Decode Base64 once
        const first = Buffer.from(normalizedStr, 'base64');
        
        let der: Buffer;
        let detectedDoubleBase64 = false;

        // 6. Inspect resulting bytes to detect double-Base64 text
        const isAsciiBase64 = (buf: Buffer): boolean => {
            if (buf.length === 0) return false;
            for (let i = 0; i < buf.length; i++) {
                const b = buf[i];
                if (b > 127) return false; // Non-ASCII
                // Allow A-Z, a-z, 0-9, +, /, =, and whitespace (CR, LF, space, tab)
                if (!(/[A-Za-z0-9+/=\s]/.test(String.fromCharCode(b)))) {
                    return false;
                }
            }
            return true;
        };

        if (isAsciiBase64(first)) {
            const inner = first.toString('ascii').replace(/\s+/g, '').trim();
            // Validate valid Base64 padding/length roughly
            if (inner.length % 4 === 0) {
                const secondDecode = Buffer.from(inner, 'base64');
                // Check if it looks like an ASN.1 DER sequence (0x30)
                if (secondDecode.length > 0 && secondDecode[0] === 0x30) {
                    der = secondDecode;
                    detectedDoubleBase64 = true;
                } else {
                    der = first;
                }
            } else {
                der = first;
            }
        } else {
            der = first;
        }

        // 7. Validate that the final DER is actually an X.509 certificate
        let cert: crypto.X509Certificate;
        try {
            cert = new crypto.X509Certificate(der);
        } catch (e) {
            const err = new Error(`ZATCA_CERTIFICATE_INVALID: Cannot parse X.509 certificate. Internal: ${(e as Error).message}`);
            (err as any).code = 'ZATCA_CERTIFICATE_INVALID';
            throw err;
        }

        // 9. Add safe diagnostics only
        const outerLength = normalizedStr.length;
        const firstDecodedLength = first.length;
        const firstDecodedPrefixHex = first.length >= 2 ? first.subarray(0, 2).toString('hex') : '';
        const finalDerLength = der.length;
        const finalDerPrefixHex = der.length >= 2 ? der.subarray(0, 2).toString('hex') : '';
        const certificateSha256 = crypto.createHash('sha256').update(der).digest('hex');

        console.log(`[ZATCA] Certificate decoded. Diagnostics:\n` +
            `  outerLength: ${outerLength}\n` +
            `  firstDecodedLength: ${firstDecodedLength}\n` +
            `  firstDecodedPrefixHex: ${firstDecodedPrefixHex}\n` +
            `  detectedDoubleBase64: ${detectedDoubleBase64}\n` +
            `  finalDerLength: ${finalDerLength}\n` +
            `  finalDerPrefixHex: ${finalDerPrefixHex}\n` +
            `  certificateSha256: ${certificateSha256}`
        );

        // 13. Verify EC secp256k1 (primary ZATCA curve) or prime256v1/P-256 (backward compatibility)
        // Uses BoringSSL-safe SPKI extraction so Electron 39 never throws PUBLIC_KEY_DECODE_ERROR on secp256k1.
        const pubInfo = this.extractCertPublicKeyInfo(cert, der);
        if (!pubInfo.spkiDer || pubInfo.spkiDer.length < 40) {
             throw new Error('Certificate has no public key.');
        }
        if (pubInfo.asymmetricKeyType !== 'ec') {
             throw new Error(`Certificate public key is ${pubInfo.asymmetricKeyType}, expected ec.`);
        }
        const allowedCurves = ['secp256k1', 'prime256v1', 'P-256'];
        if (pubInfo.curve && !allowedCurves.includes(pubInfo.curve)) {
             throw new Error(`Certificate public key curve is ${pubInfo.curve}, expected secp256k1.`);
        }
        
        return { cert, canonicalBase64: der.toString('base64'), der };
    }

    /**
     * Extracts safe X.509 certificate metadata (expiry, subject, issuer, curve) for UI monitoring.
     */
    getCertificateMetadata(binarySecurityToken?: string): {
        valid: boolean;
        subject?: string;
        issuer?: string;
        validFrom?: string;
        validTo?: string;
        daysRemaining?: number;
        curve?: string;
        serialNumber?: string;
        error?: string;
    } {
        if (!binarySecurityToken) return { valid: false, error: 'No CSID provided' };
        try {
            const { cert, der } = this.decodeZatcaCertificate(binarySecurityToken);
            const pubInfo = this.extractCertPublicKeyInfo(cert, der);
            const validToDate = new Date(cert.validTo);
            const daysRemaining = Number.isFinite(validToDate.getTime())
                ? Math.floor((validToDate.getTime() - Date.now()) / (1000 * 60 * 60 * 24))
                : undefined;
            return {
                valid: true,
                subject: cert.subject.replace(/\n/g, ', '),
                issuer: cert.issuer.replace(/\n/g, ', '),
                validFrom: cert.validFrom,
                validTo: cert.validTo,
                daysRemaining,
                curve: pubInfo.curve,
                serialNumber: cert.serialNumber,
            };
        } catch (e: any) {
            return { valid: false, error: e?.message || String(e) };
        }
    }

    /**
     * Exports the decrypted ZATCA EGS credentials in a portable AES-256-GCM passphrase-encrypted bundle
     * so merchants can recover their Production CSID and private key if POS hardware fails.
     */
    async exportEncryptedBundle(passphrase: string): Promise<string> {
        if (!passphrase || passphrase.length < 8) {
            throw new Error('Passphrase must be at least 8 characters.');
        }
        const cfg = await this.getConfig();
        if (!cfg || !cfg.privateKey) {
            throw new Error('No onboarded ZATCA configuration found to export.');
        }
        const salt = crypto.randomBytes(16);
        const iv = crypto.randomBytes(12);
        const key = crypto.pbkdf2Sync(passphrase, salt, 210000, 32, 'sha256');
        const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
        const plaintext = Buffer.from(JSON.stringify(cfg), 'utf8');
        const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
        const tag = cipher.getAuthTag();
        return JSON.stringify(
            {
                format: 'ZATCA_EGS_BUNDLE_V1',
                exportedAt: new Date().toISOString(),
                kdf: 'PBKDF2-SHA256-210000',
                cipher: 'AES-256-GCM',
                salt: salt.toString('base64'),
                iv: iv.toString('base64'),
                tag: tag.toString('base64'),
                ciphertext: ciphertext.toString('base64'),
            },
            null,
            2
        );
    }

    /**
     * Decrypts and restores a portable AES-256-GCM EGS credentials bundle.
     */
    async importEncryptedBundle(bundleJson: string, passphrase: string): Promise<ZatcaConfig> {
        if (!passphrase) throw new Error('Passphrase is required.');
        let parsed: any;
        try {
            parsed = JSON.parse(bundleJson);
        } catch {
            throw new Error('Invalid EGS backup file (malformed JSON).');
        }
        if (parsed?.format !== 'ZATCA_EGS_BUNDLE_V1' || !parsed.salt || !parsed.iv || !parsed.tag || !parsed.ciphertext) {
            throw new Error('Unrecognized EGS backup bundle format.');
        }
        const salt = Buffer.from(parsed.salt, 'base64');
        const iv = Buffer.from(parsed.iv, 'base64');
        const tag = Buffer.from(parsed.tag, 'base64');
        const ciphertext = Buffer.from(parsed.ciphertext, 'base64');
        const key = crypto.pbkdf2Sync(passphrase, salt, 210000, 32, 'sha256');
        let decrypted: Buffer;
        try {
            const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
            decipher.setAuthTag(tag);
            decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
        } catch {
            throw new Error('Incorrect passphrase or corrupted EGS backup bundle.');
        }
        const restoredConfig = JSON.parse(decrypted.toString('utf8')) as ZatcaConfig;
        const normKey = ZatcaService.normalisePemNewlines(restoredConfig.privateKey || '');
        const keyInfo = this.validatePrivateKeyWithSpki(normKey);
        const csidToCheck = restoredConfig.productionCsid || restoredConfig.complianceCsid;
        if (csidToCheck) {
            const { cert, der } = this.decodeZatcaCertificate(csidToCheck);
            this.verifyCertificateKeyMatch(keyInfo.spkiDer, cert, der);
        }
        restoredConfig.privateKey = normKey;
        await this.saveConfig(restoredConfig);
        return restoredConfig;
    }

    /**
     * Verifies that the private key and certificate belong to the same key pair
     * by comparing the public key exported from the private key to the certificate's public key.
     * Throws ZATCA_KEY_CERTIFICATE_MISMATCH if they do not match.
     */
    private verifyCertificateKeyMatch(pubKeyDerFromPriv: Buffer, cert: crypto.X509Certificate, der: Buffer): void {
        try {
            const certPubInfo = this.extractCertPublicKeyInfo(cert, der);
            const certPubKeyDer = certPubInfo.spkiDer;

            if (!pubKeyDerFromPriv.equals(certPubKeyDer)) {
                const err = new Error(
                    'ZATCA_KEY_CERTIFICATE_MISMATCH: The private key does not match the ZATCA compliance certificate. ' +
                    'The certificate was likely issued for a different key pair. ' +
                    'Do NOT re-generate the ZATCA onboarding; check that the correct config file is being loaded.'
                );
                (err as any).code = 'ZATCA_KEY_CERTIFICATE_MISMATCH';
                throw err;
            }
            console.log('[ZATCA] Key/certificate public-key match verified ✓');
        } catch (e) {
            // Re-throw ZATCA_KEY_CERTIFICATE_MISMATCH as-is; wrap other errors
            if ((e as any).code === 'ZATCA_KEY_CERTIFICATE_MISMATCH') throw e;
            const err = new Error(
                `ZATCA_KEY_CERTIFICATE_MISMATCH: Unable to compare key and certificate public keys. ` +
                `Internal: ${(e as Error).message}`
            );
            (err as any).code = 'ZATCA_KEY_CERTIFICATE_MISMATCH';
            throw err;
        }
    }

    /**
     * Runs a local cryptographic self-test (BoringSSL-safe for secp256k1):
     * 1. Parses the private key and certificate (falling back to bundled OpenSSL under Electron BoringSSL).
     * 2. Verifies key and certificate belong to the same pair via SPKI DER comparison.
     * 3. Signs a test payload and verifies the signature using the certificate public key.
     */
    private runCryptoSelfTest(normalizedKeyPem: string, cert: crypto.X509Certificate, der: Buffer): {
        keyObj: crypto.KeyObject | null;
        cert: crypto.X509Certificate;
        useOpenSsl: boolean;
    } {
        // Step 1 & 2: Validate private key (Node OpenSSL or bundled OpenSSL fallback)
        const { keyObj, spkiDer, useOpenSsl } = this.validatePrivateKeyWithSpki(normalizedKeyPem);

        // Step 4: Verify key/cert match
        this.verifyCertificateKeyMatch(spkiDer, cert, der);

        // Step 5: Sign a test payload and verify with certificate public key
        const testPayload = Buffer.from('ZATCA-SIGNING-SELF-TEST');
        let testSignature: Buffer;
        try {
            testSignature = this.signPayloadEcSha256(testPayload, normalizedKeyPem, keyObj);
        } catch (e) {
            const err = new Error(
                `ZATCA_XML_SIGNING_FAILED: Self-test signing failed. ` +
                `The private key is present but cannot sign. ` +
                `Internal: ${(e as Error).message}`
            );
            (err as any).code = 'ZATCA_XML_SIGNING_FAILED';
            throw err;
        }

        try {
            const certPubInfo = this.extractCertPublicKeyInfo(cert, der);
            const valid = this.verifyPayloadEcSha256(testPayload, testSignature, certPubInfo.spkiDer, certPubInfo.keyObject);
            if (!valid) {
                const err = new Error(
                    'ZATCA_KEY_CERTIFICATE_MISMATCH: Self-test signature verification failed. ' +
                    'The signature produced by the private key cannot be verified with the certificate public key.'
                );
                (err as any).code = 'ZATCA_KEY_CERTIFICATE_MISMATCH';
                throw err;
            }
        } catch (e) {
            if ((e as any).code === 'ZATCA_KEY_CERTIFICATE_MISMATCH') throw e;
            const err = new Error(
                `ZATCA_KEY_CERTIFICATE_MISMATCH: Self-test signature verification threw an error. ` +
                `Internal: ${(e as Error).message}`
            );
            (err as any).code = 'ZATCA_KEY_CERTIFICATE_MISMATCH';
            throw err;
        }

        console.log('[ZATCA] Cryptographic self-test PASSED ✓ (sign + verify with certificate public key)');
        return { keyObj, cert, useOpenSsl };
    }

    /**
     * Normalises any EC private key PEM to raw SEC1 base64 — the format expected by zatca-xml-js.
     *
     * zatca-xml-js (signing/index.js lines 94-95) does:
     *   cleanUpPrivateKeyString(key) → strips ONLY "-----BEGIN EC PRIVATE KEY-----\n" (real newline)
     *                                  and "-----END EC PRIVATE KEY-----"
     *   then wraps bytes with       → "-----BEGIN EC PRIVATE KEY-----\n...\n-----END EC PRIVATE KEY-----"
     *
     * IMPORTANT: cleanUpPrivateKeyString uses a template literal with a REAL newline after the header.
     *   If the PEM has CRLF (\r\n) or literal \\n, the strip won't match and the header stays in the body,
     *   causing ASN.1 DECODE_ERROR.
     *   This is why normalisePemNewlines() MUST be called before this function.
     *
     * Key format rules:
     * - SEC1 (BEGIN EC PRIVATE KEY)  → strip headers, return raw base64 directly.
     * - PKCS#8 EC (BEGIN PRIVATE KEY, asymmetricKeyType==='ec') → convert to SEC1 DER, return base64.
     * - PKCS#8 RSA / any non-EC key → throw immediately with a clear error (wrong key type).
     */
    private normaliseToSec1Base64(keyPem: string): string {
        const isPkcs8Generic = keyPem.includes('BEGIN PRIVATE KEY') && !keyPem.includes('BEGIN EC PRIVATE KEY');
        const isSec1Ec = keyPem.includes('BEGIN EC PRIVATE KEY');

        if (isPkcs8Generic) {
            // Import the key to determine its algorithm before trying to export as SEC1
            let keyObj: crypto.KeyObject | null = null;
            try {
                keyObj = crypto.createPrivateKey({ key: keyPem, format: 'pem' });
            } catch (e) {
                if (ZatcaService.isBoringSslUnsupportedCurveError(e)) {
                    // Electron BoringSSL secp256k1 fallback: convert PKCS#8 EC key to SEC1 DER via bundled OpenSSL
                    try {
                        const opensslPath = this.findOpenSSLPathSync();
                        const sec1Der = execFileSync(opensslPath, ['ec', '-outform', 'DER'], {
                            input: Buffer.from(keyPem, 'utf8'),
                            timeout: 10000,
                            windowsHide: true,
                        });
                        return Buffer.from(sec1Der).toString('base64');
                    } catch (osslErr) {
                        const err = new Error(
                            `ZATCA_PRIVATE_KEY_INVALID: Failed to convert PKCS#8 secp256k1 key to SEC1 via OpenSSL. ` +
                            `Internal: ${(osslErr as Error).message}`
                        );
                        (err as any).code = 'ZATCA_PRIVATE_KEY_INVALID';
                        throw err;
                    }
                }
                const err = new Error(
                    `ZATCA_PRIVATE_KEY_INVALID: Cannot import PKCS#8 private key — it may be corrupted. ` +
                    `Internal: ${(e as Error).message}`
                );
                (err as any).code = 'ZATCA_PRIVATE_KEY_INVALID';
                throw err;
            }

            if (keyObj.asymmetricKeyType !== 'ec') {
                // The stored key is RSA or another non-EC algorithm — this will NEVER work with ZATCA.
                const err = new Error(
                    `ZATCA_PRIVATE_KEY_INVALID: The stored private key is of type "${keyObj.asymmetricKeyType}" ` +
                    `(expected "ec" / secp256k1). ZATCA requires an EC secp256k1 key. ` +
                    `Please click "Generate New CSR" to create a fresh key pair and re-onboard.`
                );
                (err as any).code = 'ZATCA_PRIVATE_KEY_INVALID';
                throw err;
            }

            // It's a PKCS#8-wrapped EC key — export as SEC1 DER
            try {
                const sec1Der = keyObj.export({ type: 'sec1', format: 'der' }) as Buffer;
                return sec1Der.toString('base64');
            } catch (e) {
                const err = new Error(
                    `ZATCA_PRIVATE_KEY_INVALID: Failed to convert PKCS#8 EC key to SEC1 format. ` +
                    `Internal: ${(e as Error).message}`
                );
                (err as any).code = 'ZATCA_PRIVATE_KEY_INVALID';
                throw err;
            }
        }

        if (isSec1Ec) {
            // Already SEC1 (BEGIN EC PRIVATE KEY) — strip PEM headers and return raw base64.
            // IMPORTANT: All whitespace (including any remaining \r, \n) is stripped so the result
            // is a clean base64 string. The zatca-xml-js library re-adds the headers with real \n.
            return keyPem
                .replace(/-----BEGIN EC PRIVATE KEY-----/g, '')
                .replace(/-----END EC PRIVATE KEY-----/g, '')
                .replace(/\s+/g, '')
                .trim();
        }

        // Unknown format — strip any headers and attempt as fallback
        console.warn('[ZATCA] Unrecognised private key format — stripping headers as fallback.');
        return keyPem
            .replace(/-----BEGIN [A-Z ]+-----/g, '')
            .replace(/-----END [A-Z ]+-----/g, '')
            .replace(/\s+/g, '')
            .trim();
    }

    /**
     * Signs an unsigned invoice XML using zatca-xml-js.
     *
     * Key format requirement (zatca-xml-js signing/index.js lines 94-98):
     *   The library calls cleanUpPrivateKeyString() which strips "BEGIN EC PRIVATE KEY" + real newline,
     *   then re-wraps with those same headers. Therefore private_key_string MUST be the raw base64 body
     *   of a SEC1 (RFC 5915) key, NOT PKCS#8 DER bytes.
     *   Passing PKCS#8 DER bytes causes: error:0c00006d:ASN.1 DECODE_ERROR.
     *
     * This method performs a full cryptographic self-test (key parse → cert parse → key/cert match
     * → sign/verify test payload) before attempting ZATCA XML signing.
     */
    public static roundHalfUp(num: number, decimals: number = 2): number {
        if (!Number.isFinite(num) || num === 0) return 0;
        const sign = num < 0 ? -1 : 1;
        const cleanAbs = Number(Math.abs(num).toFixed(Math.min(12, decimals + 8)));
        const scaled = Number(`${cleanAbs}e${decimals}`);
        const roundedInt = Math.floor(scaled + 0.5);
        return sign * Number(`${roundedInt}e-${decimals}`);
    }

    public static toHalala(sar: number): number {
        if (!Number.isFinite(sar) || sar === 0) return 0;
        const sign = sar < 0 ? -1 : 1;
        const cleanAbs = Number(Math.abs(sar).toFixed(8));
        return sign * Math.floor(Number(`${cleanAbs}e2`) + 0.5);
    }

    public static fromHalala(halala: number): number {
        if (!Number.isFinite(halala) || halala === 0) return 0;
        return Number((Math.round(halala) / 100).toFixed(2));
    }

    public static formatSar(sar: number): string {
        return ZatcaService.fromHalala(ZatcaService.toHalala(sar)).toFixed(2);
    }

    /**
     * Computes authoritative line and document monetary totals from `invoiceProps`
     * using integer-halala and Half-Up rounding rules so that:
     *   BT-106 = sum(BT-131)
     *   BT-109 = BT-106 - BT-107 + BT-108
     *   BT-117 = round2(BT-116 * rate / 100) per VAT category (BR-S-08 / BR-S-09)
     *   BT-110 = sum(BT-117) (BR-CO-14)
     *   BT-112 = BT-109 + BT-110 (BR-CO-15)
     *   BT-115 = BT-112 (BR-CO-16)
     */
    public static resolveExemptionMeta(
        category: ZatcaTaxCategory,
        code?: string,
        reason?: string
    ): { exemptionCode?: string; exemptionReason?: string } {
        if (category === 'S') return {};
        const defaults: Record<'Z' | 'E' | 'O', { code: string; reason: string }> = {
            Z: { code: 'VATEX-SA-32', reason: 'Export of goods' },
            E: { code: 'VATEX-SA-29', reason: 'Financial services mentioned in Article 29 of the VAT Regulations' },
            O: { code: 'VATEX-SA-OOS', reason: 'Not subject to VAT' },
        };
        const def = defaults[category];
        return {
            exemptionCode: (code && code.trim()) || def.code,
            exemptionReason: (reason && reason.trim()) || def.reason,
        };
    }

    public static computeAuthoritativeMonetaryTotals(invoiceProps: any) {
        const rawLines = Array.isArray(invoiceProps?.line_items) ? invoiceProps.line_items : [];

        const lines = rawLines.map((item: any, idx: number) => {
            const id = item.id ?? idx + 1;
            const rawName = String(item.name || `Item ${idx + 1}`).trim();
            const rawArabic = String(item.arabic_name || '').trim();
            const name = rawArabic && !rawName.includes(rawArabic) ? `${rawArabic} - ${rawName}` : rawName;
            const quantity = Number(item.quantity || 0);
            const unitPrice = Number(item.tax_exclusive_price || 0);
            const vatPercent = Number(item.VAT_percent || 0);
            const ratePct = ZatcaService.roundHalfUp(vatPercent * 100, 2);
            const explicitCat = item.tax_category as ZatcaTaxCategory | undefined;
            const category: ZatcaTaxCategory =
                ratePct > 0
                    ? 'S'
                    : explicitCat === 'Z' || explicitCat === 'E' || explicitCat === 'O'
                        ? explicitCat
                        : 'Z';
            const exMeta = ZatcaService.resolveExemptionMeta(category, item.exemption_code, item.exemption_reason);

            const grossTaxable = item._gross_taxable !== undefined
                ? ZatcaService.roundHalfUp(Number(item._gross_taxable), 2)
                : ZatcaService.roundHalfUp(unitPrice * quantity, 2);
            const grossHalala = ZatcaService.toHalala(grossTaxable);

            const discounts: Array<{ amount: number; reason: string }> = Array.isArray(item.discounts)
                ? item.discounts.map((d: any) => ({
                    amount: ZatcaService.fromHalala(ZatcaService.toHalala(ZatcaService.roundHalfUp(Number(d.amount || 0), 2))),
                    reason: d.reason || 'Discount'
                })).filter((d: any) => d.amount > 0)
                : [];
            const lineDiscountHalala = Math.min(
                grossHalala,
                discounts.reduce((sum, d) => sum + ZatcaService.toHalala(d.amount), 0)
            );

            const charges: Array<{ amount: number; reason: string }> = Array.isArray(item.charges)
                ? item.charges.map((c: any) => ({
                    amount: ZatcaService.fromHalala(ZatcaService.toHalala(ZatcaService.roundHalfUp(Number(c.amount || 0), 2))),
                    reason: c.reason || 'Charge'
                })).filter((c: any) => c.amount > 0)
                : [];
            const lineChargeHalala = charges.reduce((sum, c) => sum + ZatcaService.toHalala(c.amount), 0);

            const lineExtensionHalala = Math.max(0, grossHalala - lineDiscountHalala + lineChargeHalala);
            const lineExtensionAmount = ZatcaService.fromHalala(lineExtensionHalala);

            // BR-KSA-50: Line VAT amount = round2(LineExtensionAmount * rate / 100)
            const lineTaxAmount = ratePct > 0
                ? ZatcaService.roundHalfUp(lineExtensionAmount * (ratePct / 100), 2)
                : 0;
            const lineTaxHalala = ZatcaService.toHalala(lineTaxAmount);

            // BR-KSA-51: Line RoundingAmount = LineExtensionAmount + LineTaxAmount
            const lineRoundingAmount = ZatcaService.fromHalala(lineExtensionHalala + lineTaxHalala);

            return {
                id,
                name,
                quantity,
                unitPrice,
                ratePct,
                category,
                exemptionCode: exMeta.exemptionCode,
                exemptionReason: exMeta.exemptionReason,
                grossTaxable,
                discounts,
                charges,
                lineDiscountAmount: ZatcaService.fromHalala(lineDiscountHalala),
                lineChargeAmount: ZatcaService.fromHalala(lineChargeHalala),
                lineExtensionHalala,
                lineExtensionAmount,
                lineTaxHalala,
                lineTaxAmount,
                lineRoundingAmount
            };
        });

        const lineExtensionTotalHalala = lines.reduce((sum: number, l: any) => sum + l.lineExtensionHalala, 0);
        const lineExtensionTotal = ZatcaService.fromHalala(lineExtensionTotalHalala);

        const allowanceHalala = Math.min(
            lineExtensionTotalHalala,
            Math.max(0, ZatcaService.toHalala(ZatcaService.roundHalfUp(Number(invoiceProps?.allowance_total_amount || 0), 2)))
        );
        const allowanceTotalAmount = ZatcaService.fromHalala(allowanceHalala);

        const chargeHalala = Math.max(
            0,
            ZatcaService.toHalala(ZatcaService.roundHalfUp(Number(invoiceProps?.charge_total_amount || 0), 2))
        );
        const chargeTotalAmount = ZatcaService.fromHalala(chargeHalala);

        // BT-109: TaxExclusiveAmount = BT-106 - BT-107 + BT-108 (BR-CO-13)
        const taxExclusiveHalala = Math.max(0, lineExtensionTotalHalala - allowanceHalala + chargeHalala);
        const taxExclusiveAmount = ZatcaService.fromHalala(taxExclusiveHalala);

        // Group by VAT category, rate & exemptionCode (BG-23)
        const groupMap = new Map<
            string,
            { category: ZatcaTaxCategory; rate: number; exemptionCode?: string; exemptionReason?: string; lineExtHalala: number }
        >();
        lines.forEach((l: any) => {
            const key = `${l.category}:${l.ratePct.toFixed(2)}:${l.exemptionCode || ''}`;
            const existing = groupMap.get(key) || {
                category: l.category,
                rate: l.ratePct,
                exemptionCode: l.exemptionCode,
                exemptionReason: l.exemptionReason,
                lineExtHalala: 0,
            };
            existing.lineExtHalala += l.lineExtensionHalala;
            groupMap.set(key, existing);
        });
        if (groupMap.size === 0) {
            groupMap.set('S:15.00:', { category: 'S', rate: 15, lineExtHalala: 0 });
        }

        const groups = Array.from(groupMap.values());
        let remAllowanceHalala = allowanceHalala;
        let remChargeHalala = chargeHalala;

        const taxSubtotals = groups.map((g, idx) => {
            const isLast = idx === groups.length - 1;
            const allocAllowHalala = isLast
                ? remAllowanceHalala
                : lineExtensionTotalHalala > 0
                    ? Math.round((allowanceHalala * g.lineExtHalala) / lineExtensionTotalHalala)
                    : 0;
            remAllowanceHalala -= allocAllowHalala;

            const allocChargeHalala = isLast
                ? remChargeHalala
                : lineExtensionTotalHalala > 0
                    ? Math.round((chargeHalala * g.lineExtHalala) / lineExtensionTotalHalala)
                    : 0;
            remChargeHalala -= allocChargeHalala;

            const catTaxableHalala = Math.max(0, g.lineExtHalala - allocAllowHalala + allocChargeHalala);
            const catTaxableAmount = ZatcaService.fromHalala(catTaxableHalala);
            // BR-S-09: Category tax amount = round2(BT-116 * rate / 100)
            const catTaxAmount = g.rate > 0 ? ZatcaService.roundHalfUp(catTaxableAmount * (g.rate / 100), 2) : 0;

            return {
                category: g.category,
                rate: g.rate,
                exemptionCode: g.exemptionCode,
                exemptionReason: g.exemptionReason,
                taxableAmount: catTaxableAmount,
                taxAmount: catTaxAmount,
                allowanceAmount: ZatcaService.fromHalala(allocAllowHalala),
                chargeAmount: ZatcaService.fromHalala(allocChargeHalala)
            };
        });

        // BT-110: Document TaxAmount = sum(BT-117) (BR-CO-14)
        const taxAmountHalala = taxSubtotals.reduce((sum, s) => sum + ZatcaService.toHalala(s.taxAmount), 0);
        const taxAmount = ZatcaService.fromHalala(taxAmountHalala);

        // BT-112: TaxInclusiveAmount = BT-109 + BT-110 (BR-CO-15)
        const taxInclusiveHalala = taxExclusiveHalala + taxAmountHalala;
        const taxInclusiveAmount = ZatcaService.fromHalala(taxInclusiveHalala);
        const payableAmount = taxInclusiveAmount;

        return {
            lines,
            documentTotals: {
                lineExtensionTotal,
                allowanceTotalAmount,
                chargeTotalAmount,
                taxExclusiveAmount,
                taxAmount,
                taxInclusiveAmount,
                prepaidAmount: 0,
                payableAmount,
                taxSubtotals
            }
        };
    }

    /**
     * Applies authoritative monetary totals directly to the ZATCA XMLDocument
     * before hashing, QR generation, and signing so that XML, hash, signature, and QR
     * are 100% consistent and satisfy BR-CO-10..16, BR-S-08..09, and BR-KSA-50..51.
     */
    public static applyAuthoritativeMonetaryTotals(xmlDoc: any, invoiceProps: any): void {
        if (!xmlDoc || !xmlDoc.xml_object || !xmlDoc.xml_object.Invoice || !invoiceProps) return;
        const { lines, documentTotals } = ZatcaService.computeAuthoritativeMonetaryTotals(invoiceProps);

        // 1. Construct authoritative cac:InvoiceLine nodes
        const cacInvoiceLines = lines.map((line: any) => {
            const lineAllowanceCharges: any[] = [];
            line.discounts.forEach((d: any) => {
                lineAllowanceCharges.push({
                    "cbc:ChargeIndicator": "false",
                    "cbc:AllowanceChargeReason": d.reason || "Discount",
                    "cbc:Amount": {
                        "@_currencyID": "SAR",
                        "#text": ZatcaService.formatSar(d.amount)
                    }
                });
            });
            line.charges.forEach((c: any) => {
                lineAllowanceCharges.push({
                    "cbc:ChargeIndicator": "true",
                    "cbc:AllowanceChargeReason": c.reason || "Charge",
                    "cbc:Amount": {
                        "@_currencyID": "SAR",
                        "#text": ZatcaService.formatSar(c.amount)
                    }
                });
            });

            const lineNode: Record<string, any> = {
                "cbc:ID": line.id,
                "cbc:InvoicedQuantity": {
                    "@_unitCode": "PCE",
                    "#text": line.quantity
                },
                "cbc:LineExtensionAmount": {
                    "@_currencyID": "SAR",
                    "#text": ZatcaService.formatSar(line.lineExtensionAmount)
                }
            };

            if (lineAllowanceCharges.length > 0) {
                lineNode["cac:AllowanceCharge"] = lineAllowanceCharges;
            }

            lineNode["cac:TaxTotal"] = {
                "cbc:TaxAmount": {
                    "@_currencyID": "SAR",
                    "#text": ZatcaService.formatSar(line.lineTaxAmount)
                },
                "cbc:RoundingAmount": {
                    "@_currencyID": "SAR",
                    "#text": ZatcaService.formatSar(line.lineRoundingAmount)
                }
            };

            lineNode["cac:Item"] = {
                "cbc:Name": line.name,
                "cac:ClassifiedTaxCategory": [
                    {
                        "cbc:ID": line.category,
                        "cbc:Percent": line.ratePct.toFixed(2),
                        "cac:TaxScheme": {
                            "cbc:ID": "VAT"
                        }
                    }
                ]
            };

            lineNode["cac:Price"] = {
                "cbc:PriceAmount": {
                    "@_currencyID": "SAR",
                    "#text": line.unitPrice
                },
                "cac:AllowanceCharge": []
            };

            return lineNode;
        });

        // 2. Construct document-level cac:AllowanceCharge (BG-20 / BG-21) if present
        const docAllowanceCharges: any[] = [];
        documentTotals.taxSubtotals.forEach((sub: any) => {
            if (sub.allowanceAmount > 0) {
                docAllowanceCharges.push({
                    "cbc:ChargeIndicator": "false",
                    "cbc:AllowanceChargeReason": "Discount",
                    "cbc:Amount": {
                        "@_currencyID": "SAR",
                        "#text": ZatcaService.formatSar(sub.allowanceAmount)
                    },
                    "cac:TaxCategory": {
                        "cbc:ID": {
                            "@_schemeAgencyID": 6,
                            "@_schemeID": "UN/ECE 5305",
                            "#text": sub.category
                        },
                        "cbc:Percent": sub.rate.toFixed(2),
                        "cac:TaxScheme": {
                            "cbc:ID": {
                                "@_schemeAgencyID": "6",
                                "@_schemeID": "UN/ECE 5153",
                                "#text": "VAT"
                            }
                        }
                    }
                });
            }
            if (sub.chargeAmount > 0) {
                docAllowanceCharges.push({
                    "cbc:ChargeIndicator": "true",
                    "cbc:AllowanceChargeReason": "Charge",
                    "cbc:Amount": {
                        "@_currencyID": "SAR",
                        "#text": ZatcaService.formatSar(sub.chargeAmount)
                    },
                    "cac:TaxCategory": {
                        "cbc:ID": {
                            "@_schemeAgencyID": 6,
                            "@_schemeID": "UN/ECE 5305",
                            "#text": sub.category
                        },
                        "cbc:Percent": sub.rate.toFixed(2),
                        "cac:TaxScheme": {
                            "cbc:ID": {
                                "@_schemeAgencyID": "6",
                                "@_schemeID": "UN/ECE 5153",
                                "#text": "VAT"
                            }
                        }
                    }
                });
            }
        });

        // 3. Construct document-level cac:TaxTotal (grouped by VAT category/rate/exemption)
        const cacTaxSubtotal = documentTotals.taxSubtotals.map((sub: any) => {
            const isExemptOrZero = sub.category !== 'S';
            const exMeta = ZatcaService.resolveExemptionMeta(sub.category, sub.exemptionCode, sub.exemptionReason);
            const taxCategoryNode: Record<string, any> = {
                "cbc:ID": {
                    "@_schemeAgencyID": 6,
                    "@_schemeID": "UN/ECE 5305",
                    "#text": sub.category
                },
                "cbc:Percent": sub.rate.toFixed(2),
            };
            if (isExemptOrZero) {
                taxCategoryNode["cbc:TaxExemptionReasonCode"] = exMeta.exemptionCode;
                taxCategoryNode["cbc:TaxExemptionReason"] = exMeta.exemptionReason;
            }
            taxCategoryNode["cac:TaxScheme"] = {
                "cbc:ID": {
                    "@_schemeAgencyID": "6",
                    "@_schemeID": "UN/ECE 5153",
                    "#text": "VAT"
                }
            };
            return {
                "cbc:TaxableAmount": {
                    "@_currencyID": "SAR",
                    "#text": ZatcaService.formatSar(sub.taxableAmount)
                },
                "cbc:TaxAmount": {
                    "@_currencyID": "SAR",
                    "#text": ZatcaService.formatSar(sub.taxAmount)
                },
                "cac:TaxCategory": taxCategoryNode
            };
        });

        const cacTaxTotals = [
            {
                "cbc:TaxAmount": {
                    "@_currencyID": "SAR",
                    "#text": ZatcaService.formatSar(documentTotals.taxAmount)
                },
                "cac:TaxSubtotal": cacTaxSubtotal
            },
            {
                "cbc:TaxAmount": {
                    "@_currencyID": "SAR",
                    "#text": ZatcaService.formatSar(documentTotals.taxAmount)
                }
            }
        ];

        // 4. Construct cac:LegalMonetaryTotal in strict UBL 2.1 XSD sequence
        const cacLegalMonetaryTotal: Record<string, any> = {
            "cbc:LineExtensionAmount": {
                "@_currencyID": "SAR",
                "#text": ZatcaService.formatSar(documentTotals.lineExtensionTotal)
            },
            "cbc:TaxExclusiveAmount": {
                "@_currencyID": "SAR",
                "#text": ZatcaService.formatSar(documentTotals.taxExclusiveAmount)
            },
            "cbc:TaxInclusiveAmount": {
                "@_currencyID": "SAR",
                "#text": ZatcaService.formatSar(documentTotals.taxInclusiveAmount)
            },
            "cbc:AllowanceTotalAmount": {
                "@_currencyID": "SAR",
                "#text": ZatcaService.formatSar(documentTotals.allowanceTotalAmount)
            }
        };

        if (documentTotals.chargeTotalAmount > 0) {
            cacLegalMonetaryTotal["cbc:ChargeTotalAmount"] = {
                "@_currencyID": "SAR",
                "#text": ZatcaService.formatSar(documentTotals.chargeTotalAmount)
            };
        }

        cacLegalMonetaryTotal["cbc:PrepaidAmount"] = {
            "@_currencyID": "SAR",
            "#text": "0.00"
        };
        cacLegalMonetaryTotal["cbc:PayableAmount"] = {
            "@_currencyID": "SAR",
            "#text": ZatcaService.formatSar(documentTotals.payableAmount)
        };

        // 5. Re-insert post-party elements in strict UBL 2.1 XSD sequence:
        //    Delivery -> PaymentMeans -> AllowanceCharge -> TaxTotal -> LegalMonetaryTotal -> InvoiceLine
        const invNode = xmlDoc.xml_object.Invoice;
        const existingDelivery = invNode["cac:Delivery"];
        const existingPaymentMeans = invNode["cac:PaymentMeans"];
        delete invNode["cac:Delivery"];
        delete invNode["cac:PaymentMeans"];
        delete invNode["cac:AllowanceCharge"];
        delete invNode["cac:TaxTotal"];
        delete invNode["cac:LegalMonetaryTotal"];
        delete invNode["cac:InvoiceLine"];

        if (invoiceProps._delivery_date && !invoiceProps.cancelation) {
            invNode["cac:Delivery"] = {
                "cbc:ActualDeliveryDate": invoiceProps._delivery_date
            };
        } else if (existingDelivery) {
            invNode["cac:Delivery"] = existingDelivery;
        }
        if (existingPaymentMeans) {
            invNode["cac:PaymentMeans"] = existingPaymentMeans;
        } else if (invoiceProps._payment_method && !invoiceProps.cancelation) {
            invNode["cac:PaymentMeans"] = {
                "cbc:PaymentMeansCode": String(invoiceProps._payment_method)
            };
        }
        if (docAllowanceCharges.length > 0) {
            invNode["cac:AllowanceCharge"] = docAllowanceCharges;
        }
        invNode["cac:TaxTotal"] = cacTaxTotals;
        invNode["cac:LegalMonetaryTotal"] = cacLegalMonetaryTotal;
        invNode["cac:InvoiceLine"] = cacInvoiceLines;
    }

    async signInvoiceXml(unsignedXml: string, certificatePem: string, privateKeyPem: string): Promise<{ signedXml: string; hash: string; qr: string }> {
        try {
            // --- Step 1: Decrypt if stored encrypted ---
            let key = privateKeyPem;
            if (key.startsWith('enc:')) {
                key = this.decryptField(key);
            }

            if (!key || key.trim() === '') {
                const err = new Error('ZATCA_PRIVATE_KEY_INVALID: Private key is empty or could not be decrypted. Please re-onboard ZATCA.');
                (err as any).code = 'ZATCA_PRIVATE_KEY_INVALID';
                throw err;
            }

            // --- Step 2: Normalise newlines (MUST happen before any PEM operations) ---
            key = ZatcaService.normalisePemNewlines(key);

            // --- Step 3: Decode and canonicalize the certificate ---
            const { cert, canonicalBase64, der } = this.decodeZatcaCertificate(certificatePem);

            // --- Step 4: Cryptographic self-test (validates key, cert, key/cert match, sign/verify) ---
            const { useOpenSsl } = this.runCryptoSelfTest(key, cert, der);

            // --- Step 5: Convert key to SEC1 raw base64 for zatca-xml-js ---
            const cleanKey = this.normaliseToSec1Base64(key);

            if (!cleanKey) {
                const err = new Error('ZATCA_PRIVATE_KEY_INVALID: Private key normalisation produced an empty result. Please re-onboard ZATCA.');
                (err as any).code = 'ZATCA_PRIVATE_KEY_INVALID';
                throw err;
            }

            // --- Step 6: Sign the invoice XML ---
            const { ZATCASimplifiedTaxInvoice } = require('zatca-xml-js');

            // MONKEY PATCH zatca-xml-js rounding bug (BR-CO-15 & 1-cent discrepancy fix).
            // The library truncates values (using floor) instead of rounding half-up.
            // This causes TaxInclusiveAmount to not equal TaxExclusiveAmount + TaxAmount exactly.
            // We MUST apply this AFTER the require() statement, because the library defines its own broken
            // version at module load time, which was overwriting our patch.
            // @ts-ignore: Monkey patch for zatca-xml-js library
            Number.prototype.toFixedNoRounding = function(n: number) {
                return (Math.round((this as number) * Math.pow(10, n)) / Math.pow(10, n)).toFixed(n);
            };

            // If unsignedXml is a JSON props object, use the library's own template generator.
            // This ensures the canonical XML used for hashing matches the submitted XML exactly,
            // preventing invoiceHash_QRCODE_INVALID errors caused by canonicalization mismatches
            // between our hand-crafted XML templates and the library's internal format.
            let invoice: any;
            if (unsignedXml.trim().startsWith('{')) {
                const invoiceProps = JSON.parse(unsignedXml);
                invoice = new ZATCASimplifiedTaxInvoice({ props: invoiceProps });
            } else {
                invoice = new ZATCASimplifiedTaxInvoice({ invoice_xml_str: unsignedXml });
            }

            // Fix for BR-KSA-71: Inject buyer name for Simplified Summary Invoices (0211010)
            // For compliance samples, _customer_name is not set → defaults to 'Customer'.
            // For production Sale Bills, generateZatcaXML sets _customer_name to the real
            // customer name so the correct buyer appears on the invoice.
            let buyerName = 'Customer';
            let isStandardB2B = false;
            let isPrepayment = false;
            let buyerParty: Record<string, any> | null = null;
            let sellerPartyIdScheme: ZatcaPartyIdScheme = 'CRN';
            if (unsignedXml.trim().startsWith('{')) {
                try {
                    const parsedForBuyer = JSON.parse(unsignedXml);
                    if (parsedForBuyer._customer_name && typeof parsedForBuyer._customer_name === 'string') {
                        buyerName = parsedForBuyer._customer_name.trim() || 'Customer';
                    }
                    if (parsedForBuyer._is_standard_b2b) {
                        isStandardB2B = true;
                        buyerParty = parsedForBuyer._buyer_party || null;
                    }
                    if (parsedForBuyer._is_prepayment) {
                        isPrepayment = true;
                    }
                    if (parsedForBuyer._seller_party_id_scheme) {
                        sellerPartyIdScheme = parsedForBuyer._seller_party_id_scheme;
                    }
                } catch { /* use default */ }
            }
            if (invoice && invoice.getXML && typeof invoice.getXML === 'function') {
                const xmlObj = invoice.getXML();
                const invNodeForType = xmlObj.xml_object?.Invoice;
                if (isPrepayment && invNodeForType && invNodeForType["cbc:InvoiceTypeCode"]) {
                    if (typeof invNodeForType["cbc:InvoiceTypeCode"] === 'object') {
                        invNodeForType["cbc:InvoiceTypeCode"]["#text"] = "386";
                    } else {
                        invNodeForType["cbc:InvoiceTypeCode"] = {
                            "@_name": isStandardB2B ? "0100000" : "0200000",
                            "#text": "386",
                        };
                    }
                }
                const invNodeForSeller = xmlObj.xml_object?.Invoice;
                const supplierParty = invNodeForSeller?.["cac:AccountingSupplierParty"]?.["cac:Party"];
                if (supplierParty?.["cac:PartyIdentification"]?.["cbc:ID"] && sellerPartyIdScheme !== 'CRN') {
                    const idObj = supplierParty["cac:PartyIdentification"]["cbc:ID"];
                    if (typeof idObj === 'object') {
                        idObj["@_schemeID"] = sellerPartyIdScheme;
                    } else {
                        supplierParty["cac:PartyIdentification"]["cbc:ID"] = {
                            "@_schemeID": sellerPartyIdScheme,
                            "#text": String(idObj),
                        };
                    }
                }

                if (isStandardB2B && buyerParty) {
                    const invNode = xmlObj.xml_object?.Invoice;
                    if (invNode && invNode["cbc:InvoiceTypeCode"]) {
                        if (typeof invNode["cbc:InvoiceTypeCode"] === 'object') {
                            invNode["cbc:InvoiceTypeCode"]["@_name"] = "0100000";
                        } else {
                            invNode["cbc:InvoiceTypeCode"] = {
                                "@_name": "0100000",
                                "#text": String(invNode["cbc:InvoiceTypeCode"])
                            };
                        }
                    }

                    const customerPartyPayload: Record<string, any> = {};
                    if (buyerParty.crNumber) {
                        customerPartyPayload["cac:PartyIdentification"] = {
                            "cbc:ID": {
                                "@_schemeID": buyerParty.partyIdScheme || "CRN",
                                "#text": String(buyerParty.crNumber).trim()
                            }
                        };
                    }
                    const postalAddr: Record<string, any> = {
                        "cbc:StreetName": buyerParty.street || 'Main Street',
                        "cbc:BuildingNumber": buyerParty.building || '0000',
                    };
                    if (buyerParty.plotIdentification) {
                        postalAddr["cbc:PlotIdentification"] = buyerParty.plotIdentification;
                    }
                    postalAddr["cbc:CitySubdivisionName"] = buyerParty.district || 'District';
                    postalAddr["cbc:CityName"] = buyerParty.city || 'Riyadh';
                    postalAddr["cbc:PostalZone"] = buyerParty.postalZone || '11564';
                    postalAddr["cac:Country"] = {
                        "cbc:IdentificationCode": buyerParty.countryCode || 'SA'
                    };
                    customerPartyPayload["cac:PostalAddress"] = postalAddr;

                    if (buyerParty.vatNumber) {
                        customerPartyPayload["cac:PartyTaxScheme"] = {
                            "cbc:CompanyID": String(buyerParty.vatNumber).trim(),
                            "cac:TaxScheme": {
                                "cbc:ID": "VAT"
                            }
                        };
                    }
                    customerPartyPayload["cac:PartyLegalEntity"] = {
                        "cbc:RegistrationName": buyerParty.name || buyerName
                    };

                    xmlObj.set("Invoice/cac:AccountingCustomerParty", true, {
                        "cac:Party": customerPartyPayload
                    });
                } else {
                    xmlObj.set("Invoice/cac:AccountingCustomerParty", true, {
                        "cac:Party": {
                            "cac:PartyLegalEntity": {
                                "cbc:RegistrationName": buyerName
                            }
                        }
                    });
                }
            }

            if (unsignedXml.trim().startsWith('{') && invoice && invoice.getXML && typeof invoice.getXML === 'function') {
                const parsedProps = JSON.parse(unsignedXml);
                ZatcaService.applyAuthoritativeMonetaryTotals(invoice.getXML(), parsedProps);
                console.log(
                    `[ZATCA UUID TRACE] [STAGE: XML_SIGNING] ` +
                    `invoiceNumber=${parsedProps.invoice_serial_number || 'N/A'} ` +
                    `dbId=${parsedProps._invoice_db_id || 'N/A'} ` +
                    `propsUuid=${parsedProps.egs_info?.uuid || 'N/A'}`
                );
            }

            console.log('[ZATCA] Signing invoice XML. Key body length (base64 chars):', cleanKey.length);
            console.log('[ZATCA] Certificate body length (base64 chars):', canonicalBase64.length);

            invoice.certificate = canonicalBase64;
            invoice.private_key = cleanKey;

            // BUGFIX for zatca-xml-js QR generation:
            // zatca-xml-js parses the IssueTime, blindly formats it in local time, and appends 'Z'.
            // If we supply UTC time, it outputs local time + Z (e.g. 17:48:00Z instead of 14:48:00Z), causing a mismatch.
            // We temporarily intercept moment to force it to output UTC time.
            const originalFormat = moment.fn.format;
            const zatcaSigningMod = useOpenSsl ? require('zatca-xml-js/lib/zatca/signing') : null;
            const originalCreateDigitalSig = zatcaSigningMod ? zatcaSigningMod.createInvoiceDigitalSignature : null;
            let result: { signed_invoice_string: string; invoice_hash: string; qr: string };
            try {
                moment.fn.format = function(fmt: string) {
                    if (fmt === "YYYY-MM-DDTHH:mm:ss" && this.isValid()) {
                        return originalFormat.call(this.utc(), fmt);
                    }
                    return originalFormat.apply(this, arguments as any);
                };

                // Under Electron BoringSSL (which lacks secp256k1), route zatca-xml-js's digital signature
                // through our bundled OpenSSL 3 binary so ECDSA-SHA256 secp256k1 signing succeeds natively.
                if (useOpenSsl && zatcaSigningMod) {
                    zatcaSigningMod.createInvoiceDigitalSignature = (invoice_hash: string, _private_key_string: string) => {
                        const invoice_hash_bytes = Buffer.from(invoice_hash, 'base64');
                        const sigBuf = this.signPayloadEcSha256(invoice_hash_bytes, key, null);
                        return sigBuf.toString('base64');
                    };
                }

                result = invoice.sign(canonicalBase64, cleanKey);
            } catch (signErr) {
                const err = new Error(
                    `ZATCA_XML_SIGNING_FAILED: zatca-xml-js invoice.sign() failed. ` +
                    `Internal: ${(signErr as Error).message}`
                );
                (err as any).code = 'ZATCA_XML_SIGNING_FAILED';
                throw err;
            } finally {
                moment.fn.format = originalFormat; // Always restore
                if (zatcaSigningMod && originalCreateDigitalSig) {
                    zatcaSigningMod.createInvoiceDigitalSignature = originalCreateDigitalSig;
                }
            }

            // ====================================================================
            // DIAGNOSTIC TRACE AS REQUESTED BY USER
            // ====================================================================
            try {
                const xml = result.signed_invoice_string;
                const match = (regex: RegExp) => (xml.match(regex) || [])[1] || 'N/A';
                const matchAll = (regex: RegExp) => [...xml.matchAll(regex)];

                const taxAmountDoc = match(/<cac:TaxTotal>\s*<cbc:TaxAmount[^>]*>([^<]+)<\/cbc:TaxAmount>/);
                const lineExtAmount = match(/<cac:LegalMonetaryTotal>[\s\S]*?<cbc:LineExtensionAmount[^>]*>([^<]+)<\/cbc:LineExtensionAmount>/);
                const taxExclAmount = match(/<cbc:TaxExclusiveAmount[^>]*>([^<]+)<\/cbc:TaxExclusiveAmount>/);
                const taxInclAmount = match(/<cbc:TaxInclusiveAmount[^>]*>([^<]+)<\/cbc:TaxInclusiveAmount>/);
                const allowTotal = match(/<cbc:AllowanceTotalAmount[^>]*>([^<]+)<\/cbc:AllowanceTotalAmount>/);
                const chargeTotal = match(/<cbc:ChargeTotalAmount[^>]*>([^<]+)<\/cbc:ChargeTotalAmount>/);
                const prepaidAmount = match(/<cbc:PrepaidAmount[^>]*>([^<]+)<\/cbc:PrepaidAmount>/);
                const payableAmount = match(/<cbc:PayableAmount[^>]*>([^<]+)<\/cbc:PayableAmount>/);

                let trace = `\n================ MONETARY TRACE ================\n\n`;
                trace += `DOCUMENT TOTALS:\n`;
                trace += `TaxAmount (TaxTotal)   = ${taxAmountDoc}\n`;
                trace += `LineExtensionAmount    = ${lineExtAmount}\n`;
                trace += `TaxExclusiveAmount     = ${taxExclAmount}\n`;
                trace += `TaxInclusiveAmount     = ${taxInclAmount}\n`;
                trace += `AllowanceTotalAmount   = ${allowTotal}\n`;
                trace += `ChargeTotalAmount      = ${chargeTotal}\n`;
                trace += `PrepaidAmount          = ${prepaidAmount}\n`;
                trace += `PayableAmount          = ${payableAmount}\n\n`;

                trace += `LINE ITEMS:\n`;
                const lines = matchAll(/<cac:InvoiceLine>([\s\S]*?)<\/cac:InvoiceLine>/g);
                let calcSumLineExt = 0;
                let calcSumLineVat = 0;

                lines.forEach((l, idx) => {
                    const lxml = l[1];
                    const qty = (lxml.match(/<cbc:InvoicedQuantity[^>]*>([^<]+)<\/cbc:InvoicedQuantity>/) || [])[1];
                    const lineExt = (lxml.match(/<cbc:LineExtensionAmount[^>]*>([^<]+)<\/cbc:LineExtensionAmount>/) || [])[1];
                    const taxAmt = (lxml.match(/<cac:TaxTotal>\s*<cbc:TaxAmount[^>]*>([^<]+)<\/cbc:TaxAmount>/) || [])[1];
                    const price = (lxml.match(/<cbc:PriceAmount[^>]*>([^<]+)<\/cbc:PriceAmount>/) || [])[1];
                    const vatPercent = (lxml.match(/<cbc:Percent[^>]*>([^<]+)<\/cbc:Percent>/) || [])[1];
                    
                    trace += `Line ${idx + 1}:\n`;
                    trace += `  Quantity: ${qty}\n`;
                    trace += `  Unit Price (PriceAmount): ${price}\n`;
                    trace += `  LineExtensionAmount: ${lineExt}\n`;
                    trace += `  VAT %: ${vatPercent}\n`;
                    trace += `  Line VAT Amount: ${taxAmt}\n`;
                    
                    calcSumLineExt += parseFloat(lineExt || '0');
                    calcSumLineVat += parseFloat(taxAmt || '0');
                });

                trace += `\nCALCULATIONS:\n`;
                trace += `SUM(LineExtensionAmount) = ${calcSumLineExt}\n`;
                trace += `SUM(Line VAT Amount)     = ${calcSumLineVat}\n\n`;

                const allow = parseFloat(allowTotal !== 'N/A' ? allowTotal : '0');
                const charge = parseFloat(chargeTotal !== 'N/A' ? chargeTotal : '0');
                const expectedTaxExcl = calcSumLineExt - allow + charge;
                const expectedTaxIncl = expectedTaxExcl + parseFloat(taxAmountDoc || '0');

                trace += `ExpectedTaxExclusive (Sum - Allow + Charge) = ${expectedTaxExcl}\n`;
                trace += `ExpectedTaxInclusive (ExpectedExcl + DocVAT) = ${expectedTaxIncl}\n\n`;

                trace += `BR-CO-15 CHECK:\n`;
                trace += `Expected BT-112 (TaxInclusive) = ${expectedTaxIncl}\n`;
                trace += `Actual BT-112 (TaxInclusive)   = ${taxInclAmount}\n`;
                trace += `Difference = ${expectedTaxIncl - parseFloat(taxInclAmount || '0')}\n`;
                trace += `=================================================\n`;

                console.log(trace);
                const fs = require('fs');
                const path = require('path');
                const headerXml = xml.split('<cac:AdditionalDocumentReference>')[0] || xml;
                const xmlUuidMatch = headerXml.match(/<cbc:UUID[^>]*>([^<]+)<\/cbc:UUID>/);
                console.log(`[ZATCA UUID TRACE] [STAGE: XML_SIGNED] xmlUuid=${xmlUuidMatch ? xmlUuidMatch[1].trim() : 'N/A'} hash=${result.invoice_hash}`);
            } catch (e) {
                console.error("Failed to write trace:", e);
            }
            // ====================================================================

            try {
                const { DOMParser } = require('xmldom');
                const { XmlCanonicalizer } = require('xmldsigjs');
                
                const A_libraryHash = result.invoice_hash;
                const finalXml = result.signed_invoice_string;
                const finalQr = result.qr;
                
                const encodedXml = Buffer.from(unescape(encodeURIComponent(finalXml))).toString('base64');
                const G_apiInvoiceHash = result.invoice_hash; 
                
                const digestValueMatch = finalXml.match(/<(?:ds:)?DigestValue[^>]*>([^<]+)<\/(?:ds:)?DigestValue>/);
                const B_xmlDigestValue = digestValueMatch ? digestValueMatch[1].trim() : 'NOT_FOUND';
                
                const sigValueMatch = finalXml.match(/<(?:ds:)?SignatureValue[^>]*>([^<]+)<\/(?:ds:)?SignatureValue>/);
                const C_xmlSignatureValue = sigValueMatch ? sigValueMatch[1].trim() : 'NOT_FOUND';
                const H_finalXmlSignatureValue = C_xmlSignatureValue;
                
                function decodeZatcaTLV(base64: string) {
                    const bytes = Buffer.from(base64, 'base64');
                    const tags = new Map();
                    let offset = 0;
                    while (offset < bytes.length) {
                        if (offset + 2 > bytes.length) break;
                        const tag = bytes[offset];
                        const length = bytes[offset + 1];
                        if (offset + 2 + length > bytes.length) break;
                        const value = bytes.slice(offset + 2, offset + 2 + length);
                        tags.set(tag, value);
                        offset += 2 + length;
                    }
                    return tags;
                }
                const tags = decodeZatcaTLV(finalQr);
                const tag6Bytes = tags.get(6);
                const D_qrTag6Base64 = tag6Bytes ? tag6Bytes.toString('base64') : 'NOT_FOUND';
                const tag7Bytes = tags.get(7);
                const E_qrTag7Base64 = tag7Bytes ? tag7Bytes.toString('base64') : 'NOT_FOUND';
                
                const domUnsigned = new DOMParser().parseFromString(finalXml);
                const NS_EXT = 'urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2';
                const NS_CAC = 'urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2';
                const NS_CBC = 'urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2';
                
                const ublNodes = domUnsigned.getElementsByTagNameNS(NS_EXT, 'UBLExtensions');
                if (ublNodes && ublNodes.length > 0) ublNodes[0].parentNode.removeChild(ublNodes[0]);
                
                const cacSigNodes = domUnsigned.getElementsByTagNameNS(NS_CAC, 'Signature');
                if (cacSigNodes && cacSigNodes.length > 0) cacSigNodes[0].parentNode.removeChild(cacSigNodes[0]);
                
                const adrNodes = domUnsigned.getElementsByTagNameNS(NS_CAC, 'AdditionalDocumentReference');
                for (let i = 0; i < adrNodes.length; i++) {
                    const idEls = adrNodes[i].getElementsByTagNameNS(NS_CBC, 'ID');
                    if (idEls && idEls.length > 0 && idEls[0].textContent === 'QR') {
                        adrNodes[i].parentNode.removeChild(adrNodes[i]);
                        break;
                    }
                }
                const zatcaC14nizer = new XmlCanonicalizer(false, false);
                const canonicalizedXml = zatcaC14nizer.Canonicalize(domUnsigned);
                const crypto = require('crypto');
                const F_independentHash = crypto.createHash('sha256').update(canonicalizedXml).digest('base64');
                
                function analyze(value: string): any {
                    if (value === 'NOT_FOUND') return 'N/A';
                    const buf = Buffer.from(value, 'base64');
                    return { len: buf.length };
                }
                
                function analyzeBuffer(buf: any): any {
                    if (!buf) return { len: 0, isDouble: false, asStr: 'N/A' };
                    const asStr = buf.toString('utf8');
                    const isDouble = /^[A-Za-z0-9+/=]+$/.test(asStr) && asStr.length > 20;
                    return { len: buf.length, isDouble, asStr };
                }
                
                console.log("\n==================================================");
                console.log("ZATCA CRYPTOGRAPHIC TRACE — SAMPLE 1");
                console.log("==================================================");
                console.log("\nA — LIBRARY INVOICE HASH");
                console.log("Value:", A_libraryHash);
                console.log("Decoded byte length:", analyze(A_libraryHash).len);
                console.log("\nB — XML ds:DigestValue");
                console.log("Value:", B_xmlDigestValue);
                console.log("Decoded byte length:", analyze(B_xmlDigestValue).len);
                console.log("\nC — XML ds:SignatureValue");
                console.log("Value:", C_xmlSignatureValue);
                console.log("Decoded byte length:", analyze(C_xmlSignatureValue).len);
                const tag6A = analyzeBuffer(tag6Bytes);
                console.log("\nD — QR TAG 6");
                console.log("Decoded Base64:", D_qrTag6Base64);
                console.log("Decoded byte length:", tag6A.len);
                const tag7A = analyzeBuffer(tag7Bytes);
                console.log("\nE — QR TAG 7");
                console.log("Decoded Base64:", E_qrTag7Base64);
                console.log("Decoded byte length:", tag7A.len);
                console.log("\nF — INDEPENDENT HASH OF EXACT FINAL XML");
                console.log("Value:", F_independentHash);
                console.log("Decoded byte length:", analyze(F_independentHash).len);
                console.log("\nG — API REQUEST invoiceHash");
                console.log("Value:", G_apiInvoiceHash);
                console.log("Decoded byte length:", analyze(G_apiInvoiceHash).len);
                console.log("\nH — FINAL XML SignatureValue");
                console.log("Value:", H_finalXmlSignatureValue);
                console.log("Decoded byte length:", analyze(H_finalXmlSignatureValue).len);
                
                console.log("\n==================================================");
                console.log("STEP 4 — EQUALITY MATRIX");
                console.log("==================================================");
                console.log(`A === B : ${A_libraryHash === B_xmlDigestValue}`);
                console.log(`A === D : ${A_libraryHash === D_qrTag6Base64}`);
                console.log(`A === F : ${A_libraryHash === F_independentHash}`);
                console.log(`A === G : ${A_libraryHash === G_apiInvoiceHash}`);
                console.log(`B === F : ${B_xmlDigestValue === F_independentHash}`);
                console.log(`B === G : ${B_xmlDigestValue === G_apiInvoiceHash}`);
                console.log(`C === E : ${C_xmlSignatureValue === E_qrTag7Base64}`);
                console.log(`C === H : ${C_xmlSignatureValue === H_finalXmlSignatureValue}`);
                console.log(`D === F : ${D_qrTag6Base64 === F_independentHash}`);
                console.log(`E === C : ${E_qrTag7Base64 === C_xmlSignatureValue}`);
                
                console.log("\n==================================================");
                console.log("STEP 5 — BYTE REPRESENTATION ANALYSIS");
                console.log("==================================================");
                console.log(`Is QR Tag 6 containing ASCII/UTF-8 characters of a Base64 string? ${tag6A.isDouble}`);
                if (tag6A.isDouble) console.log(`QR Tag 6 decoded as UTF-8 string: ${tag6A.asStr}`);
                console.log(`Is QR Tag 7 containing ASCII/UTF-8 characters of a Base64 string? ${tag7A.isDouble}`);
                
                console.log("\nBuffer behavior:");
                console.log("invoice_hash type:", typeof A_libraryHash);
                console.log("invoice_hash length:", A_libraryHash.length);
                console.log("Buffer.from(invoice_hash).length:", Buffer.from(A_libraryHash).length);
                console.log("Buffer.from(invoice_hash, 'base64').length:", Buffer.from(A_libraryHash, 'base64').length);
                
                console.log("\n==================================================");
                console.log("STEP 6 — TLV TRACE");
                console.log("==================================================");
                for (let i = 1; i <= 9; i++) {
                    const t = tags.get(i);
                    if (!t) continue;
                    console.log(`Tag ${i}:`);
                    console.log(`byte length: ${t.length}`);
                    if (i === 6 || i === 7) {
                        console.log(`Base64 representation: ${t.toString('base64')}`);
                        console.log(`First few raw bytes (hex): ${t.subarray(0, 10).toString('hex')}...`);
                    } else {
                        if (i < 6) console.log(`representation: ${t.toString('utf8')}`);
                        else console.log(`representation: (binary)`);
                    }
                    console.log("");
                }
                
                console.log("==================================================");
                console.log("STEP 7 — EXACT XML SENT TO ZATCA");
                console.log("==================================================");
                console.log(`API invoiceHash: ${G_apiInvoiceHash}`);
                console.log(`FINAL_XML_HASH: ${F_independentHash}`);
                console.log(`Equal: ${G_apiInvoiceHash === F_independentHash}\n`);
            } catch(e) {
                console.error("DIAGNOSTIC TRACE ERROR:", e);
            }
            // ====================================================================

            return {
                signedXml: result.signed_invoice_string,
                hash: result.invoice_hash,
                qr: result.qr
            };
        } catch (error) {
            const code = (error as any).code || 'ZATCA_XML_SIGNING_FAILED';
            const message = (error as Error).message;
            console.error(`[ZATCA] XML signing failed [${code}]:`, message);
            const wrappedErr = new Error(`XML Signing failed: ${message}`);
            (wrappedErr as any).code = code;
            throw wrappedErr;
        }
    }
}
