import { format as fmtDate } from 'date-fns';
import type { ReportContext, ReportDocument, ReportKpi, ReportSection, ReportStatement, ReportTable, Tone } from './types';
import {
  LABELS, ar, buildReference, buildTableRows, en, escapeHtml, formatPeriod, formatValue,
  isNumericFormat, isRTL, resolveOrientation, resolveTone, toNumber, type LabelKey,
} from './format';
import { formatBusinessAddress } from './business';

/**
 * - `print`: direct printing; page numbers are drawn by CSS @page margin boxes.
 * - `pdf`:   Electron printToPDF; page margins + "Page X of Y" footer come from the PDF engine.
 * - `image`: off-screen rendering for html2canvas (mobile PDF); fixed A4 width, no @page rules.
 */
export type HtmlRenderMode = 'print' | 'pdf' | 'image';

const toneClass = (tone: Tone) => (tone === 'positive' ? 'pos' : tone === 'negative' ? 'neg' : '');

const biLabel = (k: LabelKey) => `<span class="lbl-en">${escapeHtml(en(k))}</span><span class="lbl-ar">${escapeHtml(ar(k))}</span>`;

const css = (orientation: 'portrait' | 'landscape', mode: HtmlRenderMode, footerLeft: string, reference: string) => `
  :root {
    --accent: #1e3a5f;
    --accent-2: #2f5d8a;
    --accent-soft: #eef3f8;
    --gold: #b08d57;
    --ink: #0f172a;
    --text: #1f2937;
    --muted: #64748b;
    --line: #d9e0e8;
    --line-soft: #edf1f5;
    --zebra: #f8fafc;
    --pos: #15803d;
    --neg: #b91c1c;
  }
  ${mode === 'print' ? `
  @page {
    size: A4 ${orientation};
    margin: 12mm 11mm 15mm 11mm;
    @bottom-left { content: "${footerLeft.replace(/"/g, '\\"')}"; font: 7.5pt 'Segoe UI', Tahoma, Arial, sans-serif; color: #64748b; }
    @bottom-center { content: "Page " counter(page) " of " counter(pages); font: 7.5pt 'Segoe UI', Tahoma, Arial, sans-serif; color: #64748b; }
    @bottom-right { content: "${reference}"; font: 7.5pt 'Segoe UI', Tahoma, Arial, sans-serif; color: #64748b; }
  }` : mode === 'pdf' ? `@page { size: A4 ${orientation}; }` : ''}
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  body {
    font-family: 'Segoe UI', 'Noto Sans', 'Noto Naskh Arabic', Tahoma, Arial, sans-serif;
    color: var(--text);
    background: #fff;
    font-size: 9.5pt;
    line-height: 1.35;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .page { ${mode === 'image' ? `width: ${orientation === 'landscape' ? 1123 : 794}px; padding: 34px 38px 40px;` : 'width: 100%;'} }

  /* ---------- Letterhead ---------- */
  .letterhead { display: flex; justify-content: space-between; align-items: flex-start; gap: 18px; padding-bottom: 10px; }
  .biz { flex: 1; min-width: 0; }
  .biz-lines { font-size: 9pt; color: var(--accent-2); font-weight: 600; margin-bottom: 2px; }
  .biz-name { font-size: 17pt; font-weight: 800; color: var(--accent); letter-spacing: .2px; margin: 0 0 3px; line-height: 1.15; }
  .biz-address { color: var(--muted); font-size: 8.5pt; }
  .biz-contact { color: var(--muted); font-size: 8.5pt; margin-top: 2px; }
  .biz-contact span + span::before { content: "  |  "; color: #cbd5e1; }
  .logo-box { flex: 0 0 auto; max-width: 180px; text-align: end; }
  .logo-box img { max-height: 64px; max-width: 180px; object-fit: contain; }
  .tax-band { display: flex; flex-wrap: wrap; gap: 6px 18px; align-items: center; padding: 6px 10px; background: var(--accent-soft); border-top: 2.5px solid var(--accent); border-bottom: 1px solid var(--line); font-size: 8.5pt; }
  .tax-band b { color: var(--accent); font-weight: 700; }
  .tax-band .sep { color: #b6c3d1; }

  /* ---------- Title block ---------- */
  .title-block { display: flex; justify-content: space-between; align-items: stretch; gap: 18px; margin: 14px 0 12px; }
  .title-left { flex: 1; display: flex; flex-direction: column; justify-content: center; }
  .doc-kicker { font-size: 7.5pt; font-weight: 700; letter-spacing: 1.6px; text-transform: uppercase; color: var(--gold); }
  .doc-title { font-size: 18pt; font-weight: 800; color: var(--ink); margin: 2px 0 0; line-height: 1.15; }
  .doc-title-alt { font-size: 12pt; font-weight: 700; color: var(--accent-2); margin-top: 2px; }
  .doc-subtitle { font-size: 9pt; color: var(--muted); margin-top: 4px; }
  .meta { border: 1px solid var(--line); border-radius: 4px; border-collapse: separate; border-spacing: 0; min-width: 270px; font-size: 8.5pt; overflow: hidden; }
  .meta td { padding: 4px 9px; border-bottom: 1px solid var(--line-soft); vertical-align: top; }
  .meta tr:last-child td { border-bottom: 0; }
  .meta td.k { background: #f7f9fb; color: var(--muted); font-weight: 600; white-space: nowrap; width: 1%; }
  .meta td.v { color: var(--ink); font-weight: 600; }
  .lbl-ar { display: block; font-size: 7pt; font-weight: 500; color: #94a3b8; }

  /* ---------- Section headings ---------- */
  .section { margin-top: 14px; }
  .section-title { display: flex; align-items: center; gap: 8px; font-size: 10pt; font-weight: 800; color: var(--accent); text-transform: uppercase; letter-spacing: .6px; margin: 0 0 6px; page-break-after: avoid; break-after: avoid; }
  .section-title::before { content: ""; width: 4px; height: 13px; background: var(--gold); border-radius: 1px; }

  /* ---------- KPI cards ---------- */
  .kpis { display: grid; grid-template-columns: repeat(var(--kpi-cols, 4), 1fr); gap: 8px; page-break-inside: avoid; break-inside: avoid; }
  .kpi { border: 1px solid var(--line); border-top: 3px solid var(--accent-2); border-radius: 4px; padding: 7px 10px; background: #fff; }
  .kpi.pos { border-top-color: var(--pos); }
  .kpi.neg { border-top-color: var(--neg); }
  .kpi-label { font-size: 7.5pt; font-weight: 700; color: var(--muted); text-transform: uppercase; letter-spacing: .5px; }
  .kpi-value { font-size: 13pt; font-weight: 800; color: var(--ink); margin-top: 2px; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .kpi.pos .kpi-value { color: var(--pos); }
  .kpi.neg .kpi-value { color: var(--neg); }
  .kpi-hint { font-size: 7.5pt; color: var(--muted); margin-top: 1px; }
  .cur { font-size: .62em; font-weight: 700; color: var(--muted); margin-inline-start: 3px; }

  /* ---------- Data tables ---------- */
  table.data { width: 100%; border-collapse: collapse; font-size: 8.5pt; table-layout: fixed; }
  table.data thead { display: table-header-group; }
  table.data tfoot { display: table-footer-group; }
  table.data th { background: var(--accent); color: #fff; font-weight: 700; font-size: 7.8pt; text-transform: uppercase; letter-spacing: .4px; padding: 6px 7px; text-align: start; border: 1px solid var(--accent); }
  table.data td { padding: 5px 7px; border-bottom: 1px solid var(--line-soft); vertical-align: top; word-wrap: break-word; overflow-wrap: anywhere; }
  table.data tr { page-break-inside: avoid; break-inside: avoid; }
  table.data tbody tr.row:nth-of-type(even) td { background: var(--zebra); }
  table.data .num { text-align: end; font-variant-numeric: tabular-nums; white-space: nowrap; }
  table.data .center { text-align: center; }
  table.data .sn { width: 34px; text-align: center; color: var(--muted); }
  table.data tr.group td { background: var(--accent-soft) !important; color: var(--accent); font-weight: 800; border-top: 1px solid var(--line); border-bottom: 1px solid var(--line); padding-top: 5px; padding-bottom: 5px; }
  table.data tr.group .count { float: inline-end; font-weight: 600; color: var(--muted); font-size: 7.5pt; }
  table.data tr.subtotal td { font-weight: 700; background: #fbfcfd !important; border-top: 1px solid #b6c3d1; border-bottom: 1px solid var(--line); }
  table.data tr.grand td { font-weight: 800; color: var(--ink); background: #f1f5f9 !important; border-top: 1.5px solid var(--accent); border-bottom: 3px double var(--accent); font-size: 9pt; padding-top: 7px; padding-bottom: 7px; }
  .pos { color: var(--pos); }
  .neg { color: var(--neg); }
  .badge { display: inline-block; padding: 1px 6px; border-radius: 3px; font-size: 7pt; font-weight: 700; text-transform: uppercase; letter-spacing: .3px; background: #eef2f7; color: #334155; border: 1px solid #dde4ec; }
  .badge.pos { background: #ecfdf3; color: var(--pos); border-color: #c9eed7; }
  .badge.neg { background: #fef2f2; color: var(--neg); border-color: #f6d0d0; }
  .empty { text-align: center; color: var(--muted); padding: 18px !important; font-style: italic; }
  .table-caption { font-size: 7.5pt; color: var(--muted); margin-top: 4px; text-align: end; }

  /* ---------- Statements ---------- */
  table.stmt { width: 100%; border-collapse: collapse; font-size: 9pt; }
  table.stmt th { text-align: end; font-size: 7.8pt; text-transform: uppercase; letter-spacing: .4px; color: var(--muted); border-bottom: 1.5px solid var(--accent); padding: 5px 8px; }
  table.stmt th:first-child { text-align: start; }
  table.stmt td { padding: 5px 8px; border-bottom: 1px solid var(--line-soft); }
  table.stmt td.amt { text-align: end; font-variant-numeric: tabular-nums; white-space: nowrap; width: 20%; }
  table.stmt td.ref { width: 34px; color: var(--muted); font-weight: 700; text-align: center; }
  table.stmt tr { page-break-inside: avoid; break-inside: avoid; }
  table.stmt tr.header td { background: var(--accent-soft); color: var(--accent); font-weight: 800; text-transform: uppercase; font-size: 8pt; letter-spacing: .5px; border-bottom: 1px solid var(--line); }
  table.stmt tr.subtotal td { font-weight: 700; border-top: 1px solid #94a3b8; }
  table.stmt tr.total td { font-weight: 800; font-size: 10pt; color: var(--ink); border-top: 1.5px solid var(--accent); border-bottom: 3px double var(--accent); background: #f8fafc; }
  table.stmt tr.spacer td { border: 0; height: 6px; padding: 0; }
  .indent-1 { padding-inline-start: 22px !important; }
  .indent-2 { padding-inline-start: 38px !important; }

  /* ---------- Highlight ---------- */
  .highlight { display: flex; justify-content: space-between; align-items: center; border: 1.5px solid var(--accent); border-radius: 5px; padding: 11px 16px; background: var(--accent-soft); page-break-inside: avoid; break-inside: avoid; }
  .highlight.pos { border-color: var(--pos); background: #f0fbf4; }
  .highlight.neg { border-color: var(--neg); background: #fdf3f3; }
  .highlight .h-label { font-size: 10.5pt; font-weight: 800; color: var(--ink); text-transform: uppercase; letter-spacing: .5px; }
  .highlight .h-caption { font-size: 8pt; color: var(--muted); margin-top: 2px; }
  .highlight .h-value { font-size: 17pt; font-weight: 800; font-variant-numeric: tabular-nums; }

  /* ---------- Notes & signatures ---------- */
  .notes { border-inline-start: 3px solid var(--gold); background: #fcfaf6; padding: 7px 11px; font-size: 8.3pt; color: #475569; page-break-inside: avoid; break-inside: avoid; }
  .notes ul { margin: 3px 0 0; padding-inline-start: 16px; }
  .signatures { display: grid; grid-template-columns: repeat(var(--sig-cols, 3), 1fr); gap: 28px; margin-top: 34px; page-break-inside: avoid; break-inside: avoid; }
  .sig-line { border-top: 1px solid #475569; padding-top: 5px; font-size: 8.3pt; font-weight: 700; color: var(--ink); }
  .sig-sub { font-size: 7.3pt; font-weight: 500; color: var(--muted); margin-top: 1px; }
  .end-mark { text-align: center; margin-top: 18px; font-size: 7.5pt; letter-spacing: 2px; color: #94a3b8; text-transform: uppercase; }
  .footer-note { margin-top: 6px; text-align: center; font-size: 7.3pt; color: #94a3b8; }
`;

const renderLetterhead = (ctx: ReportContext) => {
  const b = ctx.business;
  const address = formatBusinessAddress(b);
  const contacts = [
    b.phone ? `<span>${escapeHtml(en('phone'))}: ${escapeHtml(b.phone)}</span>` : '',
    b.email ? `<span>${escapeHtml(b.email)}</span>` : '',
  ].filter(Boolean).join('');
  const taxBits = [
    b.vatNo ? `<span><b>${escapeHtml(b.taxName && b.taxName !== 'VAT' ? `${b.taxName} No.` : en('vatNo'))}</b> ${escapeHtml(b.vatNo)} <span class="lbl-ar" style="display:inline;margin-inline-start:4px">${escapeHtml(ar('vatNo'))}</span></span>` : '',
    b.crNo ? `<span><b>${escapeHtml(en('crNo'))}</b> ${escapeHtml(b.crNo)} <span class="lbl-ar" style="display:inline;margin-inline-start:4px">${escapeHtml(ar('crNo'))}</span></span>` : '',
  ].filter(Boolean);

  return `
  <header class="letterhead">
    <div class="biz">
      ${(b.headerLines || []).map(l => `<div class="biz-lines">${escapeHtml(l)}</div>`).join('')}
      <h2 class="biz-name">${escapeHtml(b.name)}</h2>
      ${address ? `<div class="biz-address">${escapeHtml(address)}</div>` : ''}
      ${contacts ? `<div class="biz-contact">${contacts}</div>` : ''}
    </div>
    ${b.logoUrl ? `<div class="logo-box"><img src="${escapeHtml(b.logoUrl)}" alt="logo"/></div>` : ''}
  </header>
  ${taxBits.length ? `<div class="tax-band">${taxBits.join('<span class="sep">•</span>')}</div>` : '<div class="tax-band" style="padding:0;border-bottom:0"></div>'}`;
};

const renderTitleBlock = (doc: ReportDocument, ctx: ReportContext, reference: string, at: Date) => {
  const rows: [string, string][] = [];
  const period = formatPeriod(doc.period);
  if (period) rows.push([biLabel('period'), escapeHtml(period)]);
  rows.push([biLabel('reference'), escapeHtml(reference)]);
  rows.push([biLabel('generatedOn'), escapeHtml(fmtDate(at, 'dd MMM yyyy, hh:mm a'))]);
  if (ctx.generatedBy) rows.push([biLabel('generatedBy'), escapeHtml(ctx.generatedBy)]);
  if (ctx.branchName) rows.push([biLabel('branch'), escapeHtml(ctx.branchName)]);
  rows.push([biLabel('currency'), escapeHtml(ctx.currency)]);
  for (const m of doc.meta || []) rows.push([`<span class="lbl-en">${escapeHtml(m.label)}</span>`, escapeHtml(m.value)]);

  return `
  <section class="title-block">
    <div class="title-left">
      <div class="doc-kicker">${escapeHtml(doc.code ? `${doc.code} • Report` : 'Report')}</div>
      <h1 class="doc-title">${escapeHtml(doc.title)}</h1>
      ${doc.titleAlt ? `<div class="doc-title-alt">${escapeHtml(doc.titleAlt)}</div>` : ''}
      ${doc.subtitle ? `<div class="doc-subtitle">${escapeHtml(doc.subtitle)}</div>` : ''}
    </div>
    <table class="meta">${rows.map(([k, v]) => `<tr><td class="k">${k}</td><td class="v">${v}</td></tr>`).join('')}</table>
  </section>`;
};

const renderKpis = (items: ReportKpi[], ctx: ReportContext, title?: string) => {
  const cols = Math.min(Math.max(items.length, 1), 4);
  return `
  <section class="section">
    ${title ? `<h3 class="section-title">${escapeHtml(title)}</h3>` : ''}
    <div class="kpis" style="--kpi-cols:${cols}">
      ${items.map(k => {
        const numeric = typeof k.value === 'number';
        const tone = numeric && k.tone ? resolveTone(k.tone, k.value as number) : (k.tone && k.tone !== 'auto' ? k.tone : 'neutral');
        const val = numeric ? formatValue(k.value, k.format || 'currency', ctx) : escapeHtml(k.value);
        const cur = numeric && (k.format || 'currency') === 'currency' ? `<span class="cur">${escapeHtml(ctx.currency)}</span>` : '';
        return `<div class="kpi ${toneClass(tone)}"><div class="kpi-label">${escapeHtml(k.label)}</div><div class="kpi-value">${val}${cur}</div>${k.hint ? `<div class="kpi-hint">${escapeHtml(k.hint)}</div>` : ''}</div>`;
      }).join('')}
    </div>
  </section>`;
};

const renderTable = (table: ReportTable, ctx: ReportContext) => {
  const serial = table.serial !== false;
  const cols = table.columns;
  const weightSum = cols.reduce((s, c) => s + (c.width || 1), 0);
  const colgroup = `<colgroup>${serial ? '<col style="width:34px"/>' : ''}${cols.map(c => `<col style="width:${(((c.width || 1) / weightSum) * 100).toFixed(2)}%"/>`).join('')}</colgroup>`;
  const alignClass = (c: typeof cols[number]) => (c.align === 'center' ? 'center' : (c.align === 'right' || (!c.align && isNumericFormat(c.format))) ? 'num' : '');
  const curSuffix = (c: typeof cols[number]) => (c.format === 'currency' ? ` <span style="opacity:.75;font-weight:600">(${escapeHtml(ctx.currency)})</span>` : '');

  const head = `<thead><tr>${serial ? '<th class="sn">#</th>' : ''}${cols.map(c => `<th class="${alignClass(c)}">${escapeHtml(c.header)}${curSuffix(c)}</th>`).join('')}</tr></thead>`;
  const span = cols.length + (serial ? 1 : 0);
  const rows = buildTableRows(table);

  // Label of total rows spans all leading non-total columns.
  const firstTotalIdx = cols.findIndex(c => c.total);
  const labelSpan = (firstTotalIdx === -1 ? cols.length : firstTotalIdx) + (serial ? 1 : 0);

  const totalRow = (cls: string, label: string, sums: Record<string, number>) => {
    if (labelSpan === 0) return '';
    const cells = cols.slice(firstTotalIdx === -1 ? cols.length : firstTotalIdx).map(c => {
      if (!c.total) return '<td></td>';
      const v = sums[c.key] || 0;
      const tone = c.colorize ? toneClass(resolveTone('auto', v)) : '';
      return `<td class="${alignClass(c) || 'num'} ${tone}">${escapeHtml(formatValue(v, c.format, ctx))}</td>`;
    }).join('');
    return `<tr class="${cls}"><td colspan="${labelSpan}">${escapeHtml(label)}</td>${cells}</tr>`;
  };

  const body = rows.length === 0
    ? `<tr><td class="empty" colspan="${span}">${escapeHtml(table.emptyText || en('noRecords'))}</td></tr>`
    : rows.map(r => {
      if (r.kind === 'group') return `<tr class="group"><td colspan="${span}">${escapeHtml(r.label)}<span class="count">${r.count} ${escapeHtml(en('records'))}</span></td></tr>`;
      if (r.kind === 'subtotal') return totalRow('subtotal', r.label, r.sums);
      if (r.kind === 'grand') return totalRow('grand', r.label, r.sums);
      return `<tr class="row">${serial ? `<td class="sn">${r.serial}</td>` : ''}${cols.map(c => {
        const raw = c.value(r.row);
        const text = escapeHtml(formatValue(raw, c.format, ctx, true));
        const tone = c.colorize && isNumericFormat(c.format) ? toneClass(resolveTone('auto', toNumber(raw))) : '';
        const badgeTone = c.badge?.(r.row);
        const content = badgeTone && text ? `<span class="badge ${toneClass(badgeTone)}">${text}</span>` : text;
        return `<td class="${alignClass(c)} ${tone}">${content}</td>`;
      }).join('')}</tr>`;
    }).join('');

  return `
  <section class="section">
    ${table.title ? `<h3 class="section-title">${escapeHtml(table.title)}</h3>` : ''}
    <table class="data">${colgroup}${head}<tbody>${body}</tbody></table>
    ${table.rows.length ? `<div class="table-caption">${escapeHtml(en('records'))}: ${table.rows.length}</div>` : ''}
  </section>`;
};

const renderStatement = (s: ReportStatement, ctx: ReportContext) => {
  const hasRef = s.lines.some(l => l.ref);
  const head = `<tr>${hasRef ? '<th style="text-align:center">#</th>' : ''}<th>${escapeHtml('Description')}</th>${s.valueHeaders.map(h => `<th>${escapeHtml(h)} <span style="font-weight:600">(${escapeHtml(ctx.currency)})</span></th>`).join('')}</tr>`;
  const body = s.lines.map(l => {
    const kind = l.kind || 'line';
    if (kind === 'spacer') return `<tr class="spacer"><td colspan="${s.valueHeaders.length + 1 + (hasRef ? 1 : 0)}"></td></tr>`;
    if (kind === 'header') return `<tr class="header">${hasRef ? '<td></td>' : ''}<td colspan="${s.valueHeaders.length + 1}">${escapeHtml(l.label)}</td></tr>`;
    const cells = s.valueHeaders.map((_, i) => {
      const v = l.values?.[i];
      if (v === null || v === undefined) return '<td class="amt"></td>';
      const tone = l.tone ? toneClass(resolveTone(l.tone, v)) : '';
      return `<td class="amt ${tone}">${escapeHtml(formatValue(v, s.format || 'currency', ctx))}</td>`;
    }).join('');
    return `<tr class="${kind}">${hasRef ? `<td class="ref">${escapeHtml(l.ref || '')}</td>` : ''}<td class="indent-${l.indent || 0}">${escapeHtml(l.label)}</td>${cells}</tr>`;
  }).join('');
  return `
  <section class="section">
    ${s.title ? `<h3 class="section-title">${escapeHtml(s.title)}</h3>` : ''}
    <table class="stmt"><thead>${head}</thead><tbody>${body}</tbody></table>
  </section>`;
};

const renderSection = (s: ReportSection, ctx: ReportContext): string => {
  switch (s.type) {
    case 'kpis': return renderKpis(s.items, ctx, s.title);
    case 'table': return renderTable(s.table, ctx);
    case 'statement': return renderStatement(s.statement, ctx);
    case 'highlight': {
      const tone = resolveTone(s.tone, s.value);
      return `<section class="section"><div class="highlight ${toneClass(tone)}"><div><div class="h-label">${escapeHtml(s.label)}</div>${s.caption ? `<div class="h-caption">${escapeHtml(s.caption)}</div>` : ''}</div><div class="h-value ${toneClass(tone)}">${escapeHtml(formatValue(s.value, s.format || 'currency', ctx))}<span class="cur">${escapeHtml(ctx.currency)}</span></div></div></section>`;
    }
    case 'note':
      return `<section class="section"><div class="notes">${s.title ? `<b>${escapeHtml(s.title)}</b><br/>` : ''}${escapeHtml(s.text)}</div></section>`;
    default: return '';
  }
};

const renderSignatures = (doc: ReportDocument, ctx: ReportContext) => {
  if (!doc.signatures) return '';
  const defaults: { en: string; ar: string }[] = [
    { en: en('preparedBy'), ar: ar('preparedBy') },
    { en: en('reviewedBy'), ar: ar('reviewedBy') },
    { en: en('approvedBy'), ar: ar('approvedBy') },
  ];
  const items = Array.isArray(doc.signatures) ? doc.signatures.map(s => ({ en: s, ar: '' })) : defaults;
  return `<div class="signatures" style="--sig-cols:${items.length}">${items.map((s, i) => `
    <div><div class="sig-line">${escapeHtml(s.en)}${s.ar ? ` <span class="lbl-ar" style="display:inline">${escapeHtml(s.ar)}</span>` : ''}</div>
    <div class="sig-sub">${i === 0 && ctx.generatedBy ? escapeHtml(ctx.generatedBy) + ' • ' : ''}${escapeHtml(en('signature'))}</div></div>`).join('')}
  </div>`;
};

export interface RenderedHtml {
  html: string;
  reference: string;
  orientation: 'portrait' | 'landscape';
  footerLeft: string;
}

export const renderReportHTML = (doc: ReportDocument, ctx: ReportContext, mode: HtmlRenderMode = 'print'): RenderedHtml => {
  const at = ctx.generatedAt || new Date();
  const reference = buildReference(doc, at);
  const orientation = resolveOrientation(doc);
  const rtl = isRTL(ctx.language);
  const footerLeft = `${ctx.business.name} — ${doc.title}`;

  const notes = doc.notes?.length
    ? `<section class="section"><div class="notes"><b>${escapeHtml(en('notes'))} · ${escapeHtml(ar('notes'))}</b><ul>${doc.notes.map(n => `<li>${escapeHtml(n)}</li>`).join('')}</ul></div></section>`
    : '';

  const html = `<!DOCTYPE html>
<html lang="${rtl ? 'ar' : 'en'}" dir="${rtl ? 'rtl' : 'ltr'}">
<head>
<meta charset="UTF-8"/>
<title>${escapeHtml(`${doc.title} - ${ctx.business.name}`)}</title>
<style>${css(orientation, mode, footerLeft, reference)}</style>
</head>
<body>
  <div class="page">
    ${renderLetterhead(ctx)}
    ${renderTitleBlock(doc, ctx, reference, at)}
    ${doc.sections.map(s => renderSection(s, ctx)).join('')}
    ${notes}
    ${renderSignatures(doc, ctx)}
    <div class="end-mark">— End of Report · نهاية التقرير —</div>
    <div class="footer-note">${escapeHtml(LABELS.systemGenerated[0])} ${escapeHtml(LABELS.systemGenerated[1])}${ctx.appName ? ` · ${escapeHtml(ctx.appName)}` : ''}</div>
  </div>
</body>
</html>`;

  return { html, reference, orientation, footerLeft };
};
