// Shared print styling for everything Bermi puts on paper. One visual
// language across the blank stock sheet, the daily closing report and the
// financial report: a dark title band, hairline tables with tinted headers,
// tabular figures, and a Bermi footer.
//
// Print quirk worth knowing: browsers strip background colours when printing
// unless print-color-adjust is forced, which would flatten every tinted row
// into white. Hence the exact/-webkit rules below.

import type { Lang } from './types';

export const SLOGAN: Record<Lang, string> = {
  en: 'Your business. One system.',
  sw: 'Biashara yako. Mfumo mmoja.',
};

export function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function printCss(orientation: 'portrait' | 'landscape' = 'portrait'): string {
  return `
  @page { size: A4 ${orientation}; margin: 11mm 10mm 14mm; }
  *, *::before, *::after { box-sizing: border-box; print-color-adjust: exact; -webkit-print-color-adjust: exact; }

  :root {
    --ink: #14161c;
    --ink2: #4a4f5c;
    --ink3: #878d9c;
    --line: #dfe2ea;
    --line2: #eef0f5;
    /* Table rules print darker than screen hairlines: at 96dpi a #eef0f5 line
       is invisible on paper, which is how a "clean" sheet becomes an unusable
       one the moment someone actually prints it. */
    --rule: #b9bfcc;
    --tint: #f6f7fa;
    --brand: #4b3fd6;
    --ok: #067a4b;
    --bad: #c0322b;
    --warn: #9a6a06;
  }

  body {
    font-family: "Inter", "Helvetica Neue", Arial, sans-serif;
    color: var(--ink);
    margin: 0;
    font-size: 9.6px;
    line-height: 1.45;
    -webkit-font-smoothing: antialiased;
  }

  /* --- masthead --- */
  .mast { display: flex; justify-content: space-between; align-items: flex-end; gap: 20px;
          background: var(--ink); color: #fff; border-radius: 8px; padding: 13px 16px; margin-bottom: 4px; }
  .mast .biz { font-size: 17px; font-weight: 800; letter-spacing: -0.35px; line-height: 1.1; }
  .mast .meta { font-size: 9.5px; color: rgba(255,255,255,.66); margin-top: 3px; font-weight: 500; }
  .mast .right { text-align: right; flex-shrink: 0; }
  .mast .kind { font-size: 10px; font-weight: 700; letter-spacing: 1.1px; text-transform: uppercase; color: rgba(255,255,255,.9); }
  .badge { display: inline-block; margin-top: 6px; font-size: 8.5px; font-weight: 800; letter-spacing: 0.8px;
           text-transform: uppercase; padding: 3px 8px; border-radius: 99px; background: rgba(255,255,255,.14); color: #fff; }
  .badge.ok { background: #067a4b; }
  .badge.warn { background: #9a6a06; }
  .badge.bad { background: #c0322b; }

  h2 { font-size: 8.8px; text-transform: uppercase; letter-spacing: 1px; margin: 15px 0 6px;
       color: var(--ink3); font-weight: 800; }

  /* --- KPI grid --- */
  .kpis { display: grid; gap: 7px; }
  .kpi { border: 1px solid var(--line); border-radius: 7px; padding: 9px 11px; background: #fff; }
  .kpi .k { font-size: 7.8px; text-transform: uppercase; letter-spacing: 0.6px; color: var(--ink3); font-weight: 700; }
  .kpi .v { font-size: 13.5px; font-weight: 800; margin-top: 4px; letter-spacing: -0.3px;
            font-variant-numeric: tabular-nums; }

  /* --- tables ---
     Ruled both ways. A sheet that is filled in by hand needs a column line as
     much as a row line: without one, a figure written in the "sold" column
     drifts into "remain" by the third page, and the person keying it in
     afterwards has to guess. Screens can get away with horizontal rules only;
     paper cannot. */
  table { width: 100%; border-collapse: separate; border-spacing: 0; border: 1px solid var(--rule);
          border-radius: 7px; overflow: hidden; }
  th, td { padding: 5px 8px; text-align: left;
           border-bottom: 1px solid var(--rule); border-right: 1px solid var(--rule); }
  th:last-child, td:last-child { border-right: none; }
  thead th { background: var(--tint); font-size: 7.8px; text-transform: uppercase; letter-spacing: 0.6px;
             color: var(--ink2); font-weight: 800; border-bottom: 1.4px solid var(--ink3); }
  th.n, td.n { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
  tbody tr:last-child td { border-bottom: none; }
  td.b { font-weight: 700; }
  td.muted { color: var(--ink3); }
  .ok { color: var(--ok); }
  .bad { color: var(--bad); }
  .warn { color: var(--warn); }
  .brand { color: var(--brand); }
  /* The badge shares the ok/warn/bad names but paints them as its background,
     so its own white text has to win over the semantic colour rules above. */
  .badge, .badge.ok, .badge.warn, .badge.bad { color: #fff; }

  tr.group td { background: #eceef4; font-weight: 800; font-size: 8.2px; letter-spacing: 0.9px;
                text-transform: uppercase; color: var(--ink2); padding: 5px 8px; }
  tr.sub td { background: #fbfbfd; font-size: 8.4px; font-weight: 700; color: var(--ink2); }
  tr.tot td { background: var(--ink); color: #fff; font-weight: 800; font-size: 9.6px; }
  tr.tot td.n { color: #fff; }

  /* blank cells the counter fills in by hand — including on the dark total
     row, where a dark box would leave nowhere to write the grand total. */
  td.fill { background: #fff; height: 21px; }
  tr.tot td.fill { background: #fff; }

  .cols { display: flex; gap: 13px; align-items: flex-start; }
  .cols > * { flex: 1; min-width: 0; }

  .rail { border: 1px solid var(--rule); border-radius: 7px; overflow: hidden; }
  .rail .row { display: flex; justify-content: space-between; gap: 12px; padding: 6px 11px;
               border-bottom: 1px solid var(--rule); font-size: 9.6px; }
  .rail .row:last-child { border-bottom: none; }
  .rail .row .k { color: var(--ink2); font-weight: 600; }
  .rail .row .v { font-weight: 800; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .rail .row.strong { background: var(--tint); }

  .chips { display: flex; gap: 20px; flex-wrap: wrap; font-size: 9.4px; color: var(--ink2); }
  .chips b { color: var(--ink); font-size: 10.5px; }

  .note { margin-top: 9px; border-left: 2.5px solid var(--line); padding: 3px 0 3px 9px;
          color: var(--ink2); font-size: 9.2px; }
  .note b { color: var(--ink); }

  .sign { display: flex; gap: 26px; margin-top: 17px; }
  .sign > div { flex: 1; font-size: 8.6px; color: var(--ink3); text-transform: uppercase;
                letter-spacing: 0.6px; font-weight: 700; }
  .sign .line { border-bottom: 1px solid var(--ink3); height: 25px; }

  .foot { margin-top: 15px; border-top: 1px solid var(--line); padding-top: 7px;
          display: flex; justify-content: space-between; font-size: 8.4px; color: var(--ink3); }
  .foot b { color: var(--ink2); font-weight: 700; }

  tr, .kpi, .rail { page-break-inside: avoid; }

  .bar { margin-bottom: 14px; }
  .bar button { font: inherit; font-size: 12px; font-weight: 700; padding: 9px 18px; border-radius: 8px;
                border: none; background: var(--ink); color: #fff; cursor: pointer; }
  @media print { .bar { display: none; } }
`;
}

export function printButton(label = 'Print / Save as PDF'): string {
  return `<div class="bar"><button onclick="window.print()">${label}</button></div>`;
}

export function masthead(opts: {
  business: string;
  meta: string;
  kind: string;
  badge?: { text: string; tone: 'ok' | 'warn' | 'bad' | 'plain' };
}): string {
  const b = opts.badge;
  return `<div class="mast">
    <div>
      <div class="biz">${esc(opts.business)}</div>
      <div class="meta">${esc(opts.meta)}</div>
    </div>
    <div class="right">
      <div class="kind">${esc(opts.kind)}</div>
      ${b ? `<div class="badge ${b.tone === 'plain' ? '' : b.tone}">${esc(b.text)}</div>` : ''}
    </div>
  </div>`;
}

export function footer(business: string, right: string, lang: Lang, label: string): string {
  return `<div class="foot">
    <span><b>${label}</b> — ${SLOGAN[lang]}</span>
    <span>${esc(business)} · ${esc(right)}</span>
  </div>`;
}

/** Opens a print-ready document in a new tab. Returns false if pop-ups are blocked. */
export function openPrintable(html: string): boolean {
  const w = window.open('', '_blank');
  if (!w) return false;
  w.document.write(html);
  w.document.close();
  return true;
}

/* ------------------------------------------------------------------ brand
   The financial report's dressed-up look: the Bermi One mark, the brand blue,
   and the business name centred like the cover of a statement. Scoped to
   body.brand-report so the stock sheet and closing report keep their working
   look. The mark is inline SVG: the report opens through document.write in a
   blank window, where an <img src="/icons/..."> would not load. */

let markSeq = 0;
/** The Bermi One mark (same drawing as public/favicon.svg), with ids unique per copy. */
export function bermiMark(size: number): string {
  const id = `bm${++markSeq}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="60 100 360 312" width="${size}" height="${Math.round(size * 312 / 360)}" role="img" aria-label="Bermi One">
  <defs>
    <linearGradient id="${id}g" x1="0.06" y1="0.94" x2="0.96" y2="0.06">
      <stop offset="0" stop-color="#0433cf"/><stop offset="0.45" stop-color="#0757e8"/><stop offset="1" stop-color="#029dff"/>
    </linearGradient>
    <mask id="${id}m">
      <rect x="0" y="0" width="512" height="512" fill="#fff"/>
      <path d="M232 178 L330 249 a8 8 0 0 1 0 13 L232 337 a8 8 0 0 1 -12 -6 L220 184 a8 8 0 0 1 12 -6 Z" fill="#000" stroke="#000" stroke-width="26" stroke-linejoin="round"/>
    </mask>
  </defs>
  <g fill="url(#${id}g)" mask="url(#${id}m)">
    <path d="M150 121 a13 13 0 0 1 13 -13 L322 108 a71 71 0 0 1 0 142 L163 250 a13 13 0 0 1 -13 -13 Z"/>
    <path d="M150 275 a13 13 0 0 1 13 -13 L337 262 a71 71 0 0 1 0 142 L163 404 a13 13 0 0 1 -13 -13 Z"/>
  </g>
  <g fill="url(#${id}g)">
    <rect x="86" y="190" width="58" height="58" rx="11"/><rect x="142" y="246" width="52" height="52" rx="10"/><rect x="68" y="266" width="40" height="40" rx="9"/>
  </g>
</svg>`;
}

export function brandCss(): string {
  return `
  body.brand-report {
    --brand: #0757e8; --brand1: #0433cf; --brand2: #029dff; --navy: #0a1f5c;
    --ink: #101a33; --ink2: #475069; --ink3: #8a93a8; --rule: #d9dfeb; --line: #e3e8f2;
    --tint: #eef3ff; --zebra: #f8faff;
    --grad: linear-gradient(90deg, #0433cf 0%, #0757e8 45%, #029dff 100%);
    font-size: 9.7px;
  }
  .brand-report .bar button { background: var(--grad); border-radius: 999px; padding: 10px 22px; box-shadow: 0 6px 18px rgba(7, 87, 232, .25); }

  /* cover */
  .brand-report .cover { position: relative; text-align: center; padding: 20px 24px 16px; margin-bottom: 6px;
    border: 1px solid var(--line); border-radius: 14px; overflow: hidden;
    background: radial-gradient(120% 140% at 50% -40%, #eaf1ff 0%, #ffffff 58%); }
  .brand-report .cover::before { content: ''; position: absolute; left: 0; right: 0; top: 0; height: 4px; background: var(--grad); }
  .brand-report .cover .mark { display: flex; align-items: center; justify-content: center; gap: 8px; }
  .brand-report .cover .word { font-size: 11px; font-weight: 800; letter-spacing: 2.4px; color: var(--navy); }
  .brand-report .cover .word span { color: var(--brand); }
  .brand-report .cover .biz { margin-top: 12px; font-size: 25px; font-weight: 800; letter-spacing: -0.6px; color: var(--ink); line-height: 1.15; }
  /* Solid blue, not gradient-clipped text: PDF printers draw a box around clipped text. */
  .brand-report .cover .title { margin-top: 6px; font-size: 10px; font-weight: 800; letter-spacing: 3.2px; text-transform: uppercase; color: var(--brand); }
  .brand-report .cover .meta { margin-top: 9px; display: inline-flex; gap: 8px; align-items: center; flex-wrap: wrap; justify-content: center;
    font-size: 9.2px; color: var(--ink2); font-weight: 600; }
  .brand-report .cover .meta .dot { width: 3px; height: 3px; border-radius: 50%; background: var(--ink3); }
  .brand-report .cover .pill { font-size: 8.4px; font-weight: 800; letter-spacing: .6px; text-transform: uppercase; color: var(--brand1);
    background: var(--tint); border: 1px solid #d6e3ff; border-radius: 999px; padding: 2px 9px; }
  .brand-report .cover .rule { margin: 13px auto 0; width: 120px; height: 2px; border-radius: 2px; background: var(--grad); }

  /* section headings */
  /* A heading never sits alone at the foot of a page, apart from its table. */
  .brand-report h2 { break-after: avoid; page-break-after: avoid; }
  .brand-report h2 + table, .brand-report h2 + .kpis { break-before: avoid; }
  .brand-report h2 { color: var(--navy); font-size: 9.2px; letter-spacing: 1.6px; margin: 17px 0 8px; display: flex; align-items: center; gap: 8px; }
  .brand-report h2::before { content: ''; width: 14px; height: 3px; border-radius: 2px; background: var(--grad); flex-shrink: 0; }

  /* KPI cards */
  .brand-report .kpi { position: relative; border: 1px solid var(--line); border-radius: 10px; padding: 10px 12px 10px 14px; overflow: hidden;
    background: linear-gradient(180deg, #ffffff 0%, #fbfcff 100%); }
  .brand-report .kpi::before { content: ''; position: absolute; left: 0; top: 0; bottom: 0; width: 3px; background: var(--grad); }
  .brand-report .kpi .k { color: var(--ink3); font-size: 7.6px; letter-spacing: .8px; }
  .brand-report .kpi .v { color: var(--navy); font-size: 14.5px; margin-top: 5px; }
  .brand-report .kpi .v.ok { color: var(--ok); } .brand-report .kpi .v.bad { color: var(--bad); } .brand-report .kpi .v.warn { color: var(--warn); }
  .brand-report .kpi .v.brand { color: var(--brand); }

  .brand-report .chips { gap: 10px; }
  .brand-report .chips > div { border: 1px solid var(--line); border-radius: 999px; padding: 5px 12px; background: #fff; }
  .brand-report .chips b { color: var(--navy); }

  /* tables */
  .brand-report table { border: 1px solid var(--rule); border-radius: 10px; }
  .brand-report th, .brand-report td { border-right: none; border-bottom: 1px solid var(--line); padding: 5.5px 9px; }
  .brand-report thead th { background: var(--tint); color: var(--navy); border-bottom: 1.5px solid #c9d8fb; letter-spacing: .7px; }
  .brand-report tbody tr:nth-child(even) td { background: var(--zebra); }
  .brand-report tr.tot td, .brand-report tbody tr.tot:nth-child(even) td { background: var(--navy); color: #fff; }
  .brand-report td.brand { color: var(--brand); }

  .brand-report .note { border-left-color: var(--brand); background: var(--zebra); border-radius: 0 8px 8px 0; padding: 7px 11px; }

  /* footer */
  .brand-report .bfoot { margin-top: 18px; padding-top: 9px; border-top: 1px solid var(--line); display: flex; justify-content: space-between;
    align-items: center; gap: 12px; font-size: 8.4px; color: var(--ink3); }
  .brand-report .bfoot .l { display: flex; align-items: center; gap: 6px; }
  .brand-report .bfoot b { color: var(--navy); }
  .brand-report .bfoot .r { text-align: right; }
`;
}

export function brandCover(opts: { business: string; title: string; period: string; prepared: string; badge?: string }): string {
  return `<header class="cover">
    <div class="mark">${bermiMark(36)}<div class="word">BERMI <span>ONE</span></div></div>
    <div class="biz">${esc(opts.business)}</div>
    <div class="title">${esc(opts.title)}</div>
    <div class="meta">
      <span>${esc(opts.period)}</span>
      ${opts.badge ? `<span class="pill">${esc(opts.badge)}</span>` : ''}
      <span class="dot"></span>
      <span>${esc(opts.prepared)}</span>
    </div>
    <div class="rule"></div>
  </header>`;
}

export function brandFooter(business: string, right: string, lang: Lang): string {
  return `<footer class="bfoot">
    <span class="l">${bermiMark(14)}<span>${lang === 'sw' ? 'Imeandaliwa na' : 'Prepared with'} <b>Bermi One</b> · bermione.com — ${SLOGAN[lang]}</span></span>
    <span class="r">${esc(business)} · ${esc(right)}</span>
  </footer>`;
}
