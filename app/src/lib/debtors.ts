/*
  Who owes what, with names matched.

  Staff debt is typed by hand at each closing ("Neema", "nema", "NEEMA ",
  "deni la Neema"), so the same person turns up under several spellings. The
  report, the PDF, the WhatsApp text and Bermi AI all group them here, so they
  always agree on one person and one total.
*/

export interface DebtItem { name: string; amount: number; date: string; business?: string }

export interface Debtor {
  /** The spelling used most often, capitalised. */
  name: string;
  total: number;
  times: number;
  first: string;
  last: string;
  /** Other spellings that were counted as this person. */
  spellings: string[];
  businesses: string[];
  /** Owed three or more times in the period. */
  repeat: boolean;
  /** Each amount with its date, oldest first. */
  entries: { date: string; amount: number }[];
}

const FILLER = new Set(['deni', 'debt', 'la', 'ya', 'of', 'for', 'mdaiwa', 'anadaiwa']);

export function normaliseName(raw: string): string {
  const words = raw.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/).filter(Boolean);
  while (words.length > 1 && FILLER.has(words[0])) words.shift();
  return words.join(' ');
}

function editDistance(a: string, b: string): number {
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

/** A small typo of the same name: same first letter, one or two letters off. */
function typo(a: string, b: string): boolean {
  if (!a || !b || a[0] !== b[0]) return false;
  const len = Math.max(a.length, b.length);
  const tol = len >= 8 ? 2 : len >= 4 ? 1 : 0;
  return tol > 0 && editDistance(a, b) <= tol;
}

/** Same person's name, allowing a small typo in a word but never in an initial ("John K" ≠ "John M"). */
function sameName(a: string, b: string): boolean {
  if (a === b) return true;
  const x = a.split(' '), y = b.split(' ');
  if (x.length !== y.length) return false;
  return x.every((w, i) => w === y[i] || (w.length >= 4 && y[i].length >= 4 && typo(w, y[i])));
}

const title = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase());

export function groupDebtors(items: DebtItem[], unnamed = 'Unnamed'): Debtor[] {
  // Each distinct spelling once, the most frequent first so it anchors its group.
  const byKey = new Map<string, { key: string; items: DebtItem[]; raw: Map<string, number> }>();
  for (const it of items) {
    if (!(Number(it.amount) > 0)) continue;
    const key = normaliseName(it.name || '') || '';
    const e = byKey.get(key) || { key, items: [] as DebtItem[], raw: new Map<string, number>() };
    e.items.push(it);
    const shown = (it.name || '').trim() || unnamed;
    e.raw.set(shown, (e.raw.get(shown) || 0) + 1);
    byKey.set(key, e);
  }
  const keys = [...byKey.values()].sort((a, b) => b.items.length - a.items.length || a.key.localeCompare(b.key));

  const groups: { anchor: string; members: typeof keys }[] = [];
  const multi = (k: string) => k.includes(' ');
  for (const k of keys) {
    if (!k.key) { groups.push({ anchor: '', members: [k] }); continue; }
    // 1. a typo of an existing person
    let target = groups.find((g) => g.anchor && sameName(g.anchor, k.key));
    // 2. "Neema" and "Neema Juma": only when exactly one longer/shorter name fits
    if (!target) {
      const first = k.key.split(' ')[0];
      const fits = groups.filter((g) => g.anchor && g.anchor !== k.key && (
        (!multi(k.key) && multi(g.anchor) && (g.anchor.split(' ')[0] === first || typo(g.anchor.split(' ')[0], first))) ||
        (multi(k.key) && !multi(g.anchor) && (g.anchor === first || typo(g.anchor, first)))));
      // Two different people share that first name ("John K", "John M"): leave "John" on its own.
      const firstOf = (x: string) => x.split(' ')[0];
      const sharing = new Set(keys.filter((o) => multi(o.key) && (firstOf(o.key) === first || typo(firstOf(o.key), first)))
        .map((o) => o.key.split(' ').slice(1).join(' ')));
      if (fits.length === 1 && sharing.size <= 1) target = fits[0];
    }
    if (target) target.members.push(k);
    else groups.push({ anchor: k.key, members: [k] });
  }

  return groups.map((g) => {
    const all = g.members.flatMap((m) => m.items);
    const raw = new Map<string, number>();
    for (const m of g.members) for (const [s, n] of m.raw) raw.set(s, (raw.get(s) || 0) + n);
    const ranked = [...raw].sort((a, b) => b[1] - a[1]);
    const display = g.anchor ? title(normaliseName(ranked[0][0])) : unnamed;
    const dates = all.map((i) => i.date).sort();
    const spellings = [...new Set(ranked.map(([s]) => s.trim()).filter((s) => g.anchor && title(normaliseName(s)) !== display))];
    return {
      name: display,
      total: all.reduce((s, i) => s + Number(i.amount), 0),
      times: all.length,
      first: dates[0],
      last: dates[dates.length - 1],
      spellings,
      businesses: [...new Set(all.map((i) => i.business).filter((b): b is string => !!b))],
      repeat: all.length >= 3,
      entries: all.map((i) => ({ date: i.date, amount: Number(i.amount) })).sort((a, b) => a.date.localeCompare(b.date)),
    };
  }).sort((a, b) => b.total - a.total);
}

/** Does a typed name refer to this debtor (for "how much does nema owe")? */
export function sameDebtor(typed: string, d: Debtor): boolean {
  const k = normaliseName(typed);
  if (!k) return false;
  const names = [d.name, ...d.spellings].map(normaliseName);
  return names.some((n) => sameName(n, k) || n.split(' ')[0] === k || typo(n.split(' ')[0], k));
}
