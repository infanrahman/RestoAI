import React, { useState, useMemo, useEffect } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  db,
  createRecordMetadata,
  updateRecordMetadata,
  type Account,
  type Expense,
  type Folio,
  type Invoice,
  type JournalLine,
} from '../../services/db';
import { useSettings } from '../../contexts/SettingsContext';
import { useAuth } from '../../contexts/AuthContext';
import { useNotification } from '../../contexts/NotificationContext';
import FinancialStatements from '../Reports/FinancialStatements';
import {
  Scale,
  BookOpen,
  FilePlus2,
  PieChart,
  Plus,
  Trash2,
  CheckCircle2,
  AlertTriangle,
  Building2,
  UtensilsCrossed,
  BedDouble,
  X,
} from 'lucide-react';
import clsx from 'clsx';

type AccTab = 'coa' | 'journals' | 'statements';
type CostCenterFilter = 'all' | 'cafe' | 'hotel' | 'general';

const DEFAULT_COA: Array<Omit<Account, 'id' | 'branchId' | 'updatedAt'>> = [
  { code: '1010', name: 'Cash in Hand (Main POS Drawers)', arabicName: 'النقدية في الصندوق', category: 'asset', subType: 'cash', costCenter: 'all', openingBalance: 0, currentBalance: 0, isSystem: true },
  { code: '1020', name: 'Bank & Card Settlement Account', arabicName: 'الحساب البنكي والشبكة', category: 'asset', subType: 'bank', costCenter: 'all', openingBalance: 0, currentBalance: 0, isSystem: true },
  { code: '1100', name: 'Accounts Receivable (Credit Customers)', arabicName: 'ذمم العملاء', category: 'asset', subType: 'receivable', costCenter: 'all', openingBalance: 0, currentBalance: 0, isSystem: true },
  { code: '1150', name: 'Hotel Guest Folio Receivables', arabicName: 'ذمم نزلاء الفندق', category: 'asset', subType: 'receivable', costCenter: 'hotel', openingBalance: 0, currentBalance: 0, isSystem: true },
  { code: '1200', name: 'F&B & Raw Ingredient Inventory', arabicName: 'مخزون الأغذية والمشروبات', category: 'asset', subType: 'inventory', costCenter: 'cafe', openingBalance: 0, currentBalance: 0, isSystem: true },
  { code: '1500', name: 'Hotel & Kitchen Equipment (Fixed Assets)', arabicName: 'الأصول الثابتة والمعدات', category: 'asset', subType: 'fixed_asset', costCenter: 'all', openingBalance: 0, currentBalance: 0, isSystem: true },
  { code: '2010', name: 'Accounts Payable (Suppliers)', arabicName: 'ذمم الموردين', category: 'liability', subType: 'payable', costCenter: 'all', openingBalance: 0, currentBalance: 0, isSystem: true },
  { code: '2100', name: 'VAT Output Tax Payable (ZATCA 15%)', arabicName: 'ضريبة القيمة المضافة المستحقة', category: 'liability', subType: 'tax', costCenter: 'all', openingBalance: 0, currentBalance: 0, isSystem: true },
  { code: '2200', name: 'Salaries & Payroll Payable', arabicName: 'رواتب وأجور مستحقة', category: 'liability', subType: 'payable', costCenter: 'general', openingBalance: 0, currentBalance: 0, isSystem: true },
  { code: '3010', name: 'Owner Capital & Retained Earnings', arabicName: 'رأس المال والأرباح المبقاة', category: 'equity', subType: 'capital', costCenter: 'all', openingBalance: 0, currentBalance: 0, isSystem: true },
  { code: '4010', name: 'Cafe & Restaurant F&B Revenue', arabicName: 'إيرادات الكافيه والمطعم', category: 'revenue', subType: 'sales', costCenter: 'cafe', openingBalance: 0, currentBalance: 0, isSystem: true },
  { code: '4020', name: 'Hotel Room Tariff & Accommodation Revenue', arabicName: 'إيرادات الغرف والإيواء', category: 'revenue', subType: 'sales', costCenter: 'hotel', openingBalance: 0, currentBalance: 0, isSystem: true },
  { code: '4030', name: 'Hotel Room Service & Mini-Bar Revenue', arabicName: 'إيرادات خدمة الغرف', category: 'revenue', subType: 'sales', costCenter: 'hotel', openingBalance: 0, currentBalance: 0, isSystem: true },
  { code: '5010', name: 'F&B Cost of Goods Sold (Recipe BOM)', arabicName: 'تكلفة المبيعات للأغذية والمشروبات', category: 'expense', subType: 'cogs', costCenter: 'cafe', openingBalance: 0, currentBalance: 0, isSystem: true },
  { code: '5020', name: 'Kitchen Wastage & Spoilage Expense', arabicName: 'مصروف التالف والهدر', category: 'expense', subType: 'cogs', costCenter: 'cafe', openingBalance: 0, currentBalance: 0, isSystem: true },
  { code: '5100', name: 'Housekeeping & Room Amenities Expense', arabicName: 'مصروفات النظافة ومستلزمات الغرف', category: 'expense', subType: 'operating_expense', costCenter: 'hotel', openingBalance: 0, currentBalance: 0, isSystem: true },
  { code: '5200', name: 'Staff Salaries, Commissions & Benefits', arabicName: 'الرواتب والعمولات والمزايا', category: 'expense', subType: 'operating_expense', costCenter: 'general', openingBalance: 0, currentBalance: 0, isSystem: true },
  { code: '5300', name: 'Rent, Utilities & General Admin Expense', arabicName: 'الإيجار والمرافق والمصروفات العمومية', category: 'expense', subType: 'operating_expense', costCenter: 'general', openingBalance: 0, currentBalance: 0, isSystem: true },
];

// Stable empty arrays so memo dependencies do not change on every render.
const EMPTY_ACCOUNTS: Account[] = [];
const EMPTY_INVOICES: Invoice[] = [];
const EMPTY_EXPENSES: Expense[] = [];
const EMPTY_FOLIOS: Folio[] = [];

const AccountingHub: React.FC = () => {
  const { formatCurrency } = useSettings();
  const { activeBranchId, user } = useAuth();
  const { addToast } = useNotification();

  const [activeTab, setActiveTab] = useState<AccTab>('coa');
  const [costCenterFilter, setCostCenterFilter] = useState<CostCenterFilter>('all');

  const accounts = useLiveQuery(
    () =>
      db.accounts
        .orderBy('code')
        .filter(a => !a.deletedAt && (!activeBranchId || a.branchId === activeBranchId))
        .toArray(),
    [activeBranchId]
  ) || EMPTY_ACCOUNTS;

  const journalEntries = useLiveQuery(
    () =>
      db.journalEntries
        .orderBy('date')
        .reverse()
        .filter(j => !j.deletedAt && (!activeBranchId || j.branchId === activeBranchId))
        .toArray(),
    [activeBranchId]
  ) || [];

  // Live operational data to compute real-time ledger balances & departmental P&L
  const invoices = useLiveQuery(
    () => db.invoices.filter(i => !i.deletedAt && (!activeBranchId || i.branchId === activeBranchId)).toArray(),
    [activeBranchId]
  ) || EMPTY_INVOICES;

  const expenses = useLiveQuery(
    () => db.expenses.filter(e => !e.deletedAt && (!activeBranchId || e.branchId === activeBranchId)).toArray(),
    [activeBranchId]
  ) || EMPTY_EXPENSES;

  const folios = useLiveQuery(
    () => db.folios.filter(f => !f.deletedAt && (!activeBranchId || f.branchId === activeBranchId)).toArray(),
    [activeBranchId]
  ) || EMPTY_FOLIOS;

  // Auto-seed default Chart of Accounts if empty
  useEffect(() => {
    const ensureDefaultCoa = async () => {
      const count = await db.accounts.count();
      if (count === 0) {
        const toAdd = DEFAULT_COA.map(acc => ({
          ...createRecordMetadata(),
          ...acc,
        }));
        await db.accounts.bulkPut(toAdd);
      }
    };
    ensureDefaultCoa();
  }, []);

  // Departmental Cost-Center P&L Breakdown (Cafe vs Hotel vs General)
  const costCenterSummary = useMemo(() => {
    let cafeRev = 0;
    let hotelRev = 0;
    let cafeCogs = 0;
    let cafeExp = 0;
    let hotelExp = 0;
    let generalExp = 0;

    for (const inv of invoices) {
      if (inv.type === 'order') continue;
      const sign = inv.type === 'return' ? -1 : 1;
      const netRev = sign * ((inv.grandTotal || 0) - (inv.taxAmount || 0));
      if (inv.costCenter === 'hotel' || inv.invoiceNumber?.includes('HTL')) {
        hotelRev += netRev;
      } else {
        cafeRev += netRev;
        const invCogs = (inv.items || []).reduce(
          (s, it) => s + (Number(it.purchasePrice) || 0) * (Number(it.quantity) || 0),
          0
        );
        cafeCogs += sign * invCogs;
      }
    }

    // Also include un-checked-out open hotel folio room charges
    for (const fol of folios) {
      if (fol.status === 'open') {
        const roomCharges = (fol.charges || [])
          .filter(c => c.category !== 'cafe_pos')
          .reduce((s, c) => s + (c.totalAmount - c.taxAmount), 0);
        hotelRev += roomCharges;
      }
    }

    for (const exp of expenses) {
      if (exp.costCenter === 'cafe') cafeExp += exp.amount || 0;
      else if (exp.costCenter === 'hotel') hotelExp += exp.amount || 0;
      else generalExp += exp.amount || 0;
    }

    return {
      cafeRev,
      hotelRev,
      totalRev: cafeRev + hotelRev,
      cafeNet: cafeRev - cafeCogs - cafeExp,
      hotelNet: hotelRev - hotelExp,
      enterpriseNet: cafeRev + hotelRev - cafeCogs - cafeExp - hotelExp - generalExp,
    };
  }, [invoices, expenses, folios]);

  // New Journal Entry Modal State
  const [isJvModalOpen, setIsJvModalOpen] = useState(false);
  const [jvType, setJvType] = useState<'journal' | 'payment' | 'receipt' | 'contra'>('journal');
  const [jvDesc, setJvDesc] = useState('');
  const [jvCostCenter, setJvCostCenter] = useState<'cafe' | 'hotel' | 'general'>('general');
  const [jvLines, setJvLines] = useState<JournalLine[]>([]);

  // New Account Modal State
  const [isAddAccOpen, setIsAddAccOpen] = useState(false);
  const [newAccCode, setNewAccCode] = useState('');
  const [newAccName, setNewAccName] = useState('');
  const [newAccCat, setNewAccCat] = useState<Account['category']>('expense');
  const [newAccCostCenter, setNewAccCostCenter] = useState<Account['costCenter']>('all');

  const openNewJvModal = () => {
    const firstAcc = accounts[0];
    const secondAcc = accounts[1] || accounts[0];
    setJvDesc('');
    setJvType('journal');
    setJvCostCenter('general');
    setJvLines(
      firstAcc && secondAcc
        ? [
            { accountId: firstAcc.id, accountCode: firstAcc.code, accountName: firstAcc.name, debit: 100, credit: 0 },
            { accountId: secondAcc.id, accountCode: secondAcc.code, accountName: secondAcc.name, debit: 0, credit: 100 },
          ]
        : []
    );
    setIsJvModalOpen(true);
  };

  const totalJvDebit = useMemo(() => jvLines.reduce((s, l) => s + (Number(l.debit) || 0), 0), [jvLines]);
  const totalJvCredit = useMemo(() => jvLines.reduce((s, l) => s + (Number(l.credit) || 0), 0), [jvLines]);
  const isJvBalanced = Math.abs(totalJvDebit - totalJvCredit) < 0.01 && totalJvDebit > 0;

  const handleSaveJournalVoucher = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isJvBalanced) {
      addToast('Double-Entry Error: Total Debit must equal Total Credit and be greater than zero.', 'error');
      return;
    }
    if (!jvDesc.trim()) {
      addToast('Please provide a journal narration / description.', 'warning');
      return;
    }

    const count = await db.journalEntries.count();
    const voucherNumber = `JV-${String(count + 1).padStart(4, '0')}`;

    await db.transaction('rw', [db.journalEntries, db.accounts], async () => {
      await db.journalEntries.add({
        ...createRecordMetadata(),
        voucherNumber,
        date: new Date(),
        voucherType: jvType,
        description: jvDesc.trim(),
        lines: jvLines,
        totalDebit: Number(totalJvDebit.toFixed(2)),
        totalCredit: Number(totalJvCredit.toFixed(2)),
        costCenter: jvCostCenter,
        createdBy: user?.name || user?.username || 'Accountant',
        createdAt: new Date(),
      });

      // Update account current balances
      for (const line of jvLines) {
        const acc = await db.accounts.get(line.accountId);
        if (!acc) continue;
        const isDebitNormal = acc.category === 'asset' || acc.category === 'expense';
        const delta = isDebitNormal
          ? (Number(line.debit) || 0) - (Number(line.credit) || 0)
          : (Number(line.credit) || 0) - (Number(line.debit) || 0);
        await db.accounts.update(acc.id, {
          currentBalance: Number(((acc.currentBalance || 0) + delta).toFixed(2)),
          ...updateRecordMetadata(),
        });
      }
    });

    setIsJvModalOpen(false);
    addToast(`Posted Double-Entry Voucher ${voucherNumber}`, 'success');
  };

  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAccCode.trim() || !newAccName.trim()) return;
    await db.accounts.add({
      ...createRecordMetadata(),
      code: newAccCode.trim(),
      name: newAccName.trim(),
      category: newAccCat,
      subType: newAccCat === 'asset' ? 'cash' : newAccCat === 'revenue' ? 'sales' : 'operating_expense',
      costCenter: newAccCostCenter,
      openingBalance: 0,
      currentBalance: 0,
      isSystem: false,
    });
    setNewAccCode('');
    setNewAccName('');
    setIsAddAccOpen(false);
    addToast(`Added Ledger Account ${newAccCode} - ${newAccName}`, 'success');
  };

  const filteredAccounts = useMemo(() => {
    if (costCenterFilter === 'all') return accounts;
    return accounts.filter(a => a.costCenter === 'all' || a.costCenter === costCenterFilter);
  }, [accounts, costCenterFilter]);

  return (
    <div className="space-y-6 pb-10 max-w-[1600px] mx-auto">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 bg-white dark:bg-slate-800 p-6 rounded-3xl border border-slate-200 dark:border-slate-700 shadow-sm">
        <div className="flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-2xl bg-emerald-600/10 border border-emerald-500/20 flex items-center justify-center text-emerald-600 dark:text-emerald-400">
            <Scale size={26} />
          </div>
          <div>
            <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white tracking-tight">
              Enterprise Double-Entry Accounting & Cost Centers
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Hierarchical Chart of Accounts, Balanced Journal Vouchers (Dr = Cr), Departmental P&L (Hotel vs Cafe) & Trial Balance
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => setIsAddAccOpen(true)}
            className="px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-700 text-slate-800 dark:text-white text-xs font-bold flex items-center gap-1.5"
          >
            <Plus size={14} /> New Ledger Account
          </button>
          <button
            type="button"
            onClick={openNewJvModal}
            className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 shadow-md"
          >
            <FilePlus2 size={15} /> Post Journal Voucher (JV)
          </button>
        </div>
      </div>

      {/* Cost-Center Departmental Performance Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 flex items-center justify-between">
          <div>
            <span className="text-[10px] font-bold uppercase tracking-wider text-orange-500 flex items-center gap-1">
              <UtensilsCrossed size={12} /> Cafe & Restaurant Cost Center
            </span>
            <p className="text-xl font-black text-slate-900 dark:text-white mt-1 font-mono">
              Rev: {formatCurrency(costCenterSummary.cafeRev)}
            </p>
            <span className="text-xs text-emerald-600 dark:text-emerald-400 font-bold">
              Net Dept Profit: {formatCurrency(costCenterSummary.cafeNet)}
            </span>
          </div>
          <div className="w-11 h-11 rounded-2xl bg-orange-500/10 text-orange-500 flex items-center justify-center">
            <UtensilsCrossed size={22} />
          </div>
        </div>

        <div className="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 flex items-center justify-between">
          <div>
            <span className="text-[10px] font-bold uppercase tracking-wider text-indigo-500 flex items-center gap-1">
              <BedDouble size={12} /> Hotel PMS Rooms Cost Center
            </span>
            <p className="text-xl font-black text-slate-900 dark:text-white mt-1 font-mono">
              Rev: {formatCurrency(costCenterSummary.hotelRev)}
            </p>
            <span className="text-xs text-indigo-600 dark:text-indigo-400 font-bold">
              Net Dept Profit: {formatCurrency(costCenterSummary.hotelNet)}
            </span>
          </div>
          <div className="w-11 h-11 rounded-2xl bg-indigo-500/10 text-indigo-500 flex items-center justify-center">
            <BedDouble size={22} />
          </div>
        </div>

        <div className="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 flex items-center justify-between">
          <div>
            <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-500 flex items-center gap-1">
              <Building2 size={12} /> Consolidated Enterprise Total
            </span>
            <p className="text-xl font-black text-slate-900 dark:text-white mt-1 font-mono">
              Rev: {formatCurrency(costCenterSummary.totalRev)}
            </p>
            <span className="text-xs text-emerald-600 dark:text-emerald-400 font-bold">
              Consolidated Net Profit: {formatCurrency(costCenterSummary.enterpriseNet)}
            </span>
          </div>
          <div className="w-11 h-11 rounded-2xl bg-emerald-500/10 text-emerald-500 flex items-center justify-center">
            <Building2 size={22} />
          </div>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-slate-800 p-3 rounded-2xl border border-slate-200 dark:border-slate-700">
        <div className="flex items-center gap-1.5 flex-wrap">
          {[
            { id: 'coa', label: `Chart of Accounts (${accounts.length})`, icon: BookOpen },
            { id: 'journals', label: `Journal Vouchers (${journalEntries.length})`, icon: FilePlus2 },
            { id: 'statements', label: 'GAAP Financial Statements (P&L / Balance Sheet / Trial Balance)', icon: PieChart },
          ].map(tab => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id as AccTab)}
              className={clsx(
                'px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition-all',
                activeTab === tab.id
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
              )}
            >
              <tab.icon size={15} />
              {tab.label}
            </button>
          ))}
        </div>

        {activeTab === 'coa' && (
          <div className="flex items-center gap-1.5">
            {(['all', 'cafe', 'hotel', 'general'] as CostCenterFilter[]).map(cc => (
              <button
                key={cc}
                type="button"
                onClick={() => setCostCenterFilter(cc)}
                className={clsx(
                  'px-3 py-1 rounded-lg text-xs font-bold uppercase',
                  costCenterFilter === cc
                    ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                    : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300'
                )}
              >
                {cc}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* TAB 1: CHART OF ACCOUNTS */}
      {activeTab === 'coa' && (
        <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 overflow-hidden shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-900/60 text-slate-500 uppercase text-[10px]">
                <tr>
                  <th className="p-3.5">Code</th>
                  <th className="p-3.5">Account Title</th>
                  <th className="p-3.5">Arabic Title</th>
                  <th className="p-3.5">Classification</th>
                  <th className="p-3.5">Cost Center</th>
                  <th className="p-3.5 text-right">Manual JV Balance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-700/60">
                {filteredAccounts.map(acc => (
                  <tr key={acc.id} className="hover:bg-slate-50 dark:hover:bg-slate-700/30">
                    <td className="p-3.5 font-mono font-bold text-slate-500">{acc.code}</td>
                    <td className="p-3.5 font-bold text-slate-900 dark:text-white">{acc.name}</td>
                    <td className="p-3.5 text-slate-500 dark:text-slate-400" dir="rtl">
                      {acc.arabicName || '-'}
                    </td>
                    <td className="p-3.5">
                      <span
                        className={clsx(
                          'px-2 py-0.5 rounded uppercase text-[10px] font-bold',
                          acc.category === 'asset'
                            ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                            : acc.category === 'liability'
                            ? 'bg-purple-100 text-purple-700 dark:bg-purple-950/60 dark:text-purple-300'
                            : acc.category === 'revenue'
                            ? 'bg-blue-100 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                            : acc.category === 'expense'
                            ? 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
                            : 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                        )}
                      >
                        {acc.category}
                      </span>
                    </td>
                    <td className="p-3.5">
                      <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-700 text-[10px] font-bold uppercase text-slate-600 dark:text-slate-300">
                        {acc.costCenter}
                      </span>
                    </td>
                    <td className="p-3.5 text-right font-mono font-bold text-slate-900 dark:text-white">
                      {formatCurrency(acc.currentBalance || 0)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: JOURNAL VOUCHERS */}
      {activeTab === 'journals' && (
        <div className="space-y-4">
          {journalEntries.length === 0 ? (
            <div className="bg-white dark:bg-slate-800 rounded-2xl p-12 text-center border border-slate-200 dark:border-slate-700">
              <FilePlus2 size={40} className="mx-auto text-emerald-500 mb-3" />
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                No Manual Journal Vouchers Posted Yet
              </h3>
              <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
                All POS Sales, Purchases, Hotel Folios, and Expenses are automatically aggregated in your GAAP Financial Statements. Use Journal Vouchers for capital injections, bank transfers, depreciation, or accrual adjustments.
              </p>
              <button
                type="button"
                onClick={openNewJvModal}
                className="mt-4 px-5 py-2.5 rounded-xl bg-emerald-600 text-white text-xs font-bold inline-flex items-center gap-1.5"
              >
                <Plus size={14} /> Post First Journal Voucher
              </button>
            </div>
          ) : (
            journalEntries.map(jv => (
              <div
                key={jv.id}
                className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 p-5 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-700 pb-3">
                  <div className="flex items-center gap-2.5">
                    <span className="font-mono font-black text-sm text-emerald-600 dark:text-emerald-400">
                      {jv.voucherNumber}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-700 text-[10px] font-bold uppercase">
                      {jv.voucherType}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-300 text-[10px] font-bold uppercase">
                      Cost Center: {jv.costCenter}
                    </span>
                  </div>
                  <span className="text-xs text-slate-400 font-mono">
                    {new Date(jv.date).toLocaleString()} • By {jv.createdBy}
                  </span>
                </div>
                <p className="text-xs font-bold text-slate-800 dark:text-slate-200">{jv.description}</p>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-900/40 text-slate-400 text-[10px] uppercase">
                      <tr>
                        <th className="p-2">Account Code</th>
                        <th className="p-2">Account Name</th>
                        <th className="p-2 text-right">Debit (Dr)</th>
                        <th className="p-2 text-right">Credit (Cr)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-700/40 font-mono">
                      {jv.lines.map((l, idx) => (
                        <tr key={idx}>
                          <td className="p-2 text-slate-500">{l.accountCode}</td>
                          <td className="p-2 font-sans font-semibold text-slate-800 dark:text-white">
                            {l.accountName}
                          </td>
                          <td className="p-2 text-right text-emerald-600 font-bold">
                            {l.debit > 0 ? formatCurrency(l.debit) : '-'}
                          </td>
                          <td className="p-2 text-right text-blue-600 font-bold">
                            {l.credit > 0 ? formatCurrency(l.credit) : '-'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* TAB 3: FINANCIAL STATEMENTS */}
      {activeTab === 'statements' && <FinancialStatements />}

      {/* POST JOURNAL VOUCHER MODAL */}
      {isJvModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveJournalVoucher}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl max-w-3xl w-full p-6 space-y-5 max-h-[90vh] overflow-y-auto shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-black text-slate-900 dark:text-white">
                Post Double-Entry Journal Voucher
              </h3>
              <button
                type="button"
                onClick={() => setIsJvModalOpen(false)}
                className="p-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-500"
              >
                <X size={18} />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-bold uppercase text-slate-500 mb-1">Voucher Type</label>
                <select
                  value={jvType}
                  onChange={e => setJvType(e.target.value as any)}
                  className="w-full p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold dark:text-white"
                >
                  <option value="journal">General Journal (JV)</option>
                  <option value="payment">Payment Voucher (PV)</option>
                  <option value="receipt">Receipt Voucher (RV)</option>
                  <option value="contra">Bank / Cash Contra (CV)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold uppercase text-slate-500 mb-1">Cost Center</label>
                <select
                  value={jvCostCenter}
                  onChange={e => setJvCostCenter(e.target.value as any)}
                  className="w-full p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold dark:text-white"
                >
                  <option value="general">General Enterprise</option>
                  <option value="cafe">Cafe & Restaurant</option>
                  <option value="hotel">Hotel PMS</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold uppercase text-slate-500 mb-1">Narration *</label>
                <input
                  type="text"
                  value={jvDesc}
                  onChange={e => setJvDesc(e.target.value)}
                  placeholder="e.g. Cash deposit to bank account"
                  className="w-full p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold dark:text-white"
                  required
                />
              </div>
            </div>

            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase text-slate-500">Ledger Lines</span>
                <button
                  type="button"
                  onClick={() => {
                    const acc = accounts[0];
                    if (!acc) return;
                    setJvLines(prev => [
                      ...prev,
                      { accountId: acc.id, accountCode: acc.code, accountName: acc.name, debit: 0, credit: 0 },
                    ]);
                  }}
                  className="px-3 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 text-xs font-bold"
                >
                  + Add Line
                </button>
              </div>

              {jvLines.map((line, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                  <div className="col-span-6">
                    <select
                      value={line.accountId}
                      onChange={e => {
                        const chosen = accounts.find(a => a.id === e.target.value);
                        if (!chosen) return;
                        const copy = [...jvLines];
                        copy[idx] = {
                          ...copy[idx],
                          accountId: chosen.id,
                          accountCode: chosen.code,
                          accountName: chosen.name,
                        };
                        setJvLines(copy);
                      }}
                      className="w-full p-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold dark:text-white"
                    >
                      {accounts.map(a => (
                        <option key={a.id} value={a.id}>
                          {a.code} — {a.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="col-span-2">
                    <input
                      type="number"
                      step="0.01"
                      placeholder="Debit"
                      value={line.debit || ''}
                      onChange={e => {
                        const copy = [...jvLines];
                        copy[idx] = { ...copy[idx], debit: Number(e.target.value) || 0, credit: 0 };
                        setJvLines(copy);
                      }}
                      className="w-full p-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono font-bold text-emerald-600"
                    />
                  </div>
                  <div className="col-span-3">
                    <input
                      type="number"
                      step="0.01"
                      placeholder="Credit"
                      value={line.credit || ''}
                      onChange={e => {
                        const copy = [...jvLines];
                        copy[idx] = { ...copy[idx], credit: Number(e.target.value) || 0, debit: 0 };
                        setJvLines(copy);
                      }}
                      className="w-full p-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono font-bold text-blue-600"
                    />
                  </div>
                  <div className="col-span-1 text-right">
                    {jvLines.length > 2 && (
                      <button
                        type="button"
                        onClick={() => setJvLines(prev => prev.filter((_, i) => i !== idx))}
                        className="p-1.5 text-rose-500"
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <div
              className={clsx(
                'p-4 rounded-2xl border flex items-center justify-between',
                isJvBalanced
                  ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
                  : 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-300'
              )}
            >
              <div className="flex items-center gap-2 text-xs font-bold">
                {isJvBalanced ? <CheckCircle2 size={16} /> : <AlertTriangle size={16} />}
                <span>
                  {isJvBalanced
                    ? 'Voucher Balanced (Dr = Cr)'
                    : `Unbalanced by ${formatCurrency(Math.abs(totalJvDebit - totalJvCredit))}`}
                </span>
              </div>
              <div className="font-mono text-xs font-black space-x-4">
                <span>Total Dr: {formatCurrency(totalJvDebit)}</span>
                <span>Total Cr: {formatCurrency(totalJvCredit)}</span>
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsJvModalOpen(false)}
                className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-bold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!isJvBalanced}
                className="px-6 py-2 rounded-xl bg-emerald-600 disabled:opacity-50 text-white text-xs font-bold"
              >
                Post Voucher
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ADD ACCOUNT MODAL */}
      {isAddAccOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateAccount}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl max-w-md w-full p-6 space-y-4 shadow-2xl"
          >
            <h3 className="text-lg font-black text-slate-900 dark:text-white">Add Ledger Account</h3>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-bold uppercase text-slate-500 mb-1">Code</label>
                <input
                  type="text"
                  value={newAccCode}
                  onChange={e => setNewAccCode(e.target.value)}
                  placeholder="5400"
                  className="w-full p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-mono font-bold dark:text-white"
                  required
                />
              </div>
              <div className="col-span-2">
                <label className="block text-xs font-bold uppercase text-slate-500 mb-1">Account Title</label>
                <input
                  type="text"
                  value={newAccName}
                  onChange={e => setNewAccName(e.target.value)}
                  placeholder="Marketing & Promotions"
                  className="w-full p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold dark:text-white"
                  required
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold uppercase text-slate-500 mb-1">Classification</label>
                <select
                  value={newAccCat}
                  onChange={e => setNewAccCat(e.target.value as any)}
                  className="w-full p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold dark:text-white"
                >
                  <option value="asset">Asset</option>
                  <option value="liability">Liability</option>
                  <option value="equity">Equity</option>
                  <option value="revenue">Revenue</option>
                  <option value="expense">Expense</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold uppercase text-slate-500 mb-1">Cost Center</label>
                <select
                  value={newAccCostCenter}
                  onChange={e => setNewAccCostCenter(e.target.value as any)}
                  className="w-full p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold dark:text-white"
                >
                  <option value="all">All Enterprise</option>
                  <option value="cafe">Cafe & Restaurant</option>
                  <option value="hotel">Hotel PMS</option>
                  <option value="general">General Admin</option>
                </select>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setIsAddAccOpen(false)}
                className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-bold"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-5 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold"
              >
                Save Account
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

export default AccountingHub;
