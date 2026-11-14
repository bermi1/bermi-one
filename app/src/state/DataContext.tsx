import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { supabase } from '../lib/supabase';
import { useAuth } from './AuthContext';
import { businessDayIso, nextClosingDay, pricedForDay, roundQty, snapshotLine, soldOf, todayIso } from '../lib/calc';
import { logAction, fetchRecentActions, purgeActions, type ActionLogEntry } from '../ontology/actions';
import type { OwedItem, OwedPayment } from '../lib/owed';
import { fetchMySubscription, trialDaysLeft, type Subscription } from '../lib/platform';
import { planByCode, type Plan } from '../lib/plans';
import {
  type AccountId,
  type AccountSettings,
  type Accounts,
  type Business,
  type ClosingItem,
  type ClosingItemKind,
  type EntryKind,
  type LedgerEntry,
  type Lang,
  type Product,
  type Profile,
  type Role,
  type StaffMember,
  type SalonRole,
  type StockSession,
  type SessionLine,
  type Theme,
} from '../lib/types';

interface NewEntryLine {
  kind: EntryKind;
  label: string;
  amount: number;
  account: AccountId;
  /** Who the line is about (holder of the money, person repaying a debt). */
  party?: string | null;
}

/** The book line that carries a closing's expenses, losses, debts and credit as sales (the SQL correction matches it). */
const COVERED_LABEL = 'sales paid out or owed';

/** The held-money SQL adds accounts.held and ledger_entries.party; until then neither is sent. */
const hasHeldBook = (a: Accounts | null | undefined) => !!a && a.held !== undefined && a.held !== null;
/** The balances to write back, without columns the database does not have yet. */
const balanceRow = (a: { cash: number; mobile: number; bank: number; held?: number }, withHeld: boolean) =>
  withHeld ? { cash: a.cash, mobile: a.mobile, bank: a.bank, held: Number(a.held || 0) } : { cash: a.cash, mobile: a.mobile, bank: a.bank };

export interface BusinessSummary {
  business: Business;
  revenue: number;
  opex: number;
  losses: number;
  debt: number;
  net: number;
}

interface DataCtx {
  ready: boolean;
  /** What went wrong on the last load, if anything. Ready does not mean it worked. */
  loadError: string | null;
  /** Try the load again after a failure. */
  reload: () => void;
  profile: Profile | null;
  businesses: Business[];
  activeBusiness: Business | null;
  products: Product[];
  accounts: Accounts | null;
  ledger: LedgerEntry[];
  session: StockSession | null;
  /** One set of alerts for the account: one number, one email, one set of switches. */
  accountSettings: AccountSettings | null;
  updateAccountSettings: (patch: Partial<Omit<AccountSettings, 'owner_id'>>) => Promise<string | null>;
  /** The last verified closings, newest first — what the dashboard reads money from. */
  recentClosings: StockSession[];
  actionLog: ActionLogEntry[];
  staffMembers: StaffMember[];
  /** The account's plan, what it allows, and how long any trial has left. */
  subscription: Subscription | null;
  plan: Plan;
  trialDays: number;
  onTrial: boolean;
  refreshSubscription: () => Promise<void>;

  setLang: (l: Lang) => void;
  setTheme: (t: Theme) => void;
  /**
   * Owner or staff, on THIS device. It used to live on the profile, which
   * meant switching the bar's tablet to staff also flipped the owner's own
   * phone — one account, one flag, every device.
   */
  role: Role;
  /** Leave owner mode. Always allowed; coming back is what takes a secret. */
  lockToStaff: () => void;
  /** Back to owner mode: the owner PIN, or the account password if no PIN is set yet. */
  unlockOwner: (secret: string) => Promise<PinResult>;
  ownerPinSet: boolean;
  setOwnerPin: (pin: string) => Promise<string | null>;
  /**
   * Signed in as a staff account (phone + PIN on their own phone), not as an
   * owner. Fixed to one business and one person: no owner mode, no switching.
   */
  staffAccount: boolean;
  /** Who is working in staff mode on this device, for this business. */
  activeStaff: { id: string; name: string } | null;
  signInStaff: (memberId: string, pin: string) => Promise<PinResult>;
  signOutStaff: () => void;
  setStaffPin: (memberId: string, pin: string) => Promise<string | null>;
  /** Ids of this business's staff who have a PIN and so can sign in. */
  fetchStaffWithPins: () => Promise<Set<string>>;
  displayName: string;

  completeOnboarding: (input: { name: string; type: string; city: string; countryCode: string; answers: Record<string, boolean | null>; lang?: Lang }) => Promise<void>;
  addBusiness: (input: { name: string; type: string; city: string; countryCode: string }) => Promise<string | null>;
  updateBusiness: (patch: Partial<Pick<Business, 'name' | 'city' | 'type' | 'country_code' | 'answers' | 'sms_alerts' | 'auto_report_weekly' | 'auto_report_monthly' | 'alerts_phone' | 'alerts_email' | 'settings'>>) => Promise<void>;
  switchBusiness: (id: string) => Promise<void>;

  updateProductPrice: (productId: string, price: number) => Promise<void>;
  reorderProducts: (orderedIds: string[]) => Promise<void>;
  /** Negative qty takes stock back off. Returns NOT_ENOUGH:<name>:<available> when that is more than there is. */
  addStock: (productId: string, qty: number) => Promise<string | null>;
  /** Owner correction of a product's added figure for the live day. TOO_LOW:<name>:<lowest> when refused. */
  setAddedStock: (productId: string, value: number) => Promise<string | null>;
  /** Reverse a transfer: back to the sender, off the receiver. */
  undoTransfer: (transferId: string) => Promise<string | null>;
  addProduct: (input: { name: string; cat: string; unit: string; price: number; profit: number; low: number }) => Promise<void>;
  addProductsBulk: (rows: { name: string; cat: string; unit: string; cost: number; price: number; profit: number; opening: number; low: number }[]) => Promise<void>;
  updateProductFields: (productId: string, patch: Partial<Pick<Product, 'name' | 'cat' | 'unit' | 'price' | 'profit' | 'low' | 'opening'>>) => Promise<void>;
  /** Permanently removes a product from the stock list. */
  deleteProduct: (productId: string) => Promise<void>;

  setClosingCount: (productId: string, qty: number | null) => Promise<void>;
  setSessionMoney: (field: 'cash' | 'mobile' | 'bank_in' | 'amount_to_bank', value: number) => Promise<void>;
  reopenSession: () => Promise<void>;
  /** Make a past closing the one the Close screen is working on. */
  resumeSession: (s: StockSession) => void;
  /** The day the Close screen is counting for. */
  sessionDate: string;
  /** Switch the Close screen to another day, opening or creating that closing. */
  openSessionForDate: (dateIso: string) => Promise<string | null>;
  /** null when a new closing may start on this day; otherwise ALREADY_CLOSED:<day> or VERIFY_FIRST:<day>. */
  canStartDay: (dateIso: string) => Promise<string | null>;
  addClosingItem: (kind: ClosingItemKind, amount: number, note: string) => Promise<void>;
  removeClosingItem: (id: string) => Promise<void>;
  /** null when submitted; VERIFY_FIRST:<day> while an earlier day is still unverified. */
  submitSession: (reason: string | null, note: string) => Promise<string | null>;
  /** null when verified; VERIFY_FIRST:<day> while an earlier day is still unverified. */
  approveSession: () => Promise<string | null>;
  /**
   * Owner: take a verified closing back to open to correct it. Later verified
   * days reopen too (newest first). Stock goes back to that day's opening, its
   * money leaves the cash book until it is verified again, counts stay filled in.
   */
  reopenVerified: (id: string) => Promise<string | null>;
  /** Closings of the active business waiting for the owner, oldest first — read fresh, not from this phone's memory. */
  pendingReviews: StockSession[];
  /** Re-read what is waiting (also runs on focus and every minute), so a day submitted on another phone shows up. */
  refreshPending: () => Promise<StockSession[]>;
  /** Owner repair: every product opens on this (latest verified) closing's count; deliveries since are re-entered. */
  restartFromClosing: (id: string) => Promise<string | null>;
  returnSession: (comments?: string) => Promise<void>;
  /** Pass `cols` to fetch only some columns; the full rows carry every product line. */
  fetchSessions: (limit?: number, cols?: string) => Promise<StockSession[]>;
  /** null when deleted; DELETE_LATER_FIRST:<day> for a verified closing that is not the latest. */
  deleteSession: (id: string) => Promise<string | null>;
  /** Permanently removes one money entry and undoes what it did to the balances. */
  deleteLedgerEntry: (id: string) => Promise<void>;
  /** True once the held-money SQL has run: the Unbanked account and per-person settlements exist. */
  heldBook: boolean;
  /** Every verified closing's held and debt items, and the hand-ins / repayments made against them. */
  fetchOutstanding: (businessIds: string[]) => Promise<{ items: OwedItem[]; payments: OwedPayment[] }>;
  /** Someone hands in (or banks) money they held: held account down, the chosen account up. */
  handInHeld: (party: string, amount: number, to: 'cash' | 'mobile' | 'bank') => Promise<string | null>;
  /** A staff member pays back a debt into cash, mobile or bank. */
  repayDebt: (party: string, amount: number, to: 'cash' | 'mobile' | 'bank') => Promise<string | null>;
  /** A customer pays what they took on credit. */
  receiveCredit: (party: string, amount: number, to: 'cash' | 'mobile' | 'bank') => Promise<string | null>;
  fetchReportSource: (businessIds: string[], from: string, to: string) => Promise<{ sessions: StockSession[]; ledger: LedgerEntry[] }>;

  addLedgerLines: (lines: NewEntryLine[], sessionId?: string, at?: string) => Promise<void>;
  /** Re-read balances and the latest cash book lines after a write made elsewhere (e.g. a salon visit RPC). */
  refreshMoney: () => Promise<void>;
  fetchPortfolioSummary: (days: number) => Promise<BusinessSummary[]>;
  /** Cash/mobile/bank balances for several businesses at once — the combined cash book. */
  fetchBooks: (businessIds: string[]) => Promise<{ accounts: Accounts[]; ledger: LedgerEntry[] }>;

  addStaffMember: (input: { name: string; phone: string; title: string; pin?: string; salonRole?: SalonRole }) => Promise<string | null>;
  /** Owner edits a team member: name, phone, title, and in a barbershop, what they do. */
  updateStaffMember: (id: string, patch: Partial<Pick<StaffMember, 'name' | 'phone' | 'title' | 'salon_role'>>) => Promise<string | null>;
  removeStaffMember: (id: string) => Promise<void>;
  /** Send stock to another business in the same account. Returns null, or an error code: NOT_ENOUGH:<name>:<qty>, NOT_SAME_ACCOUNT, NOT_ALLOWED… */
  transferStock: (toBusinessId: string, items: { product_id: string; qty: number }[], note?: string) => Promise<string | null>;
}

export type PinResult = 'ok' | 'wrong' | 'locked' | 'no_pin' | 'error';

const Ctx = createContext<DataCtx | null>(null);

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "11 Oct" from 2026-10-11, without a time zone shifting it a day. */
export function closingDayLabel(iso: string): string {
  return `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1] || ''}`;
}

export function DataProvider({ children }: { children: ReactNode }) {
  const { session: authSession } = useAuth();
  const uid = authSession?.user?.id ?? null;
  const staffAccount = authSession?.user?.app_metadata?.kind === 'staff';
  const staffMemberId = staffAccount ? String(authSession?.user?.user_metadata?.staff_member_id || '') : '';

  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  // Bumped by reload() to re-run the load effect after a failure.
  const [attempt, setAttempt] = useState(0);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [businesses, setBusinesses] = useState<Business[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [accounts, setAccounts] = useState<Accounts | null>(null);
  const [ledger, setLedger] = useState<LedgerEntry[]>([]);
  const [session, setSession] = useState<StockSession | null>(null);
  const [pendingReviews, setPendingReviews] = useState<StockSession[]>([]);
  const [recentClosings, setRecentClosings] = useState<StockSession[]>([]);
  const [accountSettings, setAccountSettings] = useState<AccountSettings | null>(null);
  // Which business the latest load is for: an answer for any other is dropped.
  const loadingFor = useRef<string | null>(null);
  const [sessionDate, setSessionDate] = useState<string>(businessDayIso());
  const [actionLog, setActionLog] = useState<ActionLogEntry[]>([]);
  const [subscription, setSubscription] = useState<Subscription | null>(null);
  const [staffMembers, setStaffMembers] = useState<StaffMember[]>([]);
  const [role, setRoleState] = useState<Role>('owner');
  const [ownerPinSet, setOwnerPinSet] = useState(false);
  const [activeStaff, setActiveStaff] = useState<{ id: string; name: string } | null>(null);

  const activeBusiness = useMemo(
    () => businesses.find((b) => b.id === profile?.active_business_id) || businesses[0] || null,
    [businesses, profile],
  );

  const record = useCallback(
    async (args: Parameters<typeof logAction>[0]) => {
      const entry = await logAction(args);
      if (entry) setActionLog((l) => [entry, ...l].slice(0, 60));
    },
    [],
  );

  const loadBusinessData = useCallback(async (businessId: string) => {
    loadingFor.current = businessId;
    /*
      Which day the Close screen opens on.

      Not always today. A bar that trades Friday and Saturday and counts on
      Sunday morning has two days to settle, and they have to be settled in
      order: Friday's closing count is Saturday's opening, so closing Saturday
      first would compute it against a stale shelf. So the screen picks up the
      oldest day that is not finished, and only falls back to the current
      business day when nothing is outstanding.
    */
    const [{ data: prods }, { data: acc }, { data: led }, { data: pending }, log, { data: staff }] = await Promise.all([
      supabase.from('products').select('*').eq('business_id', businessId).order('sort_order'),
      supabase.from('accounts').select('*').eq('business_id', businessId).maybeSingle(),
      supabase.from('ledger_entries').select('*').eq('business_id', businessId).order('created_at', { ascending: false }).limit(100),
      supabase
        .from('stock_sessions')
        .select('*')
        .eq('business_id', businessId)
        .lte('session_date', todayIso())
        .neq('status', 'verified')
        .order('session_date', { ascending: true })
        .limit(1),
      fetchRecentActions(businessId),
      supabase.from('staff_members').select('*').eq('business_id', businessId).order('sort_order'),
    ]);
    const { data: closings } = await supabase
      .from('stock_sessions').select('*').eq('business_id', businessId).eq('status', 'verified')
      .order('session_date', { ascending: false }).limit(14);
    // Switched again while this was loading: these figures belong to a business no longer on screen.
    if (loadingFor.current !== businessId) return;
    setRecentClosings((closings || []) as StockSession[]);
    const open = ((pending || []) as StockSession[])[0] || null;
    setProducts(prods || []);
    setAccounts(acc || { business_id: businessId, cash: 0, mobile: 0, bank: 0 });
    setLedger(led || []);
    setSession(open);
    // Nothing unfinished: the next closing is the day after the last verified one.
    setSessionDate(open?.session_date || nextClosingDay(((closings || []) as StockSession[])[0]?.session_date));
    setActionLog(log);
    setStaffMembers(staff || []);
  }, []);

  useEffect(() => {
    if (!uid) {
      setReady(true);
      setLoadError(null);
      setProfile(null);
      setBusinesses([]);
      setProducts([]);
      setAccounts(null);
      setLedger([]);
      setSession(null);
      setActionLog([]);
      setStaffMembers([]);
      return;
    }
    let cancelled = false;
    (async () => {
      setReady(false);
      setLoadError(null);
      /*
        Ready means "we have finished trying", not "it worked".

        Without the finally, one rejected query — a dropped request on a mobile
        connection is enough — left ready false for ever, and the screen that
        waits on it had nothing else to show. The result was a blank page, which
        is worse than an error because there is nothing to act on and nothing to
        report.
      */
      try {
        const { data: prof, error: profError } = await supabase.from('profiles').select('*').eq('id', uid).maybeSingle();
        if (profError) throw new Error(profError.message);
        // A staff account sees the one business it works in; an owner, every business they own.
        const { data: biz, error: bizError } = staffAccount
          ? await supabase.from('businesses').select('*').eq('id', (prof as Profile | null)?.active_business_id || '00000000-0000-0000-0000-000000000000')
          : await supabase.from('businesses').select('*').eq('owner_id', uid).order('sort_order');
        if (bizError) throw new Error(bizError.message);
        if (cancelled) return;
        // This device's own choice first; the old account-wide flag only as a
        // starting point, so a tablet already in staff mode stays there.
        let deviceRole: Role | null = null;
        try { deviceRole = localStorage.getItem(`bermi:role:${uid}`) as Role | null; } catch { /* private mode */ }
        setRoleState(staffAccount ? 'staff' : deviceRole === 'owner' || deviceRole === 'staff' ? deviceRole : ((prof as Profile | null)?.role || 'owner'));
        if (!staffAccount) {
          const { data: pinSet } = await supabase.rpc('owner_pin_set');
          setOwnerPinSet(!!pinSet);
        }
        setProfile(prof as Profile);
        setBusinesses(biz || []);
        if (!staffAccount) {
          const { data: acct } = await supabase.from('account_settings').select('*').eq('owner_id', uid).maybeSingle();
          setAccountSettings((acct as AccountSettings | null) || { owner_id: uid, alerts_phone: null, alerts_email: null, sms_alerts: false, auto_report_weekly: false, auto_report_monthly: false });
        }
        const active = (biz || []).find((b) => b.id === (prof as Profile | null)?.active_business_id) || (biz || [])[0];
        if (active) await loadBusinessData(active.id);
      } catch (e) {
        if (!cancelled) setLoadError(e instanceof Error ? e.message : String(e));
      } finally {
        if (!cancelled) setReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [uid, staffAccount, loadBusinessData, attempt]);

  const reload = useCallback(() => setAttempt((n) => n + 1), []);

  /** Saved once for the account; the database copies it onto every business it owns. */
  const updateAccountSettings = useCallback<DataCtx['updateAccountSettings']>(async (patch) => {
    if (!uid || staffAccount) return 'NOT_ALLOWED';
    const next = { ...(accountSettings || { owner_id: uid, alerts_phone: null, alerts_email: null, sms_alerts: false, auto_report_weekly: false, auto_report_monthly: false }), ...patch, owner_id: uid };
    setAccountSettings(next);
    setBusinesses((bs) => bs.map((b) => ({ ...b, ...patch })));
    const { error } = await supabase.from('account_settings').upsert(next, { onConflict: 'owner_id' });
    return error ? error.message : null;
  }, [uid, staffAccount, accountSettings]);

  const patchProfile = useCallback(
    async (patch: Partial<Profile>) => {
      if (!uid) return;
      setProfile((p) => (p ? { ...p, ...patch } : p));
      await supabase.from('profiles').update(patch).eq('id', uid);
    },
    [uid],
  );

  const setLang = useCallback((l: Lang) => void patchProfile({ lang: l }), [patchProfile]);
  const setTheme = useCallback((t: Theme) => void patchProfile({ theme: t }), [patchProfile]);
  const setRole = useCallback((r: Role) => {
    if (staffAccount && r === 'owner') return;
    setRoleState(r);
    try { if (uid) localStorage.setItem(`bermi:role:${uid}`, r); } catch { /* per-device only */ }
  }, [uid, staffAccount]);

  const staffKey = activeBusiness ? `bermi:staff:${activeBusiness.id}` : null;

  // Who is signed in on this device follows the business: each bar has its own.
  useEffect(() => {
    // A staff account is that one person, always.
    if (staffAccount) {
      const m = staffMembers.find((x) => x.id === staffMemberId);
      setActiveStaff(staffMemberId ? { id: staffMemberId, name: m?.name || profile?.full_name || 'Staff' } : null);
      return;
    }
    if (!staffKey) { setActiveStaff(null); return; }
    try {
      const raw = localStorage.getItem(staffKey);
      const saved = raw ? (JSON.parse(raw) as { id: string; name: string }) : null;
      // A member removed since they signed in is signed out with them.
      setActiveStaff(saved && staffMembers.some((m) => m.id === saved.id) ? saved : null);
    } catch { setActiveStaff(null); }
  }, [staffKey, staffMembers, staffAccount, staffMemberId, profile?.full_name]);

  const signOutStaff = useCallback(() => {
    setActiveStaff(null);
    try { if (staffKey) localStorage.removeItem(staffKey); } catch { /* ignore */ }
  }, [staffKey]);

  const lockToStaff = useCallback(() => {
    signOutStaff();
    setRole('staff');
  }, [setRole, signOutStaff]);

  const unlockOwner = useCallback<DataCtx['unlockOwner']>(async (secret) => {
    if (ownerPinSet) {
      const { data, error } = await supabase.rpc('verify_owner_pin', { p_pin: secret });
      if (error) return 'error';
      if (data === 'ok') { setRole('owner'); signOutStaff(); }
      return (data as PinResult) || 'error';
    }
    // No PIN yet: the account password proves it is the owner.
    const email = authSession?.user?.email;
    if (!email) return 'error';
    const { error } = await supabase.auth.signInWithPassword({ email, password: secret });
    if (error) return 'wrong';
    setRole('owner');
    signOutStaff();
    return 'ok';
  }, [ownerPinSet, authSession, setRole, signOutStaff]);

  const setOwnerPin = useCallback(async (pin: string) => {
    const { error } = await supabase.rpc('set_owner_pin', { p_pin: pin });
    if (error) return error.message;
    setOwnerPinSet(true);
    return null;
  }, []);

  const signInStaff = useCallback<DataCtx['signInStaff']>(async (memberId, pin) => {
    const { data, error } = await supabase.rpc('verify_staff_pin', { p_member: memberId, p_pin: pin });
    if (error) return 'error';
    if (data === 'ok') {
      const m = staffMembers.find((x) => x.id === memberId);
      const who = { id: memberId, name: m?.name || 'Staff' };
      setActiveStaff(who);
      try { if (staffKey) localStorage.setItem(staffKey, JSON.stringify(who)); } catch { /* ignore */ }
    }
    return (data as PinResult) || 'error';
  }, [staffMembers, staffKey]);

  const setStaffPin = useCallback(async (memberId: string, pin: string) => {
    const { error } = await supabase.rpc('set_staff_pin', { p_member: memberId, p_pin: pin });
    return error ? error.message : null;
  }, []);

  const fetchStaffWithPins = useCallback(async () => {
    if (!activeBusiness) return new Set<string>();
    const { data } = await supabase.rpc('staff_pin_members', { p_business: activeBusiness.id });
    return new Set<string>(((data as string[] | null) || []).map(String));
  }, [activeBusiness]);

  /*
    The name written on everything done from this device: the staff member
    signed in, in staff mode, otherwise the owner. A ref, so the dozen
    callbacks that stamp it do not all need re-creating when it changes.
  */
  const actorRef = useRef<string | undefined>(undefined);
  actorRef.current = role === 'staff' && activeStaff ? activeStaff.name : (profile?.full_name || undefined);

  const completeOnboarding = useCallback<DataCtx['completeOnboarding']>(
    async ({ name, type, city, countryCode, answers, lang }) => {
      if (!uid) return;
      const { data: biz } = await supabase
        .from('businesses')
        .insert({ owner_id: uid, name, type, city, country_code: countryCode, answers, sort_order: businesses.length })
        .select()
        .single();
      if (!biz) return;
      await supabase.from('accounts').insert({ business_id: biz.id, cash: 0, mobile: 0, bank: 0 });
      await patchProfile({ onboarded: true, active_business_id: biz.id, ...(lang ? { lang } : {}) });
      setBusinesses((bs) => [...bs, biz as Business]);
      await loadBusinessData(biz.id);
      await record({ businessId: biz.id, actionType: 'business.create', objectId: biz.id, summary: `Opened ${name} (${type})`, payload: { name, type, city }, actorName: actorRef.current });
    },
    [uid, businesses.length, patchProfile, loadBusinessData, record, profile],
  );

  const refreshSubscription = useCallback(async () => {
    setSubscription(await fetchMySubscription());
  }, []);

  useEffect(() => {
    if (!uid) { setSubscription(null); return; }
    void refreshSubscription();
  }, [uid, refreshSubscription]);

  const onTrial = subscription?.status === 'trialing';
  const trialDays = trialDaysLeft(subscription);
  /**
   * A trial behaves as the top tier — the point of fourteen days is to find out
   * whether the product runs your business, and a trial that blocks the second
   * bar on day two answers a different question. The database agrees: its
   * business_allowance() lifts every ceiling while status is 'trialing'.
   */
  const plan = onTrial ? planByCode('premium') : planByCode(subscription?.subscription_plans?.code);

  /**
   * Returns null on success, or a message to show the person.
   *
   * The plan ceiling is enforced by a database trigger, so the error can arrive
   * from the server even when the interface thought there was room — two tabs,
   * a stale plan, a direct API call. Translating that error here is what turns
   * a silent no-op into "you are on Starter, which covers one business".
   */
  const addBusiness = useCallback<DataCtx['addBusiness']>(
    async ({ name, type, city, countryCode }) => {
      if (!uid) return 'Not signed in';
      const { data: biz, error } = await supabase
        .from('businesses')
        .insert({ owner_id: uid, name, type, city, country_code: countryCode, answers: {}, sort_order: businesses.length })
        .select()
        .single();
      if (error) {
        return error.message.includes('PLAN_LIMIT_BUSINESSES')
          ? `PLAN_LIMIT_BUSINESSES`
          : error.message;
      }
      if (!biz) return 'Could not create the business';
      await supabase.from('accounts').insert({ business_id: biz.id, cash: 0, mobile: 0, bank: 0 });
      setBusinesses((bs) => [...bs, biz as Business]);
      await patchProfile({ active_business_id: biz.id });
      await loadBusinessData(biz.id);
      await record({ businessId: biz.id, actionType: 'business.create', objectId: biz.id, summary: `Added ${name} to the portfolio`, payload: { name, type, city }, actorName: actorRef.current });
      await refreshSubscription();
      return null;
    },
    [uid, businesses.length, patchProfile, loadBusinessData, record, profile, refreshSubscription],
  );

  const updateBusiness = useCallback(
    async (patch: Partial<Pick<Business, 'name' | 'city' | 'type' | 'country_code' | 'answers' | 'sms_alerts' | 'auto_report_weekly' | 'auto_report_monthly' | 'alerts_phone' | 'alerts_email' | 'settings'>>) => {
      if (!activeBusiness) return;
      setBusinesses((bs) => bs.map((b) => (b.id === activeBusiness.id ? { ...b, ...patch } : b)));
      await supabase.from('businesses').update(patch).eq('id', activeBusiness.id);
      await record({ businessId: activeBusiness.id, actionType: 'business.update', objectId: activeBusiness.id, summary: `Updated business profile`, payload: patch, actorName: actorRef.current });
    },
    [activeBusiness, record, profile],
  );

  const switchBusiness = useCallback(
    async (id: string) => {
      // Nothing from the business being left may stay on screen under the new one's name.
      loadingFor.current = id;
      setProducts([]);
      setLedger([]);
      setAccounts(null);
      setSession(null);
      setRecentClosings([]);
      setStaffMembers([]);
      await patchProfile({ active_business_id: id });
      await loadBusinessData(id);
    },
    [patchProfile, loadBusinessData],
  );

  const updateProductPrice = useCallback(
    async (productId: string, price: number) => {
      const prior = products.find((p) => p.id === productId);
      setProducts((ps) => ps.map((p) => (p.id === productId ? { ...p, price } : p)));
      await supabase.from('products').update({ price }).eq('id', productId);
      if (activeBusiness && prior) {
        await record({
          businessId: activeBusiness.id, actionType: 'stock.updatePrice', objectId: productId,
          summary: `Changed ${prior.name} price from ${prior.price} to ${price}`, payload: { from: prior.price, to: price }, actorName: actorRef.current,
        });
      }
    },
    [products, activeBusiness, record, profile],
  );

  const reorderProducts = useCallback(
    async (orderedIds: string[]) => {
      setProducts((ps) => {
        const byId = new Map(ps.map((p) => [p.id, p]));
        return orderedIds.map((id, i) => ({ ...(byId.get(id) as Product), sort_order: i }));
      });
      await Promise.all(orderedIds.map((id, i) => supabase.from('products').update({ sort_order: i }).eq('id', id)));
      if (activeBusiness) {
        await record({ businessId: activeBusiness.id, actionType: 'stock.reorder', summary: 'Reordered the product list', actorName: actorRef.current });
      }
    },
    [activeBusiness, record, profile],
  );

  /**
   * Where a delivery lands depends on whether a closing is currently frozen.
   *
   * A closing that is still open (or was sent back for correction) has not been
   * counted yet, so the delivery is part of what has to be counted — it goes to
   * `added`. A closing that has been submitted is waiting on the owner and its
   * figures must not move underneath them, so the delivery parks in `incoming`
   * and folds into `added` the moment that closing is verified. Once a day is
   * verified the shelf baseline has already rolled forward, so a delivery is
   * simply the next count's addition again.
   */
  const stockTarget: 'added' | 'incoming' = session?.status === 'submitted' ? 'incoming' : 'added';

  /**
   * What is on the shelf right now, the same figure the database checks for a
   * transfer: opening plus added while the day is open; while a day sits
   * submitted, its count (or opening plus added) plus what is held for next.
   */
  const shelfOf = useCallback((p: Product) => {
    if (session?.status === 'submitted') {
      const c = session.counts?.[p.id];
      return roundQty((c === undefined || c === null ? p.opening + p.added : Number(c)) + (p.incoming || 0));
    }
    return roundQty(p.opening + p.added);
  }, [session]);

  /** Lowest the open day's added may go: no negative shelf, and never below what was already counted. */
  const minAddedFor = useCallback((p: Product) => {
    const counted = session?.status !== 'submitted' ? session?.counts?.[p.id] : undefined;
    return roundQty(Math.max(0, counted === undefined || counted === null ? 0 : Number(counted)) - p.opening);
  }, [session]);

  const addStock = useCallback(
    async (productId: string, qty: number): Promise<string | null> => {
      if (!activeBusiness || !qty) return null;
      const p = products.find((x) => x.id === productId);
      if (!p) return null;
      const target = stockTarget;
      // Taking stock back off (a wrong entry, a return to the supplier) cannot
      // take more than is there.
      if (qty < 0) {
        const room = target === 'incoming' ? shelfOf(p) : roundQty(p.added - minAddedFor(p));
        if (-qty > room) return `NOT_ENOUGH:${p.name}:${Math.max(0, room)}`;
      }
      const next = roundQty((target === 'incoming' ? p.incoming : p.added) + qty);
      setProducts((ps) => ps.map((x) => (x.id === productId ? { ...x, [target]: next } : x)));
      await supabase.from('products').update({ [target]: next }).eq('id', productId);
      const where = target === 'incoming' ? ' (held for the next count)' : '';
      const label = qty > 0 ? `Stock added — ${qty} × ${p.name}${where}` : `Stock removed — ${-qty} × ${p.name}${where}`;
      const { data: entry } = await supabase
        .from('ledger_entries')
        .insert({ business_id: activeBusiness.id, kind: 'stock', label, amount: 0, account: 'cash', who_name: actorRef.current })
        .select()
        .single();
      if (entry) setLedger((l) => [entry as LedgerEntry, ...l]);
      await record({ businessId: activeBusiness.id, actionType: 'stock.add', objectId: productId, summary: qty > 0 ? `Added ${qty} × ${p.name} to stock${where}` : `Removed ${-qty} × ${p.name} from stock${where}`, payload: { qty, product: p.name, target }, actorName: actorRef.current });
      return null;
    },
    [activeBusiness, products, profile, record, stockTarget, shelfOf, minAddedFor],
  );

  /**
   * Put right what was added: the owner types the figure it should have been.
   * Only the live figure moves — a verified day is finished — and it cannot go
   * below zero on the shelf or below what was already counted.
   */
  const setAddedStock = useCallback(
    async (productId: string, value: number): Promise<string | null> => {
      if (!activeBusiness) return null;
      const p = products.find((x) => x.id === productId);
      if (!p) return null;
      const target = stockTarget;
      const before = roundQty(target === 'incoming' ? p.incoming || 0 : p.added);
      const next = roundQty(value);
      if (next === before) return null;
      const lowest = target === 'incoming' ? roundQty(before - shelfOf(p)) : minAddedFor(p);
      if (next < lowest) return `TOO_LOW:${p.name}:${lowest}`;
      setProducts((ps) => ps.map((x) => (x.id === productId ? { ...x, [target]: next } : x)));
      await supabase.from('products').update({ [target]: next }).eq('id', productId);
      const where = target === 'incoming' ? ' (held for the next count)' : '';
      const { data: entry } = await supabase
        .from('ledger_entries')
        .insert({ business_id: activeBusiness.id, kind: 'stock', label: `Stock corrected — ${p.name}: ${before} → ${next}${where}`, amount: 0, account: 'cash', who_name: actorRef.current })
        .select()
        .single();
      if (entry) setLedger((l) => [entry as LedgerEntry, ...l]);
      await record({ businessId: activeBusiness.id, actionType: 'stock.correct', objectId: productId, summary: `Corrected added ${p.name}: ${before} → ${next}${where}`, payload: { before, after: next, target }, actorName: actorRef.current });
      return null;
    },
    [activeBusiness, products, profile, record, stockTarget, shelfOf, minAddedFor],
  );

  const addProduct = useCallback<DataCtx['addProduct']>(
    async ({ name, cat, unit, price, profit, low }) => {
      if (!activeBusiness) return;
      const { data: p } = await supabase
        .from('products')
        .insert({ business_id: activeBusiness.id, name, cat, unit, price, profit, low, cost: 0, icon: 'box', opening: 0, added: 0, incoming: 0, wk: 0, sort_order: products.length })
        .select()
        .single();
      if (p) setProducts((ps) => [...ps, p as Product]);
      await record({ businessId: activeBusiness.id, actionType: 'stock.addProduct', objectId: p?.id, summary: `Added new product ${name}`, payload: { name, cat, price, profit }, actorName: actorRef.current });
    },
    [activeBusiness, products.length, record, profile],
  );

  const updateProductFields = useCallback<DataCtx['updateProductFields']>(
    async (productId, patch) => {
      const prior = products.find((p) => p.id === productId);
      if (!prior || !activeBusiness) return;
      setProducts((ps) => ps.map((p) => (p.id === productId ? { ...p, ...patch } : p)));
      await supabase.from('products').update(patch).eq('id', productId);
      await record({
        businessId: activeBusiness.id, actionType: 'stock.updateProduct', objectId: productId,
        summary: `Updated ${prior.name}`, payload: patch, actorName: actorRef.current,
      });
    },
    [products, activeBusiness, record, profile],
  );

  /**
   * Removing a product from the list for good.
   *
   * Worth knowing what this costs: a closing stores its counts keyed by product
   * id, so a past day that counted this item will no longer show the line when
   * it is reprinted — the money it made is gone from that sheet. The screen
   * says so before asking. Nothing is archived; the row is deleted.
   */
  const deleteProduct = useCallback<DataCtx['deleteProduct']>(
    async (productId) => {
      const prior = products.find((p) => p.id === productId);
      if (!prior || !activeBusiness) return;
      setProducts((ps) => ps.filter((p) => p.id !== productId));
      await supabase.from('products').delete().eq('id', productId);
      await purgeActions(activeBusiness.id, [productId]);
      setActionLog((log) => log.filter((a) => a.object_id !== productId));
    },
    [products, activeBusiness],
  );

  const addProductsBulk = useCallback<DataCtx['addProductsBulk']>(
    async (rows) => {
      if (!activeBusiness || rows.length === 0) return;
      const startIx = products.length;
      const toInsert = rows.map((r, i) => ({
        business_id: activeBusiness.id, name: r.name, cat: r.cat, unit: r.unit, cost: r.cost, price: r.price, profit: r.profit,
        low: r.low, icon: 'box', opening: r.opening, added: 0, incoming: 0, wk: 0, sort_order: startIx + i,
      }));
      // Migrations arrive in the thousands, and one insert of ten thousand rows
      // is a request big enough to be refused or to time out halfway — which
      // would leave a half-imported catalogue nobody can reason about. Chunking
      // keeps each request small and makes a partial failure visible and
      // re-runnable: the smart re-upload matches on name, so running the same
      // file again fixes the gap instead of duplicating what landed.
      const CHUNK = 500;
      const inserted: Product[] = [];
      for (let i = 0; i < toInsert.length; i += CHUNK) {
        const { data, error } = await supabase.from('products').insert(toInsert.slice(i, i + CHUNK)).select();
        if (error) break;
        if (data) inserted.push(...(data as Product[]));
      }
      if (inserted.length) setProducts((ps) => [...ps, ...inserted]);
      await record({
        businessId: activeBusiness.id, actionType: 'stock.bulkImport',
        summary: `Imported ${inserted.length} product${inserted.length === 1 ? '' : 's'} from a file`,
        payload: { requested: rows.length, imported: inserted.length }, actorName: actorRef.current,
      });
    },
    [activeBusiness, products.length, record, profile],
  );

  /**
   * May a new closing be started for this day?
   *
   * The opening of a day is the closing of the last verified day, so days are
   * closed strictly in order: nothing on or before the last verified day can be
   * opened again, and a later day waits until every earlier one is verified —
   * otherwise it would count against an opening nobody has confirmed yet.
   */
  const canStartDay = useCallback(async (dateIso: string): Promise<string | null> => {
    if (!activeBusiness) return 'No business';
    const [{ data: last }, { data: earlier }] = await Promise.all([
      supabase.from('stock_sessions').select('session_date').eq('business_id', activeBusiness.id).eq('status', 'verified')
        .order('session_date', { ascending: false }).limit(1),
      supabase.from('stock_sessions').select('session_date').eq('business_id', activeBusiness.id).neq('status', 'verified')
        .lt('session_date', dateIso).order('session_date', { ascending: true }).limit(1),
    ]);
    const lastDay = (last || [])[0]?.session_date as string | undefined;
    if (lastDay && dateIso <= lastDay) return `ALREADY_CLOSED:${lastDay}`;
    const waiting = (earlier || [])[0]?.session_date as string | undefined;
    if (waiting) return `VERIFY_FIRST:${waiting}`;
    return null;
  }, [activeBusiness]);

  const ensureSession = useCallback(async (): Promise<StockSession | null> => {
    if (session) return session;
    if (!activeBusiness) return null;
    if (await canStartDay(sessionDate)) return null;
    // sessionDate, not today: the counter may have picked an earlier day, and a
    // row created under the wrong date files a whole night's trade elsewhere.
    const { data } = await supabase
      .from('stock_sessions')
      // The shelf this day opens on, frozen now: the last verified closing, rolled forward.
      .insert({ business_id: activeBusiness.id, session_date: sessionDate, status: 'open', counts: {}, closing_items: [], lines: products.map(snapshotLine), amount_to_bank: 0 })
      .select()
      .single();
    if (data) setSession(data as StockSession);
    return data as StockSession | null;
  }, [session, activeBusiness, sessionDate, canStartDay, products]);

  /**
   * Point the Close screen at a particular day.
   *
   * Picks up that day's closing if one exists, and otherwise creates it. A day
   * in the future has not been traded yet, and a verified day is finished, so
   * neither is offered — the screen says so rather than letting someone count
   * into a record that cannot accept it.
   */
  const openSessionForDate = useCallback<DataCtx['openSessionForDate']>(
    async (dateIso) => {
      if (!activeBusiness) return 'No business';
      if (dateIso > todayIso()) return 'FUTURE_DAY';

      const { data: existing } = await supabase
        .from('stock_sessions')
        .select('*')
        .eq('business_id', activeBusiness.id)
        .eq('session_date', dateIso)
        .maybeSingle();

      if (existing) {
        setSession(existing as StockSession);
        setSessionDate(dateIso);
        return null;
      }

      const refused = await canStartDay(dateIso);
      if (refused) return refused;

      const { data, error } = await supabase
        .from('stock_sessions')
        .insert({ business_id: activeBusiness.id, session_date: dateIso, status: 'open', counts: {}, closing_items: [], lines: products.map(snapshotLine), amount_to_bank: 0 })
        .select()
        .single();
      if (error) return error.message;
      setSession(data as StockSession);
      setSessionDate(dateIso);
      return null;
    },
    [activeBusiness, canStartDay, products],
  );

  const setClosingCount = useCallback(
    async (productId: string, qty: number | null) => {
      // A count above what was on the shelf (opening + added) is not a count.
      const p = products.find((x) => x.id === productId);
      if (qty !== null && p && qty > roundQty(p.opening + p.added)) return;
      const s = (await ensureSession()) || session;
      if (!s) return;
      const counts = { ...s.counts };
      if (qty === null) delete counts[productId];
      else counts[productId] = qty;
      setSession({ ...s, counts });
      await supabase.from('stock_sessions').update({ counts }).eq('id', s.id);
    },
    [ensureSession, session, products],
  );

  const setSessionMoney = useCallback<DataCtx['setSessionMoney']>(
    async (field, value) => {
      const s = (await ensureSession()) || session;
      if (!s) return;
      setSession({ ...s, [field]: value });
      await supabase.from('stock_sessions').update({ [field]: value }).eq('id', s.id);
    },
    [ensureSession, session],
  );

  const addClosingItem = useCallback(
    async (kind: ClosingItemKind, amount: number, note: string) => {
      if (amount <= 0) return;
      const s = (await ensureSession()) || session;
      if (!s) return;
      const item: ClosingItem = { id: crypto.randomUUID(), kind, amount, note };
      const closing_items = [...(s.closing_items || []), item];
      setSession({ ...s, closing_items });
      await supabase.from('stock_sessions').update({ closing_items }).eq('id', s.id);
    },
    [ensureSession, session],
  );

  const removeClosingItem = useCallback(
    async (id: string) => {
      if (!session) return;
      const closing_items = (session.closing_items || []).filter((it) => it.id !== id);
      setSession({ ...session, closing_items });
      await supabase.from('stock_sessions').update({ closing_items }).eq('id', session.id);
    },
    [session],
  );

  const addLedgerLines = useCallback(
    async (lines: NewEntryLine[], sessionId?: string, at?: string) => {
      if (!activeBusiness || lines.length === 0) return;
      // session_id ties a line back to the closing that produced it, so deleting
      // that closing can take its money with it instead of leaving orphans.
      const v2 = hasHeldBook(accounts);
      const rows = lines.map((l) => ({ business_id: activeBusiness.id, kind: l.kind, label: l.label, amount: l.amount, account: l.account, who_name: actorRef.current, session_id: sessionId ?? null, ...(v2 && l.party ? { party: l.party } : {}), ...(at ? { created_at: at } : {}) }));
      const { data } = await supabase.from('ledger_entries').insert(rows).select();
      if (data) setLedger((l) => [...(data as LedgerEntry[]), ...l].sort((a, b) => b.created_at.localeCompare(a.created_at)));

      const delta = { cash: 0, mobile: 0, bank: 0, held: 0 };
      for (const l of lines) delta[l.account] += l.amount;
      if (accounts) {
        const next = { ...accounts, cash: accounts.cash + delta.cash, mobile: accounts.mobile + delta.mobile, bank: accounts.bank + delta.bank, ...(v2 ? { held: Number(accounts.held || 0) + delta.held } : {}) };
        setAccounts(next);
        await supabase.from('accounts').update(balanceRow(next, v2)).eq('business_id', activeBusiness.id);
      }

      const total = lines.reduce((s, l) => s + Math.abs(l.amount), 0);
      const kinds = Array.from(new Set(lines.map((l) => l.kind))).join(', ');
      await record({
        businessId: activeBusiness.id, actionType: 'ledger.recordLines',
        summary: `Recorded ${lines.length} ${kinds} ${lines.length === 1 ? 'entry' : 'entries'} totaling ${total}`,
        payload: { lines }, actorName: actorRef.current,
      });
    },
    [activeBusiness, profile, accounts, record],
  );

  /*
    Fixing a verified day.

    Verifying a day rolls every product forward (its count becomes tomorrow's
    opening). Undoing that day — to reopen it or delete it — has to roll the
    shelf back, or the day can never be counted again from the right opening.
    The closing's frozen `lines` hold exactly what its shelf was, so that is
    what comes back. Stock that arrived after it is kept aside: for the next
    unfinished day as \`held\` on its lines, or in \`incoming\` when there is none.
  */
  async function earlierUnverified(bizId: string, date: string): Promise<string | null> {
    const { data } = await supabase.from('stock_sessions').select('session_date').eq('business_id', bizId).neq('status', 'verified')
      .lt('session_date', date).order('session_date', { ascending: true }).limit(1);
    return ((data || [])[0]?.session_date as string | undefined) || null;
  }
  async function nextUnverifiedAfter(bizId: string, date: string): Promise<StockSession | null> {
    const { data } = await supabase.from('stock_sessions').select('*').eq('business_id', bizId).neq('status', 'verified')
      .gt('session_date', date).order('session_date', { ascending: true }).limit(1);
    return ((data || []) as StockSession[])[0] || null;
  }
  /** Take a closing's money back out of the cash book (lines and balances). */
  async function reverseClosingMoney(bizId: string, sessionId: string): Promise<string[]> {
    const { data: linked } = await supabase.from('ledger_entries').select('id, amount, account').eq('session_id', sessionId);
    const rows = (linked || []) as { id: string; amount: number; account: AccountId }[];
    if (!rows.length) return [];
    const { data: acc } = await supabase.from('accounts').select('*').eq('business_id', bizId).maybeSingle();
    if (acc) {
      const v2 = hasHeldBook(acc as Accounts);
      const next = { cash: Number(acc.cash), mobile: Number(acc.mobile), bank: Number(acc.bank), held: Number(acc.held || 0) };
      for (const r of rows) next[r.account] -= Number(r.amount);
      await supabase.from('accounts').update(balanceRow(next, v2)).eq('business_id', bizId);
    }
    await supabase.from('ledger_entries').delete().eq('session_id', sessionId);
    return rows.map((r) => r.id);
  }
  /** Put the shelf back to how this verified closing found it. */
  async function unrollDay(bizId: string, d: StockSession) {
    const { data: prods } = await supabase.from('products').select('*').eq('business_id', bizId);
    const later = await nextUnverifiedAfter(bizId, d.session_date);
    const byId = new Map((d.lines || []).map((l) => [l.id, l]));
    const held: Record<string, number> = {};
    for (const p of (prods || []) as Product[]) {
      const l = byId.get(p.id);
      if (!l) continue;
      const added = Number(p.added || 0), incoming = Number(p.incoming || 0);
      if (later) held[p.id] = roundQty(added);
      await supabase.from('products').update({
        opening: roundQty(Number(l.opening || 0)), added: roundQty(Number(l.added || 0)),
        incoming: roundQty(later ? incoming : added + incoming),
      }).eq('id', p.id);
    }
    if (later) {
      const base = later.lines?.length ? later.lines : ((prods || []) as Product[]).map(snapshotLine);
      const lines = base.map((l) => (l.id in held ? { ...l, held: held[l.id] } : l));
      await supabase.from('stock_sessions').update({ lines, ...(later.status === 'submitted' ? { status: 'open' } : {}) }).eq('id', later.id);
    }
  }

  const submitSession = useCallback(
    async (reason: string | null, note: string): Promise<string | null> => {
      const s = (await ensureSession()) || session;
      if (!s) return null;
      // Prices as the day started; a change made during the count waits for the next closing.
      const dayProducts = pricedForDay(products, s);
      if (activeBusiness) {
        const waiting = await earlierUnverified(activeBusiness.id, s.session_date);
        if (waiting) return `VERIFY_FIRST:${waiting}`;
      }
      // Freeze what the day was worth at the moment it was submitted.
      const counted = dayProducts.filter((p) => s.counts[p.id] !== undefined);
      const patch = {
        status: 'submitted' as const,
        reason,
        note,
        owner_comments: null,
        /*
          The shelf as it stood tonight, frozen.

          Every figure below — opening, added, price, profit per unit — lives in
          the products table, and every one of them moves on the moment this day
          is verified and the stock rolls forward. Without the snapshot, opening
          a closing from last week shows last week's counts against this week's
          quantities, and the printed sheet somebody signed stops matching the
          screen.
        */
        lines: dayProducts.map(snapshotLine),
        total_calculated_sales: counted.reduce((sum, p) => sum + soldOf(p, s.counts) * p.price, 0),
        total_calculated_profit: counted.reduce((sum, p) => sum + soldOf(p, s.counts) * p.profit, 0),
        submitted_by_name: actorRef.current || 'Staff',
        submitted_at: new Date().toISOString(),
      };
      setSession({ ...s, ...patch });
      await supabase.from('stock_sessions').update(patch).eq('id', s.id);
      if (activeBusiness) {
        await record({
          businessId: activeBusiness.id, actionType: 'session.submit', objectId: s.id,
          summary: reason ? `Submitted today's closing for review (reason: ${reason})` : "Submitted today's closing for review",
          payload: { reason, note }, actorName: actorRef.current,
        });
      }
      return null;
    },
    [ensureSession, session, profile, activeBusiness, record, products],
  );

  /** Owner reopening a submitted or rejected day to correct it before verifying. */
  const reopenSession = useCallback(async () => {
    if (!session || !activeBusiness || session.status === 'verified') return;
    const patch = { status: 'open' as const };
    setSession({ ...session, ...patch });
    await supabase.from('stock_sessions').update(patch).eq('id', session.id);
  }, [session, activeBusiness]);

  /**
   * Pick up a closing from the history list. The Close screen always edits
   * whatever `session` holds, so pointing it at an older unfinished day is all
   * it takes to carry on counting where someone left off.
   */
  const resumeSession = useCallback((s: StockSession) => {
    setSession(s);
    setSessionDate(s.session_date);
  }, []);

  const approveSession = useCallback(async (): Promise<string | null> => {
    if (!session || !activeBusiness) return null;
    const waiting = await earlierUnverified(activeBusiness.id, session.session_date);
    if (waiting) return `VERIFY_FIRST:${waiting}`;
    // A day reopened to be fixed: the next day may already be counted and holds its own deliveries.
    const later = await nextUnverifiedAfter(activeBusiness.id, session.session_date);
    const heldOf = (id: string): number | null => {
      const l = later?.lines?.find((x) => x.id === id) as (SessionLine & { held?: number }) | undefined;
      return l && typeof l.held === 'number' ? l.held : null;
    };
    const patch = { status: 'verified' as const, approved_by_name: profile?.full_name || 'Owner', approved_at: new Date().toISOString() };
    setSession({ ...session, ...patch });
    await supabase.from('stock_sessions').update(patch).eq('id', session.id);

    /*
      The money this closing brought in, written into the cash book under the
      closing's own day — not the day somebody got round to verifying it. A
      Friday closing verified on Sunday is Friday's money.
    */
    const day = closingDayLabel(session.session_date);
    const at = `${session.session_date}T12:00:00+03:00`;
    const closingItemLabel: Record<ClosingItemKind, string> = { expense: 'Expense', loss: 'Loss / breakage', debt: 'Staff debt', held: 'Held money', credit: 'Customer credit' };
    const lines: NewEntryLine[] = [];
    if (session.cash > 0) lines.push({ kind: 'sale', label: `Closing ${day} — cash`, amount: session.cash, account: 'cash' });
    if (session.mobile > 0) lines.push({ kind: 'sale', label: `Closing ${day} — mobile`, amount: session.mobile, account: 'mobile' });
    if (session.bank_in > 0) lines.push({ kind: 'sale', label: `Closing ${day} — bank`, amount: session.bank_in, account: 'bank' });
    if (Number(session.amount_to_bank || 0) > 0) lines.push({ kind: 'sale', label: `Closing ${day} — amount to bank`, amount: Number(session.amount_to_bank), account: 'bank' });
    /*
      Cash, mobile and bank are the money actually collected. Expenses paid
      from the takings, breakages, staff debt and customer credit are the rest
      of the day's sales: they are written into the book as sales covered, then
      each one out, so the cash account ends exactly on the cash counted —
      never taken off it a second time.
    */
    const covered = (session.closing_items || []).filter((i) => i.kind !== 'held' && i.amount > 0).reduce((t, i) => t + Number(i.amount), 0);
    if (covered > 0) lines.push({ kind: 'sale', label: `Closing ${day} — ${COVERED_LABEL}`, amount: covered, account: 'cash' });
    for (const item of session.closing_items || []) {
      if (item.amount <= 0) continue;
      const who = (item.note || '').trim() || null;
      if (item.kind === 'held') {
        // Kept by someone to bank or hand in later: still the business's money, in the Unbanked account.
        lines.push({ kind: 'held', label: `Held by ${who || 'someone'} (closing ${day})`, amount: item.amount, account: hasHeldBook(accounts) ? 'held' : 'cash', party: who });
        continue;
      }
      const label = item.kind === 'credit' ? `Customer credit — ${who || 'customer'} (closing ${day})` : `${item.note || closingItemLabel[item.kind]} (closing ${day})`;
      lines.push({ kind: item.kind, label, amount: -item.amount, account: 'cash', party: item.kind === 'debt' || item.kind === 'credit' ? who : null });
    }
    if (lines.length) await addLedgerLines(lines, session.id, at);

    /*
      Roll every product forward, so the next day opens exactly where this
      verified closing ended. A counted item opens on its count. An item nobody
      counted sold nothing as far as anyone recorded, so everything that was
      available — opening plus what was added — carries over. Stock received
      while this day waited for review becomes the next day's addition.
    */
    const rolled = products.map((p) => {
      const counted = session.counts[p.id] !== undefined && session.counts[p.id] !== null;
      const h = heldOf(p.id);
      return {
        id: p.id, opening: roundQty(counted ? Number(session.counts[p.id]) : p.opening + p.added),
        added: roundQty(h ?? (p.incoming || 0)), incoming: h === null ? 0 : roundQty(p.incoming || 0),
      };
    });
    setProducts((ps) => ps.map((p) => {
      const r = rolled.find((x) => x.id === p.id);
      return r ? { ...p, opening: r.opening, added: r.added, incoming: r.incoming } : p;
    }));
    for (const r of rolled) {
      await supabase.from('products').update({ opening: r.opening, added: r.added, incoming: r.incoming }).eq('id', r.id);
    }
    // The correction carries forward: the next day now opens on this day's corrected count.
    if (later) {
      const byId = new Map(rolled.map((r) => [r.id, r]));
      const base = later.lines?.length ? later.lines : products.map(snapshotLine);
      const lines = base.map((l) => {
        const r = byId.get(l.id);
        const { held: _h, ...rest } = l as SessionLine & { held?: number };
        return r ? { ...rest, opening: r.opening, added: r.added } : rest;
      });
      await supabase.from('stock_sessions').update({ lines }).eq('id', later.id);
    }
    const counted = products.filter((p) => session.counts[p.id] !== undefined);
    setRecentClosings((c) => [{ ...session, ...patch }, ...c.filter((x) => x.id !== session.id)]
      .sort((a, b) => b.session_date.localeCompare(a.session_date)).slice(0, 14));

    await record({
      businessId: activeBusiness.id, actionType: 'session.approve', objectId: session.id,
      summary: `Approved and locked ${session.session_date}'s closing`,
      payload: { rolledForward: counted.length }, actorName: actorRef.current,
    });

    /*
      Move on to the next day that still owes a count.

      A verified day is finished. Leaving the Close screen pointed at it means
      the next person to open the app is looking at a locked screen with no
      obvious way forward, when what they actually have to do is count last
      night.
    */
    const { data: next } = await supabase
      .from('stock_sessions')
      .select('*')
      .eq('business_id', activeBusiness.id)
      .lte('session_date', todayIso())
      .neq('status', 'verified')
      .order('session_date', { ascending: true })
      .limit(1);
    const following = ((next || []) as StockSession[])[0] || null;
    setSession(following);
    // The day just verified is finished; the next one to count is the day after it.
    setSessionDate(following?.session_date || nextClosingDay(session.session_date));
    return null;
  }, [session, profile, addLedgerLines, activeBusiness, record, products]);

  const fetchBooks = useCallback<DataCtx['fetchBooks']>(
    async (businessIds) => {
      if (businessIds.length === 0) return { accounts: [], ledger: [] };
      const [{ data: accs }, { data: led }] = await Promise.all([
        supabase.from('accounts').select('*').in('business_id', businessIds),
        supabase.from('ledger_entries').select('*').in('business_id', businessIds).order('created_at', { ascending: false }).limit(300),
      ]);
      return {
        accounts: (accs || []) as Accounts[],
        ledger: (led || []) as LedgerEntry[],
      };
    },
    [],
  );

  const fetchPortfolioSummary = useCallback<DataCtx['fetchPortfolioSummary']>(
    async (days) => {
      if (businesses.length === 0) return [];
      const cutoff = new Date();
      cutoff.setDate(cutoff.getDate() - days);
      const ids = businesses.map((b) => b.id);
      const { data } = await supabase
        .from('ledger_entries')
        .select('business_id, kind, amount')
        .in('business_id', ids)
        .gte('created_at', cutoff.toISOString());
      const rows = (data || []) as { business_id: string; kind: EntryKind; amount: number }[];
      return businesses.map((business) => {
        const own = rows.filter((r) => r.business_id === business.id);
        const revenue = own.filter((r) => r.kind === 'sale' || r.kind === 'payment').reduce((s, r) => s + r.amount, 0);
        const opex = own.filter((r) => r.kind === 'expense').reduce((s, r) => s + Math.abs(r.amount), 0);
        const losses = own.filter((r) => r.kind === 'loss').reduce((s, r) => s + Math.abs(r.amount), 0);
        const debt = own.filter((r) => r.kind === 'debt').reduce((s, r) => s + Math.abs(r.amount), 0);
        // Net is what the ledger actually says: money in, less what went out.
        // There was a 60% cost-of-goods guess here, which produced a confident
        // profit figure for every business out of a number nobody supplied.
        const net = revenue - opex - losses;
        return { business, revenue, opex, losses, debt, net };
      });
    },
    [businesses],
  );

  const addStaffMember = useCallback<DataCtx['addStaffMember']>(
    async ({ name, phone, title, pin, salonRole }) => {
      if (!activeBusiness || !name.trim()) return 'Enter a name';
      if (plan.limits.maxStaff >= 0 && staffMembers.length >= plan.limits.maxStaff) {
        return 'PLAN_LIMIT_STAFF';
      }
      // The error used to be dropped, so a failed insert still showed
      // "Staff member added" — and logged it.
      const { data: member, error } = await supabase
        .from('staff_members')
        .insert({ business_id: activeBusiness.id, name: name.trim(), phone: phone.trim() || null, title: title.trim() || null, sort_order: staffMembers.length, ...(salonRole ? { salon_role: salonRole } : {}) })
        .select()
        .single();
      if (error || !member) return error?.message || 'Could not add this person. Try again.';
      if (pin) {
        const { error: pinError } = await supabase.rpc('set_staff_pin', { p_member: member.id, p_pin: pin });
        if (pinError) {
          setStaffMembers((ms) => [...ms, member as StaffMember]);
          return `Added, but the PIN was not saved: ${pinError.message}`;
        }
      }
      setStaffMembers((ms) => [...ms, member as StaffMember]);
      await record({
        businessId: activeBusiness.id, actionType: 'staff.add', objectId: member?.id,
        summary: `Added ${name.trim()} to the team`, payload: { name, phone, title }, actorName: actorRef.current,
      });
      return null;
    },
    [activeBusiness, staffMembers, record, profile, plan],
  );

  const removeStaffMember = useCallback<DataCtx['removeStaffMember']>(
    async (id) => {
      if (!activeBusiness) return;
      const member = staffMembers.find((m) => m.id === id);
      setStaffMembers((ms) => ms.filter((m) => m.id !== id));
      await supabase.from('staff_members').delete().eq('id', id);
      await record({
        businessId: activeBusiness.id, actionType: 'staff.remove', objectId: id,
        summary: member ? `Removed ${member.name} from the team` : 'Removed a staff member', actorName: actorRef.current,
      });
    },
    [activeBusiness, staffMembers, record, profile],
  );

  const returnSession = useCallback<DataCtx['returnSession']>(
    async (comments) => {
      if (!session || !activeBusiness) return;
      const patch = { status: 'rejected' as const, owner_comments: comments?.trim() || null };
      setSession({ ...session, ...patch });
      await supabase.from('stock_sessions').update(patch).eq('id', session.id);
      await record({
        businessId: activeBusiness.id, actionType: 'session.return', objectId: session.id,
        summary: comments?.trim()
          ? `Returned the closing for correction: ${comments.trim()}`
          : 'Returned the closing for correction',
        payload: { comments: comments?.trim() || null }, actorName: actorRef.current,
      });
    },
    [session, activeBusiness, record, profile],
  );

  const fetchSessions = useCallback<DataCtx['fetchSessions']>(
    async (limit = 60, cols = '*') => {
      if (!activeBusiness) return [];
      const { data } = await supabase
        .from('stock_sessions')
        .select(cols)
        .eq('business_id', activeBusiness.id)
        .order('session_date', { ascending: false })
        .limit(limit);
      return (data || []) as unknown as StockSession[];
    },
    [activeBusiness],
  );

  const fetchReportSource = useCallback<DataCtx['fetchReportSource']>(
    async (businessIds, from, to) => {
      if (businessIds.length === 0) return { sessions: [], ledger: [] };
      const [{ data: sess }, { data: led }] = await Promise.all([
        supabase.from('stock_sessions').select('*').in('business_id', businessIds).gte('session_date', from).lte('session_date', to),
        supabase.from('ledger_entries').select('*').in('business_id', businessIds)
          .gte('created_at', `${from}T00:00:00.000Z`).lte('created_at', `${to}T23:59:59.999Z`),
      ]);
      return { sessions: (sess || []) as StockSession[], ledger: (led || []) as LedgerEntry[] };
    },
    [],
  );

  /**
   * Deleting a closing removes the whole record of it: the money it posted to
   * the ledger, the effect that money had on the account balances, and the
   * session row itself. The ledger rows go with the session by cascade, but the
   * balances are running totals, so they have to be unwound by hand first.
   */
  const deleteSession = useCallback<DataCtx['deleteSession']>(
    async (id) => {
      if (!activeBusiness) return null;
      const bizId = activeBusiness.id;
      const { data: row } = await supabase.from('stock_sessions').select('*').eq('id', id).maybeSingle();
      const target = row as StockSession | null;
      if (!target) return null;

      if (target.status === 'verified') {
        // Only the newest verified day can go: the days after it opened on its count.
        const { data: newer } = await supabase.from('stock_sessions').select('session_date').eq('business_id', bizId).eq('status', 'verified')
          .gt('session_date', target.session_date).order('session_date', { ascending: false }).limit(1);
        const blocker = (newer || [])[0]?.session_date as string | undefined;
        if (blocker) return `DELETE_LATER_FIRST:${blocker}`;
        // The shelf goes back to how this day found it, so the day can be counted again.
        await unrollDay(bizId, target);
      }

      const gone = await reverseClosingMoney(bizId, id);
      await supabase.from('stock_sessions').delete().eq('id', id);

      // Permanent means permanent: the session row, its ledger lines and the
      // history that describes them all go. A deleted day must not keep
      // narrating its own takings from the action log.
      await purgeActions(bizId, [id, ...gone]);
      await loadBusinessData(bizId);
      return null;
    },
    [activeBusiness, loadBusinessData],
  );

  const reopenVerified = useCallback<DataCtx['reopenVerified']>(
    async (id) => {
      if (!activeBusiness) return null;
      const bizId = activeBusiness.id;
      const { data: row } = await supabase.from('stock_sessions').select('*').eq('id', id).maybeSingle();
      const target = row as StockSession | null;
      if (!target || target.status !== 'verified') return 'NOT_VERIFIED';
      const { data: chain } = await supabase.from('stock_sessions').select('*').eq('business_id', bizId).eq('status', 'verified')
        .gte('session_date', target.session_date).order('session_date', { ascending: false });
      // Newest first: each day is rolled back onto the one before it.
      for (const d of (chain || []) as StockSession[]) {
        await reverseClosingMoney(bizId, d.id);
        await unrollDay(bizId, d);
        await supabase.from('stock_sessions').update({ status: 'open', approved_by_name: null, approved_at: null }).eq('id', d.id);
        await record({
          businessId: bizId, actionType: 'session.reopen', objectId: d.id,
          summary: `Reopened ${d.session_date}'s verified closing to correct it`, payload: {}, actorName: actorRef.current,
        });
      }
      await loadBusinessData(bizId);
      return null;
    },
    [activeBusiness, loadBusinessData, record],
  );

  const restartFromClosing = useCallback<DataCtx['restartFromClosing']>(
    async (id) => {
      if (!activeBusiness) return null;
      const bizId = activeBusiness.id;
      const { data: row } = await supabase.from('stock_sessions').select('*').eq('id', id).maybeSingle();
      const s = row as StockSession | null;
      if (!s || s.status !== 'verified') return 'NOT_VERIFIED';
      const { data: newer } = await supabase.from('stock_sessions').select('session_date').eq('business_id', bizId).eq('status', 'verified')
        .gt('session_date', s.session_date).order('session_date', { ascending: false }).limit(1);
      const blocker = (newer || [])[0]?.session_date as string | undefined;
      if (blocker) return `DELETE_LATER_FIRST:${blocker}`;
      const counts = s.counts || {};
      const opening: Record<string, number> = {};
      for (const l of s.lines || []) {
        const c = counts[l.id];
        opening[l.id] = roundQty(c === undefined || c === null ? Number(l.opening || 0) + Number(l.added || 0) : Number(c));
      }
      for (const [pid, o] of Object.entries(opening)) {
        await supabase.from('products').update({ opening: o, added: 0, incoming: 0 }).eq('id', pid).eq('business_id', bizId);
      }
      const later = await nextUnverifiedAfter(bizId, s.session_date);
      if (later) {
        const { data: prods } = await supabase.from('products').select('*').eq('business_id', bizId);
        const lines = ((prods || []) as Product[]).map(snapshotLine);
        await supabase.from('stock_sessions').update({ lines, ...(later.status === 'submitted' ? { status: 'open' } : {}) }).eq('id', later.id);
      }
      await record({
        businessId: bizId, actionType: 'stock.restart', objectId: s.id,
        summary: `Stock restarted from ${s.session_date}'s closing`, payload: { products: Object.keys(opening).length }, actorName: actorRef.current,
      });
      await loadBusinessData(bizId);
      return null;
    },
    [activeBusiness, loadBusinessData, record],
  );

  /**
   * Deleting one money entry.
   *
   * A ledger line is not just a row — it moved an account balance when it was
   * written, so removing it has to move that balance back or the cash book
   * starts lying. There is no soft delete and no tombstone: the row, and the
   * history describing it, are gone.
   */
  const deleteLedgerEntry = useCallback<DataCtx['deleteLedgerEntry']>(
    async (id) => {
      if (!activeBusiness) return;
      const entry = ledger.find((e) => e.id === id);
      if (!entry) return;

      if (accounts) {
        const v2 = hasHeldBook(accounts);
        const next = { ...accounts, [entry.account]: Number(accounts[entry.account] || 0) - Number(entry.amount) };
        setAccounts(next);
        await supabase.from('accounts').update(balanceRow(next, v2)).eq('business_id', activeBusiness.id);
      }

      await supabase.from('ledger_entries').delete().eq('id', id);
      setLedger((l) => l.filter((e) => e.id !== id));

      await purgeActions(activeBusiness.id, [id]);
      setActionLog((log) => log.filter((a) => a.object_id !== id));
    },
    [activeBusiness, ledger, accounts],
  );

  const heldBook = hasHeldBook(accounts);

  /*
    Staff submit from their own phone. This phone only learns about it by
    asking again, so the waiting list is re-read on load, whenever the app
    comes back to the front, and every minute while it is open. The day on
    screen is swapped for the fresh row when its status moved underneath.
  */
  const refreshPending = useCallback<DataCtx['refreshPending']>(async () => {
    const bizId = activeBusiness?.id;
    if (!bizId || activeBusiness?.type === 'barber') { setPendingReviews([]); return []; }
    const { data } = await supabase.from('stock_sessions').select('*').eq('business_id', bizId).eq('status', 'submitted')
      .order('session_date', { ascending: true });
    if (loadingFor.current && loadingFor.current !== bizId) return [];
    const rows = (data || []) as StockSession[];
    setPendingReviews(rows);
    const currentId = sessionIdRef.current;
    if (currentId) {
      const fresh = rows.find((r) => r.id === currentId);
      if (fresh) setSession((cur) => (cur && cur.id === fresh.id && cur.status !== fresh.status ? fresh : cur));
      else {
        const { data: row } = await supabase.from('stock_sessions').select('*').eq('id', currentId).maybeSingle();
        if (row) setSession((cur) => (cur && cur.id === row.id && cur.status !== (row as StockSession).status ? (row as StockSession) : cur));
      }
    }
    return rows;
  }, [activeBusiness]);

  const sessionIdRef = useRef<string | null>(null);
  sessionIdRef.current = session?.id ?? null;
  useEffect(() => {
    void refreshPending();
    const onFront = () => { if (document.visibilityState !== 'hidden') void refreshPending(); };
    window.addEventListener('focus', onFront);
    document.addEventListener('visibilitychange', onFront);
    const timer = window.setInterval(onFront, 60_000);
    return () => {
      window.removeEventListener('focus', onFront);
      document.removeEventListener('visibilitychange', onFront);
      window.clearInterval(timer);
    };
  }, [refreshPending, session?.id, session?.status]);

  const fetchOutstanding = useCallback<DataCtx['fetchOutstanding']>(async (businessIds) => {
    if (!businessIds.length) return { items: [], payments: [] };
    const names = new Map(businesses.map((b) => [b.id, b.name]));
    const several = businessIds.length > 1;
    const { data: sess } = await supabase.from('stock_sessions').select('session_date, closing_items, business_id, status')
      .in('business_id', businessIds).eq('status', 'verified');
    const items: OwedItem[] = [];
    for (const s of (sess || []) as Pick<StockSession, 'session_date' | 'closing_items' | 'business_id'>[]) {
      for (const i of s.closing_items || []) {
        if ((i.kind === 'debt' || i.kind === 'held' || i.kind === 'credit') && Number(i.amount) > 0) {
          items.push({ kind: i.kind, name: i.note || '', amount: Number(i.amount), date: s.session_date, business: several ? names.get(s.business_id) : undefined });
        }
      }
    }
    const payments: OwedPayment[] = [];
    if (heldBook) {
      const { data: led } = await supabase.from('ledger_entries').select('kind, amount, account, party, created_at, business_id')
        .in('business_id', businessIds).in('kind', ['repaid', 'settle', 'credit_paid']);
      for (const l of (led || []) as LedgerEntry[]) {
        // A hand-in is two lines (out of held, into an account); count the held side once.
        if (l.kind === 'settle' && l.account !== 'held') continue;
        payments.push({ kind: l.kind as OwedPayment['kind'], party: l.party || '', amount: Math.abs(Number(l.amount)), date: l.created_at.slice(0, 10), business: several ? names.get(l.business_id) : undefined });
      }
    }
    return { items, payments };
  }, [businesses, heldBook]);

  const handInHeld = useCallback<DataCtx['handInHeld']>(async (party, amount, to) => {
    if (!activeBusiness || !heldBook) return 'SETUP_NEEDED';
    if (!(amount > 0)) return 'BAD_AMOUNT';
    const label = `Held money handed in — ${party}`;
    await addLedgerLines([
      { kind: 'settle', label, amount: -amount, account: 'held', party },
      { kind: 'settle', label, amount, account: to, party },
    ]);
    return null;
  }, [activeBusiness, heldBook, addLedgerLines]);

  const repayDebt = useCallback<DataCtx['repayDebt']>(async (party, amount, to) => {
    if (!activeBusiness || !heldBook) return 'SETUP_NEEDED';
    if (!(amount > 0)) return 'BAD_AMOUNT';
    await addLedgerLines([{ kind: 'repaid', label: `Debt repaid — ${party}`, amount, account: to, party }]);
    return null;
  }, [activeBusiness, heldBook, addLedgerLines]);

  const receiveCredit = useCallback<DataCtx['receiveCredit']>(async (party, amount, to) => {
    if (!activeBusiness || !heldBook) return 'SETUP_NEEDED';
    if (!(amount > 0)) return 'BAD_AMOUNT';
    await addLedgerLines([{ kind: 'credit_paid', label: `Customer paid — ${party}`, amount, account: to, party }]);
    return null;
  }, [activeBusiness, heldBook, addLedgerLines]);

  const displayName = profile?.full_name || authSession?.user?.email?.split('@')[0] || 'there';

  const updateStaffMember = useCallback<DataCtx['updateStaffMember']>(async (id, patch) => {
    const { data, error } = await supabase.from('staff_members').update(patch).eq('id', id).select().single();
    if (error || !data) return error?.message || 'Could not save';
    setStaffMembers((xs) => xs.map((m) => (m.id === id ? (data as StaffMember) : m)));
    return null;
  }, []);

  const refreshMoney = useCallback(async () => {
    if (!activeBusiness) return;
    const [{ data: acc }, { data: led }] = await Promise.all([
      supabase.from('accounts').select('*').eq('business_id', activeBusiness.id).maybeSingle(),
      supabase.from('ledger_entries').select('*').eq('business_id', activeBusiness.id).order('created_at', { ascending: false }).limit(100),
    ]);
    if (acc) setAccounts(acc as Accounts);
    if (led) setLedger(led as LedgerEntry[]);
  }, [activeBusiness]);

  const transferStock = useCallback<DataCtx['transferStock']>(async (toBusinessId, items, note) => {
    if (!activeBusiness) return 'No business';
    const { error } = await supabase.rpc('transfer_stock', {
      p_from: activeBusiness.id, p_to: toBusinessId, p_items: items, p_note: note || null, p_by: actorRef.current || profile?.full_name || null,
    });
    if (error) return error.message;
    // The shelf changed underneath: read this business's stock and cash book again.
    const { data: prods } = await supabase.from('products').select('*').eq('business_id', activeBusiness.id).order('sort_order');
    if (prods) setProducts(prods as Product[]);
    await refreshMoney();
    await record({
      businessId: activeBusiness.id, actionType: 'stock.transfer',
      summary: `Sent ${items.length} product${items.length === 1 ? '' : 's'} to ${businesses.find((b) => b.id === toBusinessId)?.name || 'another business'}`,
      payload: { to: toBusinessId, items, note: note || null }, actorName: actorRef.current,
    });
    return null;
  }, [activeBusiness, profile, refreshMoney, record, businesses]);

  const undoTransfer = useCallback<DataCtx['undoTransfer']>(async (transferId) => {
    if (!activeBusiness) return 'No business';
    const { error } = await supabase.rpc('undo_stock_transfer', { p_id: transferId, p_by: actorRef.current || profile?.full_name || null });
    if (error) return error.message;
    const { data: prods } = await supabase.from('products').select('*').eq('business_id', activeBusiness.id).order('sort_order');
    if (prods) setProducts(prods as Product[]);
    await refreshMoney();
    await record({ businessId: activeBusiness.id, actionType: 'stock.transfer.undo', objectId: transferId, summary: 'Undid a stock transfer', payload: { transfer: transferId }, actorName: actorRef.current });
    return null;
  }, [activeBusiness, profile, refreshMoney, record]);

  const value: DataCtx = {
    ready,
    loadError,
    reload,
    profile,
    businesses,
    activeBusiness,
    products,
    accounts,
    ledger,
    session,
    recentClosings,
    transferStock,
    accountSettings,
    updateAccountSettings,
    canStartDay,
    actionLog,
    staffMembers,
    subscription,
    plan,
    trialDays,
    onTrial,
    refreshSubscription,
    setLang,
    setTheme,
    role,
    lockToStaff,
    unlockOwner,
    ownerPinSet,
    setOwnerPin,
    activeStaff,
    staffAccount,
    signInStaff,
    signOutStaff,
    setStaffPin,
    fetchStaffWithPins,
    displayName,
    completeOnboarding,
    addBusiness,
    updateBusiness,
    switchBusiness,
    updateProductPrice,
    reorderProducts,
    addStock,
    setAddedStock,
    undoTransfer,
    addProduct,
    addProductsBulk,
    updateProductFields,
    deleteProduct,
    setClosingCount,
    setSessionMoney,
    addClosingItem,
    removeClosingItem,
    submitSession,
    approveSession,
    returnSession,
    reopenSession,
    reopenVerified,
    pendingReviews,
    refreshPending,
    heldBook,
    fetchOutstanding,
    handInHeld,
    repayDebt,
    receiveCredit,
    restartFromClosing,
    resumeSession,
    sessionDate,
    openSessionForDate,
    fetchSessions,
    deleteSession,
    deleteLedgerEntry,
    fetchReportSource,
    addLedgerLines,
    refreshMoney,
    fetchPortfolioSummary,
    fetchBooks,
    addStaffMember,
    updateStaffMember,
    removeStaffMember,
  };

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useData() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useData must be used within DataProvider');
  return ctx;
}
