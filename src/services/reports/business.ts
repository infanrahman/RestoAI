import type { BusinessProfile } from './types';

const read = (key: string): Record<string, any> => {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) || {} : {};
  } catch {
    return {};
  }
};

const pick = (...values: any[]): string => {
  for (const v of values) {
    if (v !== undefined && v !== null && String(v).trim() !== '') return String(v).trim();
  }
  return '';
};

/**
 * Returns the business profile in a single normalised shape.
 *
 * The business profile has been saved under different keys over time
 * (`name` vs `shopName` / `businessName`, `vatNo` vs `gstin` / `taxRegNo`,
 * `logoUrl` vs `logo`). All report exports must go through this helper so
 * the letterhead is always complete.
 */
export const getBusinessProfile = (): BusinessProfile => {
  const d = { ...read('businessProfile'), ...read('businessDetails') };

  const headerLines = [d.primaryTitle, d.secondaryTitle]
    .map(v => pick(v))
    .filter(Boolean);

  return {
    name: pick(d.name, d.shopName, d.businessName, d.companyName) || 'My Business',
    headerLines,
    address: pick(d.address, d.location),
    buildingNumber: pick(d.buildingNumber),
    district: pick(d.district),
    city: pick(d.city),
    postalCode: pick(d.pincode, d.postalCode, d.zip),
    country: pick(d.country),
    phone: pick(d.phone, d.mobile),
    email: pick(d.email),
    vatNo: pick(d.vatNo, d.gstin, d.taxRegNo, d.trn, d.vatNumber),
    crNo: pick(d.crNo, d.crNumber),
    taxName: pick(d.taxName) || 'VAT',
    logoUrl: pick(d.logoUrl, d.logo),
  };
};

/** One-line formatted national address. */
export const formatBusinessAddress = (b: BusinessProfile): string => {
  const parts = [
    b.buildingNumber ? `Bldg ${b.buildingNumber}` : '',
    b.address,
    b.district,
    [b.city, b.postalCode].filter(Boolean).join(' '),
    b.country,
  ].filter(Boolean);
  // Avoid repeating segments the user already typed into the free-text address.
  const seen = new Set<string>();
  return parts.filter(p => {
    const k = p!.toLowerCase();
    if (seen.has(k) || (b.address && k !== b.address.toLowerCase() && b.address.toLowerCase().includes(k))) return false;
    seen.add(k);
    return true;
  }).join(', ');
};
