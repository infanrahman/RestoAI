import type { Folio, PayrollRecord } from './db';
import { printContent } from './printerService';

function getBizHeader() {
  try {
    const raw = localStorage.getItem('businessDetails');
    if (raw) return JSON.parse(raw);
  } catch { /* ignore invalid stored settings */ }
  return { name: 'Hotel & Cafe Enterprise ERP', address: '', phone: '', gstin: '' };
}

/**
 * Generates and prints an official A4 Hotel Guest Folio Statement
 * listing all room tariff nights, Cafe POS / Room Service charges, and payments.
 */
export async function printHotelFolioStatement(
  folio: Folio,
  formatCurrency: (val: number) => string
): Promise<void> {
  const biz = getBizHeader();

  const chargesRows = (folio.charges || [])
    .map(
      (c, i) => `
      <tr>
        <td>${i + 1}</td>
        <td>${new Date(c.date).toLocaleString()}</td>
        <td><span class="badge">${c.category.replace('_', ' ').toUpperCase()}</span></td>
        <td>${c.description}</td>
        <td class="num">${formatCurrency(c.amount)}</td>
        <td class="num">${formatCurrency(c.taxAmount)}</td>
        <td class="num bold">${formatCurrency(c.totalAmount)}</td>
      </tr>`
    )
    .join('');

  const paymentsRows =
    (folio.payments || []).length === 0
      ? `<tr><td colspan="4" style="text-align:center;color:#64748b;">No advance deposits or payments recorded</td></tr>`
      : (folio.payments || [])
          .map(
            p => `
      <tr>
        <td>${new Date(p.date).toLocaleString()}</td>
        <td>${p.paymentMode.toUpperCase()}</td>
        <td>${p.reference || '-'}</td>
        <td class="num bold" style="color:#059669;">+${formatCurrency(p.amount)}</td>
      </tr>`
          )
          .join('');

  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Hotel Guest Folio - ${folio.folioNumber}</title>
  <style>
    body { font-family: 'Segoe UI', Tahoma, sans-serif; color: #0f172a; margin: 24px; font-size: 12px; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #0f172a; padding-bottom: 16px; margin-bottom: 20px; }
    .biz-name { font-size: 22px; font-weight: 800; text-transform: uppercase; }
    .meta-box { background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 8px; padding: 14px; margin-bottom: 20px; display: flex; justify-content: space-between; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 20px; }
    th { background: #0f172a; color: #fff; text-align: left; padding: 8px 10px; font-size: 11px; text-transform: uppercase; }
    td { padding: 8px 10px; border-bottom: 1px solid #e2e8f0; }
    .num { text-align: right; font-family: monospace; }
    .bold { font-weight: 700; }
    .badge { background: #e2e8f0; padding: 2px 6px; border-radius: 4px; font-size: 10px; font-weight: 700; }
    .totals { width: 320px; margin-left: auto; border: 1px solid #cbd5e1; border-radius: 8px; padding: 12px; background: #f8fafc; }
    .totals-row { display: flex; justify-content: space-between; padding: 4px 0; }
    .totals-row.grand { border-top: 2px solid #0f172a; margin-top: 6px; padding-top: 8px; font-size: 15px; font-weight: 800; }
    .signatures { display: flex; justify-content: space-between; margin-top: 50px; padding-top: 20px; }
    .sig-line { width: 220px; border-top: 1px solid #475569; text-align: center; padding-top: 6px; font-size: 11px; color: #475569; }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <div class="biz-name">${biz.name || 'Hotel & Cafe Enterprise ERP'}</div>
      <div>${biz.address || ''}</div>
      <div>Tel: ${biz.phone || ''} ${biz.gstin ? `| VAT No: ${biz.gstin}` : ''}</div>
    </div>
    <div style="text-align:right;">
      <div style="font-size:18px;font-weight:800;">GUEST FOLIO STATEMENT</div>
      <div style="font-family:monospace;font-size:14px;font-weight:700;">#${folio.folioNumber}</div>
      <div>Status: <strong>${folio.status.toUpperCase()}</strong></div>
      <div>Printed: ${new Date().toLocaleString()}</div>
    </div>
  </div>

  <div class="meta-box">
    <div>
      <div><strong>Guest Name:</strong> ${folio.guestName}</div>
      <div><strong>Contact Phone:</strong> ${folio.guestPhone}</div>
    </div>
    <div style="text-align:right;">
      <div style="font-size:16px;font-weight:800;">Room ${folio.roomNumber}</div>
      <div>Opened: ${new Date(folio.createdAt).toLocaleDateString()}</div>
    </div>
  </div>

  <h3>1. Itemized Room & F&B / POS Charges</h3>
  <table>
    <thead>
      <tr>
        <th>#</th>
        <th>Date & Time</th>
        <th>Department</th>
        <th>Description</th>
        <th class="num">Net Amt</th>
        <th class="num">VAT</th>
        <th class="num">Total</th>
      </tr>
    </thead>
    <tbody>
      ${chargesRows}
    </tbody>
  </table>

  <h3>2. Advance Deposits & Settlements</h3>
  <table>
    <thead>
      <tr>
        <th>Date & Time</th>
        <th>Payment Mode</th>
        <th>Reference</th>
        <th class="num">Amount Paid</th>
      </tr>
    </thead>
    <tbody>
      ${paymentsRows}
    </tbody>
  </table>

  <div class="totals">
    <div class="totals-row">
      <span>Total Charges (Excl. Tax):</span>
      <span class="num">${formatCurrency(folio.totalCharges - folio.totalTax)}</span>
    </div>
    <div class="totals-row">
      <span>Total VAT / Tax:</span>
      <span class="num">${formatCurrency(folio.totalTax)}</span>
    </div>
    <div class="totals-row bold">
      <span>Gross Folio Total:</span>
      <span class="num">${formatCurrency(folio.totalCharges)}</span>
    </div>
    <div class="totals-row" style="color:#059669;">
      <span>Less Payments Received:</span>
      <span class="num">-${formatCurrency(folio.totalPayments)}</span>
    </div>
    <div class="totals-row grand">
      <span>Net Balance Due:</span>
      <span class="num">${formatCurrency(folio.balance)}</span>
    </div>
  </div>

  <div class="signatures">
    <div class="sig-line">Guest Signature</div>
    <div class="sig-line">Front Desk Cashier / Manager</div>
  </div>
</body>
</html>`;

  await printContent(html, { silent: false, pageSize: 'A4' });
}

/**
 * Generates and prints an official Employee Monthly Payslip
 */
export async function printEmployeePayslip(
  pay: PayrollRecord,
  formatCurrency: (val: number) => string
): Promise<void> {
  const biz = getBizHeader();

  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Payslip - ${pay.payrollNumber}</title>
  <style>
    body { font-family: 'Segoe UI', Tahoma, sans-serif; color: #0f172a; margin: 28px; font-size: 13px; }
    .header { display: flex; justify-content: space-between; border-bottom: 2px solid #0f172a; padding-bottom: 14px; margin-bottom: 20px; }
    .biz-name { font-size: 20px; font-weight: 800; text-transform: uppercase; }
    .box { border: 1px solid #cbd5e1; border-radius: 8px; padding: 16px; margin-bottom: 20px; background: #f8fafc; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 20px; }
    th { background: #1e293b; color: white; padding: 10px; text-align: left; font-size: 11px; text-transform: uppercase; }
    td { padding: 10px; border-bottom: 1px solid #e2e8f0; }
    .num { text-align: right; font-family: monospace; font-weight: 700; }
    .net-banner { background: #0f172a; color: white; padding: 16px; border-radius: 8px; display: flex; justify-content: space-between; align-items: center; font-size: 18px; font-weight: 800; }
    .signatures { display: flex; justify-content: space-between; margin-top: 60px; }
    .sig-line { width: 220px; border-top: 1px solid #475569; text-align: center; padding-top: 6px; font-size: 11px; color: #475569; }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <div class="biz-name">${biz.name || 'Hotel & Cafe Enterprise ERP'}</div>
      <div>Human Resources & Payroll Department</div>
    </div>
    <div style="text-align:right;">
      <div style="font-size:16px;font-weight:800;">OFFICIAL SALARY PAYSLIP</div>
      <div style="font-family:monospace;">#${pay.payrollNumber}</div>
      <div>Payroll Month: <strong>${pay.monthStr}</strong></div>
    </div>
  </div>

  <div class="box">
    <div style="display:flex;justify-content:space-between;">
      <div>
        <div><strong>Employee Name:</strong> ${pay.employeeName}</div>
        <div><strong>Employee Code:</strong> ${pay.empCode}</div>
      </div>
      <div style="text-align:right;">
        <div><strong>Department:</strong> ${pay.department.toUpperCase()}</div>
        <div><strong>Days Worked:</strong> ${pay.daysWorked} Days</div>
        <div><strong>Payment Status:</strong> ${pay.paymentStatus.toUpperCase()}</div>
      </div>
    </div>
  </div>

  <table>
    <thead>
      <tr>
        <th>Earnings & Allowances Description</th>
        <th class="num">Amount</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td>Basic Monthly Salary</td>
        <td class="num">${formatCurrency(pay.baseSalary)}</td>
      </tr>
      <tr>
        <td>Housing & Transport Allowances</td>
        <td class="num">${formatCurrency(pay.allowances)}</td>
      </tr>
      <tr>
        <td>Overtime Pay (1.5x Hourly Rate)</td>
        <td class="num">${formatCurrency(pay.overtimePay)}</td>
      </tr>
      <tr>
        <td>POS Waiter / F&B Sales Commission</td>
        <td class="num" style="color:#059669;">+${formatCurrency(pay.salesCommission)}</td>
      </tr>
      ${
        pay.deductions > 0
          ? `<tr><td>Less: Deductions / Salary Advances</td><td class="num" style="color:#e11d48;">-${formatCurrency(pay.deductions)}</td></tr>`
          : ''
      }
    </tbody>
  </table>

  <div class="net-banner">
    <span>NET TAKE-HOME SALARY</span>
    <span style="font-family:monospace;">${formatCurrency(pay.netPay)}</span>
  </div>

  <div class="signatures">
    <div class="sig-line">Employee Signature</div>
    <div class="sig-line">HR / Finance Manager</div>
  </div>
</body>
</html>`;

  await printContent(html, { silent: false, pageSize: 'A4' });
}
