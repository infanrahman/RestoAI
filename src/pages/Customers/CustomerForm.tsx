import React, { useState } from 'react';
import {
  Save, User, Phone, Mail, MapPin, CreditCard, Sparkles, ArrowLeft,
  Crown, History, Wallet, Plus, Globe, BadgeCheck, StickyNote, TrendingUp
} from 'lucide-react';
import Modal from '../../components/UI/Modal';
import { useNotification } from '../../contexts/NotificationContext';
import { db, type Customer, createRecordMetadata, updateRecordMetadata } from '../../services/db';
import { useTranslation } from 'react-i18next';
import { useSettings } from '../../contexts/SettingsContext';
import clsx from 'clsx';

interface CustomerFormProps {
  customer?: Customer;
  onClose: () => void;
  onSave: () => void;
  variant?: 'modal' | 'page';
  onHistory?: () => void;
  onPayment?: () => void;
  onSaveAndNew?: () => void;
  headerExtra?: React.ReactNode;
}

type VipTier = 'standard' | 'silver' | 'gold' | 'platinum';

const TIERS: { value: VipTier; labelKey: string; fallback: string; tone: string }[] = [
  { value: 'standard', labelKey: 'customers.tier_standard', fallback: 'Standard', tone: 'bg-slate-900 dark:bg-slate-600' },
  { value: 'silver', labelKey: 'customers.tier_silver', fallback: 'Silver', tone: 'bg-slate-400' },
  { value: 'gold', labelKey: 'customers.tier_gold', fallback: 'Gold', tone: 'bg-amber-500' },
  { value: 'platinum', labelKey: 'customers.tier_platinum', fallback: 'Platinum', tone: 'bg-indigo-500' }
];

const initForm = (c?: Customer): Partial<Customer> => {
  const base: Partial<Customer> = {
    name: '',
    phone: '',
    email: '',
    address: '',
    vatNumber: '',
    totalSpent: 0,
    balance: 0,
    loyaltyPoints: 0,
    creditLimit: undefined,
    nationalIdOrPassport: '',
    nationality: '',
    notes: '',
    vipTier: 'standard'
  };
  if (!c) return base;
  const out: any = { ...base };
  Object.keys(c).forEach((k) => {
    const v = (c as any)[k];
    if (v !== undefined) out[k] = v;
  });
  if (!out.vipTier) out.vipTier = 'standard';
  return out;
};

const CustomerForm: React.FC<CustomerFormProps> = ({
  customer, onClose, onSave, variant = 'modal', onHistory, onPayment, onSaveAndNew, headerExtra
}) => {
  const { t } = useTranslation();
  const { formatCurrency } = useSettings();
  const [formData, setFormData] = useState<Partial<Customer>>(initForm(customer));
  const { addToast } = useNotification();

  const handleSubmit = async (e: React.FormEvent, addAnother = false) => {
    e.preventDefault();
    try {
      // Duplicate phone check (add and edit)
      const phone = (formData.phone || '').trim();
      if (phone) {
        const existing = await db.customers.where('phone').equals(phone).first();
        if (existing && existing.id !== customer?.id && !(existing as any).deletedAt) {
          addToast(t('customers.exists_error'), 'warning');
          return;
        }
      }

      const payload: Partial<Customer> = {
        ...formData,
        name: (formData.name || '').trim(),
        phone
      };

      if (customer?.id) {
        await db.customers.update(customer.id, { ...payload, ...updateRecordMetadata() });
        addToast(t('customers.update_success'), 'success');
      } else {
        await db.customers.add({ ...payload, ...createRecordMetadata() } as Customer);
        addToast(t('customers.add_success'), 'success');
        if (addAnother) {
          setFormData(initForm());
          onSaveAndNew?.();
          return;
        }
      }
      onSave();
      onClose();
    } catch (error) {
      console.error(error);
      addToast(t('customers.save_error'), 'error');
    }
  };

  const title = customer ? t('customers.edit_customer') || 'Edit Customer' : t('customers.add_customer') || 'New Customer';

  const inputClass = variant === 'page'
    ? 'w-full pl-11 pr-4 py-3 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl font-semibold text-sm outline-none focus:ring-4 focus:ring-slate-900/10 dark:focus:ring-white/10 dark:text-white'
    : 'w-full pl-12 pr-4 py-4 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl font-bold text-sm outline-none focus:ring-4 focus:ring-slate-900/20 dark:focus:ring-white/20 dark:text-white';
  const smallInputClass = variant === 'page'
    ? 'w-full pl-11 pr-4 py-3 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl font-semibold text-sm outline-none focus:ring-4 focus:ring-slate-900/10 dark:focus:ring-white/10 dark:text-white'
    : 'w-full pl-11 pr-4 py-3 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl font-bold text-xs outline-none focus:ring-4 focus:ring-slate-900/20 dark:focus:ring-white/20 dark:text-white';
  const labelClass = 'block text-[10px] font-semibold text-slate-600 dark:text-slate-400 uppercase tracking-wider mb-2 px-1';

  const sectionTitle = (icon: React.ReactNode, label: string) => (
    <div className="flex items-center gap-2 mb-4 pb-3 border-b border-slate-100 dark:border-slate-700/50">
      <span className="text-slate-500 dark:text-slate-400">{icon}</span>
      <h4 className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wider">{label}</h4>
    </div>
  );

  const coreFields = (
    <>
      <div className="group">
        <label className={labelClass}>{t('customers.name')}</label>
        <div className="relative">
          <User className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-500" size={18} />
          <input
            type="text"
            required
            placeholder="Full Name"
            className={inputClass}
            value={formData.name || ''}
            onChange={(e) => setFormData({ ...formData, name: e.target.value })}
          />
        </div>
      </div>

      <div className="group">
        <label className={labelClass}>{t('customers.phone')}</label>
        <div className="relative">
          <Phone className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-500" size={18} />
          <input
            type="tel"
            required
            placeholder="05x xxx xxxx"
            className={inputClass}
            value={formData.phone || ''}
            onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
          />
        </div>
      </div>

      <div className="group">
        <label className={labelClass}>{t('customers.email_optional')}</label>
        <div className="relative">
          <Mail className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-500" size={16} />
          <input
            type="email"
            placeholder="email@example.com"
            className={smallInputClass}
            value={formData.email || ''}
            onChange={(e) => setFormData({ ...formData, email: e.target.value })}
          />
        </div>
      </div>

      <div className="group">
        <label className={labelClass}>{t('customers.vat_optional')}</label>
        <div className="relative">
          <CreditCard className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-500" size={16} />
          <input
            type="text"
            placeholder="Tax ID"
            className={smallInputClass}
            value={formData.vatNumber || ''}
            onChange={(e) => setFormData({ ...formData, vatNumber: e.target.value })}
          />
        </div>
      </div>
    </>
  );

  const addressField = (
    <div className={variant === 'page' ? 'group md:col-span-2' : 'group'}>
      <label className={labelClass}>{t('customers.address_optional')}</label>
      <div className="relative">
        <MapPin className="absolute left-4 top-4 text-slate-500" size={18} />
        <textarea
          placeholder="Full Address"
          className={`${inputClass} min-h-[100px]`}
          rows={2}
          value={formData.address || ''}
          onChange={(e) => setFormData({ ...formData, address: e.target.value })}
        />
      </div>
    </div>
  );

  const form = (
    <form onSubmit={handleSubmit} className={variant === 'page' ? '' : 'p-8 space-y-6'}>
      {variant === 'page' ? (
        <div className="p-4 md:p-8 space-y-8">
          {/* Basic Info */}
          <section>
            {sectionTitle(<User size={15} />, t('customers.basic_info', 'Basic Information'))}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 md:gap-6">
              {coreFields}
            </div>
          </section>

          {/* Membership & Credit */}
          <section className="mt-8 md:mt-10">
            {sectionTitle(<Crown size={15} />, t('customers.membership_credit', 'Membership & Credit'))}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 md:gap-6">
              <div className="group md:col-span-2">
                <label className={labelClass}>{t('customers.vip_tier', 'Customer Tier')}</label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {TIERS.map((tier) => {
                    const active = (formData.vipTier || 'standard') === tier.value;
                    return (
                      <button
                        type="button"
                        key={tier.value}
                        onClick={() => setFormData({ ...formData, vipTier: tier.value })}
                        className={clsx(
                          'px-3 py-2.5 rounded-xl border font-semibold text-xs uppercase tracking-wider flex items-center justify-center gap-2 transition-colors',
                          active
                            ? `${tier.tone} text-white border-transparent`
                            : 'bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                        )}
                      >
                        <Crown size={14} />
                        {t(tier.labelKey, tier.fallback)}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="group">
                <label className={labelClass}>{t('customers.credit_limit', 'Credit Limit')}</label>
                <div className="relative">
                  <Wallet className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-500" size={16} />
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder="0.00"
                    className={smallInputClass}
                    value={formData.creditLimit ?? ''}
                    onChange={(e) => setFormData({ ...formData, creditLimit: e.target.value === '' ? undefined : Number(e.target.value) })}
                  />
                </div>
              </div>

              <div className="group">
                <label className={labelClass}>{t('customers.loyalty_points', 'Loyalty Points')}</label>
                <div className="relative">
                  <Sparkles className="absolute left-4 top-1/2 -translate-y-1/2 text-amber-500" size={16} />
                  <input
                    type="number"
                    min="0"
                    step="1"
                    placeholder="0"
                    className={smallInputClass}
                    value={formData.loyaltyPoints ?? 0}
                    onChange={(e) => setFormData({ ...formData, loyaltyPoints: Number(e.target.value) || 0 })}
                  />
                </div>
              </div>

              <div className="group">
                <label className={labelClass}>{t('customers.national_id', 'National ID / Passport')}</label>
                <div className="relative">
                  <BadgeCheck className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-500" size={16} />
                  <input
                    type="text"
                    placeholder="ID number"
                    className={smallInputClass}
                    value={formData.nationalIdOrPassport || ''}
                    onChange={(e) => setFormData({ ...formData, nationalIdOrPassport: e.target.value })}
                  />
                </div>
              </div>

              <div className="group">
                <label className={labelClass}>{t('customers.nationality', 'Nationality')}</label>
                <div className="relative">
                  <Globe className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-500" size={16} />
                  <input
                    type="text"
                    placeholder="Country"
                    className={smallInputClass}
                    value={formData.nationality || ''}
                    onChange={(e) => setFormData({ ...formData, nationality: e.target.value })}
                  />
                </div>
              </div>
            </div>
          </section>

          {/* Address & Notes */}
          <section className="mt-8 md:mt-10">
            {sectionTitle(<StickyNote size={15} />, t('customers.address_notes', 'Address & Notes'))}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 md:gap-6">
              {addressField}
              <div className="group md:col-span-2">
                <label className={labelClass}>{t('customers.notes_optional', 'Notes (Optional)')}</label>
                <div className="relative">
                  <StickyNote className="absolute left-4 top-4 text-slate-500" size={16} />
                  <textarea
                    placeholder="Preferences, remarks..."
                    className={`${smallInputClass} min-h-[100px]`}
                    rows={2}
                    value={formData.notes || ''}
                    onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                  />
                </div>
              </div>
            </div>
          </section>
        </div>
      ) : (
        <>
          <div className="flex items-center gap-3 mb-2">
            <div className="p-2 bg-slate-900 dark:bg-white text-white rounded-xl">
              <Sparkles size={18} />
            </div>
            <p className="text-[10px] font-semibold text-slate-600 uppercase tracking-wider">{t('customers.profile_details') || 'Customer Profile Details'}</p>
          </div>
          <div className="space-y-4">
            {coreFields}
            {addressField}
          </div>
        </>
      )}

      {variant === 'page' ? (
        <div className="bg-slate-50/80 dark:bg-slate-900/60 border-t border-slate-200 dark:border-slate-700 px-4 md:px-8 py-4 flex flex-col-reverse sm:flex-row sm:justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            className="px-6 py-3 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 rounded-xl font-semibold text-xs uppercase tracking-wider hover:bg-white dark:hover:bg-slate-800"
          >
            {t('common.cancel')}
          </button>
          {!customer && (
            <button
              type="button"
              onClick={(e) => handleSubmit(e, true)}
              className="px-6 py-3 border border-slate-900 dark:border-indigo-500 text-slate-900 dark:text-indigo-300 rounded-xl font-semibold text-xs uppercase tracking-wider hover:bg-slate-100 dark:hover:bg-indigo-900/20 flex items-center justify-center gap-2"
            >
              <Plus size={16} />
              {t('customers.save_and_add', 'Save & Add Another')}
            </button>
          )}
          <button
            type="submit"
            className="px-6 py-3 bg-slate-900 dark:bg-indigo-600 hover:bg-black dark:hover:bg-indigo-500 text-white rounded-xl font-semibold text-xs uppercase tracking-wider flex items-center justify-center gap-2"
          >
            <Save size={18} />
            {customer ? t('common.update') : t('common.save')}
          </button>
        </div>
      ) : (
        <div className="flex gap-3 pt-4">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 px-6 py-4 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 rounded-2xl font-semibold text-[10px] uppercase tracking-wider hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            {t('common.cancel')}
          </button>
          <button
            type="submit"
            className="flex-1 bg-slate-800 dark:bg-slate-700 text-white px-6 py-4 rounded-2xl font-semibold text-[10px] uppercase tracking-wider flex items-center justify-center gap-3"
          >
            <Save size={18} />
            {customer ? t('common.update') : t('common.save')}
          </button>
        </div>
      )}
    </form>
  );

  if (variant === 'page') {
    const tier = TIERS.find((x) => x.value === (customer?.vipTier || 'standard')) || TIERS[0];
    const stats = customer ? [
      { label: t('customers.total_spent'), value: formatCurrency(customer.totalSpent || 0), icon: TrendingUp, tone: 'indigo' },
      { label: t('customers.current_balance'), value: formatCurrency(customer.balance || 0), icon: Wallet, tone: (customer.balance || 0) > 0 ? 'rose' : 'emerald' },
      { label: t('customers.loyalty_points', 'Loyalty Points'), value: String(customer.loyaltyPoints || 0), icon: Sparkles, tone: 'amber' },
      { label: t('customers.credit_limit', 'Credit Limit'), value: formatCurrency(customer.creditLimit || 0), icon: CreditCard, tone: 'slate' }
    ] : [];

    return (
      <div className="space-y-4 md:space-y-6 pb-20 md:pb-6">
        {/* Header Bar */}
        <div className="bg-white dark:bg-slate-800 p-4 md:p-6 rounded-xl md:rounded-2xl border border-white/50 dark:border-slate-700/30 flex flex-wrap items-center gap-4">
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.back', 'Back')}
            className="p-2.5 md:p-3 rounded-xl bg-slate-100 dark:bg-slate-700/60 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors shrink-0"
          >
            <ArrowLeft size={20} />
          </button>
          <div className="min-w-0">
            <h1 className="text-lg md:text-2xl font-semibold text-slate-900 dark:text-white uppercase tracking-tight truncate">
              {title}
            </h1>
            <p className="text-[10px] md:text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider mt-1 flex items-center gap-1.5">
              <Crown size={12} className={clsx(tier.tone, 'text-white rounded p-0.5')} />
              {t(tier.labelKey, tier.fallback)} · {t('customers.profile_details') || 'Profile Details'}
            </p>
          </div>
          {customer && (
            <div className="flex flex-wrap items-center gap-2 ml-auto w-full sm:w-auto">
              {headerExtra}
              {onHistory && (
                <button
                  type="button"
                  onClick={onHistory}
                  className="flex-1 sm:flex-initial px-4 py-2.5 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 rounded-xl font-semibold text-xs uppercase tracking-wider hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-center gap-2"
                >
                  <History size={15} /> {t('customers.history')}
                </button>
              )}
              {onPayment && (customer.balance || 0) > 0 && (
                <button
                  type="button"
                  onClick={onPayment}
                  className="flex-1 sm:flex-initial px-4 py-2.5 bg-emerald-500 hover:bg-emerald-600 text-white rounded-xl font-semibold text-xs uppercase tracking-wider flex items-center justify-center gap-2"
                >
                  <Wallet size={15} /> {t('customers.pay')}
                </button>
              )}
            </div>
          )}
        </div>

        {/* Summary Stats (edit only) */}
        {customer && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4">
            {stats.map((stat, i) => (
              <div
                key={i}
                className="bg-white dark:bg-slate-800 p-4 md:p-5 rounded-xl md:rounded-2xl border border-white/50 dark:border-slate-700/30 flex items-center gap-3 md:gap-4"
              >
                <div className={clsx(
                  'p-2.5 md:p-3 rounded-xl shrink-0 text-white',
                  stat.tone === 'slate' ? 'bg-slate-900 dark:bg-slate-700' :
                  stat.tone === 'rose' ? 'bg-rose-500' :
                  stat.tone === 'emerald' ? 'bg-emerald-500' :
                  stat.tone === 'amber' ? 'bg-amber-500' :
                  'bg-indigo-500'
                )}>
                  <stat.icon size={18} />
                </div>
                <div className="min-w-0">
                  <p className="text-[9px] md:text-[10px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1 truncate">{stat.label}</p>
                  <p className="text-sm md:text-lg font-semibold text-slate-900 dark:text-white tracking-tight truncate">{stat.value}</p>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Form Card */}
        <div className="bg-white dark:bg-slate-800 rounded-xl md:rounded-2xl border border-slate-200/60 dark:border-slate-700/30 shadow-sm overflow-hidden">
          {form}
        </div>
      </div>
    );
  }

  return (
    <Modal
      isOpen={true}
      onClose={onClose}
      title={title}
      maxWidth="md"
    >
      {form}
    </Modal>
  );
};

export default CustomerForm;
