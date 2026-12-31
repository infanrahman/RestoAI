import { extractInvoiceUuidFromXml } from './zatcaXml';

// ZATCA Endpoints
const ZATCA_SANDBOX_URL = 'https://gw-fatoora.zatca.gov.sa/e-invoicing/developer-portal';
const ZATCA_SIMULATION_URL = 'https://gw-fatoora.zatca.gov.sa/e-invoicing/simulation';
const ZATCA_PRODUCTION_URL = 'https://gw-fatoora.zatca.gov.sa/e-invoicing/core';

export type ZatcaEnvironment = 'SIMULATION' | 'PRODUCTION' | 'SANDBOX';

export interface CsrOptions {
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
  vatNumber?: string;
  invoiceTypes?: '1100' | '0100';
  environment?: ZatcaEnvironment;
}

export interface ZatcaConfig {
  csr: string;
  privateKey: string;
  complianceCsid?: string;
  complianceSecret?: string;
  productionCsid?: string;
  productionSecret?: string;
  requestId?: string;
  status: 'NOT_ONBOARDED' | 'CSR_GENERATED' | 'COMPLIANCE_OBTAINED' | 'CHECKED' | 'LIVE';
  environment: ZatcaEnvironment;
  invoiceTypes?: '1100' | '0100';
  vatGroupMemberTin?: string;
  deviceUuid?: string;
  lastRenewedAt?: string;
}

const getBaseUrl = (env: ZatcaEnvironment = 'PRODUCTION') => {
  if (env === 'SIMULATION') return ZATCA_SIMULATION_URL;
  if (env === 'SANDBOX') return ZATCA_SANDBOX_URL;
  return ZATCA_PRODUCTION_URL;
};

const fetchZatca = async (url: string, options: any) => {
  if (typeof window !== 'undefined' && (window as any).electron?.zatca?.request) {
    const response = await (window as any).electron.zatca.request({ url, ...options });
    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        text: async () => response.text,
        json: async () => {
          try {
            return JSON.parse(response.text);
          } catch {
            return {};
          }
        },
      };
    }
    return {
      ok: true,
      status: response.status,
      text: async () => response.text,
      json: async () => JSON.parse(response.text),
    };
  } else {
    return await fetch(url, {
      ...options,
      signal: options?.signal ?? AbortSignal.timeout(15000),
    });
  }
};

// 1. Generate secp256k1 CSR and Private Key
export const generateCSR = (options: CsrOptions): Promise<{ csr: string; privateKey: string }> => {
  if (typeof window !== 'undefined' && (window as any).electron?.zatca?.generateCSR) {
    return (window as any).electron.zatca.generateCSR(options);
  }

  return Promise.reject(
    new Error(
      'ZATCA EGS CSR generation must be performed on the Master Electron Desktop POS host.'
    )
  );
};

const parseZatcaError = (text: string): string => {
  try {
    const parsed = JSON.parse(text);
    if (parsed.errors && Array.isArray(parsed.errors) && parsed.errors.length > 0) {
      return parsed.errors.map((e: any) => e.message || e.code).join(', ');
    }
    if (parsed.validationResults?.errorMessages?.length) {
      return parsed.validationResults.errorMessages
        .map((e: any) => `${e.code || 'ERR'}: ${e.message}`)
        .join('; ');
    }
    return parsed.message || text;
  } catch {
    return text;
  }
};

// 2. Request Compliance CSID (Step 1 — Simulation & Production)
export const requestComplianceCSID = async (
  otp: string,
  csr: string,
  env: ZatcaEnvironment = 'PRODUCTION'
): Promise<{ csid: string; secret: string; requestId: string }> => {
  if (!csr || !csr.trim()) {
    throw new Error('Device CSR (Certificate Signing Request) is missing or empty.');
  }
  const cleanCsr = (typeof btoa !== 'undefined'
    ? btoa(unescape(encodeURIComponent(csr)))
    : Buffer.from(csr, 'utf8').toString('base64')
  ).replace(/\s+/g, '');

  const response = await fetchZatca(`${getBaseUrl(env)}/compliance`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'OTP': otp,
      'Accept-Language': 'en',
      'Accept-Version': 'V2',
    },
    body: JSON.stringify({ csr: cleanCsr }),
  });

  if (!response.ok) {
    const errorText = await response.text();
    const cleanMessage = parseZatcaError(errorText);
    throw new Error(`ZATCA Compliance Error (${response.status}): ${cleanMessage}`);
  }

  const data = await response.json();
  return {
    csid: data.binarySecurityToken,
    secret: data.secret,
    requestId: String(data.requestID),
  };
};

// 3. Run Compliance Checks (accepts PASS and HTTP 202 WARNING with 0 errors)
export const runComplianceChecks = async (
  csid: string,
  secret: string,
  sampleInvoices: Array<{ xml: string; hash: string; uuid: string; label?: string }>,
  env: ZatcaEnvironment = 'PRODUCTION'
): Promise<{ passed: boolean; warnings: any[] }> => {
  const auth = btoa(`${csid}:${secret}`);
  const baseUrl = getBaseUrl(env);
  const collectedWarnings: any[] = [];

  for (const inv of sampleInvoices) {
    const xmlUuid = extractInvoiceUuidFromXml(inv.xml);
    const effectiveUuid = xmlUuid || inv.uuid;
    const encodedXml = btoa(unescape(encodeURIComponent(inv.xml)));

    const response = await fetchZatca(`${baseUrl}/compliance/invoices`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept-Language': 'en',
        'Accept-Version': 'V2',
        'Authorization': `Basic ${auth}`,
      },
      body: JSON.stringify({
        invoiceHash: inv.hash,
        uuid: effectiveUuid,
        invoice: encodedXml,
      }),
    });

    let data: any;
    try {
      data = await response.json();
    } catch {
      const err = await response.text();
      const cleanMessage = parseZatcaError(err);
      throw new Error(`Compliance check failed (${response.status}): ${cleanMessage}`);
    }

    const result = data?.validationResults;
    const validationStatus = result?.status;
    const errors = result?.errorMessages ?? [];
    const warnings = result?.warningMessages ?? [];
    if (Array.isArray(warnings) && warnings.length > 0) {
      collectedWarnings.push(...warnings);
    }

    // ZATCA considers both PASS (HTTP 200) and WARNING (HTTP 202, 0 errors) compliant
    const passed =
      (validationStatus === 'PASS' || validationStatus === 'WARNING') &&
      errors.length === 0 &&
      (data?.reportingStatus === 'REPORTED' || data?.clearanceStatus === 'CLEARED');

    if (!passed) {
      throw new Error(
        `ZATCA Compliance Validation Failed${inv.label ? ` [${inv.label}]` : ''}.\n` +
          `HTTP Status: ${response.status}\n` +
          `Validation Status: ${validationStatus}\n` +
          `Errors: ${JSON.stringify(errors, null, 2)}`
      );
    }
  }

  return { passed: true, warnings: collectedWarnings };
};

// 4. Get Production CSID (exchanges compliance certificate for production)
export const getProductionCSID = async (
  requestId: string,
  csid: string,
  secret: string,
  env: ZatcaEnvironment = 'PRODUCTION'
): Promise<{ productionCsid: string; productionSecret: string; requestId?: string }> => {
  const auth = btoa(`${csid}:${secret}`);

  const response = await fetchZatca(`${getBaseUrl(env)}/production/csids`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Accept-Language': 'en',
      'Accept-Version': 'V2',
      'Authorization': `Basic ${auth}`,
    },
    body: JSON.stringify({ compliance_request_id: requestId }),
  });

  if (!response.ok) {
    const errorText = await response.text();
    const cleanMessage = parseZatcaError(errorText);
    throw new Error(`Production CSID Error (${response.status}): ${cleanMessage}`);
  }

  const data = await response.json();
  return {
    productionCsid: data.binarySecurityToken,
    productionSecret: data.secret,
    requestId: data.requestID ? String(data.requestID) : undefined,
  };
};

// 4B. Renew Production CSID in-place (PATCH /production/csids) without resetting ICV chain
export const renewProductionCSID = async (
  otp: string,
  csr: string,
  currentProductionCsid: string,
  currentProductionSecret: string,
  env: ZatcaEnvironment = 'PRODUCTION'
): Promise<{ productionCsid: string; productionSecret: string; requestId?: string }> => {
  if (!otp || !otp.trim()) {
    throw new Error('Renewal OTP from Fatoora portal is required.');
  }
  if (!csr || !csr.trim()) {
    throw new Error('Device CSR is required for Production CSID renewal.');
  }
  const auth = btoa(`${currentProductionCsid}:${currentProductionSecret}`);
  const cleanCsr = (typeof btoa !== 'undefined'
    ? btoa(unescape(encodeURIComponent(csr)))
    : Buffer.from(csr, 'utf8').toString('base64')
  ).replace(/\s+/g, '');

  const response = await fetchZatca(`${getBaseUrl(env)}/production/csids`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      'OTP': otp.trim(),
      'Accept-Language': 'en',
      'Accept-Version': 'V2',
      'Authorization': `Basic ${auth}`,
    },
    body: JSON.stringify({ csr: cleanCsr }),
  });

  if (!response.ok) {
    const errorText = await response.text();
    const cleanMessage = parseZatcaError(errorText);
    throw new Error(`CSID Renewal Error (${response.status}): ${cleanMessage}`);
  }

  const data = await response.json();
  return {
    productionCsid: data.binarySecurityToken,
    productionSecret: data.secret,
    requestId: data.requestID ? String(data.requestID) : undefined,
  };
};

// 5. Report Invoice (Simplified / B2C) to ZATCA
export const reportInvoice = async (
  invoiceXml: string,
  invoiceHash: string,
  uuid: string,
  csid: string,
  secret: string,
  env: ZatcaEnvironment = 'PRODUCTION'
): Promise<{ status: string; validationResults?: any }> => {
  const auth = btoa(`${csid}:${secret}`);
  const xmlUuid = extractInvoiceUuidFromXml(invoiceXml);
  const effectiveUuid = xmlUuid || uuid;
  const encodedXml = btoa(unescape(encodeURIComponent(invoiceXml)));

  const response = await fetchZatca(`${getBaseUrl(env)}/invoices/reporting/single`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Accept-Language': 'en',
      'Accept-Version': 'V2',
      'Clearance-Status': '0',
      'Authorization': `Basic ${auth}`,
    },
    body: JSON.stringify({
      invoiceHash,
      uuid: effectiveUuid,
      invoice: encodedXml,
    }),
  });

  const data = await response.json();
  if (!response.ok && response.status !== 202) {
    console.error('ZATCA Reporting Error:', data);
    return { status: 'ERROR', validationResults: data };
  }

  return {
    status: data.reportingStatus || 'ERROR',
    validationResults: data.validationResults,
  };
};

// 6. Clear Invoice (Standard / B2B 0100000) with ZATCA
export const clearInvoice = async (
  invoiceXml: string,
  invoiceHash: string,
  uuid: string,
  csid: string,
  secret: string,
  env: ZatcaEnvironment = 'PRODUCTION'
): Promise<{ status: string; clearedXml?: string; validationResults?: any }> => {
  const auth = btoa(`${csid}:${secret}`);
  const xmlUuid = extractInvoiceUuidFromXml(invoiceXml);
  const effectiveUuid = xmlUuid || uuid;
  const encodedXml = btoa(unescape(encodeURIComponent(invoiceXml)));

  const response = await fetchZatca(`${getBaseUrl(env)}/invoices/clearance/single`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Accept-Language': 'en',
      'Accept-Version': 'V2',
      'Clearance-Status': '1',
      'Authorization': `Basic ${auth}`,
    },
    body: JSON.stringify({
      invoiceHash,
      uuid: effectiveUuid,
      invoice: encodedXml,
    }),
  });

  const data = await response.json();
  if (!response.ok && response.status !== 202) {
    console.error('ZATCA Clearance Error:', data);
    return { status: 'ERROR', validationResults: data };
  }

  let clearedXml: string | undefined;
  if (data.clearedInvoice && typeof data.clearedInvoice === 'string') {
    try {
      clearedXml = decodeURIComponent(escape(atob(data.clearedInvoice)));
    } catch {
      try {
        clearedXml = atob(data.clearedInvoice);
      } catch {
        clearedXml = undefined;
      }
    }
  }

  return {
    status: data.clearanceStatus || 'ERROR',
    clearedXml,
    validationResults: data.validationResults,
  };
};
