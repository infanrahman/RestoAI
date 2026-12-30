import React from 'react';
import Modal from './Modal';
import { type Invoice } from '../../services/db';
import { useTranslation } from 'react-i18next';
import { useSettings } from '../../contexts/SettingsContext';
import { useNavigate } from 'react-router-dom';
import { CreditCard, Printer } from 'lucide-react';
import { generateInvoicePDF } from '../../services/invoiceGenerator';
import { requestDeviceInvoicePcPrint } from '../../services/deviceOrderService';
import { SyncEngine } from '../../services/syncEngine';
import { useNotification } from '../../contexts/NotificationContext';

interface InvoiceDetailsModalProps {
 invoice: Invoice | null;
 isOpen: boolean;
 onClose: () => void;
}

interface BusinessDetails {
 name: string;
 address: string;
 phone: string;
 email: string;
 logoUrl?: string; // Base64
 gstin?: string; // Added gstin
 vatNo?: string;
 taxName?: string;
 crNo?: string;
 pincode?: string;
 country?: string;
 taxRate?: number;
}

const InvoiceDetailsModal: React.FC<InvoiceDetailsModalProps> = ({ invoice, isOpen, onClose }) => {
 const { t } = useTranslation();
 const navigate = useNavigate();
 const { formatCurrency, formatDate } = useSettings();
 const { addToast } = useNotification();
 let business: BusinessDetails | null = null;
 const savedBusiness = localStorage.getItem('businessDetails') || localStorage.getItem('businessProfile');
 if (savedBusiness) {
 try {
 business = JSON.parse(savedBusiness);
 } catch {
 // Ignore malformed JSON
 }
 }

 if (!invoice) return null;

 // Logic for tax columns - match invoiceGenerator
 const showVatColumn = (invoice.taxAmount || 0) > 0;

 const handlePrint = () => {
 if (!window.electron && invoice.id) {
 // Phone/tablet has no printer: ask the PC to print this invoice after sync.
 requestDeviceInvoicePcPrint(invoice.id, { receipt: true })
 .then(() => SyncEngine.syncNow())
 .catch(console.error);
 addToast(`Receipt #${invoice.invoiceNumber} will print on the PC.`, 'info');
 return;
 }
 const details = business || { name: 'My Shop', address: '', phone: '', email: '' };
 generateInvoicePDF(invoice, details).catch(console.error);
 };

 return (
 <Modal
 isOpen={isOpen}
 onClose={onClose}
 title={t('transactions.invoice_details')}
 maxWidth="4xl"
 >
 <div className="p-8 bg-white dark:bg-slate-900 text-slate-900 dark:text-white ltr" style={{ fontFamily: 'Segoe UI, sans-serif' }}>

 {/* 1. Header Section */}
 <div className="flex justify-between items-start mb-8 border-b-2 border-slate-100 dark:border-slate-800 pb-6">
 {/* Logo Area */}
 <div className="w-1/3">
 {business?.logoUrl ? (
 <img src={business.logoUrl} alt="Logo" className="max-h-24 max-w-full object-contain" />
 ) : (
 <h1 className="text-2xl font-bold text-slate-900 dark:text-white">{business?.name || 'My Shop'}</h1>
 )}
 </div>

 {/* Company Details */}
 <div className="w-1/3 text-right text-sm space-y-1">
 {business?.logoUrl && <h2 className="text-xl font-bold text-slate-900 dark:text-white mb-2">{business.name}</h2>}
 <p className="text-slate-600 dark:text-slate-300">{business?.address} {business?.pincode ? `- ${business.pincode}` : ''}</p>
 {business?.phone && <p className="text-slate-600 dark:text-slate-300">{t('settings.profile.phone')}: <span dir="ltr">{business.phone}</span></p>}
 {business?.email && <p className="text-slate-600 dark:text-slate-300">{t('settings.profile.email')}: {business.email}</p>}
 {(() => {
 const vn = (business?.vatNo || (business as any)?.gstin || '').trim();
 return vn ? (
 <p className="text-slate-600 dark:text-slate-300 font-semibold">
 {t('settings.profile.tax_reg_no')}: {vn}
 </p>
 ) : null;
 })()}
 </div>
 </div>

 {/* 2. Meta Grid (Invoice Info & Customer Info) */}
 <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-8">
 {/* Invoice Info */}
 <div className="border border-slate-200 dark:border-slate-700 rounded-lg p-4 bg-slate-50 dark:bg-slate-800">
 <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-3 border-b border-slate-200 dark:border-slate-700 pb-2">
 {t('transactions.invoice_details')}
 </h3>
 <div className="space-y-2 text-sm">
 <div className="flex justify-between">
 <span className="text-slate-600 dark:text-slate-400">{t('common.order_no')}</span>
 <span className="font-bold">{invoice.invoiceNumber}</span>
 </div>
 <div className="flex justify-between">
 <span className="text-slate-600 dark:text-slate-400">{t('common.date')}</span>
 <span>{formatDate(invoice.createdAt)}</span>
 </div>
 {invoice.dueDate && (
 <div className="flex justify-between">
 <span className="text-slate-600 dark:text-slate-400">{t('pos.due_date')}</span>
 <span>{formatDate(invoice.dueDate)}</span>
 </div>
 )}
 <div className="flex justify-between">
 <span className="text-slate-600 dark:text-slate-400">{t('common.status')}</span>
 <span className={`uppercase font-bold text-xs px-2 py-0.5 rounded ${invoice.paymentStatus === 'paid' ? 'bg-green-100 text-green-700' :
 invoice.paymentStatus === 'overdue' ? 'bg-red-100 text-red-700' : 'bg-orange-100 text-orange-700'
 }`}>
 {String(t(`common.${invoice.paymentStatus}`, { defaultValue: String(invoice.paymentStatus) }))}
 </span>
 </div>
 {invoice.paymentMode && (
 <div className="flex justify-between">
 <span className="text-slate-600 dark:text-slate-400">{t('payment.payment_mode')}</span>
 <span className="capitalize">{String(t(`payment.${invoice.paymentMode}`, { defaultValue: String(invoice.paymentMode) }))}</span>
 </div>
 )}
 {invoice.tableNumber && (
 <div className="flex justify-between">
 <span className="text-slate-600 dark:text-slate-400">{t('pos.table_order', { defaultValue: 'Table' })}</span>
 <span className="font-bold">{invoice.tableNumber}</span>
 </div>
 )}
 {invoice.tableZone && (
 <div className="flex justify-between">
 <span className="text-slate-600 dark:text-slate-400">Zone</span>
 <span className="font-bold">{invoice.tableZone}</span>
 </div>
 )}
 {invoice.orderSource === 'device' && (
 <div className="flex justify-between">
 <span className="text-slate-600 dark:text-slate-400">Order Taken From</span>
 <span className="font-bold">Waiter Device</span>
 </div>
 )}
 {invoice.deviceName && (
 <div className="flex justify-between">
 <span className="text-slate-600 dark:text-slate-400">Device</span>
 <span className="font-bold">{invoice.deviceName}</span>
 </div>
 )}
 {invoice.deviceId && (
 <div className="flex justify-between">
 <span className="text-slate-600 dark:text-slate-400">Device ID</span>
 <span className="font-mono text-xs break-all text-right">{invoice.deviceId}</span>
 </div>
 )}
 {invoice.originalInvoiceNumber && (
 <div className="flex justify-between">
 <span className="text-slate-600 dark:text-slate-400">{t('sales.original_invoice', { defaultValue: 'Original Invoice' })}</span>
 <span className="font-bold">{invoice.originalInvoiceNumber}</span>
 </div>
 )}
 {invoice.tokenNumber && (
 <div className="mt-4 text-center">
 <div className="text-[10px] uppercase font-bold text-slate-600 dark:text-slate-400">{t('pos.token_number')}</div>
 <div className="text-3xl font-semibold text-slate-900 dark:text-white">#{invoice.tokenNumber}</div>
 </div>
 )}
 </div>
 </div>

 {/* Customer Info */}
 <div className="border border-slate-200 dark:border-slate-700 rounded-lg p-4 bg-slate-50 dark:bg-slate-800">
 <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-3 border-b border-slate-200 dark:border-slate-700 pb-2">
 {t('transactions.customer')}
 </h3>
 <div className="space-y-2 text-sm">
 <div className="flex justify-between">
 <span className="text-slate-600 dark:text-slate-400">{t('customers.name')}</span>
 <span className="font-bold">{invoice.customerName}</span>
 </div>
 {(invoice.customerPhone || invoice.customerContact) && (
 <div className="flex justify-between">
 <span className="text-slate-600 dark:text-slate-400">{t('customers.phone')}</span>
 <span dir="ltr">{invoice.customerPhone || invoice.customerContact}</span>
 </div>
 )}
 {invoice.customerVatNumber && (
 <div className="flex justify-between">
 <span className="text-slate-600 dark:text-slate-400">{t('customers.tax_number')}</span>
 <span>{invoice.customerVatNumber}</span>
 </div>
 )}
 {invoice.customerAddress && (
 <div className="flex justify-between gap-4">
 <span className="text-slate-600 dark:text-slate-400 shrink-0">{t('customers.address')}</span>
 <span className="text-right">{invoice.customerAddress}</span>
 </div>
 )}
 </div>
 </div>
 </div>

 {/* 3. Items Table */}
 <div className="border border-slate-200 dark:border-slate-700 rounded-lg overflow-hidden mb-8">
 <table className="w-full text-sm">
 <thead className="bg-slate-100 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300">
 <tr>
 <th className="p-3 font-bold text-left">{t('common.item')}</th>
 <th className="p-3 font-bold text-center">{t('common.qty')}</th>
 <th className="p-3 font-bold text-right">{t('common.price')}</th>
 {showVatColumn && <th className="p-3 font-bold text-right">{t('pos.tax')}%</th>}
 <th className="p-3 font-bold text-right">{t('common.total')}</th>
 </tr>
 </thead>
 <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
 {invoice.items.map((item, idx) => {
 const nominalTotal = item.price * item.quantity;
 const rate = item.taxRate || business?.taxRate || 0;
 let itemTax = 0;
 let itemTotal = nominalTotal;

 if (item.taxType === 'inclusive') {
 const base = nominalTotal / (1 + rate / 100);
 itemTax = nominalTotal - base;
 } else if (showVatColumn) {
 itemTax = nominalTotal * (rate / 100);
 itemTotal += itemTax;
 }

 return (
 <tr key={idx} className="hover:bg-slate-50 dark:hover:bg-slate-800">
 <td className="p-3 text-left">
 <div className="font-medium text-slate-800 dark:text-white">{item.name}</div>
 {(item.nameAr || item.arabicName) && <div className="text-xs text-slate-500 dark:text-slate-400">{item.nameAr || item.arabicName}</div>}
 </td>
 <td className="p-3 text-center">{item.quantity}</td>
 <td className="p-3 text-right">{formatCurrency(item.price)}</td>
 {showVatColumn && (
 <td className="p-3 text-slate-600 dark:text-slate-400 text-right">
 <div className="flex flex-col items-end">
 <span>{rate}%</span>
 </div>
 </td>
 )}
 <td className="p-3 font-bold text-slate-800 dark:text-white text-right">
 {formatCurrency(itemTotal)}
 </td>
 </tr>
 );
 })}
 </tbody>
 </table>
 </div>

 {/* Notes & Totals */}
 <div className="flex flex-col md:flex-row justify-between gap-6">
 <div className="w-full md:w-1/2">
 {invoice.notes && (
 <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm">
 <div className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">{t('sales.notes')}</div>
 <p className="text-slate-700 dark:text-slate-300 whitespace-pre-wrap">{invoice.notes}</p>
 </div>
 )}
 </div>

 {/* 4. Footer Totals */}
 <div className="w-full md:w-1/2 lg:w-1/3 ml-auto">
 <div className="space-y-3 text-sm">
 <div className="flex justify-between text-slate-700 dark:text-slate-300 border-b border-slate-100 dark:border-slate-800 pb-2">
 <span>{t('pos.subtotal')}</span>
 <span>{formatCurrency(invoice.subTotal)}</span>
 </div>

 {showVatColumn && (
 <div className="flex justify-between text-slate-700 dark:text-slate-300 border-b border-slate-100 dark:border-slate-800 pb-2">
 <span>{t('pos.tax')} ({t('common.vat')})</span>
 <span>{formatCurrency(invoice.taxAmount)}</span>
 </div>
 )}

 {invoice.discountAmount > 0 && (
 <div className="flex justify-between text-green-600 border-b border-slate-100 dark:border-slate-800 pb-2">
 <span>{t('pos.discount')}</span>
 <span>-{formatCurrency(invoice.discountAmount)}</span>
 </div>
 )}

 <div className="flex justify-between font-bold text-lg text-slate-900 dark:text-white border-y-2 border-slate-900 dark:border-slate-200 py-3 my-2">
 <span>{t('pos.total')}</span>
 <span>{formatCurrency(invoice.grandTotal)}</span>
 </div>

 {invoice.paidAmount !== undefined && (
 <div className="flex justify-between text-slate-600 dark:text-slate-300 pt-1">
 <span>{t('pos.paid_amount')}</span>
 <span>{formatCurrency(invoice.paidAmount)}</span>
 </div>
 )}

 {(invoice.remainingAmount || 0) > 0.01 && (
 <div className="flex justify-between text-red-600 font-bold pt-1">
 <span>{t('pos.balance_due')}</span>
 <span>{formatCurrency(invoice.remainingAmount)}</span>
 </div>
 )}
 </div>
 </div>
 </div>

 {/* Footer Buttons */}
 <div className="flex justify-end gap-3 pt-8 mt-8 border-t border-slate-100 dark:border-slate-800 no-print">
 <button
 type="button"
 onClick={onClose}
 className="px-6 py-2 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-white rounded-lg font-medium"
 >
 {t('common.close')}
 </button>
 <button
 type="button"
 onClick={handlePrint}
 className="px-6 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg font-medium flex items-center gap-2"
 >
 <Printer size={18} />
 {t('common.print')}
 </button>
 {invoice.paymentStatus !== 'paid' && invoice.type !== 'return' && (
 <button
 type="button"
 onClick={() => {
 onClose();
 navigate('/pos', { state: { editInvoice: invoice, hidePayLater: true } });
 }}
 className="px-6 py-2 bg-slate-900 dark:bg-white hover:bg-slate-800 dark:hover:bg-slate-100 text-white dark:text-slate-900 rounded-lg font-bold flex items-center gap-2"
 >
 <CreditCard size={18} />
 {t('pos.pay_and_edit', 'Pay & Edit in POS')}
 </button>
 )}
 </div>
 </div>
 </Modal>
 );
};

export default InvoiceDetailsModal;
