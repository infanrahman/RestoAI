// Auto-fill Arabic item names from English names.
// Online translators are called only when needed, and every result is saved
// in a local cache so the same name fills instantly and offline next time.
// Saved Arabic names on items also sync to every device with the item.

const CACHE_KEY = 'arabicNameTranslations_v1';
const API_TIMEOUT_MS = 6000;

type Cache = Record<string, string>;

const normalizeKey = (name: string) => name.trim().toLowerCase().replace(/\s+/g, ' ');

const loadCache = (): Cache => {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed as Cache : {};
  } catch {
    return {};
  }
};

let cache: Cache | null = null;

const getCache = (): Cache => {
  if (!cache) cache = loadCache();
  return cache;
};

const saveToCache = (name: string, arabic: string) => {
  const data = getCache();
  data[normalizeKey(name)] = arabic;
  try {
    // Keep the cache small (last 2000 names).
    const keys = Object.keys(data);
    if (keys.length > 2000) {
      for (const old of keys.slice(0, keys.length - 2000)) delete data[old];
    }
    localStorage.setItem(CACHE_KEY, JSON.stringify(data));
  } catch { /* storage full or blocked: keep in memory only */ }
};

/** Saved Arabic name for this English name, or undefined when not known yet. */
export const getCachedArabicName = (name: string): string | undefined =>
  getCache()[normalizeKey(name)];

const translateOnline = async (name: string): Promise<string> => {
  // MyMemory: free translation API, no key needed.
  const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(name)}&langpair=${encodeURIComponent('en|ar')}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(API_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`Translate HTTP ${res.status}`);
  const data = await res.json();
  const text = data?.responseData?.translatedText;
  if (typeof text !== 'string') return '';
  const trimmed = text.trim();
  // MyMemory returns a warning message inside translatedText when it fails.
  if (!trimmed || /MYMEMORY WARNING/i.test(trimmed) || !/[\u0600-\u06FF]/.test(trimmed)) return '';
  return trimmed;
};

/** English name -> Arabic name. Uses the cache first, then the internet. Returns '' when offline or failed. */
export const translateToArabic = async (name: string): Promise<string> => {
  const clean = name.trim();
  if (!clean) return '';
  const cached = getCachedArabicName(clean);
  if (cached) return cached;
  try {
    const arabic = await translateOnline(clean);
    if (arabic) saveToCache(clean, arabic);
    return arabic;
  } catch {
    return '';
  }
};
