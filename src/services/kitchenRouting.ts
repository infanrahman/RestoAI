import { db } from './db';

/**
 * Kitchen routing rule:
 * - Item switch (true/false) wins.
 * - Else the category switch wins.
 * - Else the default is "send to kitchen" (current behaviour).
 */
export const resolveItemNeedsKitchen = (
  item?: { sendToKitchen?: boolean } | null,
  category?: { sendToKitchen?: boolean } | null,
): boolean => {
  if (item && typeof item.sendToKitchen === 'boolean') return item.sendToKitchen;
  if (category && typeof category.sendToKitchen === 'boolean') return category.sendToKitchen;
  return true;
};

/** True when a cart/invoice line must go to the kitchen (KOT, KDS, kitchen printer). */
export const lineNeedsKitchen = (line?: { sendToKitchen?: boolean } | null): boolean =>
  line?.sendToKitchen !== false;

/**
 * Fill the kitchen flag on lines that do not have it yet (old bills, synced
 * records). Lines for items that no longer exist default to "kitchen".
 */
export const withResolvedKitchenFlags = async <T extends { itemId: string; sendToKitchen?: boolean }>(
  lines: T[],
): Promise<T[]> => {
  if (!lines.some(line => typeof line.sendToKitchen !== 'boolean')) return lines;
  const ids = Array.from(new Set(lines.map(line => line.itemId).filter(Boolean)));
  const itemDocs = ids.length > 0 ? await db.items.where('id').anyOf(ids).toArray() : [];
  const itemMap = new Map(itemDocs.map(doc => [doc.id, doc]));
  const categoryIds = Array.from(new Set(itemDocs.map(doc => doc.categoryId).filter(Boolean) as string[]));
  const categoryDocs = categoryIds.length > 0 ? await db.categories.where('id').anyOf(categoryIds).toArray() : [];
  const categoryMap = new Map(categoryDocs.map(cat => [cat.id, cat]));

  return lines.map(line => {
    if (typeof line.sendToKitchen === 'boolean') return line;
    const doc = itemMap.get(line.itemId);
    const cat = doc?.categoryId ? categoryMap.get(doc.categoryId) : undefined;
    return { ...line, sendToKitchen: resolveItemNeedsKitchen(doc, cat) };
  });
};

/** Resolve flags, then keep only the lines that go to the kitchen. */
export const filterKitchenLines = async <T extends { itemId: string; sendToKitchen?: boolean }>(
  lines: T[],
): Promise<T[]> => {
  const resolved = await withResolvedKitchenFlags(lines);
  return resolved.filter(lineNeedsKitchen);
};
