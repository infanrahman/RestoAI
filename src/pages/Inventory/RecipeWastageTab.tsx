import React, { useState, useMemo } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  db,
  createRecordMetadata,
  updateRecordMetadata,
  softDeleteMetadata,
  type Item,
  type Recipe,
  type RecipeIngredient,
} from '../../services/db';
import { recordStockAdjustment } from '../../services/recipeService';
import { useSettings } from '../../contexts/SettingsContext';
import { useAuth } from '../../contexts/AuthContext';
import { useNotification } from '../../contexts/NotificationContext';
import {
  ChefHat,
  FlaskConical,
  Plus,
  Trash2,
  AlertTriangle,
  TrendingUp,
  History,
  Save,
  X,
  Sparkles,
  Scale,
} from 'lucide-react';

export const RecipeWastageTab: React.FC = () => {
  const { formatCurrency } = useSettings();
  const { user, activeBranchId } = useAuth();
  const { addToast } = useNotification();

  const [subTab, setSubTab] = useState<'recipes' | 'wastage'>('recipes');

  // Data queries
  const allItemsQuery = useLiveQuery(
    () => db.items.filter(i => !i.deletedAt && (!activeBranchId || i.branchId === activeBranchId)).toArray(),
    [activeBranchId]
  );
  const allItems = useMemo(() => allItemsQuery || [], [allItemsQuery]);

  const allRecipes = useLiveQuery(
    () => db.recipes.filter(r => !r.deletedAt && (!activeBranchId || r.branchId === activeBranchId)).toArray(),
    [activeBranchId]
  ) || [];

  const stockMovements = useLiveQuery(
    () =>
      db.stockMovements
        .orderBy('date')
        .reverse()
        .filter(m => !m.deletedAt && (!activeBranchId || m.branchId === activeBranchId))
        .limit(60)
        .toArray(),
    [activeBranchId]
  ) || [];

  const itemMap = useMemo(() => new Map<string, Item>(allItems.map(i => [i.id, i])), [allItems]);

  // Recipe Builder Modal State
  const [isRecipeModalOpen, setIsRecipeModalOpen] = useState(false);
  const [editingRecipeId, setEditingRecipeId] = useState<string | null>(null);
  const [selectedDishId, setSelectedDishId] = useState('');
  const [yieldQty, setYieldQty] = useState(1);
  const [prepInstructions, setPrepInstructions] = useState('');
  const [ingredients, setIngredients] = useState<RecipeIngredient[]>([]);

  // Wastage Form State
  const [wastageItemId, setWastageItemId] = useState('');
  const [wastageType, setWastageType] = useState<'wastage' | 'spoilage' | 'staff_meal' | 'manual_adjustment'>('wastage');
  const [wastageQty, setWastageQty] = useState<number>(1);
  const [wastageReason, setWastageReason] = useState('');
  const [postExpense, setPostExpense] = useState(true);

  const openNewRecipeModal = () => {
    setEditingRecipeId(null);
    setSelectedDishId(allItems[0]?.id || '');
    setYieldQty(1);
    setPrepInstructions('');
    setIngredients([]);
    setIsRecipeModalOpen(true);
  };

  const openEditRecipeModal = (rec: Recipe) => {
    setEditingRecipeId(rec.id);
    setSelectedDishId(rec.dishItemId);
    setYieldQty(rec.yieldQty || 1);
    setPrepInstructions(rec.prepInstructions || '');
    setIngredients(rec.ingredients || []);
    setIsRecipeModalOpen(true);
  };

  const handleAddIngredientRow = () => {
    const firstRaw = allItems.find(i => i.itemType === 'raw_ingredient') || allItems[0];
    if (!firstRaw) return;
    setIngredients(prev => [
      ...prev,
      {
        ingredientItemId: firstRaw.id,
        ingredientName: firstRaw.name,
        quantity: 1,
        unit: firstRaw.unit || 'g',
        unitCost: Number(firstRaw.purchasePrice) || 0,
        wastePercent: 0,
      },
    ]);
  };

  const totalIngredientCost = useMemo(() => {
    return ingredients.reduce((sum, ing) => {
      const wasteFactor = 1 + (Number(ing.wastePercent) || 0) / 100;
      return sum + (Number(ing.quantity) || 0) * (Number(ing.unitCost) || 0) * wasteFactor;
    }, 0);
  }, [ingredients]);

  const handleSaveRecipe = async () => {
    const dish = itemMap.get(selectedDishId);
    if (!dish) {
      addToast('Please select a target menu dish', 'warning');
      return;
    }
    if (ingredients.length === 0) {
      addToast('Add at least one raw ingredient to the BOM', 'warning');
      return;
    }

    const costPerPortion = Number((totalIngredientCost / Math.max(1, yieldQty)).toFixed(2));

    if (editingRecipeId) {
      await db.recipes.update(editingRecipeId, {
        dishItemId: dish.id,
        dishName: dish.name,
        yieldQty: Number(yieldQty) || 1,
        ingredients,
        prepInstructions,
        totalIngredientCost: costPerPortion,
        ...updateRecordMetadata(),
      });
    } else {
      const meta = createRecordMetadata();
      await db.recipes.add({
        ...meta,
        dishItemId: dish.id,
        dishName: dish.name,
        yieldQty: Number(yieldQty) || 1,
        ingredients,
        prepInstructions,
        totalIngredientCost: costPerPortion,
        createdAt: new Date(),
      });
    }

    // Update the dish item's theoretical purchasePrice & itemType
    await db.items.update(dish.id, {
      itemType: 'recipe_dish',
      purchasePrice: costPerPortion,
      ...updateRecordMetadata(),
    });

    setIsRecipeModalOpen(false);
    addToast(`Saved Recipe BOM for ${dish.name} (Cost: ${formatCurrency(costPerPortion)})`, 'success');
  };

  const handleDeleteRecipe = async (id: string) => {
    await db.recipes.update(id, softDeleteMetadata());
    addToast('Recipe BOM removed', 'info');
  };

  const handleSeedSampleCafeRecipes = async () => {
    // Seed 3 raw ingredients & 2 cafe dish recipes if catalog needs demo BOM
    const beansMeta = createRecordMetadata();
    const milkMeta = createRecordMetadata();
    const cupMeta = createRecordMetadata();
    const latteMeta = createRecordMetadata();

    await db.items.bulkPut([
      {
        ...beansMeta,
        name: 'Specialty Arabica Espresso Beans (kg)',
        barcode: 'RAW-BEANS-01',
        salePrice: 0,
        purchasePrice: 0.04, // per gram ($40/kg)
        taxType: 'exclusive',
        taxRate: 15,
        stock: 5000, // 5000g
        minStock: 500,
        unit: 'g',
        itemType: 'raw_ingredient',
      },
      {
        ...milkMeta,
        name: 'Fresh Barista Whole Milk (ml)',
        barcode: 'RAW-MILK-01',
        salePrice: 0,
        purchasePrice: 0.002, // per ml ($2/L)
        taxType: 'exclusive',
        taxRate: 15,
        stock: 15000, // 15L
        minStock: 2000,
        unit: 'ml',
        itemType: 'raw_ingredient',
      },
      {
        ...cupMeta,
        name: 'Branded Paper Cup + Lid 12oz',
        barcode: 'RAW-CUP-12',
        salePrice: 0,
        purchasePrice: 0.15,
        taxType: 'exclusive',
        taxRate: 15,
        stock: 500,
        minStock: 50,
        unit: 'pcs',
        itemType: 'raw_ingredient',
      },
      {
        ...latteMeta,
        name: 'Spanish Cafe Latte 12oz',
        barcode: 'CAFE-LATTE-12',
        salePrice: 18,
        purchasePrice: 1.23,
        taxType: 'inclusive',
        taxRate: 15,
        stock: 999,
        minStock: 0,
        unit: 'pcs',
        itemType: 'recipe_dish',
        kitchenStation: 'barista',
      },
    ]);

    await db.recipes.add({
      ...createRecordMetadata(),
      dishItemId: latteMeta.id,
      dishName: 'Spanish Cafe Latte 12oz',
      yieldQty: 1,
      totalIngredientCost: 1.23,
      prepInstructions: 'Extract double espresso shot (18g) over 200ml steamed milk.',
      createdAt: new Date(),
      ingredients: [
        {
          ingredientItemId: beansMeta.id,
          ingredientName: 'Specialty Arabica Espresso Beans (kg)',
          quantity: 18,
          unit: 'g',
          unitCost: 0.04,
          wastePercent: 2,
        },
        {
          ingredientItemId: milkMeta.id,
          ingredientName: 'Fresh Barista Whole Milk (ml)',
          quantity: 180,
          unit: 'ml',
          unitCost: 0.002,
          wastePercent: 0,
        },
        {
          ingredientItemId: cupMeta.id,
          ingredientName: 'Branded Paper Cup + Lid 12oz',
          quantity: 1,
          unit: 'pcs',
          unitCost: 0.15,
          wastePercent: 0,
        },
      ],
    });

    addToast('Sample Raw Ingredients & Barista Latte Recipe BOM created!', 'success');
  };

  const handleRecordWastage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wastageItemId) {
      addToast('Select an item first', 'warning');
      return;
    }
    if (!wastageReason.trim()) {
      addToast('Provide a reason for the stock audit log', 'warning');
      return;
    }

    try {
      const signedQty = wastageType === 'manual_adjustment' ? Number(wastageQty) : -Math.abs(Number(wastageQty));
      await recordStockAdjustment({
        itemId: wastageItemId,
        type: wastageType,
        quantityChange: signedQty,
        reason: wastageReason.trim(),
        performedBy: user?.name || user?.username || 'Admin',
        postToExpense: postExpense,
      });
      setWastageReason('');
      setWastageQty(1);
      addToast('Stock movement & wastage audit recorded!', 'success');
    } catch (err: any) {
      addToast(err?.message || 'Failed to record stock movement', 'error');
    }
  };

  return (
    <div className="space-y-6">
      {/* Sub-Navigation Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-4 bg-white dark:bg-slate-800 p-4 rounded-2xl border border-slate-200 dark:border-slate-700">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setSubTab('recipes')}
            className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition-all ${
              subTab === 'recipes'
                ? 'bg-indigo-600 text-white shadow-sm'
                : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300'
            }`}
          >
            <ChefHat size={15} /> Recipe BOM & Food Costing ({allRecipes.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('wastage')}
            className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition-all ${
              subTab === 'wastage'
                ? 'bg-rose-600 text-white shadow-sm'
                : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300'
            }`}
          >
            <Scale size={15} /> Kitchen Wastage, Spoilage & Stock Ledger ({stockMovements.length})
          </button>
        </div>

        {subTab === 'recipes' && (
          <div className="flex items-center gap-2">
            {allRecipes.length === 0 && (
              <button
                type="button"
                onClick={handleSeedSampleCafeRecipes}
                className="px-3.5 py-2 rounded-xl bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/30 text-xs font-bold flex items-center gap-1.5"
              >
                <Sparkles size={14} /> Seed Demo Barista BOM
              </button>
            )}
            <button
              type="button"
              onClick={openNewRecipeModal}
              className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold flex items-center gap-1.5"
            >
              <Plus size={15} /> New Recipe BOM
            </button>
          </div>
        )}
      </div>

      {subTab === 'recipes' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {allRecipes.length === 0 ? (
            <div className="col-span-full bg-white dark:bg-slate-800 rounded-3xl p-12 text-center border border-slate-200 dark:border-slate-700">
              <FlaskConical size={40} className="mx-auto text-indigo-500 mb-3" />
              <h3 className="text-lg font-bold text-slate-800 dark:text-white">
                No Recipe Bills of Materials (BOM) Configured
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-md mx-auto">
                Link raw ingredients (coffee beans, milk, flour, meat, packaging) to your menu dishes so every POS sale automatically deducts raw ingredient stock and calculates live food cost margins.
              </p>
              <div className="flex justify-center gap-3 mt-5">
                <button
                  type="button"
                  onClick={handleSeedSampleCafeRecipes}
                  className="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold flex items-center gap-1.5"
                >
                  <Sparkles size={14} /> Load Sample Cafe Recipe BOM
                </button>
                <button
                  type="button"
                  onClick={openNewRecipeModal}
                  className="px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold flex items-center gap-1.5"
                >
                  <Plus size={14} /> Create First Recipe
                </button>
              </div>
            </div>
          ) : (
            allRecipes.map(rec => {
              const dish = itemMap.get(rec.dishItemId);
              const salePrice = dish?.salePrice || 0;
              const foodCostPct = salePrice > 0 ? (rec.totalIngredientCost / salePrice) * 100 : 0;
              const grossMarginPct = Math.max(0, 100 - foodCostPct);

              return (
                <div
                  key={rec.id}
                  className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 p-5 flex flex-col justify-between space-y-4 shadow-sm"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400">
                          Yield: {rec.yieldQty} Portion(s)
                        </span>
                        <h3 className="text-base font-extrabold text-slate-900 dark:text-white mt-1.5">
                          {rec.dishName}
                        </h3>
                      </div>
                      <div className="text-right">
                        <span className="text-[10px] text-slate-400 uppercase block">BOM Cost</span>
                        <span className="font-mono font-black text-base text-rose-600 dark:text-rose-400">
                          {formatCurrency(rec.totalIngredientCost)}
                        </span>
                      </div>
                    </div>

                    {/* Margin Bar */}
                    <div className="mt-3 p-3 rounded-xl bg-slate-50 dark:bg-slate-900/70 flex items-center justify-between text-xs">
                      <div>
                        <span className="text-slate-400 block text-[10px]">Menu Price</span>
                        <span className="font-bold text-slate-800 dark:text-white">
                          {formatCurrency(salePrice)}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-400 block text-[10px]">Food Cost %</span>
                        <span
                          className={`font-bold ${
                            foodCostPct > 35 ? 'text-rose-500' : 'text-emerald-500'
                          }`}
                        >
                          {foodCostPct.toFixed(1)}%
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-400 block text-[10px]">Gross Margin</span>
                        <span className="font-bold text-emerald-600 dark:text-emerald-400 flex items-center gap-0.5">
                          <TrendingUp size={12} /> {grossMarginPct.toFixed(1)}%
                        </span>
                      </div>
                    </div>

                    {/* Ingredients Table */}
                    <div className="mt-3 space-y-1.5">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        Ingredients ({rec.ingredients.length})
                      </p>
                      {rec.ingredients.map((ing, idx) => (
                        <div
                          key={idx}
                          className="flex items-center justify-between text-xs py-1 border-b border-slate-100 dark:border-slate-700/50 last:border-none"
                        >
                          <span className="text-slate-700 dark:text-slate-300 font-medium truncate">
                            {ing.ingredientName}
                          </span>
                          <span className="font-mono text-slate-500 dark:text-slate-400 shrink-0">
                            {ing.quantity} {ing.unit} ({formatCurrency(ing.quantity * ing.unitCost)})
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="flex items-center justify-between pt-3 border-t border-slate-100 dark:border-slate-700">
                    <button
                      type="button"
                      onClick={() => openEditRecipeModal(rec)}
                      className="text-xs font-bold text-indigo-600 dark:text-indigo-400 hover:underline"
                    >
                      Edit Recipe BOM
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteRecipe(rec.id)}
                      className="p-1.5 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded-lg"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      ) : (
        /* Wastage & Stock Movements View */
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Record Wastage / Adjustment Form */}
          <form
            onSubmit={handleRecordWastage}
            className="bg-white dark:bg-slate-800 p-6 rounded-2xl border border-slate-200 dark:border-slate-700 space-y-4 h-fit"
          >
            <div className="flex items-center gap-2 text-rose-600 dark:text-rose-400">
              <AlertTriangle size={20} />
              <h3 className="font-bold text-base text-slate-900 dark:text-white">
                Log Kitchen Wastage / Adjustment
              </h3>
            </div>

            <div>
              <label className="block text-xs font-bold uppercase text-slate-500 mb-1">
                Select Product / Raw Ingredient
              </label>
              <select
                value={wastageItemId}
                onChange={e => setWastageItemId(e.target.value)}
                className="w-full p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-bold dark:text-white"
                required
              >
                <option value="">-- Choose Item --</option>
                {allItems.map(item => (
                  <option key={item.id} value={item.id}>
                    {item.name} (Stock: {item.stock} {item.unit || 'pcs'})
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold uppercase text-slate-500 mb-1">
                  Adjustment Type
                </label>
                <select
                  value={wastageType}
                  onChange={e => setWastageType(e.target.value as any)}
                  className="w-full p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-bold dark:text-white"
                >
                  <option value="wastage">Kitchen Wastage (-)</option>
                  <option value="spoilage">Expired / Spoilage (-)</option>
                  <option value="staff_meal">Staff Meal (-)</option>
                  <option value="manual_adjustment">Stock Count Gain (+)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold uppercase text-slate-500 mb-1">
                  Quantity
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  value={wastageQty}
                  onChange={e => setWastageQty(Number(e.target.value))}
                  className="w-full p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-bold dark:text-white"
                  required
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold uppercase text-slate-500 mb-1">
                Audit Reason / Batch Note
              </label>
              <input
                type="text"
                value={wastageReason}
                onChange={e => setWastageReason(e.target.value)}
                placeholder="e.g. Spilled milk batch / Daily staff lunch"
                className="w-full p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-semibold dark:text-white"
                required
              />
            </div>

            {wastageType !== 'manual_adjustment' && (
              <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={postExpense}
                  onChange={e => setPostExpense(e.target.checked)}
                  className="rounded border-slate-300"
                />
                Automatically record cost impact in Cafe Operating Expenses
              </label>
            )}

            <button
              type="submit"
              className="w-full py-3 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs uppercase tracking-wider"
            >
              Record Stock Movement
            </button>
          </form>

          {/* Stock Movement Audit Ledger */}
          <div className="lg:col-span-2 bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 overflow-hidden">
            <div className="p-4 border-b border-slate-200 dark:border-slate-700 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <History size={18} className="text-indigo-500" />
                <h3 className="font-bold text-sm text-slate-900 dark:text-white">
                  Live Ingredient & Stock Movement Audit Trail
                </h3>
              </div>
              <span className="text-xs text-slate-400">Latest {stockMovements.length} entries</span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-900/60 text-slate-500 uppercase text-[10px]">
                  <tr>
                    <th className="p-3">Time</th>
                    <th className="p-3">Item / Ingredient</th>
                    <th className="p-3">Type</th>
                    <th className="p-3 text-right">Qty Change</th>
                    <th className="p-3 text-right">New Stock</th>
                    <th className="p-3 text-right">Cost Impact</th>
                    <th className="p-3">Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-700/60">
                  {stockMovements.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="p-8 text-center text-slate-400">
                        No BOM deductions or wastage movements logged yet.
                      </td>
                    </tr>
                  ) : (
                    stockMovements.map(mov => (
                      <tr key={mov.id} className="hover:bg-slate-50 dark:hover:bg-slate-700/30">
                        <td className="p-3 font-mono text-slate-400">
                          {new Date(mov.date).toLocaleString([], {
                            month: 'short',
                            day: '2-digit',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </td>
                        <td className="p-3 font-bold text-slate-800 dark:text-white">{mov.itemName}</td>
                        <td className="p-3">
                          <span
                            className={`px-2 py-0.5 rounded uppercase text-[10px] font-bold ${
                              mov.type === 'bom_deduction'
                                ? 'bg-indigo-100 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300'
                                : mov.quantityChange < 0
                                ? 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
                                : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                            }`}
                          >
                            {mov.type.replace('_', ' ')}
                          </span>
                        </td>
                        <td
                          className={`p-3 text-right font-mono font-bold ${
                            mov.quantityChange < 0 ? 'text-rose-500' : 'text-emerald-500'
                          }`}
                        >
                          {mov.quantityChange > 0 ? `+${mov.quantityChange}` : mov.quantityChange}
                        </td>
                        <td className="p-3 text-right font-mono text-slate-600 dark:text-slate-300">
                          {mov.newStock}
                        </td>
                        <td className="p-3 text-right font-mono font-semibold text-slate-800 dark:text-white">
                          {formatCurrency(mov.totalCostImpact)}
                        </td>
                        <td className="p-3 text-slate-500 dark:text-slate-400 truncate max-w-[180px]">
                          {mov.reason}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Recipe Builder Modal */}
      {isRecipeModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl max-w-2xl w-full p-6 space-y-5 max-h-[90vh] overflow-y-auto shadow-2xl">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <ChefHat className="text-indigo-600" size={22} />
                <h3 className="text-lg font-extrabold text-slate-900 dark:text-white">
                  {editingRecipeId ? 'Edit Recipe Bill of Materials (BOM)' : 'Create Recipe BOM'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsRecipeModalOpen(false)}
                className="p-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-500"
              >
                <X size={18} />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="sm:col-span-2">
                <label className="block text-xs font-bold uppercase text-slate-500 mb-1">
                  Target Menu Dish
                </label>
                <select
                  value={selectedDishId}
                  onChange={e => setSelectedDishId(e.target.value)}
                  className="w-full p-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold dark:text-white"
                >
                  {allItems.map(item => (
                    <option key={item.id} value={item.id}>
                      {item.name} (Menu Price: {formatCurrency(item.salePrice)})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold uppercase text-slate-500 mb-1">
                  Recipe Yield (Portions)
                </label>
                <input
                  type="number"
                  min={1}
                  value={yieldQty}
                  onChange={e => setYieldQty(Number(e.target.value) || 1)}
                  className="w-full p-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold dark:text-white"
                />
              </div>
            </div>

            {/* Ingredient Rows */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold uppercase text-slate-500">
                  Raw Ingredients Consumed
                </label>
                <button
                  type="button"
                  onClick={handleAddIngredientRow}
                  className="px-3 py-1.5 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 text-xs font-bold flex items-center gap-1"
                >
                  <Plus size={14} /> Add Ingredient Row
                </button>
              </div>

              {ingredients.map((ing, idx) => (
                <div
                  key={idx}
                  className="grid grid-cols-12 gap-2 items-center bg-slate-50 dark:bg-slate-800/60 p-2.5 rounded-xl border border-slate-200 dark:border-slate-700"
                >
                  <div className="col-span-5">
                    <select
                      value={ing.ingredientItemId}
                      onChange={e => {
                        const chosen = itemMap.get(e.target.value);
                        const copy = [...ingredients];
                        copy[idx] = {
                          ...copy[idx],
                          ingredientItemId: e.target.value,
                          ingredientName: chosen?.name || 'Ingredient',
                          unit: chosen?.unit || 'g',
                          unitCost: Number(chosen?.purchasePrice) || 0,
                        };
                        setIngredients(copy);
                      }}
                      className="w-full p-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold dark:text-white"
                    >
                      {allItems.map(it => (
                        <option key={it.id} value={it.id}>
                          {it.name} ({it.unit || 'pc'})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="col-span-2">
                    <input
                      type="number"
                      step="0.01"
                      placeholder="Qty"
                      value={ing.quantity}
                      onChange={e => {
                        const copy = [...ingredients];
                        copy[idx] = { ...copy[idx], quantity: Number(e.target.value) };
                        setIngredients(copy);
                      }}
                      className="w-full p-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono dark:text-white"
                    />
                  </div>
                  <div className="col-span-2">
                    <input
                      type="text"
                      placeholder="Unit"
                      value={ing.unit}
                      onChange={e => {
                        const copy = [...ingredients];
                        copy[idx] = { ...copy[idx], unit: e.target.value };
                        setIngredients(copy);
                      }}
                      className="w-full p-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs dark:text-white"
                    />
                  </div>
                  <div className="col-span-2">
                    <input
                      type="number"
                      step="0.001"
                      placeholder="Unit Cost"
                      value={ing.unitCost}
                      onChange={e => {
                        const copy = [...ingredients];
                        copy[idx] = { ...copy[idx], unitCost: Number(e.target.value) };
                        setIngredients(copy);
                      }}
                      className="w-full p-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono dark:text-white"
                    />
                  </div>
                  <div className="col-span-1 text-right">
                    <button
                      type="button"
                      onClick={() => setIngredients(prev => prev.filter((_, i) => i !== idx))}
                      className="p-1.5 text-rose-500 hover:bg-rose-50 rounded-lg"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div>
              <label className="block text-xs font-bold uppercase text-slate-500 mb-1">
                Barista / Chef Preparation Notes
              </label>
              <textarea
                rows={2}
                value={prepInstructions}
                onChange={e => setPrepInstructions(e.target.value)}
                placeholder="Standard preparation steps and plating instructions..."
                className="w-full p-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs dark:text-white"
              />
            </div>

            <div className="p-4 rounded-2xl bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800 flex items-center justify-between">
              <div>
                <span className="text-xs font-bold text-indigo-900 dark:text-indigo-200 block">
                  Calculated Food Cost Per Portion
                </span>
                <span className="text-[11px] text-indigo-600 dark:text-indigo-400">
                  Automatically updates dish Cost of Goods Sold (COGS)
                </span>
              </div>
              <span className="font-mono font-black text-xl text-indigo-700 dark:text-indigo-300">
                {formatCurrency(totalIngredientCost / Math.max(1, yieldQty))}
              </span>
            </div>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setIsRecipeModalOpen(false)}
                className="px-5 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-xs font-bold"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveRecipe}
                className="px-6 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold flex items-center gap-1.5"
              >
                <Save size={15} /> Save Recipe BOM
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default RecipeWastageTab;
