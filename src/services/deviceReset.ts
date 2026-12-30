import { resetApplicationData } from './db';

// Keys that hold the PC connection and the device identity. They stay after a device reset.
const DEVICE_KEEP_KEYS = [
  'syncHostUrl',
  'syncPin',
  'syncDeviceId',
  'syncDeviceIdHistory',
  'syncDeviceName',
  'i18nextLng',
  'theme',
];

// Read the current user id from the device session token so the user can still log in after reset.
const getCurrentUserId = (): string | null => {
  try {
    const token = localStorage.getItem('token');
    if (!token) return null;
    const payload = atob(token.split('.')[0]);
    const id = payload.split(':')[0];
    return id || null;
  } catch {
    return null;
  }
};

// Wipe all local data on this device. Keep the PC connection and device identity.
export const resetDeviceData = async () => {
  const kept: Record<string, string | null> = {};
  for (const k of DEVICE_KEEP_KEYS) kept[k] = localStorage.getItem(k);
  const currentUserId = getCurrentUserId();
  await resetApplicationData(currentUserId ? { preserveUserIds: [currentUserId] } : undefined);
  for (const k of DEVICE_KEEP_KEYS) {
    if (kept[k] !== null) localStorage.setItem(k, kept[k] as string);
  }
};
