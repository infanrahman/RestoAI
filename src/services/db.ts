import Dexie, { type Table } from 'dexie';
import { v4 as uuidv4 } from 'uuid';

// Helper to get current branch ID (Placeholder until Phase 4)
export const getCurrentBranchId = () => {
  const defaultId = '00000000-0000-0000-0000-000000000000';
  if (typeof localStorage === 'undefined') return defaultId;
  const saved = localStorage.getItem('currentBranchId');
  if (saved) return saved;
  // Default/Master Branch ID - for single store setup
  localStorage.setItem('currentBranchId', defaultId);
  return defaultId;
};

// Helper to create record metadata
export const createRecordMetadata = () => ({
 id: uuidv4(),
 branchId: getCurrentBranchId(),
 updatedAt: new Date()
});

// Helper to update record metadata
export const updateRecordMetadata = () => ({
 updatedAt: new Date()
});

// Helper for soft deletion (local-only)
export const softDeleteMetadata = () => ({
 deletedAt: new Date(),
 updatedAt: new Date()
});

// Helper to mark a record as updated
export const markUpdated = () => ({
 updatedAt: new Date()
});

// Base interface for all entities
export interface SyncEntity {
 id: string; // UUID v4
 branchId: string;
 updatedAt: Date;
 deletedAt?: Date;
}

// Item Interface
export interface Item extends SyncEntity {
 name: string;
 isFavorite?: boolean; // Pinned in POS favourites (used by ItemCard/CompactItemCard)
 arabicName?: string;
 barcode: string;
 salePrice: number;
 purchasePrice: number;
 taxType: 'inclusive' | 'exclusive';
 taxRate: number;
 taxExempt?: boolean;
 zatcaTaxCategory?: 'S' | 'Z' | 'E' | 'O';
 zatcaExemptionCode?: string;
 zatcaExemptionReason?: string;
 stock: number;
 minStock: number;
 location?: string;
 unit?: string; // e.g. 'pcs', 'kg', 'box', 'g', 'ml', 'L'
 image?: string; // Base64 encoded image for cafe mode
 supplierId?: string; // Link to specific supplier (UUID)
 categoryId?: string; // Link to specific category (Market Mode) (UUID)
 itemCode?: string; // Scale PLU / Item Code
 trackSerial?: boolean; // New: IMEI/Serial tracking for electronics
 variants?: { name: string; price: number }[];
 modifiers?: { name: string; price: number }[];
 // ERP Extensions: Item classification, kitchen station routing & BOM
 itemType?: 'standard' | 'recipe_dish' | 'raw_ingredient';
 kitchenStation?: 'kitchen' | 'barista' | 'grill' | 'bakery' | 'general';
 sendToKitchen?: boolean; // false = direct bill, skip kitchen (KOT/KDS/printer); undefined = use category setting
 prepTimeMinutes?: number;
 recipeId?: string;
}

// Category Interface (Market Mode)
export interface Category extends SyncEntity {
 name: string;
 description?: string;
 color?: string; // Hex color code for UI
 icon?: string; // Icon identifier for UI
 sendToKitchen?: boolean; // false = items of this category go direct to billing (no kitchen)
 createdAt: Date;
}

// Customer Payment Interface
export interface CustomerPayment extends SyncEntity {
 customerId: string; // UUID
 amount: number; // Amount paid by customer
 date: Date;
 paymentMode: 'cash' | 'card' | 'upi' | 'bank_transfer';
 reference?: string;
 note?: string;
}

export interface Invoice extends SyncEntity {
 invoiceNumber: string;
 tokenNumber?: string; // Token number for cafe mode orders
 customerName: string;
 customerId?: string; // UUID
 customerPhone?: string; // Standardized phone field
 customerContact?: string; // Legacy/Fallback
 customerVatNumber?: string;
 customerAddress?: string;
 customerCrNumber?: string;
 customerPartyIdScheme?: 'CRN' | '700' | 'MOM' | 'MLS' | 'SAG' | 'NAT' | 'GCC' | 'OTH';
 customerBuildingNumber?: string;
 customerStreetName?: string;
 customerDistrict?: string;
 customerCity?: string;
 customerPostalCode?: string;
 items: InvoiceItem[];
 subTotal: number;
 taxAmount: number;
 discountAmount: number;
 allowanceTotalAmount?: number; // Document-level allowance (BT-107)
 chargeTotalAmount?: number; // Document-level charge (BT-108)
 grandTotal: number;
 netAmount?: number; // Optional stored pre-tax net amount
 paidAmount: number; // New: Amount paid at checkout
 remainingAmount: number; // New: Balance remaining
 paymentMode: 'cash' | 'card' | 'upi' | 'credit' | 'split' | 'pay_later' | 'room_folio'; // Added split, pay_later & room_folio
 splitCashAmount?: number; // Cash portion when paymentMode === 'split'
 splitCardAmount?: number; // Card portion when paymentMode === 'split'
 paymentStatus: 'paid' | 'pending' | 'partial' | 'overdue'; // Added partial
 dueDate?: Date;
 taxRate?: number;
 taxType?: 'inclusive' | 'exclusive'; // Added taxType
 type?: 'invoice' | 'order' | 'return' | 'debit_note' | 'prepayment'; // Default to 'invoice'
 originalInvoiceNumber?: string; // Referenced original invoice number for returns / credit notes (BT-25 / BR-KSA-56)
 orderType?: 'dine_in' | 'parcel' | 'pickup' | 'delivery' | 'room_service'; // Added for cafe & hotel mode
 orderSource?: 'device' | 'pc'; // Waiter tablet / phone order
 heldBillId?: string; // Linked held bill for orders taken on a device
 tableZone?: string; // Dining zone (e.g. "Outdoor Patio")
 deviceId?: string; // Sync device ID that took the order
 deviceName?: string; // Device name shown on the PC
 status?: 'draft' | 'pending' | 'paid' | 'overdue' | 'cancelled' | 'partial' | 'completed';
 notes?: string;
 createdAt: Date;
 zatcaUuid?: string; // Persistent UUID v4 for XML <cbc:UUID> and ZATCA reporting
 zatcaIcv?: number; // Persisted ICV counter assigned to this invoice
 zatcaPih?: string; // Persisted PIH hash used when signing this invoice
 zatcaStatus?: 'REPORTED' | 'CLEARED' | 'ERROR' | 'PENDING'; // ZATCA Reporting / Clearance Status
 zatcaSubtype?: 'simplified' | 'standard'; // 'simplified' (0200000 B2C) | 'standard' (0100000 B2B)
 zatcaReason?: string; // BR-KSA-17 InstructionNote for 381 Credit Note / 383 Debit Note
 zatcaWarnings?: string; // JSON string of ZATCA warningMessages if any
 zatcaHash?: string; // New: XML Hash
 zatcaXml?: string; // New: Raw XML for offline queueing
 zatcaError?: string; // New: Detailed error message
 shiftId?: string; // New: Link to drawer session
 cashierId?: string;
 cashierName?: string;
 tableNumber?: string; // Dine-In table identifier (e.g. "Table 3")
 roomId?: string; // Hotel PMS Room ID when charged to room
 roomNumber?: string; // Hotel PMS Room Number (e.g. "101")
 folioId?: string; // Hotel PMS Folio ID
 waiterName?: string; // Assigned waiter/staff
 costCenter?: 'cafe' | 'hotel' | 'general';
 // Phone/tablet checkout: the invoice is saved on the device and the PC prints it after sync.
 createdOnDevice?: boolean; // Invoice was created by a phone/tablet
 numberAssignedByPc?: boolean; // PC gave the official invoice number and token
 printRequestedAt?: Date; // Device asked the PC to print the receipt
 printedOnPcAt?: Date; // PC printed the receipt for this request
 kitchenPrintItems?: InvoiceItem[]; // Items the device asks the PC to print on a kitchen ticket
 kitchenPrintRequestedAt?: Date; // Device asked the PC to print a kitchen ticket
 kitchenPrintedOnPcAt?: Date; // PC printed the kitchen ticket for this request
}

export interface InvoiceItem {
 itemId: string; // UUID
 name: string;
 nameAr?: string; // Legacy Arabic Name
 arabicName?: string; // New Arabic Name
 quantity: number;
 price: number;
 total: number;
 unit?: string;
 taxType?: 'inclusive' | 'exclusive';
 taxRate?: number;
 taxExempt?: boolean;
 zatcaTaxCategory?: 'S' | 'Z' | 'E' | 'O';
 zatcaExemptionCode?: string;
 zatcaExemptionReason?: string;
 taxAmount?: number; // Added for line-level tracking
 discountAmount?: number; // Prorated discount from global, or explicit line discount
 chargeAmount?: number; // Optional line-level charge (BT-141)
 unitPriceTaxable?: number; // Base unit price before tax (BT-146)
 netAmount?: number; // Gross total - discountAmount
 purchasePrice?: number; // Added for historical profit tracking
 serialNumber?: string; // New: IMEI/Serial Number tracked for this specific item
 trackSerial?: boolean; // New: internal flag to require serial prompt
 selectedVariant?: string;
 selectedModifiers?: string[];
 itemNote?: string;
 image?: string;
 kitchenStation?: 'kitchen' | 'barista' | 'grill' | 'bakery' | 'general';
 sendToKitchen?: boolean; // false = direct bill line, do not send to kitchen
}

export interface QuickPayLineItem {
 id: string;
 name: string;
 quantity: number;
 unitPrice: number;
 taxType: 'inclusive' | 'exclusive';
 taxRate: number;
 taxCategory: 'S' | 'Z' | 'E' | 'O';
 taxExemptionCode?: string;
 taxExemptionReason?: string;
 netAmount: number;
 taxAmount: number;
 total: number;
}

export interface QuickPaySubmissionAttempt {
 timestamp: string;
 action: 'report' | 'clear';
 status: 'REPORTED' | 'CLEARED' | 'ERROR' | 'PENDING' | 'SKIPPED';
 message?: string;
}

export interface QuickPaySale extends SyncEntity {
 invoiceNumber: string; // QP-YYYYMMDD-NNNN (issued), QPCN-YYYYMMDD-NNNN (credit note), QPDRF-... (draft)
 documentType?: 'invoice' | 'credit_note'; // Default 'invoice'
 customerName: string;
 customerPhone?: string;
 customerVatNumber?: string;
 items: QuickPayLineItem[];
 subTotal: number; // Net sales excl. VAT
 taxAmount: number; // Output VAT
 grandTotal: number; // Gross total incl. VAT
 paymentMode: 'cash' | 'card' | 'upi';
 status: 'draft' | 'issued' | 'credited' | 'completed' | 'voided';
 issuedAt?: Date; // Immutable issuance timestamp (once set, record can NEVER be deleted or edited)
 originalSaleId?: string; // For 381 Credit Notes
 originalInvoiceNumber?: string; // BT-25 BillingReference for 381 Credit Notes
 creditReason?: string; // BR-KSA-17 InstructionNote for 381 Credit Notes
 notes?: string;
 cashierId?: string;
 cashierName?: string;
 deviceId?: string; // Originating device ID for multi-device sync audit
 createdAt: Date;
 // Statutory ZATCA Phase 1 & Phase 2 tracking
 isTaxable: boolean;
 zatcaUuid: string;
 zatcaSubtype?: 'simplified' | 'standard';
 zatcaIcv?: number;
 zatcaPih?: string;
 zatcaHash?: string;
 zatcaXml?: string;
 zatcaWarnings?: string;
 zatcaStatus: 'PENDING' | 'REPORTED' | 'CLEARED' | 'ERROR' | 'NOT_APPLICABLE';
 zatcaQrBase64?: string;
 zatcaError?: string;
 submissionHistory?: QuickPaySubmissionAttempt[];
 // Audit metadata on eligible draft soft-delete
 deletedBy?: string;
 deleteReason?: string;
}

export interface Expense extends SyncEntity {
 description: string;
 amount: number;
 category: string;
 date: Date;
 notes?: string; // New
 receipt?: string; // New (Base64 or URL)
 costCenter?: 'cafe' | 'hotel' | 'general';
}

export interface PurchaseItem {
  itemId: string; // UUID
  name: string;
  quantity: number;
  cost: number;
  unit?: string;
  taxRate?: number;
  taxType?: 'inclusive' | 'exclusive';
  subtotalBeforeTax?: number;
  taxAmount?: number;
  total?: number;
}

export interface Purchase extends SyncEntity {
 orderNumber: string;
 supplierName: string;
 items: PurchaseItem[];
 subTotal?: number;
 taxAmount?: number;
 totalAmount: number;
 date: Date;
 dueDate?: Date;
 paymentType?: 'cash' | 'card' | 'upi' | 'credit';
 paidAmount?: number;
 notes?: string;
 type?: 'bill' | 'order' | 'return'; // New Field
 status?: 'pending' | 'completed' | 'cancelled'; // New Field
 relatedOrderId?: string; // UUID
 supplierId?: string; // UUID
 costCenter?: 'cafe' | 'hotel' | 'general';
}

export interface User extends SyncEntity {
 username: string;
 password?: string;
 salt?: string; // For PBKDF2
 isHashed?: boolean; // Flag for migration
 iterations?: number; // PBKDF2 iterations count
 role: 'admin' | 'shopkeeper';
 name: string;
 permissions?: string[]; 
 forcePasswordChange?: boolean; // For default admin hardening
}

export interface Notification extends SyncEntity {
 title: string;
 message: string;
 type: 'info' | 'warning' | 'alert' | 'success' | 'error';
 date: Date;
 read: boolean;
 referenceId?: string; // UUID
 referenceType?: 'invoice' | 'stock' | 'payment' | 'kot' | 'hotel';
}

export interface Customer extends SyncEntity {
 name: string;
 phone: string;
 email?: string;
 address?: string;
 vatNumber?: string;
 crNumber?: string;
 partyIdScheme?: 'CRN' | '700' | 'MOM' | 'MLS' | 'SAG' | 'NAT' | 'GCC' | 'OTH';
 buildingNumber?: string;
 streetName?: string;
 plotIdentification?: string;
 district?: string;
 city?: string;
 postalCode?: string;
 countryCode?: string;
 totalSpent: number;
 balance: number; // New: Outstanding Credit Balance
 creditLimit?: number; // Added credit limit
 loyaltyPoints?: number; // Added for POS loyalty program
 nationalIdOrPassport?: string;
   nationality?: string;
  vipTier?: 'standard' | 'silver' | 'gold' | 'platinum';
  notes?: string;
}

export interface Supplier extends SyncEntity {
 name: string;
 phone: string;
 email?: string;
 location?: string;
 taxNumber?: string;
 balance: number; // Amount we owe them
}

export interface ActivityLog extends SyncEntity {
 userId: string; // UUID
 username: string;
 action: string;
 details?: string;
 timestamp: Date;
}

export interface CashParty extends SyncEntity {
 name: string;
 phone: string;
 openingBalance: number; // Positive = You will get (Receivable), Negative = You will give (Payable)
 type: 'customer' | 'supplier' | 'other';
 createdAt: Date;
}

export interface CashEntry extends SyncEntity {
 type: 'in' | 'out';
 amount: number;
 date: Date;
 category: string;
 description: string; // Notes
 paymentMode: 'cash'; // Fixed for Cash Book
 partyId?: string; // UUID
}

// Purchase Payment Interface
export interface PurchasePayment extends SyncEntity {
 purchaseId?: string; // UUID
 supplierId: string; // UUID
 amount: number;
 date: Date;
 paymentMode: 'cash' | 'card' | 'upi' | 'bank_transfer';
 reference?: string;
 note?: string;
}

// Spreadsheet Interface
export interface SpreadsheetData extends SyncEntity {
 name: string;
 description?: string;
 data: any[][];
 headers: string[];
 styles: Record<string, any>;
 colWidths: Record<number, number>;
 rowHeights: Record<number, number>;
 createdAt: Date;
}


// Shift Management Interface
export interface Shift extends SyncEntity {
 userId: string;
 username: string;
 openTime: Date;
 closeTime?: Date;
 openingFloat: number; // Starting cash
 actualCash?: number; // Reported cash at end
 expectedCash?: number; // Calculated (float + cash sales + cash entries)
 totalCashSales: number;
 totalCardSales: number;
 totalUpiSales: number;
 totalCreditSales: number;
 status: 'open' | 'closed';
 notes?: string;
}



// Weighing Scale Interface
export interface Scale extends SyncEntity {
 name: string;
 ipAddress: string;
 port: number;
 model: string; // e.g., 'Rongta', 'CAS', 'Dibal', 'Generic'
 status: 'online' | 'offline' | 'unknown';
 lastSync?: Date;
 createdAt: Date;
}

export interface ScaleSyncLog extends SyncEntity {
 scaleIp: string;
 action: string;
 pluNo?: string;
 status: 'success' | 'failed';
 response?: string;
 createdAt: Date;
}

// Branch Interface
export interface Branch extends SyncEntity {
 name: string;
 location: string; // Address
 phone: string;
 email?: string;
 gstin?: string; // Tax Registration No
 vatNo?: string; // Legacy/Additional VAT No
 crNo?: string; // Commercial Registration No
 partyIdScheme?: 'CRN' | '700' | 'MOM' | 'MLS' | 'SAG' | 'NAT' | 'GCC' | 'OTH';
 vatGroupMemberTin?: string;
 buildingNumber?: string;
 district?: string;
 city?: string;
 logoUrl?: string;
 country?: string;
 taxName?: string;
 taxRate?: number;
 pincode?: string;
 terms?: string;
 isMaster: boolean; // Only one master branch usually
 status: 'active' | 'inactive';
 // ZATCA Chaining (Phase 2)
 lastInvoiceHash?: string; // PIH
 invoiceCounter?: number; // ICV
 primaryTitle?: string;
 secondaryTitle?: string;
}

export interface HeldBill extends SyncEntity {
 name: string;
 cartItems: InvoiceItem[];
 customerId: string | null;
 orderType: 'dine_in' | 'parcel' | 'pickup' | 'delivery' | 'room_service';
 kitchenNote?: string;
 createdAt: Date;
 // Order Taking Mode fields
 tableName?: string;    // e.g. "Table 3"
 tableCapacity?: number; // Number of seats at this table
 tableZone?: string;     // e.g. "Main Hall", "Patio", "VIP"
 guestCount?: number;    // Number of covers seated
 waiterName?: string;    // Waiter assigned
 kotStatus?: 'none' | 'sent' | 'preparing' | 'ready' | 'served' | 'bill_printed';
 sentItemKeys?: Record<string, number>; // Tracks quantities already sent to KDS
 orderSource?: 'device' | 'pc'; // Waiter tablet / phone order
 deviceId?: string; // Sync device ID that took the order
 deviceName?: string; // Device name shown on the PC
}

// ==========================================
// ERP PHASE 1-6 NEW ENTITY INTERFACES (v27)
// ==========================================

export interface KotTicketItem {
 itemId: string;
 name: string;
 arabicName?: string;
 quantity: number;
 selectedVariant?: string;
 selectedModifiers?: string[];
 itemNote?: string;
 station: 'kitchen' | 'barista' | 'grill' | 'bakery' | 'general';
 status: 'queued' | 'preparing' | 'ready' | 'served' | 'voided';
}

export interface KotTicket extends SyncEntity {
 kotNumber: string; // e.g. "KOT-001"
 tableName?: string;
 roomNumber?: string;
 heldBillId?: string;
 invoiceId?: string;
 orderType: 'dine_in' | 'parcel' | 'pickup' | 'delivery' | 'room_service';
 waiterName?: string;
 deviceId?: string;
 deviceName?: string;
 items: KotTicketItem[];
 kitchenNote?: string;
 status: 'queued' | 'preparing' | 'ready' | 'served' | 'cancelled';
 createdAt: Date;
 completedAt?: Date;
}

export interface RecipeIngredient {
 ingredientItemId: string;
 ingredientName: string;
 quantity: number;
 unit: string; // 'g', 'ml', 'kg', 'L', 'pcs'
 unitCost: number;
 wastePercent?: number;
}

export interface Recipe extends SyncEntity {
 dishItemId: string; // Links to Item.id
 dishName: string;
 yieldQty: number;
 ingredients: RecipeIngredient[];
 prepInstructions?: string;
 totalIngredientCost: number;
 createdAt: Date;
}

export interface StockMovement extends SyncEntity {
 itemId: string;
 itemName: string;
 type: 'sale_deduction' | 'bom_deduction' | 'purchase_add' | 'wastage' | 'spoilage' | 'staff_meal' | 'manual_adjustment' | 'transfer';
 quantityChange: number; // Negative for deduction, positive for addition
 previousStock: number;
 newStock: number;
 unitCost: number;
 totalCostImpact: number;
 referenceId?: string; // Invoice ID, Purchase ID, etc.
 reason?: string;
 performedBy?: string;
 date: Date;
}

export interface RoomType extends SyncEntity {
 name: string; // e.g. "Deluxe King", "Executive Suite"
 code: string; // e.g. "DLX", "STE"
 baseRate: number;
 weekendRate?: number;
 maxOccupancy: number;
 extraBedRate: number;
 amenities: string[];
 description?: string;
}

export interface Room extends SyncEntity {
 roomNumber: string; // e.g. "101", "204"
 floor: string; // e.g. "1st Floor", "2nd Floor"
 roomTypeId: string;
 roomTypeName: string;
 baseRate: number;
 status: 'vacant_clean' | 'vacant_dirty' | 'occupied' | 'reserved' | 'maintenance';
 currentReservationId?: string;
 currentFolioId?: string;
 currentGuestName?: string;
 housekeepingNotes?: string;
}

export interface Reservation extends SyncEntity {
 bookingNumber: string; // e.g. "RES-1001"
 guestName: string;
 guestPhone: string;
 guestEmail?: string;
 guestIdType: 'national_id' | 'passport' | 'iqama' | 'driving_license';
 guestIdNumber: string;
 nationality?: string;
 customerId?: string;
 roomId: string;
 roomNumber: string;
 roomTypeId: string;
 roomTypeName: string;
 checkInDate: Date;
 checkOutDate: Date;
 actualCheckIn?: Date;
 actualCheckOut?: Date;
 nights: number;
 adults: number;
 children: number;
 nightlyRate: number;
 totalRoomCharge: number;
 advancePaid: number;
 status: 'confirmed' | 'checked_in' | 'checked_out' | 'cancelled' | 'no_show';
 folioId?: string;
 notes?: string;
 createdAt: Date;
}

export interface FolioCharge {
 id: string;
 date: Date;
 category: 'room_tariff' | 'cafe_pos' | 'room_service' | 'minibar' | 'laundry' | 'damage_fee' | 'discount' | 'other';
 description: string;
 amount: number; // Base or gross
 taxAmount: number;
 totalAmount: number;
 referenceInvoiceId?: string;
 referenceInvoiceNumber?: string;
 postedBy?: string;
}

export interface FolioPayment {
 id: string;
 date: Date;
 amount: number;
 paymentMode: 'cash' | 'card' | 'upi' | 'bank_transfer';
 reference?: string;
 receivedBy?: string;
}

export interface Folio extends SyncEntity {
 folioNumber: string; // e.g. "FOL-1001"
 reservationId: string;
 roomId: string;
 roomNumber: string;
 guestName: string;
 guestPhone: string;
 customerId?: string;
 charges: FolioCharge[];
 payments: FolioPayment[];
 totalCharges: number;
 totalTax: number;
 totalPayments: number;
 balance: number; // totalCharges - totalPayments
 status: 'open' | 'settled' | 'transferred_to_city_ledger';
 createdAt: Date;
 closedAt?: Date;
}

export interface HousekeepingTask extends SyncEntity {
 roomId: string;
 roomNumber: string;
 floor: string;
 taskType: 'checkout_clean' | 'stayover_clean' | 'deep_clean' | 'maintenance' | 'inspection';
 priority: 'low' | 'normal' | 'high' | 'urgent';
 assignedTo?: string; // Employee name/ID
 status: 'pending' | 'in_progress' | 'completed' | 'inspected';
 notes?: string;
 createdAt: Date;
 completedAt?: Date;
}

export interface Account extends SyncEntity {
 code: string; // e.g. "1010", "4010"
 name: string;
 arabicName?: string;
 category: 'asset' | 'liability' | 'equity' | 'revenue' | 'expense';
 subType: 'cash' | 'bank' | 'receivable' | 'inventory' | 'fixed_asset' | 'payable' | 'tax' | 'capital' | 'sales' | 'cogs' | 'operating_expense';
 costCenter: 'all' | 'cafe' | 'hotel' | 'general';
 openingBalance: number;
 currentBalance: number;
 isSystem?: boolean;
}

export interface JournalLine {
 accountId: string;
 accountCode: string;
 accountName: string;
 debit: number;
 credit: number;
 costCenter?: 'cafe' | 'hotel' | 'general';
 memo?: string;
}

export interface JournalEntry extends SyncEntity {
 voucherNumber: string; // e.g. "JV-0001"
 date: Date;
 voucherType: 'journal' | 'payment' | 'receipt' | 'contra' | 'auto_pos' | 'auto_hotel' | 'auto_purchase' | 'auto_payroll';
 description: string;
 lines: JournalLine[];
 totalDebit: number;
 totalCredit: number;
 referenceId?: string;
 referenceNumber?: string;
 costCenter: 'cafe' | 'hotel' | 'general';
 createdBy?: string;
 createdAt: Date;
}

export interface Employee extends SyncEntity {
 empCode: string; // e.g. "EMP-01"
 name: string;
 phone: string;
 email?: string;
 role: 'manager' | 'cashier' | 'waiter' | 'chef' | 'barista' | 'receptionist' | 'housekeeping' | 'accountant';
 department: 'cafe' | 'hotel_front_desk' | 'kitchen' | 'housekeeping' | 'management';
 pinCode?: string; // 4-digit fast POS switch PIN
 baseSalary: number;
 housingAllowance: number;
 transportAllowance: number;
 commissionRatePercent: number; // % of waiter POS sales
 nationalIdOrIqama?: string;
 idExpiryDate?: Date;
 bankIban?: string;
 joinDate: Date;
 status: 'active' | 'on_leave' | 'terminated';
}

export interface AttendanceRecord extends SyncEntity {
 employeeId: string;
 employeeName: string;
 dateStr: string; // YYYY-MM-DD
 checkInTime?: Date;
 checkOutTime?: Date;
 status: 'present' | 'late' | 'absent' | 'half_day' | 'leave';
 regularHours: number;
 overtimeHours: number;
 shiftName?: string; // e.g. "Morning", "Evening", "Night"
 notes?: string;
}

export interface PayrollRecord extends SyncEntity {
 payrollNumber: string; // e.g. "PAY-2026-11-01"
 monthStr: string; // YYYY-MM
 employeeId: string;
 employeeName: string;
 empCode: string;
 department: string;
 daysWorked: number;
 baseSalary: number;
 allowances: number;
 overtimePay: number;
 salesCommission: number;
 bonuses: number;
 deductions: number;
 salaryAdvanceDeducted: number;
 netPay: number;
 paymentStatus: 'draft' | 'approved' | 'paid';
 paymentMode?: 'cash' | 'bank_transfer';
 paidAt?: Date;
 createdAt: Date;
}

// Database Class
export class AppDatabase extends Dexie {
 branches!: Table<Branch>;
 items!: Table<Item>;
 customers!: Table<Customer>;
 customerPayments!: Table<CustomerPayment>;
 invoices!: Table<Invoice>;
 expenses!: Table<Expense>;
 purchases!: Table<Purchase>;
 purchasePayments!: Table<PurchasePayment>; // New Table
 suppliers!: Table<Supplier>;
 users!: Table<User>;
 activityLogs!: Table<ActivityLog>;
 notifications!: Table<Notification>;
 cashEntries!: Table<CashEntry>; // New Table
 cashParties!: Table<CashParty>; // New Table v13
 spreadsheets!: Table<SpreadsheetData>; // New Table v15
 scales!: Table<Scale>; // New Table v16
 categories!: Table<Category>; // New Table v17
 scaleLogs!: Table<ScaleSyncLog>; // New Table v18
 shifts!: Table<Shift>; // New: Shift Management
 heldBills!: Table<HeldBill>; // New: POS Hold/Resume
 // v27 Complete Hotel & Cafe ERP Tables
 kots!: Table<KotTicket>;
 recipes!: Table<Recipe>;
 stockMovements!: Table<StockMovement>;
 roomTypes!: Table<RoomType>;
 rooms!: Table<Room>;
 reservations!: Table<Reservation>;
 folios!: Table<Folio>;
 housekeepingTasks!: Table<HousekeepingTask>;
 accounts!: Table<Account>;
 journalEntries!: Table<JournalEntry>;
 employees!: Table<Employee>;
 attendance!: Table<AttendanceRecord>;
 payrolls!: Table<PayrollRecord>;
 quickPaySales!: Table<QuickPaySale>;

 constructor() {
 super('MyShopDB'); // Ensuring name is consistent with what was likely used or acceptable

 // Define schema versions
 // Simplified previous versions for compactness, but crucial ones kept

 this.version(1).stores({
 items: '++id, name, barcode, category, stock, minStock',
 customers: '++id, name, phone, email',
 invoices: '++id, invoiceNumber, customerId, createdAt, type, paymentStatus, status',
 expenses: '++id, category, date',
 users: '++id, username, role',
 notifications: '++id, type, date, read'
 });

 // Version 5: Credit System (Historical reference)
 this.version(5).stores({
 customers: '++id, name, phone',
 invoices: '++id, invoiceNumber, customerName, customerId, createdAt, paymentStatus, dueDate',
 customerPayments: '++id, customerId, date'
 });

 // Version 8: Purchase Types
 this.version(8).stores({
 purchases: '++id, orderNumber, date, supplierName, dueDate, type, status'
 });

 // Version 10: Suppliers
 this.version(10).stores({
 suppliers: '++id, name, phone, email',
 purchases: '++id, orderNumber, date, supplierName, dueDate, type, status, relatedOrderId, supplierId'
 });

 // Version 12: Cash Book
 this.version(12).stores({
 items: '++id, name, barcode, category, stock, minStock',
 customers: '++id, name, phone, email',
 customerPayments: '++id, customerId, date, paymentMode',
 invoices: '++id, invoiceNumber, customerId, createdAt, type, paymentStatus, status',
 expenses: '++id, category, date',
 purchases: '++id, orderNumber, supplierId, date, status, type',
 suppliers: '++id, name, phone, email',
 users: '++id, username, role',
 activityLogs: '++id, userId, action, timestamp',
 notifications: '++id, type, date, read',
 cashEntries: '++id, type, date, category' // New Table Schema
 });

 // Version 13: Party Ledger & Purchase Payments [UPDATED]
 this.version(13).stores({
 cashEntries: '++id, type, date, category, partyId',
 cashParties: '++id, name, type',
 purchasePayments: '++id, supplierId, date, purchaseId' // New Table
 });

 // Version 14: ZATCA Reporting Link
 this.version(14).stores({
 invoices: '++id, invoiceNumber, customerId, createdAt, type, paymentStatus, status, zatcaStatus' // Added index for zatcaStatus
 });

 // Version 15: Spreadsheet Support
 this.version(15).stores({
 spreadsheets: '++id, name, createdAt'
 });

 // Version 16: IP Weighing Scales
 this.version(16).stores({
 scales: '++id, name, ipAddress, status'
 });

 // Version 17: Market Mode Categories
 this.version(17).stores({
 categories: '++id, name',
 items: '++id, name, barcode, categoryId, stock, minStock' // Update items to index categoryId
 });

 // Version 18: Scale Sync Logs
 this.version(18).stores({
 scaleLogs: '++id, scaleIp, action, pluNo, status, createdAt'
 });

 // Version 19: Add Item Code / PLU indexing
 this.version(19).stores({
 items: '++id, name, barcode, itemCode, categoryId, stock, minStock'
 });

 // Version 20: TRANSITION TO UUID
 this.version(20).stores({
 items: '++id, name, barcode, itemCode, categoryId, stock, branchId',
 customers: '++id, name, phone, branchId',
 customerPayments: '++id, customerId, date, branchId',
 invoices: '++id, invoiceNumber, customerId, createdAt, type, paymentStatus, status, zatcaStatus, branchId',
 expenses: '++id, category, date, branchId',
 purchases: '++id, orderNumber, supplierId, date, status, type, branchId',
 purchasePayments: '++id, supplierId, date, purchaseId, branchId',
 suppliers: '++id, name, phone, branchId',
 users: '++id, username, role, branchId',
 activityLogs: '++id, userId, action, timestamp, branchId',
 notifications: '++id, type, date, read, branchId',
 cashEntries: '++id, type, date, category, partyId, branchId',
 cashParties: '++id, name, type, branchId',
 spreadsheets: '++id, name, createdAt, branchId',
 scales: '++id, name, ipAddress, status, branchId',
 categories: '++id, name, branchId',
 scaleLogs: '++id, scaleIp, action, pluNo, status, createdAt, branchId',
 branches: '++id, name, status'
 }).upgrade(async tx => {
 const branchId = getCurrentBranchId();
 const now = new Date();

 const tables = [
 'branches', 'items', 'customers', 'customerPayments', 'invoices', 'expenses', 
 'purchases', 'purchasePayments', 'suppliers', 'users', 'activityLogs', 
 'notifications', 'cashEntries', 'cashParties', 'spreadsheets', 'scales', 
 'categories', 'scaleLogs'
 ];

 // Global map of TableName -> Map(OldID -> NewUUID)
 const globalIdMap = new Map<string, Map<number, string>>();

 // PASS 1: Generate new UUIDs for all records across all tables
 for (const tableName of tables) {
 const table = tx.table(tableName);
 const records = await table.toArray();
 const tableIdMap = new Map<number, string>();
 
 for (const record of records) {
 if (typeof record.id === 'number') {
 const newId = uuidv4();
 tableIdMap.set(record.id, newId);
 }
 }
 globalIdMap.set(tableName, tableIdMap);
 }

 // PASS 2: Apply remapping and save
 for (const tableName of tables) {
 const table = tx.table(tableName);
 const records = await table.toArray();
 const tableIdMap = globalIdMap.get(tableName);

 for (const record of records) {
 // Update main ID
 if (tableIdMap && tableIdMap.has(record.id)) {
 record.id = tableIdMap.get(record.id);
 }
 // H4 Fix: Ensure branchId is backfilled on all records including existing string UUIDs
 if (!record.branchId) {
 record.branchId = branchId;
 }
 record.updatedAt = record.updatedAt || now;

 // Map Foreign Keys
 if (tableName === 'items') {
 if (typeof record.supplierId === 'number') record.supplierId = globalIdMap.get('suppliers')?.get(record.supplierId) || String(record.supplierId);
 if (typeof record.categoryId === 'number') record.categoryId = globalIdMap.get('categories')?.get(record.categoryId) || String(record.categoryId);
 }
 if (tableName === 'customerPayments') {
 if (typeof record.customerId === 'number') record.customerId = globalIdMap.get('customers')?.get(record.customerId) || String(record.customerId);
 }
 if (tableName === 'invoices') {
 if (typeof record.customerId === 'number') record.customerId = globalIdMap.get('customers')?.get(record.customerId) || String(record.customerId);
 record.items?.forEach((item: any) => {
 if (typeof item.itemId === 'number') item.itemId = globalIdMap.get('items')?.get(item.itemId) || String(item.itemId);
 });
 }
 if (tableName === 'purchases') {
 if (typeof record.supplierId === 'number') record.supplierId = globalIdMap.get('suppliers')?.get(record.supplierId) || String(record.supplierId);
 if (typeof record.relatedOrderId === 'number') record.relatedOrderId = globalIdMap.get('invoices')?.get(record.relatedOrderId) || String(record.relatedOrderId);
 record.items?.forEach((item: any) => {
 if (typeof item.itemId === 'number') item.itemId = globalIdMap.get('items')?.get(item.itemId) || String(item.itemId);
 });
 }
 if (tableName === 'purchasePayments') {
 if (typeof record.purchaseId === 'number') record.purchaseId = globalIdMap.get('purchases')?.get(record.purchaseId) || String(record.purchaseId);
 if (typeof record.supplierId === 'number') record.supplierId = globalIdMap.get('suppliers')?.get(record.supplierId) || String(record.supplierId);
 }
 if (tableName === 'activityLogs') {
 if (typeof record.userId === 'number') record.userId = globalIdMap.get('users')?.get(record.userId) || String(record.userId);
 }
 if (tableName === 'notifications') {
 if (typeof record.referenceId === 'number') {
 // Try matching across common referenced tables
 const refId = record.referenceId;
 record.referenceId = globalIdMap.get('invoices')?.get(refId) || 
 globalIdMap.get('items')?.get(refId) || 
 globalIdMap.get('customerPayments')?.get(refId) || 
 String(refId);
 }
 }
 if (tableName === 'cashEntries') {
 if (typeof record.partyId === 'number') record.partyId = globalIdMap.get('cashParties')?.get(record.partyId) || String(record.partyId);
 }
 }

 // 3. Save migrated records safely (H5 Fix: bulkPut avoids clear() data loss risk)
 if (records.length > 0) {
 await table.bulkPut(records);
 }
 }
 console.log("Database successfully migrated to Version 20 (UUID with preserved relations)");
 });

 // Version 21: Optimized Indexes for Sales Queries
 this.version(21).stores({
 invoices: '++id, invoiceNumber, customerId, createdAt, type, paymentStatus, status, zatcaStatus, branchId, [branchId+createdAt]'
 });

 // Version 22: Stability – carry forward all schemas explicitly to prevent regression
 this.version(22).stores({
 branches: '++id, name, status',
 items: '++id, name, barcode, itemCode, categoryId, stock, branchId',
 customers: '++id, name, phone, branchId',
 customerPayments: '++id, customerId, date, branchId',
 invoices: '++id, invoiceNumber, customerId, createdAt, type, paymentStatus, status, zatcaStatus, branchId',
 expenses: '++id, category, date, branchId',
 purchases: '++id, orderNumber, supplierId, date, status, type, branchId',
 purchasePayments: '++id, supplierId, date, purchaseId, branchId',
 suppliers: '++id, name, phone, branchId',
 users: '++id, username, role, branchId',
 activityLogs: '++id, userId, action, timestamp, branchId',
 notifications: '++id, type, date, read, branchId',
 cashEntries: '++id, type, date, category, partyId, branchId',
 cashParties: '++id, name, type, branchId',
 spreadsheets: '++id, name, createdAt, branchId',
 scales: '++id, name, ipAddress, status, branchId',
 categories: '++id, name, branchId',
 scaleLogs: '++id, scaleIp, action, pluNo, status, createdAt, branchId'
 });

 // Version 23: Shift Management
 this.version(23).stores({
 shifts: '++id, userId, status, branchId',
 invoices: '++id, invoiceNumber, customerId, createdAt, type, paymentStatus, status, zatcaStatus, branchId, shiftId'
 });

 // Version 24: Restore optimized compound index missing in v23
 this.version(24).stores({
 invoices: '++id, invoiceNumber, customerId, createdAt, type, paymentStatus, status, zatcaStatus, branchId, shiftId, [branchId+createdAt]'
 });

 // Version 25: Stable fully-declared single-store database schema (no branch scoping needed)
 this.version(25).stores({
 branches: '++id, name, status',
 items: '++id, name, barcode, itemCode, categoryId, stock, branchId',
 customers: '++id, name, phone, branchId',
 customerPayments: '++id, customerId, date, branchId',
 invoices: '++id, invoiceNumber, customerId, createdAt, type, paymentStatus, status, zatcaStatus, branchId, shiftId, [branchId+createdAt]',
 expenses: '++id, category, date, branchId',
 purchases: '++id, orderNumber, supplierId, date, status, type, branchId',
 purchasePayments: '++id, supplierId, date, purchaseId, branchId',
 suppliers: '++id, name, phone, branchId',
 users: '++id, username, role, branchId',
 activityLogs: '++id, userId, action, timestamp, branchId',
 notifications: '++id, type, date, read, branchId',
 cashEntries: '++id, type, date, category, partyId, branchId',
 cashParties: '++id, name, type, branchId',
 spreadsheets: '++id, name, createdAt, branchId',
 scales: '++id, name, ipAddress, status, branchId',
 categories: '++id, name, branchId',
 scaleLogs: '++id, scaleIp, action, pluNo, status, createdAt, branchId',
 shifts: '++id, userId, status, branchId'
 });

 // Version 26: POS Held Bills
 this.version(26).stores({
 branches: '++id, name, status',
 items: '++id, name, barcode, itemCode, categoryId, stock, branchId',
 customers: '++id, name, phone, branchId',
 customerPayments: '++id, customerId, date, branchId',
 invoices: '++id, invoiceNumber, customerId, createdAt, type, paymentStatus, status, zatcaStatus, branchId, shiftId, [branchId+createdAt]',
 expenses: '++id, category, date, branchId',
 purchases: '++id, orderNumber, supplierId, date, status, type, branchId',
 purchasePayments: '++id, supplierId, date, purchaseId, branchId',
 suppliers: '++id, name, phone, branchId',
 users: '++id, username, role, branchId',
 activityLogs: '++id, userId, action, timestamp, branchId',
 notifications: '++id, type, date, read, branchId',
 cashEntries: '++id, type, date, category, partyId, branchId',
 cashParties: '++id, name, type, branchId',
 spreadsheets: '++id, name, createdAt, branchId',
 scales: '++id, name, ipAddress, status, branchId',
 categories: '++id, name, branchId',
 scaleLogs: '++id, scaleIp, action, pluNo, status, createdAt, branchId',
 shifts: '++id, userId, status, branchId',
 heldBills: '++id, name, branchId, createdAt'
 });

 // Version 27: Complete Hotel & Cafe ERP Suite
 this.version(27).stores({
 branches: '++id, name, status',
 items: '++id, name, barcode, itemCode, categoryId, stock, itemType, kitchenStation, branchId',
 customers: '++id, name, phone, branchId',
 customerPayments: '++id, customerId, date, branchId',
 invoices: '++id, invoiceNumber, customerId, createdAt, type, paymentStatus, status, zatcaStatus, branchId, shiftId, roomId, folioId, [branchId+createdAt]',
 expenses: '++id, category, date, costCenter, branchId',
 purchases: '++id, orderNumber, supplierId, date, status, type, costCenter, branchId',
 purchasePayments: '++id, supplierId, date, purchaseId, branchId',
 suppliers: '++id, name, phone, branchId',
 users: '++id, username, role, branchId',
 activityLogs: '++id, userId, action, timestamp, branchId',
 notifications: '++id, type, date, read, referenceId, branchId',
 cashEntries: '++id, type, date, category, partyId, branchId',
 cashParties: '++id, name, type, branchId',
 spreadsheets: '++id, name, createdAt, branchId',
 scales: '++id, name, ipAddress, status, branchId',
 categories: '++id, name, branchId',
 scaleLogs: '++id, scaleIp, action, pluNo, status, createdAt, branchId',
 shifts: '++id, userId, status, branchId',
 heldBills: '++id, name, tableName, kotStatus, branchId, createdAt',
 // ERP v27 Tables
 kots: '++id, kotNumber, tableName, roomNumber, heldBillId, status, createdAt, branchId',
 recipes: '++id, dishItemId, dishName, branchId',
 stockMovements: '++id, itemId, type, date, referenceId, branchId',
 roomTypes: '++id, name, code, branchId',
 rooms: '++id, roomNumber, floor, roomTypeId, status, branchId',
 reservations: '++id, bookingNumber, guestName, guestPhone, roomId, roomNumber, status, checkInDate, checkOutDate, createdAt, branchId',
 folios: '++id, folioNumber, reservationId, roomId, roomNumber, status, createdAt, branchId',
 housekeepingTasks: '++id, roomId, roomNumber, status, priority, createdAt, branchId',
 accounts: '++id, code, name, category, subType, costCenter, branchId',
 journalEntries: '++id, voucherNumber, date, voucherType, costCenter, referenceId, createdAt, branchId',
 employees: '++id, empCode, name, role, department, status, branchId',
 attendance: '++id, employeeId, dateStr, status, branchId',
 payrolls: '++id, payrollNumber, monthStr, employeeId, paymentStatus, createdAt, branchId'
 });

 // Version 28: Ensure createdAt & referenceId indexes are upgraded on existing v27 databases
 this.version(28).stores({
 branches: '++id, name, status',
 items: '++id, name, barcode, itemCode, categoryId, stock, itemType, kitchenStation, branchId',
 customers: '++id, name, phone, branchId',
 customerPayments: '++id, customerId, date, branchId',
 invoices: '++id, invoiceNumber, customerId, createdAt, type, paymentStatus, status, zatcaStatus, branchId, shiftId, roomId, folioId, [branchId+createdAt]',
 expenses: '++id, category, date, costCenter, branchId',
 purchases: '++id, orderNumber, supplierId, date, status, type, costCenter, branchId',
 purchasePayments: '++id, supplierId, date, purchaseId, branchId',
 suppliers: '++id, name, phone, branchId',
 users: '++id, username, role, branchId',
 activityLogs: '++id, userId, action, timestamp, branchId',
 notifications: '++id, type, date, read, referenceId, branchId',
 cashEntries: '++id, type, date, category, partyId, branchId',
 cashParties: '++id, name, type, branchId',
 spreadsheets: '++id, name, createdAt, branchId',
 scales: '++id, name, ipAddress, status, branchId',
 categories: '++id, name, branchId',
 scaleLogs: '++id, scaleIp, action, pluNo, status, createdAt, branchId',
 shifts: '++id, userId, status, branchId',
 heldBills: '++id, name, tableName, kotStatus, branchId, createdAt',
 kots: '++id, kotNumber, tableName, roomNumber, heldBillId, status, createdAt, branchId',
 recipes: '++id, dishItemId, dishName, branchId',
 stockMovements: '++id, itemId, type, date, referenceId, branchId',
 roomTypes: '++id, name, code, branchId',
 rooms: '++id, roomNumber, floor, roomTypeId, status, branchId',
 reservations: '++id, bookingNumber, guestName, guestPhone, roomId, roomNumber, status, checkInDate, checkOutDate, createdAt, branchId',
 folios: '++id, folioNumber, reservationId, roomId, roomNumber, status, createdAt, branchId',
 housekeepingTasks: '++id, roomId, roomNumber, status, priority, createdAt, branchId',
 accounts: '++id, code, name, category, subType, costCenter, branchId',
 journalEntries: '++id, voucherNumber, date, voucherType, costCenter, referenceId, createdAt, branchId',
 employees: '++id, empCode, name, role, department, status, branchId',
 attendance: '++id, employeeId, dateStr, status, branchId',
 payrolls: '++id, payrollNumber, monthStr, employeeId, paymentStatus, createdAt, branchId'
 });

 // Version 29: Dedicated Independent Quick Pay Sales table (non-destructive addition)
 this.version(29).stores({
 quickPaySales: '++id, invoiceNumber, createdAt, paymentMode, status, zatcaStatus, branchId, [branchId+createdAt]'
 });

 }
}

export const db = new AppDatabase();

// Request persistent storage status to protect against silent browser evictions under storage pressure
if (typeof navigator !== 'undefined' && navigator.storage && navigator.storage.persist) {
 navigator.storage.persist().then(persistent => {
 if (persistent) {
 console.log("Database persistent storage status: GRANTED. Chromium will not evict database.");
 } else {
 console.warn("Database persistent storage status: DENIED. Database could be evicted under low disk conditions.");
 }
 }).catch(err => {
 console.error("Failed to request database storage persistence:", err);
 });
}

// Factory Reset Function
export const resetApplicationData = async (options?: { preserveUserIds?: string[] }) => {
 await db.transaction('rw', [
 db.items, db.customers, db.customerPayments, db.invoices, db.expenses,
 db.purchases, db.purchasePayments, db.suppliers, db.users, db.activityLogs,
 db.notifications, db.cashEntries, db.cashParties, db.spreadsheets,
 db.scales, db.categories, db.scaleLogs, db.branches, db.shifts, db.heldBills,
 db.kots, db.recipes, db.stockMovements, db.roomTypes, db.rooms, db.reservations,
 db.folios, db.housekeepingTasks, db.accounts, db.journalEntries, db.employees,
 db.attendance, db.payrolls
 ], async () => {
 // 1. Preserve Admin Users (and the current device user, if given)
 const adminUsers = await db.users.where('role').equals('admin').toArray();
 const extraUsers = (options?.preserveUserIds?.length
 ? await db.users.where('id').anyOf(options.preserveUserIds).toArray()
 : []).filter(u => !adminUsers.some(a => a.id === u.id));

 // 2. Truncate Tables
 await db.items.clear();
 await db.customers.clear();
 await db.customerPayments.clear();
 await db.invoices.clear();
 await db.expenses.clear();
 await db.purchases.clear();
 await db.purchasePayments.clear();
 await db.suppliers.clear();
 await db.activityLogs.clear();
 await db.notifications.clear();
 await db.cashEntries.clear();
 await db.cashParties.clear();
 await db.spreadsheets.clear();
 await db.scales.clear();
 await db.scaleLogs.clear();
 await db.branches.clear();
 await db.shifts.clear();
 await db.heldBills.clear();
 await db.kots.clear();
 await db.recipes.clear();
 await db.stockMovements.clear();
 await db.roomTypes.clear();
 await db.rooms.clear();
 await db.reservations.clear();
 await db.folios.clear();
 await db.housekeepingTasks.clear();
 await db.accounts.clear();
 await db.journalEntries.clear();
 await db.employees.clear();
 await db.attendance.clear();
 await db.payrolls.clear();
 await db.users.clear();

 // 3. Restore Admin Users
 await db.users.bulkAdd([...adminUsers, ...extraUsers]);

  // 3b. H6 Fix: Re-seed default Master Branch so active branch lookups don't crash
  await db.branches.add({
  ...createRecordMetadata(),
  id: '00000000-0000-0000-0000-000000000000',
  name: 'Default Store',
  isMaster: true,
  status: 'active'
  } as any);
 });

 // 4. Clear LocalStorage (Filtering specific keys)
 const keysToKeep = ['i18nextLng', 'theme', 'zatca_config', 'zatca_enabled']; // Keep ZATCA to avoid re-onboarding pain unless explicit

 Object.keys(localStorage).forEach(key => {
 if (!keysToKeep.includes(key) && key !== 'user' && key !== 'token') {
 localStorage.removeItem(key);
 }
 });
};


export const generateUniqueInvoiceNumber = async (
  docType: 'invoice' | 'order' | 'return' | 'credit_note' | 'debit_note' | 'prepayment' = 'invoice',
  customInvoicePrefix?: string
): Promise<string> => {
  const rawPrefix =
    docType === 'order'
      ? 'SO-'
      : docType === 'return' || docType === 'credit_note'
        ? 'CN-'
        : docType === 'debit_note'
          ? 'DN-'
          : docType === 'prepayment'
            ? 'ADV-'
            : (customInvoicePrefix?.trim() || 'INV-');

  const existingNumbers = new Set<string>();
  let maxSeqForPrefix = 0;

  await db.invoices.each((inv) => {
    const numStr = (inv.invoiceNumber || '').trim();
    if (!numStr) return;
    existingNumbers.add(numStr.toUpperCase());

    if (numStr.toUpperCase().startsWith(rawPrefix.toUpperCase())) {
      const tail = numStr.slice(rawPrefix.length).replace(/\D/g, '');
      const parsed = parseInt(tail, 10);
      if (!isNaN(parsed) && parsed > maxSeqForPrefix) {
        maxSeqForPrefix = parsed;
      }
    }
  });

  let nextSeq = maxSeqForPrefix + 1;
  let candidate = `${rawPrefix}${nextSeq.toString().padStart(3, '0')}`;
  while (existingNumbers.has(candidate.toUpperCase())) {
    nextSeq += 1;
    candidate = `${rawPrefix}${nextSeq.toString().padStart(3, '0')}`;
  }
  return candidate;
};

export const generateNextDocumentNumber = generateUniqueInvoiceNumber;

export interface ResolvedBusinessDetails {
  name: string;
  address: string;
  streetName: string;
  buildingNumber: string;
  district: string;
  citySubdivisionName: string;
  city: string;
  cityName: string;
  pincode: string;
  postalZone: string;
  phone: string;
  email: string;
  gstin: string;
  vatNo: string;
  crNo: string;
  partyIdScheme?: 'CRN' | '700' | 'MOM' | 'MLS' | 'SAG' | 'NAT' | 'GCC' | 'OTH';
  vatGroupMemberTin?: string;
  logoUrl: string;
  country: string;
  taxName: string;
  taxRate: number;
  terms: string;
  primaryTitle: string;
  secondaryTitle: string;
}

export const resolveStoredBusinessDetails = async (
  override?: Record<string, any> | null,
  explicitBranchId?: string
): Promise<ResolvedBusinessDetails> => {
  let lsProfile: Record<string, any> = {};
  let lsDetails: Record<string, any> = {};
  try {
    const rawP = localStorage.getItem('businessProfile');
    if (rawP) lsProfile = JSON.parse(rawP) || {};
  } catch { /* ignore */ }
  try {
    const rawD = localStorage.getItem('businessDetails');
    if (rawD) lsDetails = JSON.parse(rawD) || {};
  } catch { /* ignore */ }

  let branchData: Record<string, any> = {};
  try {
    const targetBranchId = explicitBranchId || getCurrentBranchId();
    let branch = targetBranchId ? await db.branches.get(targetBranchId) : undefined;
    if (!branch) {
      branch = await db.branches.toCollection().first();
    }
    if (branch) {
      const branchVat = (branch.gstin || branch.vatNo || '').trim();
      branchData = {
        name: branch.name && branch.name !== 'Default Store' ? branch.name : (lsDetails.name || lsProfile.name || branch.name || ''),
        address: branch.location || '',
        buildingNumber: branch.buildingNumber || '',
        district: branch.district || '',
        city: branch.city || '',
        pincode: branch.pincode ? String(branch.pincode) : '',
        phone: branch.phone || '',
        email: branch.email || '',
        gstin: branchVat,
        vatNo: branchVat,
        crNo: branch.crNo || '',
        partyIdScheme: branch.partyIdScheme || 'CRN',
        vatGroupMemberTin: branch.vatGroupMemberTin || '',
        logoUrl: branch.logoUrl || '',
        country: branch.country || 'Saudi Arabia',
        taxName: branch.taxName || 'VAT',
        taxRate: branch.taxRate,
        terms: branch.terms || '',
        primaryTitle: branch.primaryTitle || '',
        secondaryTitle: branch.secondaryTitle || '',
      };
    }
  } catch { /* ignore */ }

  const pickNonEmpty = (...vals: any[]) => {
    for (const v of vals) {
      if (v !== undefined && v !== null && String(v).trim() !== '' && v !== 'My Shop' && v !== 'Business') {
        return v;
      }
    }
    for (const v of vals) {
      if (v !== undefined && v !== null && String(v).trim() !== '') return v;
    }
    return '';
  };

  const vat = String(
    pickNonEmpty(
      override?.gstin,
      override?.vatNo,
      lsDetails.gstin,
      lsDetails.vatNo,
      lsProfile.gstin,
      lsProfile.vatNo,
      branchData.gstin,
      branchData.vatNo
    )
  ).trim();

  const resolved = {
    name: pickNonEmpty(override?.name, lsDetails.name, lsProfile.name, branchData.name) || 'My Shop',
    address: pickNonEmpty(override?.address, lsDetails.address, lsProfile.address, branchData.address),
    streetName: pickNonEmpty(override?.streetName, override?.address, lsDetails.address, lsProfile.address, branchData.address),
    buildingNumber: pickNonEmpty(override?.buildingNumber, lsDetails.buildingNumber, lsProfile.buildingNumber, branchData.buildingNumber),
    district: pickNonEmpty(override?.district, override?.citySubdivisionName, lsDetails.district, lsProfile.district, branchData.district),
    citySubdivisionName: pickNonEmpty(override?.citySubdivisionName, override?.district, lsDetails.district, lsProfile.district, branchData.district),
    city: pickNonEmpty(override?.city, override?.cityName, lsDetails.city, lsProfile.city, branchData.city),
    cityName: pickNonEmpty(override?.cityName, override?.city, lsDetails.city, lsProfile.city, branchData.city),
    pincode: String(pickNonEmpty(override?.pincode, override?.postalZone, lsDetails.pincode, lsProfile.pincode, branchData.pincode)),
    postalZone: String(pickNonEmpty(override?.postalZone, override?.pincode, lsDetails.pincode, lsProfile.pincode, branchData.pincode)),
    phone: pickNonEmpty(override?.phone, lsDetails.phone, lsProfile.phone, branchData.phone),
    email: pickNonEmpty(override?.email, lsDetails.email, lsProfile.email, branchData.email),
    gstin: vat,
    vatNo: vat,
    crNo: pickNonEmpty(override?.crNo, lsDetails.crNo, lsProfile.crNo, branchData.crNo),
    partyIdScheme: (pickNonEmpty(override?.partyIdScheme, lsDetails.partyIdScheme, lsProfile.partyIdScheme, branchData.partyIdScheme) || 'CRN') as ResolvedBusinessDetails['partyIdScheme'],
    vatGroupMemberTin: String(pickNonEmpty(override?.vatGroupMemberTin, lsDetails.vatGroupMemberTin, lsProfile.vatGroupMemberTin, branchData.vatGroupMemberTin) || ''),
    logoUrl: pickNonEmpty(override?.logoUrl, lsDetails.logoUrl, lsProfile.logoUrl, branchData.logoUrl),
    country: pickNonEmpty(override?.country, lsDetails.country, lsProfile.country, branchData.country) || 'Saudi Arabia',
    taxName: pickNonEmpty(override?.taxName, lsDetails.taxName, lsProfile.taxName, branchData.taxName) || 'VAT',
    taxRate: override?.taxRate ?? lsDetails.taxRate ?? lsProfile.taxRate ?? branchData.taxRate ?? 15,
    terms: pickNonEmpty(override?.terms, lsDetails.terms, lsProfile.terms, branchData.terms),
    primaryTitle: pickNonEmpty(override?.primaryTitle, lsDetails.primaryTitle, lsProfile.primaryTitle, branchData.primaryTitle),
    secondaryTitle: pickNonEmpty(override?.secondaryTitle, lsDetails.secondaryTitle, lsProfile.secondaryTitle, branchData.secondaryTitle),
  };

  if (!localStorage.getItem('businessDetails') && (resolved.gstin || (resolved.name && resolved.name !== 'My Shop' && resolved.name !== 'Default Store'))) {
    try {
      const serialized = JSON.stringify(resolved);
      localStorage.setItem('businessDetails', serialized);
      localStorage.setItem('businessProfile', serialized);
    } catch { /* ignore */ }
  }

  return resolved;
};
