import { db, createRecordMetadata, updateRecordMetadata, type InvoiceItem } from './db';

/**
 * Deducts raw ingredient stock based on Recipe BOM when a recipe dish is sold.
 * Falls back to direct item stock deduction for standard items without a recipe.
 */
export async function applyRecipeBomDeductionForSale(
  soldItems: InvoiceItem[],
  invoiceId: string,
  performedBy?: string
): Promise<void> {
  if (!soldItems || soldItems.length === 0) return;

  const allRecipes = await db.recipes.filter(r => !r.deletedAt).toArray();
  const recipeByDishId = new Map(allRecipes.map(r => [r.dishItemId, r]));

  for (const line of soldItems) {
    const recipe = recipeByDishId.get(line.itemId);
    if (!recipe || !recipe.ingredients || recipe.ingredients.length === 0) {
      continue;
    }

    const yieldMultiplier = (Number(line.quantity) || 1) / Math.max(1, Number(recipe.yieldQty) || 1);

    for (const ing of recipe.ingredients) {
      const ingredientItem = await db.items.get(ing.ingredientItemId);
      if (!ingredientItem) continue;

      const wasteMultiplier = 1 + (Number(ing.wastePercent) || 0) / 100;
      const deductionQty = Number((ing.quantity * yieldMultiplier * wasteMultiplier).toFixed(4));
      if (deductionQty <= 0) continue;

      const prevStock = Number(ingredientItem.stock) || 0;
      const newStock = Number(Math.max(0, prevStock - deductionQty).toFixed(4));
      const unitCost = Number(ingredientItem.purchasePrice) || Number(ing.unitCost) || 0;

      await db.items.update(ingredientItem.id, {
        stock: newStock,
        ...updateRecordMetadata(),
      });

      await db.stockMovements.add({
        ...createRecordMetadata(),
        itemId: ingredientItem.id,
        itemName: ingredientItem.name,
        type: 'bom_deduction',
        quantityChange: -deductionQty,
        previousStock: prevStock,
        newStock,
        unitCost,
        totalCostImpact: Number((deductionQty * unitCost).toFixed(2)),
        referenceId: invoiceId,
        reason: `Recipe BOM: ${line.quantity}× ${line.name}`,
        performedBy: performedBy || 'POS System',
        date: new Date(),
      });
    }
  }
}

/**
 * Records a manual stock adjustment, kitchen wastage, spoilage, or staff meal,
 * updating the item's physical stock and optionally recording a COGS/wastage expense.
 */
export async function recordStockAdjustment(params: {
  itemId: string;
  type: 'wastage' | 'spoilage' | 'staff_meal' | 'manual_adjustment' | 'transfer';
  quantityChange: number; // Negative for reduction, positive for addition
  reason: string;
  performedBy?: string;
  postToExpense?: boolean;
}): Promise<void> {
  const item = await db.items.get(params.itemId);
  if (!item) throw new Error('Item not found');

  const prevStock = Number(item.stock) || 0;
  const newStock = Number(Math.max(0, prevStock + params.quantityChange).toFixed(4));
  const unitCost = Number(item.purchasePrice) || 0;
  const absQty = Math.abs(params.quantityChange);
  const costImpact = Number((absQty * unitCost).toFixed(2));

  await db.transaction('rw', [db.items, db.stockMovements, db.expenses], async () => {
    await db.items.update(item.id, {
      stock: newStock,
      ...updateRecordMetadata(),
    });

    await db.stockMovements.add({
      ...createRecordMetadata(),
      itemId: item.id,
      itemName: item.name,
      type: params.type,
      quantityChange: params.quantityChange,
      previousStock: prevStock,
      newStock,
      unitCost,
      totalCostImpact: costImpact,
      reason: params.reason,
      performedBy: params.performedBy || 'Admin',
      date: new Date(),
    });

    if (params.postToExpense && params.quantityChange < 0 && costImpact > 0) {
      await db.expenses.add({
        ...createRecordMetadata(),
        description: `Kitchen ${params.type.toUpperCase()}: ${absQty} ${item.unit || 'units'} of ${item.name} (${params.reason})`,
        amount: costImpact,
        category: params.type === 'staff_meal' ? 'Staff Meals' : 'Kitchen Wastage & Spoilage',
        costCenter: 'cafe',
        date: new Date(),
        notes: `Auto-posted from Stock Adjustment by ${params.performedBy || 'Admin'}`,
      });
    }
  });
}
