// The two things an owner does with a report: print it, or send the gist to
// someone on WhatsApp. Both read the same aggregated ReportData.

import { countryByCode } from './countries';
import { brandCover, brandCss, brandFooter, esc, openPrintable, printButton, printCss } from './printKit';
import { collectedOf, highlightsOf, type ReportData } from './reporting';
import { sameDebtor } from './debtors';
import type { OwedPerson } from './owed';
import type { Lang } from './types';

const T = {
  en: {
    title: 'Financial report', period: 'Period', summary: 'Executive summary',
    sales: 'Total sales', profit: 'Total profit', cashMobile: 'Collected (cash, mobile, bank, to bank)', bankIn: 'Bank', short: 'Short', over: 'Over', sessionExp: 'Session expenses',
    purchases: 'Purchases', otherExp: 'Other expenses', staffDebts: 'Staff debts', losses: 'Losses',
    banked: 'Amount to bank', balance: 'Short / over',
    daily: 'Daily breakdown', date: 'Date', cash: 'Cash', mobile: 'Mobile', sExp: 'S.Exp', sPur: 'S.Purch',
    oExp: 'O.Exp', sDebt: 'S.Debt', total: 'TOTAL',
    lossesTable: 'Losses & damages', topExpenses: 'Top expenses', description: 'Description', amount: 'Amount',
    highlights: 'Key highlights', bestDay: 'Best sales day', avgProfit: 'Avg daily profit', margin: 'Profit margin',
    footer: 'Bermi One', noData: 'No verified closings in this period.', day: 'day', days: 'days', prepared: 'Prepared', downloadPdf: 'Download PDF / Print', businessCol: 'Business',
    whoOwes: 'Staff debt by person', whoHolds: 'Money held by people (unbanked)', held: 'Held / unbanked', whoCredit: 'Customers on credit', credit: 'Customer credit', gapsTitle: 'Short / over by day', countedBy: 'Counted by', stillNow: 'Still now', allBalanced: 'Every closing balanced.', net: 'Net', person: 'Name', times: 'Times', dates: 'Dates', alsoWritten: 'also written', noDebt: 'No staff debt in this period.', timesWord: 'times', timeWord: 'time',
  },
  sw: {
    title: 'Ripoti ya fedha', period: 'Kipindi', summary: 'Muhtasari',
    sales: 'Jumla ya mauzo', profit: 'Jumla ya faida', cashMobile: 'Zilizokusanywa (cash, mobile, bank, ya kupeleka bank)', bankIn: 'Bank', short: 'Pungufu', over: 'Ziada', sessionExp: 'Matumizi ya siku',
    purchases: 'Manunuzi', otherExp: 'Matumizi mengine', staffDebts: 'Madeni ya wafanyakazi', losses: 'Hasara',
    banked: 'Ya kupeleka bank', balance: 'Tofauti',
    daily: 'Uchambuzi wa kila siku', date: 'Tarehe', cash: 'Cash', mobile: 'Mobile', sExp: 'Mat.', sPur: 'Man.',
    oExp: 'Meng.', sDebt: 'Deni', total: 'JUMLA',
    lossesTable: 'Hasara na uharibifu', topExpenses: 'Matumizi makubwa', description: 'Maelezo', amount: 'Kiasi',
    highlights: 'Mambo muhimu', bestDay: 'Siku bora ya mauzo', avgProfit: 'Wastani wa faida', margin: 'Kiwango cha faida',
    footer: 'Bermi One', noData: 'Hakuna closing iliyo verified kipindi hiki.', day: 'siku', days: 'siku', prepared: 'Imeandaliwa', downloadPdf: 'Pakua PDF / Chapisha', businessCol: 'Biashara',
    whoOwes: 'Madeni kwa kila mtu', whoHolds: 'Pesa iliyo kwa watu (haijawekwa)', held: 'Iko kwa watu', whoCredit: 'Wateja wanaodaiwa', credit: 'Mikopo ya wateja', gapsTitle: 'Pungufu / ziada kwa siku', countedBy: 'Imehesabiwa na', stillNow: 'Bado sasa', allBalanced: 'Kila closing imelingana.', net: 'Jumla', person: 'Jina', times: 'Mara', dates: 'Tarehe', alsoWritten: 'pia imeandikwa', noDebt: 'Hakuna deni la mfanyakazi kipindi hiki.', timesWord: 'mara', timeWord: 'mara',
  },
} as const;

/** 1 Nov 2026 / 1 Nov 2026 (sw-TZ month names). */
function prettyDate(iso: string, lang: Lang): string {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString(lang === 'sw' ? 'sw-TZ' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

export function buildComprehensiveReportHtml(data: ReportData, lang: Lang): string {
  const L = T[lang];
  const sym = countryByCode(data.businesses[0]?.country_code || 'TZ').sym;
  const money = (n: number) => sym + ' ' + Math.round(n).toLocaleString('en-US');
  // Nothing recorded reads as a dash, not as a hard zero.
  const money0 = (n: number) => (Math.round(n) ? money(n) : '—');
  const names = data.businesses.map((b) => b.name).join(', ');
  const { totals, days } = data;
  // Staff debt is always part of the report, even when nobody owes anything.
  const showDebts = true;
  const showBalance = Math.round(totals.balance) !== 0;
  // Positive balance: sales the money does not cover (short). Negative: more money than sales (over).
  const shortOver = (n: number) => (Math.round(n) === 0 ? '—' : `${n > 0 ? L.short : L.over} ${money(Math.abs(n))}`);

  const summaryCells: [string, string, string?][] = [
    [L.sales, money0(totals.sales)],
    [L.profit, money0(totals.profit), 'ok'],
    [L.cashMobile, money0(collectedOf(totals))],
    [L.sessionExp, money0(totals.sessionExpenses)],
    ...(showDebts ? ([[L.staffDebts, money0(totals.staffDebts), 'warn']] as [string, string, string?][]) : []),
    ...(totals.credit > 0 ? ([[L.credit, money0(totals.credit), 'warn']] as [string, string, string?][]) : []),
    ...(totals.held > 0 ? ([[L.held, money0(totals.held), 'warn']] as [string, string, string?][]) : []),
    [L.losses, money0(totals.losses), totals.losses > 0 ? 'bad' : undefined],
    [L.banked, money0(totals.banked), 'brand'],
    ...(showBalance ? ([[L.balance, shortOver(totals.balance), 'bad']] as [string, string, string?][]) : []),
  ];

  const dayRows = days
    .map((d) => `<tr>
      <td>${d.date}</td>
      <td class="n b">${money0(d.sales)}</td>
      <td class="n ok">${money0(d.profit)}</td>
      <td class="n">${money0(d.cash)}</td>
      <td class="n">${money0(d.mobile)}</td>
      <td class="n">${money0(d.bankIn)}</td>
      <td class="n">${money0(d.sessionExpenses)}</td>
      ${showDebts ? `<td class="n">${money0(d.staffDebts)}</td>` : ''}
      <td class="n">${money0(d.losses)}</td>
      <td class="n brand">${money0(d.banked)}</td>
      ${showBalance ? `<td class="n ${Math.round(d.balance) === 0 ? 'ok' : 'bad'}">${shortOver(d.balance)}</td>` : ''}
    </tr>`)
    .join('');

  const totalRow = `<tr class="tot">
    <td class="b">${L.total}</td>
    <td class="n">${money0(totals.sales)}</td>
    <td class="n">${money0(totals.profit)}</td>
    <td class="n">${money0(totals.cash)}</td>
    <td class="n">${money0(totals.mobile)}</td>
    <td class="n">${money0(totals.bankIn)}</td>
    <td class="n">${money0(totals.sessionExpenses)}</td>
    ${showDebts ? `<td class="n">${money0(totals.staffDebts)}</td>` : ''}
    <td class="n">${money0(totals.losses)}</td>
    <td class="n">${money0(totals.banked)}</td>
    ${showBalance ? `<td class="n">${shortOver(totals.balance)}</td>` : ''}
  </tr>`;

  const breakdownTable = (title: string, rows: { label: string; amount: number }[]) =>
    rows.length
      ? `<h2>${title}</h2>
        <table>
          <thead><tr><th>${L.description}</th><th class="n">${L.amount}</th></tr></thead>
          <tbody>${rows.map((r) => `<tr><td>${esc(r.label)}</td><td class="n b">${money0(r.amount)}</td></tr>`).join('')}</tbody>
        </table>`
      : '';

  const peopleTable = (title: string, people: ReportData['debtors'], now: OwedPerson[] | undefined, total: number, empty: string) => {
    const nowOf = (name: string) => now?.find((p) => p.name === name || sameDebtor(name, p));
    const showNow = !!now && people.some((d) => (nowOf(d.name)?.settled || 0) > 0);
    return `<h2>${title}</h2>${people.length ? `
    <table>
      <thead><tr><th>${L.person}</th><th class="n">${L.times}</th><th>${L.dates}</th><th class="n">${L.amount}</th>${showNow ? `<th class="n">${L.stillNow}</th>` : ''}</tr></thead>
      <tbody>${people.map((d) => `<tr>
        <td class="b">${esc(d.name)}${d.spellings.length ? ` <span style="color:#888;font-weight:400">(${L.alsoWritten}: ${esc(d.spellings.join(', '))})</span>` : ''}${d.businesses.length ? ` <span style="color:#888;font-weight:400">· ${esc(d.businesses.join(', '))}</span>` : ''}</td>
        <td class="n">${d.times}</td>
        <td>${d.first === d.last ? d.first : `${d.first} → ${d.last}`}</td>
        <td class="n b">${money(d.total)}</td>
        ${showNow ? `<td class="n">${money0(nowOf(d.name)?.outstanding ?? d.total)}</td>` : ''}
      </tr>`).join('')}
      <tr class="tot"><td class="b">${L.total}</td><td class="n">${people.reduce((s, d) => s + d.times, 0)}</td><td></td><td class="n">${money(total)}</td>${showNow ? '<td></td>' : ''}</tr>
      </tbody>
    </table>` : `<div class="note">${empty}</div>`}`;
  };
  const debtTable = peopleTable(L.whoOwes, data.debtors, data.now?.debts, totals.staffDebts, L.noDebt);
  const creditTable = totals.credit > 0 ? peopleTable(L.whoCredit, data.creditors, data.now?.credit, totals.credit, '') : '';
  const holdTable = totals.held > 0 ? peopleTable(L.whoHolds, data.holders, data.now?.held, totals.held, '') : '';
  const shortSum = data.gaps.filter((g) => g.amount > 0).reduce((s, g) => s + g.amount, 0);
  const overSum = data.gaps.filter((g) => g.amount < 0).reduce((s, g) => s - g.amount, 0);
  const gapsTable = `<h2>${L.gapsTitle}</h2>${data.gaps.length ? `
    <table>
      <thead><tr><th>${L.date}</th>${data.businesses.length > 1 ? `<th>${L.businessCol}</th>` : ''}<th>${L.countedBy}</th><th class="n">${L.balance}</th></tr></thead>
      <tbody>${data.gaps.map((g) => `<tr>
        <td>${g.date}</td>${data.businesses.length > 1 ? `<td>${esc(g.business || '')}</td>` : ''}<td>${esc(g.by || '—')}</td>
        <td class="n b ${g.amount > 0 ? 'bad' : ''}">${shortOver(g.amount)}</td></tr>`).join('')}
      <tr class="tot"><td class="b">${L.total}</td>${data.businesses.length > 1 ? '<td></td>' : ''}<td>${L.short} ${money(shortSum)} · ${L.over} ${money(overSum)}</td><td class="n">${shortOver(shortSum - overSum)}</td></tr>
      </tbody>
    </table>` : `<div class="note">${L.allBalanced}</div>`}`;

  const h = highlightsOf(data);

  return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8" />
<title>${esc(names)} — ${L.title}</title>
<style>${printCss('landscape')}${brandCss()}
  .kpis { grid-template-columns: repeat(5, 1fr); }
</style>
</head>
<body class="brand-report">
  ${printButton(L.downloadPdf)}
  ${brandCover({
    business: data.businesses.map((b) => b.name).join(' · '),
    title: L.title,
    period: `${prettyDate(data.from, lang)} – ${prettyDate(data.to, lang)}`,
    badge: `${days.length} ${days.length === 1 ? L.day : L.days}`,
    prepared: `${L.prepared} ${prettyDate(new Date().toISOString().slice(0, 10), lang)}`,
  })}

  ${days.length === 0 ? `<div class="note" style="margin-top:16px">${L.noData}</div>` : `
  <h2>${L.summary}</h2>
  <div class="kpis">
    ${summaryCells.map(([k, v, c]) => `<div class="kpi"><div class="k">${k}</div><div class="v${c ? ' ' + c : ''}">${v}</div></div>`).join('')}
  </div>

  <h2>${L.highlights}</h2>
  <div class="chips">
    <div>${L.bestDay} <b>${h.bestDay ? `${h.bestDay.date} — ${money(h.bestDay.sales)}` : '—'}</b></div>
    <div>${L.avgProfit} <b>${money(h.avgDailyProfit)}</b></div>
    <div>${L.margin} <b>${h.profitMargin}%</b></div>
  </div>

  <h2>${L.daily}</h2>
  <table>
    <thead>
      <tr>
        <th>${L.date}</th><th class="n">${L.sales}</th><th class="n">${L.profit}</th><th class="n">${L.cash}</th><th class="n">${L.mobile}</th><th class="n">${L.bankIn}</th>
        <th class="n">${L.sExp}</th>${showDebts ? `<th class="n">${L.sDebt}</th>` : ''}
        <th class="n">${L.losses}</th><th class="n">${L.banked}</th>${showBalance ? `<th class="n">${L.balance}</th>` : ''}
      </tr>
    </thead>
    <tbody>${dayRows}${totalRow}</tbody>
  </table>

  ${gapsTable}
  ${debtTable}
  ${creditTable}
  ${holdTable}

  <div class="cols" style="margin-top:4px">
    <div>${breakdownTable(L.lossesTable, data.lossBreakdown)}</div>
    <div>${breakdownTable(L.topExpenses, data.expenseBreakdown.slice(0, 10))}</div>
  </div>
  `}

  ${brandFooter(names, `${prettyDate(data.from, lang)} – ${prettyDate(data.to, lang)}`, lang)}
</body>
</html>`;
}

export function openComprehensiveReport(data: ReportData, lang: Lang): boolean {
  return openPrintable(buildComprehensiveReportHtml(data, lang));
}

/** WhatsApp-flavoured plain text — *bold* markers, no HTML. */
export function buildWhatsappSummary(data: ReportData, lang: Lang, money: (n: number) => string): string {
  const L = T[lang];
  const { totals } = data;
  const h = highlightsOf(data);
  const names = data.businesses.map((b) => b.name).join(', ');
  const shortOver = (n: number) => `${n > 0 ? L.short : L.over} ${money(Math.abs(n))}`;
  const out: string[] = [];

  out.push(`*${names}*`);
  out.push(`${L.period}: ${data.from} → ${data.to}`);
  out.push('');
  out.push(`*${L.summary}*`);
  out.push(`${L.sales}: ${money(totals.sales)}`);
  out.push(`${L.profit}: ${money(totals.profit)}`);
  out.push(`${L.cash}: ${money(totals.cash)}`);
  out.push(`${L.mobile}: ${money(totals.mobile)}`);
  if (totals.bankIn) out.push(`${L.bankIn}: ${money(totals.bankIn)}`);
  out.push(`${L.sessionExp}: ${money(totals.sessionExpenses)}`);
  out.push(`${L.staffDebts}: ${money(totals.staffDebts)}`);
  out.push(`${L.losses}: ${money(totals.losses)}`);
  out.push(`${L.banked}: ${money(totals.banked)}`);
  if (Math.round(totals.balance) !== 0) out.push(`${L.balance}: ${shortOver(totals.balance)}`);

  out.push('');
  out.push(`*${L.highlights}*`);
  out.push(`${L.bestDay}: ${h.bestDay ? `${h.bestDay.date} — ${money(h.bestDay.sales)}` : '—'}`);
  out.push(`${L.avgProfit}: ${money(h.avgDailyProfit)}`);
  out.push(`${L.margin}: ${h.profitMargin}%`);

  if (totals.credit > 0) out.splice(out.indexOf(`${L.losses}: ${money(totals.losses)}`), 0, `${L.credit}: ${money(totals.credit)}`);
  if (totals.held > 0) out.splice(out.indexOf(`${L.losses}: ${money(totals.losses)}`), 0, `${L.held}: ${money(totals.held)}`);

  out.push('');
  out.push(`*${L.gapsTitle}*`);
  if (!data.gaps.length) out.push(L.allBalanced);
  for (const g of data.gaps) out.push(`• ${g.date}${g.business ? ` (${g.business})` : ''}: ${shortOver(g.amount)}${g.by ? ` — ${g.by}` : ''}`);

  const nowLine = (now: OwedPerson[] | undefined, name: string) => {
    const n = now?.find((p) => p.name === name || sameDebtor(name, p));
    return n && n.settled > 0 ? `, ${L.stillNow.toLowerCase()} ${money(n.outstanding)}` : '';
  };
  if (data.debtors.length) {
    out.push('');
    out.push(`*${L.whoOwes}*`);
    for (const d of data.debtors) out.push(`• ${d.name}: ${money(d.total)} (${d.times} ${d.times === 1 ? L.timeWord : L.timesWord}${nowLine(data.now?.debts, d.name)})`);
  }
  if (data.creditors.length) {
    out.push('');
    out.push(`*${L.whoCredit}*`);
    for (const d of data.creditors) out.push(`• ${d.name}: ${money(d.total)} (${d.times} ${d.times === 1 ? L.timeWord : L.timesWord}${nowLine(data.now?.credit, d.name)})`);
  }
  if (data.holders.length) {
    out.push('');
    out.push(`*${L.whoHolds}*`);
    for (const d of data.holders) out.push(`• ${d.name}: ${money(d.total)} (${d.times} ${d.times === 1 ? L.timeWord : L.timesWord}${nowLine(data.now?.held, d.name)})`);
  }

  if (data.lossBreakdown.length) {
    out.push('');
    out.push(`*${L.lossesTable}*`);
    for (const r of data.lossBreakdown.slice(0, 3)) out.push(`• ${r.label}: ${money(r.amount)}`);
  }
  if (data.expenseBreakdown.length) {
    out.push('');
    out.push(`*${L.topExpenses}*`);
    for (const r of data.expenseBreakdown.slice(0, 3)) out.push(`• ${r.label}: ${money(r.amount)}`);
  }

  out.push('');
  out.push(`_${L.footer}_`);
  return out.join('\n');
}

export function openWhatsapp(text: string, phone?: string): void {
  const target = phone?.replace(/[^0-9]/g, '');
  const base = target ? `https://wa.me/${target}` : 'https://wa.me/';
  window.open(`${base}?text=${encodeURIComponent(text)}`, '_blank');
}
