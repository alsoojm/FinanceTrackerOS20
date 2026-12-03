/**
 * Finance tracker: bank alerts from Gmail, the phone widgets' data, and tagging.
 *
 * Lives inside your finance Google Sheet (Extensions > Apps Script), next to
 * Room.gs. It does the whole job in Google's cloud, so no computer has to stay on.
 *
 *   pollAlerts      every 5 minutes: reads new bank alerts from Gmail into the
 *                   "Alert log" tab, then rebuilds the widget data when anything
 *                   changed (or every 30 minutes regardless, so "today" moves on).
 *   doGet           the private web address the phone widgets read. It needs
 *                   the secret key, and it also takes the tags set on the phone.
 *   setup           run once: makes the tabs, the key and the 5-minute trigger.
 *   showWidgetLink  run after deploying: prints the link for the phone.
 *   rotateKey       if the link ever leaks: a new key.
 *
 * It only reads mail. Nothing is marked read, moved, labelled or deleted.
 * The workbook's own tabs are only read. The script writes to four tabs of
 * its own: Alert log, Phone tags, Alerts ledger and Widget cache.
 *
 * Everything you are meant to change is in the CONFIG block below. The cell
 * addresses the script reads are in LAYOUT, and match workbook/build_workbook.py.
 */

// ================================================================ CONFIG

const CONFIG = {
  // Your home currency, as it appears in the alerts (ISO code).
  currency: "USD",
  // Other currencies the alerts may show, and roughly how many home-currency
  // units one unit costs on your card (fees included). Used only to sanity
  // check a foreign charge against the card's balance change.
  fx: { EUR: 1.10, GBP: 1.30 },
  fxTolerance: 0.08,
  // IANA time zone for every date and time (also set on the Sheet by setup).
  timeZone: "America/New_York",
  // Credit card limit. The card's "available balance" in an alert is read
  // against it to work out what the card owes. 0 if you have no credit card.
  cardLimit: 5000,
  // Usual day of the month the salary lands. The Payday tab has the real dates.
  salaryDay: 25,
  // Below this the current account shows amber on the widget.
  lowCurrentAccount: 500,
  countCardCreditAsSpendable: false,
  // Every alert email has this text in its subject (the iPhone Shortcut puts
  // it there, or your bank does if it emails alerts itself).
  subjectMarker: "Bank alert",
  // How an account is named in the alerts. A name that starts with one of
  // the words, or a number that ends with one of the endings, is that account.
  // Never put a full account number here: the last 3 or 4 digits are enough.
  accounts: {
    current: { words: ["CURRENT", "CHECKING", "DEBIT"], endings: [] },
    savings: { words: ["SAVING"], endings: [] },
    card: { words: ["CARD", "CREDIT", "VISA", "MASTERCARD", "AMEX"], endings: [] },
  },
  // The label of the one payday transfer the widget checks for, beyond the
  // move to savings (for example a child's account). Empty to skip it. Its
  // amount is LAYOUT.paydayTransfer.
  paydayTransferLabel: "Payday: move to the kids' account",
  // The fund that pays for the occasions calendar on the Funds tab.
  occasionsFund: "Gifts",
  // Short names for long fund names on the widgets.
  fundLabels: { "Car maintenance": "Car", "Government & admin fees": "Gov fees",
    "Home maintenance": "Home" },
  alertOccasionDays: 21,
  alertBillDays: 2,
};

// Where the script reads the workbook. Rows and columns are 1-based.
const LAYOUT = {
  monitor: "Weekly Monitor",
  loadedTo: "C5",            // the last day the Transactions tab covers
  cycleBudget: "C8",
  spentInCycle: "C9",
  unmapped: "C17",
  groupRows: [26, 48],       // B group, C budget, D spent, F last 7 days, G status
  balanceRows: [85, 136],    // B week ending, C current, D savings, E card owed

  settings: "Settings",
  planningSalary: "C5",
  paydayTransfer: "C8",      // amount of CONFIG.paydayTransferLabel per cycle
  emergencyPerCycle: "C10",
  floor: "C11",              // the "no touch" emergency money inside savings
  loanOnPayday: "C12",       // a loan the bank takes the moment the salary lands
  billRows: [16, 29],        // B bill, C amount, D day of month
  committedFirstRow: 33,     // B what, C amount, D expected, F paid from, G until

  categories: "Categories",
  categoryFirstRow: 5,       // A category, B bucket, C group, D monthly, E phone tag
  fixedTotal: "H5",
  everydayTotal: "H6",

  goals: "Goals",
  freeCash: ["C5", "D5", "F5"],   // target, have, by
  emergency: ["C6", "D6", "F6"],

  funds: "Funds",
  fundRows: [5, 18],         // B fund, C per cycle, D started, I spent this cycle, J balance; then "Total"
  occasionRows: [22, 80],    // B date, C occasion, D planned

  payday: "Payday",
  cycleRows: [27, 60],       // B payday, C salary, D label, H adjustment, J top-up

  transactions: "Transactions",
  transactionFirstRow: 5,    // A date, C description, J bucket, K spent, L one-off

  merchants: "Merchants",
  merchantFirstRow: 5,       // A pattern, B category, C ask?
};

// Mail.
const LOOKBACK_DAYS = 10;
const RECENT_KEPT = 400;
const MOVES_KEPT_DAYS = 45;
const FIRST_RUN_DAYS = 45;     // how far back the very first run reads
// Gmail limits how fast one account can read messages. The first run has a
// few hundred to read, so each run reads at most this many (newest first),
// with a short pause between them. The 45-day backfill takes a few runs.
const MAX_READS_PER_RUN = 40;
const READ_PAUSE_MS = 250;

// The script's own tabs.
const TAB_LOG = "Alert log";
const TAB_TAGS = "Phone tags";
const TAB_LEDGER = "Alerts ledger";
const TAB_CACHE = "Widget cache";
const TAG_KEEP_DAYS = 60;
const REBUILD_EVERY_MINUTES = 30;
const SERVE_CACHE_MINUTES = 10;
const DAY_MS = 86400000;

// ---------------------------------------------------------------- dates
//
// Calendar dates are "YYYY-MM-DD" strings and times are ISO stamps with the
// local offset ("2026-11-26T09:27:22-05:00"). Strings of one shape compare
// and sort correctly as plain text.

function ymdToMs(ymd) {
  const p = ymd.split("-").map(Number);
  return Date.UTC(p[0], p[1] - 1, p[2]);
}

function msToYmd(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

function addDays(ymd, n) {
  return msToYmd(ymdToMs(ymd) + n * DAY_MS);
}

function diffDays(a, b) {          // a - b, in days
  return Math.round((ymdToMs(a) - ymdToMs(b)) / DAY_MS);
}

function daysInMonth(year, month) { // month 1..12
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function ymdParts(ymd) {
  const p = ymd.split("-").map(Number);
  return { y: p[0], m: p[1], d: p[2] };
}

function maxYmd(a, b) { return a > b ? a : b; }

const MONTHS = ["January", "February", "March", "April", "May", "June", "July",
  "August", "September", "October", "November", "December"];

function monthLabel(ymd) {
  const p = ymdParts(ymd);
  return `${MONTHS[p.m - 1]} ${p.y}`;
}

// The offset of CONFIG.timeZone at a moment, as "+03:00". Apps Script knows
// every zone's rules, daylight saving included. Off-line tests set TEST_OFFSET.
let TEST_OFFSET = "+00:00";
function tzOffset(d) {
  if (typeof Utilities !== "undefined") {
    const z = Utilities.formatDate(d, CONFIG.timeZone, "XXX");
    return z === "Z" ? "+00:00" : z;
  }
  return TEST_OFFSET;
}

function offsetMs(off) {
  const m = /^([+-])(\d{2}):(\d{2})$/.exec(off);
  if (!m) return 0;
  const v = (Number(m[2]) * 60 + Number(m[3])) * 60000;
  return m[1] === "-" ? -v : v;
}

// A Date to the local calendar date.
function dateToYmd(d) {
  return new Date(d.getTime() + offsetMs(tzOffset(d))).toISOString().slice(0, 10);
}

// A Date to a local time stamp, to the second.
function stampOf(d) {
  const off = tzOffset(d);
  return new Date(d.getTime() + offsetMs(off)).toISOString().slice(0, 19) + off;
}

function stampDate(stamp) { return String(stamp).slice(0, 10); }

function stampMs(stamp) { return new Date(stamp).getTime(); }

// ---------------------------------------------------------------- numbers

// Banker's rounding, as Python's round() does it: the exact binary value is
// rounded to the nearest, and only a true half (e.g. 0.125) goes to the even
// neighbour. (The first version of this system ran in Python, and the
// numbers were kept identical.)
function pyRound(x, digits) {
  digits = digits || 0;
  if (!isFinite(x)) return x;
  const full = Math.abs(x).toFixed(100);
  const point = full.indexOf(".");
  const tail = full.slice(point + 1 + digits);
  let out;
  if (/^50*$/.test(tail)) {
    const kept = full.slice(0, point + 1 + digits);
    const lastDigit = Number(kept.replace(".", "").slice(-1));
    const down = Number(kept);
    const step = Math.pow(10, -digits);
    out = lastDigit % 2 === 0 ? down : Number((down + step).toFixed(digits));
    if (x < 0) out = -out;
  } else {
    out = Number(x.toFixed(digits));
  }
  return out === 0 ? 0 : out;   // never "-0"
}

function r2(x) { return pyRound(x, 2); }

// Grouped thousands, no decimals, a hyphen for negatives.
function fmt0(x) {
  const n = pyRound(Math.abs(x), 0);
  const s = String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return x < 0 ? "-" + s : s;
}

function num(value, dflt) {
  if (typeof value === "number" && isFinite(value)) return value;
  if (typeof value === "boolean") return value ? 1 : 0;
  return dflt === undefined ? 0 : dflt;
}

function asDate(value) {
  if (value instanceof Date && !isNaN(value)) return dateToYmd(value);
  return null;
}

function sum(list) { return list.reduce((a, b) => a + b, 0); }

function pyStrip(s) { return String(s).replace(/^\s+|\s+$/g, ""); }

// ---------------------------------------------------------------- the workbook
//
// A thin reader over the Sheet. Each tab is read once per build, as values
// (what the formulas show). Rows and columns are 1-based.

function makeBook(getGrid) {
  const cache = {};
  function grid(name) {
    if (!(name in cache)) cache[name] = getGrid(name);
    return cache[name];
  }
  function cell(name, row, col) {
    const g = grid(name);
    if (!g || row < 1 || row > g.length) return "";
    const r = g[row - 1];
    if (!r || col < 1 || col > r.length) return "";
    const v = r[col - 1];
    return v === undefined || v === null ? "" : v;
  }
  function a1(name, ref) {
    const m = /^([A-Z]+)(\d+)$/.exec(ref);
    let col = 0;
    for (const ch of m[1]) col = col * 26 + (ch.charCodeAt(0) - 64);
    return cell(name, Number(m[2]), col);
  }
  return {
    has: (name) => grid(name) !== null,
    cell: cell,
    a1: a1,
    maxRow: (name) => (grid(name) || []).length,
  };
}

function sheetBook(ss) {
  return makeBook((name) => {
    const sheet = ss.getSheetByName(name);
    return sheet ? sheet.getDataRange().getValues() : null;
  });
}

// ---------------------------------------------------------------- alert parsing

// A currency mark before a figure: a code (USD, QAR), a local mark (QR, R$)
// or a symbol.
const _CUR = "(?:[A-Z]{3}|[A-Z]{1,2}\\$|QR|[$€£¥₹])";
const _MONEY = "(?:" + _CUR + ")?\\s*([0-9][0-9,]*(?:\\.[0-9]+)?)";
const RE_BALANCE = new RegExp("(?:Available|Current)\\s+Balance\\s*:\\s*" + _MONEY, "i");
const RE_CARD = /^\s*Card(?:\s+number)?\s*:\s*(\S+)/im;
// A debit card or a cash machine spends from the current account.
const RE_DEBIT_CARD = /^\s*Debit\s+card\s*:|^\s*Type\s*:\s*(?:ATM|Debit\s+card|Cash\s+withdrawal)/im;
const RE_ACCOUNT = /^\s*Account\s+number\s*:\s*(\S+)/im;
const RE_FROM_DEBIT = /Debit\s+Account\s+(\w+)/i;
const RE_AMOUNT = new RegExp(
  "(?:(?:Payment\\s+amount|Payment|Amount)\\s*:|Payment\\s+of)\\s*(?:([A-Z]{3})\\s*)?" + _MONEY, "i");
const RE_CURRENCY = /^\s*Currency\s*:\s*([A-Z]{3})\b/im;
const RE_LOCATION = /^\s*(?:Location|Merchant)\s*:\s*(.+)$/im;
const RE_SALARY = /Salary\s+Amount\s*:|^\s*Type\s*:\s*Salary/im;
const RE_REFUND = /Type\s*:\s*Refund/i;
// Paying the credit card from the current account. The alert quotes the
// current account's balance, never the card's.
const RE_CARD_PAYMENT = /(?:To\s*:|\bto|\bfor)\s*(?:[A-Za-z]+\s+)?credit\s+card(?!\s+number)|^\s*Type\s*:\s*Card\s+payment/im;
const RE_ORIGINAL_SMS = /Original\s+SMS\s*:/i;
const RE_REPLY_SUBJECT = /^\s*(re|fwd?|aw)\s*:/i;
const RE_NAMED_ACCOUNT = /^\s*(?:From|To)\s+account\s*:\s*(\w+)/im;
const RE_TO_ACCOUNT = /^\s*To\s*:\s*(\w+)\s+account/im;
const RE_PLAIN_ACCOUNT = /^\s*Account\s*:\s*(\w+)/im;

const FIELD_LABELS = [
  "Contact for suspicious activity", "Transaction details", "Payment amount",
  "Card number", "Debit card",
  "Account number", "Available balance", "Current balance", "Salary Amount",
  "From account", "To account", "Merchant", "Source",
  "Value Date", "Date/time", "Location", "Contact", "Currency", "Payment", "Amount", "Account",
  "Card", "Type", "From", "To", "Date",
];
const RE_FIELD = new RegExp(
  "(?<![A-Za-z])(" + FIELD_LABELS.map((l) => l.replace(/[.*+?^${}()|[\]\\\/]/g, "\\$&")).join("|") + ")\\s*:",
  "gi");

// Every field on its own line. The body can arrive as one long line.
function normalise(body) {
  body = String(body).replace(/ /g, " ").replace(/\r/g, "");
  body = body.replace(RE_FIELD, (m, label) => "\n" + label + ":");
  return body.split("\n").map(pyStrip).filter((line) => line).join("\n");
}

function moneyText(text) {
  if (text === undefined || text === null) return null;
  const v = Number(String(text).replace(/,/g, ""));
  return isNaN(v) ? null : v;
}

// "current", "savings", "card" or null, from a name or number in an alert.
function accountKind(name) {
  name = String(name || "").toUpperCase();
  const digits = name.replace(/\D/g, "");
  for (const kind of ["savings", "current", "card"]) {
    const rule = CONFIG.accounts[kind] || {};
    if ((rule.words || []).some((w) => name.startsWith(String(w).toUpperCase()))) return kind;
    if (digits && (rule.endings || []).some((e) => e && digits.endsWith(String(e)))) return kind;
  }
  return null;
}

// Whose balance the alert is quoting. Most specific test first.
function whichAccount(body) {
  const tests = [RE_NAMED_ACCOUNT, RE_ACCOUNT, RE_PLAIN_ACCOUNT, RE_FROM_DEBIT, RE_TO_ACCOUNT];
  for (const pattern of tests) {
    const m = pattern.exec(body);
    if (m) return accountKind(m[1]);
  }
  // The debit card spends from the current account.
  if (RE_DEBIT_CARD.test(body)) return "current";
  return RE_CARD.test(body) ? "card" : null;
}

// One alert to a fact, or null. The bank's own SMS (after "Original SMS:",
// in the subject or the body) is read first, then the labelled fields the
// iPhone Shortcut wrote (see shortcut/README.md).
function parseAlert(subject, body) {
  subject = String(subject || "");
  body = String(body || "");
  if (subject.toLowerCase().indexOf(CONFIG.subjectMarker.toLowerCase()) < 0) return null;

  let raw = null;
  for (const part of ["body", "subject"]) {
    const text = part === "body" ? body : subject;
    const m = RE_ORIGINAL_SMS.exec(text);
    if (m) {
      if (part === "body") body = text.slice(0, m.index);
      raw = pyStrip(text.slice(m.index + m[0].length)) || null;
      break;
    }
  }

  if (raw) {
    const fact = readFields(raw);
    if (fact && fact.kind !== "refund") {
      fact.raw = raw;
      fact.source = "sms";
      return fact;
    }
  }
  const fact = readFields(body);
  if (fact) {
    fact.raw = raw;
    fact.source = "model";
  }
  return fact;
}

function readFields(body) {
  body = normalise(body);
  const bm = RE_BALANCE.exec(body);
  const balance = bm ? moneyText(bm[1]) : null;

  const am = RE_AMOUNT.exec(body);
  const amount = am ? moneyText(am[2]) : null;
  const cm = RE_CURRENCY.exec(body);
  const currency = am ? String((cm && cm[1]) || am[1] || CONFIG.currency).toUpperCase() : null;

  const lm = RE_LOCATION.exec(body);
  const where = lm ? pyStrip(lm[1]) : null;

  const target = whichAccount(body);

  if (target === null || balance === null) {
    if (RE_REFUND.test(body) && amount !== null) {
      return { kind: "refund", amount: amount, where: where };
    }
    return null;
  }
  return {
    kind: target,
    balance: balance,
    amount: amount,
    currency: currency,
    where: where,
    refund: RE_REFUND.test(body),
    card_payment: target === "current" && RE_CARD_PAYMENT.test(body),
    salary: target === "current" && RE_SALARY.test(body),
    debit_card: target === "current" && RE_DEBIT_CARD.test(body),
  };
}

const RE_TAG_BREAK = /<\s*(?:br|\/p|\/div|\/tr|\/li|\/h[1-6])\s*\/?\s*>/gi;
const RE_TAG_ANY = /<[^>]+>/g;
const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

function htmlUnescape(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === "#") {
      const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return isNaN(code) ? m : String.fromCodePoint(code);
    }
    const v = ENTITIES[e.toLowerCase()];
    return v === undefined ? m : v;
  });
}

function htmlToText(raw) {
  let text = String(raw).replace(RE_TAG_BREAK, "\n");
  text = text.replace(RE_TAG_ANY, "");
  text = htmlUnescape(text);
  return text.replace(/ /g, " ").replace(/\r/g, "");
}

// The home-currency cost of one card charge. A foreign charge is taken from
// the drop in the card's available balance when that drop is close to the
// rough conversion, since that is what the bank really charged.
function chargeAmount(fact, previousAvailable, available) {
  const stated = fact.amount;
  const currency = fact.currency;
  if (!stated) return null;
  if (currency === CONFIG.currency) return stated;
  const rate = CONFIG.fx[currency];
  const estimate = rate ? r2(stated * rate) : null;
  if (previousAvailable !== null && previousAvailable !== undefined) {
    const difference = r2(previousAvailable - available);
    if (difference > 0 && (estimate === null
        || Math.abs(difference - estimate) <= estimate * CONFIG.fxTolerance)) {
      return difference;
    }
  }
  return estimate;
}

// alerts: [{at, subject, body}] oldest first.
function latestBalances(alerts) {
  const live = { card: null, current: null, savings: null, last: null,
    transactions: [], salary: null, moves: [] };
  let previousAvailable = null;

  for (const alert of alerts) {
    const fact = parseAlert(alert.subject, alert.body);
    if (!fact) continue;
    const stamp = alert.at;

    if (fact.kind === "card") {
      const available = fact.balance;
      const charged = chargeAmount(fact, previousAvailable, available);
      if (charged && !fact.refund) {
        live.transactions.push({
          at: stamp,
          amount: charged,
          where: pyStrip(fact.where || "") || null,
          stated: fact.amount,
          raw: fact.raw,
          currency: fact.currency,
        });
      }
      previousAvailable = available;
      const owed = r2(CONFIG.cardLimit - available);
      live.card = { available: available, owed: owed, in_credit: owed < 0, at: stamp };
    } else if (fact.kind === "current" || fact.kind === "savings") {
      if (fact.salary && fact.amount) {
        live.salary = {
          at: stamp,
          amount: fact.amount,
          balance_before: (live.current || {}).balance === undefined ? null : live.current.balance,
          balance_after: fact.balance,
        };
      }
      const before = (live[fact.kind] || {}).balance;
      live.moves.push({
        at: stamp,
        account: fact.kind,
        delta: before !== undefined && before !== null ? r2(fact.balance - before) : null,
        amount: fact.amount,
        salary: Boolean(fact.salary),
        raw: fact.raw,
      });
      live[fact.kind] = { balance: fact.balance, at: stamp };
      // A debit-card payment or ATM withdrawal is spending too: it joins the
      // charges to classify and sort, and never touches the credit card.
      if (fact.debit_card && fact.amount && !fact.refund) {
        live.transactions.push({
          at: stamp,
          amount: fact.amount,
          where: pyStrip(fact.where || "") || null,
          stated: fact.amount,
          raw: fact.raw,
          currency: fact.currency,
          debit: true,
        });
      }
      if (fact.card_payment && fact.amount && live.card) {
        const available = r2(live.card.available + fact.amount);
        previousAvailable = available;
        const owed = r2(CONFIG.cardLimit - available);
        live.card = { available: available, owed: owed, in_credit: owed < 0, at: stamp,
          from_payment: true };
      }
    }

    if (fact.amount !== null && fact.amount !== undefined && fact.kind !== "refund") {
      live.last = { amount: fact.amount, currency: fact.currency, where: fact.where, at: stamp };
    }
  }
  live.transactions = live.transactions.slice(-RECENT_KEPT);
  return live;
}

// The live picture from the alert log: balances and charges from the
// reading window, the last salary ever seen, and 45 days of account moves.
function liveFromLog(entries, nowMs, loadedTo, status) {
  entries = entries.slice().sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  const today = dateToYmd(new Date(nowMs));
  let days = LOOKBACK_DAYS;
  if (loadedTo) days = Math.max(LOOKBACK_DAYS, Math.min(diffDays(today, loadedTo) + 2, 40));
  const since = nowMs - days * DAY_MS;
  const windowed = entries.filter((e) => stampMs(e.at) >= since);

  const live = latestBalances(windowed);
  const all = latestBalances(entries);
  if (!live.salary) live.salary = all.salary;
  const horizon = nowMs - MOVES_KEPT_DAYS * DAY_MS;
  live.moves = all.moves.filter((m) => stampMs(m.at) >= horizon);
  live.alerts_seen = windowed.length;
  live.checked_at = (status && status.checked_at) || null;
  if (status && status.error) {
    live.error = status.error;
    live.error_at = status.error_at || null;
  }
  return live;
}

// ---------------------------------------------------------------- budget pieces

function readLive(data, snapshot) {
  if (!data) return null;
  function newer(entry) {
    if (!entry || !entry.at) return false;
    if (snapshot === null || snapshot === undefined) return true;
    return stampDate(entry.at) >= snapshot;
  }
  return {
    card: newer(data.card) ? data.card : null,
    current: newer(data.current) ? data.current : null,
    savings: newer(data.savings) ? data.savings : null,
    last: data.last === undefined ? null : data.last,
    transactions: data.transactions || [],
    salary: data.salary === undefined ? null : data.salary,
    moves: data.moves === undefined ? null : data.moves,
    checked_at: data.checked_at === undefined ? null : data.checked_at,
    error: data.error === undefined ? null : data.error,
    error_at: data.error_at === undefined ? null : data.error_at,
  };
}

function latestBalanceRow(book) {
  let best = null;
  const M = LAYOUT.monitor;
  for (let row = LAYOUT.balanceRows[0]; row <= LAYOUT.balanceRows[1]; row++) {
    if (asDate(book.cell(M, row, 2)) === null) continue;
    const filled = [3, 4, 5, 7, 8, 9, 10, 11].some(
      (col) => typeof book.cell(M, row, col) === "number");
    if (filled) best = row;
  }
  return best;
}

function coreSpend(book, monthStart, through) {
  let ordinary = 0.0;
  let oneoff = 0.0;
  const items = [];
  const T = LAYOUT.transactions;
  const last = book.maxRow(T);
  for (let row = LAYOUT.transactionFirstRow; row <= last; row++) {
    const when = asDate(book.cell(T, row, 1));
    if (when === null || !(monthStart <= when && when <= through)) continue;
    if (book.cell(T, row, 10) !== "Day to day") continue;
    const amount = num(book.cell(T, row, 11));
    if (amount <= 0) continue;
    const flag = pyStrip(String(book.cell(T, row, 12) || "")).toUpperCase();
    if (flag.startsWith("Y")) {
      oneoff += amount;
      const label = String(book.cell(T, row, 3) || "");
      items.push({
        date: when,
        what: pyStrip(label.split("—")[0]).slice(0, 40) || label.slice(0, 40),
        amount: r2(amount),
      });
    } else {
      ordinary += amount;
    }
  }
  items.sort((a, b) => b.amount - a.amount);
  return [r2(ordinary), r2(oneoff), items];
}

function categoryTable(book) {
  const out = [];
  const M = LAYOUT.monitor;
  for (let row = LAYOUT.groupRows[0]; row <= LAYOUT.groupRows[1]; row++) {
    const name = book.cell(M, row, 2);
    if (!name) continue;
    const budget = num(book.cell(M, row, 3));
    const spent = num(book.cell(M, row, 4));
    out.push({
      name: String(name),
      budget: r2(budget),
      spent: r2(spent),
      pct: budget ? pyRound(spent / budget, 3) : null,
      last7: r2(num(book.cell(M, row, 6))),
      status: String(book.cell(M, row, 7) || ""),
    });
  }
  return out;
}

// The regular bills on the Settings tab that have a day of the month:
// [label, day, amount, taken on payday?].
function bills(book) {
  const S = LAYOUT.settings;
  const out = [];
  for (let row = LAYOUT.billRows[0]; row <= LAYOUT.billRows[1]; row++) {
    const label = pyStrip(String(book.cell(S, row, 2) || ""));
    const day = num(book.cell(S, row, 4), null);
    if (!label || day === null || day < 1 || day > 31) continue;
    const onPayday = pyStrip(String(book.cell(S, row, 5) || "")).toUpperCase().startsWith("Y");
    out.push([label, Math.round(day), num(book.cell(S, row, 3)), onPayday]);
  }
  return out;
}

function upcoming(book, loadedTo, horizonDays, loanPaidUntil) {
  if (horizonDays === undefined) horizonDays = 16;
  const list = bills(book);
  const due = [];
  for (let offset = 1; offset <= horizonDays; offset++) {
    const when = addDays(loadedTo, offset);
    const p = ymdParts(when);
    const lastDay = daysInMonth(p.y, p.m);
    for (const [label, day, amount, onPayday] of list) {
      if (p.d === Math.min(day, lastDay)) {
        if (onPayday && loanPaidUntil && when <= loanPaidUntil) continue;
        due.push({ date: when, what: label, amount: r2(amount) });
      }
    }
  }
  due.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return due;
}

function fundTotals(book, cycleStart) {
  const out = { held: 0.0, spent: 0.0, per_cycle: 0.0, by_fund: {} };
  const F = LAYOUT.funds;
  if (!book.has(F)) return out;
  for (let row = LAYOUT.fundRows[0]; row <= LAYOUT.fundRows[1] + 1; row++) {
    const name = book.cell(F, row, 2);
    if (!name) continue;
    if (pyStrip(String(name)).toLowerCase() === "total") {
      out.held = Math.max(0.0, num(book.cell(F, row, 10)));
      out.spent = num(book.cell(F, row, 9));
      break;
    }
    out.by_fund[String(name)] = { balance: num(book.cell(F, row, 10)),
      spent_cycle: num(book.cell(F, row, 9)) };
    const started = asDate(book.cell(F, row, 4));
    if (cycleStart === undefined || cycleStart === null || started === null || started <= cycleStart) {
      out.per_cycle += num(book.cell(F, row, 3));
    }
  }
  return out;
}

function goalsAndAlerts(book, today, charges, toTagCount, due) {
  const goals = { funds: [], occasions: [] };
  const G = LAYOUT.goals;
  if (book.has(G)) {
    const [fcT, fcH, fcB] = LAYOUT.freeCash;
    const [emT, emH, emB] = LAYOUT.emergency;
    goals.free_cash = { have: num(book.a1(G, fcH)), target: num(book.a1(G, fcT)),
      by: asDate(book.a1(G, fcB)) || today };
    goals.emergency = { have: num(book.a1(G, emH)), target: num(book.a1(G, emT)),
      by: asDate(book.a1(G, emB)) || today };
  }

  const unpostedBy = {};
  for (const c of charges) {
    if (c.bucket === "Fund" && c.category) {
      unpostedBy[c.category] = (unpostedBy[c.category] || 0.0) + c.amount;
    }
  }
  const alerts = [];
  if (toTagCount) alerts.push({ level: "info", text: `${toTagCount} to sort, tap the widget` });

  const F = LAYOUT.funds;
  const labels = CONFIG.fundLabels || {};
  if (book.has(F)) {
    for (let row = LAYOUT.fundRows[0]; row <= LAYOUT.fundRows[1] + 1; row++) {
      const name = book.cell(F, row, 2);
      if (!name || pyStrip(String(name)).toLowerCase() === "total") {
        if (name) break;
        continue;
      }
      const key = String(name);
      const balance = num(book.cell(F, row, 10)) - (unpostedBy[key] || 0.0);
      goals.funds.push({
        name: labels[key] || key,
        category: key,
        balance: r2(balance),
        per_cycle: num(book.cell(F, row, 3)),
      });
      if (balance < -1) {
        alerts.push({ level: "warn", text: `${labels[key] || key} fund ${fmt0(balance)}` });
      }
    }
    for (let row = LAYOUT.occasionRows[0]; row <= LAYOUT.occasionRows[1]; row++) {
      const when = asDate(book.cell(F, row, 2));
      const amount = num(book.cell(F, row, 4));
      if (when === null || amount <= 0 || when < today) continue;
      goals.occasions.push({ date: when, what: String(book.cell(F, row, 3) || ""),
        amount: amount, days_away: diffDays(when, today) });
    }
    goals.occasions.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    const gifts = goals.funds.find((x) => x.category === CONFIG.occasionsFund);
    const occasionsFund = gifts ? gifts.balance : null;
    goals.occasions_fund = occasionsFund;
    let left = occasionsFund;
    for (const o of goals.occasions) {
      o.fund_left_before = left === null ? null : r2(left);
      if (left !== null) left -= o.amount;
      if (o.days_away <= CONFIG.alertOccasionDays) {
        const when = o.days_away === 0 ? "today" : `in ${o.days_away}d`;
        const short = o.what.split(" (")[0];
        const have = o.fund_left_before;
        const level = have === null || have >= o.amount ? "info" : "warn";
        let text = `${short} ${when}, plan ${fmt0(o.amount)}`;
        if (have !== null) text += `, fund has ${fmt0(Math.max(0.0, have))}`;
        alerts.push({ level: level, text: text });
      }
    }
  }

  for (const item of due) {
    if (!item.date) continue;
    const days = diffDays(item.date, today);
    if (days >= 0 && days <= CONFIG.alertBillDays && !String(item.what).startsWith("Payday")) {
      const when = days === 0 ? "today" : (days === 1 ? "tomorrow" : `in ${days}d`);
      alerts.push({ level: "info", text: `${item.what} ${fmt0(item.amount)} due ${when}` });
    }
  }

  const order = { bad: 0, warn: 1, info: 2 };
  alerts.sort((a, b) => (order[a.level] === undefined ? 3 : order[a.level])
    - (order[b.level] === undefined ? 3 : order[b.level]));
  return [goals, alerts];
}

function normMerchant(text) {
  return pyStrip(String(text || "").toUpperCase().replace(/[^A-Z0-9&]+/g, " ").replace(/\s+/g, " "));
}

// The Categories tab: {category: [bucket, group]}.
function categoryMap(book) {
  const C = LAYOUT.categories;
  const categories = {};
  if (!book.has(C)) return categories;
  const last = book.maxRow(C);
  for (let row = LAYOUT.categoryFirstRow; row <= last; row++) {
    const name = pyStrip(String(book.cell(C, row, 1) || ""));
    if (name) {
      categories[name] = [String(book.cell(C, row, 2) || ""), String(book.cell(C, row, 3) || "")];
    }
  }
  return categories;
}

// The choices offered on the phone: {tag: category}, in the order of the
// Categories tab. A category gets a tag when its "Phone tag" column is filled.
function tagCategories(book) {
  const C = LAYOUT.categories;
  const out = {};
  if (!book.has(C)) return out;
  const last = book.maxRow(C);
  for (let row = LAYOUT.categoryFirstRow; row <= last; row++) {
    const name = pyStrip(String(book.cell(C, row, 1) || ""));
    const tag = pyStrip(String(book.cell(C, row, 5) || ""));
    if (name && tag && !(tag in out)) out[tag] = name;
  }
  return out;
}

function merchantRules(book) {
  const categories = categoryMap(book);
  const rules = [];
  const S = LAYOUT.merchants;
  if (book.has(S)) {
    const last = book.maxRow(S);
    for (let row = LAYOUT.merchantFirstRow; row <= last; row++) {
      const pattern = normMerchant(book.cell(S, row, 1));
      const category = book.cell(S, row, 2);
      if (pattern && category) {
        const ask = pyStrip(String(book.cell(S, row, 3) || "")).toUpperCase().startsWith("Y");
        rules.push([pattern, String(category), ask]);
      }
    }
  }
  rules.sort((a, b) => b[0].length - a[0].length);
  return [rules, categories];
}

function classify(charge, rules, categories, tags, tagMap) {
  const tag = (tags[charge.id] || {}).tag;
  let category = null;
  let how = "unknown";
  if (tagMap && Object.prototype.hasOwnProperty.call(tagMap, tag)) {
    category = tagMap[tag];
    how = "tag";
  } else {
    const name = normMerchant(charge.where);
    for (const [pattern, ruleCategory, ruleAsk] of rules) {
      if (name.indexOf(pattern) >= 0) {
        category = ruleCategory;
        how = ruleAsk ? "ask" : "rule";
        break;
      }
    }
  }
  let bucket = "Day to day";
  let group = "";
  if (category) {
    const found = categories[category];
    if (found) { bucket = found[0]; group = found[1]; }
  }
  charge.category = category;
  charge.group = group || null;
  charge.bucket = bucket || "Day to day";
  charge.how = how;
  charge.needs_tag = how === "unknown" || how === "ask";
  charge.tag = how === "tag" ? tag : null;
}

function ledgerRows(charges) {
  return charges.slice().sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)).map((c) => [
    c.id, stampDate(c.at), c.at.slice(11, 16), c.where, c.amount.toFixed(2), c.currency || CONFIG.currency,
    c.stated !== null && c.stated !== undefined ? c.stated : "",
    c.category || "", c.group || "", c.bucket || "", c.how || "", c.needs_tag ? "Y" : "",
  ]);
}

function unposted(live, loadedTo, today, rules, categories, tags, tagMap) {
  const charges = [];
  for (const item of (live || {}).transactions || []) {
    const stamp = item.at;
    const amount = item.amount;
    if (!stamp || !amount) continue;
    if (stampDate(stamp) <= loadedTo) continue;
    charges.push({
      id: `${stamp}|${Number(amount).toFixed(2)}`,
      at: stamp,
      date: stampDate(stamp),
      amount: r2(Number(amount)),
      where: item.where || "—",
      currency: item.currency === undefined ? null : item.currency,
      stated: item.stated === undefined ? null : item.stated,
    });
  }
  charges.sort((a, b) => (a.at > b.at ? -1 : a.at < b.at ? 1 : 0));
  for (const charge of charges) classify(charge, rules || [], categories || {}, tags || {}, tagMap || {});
  const everyday = charges.filter((c) => c.bucket === "Day to day");
  const total = r2(sum(everyday.map((c) => c.amount)));
  const todayTotal = r2(sum(everyday.filter((c) => c.date === today).map((c) => c.amount)));
  return [charges, total, todayTotal];
}

// Charges agreed but not yet made, on the Settings tab. The list ends at the
// "Total" row. Blank rows inside it are skipped.
function committedBlock(book, loadedTo) {
  const S = LAYOUT.settings;
  const items = [];
  for (let row = LAYOUT.committedFirstRow; row < LAYOUT.committedFirstRow + 40; row++) {
    const what = book.cell(S, row, 2);
    if (what && pyStrip(String(what)).toLowerCase().startsWith("total")) break;
    if (!what) continue;
    const amount = num(book.cell(S, row, 3));
    if (amount <= 0) continue;
    const when = asDate(book.cell(S, row, 4));
    const source = pyStrip(String(book.cell(S, row, 6) || "")).toLowerCase();
    const until = asDate(book.cell(S, row, 7));
    items.push({
      what: String(what),
      amount: r2(amount),
      expected: when,
      days_away: when ? diffDays(when, loadedTo) : null,
      from_savings: source.startsWith("sav"),
      until: until,
    });
  }
  items.sort((a, b) => {
    const ka = a.expected === null ? 1 : 0;
    const kb = b.expected === null ? 1 : 0;
    if (ka !== kb) return ka - kb;
    if (a.expected === b.expected) return 0;
    return a.expected < b.expected ? -1 : 1;
  });
  return items;
}

function nextPayday(after) {
  const p = ymdParts(after);
  let payday = msToYmd(Date.UTC(p.y, p.m - 1, Math.min(CONFIG.salaryDay, daysInMonth(p.y, p.m))));
  if (payday <= after) {
    let month = p.m + 1;
    let year = p.y + (month > 12 ? 1 : 0);
    month = month > 12 ? month - 12 : month;
    payday = msToYmd(Date.UTC(year, month - 1, Math.min(CONFIG.salaryDay, daysInMonth(year, month))));
  }
  return payday;
}

function salaryArrived(live, today) {
  const seen = (live || {}).salary || {};
  if (!seen.at) return null;
  const landed = stampDate(seen.at);
  const gap = diffDays(nextPayday(today), landed);
  if (landed > today || !(gap > 0 && gap <= 10)) return null;
  return landed;
}

function daysToSalary(loadedTo, live) {
  let payday = nextPayday(loadedTo);
  if (salaryArrived(live, loadedTo)) payday = nextPayday(payday);
  return diffDays(payday, loadedTo);
}

function payCycles(book, live) {
  const P = LAYOUT.payday;
  if (!book.has(P)) return [];
  const cycles = [];
  for (let row = LAYOUT.cycleRows[0]; row <= LAYOUT.cycleRows[1]; row++) {
    const start = asDate(book.cell(P, row, 2));
    if (start === null) continue;
    cycles.push({
      start: start,
      salary: num(book.cell(P, row, 3)),
      label: String(book.cell(P, row, 4) || ""),
      adjust: num(book.cell(P, row, 8)),
      topup: num(book.cell(P, row, 10)),
    });
  }
  const byStart = (a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0);
  cycles.sort(byStart);
  const seen = (live || {}).salary || {};
  const landed = seen.at ? stampDate(seen.at) : null;
  if (landed && cycles.length) {
    let nearest = cycles[0];
    for (const c of cycles) {
      if (Math.abs(diffDays(c.start, landed)) < Math.abs(diffDays(nearest.start, landed))) nearest = c;
    }
    if (Math.abs(diffDays(nearest.start, landed)) <= 5) {
      nearest.start = landed;
      nearest.salary = nearest.salary || num(seen.amount);
      cycles.sort(byStart);
    }
  }
  return cycles;
}

function cycleOf(cycles, day) {
  let found = null;
  let following = null;
  cycles.forEach((cycle, index) => {
    if (cycle.start <= day) {
      found = cycle;
      following = index + 1 < cycles.length ? cycles[index + 1] : null;
    }
  });
  if (found === null) return null;
  const end = following ? addDays(following.start, -1) : addDays(found.start, 30);
  return Object.assign({}, found, { end: end });
}

// ---------------------------------------------------------------- build
//
// Everything the widgets show, from the workbook and the live alerts. See
// docs/how-it-works.md for the reasons behind each step.

function buildBudget(book, liveRaw, tags, today, nowStamp) {
  const M = LAYOUT.monitor;
  const S = LAYOUT.settings;
  const C = LAYOUT.categories;
  const loadedTo = asDate(book.a1(M, LAYOUT.loadedTo));
  if (loadedTo === null) throw new Error(`${M} ${LAYOUT.loadedTo} has no date in it.`);

  const cycles = payCycles(book, readLive(liveRaw, null));
  const cycToday = cycleOf(cycles, today);
  const cycLoaded = cycleOf(cycles, loadedTo);
  const byCycle = Boolean(cycToday && cycLoaded);
  let rolled, cyc, monthStart, daysInMonthN, label;
  if (byCycle) {
    rolled = cycToday.start > cycLoaded.start;
    cyc = rolled ? cycToday : cycLoaded;
    monthStart = cyc.start;
    daysInMonthN = diffDays(cyc.end, cyc.start) + 1;
    label = cyc.label || monthLabel(cyc.start);
  } else {
    const t = ymdParts(today);
    const l = ymdParts(loadedTo);
    rolled = t.y > l.y || (t.y === l.y && t.m > l.m);
    const ref = rolled ? t : l;
    monthStart = msToYmd(Date.UTC(ref.y, ref.m - 1, 1));
    daysInMonthN = daysInMonth(ref.y, ref.m);
    label = monthLabel(monthStart);
  }

  const budget = num(book.a1(M, LAYOUT.cycleBudget));
  let spent, ordinary, oneoff, oneoffItems;
  if (rolled) {
    spent = 0.0; ordinary = 0.0; oneoff = 0.0; oneoffItems = [];
  } else {
    spent = num(book.a1(M, LAYOUT.spentInCycle));
    [ordinary, oneoff, oneoffItems] = coreSpend(book, monthStart, loadedTo);
  }

  const row = latestBalanceRow(book);
  let current = row ? num(book.cell(M, row, 3)) : 0.0;
  let savings = row ? num(book.cell(M, row, 4)) : 0.0;
  let owed = row ? num(book.cell(M, row, 5)) : 0.0;
  const asOf = row ? asDate(book.cell(M, row, 2)) : null;
  if (row && !savings) {
    for (let back = row - 1; back >= LAYOUT.balanceRows[0]; back--) {
      savings = num(book.cell(M, back, 4));
      if (savings) break;
    }
  }

  const live = readLive(liveRaw, asOf);
  const liveCard = live ? live.card : null;
  const liveCurrent = live ? live.current : null;
  const liveSavings = live ? live.savings : null;
  const snapshotSavings = savings;
  if (liveCard) owed = liveCard.owed;
  if (liveCurrent) current = liveCurrent.balance;
  if (liveSavings) savings = liveSavings.balance;

  let sameMonth;
  if (byCycle) sameMonth = cycToday.start === cycLoaded.start;
  else sameMonth = today.slice(0, 7) === loadedTo.slice(0, 7);
  const cutoff = maxYmd(loadedTo, addDays(monthStart, -1));
  const [rules, categories] = merchantRules(book);
  const tagMap = tagCategories(book);
  let [charges, unpostedTotal, spentToday] = unposted(live, cutoff, today, rules, categories, tags, tagMap);
  if (!(sameMonth || rolled)) { charges = []; unpostedTotal = 0.0; spentToday = 0.0; }

  const spentMonth = r2(ordinary + oneoff + unpostedTotal);
  const spentOrdinaryMonth = r2(ordinary + unpostedTotal);
  const refDay = (sameMonth || rolled) ? today : loadedTo;
  const dayOfMonth = byCycle ? diffDays(refDay, monthStart) + 1 : ymdParts(refDay).d;
  const daysLeft = Math.max(0, daysInMonthN - dayOfMonth);
  const daysRemaining = Math.max(1, daysInMonthN - dayOfMonth + 1);

  const spentBeforeToday = spentMonth - spentToday;
  const allowanceToday = budget / daysInMonthN;
  const leftToday = allowanceToday - spentToday;
  const banked = allowanceToday * (dayOfMonth - 1) - spentBeforeToday;
  const proRata = budget * dayOfMonth / daysInMonthN;

  const floor = num(book.a1(S, LAYOUT.floor));
  let toSalary;
  if (byCycle) toSalary = Math.max(1, diffDays(cycleOf(cycles, refDay).end, refDay) + 1);
  else toSalary = daysToSalary(refDay, live);

  let loanPaidUntil = null;
  const seen = (live || {}).salary || {};
  if (seen.at && typeof seen.balance_before === "number" && typeof seen.amount === "number"
      && typeof seen.balance_after === "number") {
    const landed = stampDate(seen.at);
    const taken = seen.balance_before + seen.amount - seen.balance_after;
    const since = diffDays(today, landed);
    const onPayday = num(book.a1(S, LAYOUT.loanOnPayday));
    if (onPayday > 0 && since >= 0 && since <= 10 && Math.abs(taken - onPayday) < 1) {
      loanPaidUntil = addDays(landed, 10);
    }
  }
  const dueFrom = rolled ? maxYmd(loadedTo, addDays(today, -1)) : loadedTo;

  // The payday transfers.
  const moves = [];
  const paydayHolds = [];
  let emergencyCycle = 0.0;
  let fundsCycle = 0.0;
  if (byCycle && (sameMonth || rolled)) {
    const planning = num(book.a1(S, LAYOUT.planningSalary));
    const salaryIn = cycToday.salary || planning;
    const planned = (salaryIn - num(book.a1(C, LAYOUT.fixedTotal)) - num(book.a1(C, LAYOUT.everydayTotal))
      - (cycToday.topup || 0.0) + cycToday.adjust);
    const school = CONFIG.paydayTransferLabel ? num(book.a1(S, LAYOUT.paydayTransfer)) : 0.0;
    emergencyCycle = num(book.a1(S, LAYOUT.emergencyPerCycle)) + Math.max(0.0, salaryIn - planning);
    fundsCycle = fundTotals(book, cycToday.start).per_cycle;
    for (const move of (live || {}).moves || []) {
      if (!move || !move.at) continue;
      if (stampDate(move.at) >= cycToday.start && !move.salary
          && move.delta !== null && move.delta !== undefined) {
        moves.push(move);
      }
    }
    const savingsIn = sum(moves.filter((m) => m.account === "savings" && m.delta > 0).map((m) => m.delta));
    const schoolDone = moves.some((m) => m.account === "current" && Math.abs(-m.delta - school) <= 1.5);
    if (planned - savingsIn > 1) {
      paydayHolds.push({ date: today, what: "Payday: move to savings", amount: r2(planned - savingsIn) });
    }
    if (school > 0 && !schoolDone) {
      paydayHolds.push({ date: today, what: CONFIG.paydayTransferLabel, amount: r2(school) });
    }
  }
  const heldForPayday = sum(paydayHolds.map((i) => i.amount));
  const savingsHold = sum(paydayHolds.filter((i) => i.what.indexOf("savings") >= 0).map((i) => i.amount));

  const due = paydayHolds.concat(upcoming(book, dueFrom, 16, loanPaidUntil));
  const dueBeforeSalary = sum(due.filter((i) => diffDays(i.date, dueFrom) < toSalary).map((i) => i.amount));

  const headroom = CONFIG.cardLimit - owed;
  const inCredit = owed < 0;
  const cardCredit = Math.max(0.0, -owed);
  const reserved = CONFIG.countCardCreditAsSpendable ? 0.0 : cardCredit;
  const spendableHeadroom = headroom - reserved;
  const liquidity = Math.max(0.0, current) + spendableHeadroom;
  const cashAvailable = liquidity - dueBeforeSalary;
  const perDayCash = Math.max(0.0, cashAvailable) / Math.max(1, toSalary);

  const pending = committedBlock(book, today);
  const pendingTotal = sum(pending.map((i) => i.amount));
  const fundsHeld = fundTotals(book).held;
  let protectedMoney = floor + fundsHeld;
  if (rolled || savingsHold > 0) protectedMoney += emergencyCycle;
  if (rolled) protectedMoney += fundsCycle;
  const savingsHeadroom = Math.max(0.0, savings + savingsHold - protectedMoney);
  const freeAfter = savingsHeadroom + cardCredit
    - sum(pending.filter((i) => i.from_savings).map((i) => i.amount));

  // Cash-safe today.
  const payday = addDays(today, toSalary);
  let cashDue = sum(upcoming(book, today, Math.max(0, toSalary - 1), loanPaidUntil)
    .filter((i) => i.date < payday).map((i) => i.amount));
  cashDue += heldForPayday;
  const horizon = addDays(payday, 7);
  const relevant = pending.filter((i) => !i.expected || i.expected <= horizon);
  const share = {};
  const absorbed = {};
  const savingsShare = {};
  relevant.forEach((item, n) => {
    if (item.until) return;
    const earliest = item.expected ? addDays(item.expected, -7) : "0000-01-01";
    for (let k = 0; k < charges.length; k++) {
      const c = charges[k];
      if (c.date < earliest) continue;
      if (!(k in share) && Math.abs(c.amount - item.amount) <= 0.03 * item.amount) {
        share[k] = c.amount;
        absorbed[n] = c.amount;
        if (item.from_savings) savingsShare[k] = c.amount;
        break;
      }
    }
  });
  const order = charges.map((c, k) => k).sort((a, b) =>
    (charges[a].at < charges[b].at ? -1 : charges[a].at > charges[b].at ? 1 : 0));
  relevant.forEach((item, n) => {
    if (!item.until) return;
    const first = item.expected ? item.expected : "0000-01-01";
    const last = item.until;
    let room = item.amount;
    for (const k of order) {
      if (k in share || room <= 0) continue;
      if (first <= charges[k].date && charges[k].date <= last) {
        const part = Math.min(charges[k].amount, room);
        share[k] = part;
        room -= part;
        absorbed[n] = (absorbed[n] || 0.0) + part;
        if (item.from_savings) savingsShare[k] = part;
      }
    }
  });

  const cashHeld = sum(relevant.map((item, n) =>
    (!item.from_savings && (!item.expected || item.expected < payday))
      ? Math.max(0.0, item.amount - (absorbed[n] || 0.0)) : 0));
  const savingsItems = relevant.filter((i) => i.from_savings);
  const fromSavings = sum(savingsItems.map((i) => i.amount));
  const absorbedBySavings = sum(Object.keys(savingsShare).map((k) => savingsShare[k]));
  let movedOut;
  if (byCycle && live && live.moves !== null && live.moves !== undefined) {
    movedOut = sum(moves.filter((m) => m.account === "savings" && m.delta < 0).map((m) => -m.delta));
  } else {
    movedOut = liveSavings ? Math.max(0.0, snapshotSavings - savings) : 0.0;
  }
  const movedForThem = Math.min(movedOut, fromSavings);
  const savingsToCome = Math.max(0.0, fromSavings - movedForThem);
  const savingsShort = Math.max(0.0, savingsToCome - savingsHeadroom);
  const cashLiquidity = byCycle ? (current - owed) : (Math.max(0.0, current) + headroom);
  let cashPool = (cashLiquidity - cashDue - cashHeld - savingsShort
    + absorbedBySavings - movedForThem);

  let fundCycle = 0.0;
  if (byCycle && !rolled) {
    const byFund = fundTotals(book).by_fund;
    const unpostedBy = {};
    charges.forEach((c, k) => {
      if (c.bucket === "Fund" && !(k in savingsShare)) {
        unpostedBy[c.category] = (unpostedBy[c.category] || 0.0) + c.amount;
      }
    });
    const names = Object.keys(byFund);
    for (const name of Object.keys(unpostedBy)) if (names.indexOf(name) < 0) names.push(name);
    for (const name of names) {
      const info = byFund[name] || { balance: 0.0, spent_cycle: 0.0 };
      const had = Math.max(0.0, info.balance + info.spent_cycle);
      fundCycle += Math.min(had, info.spent_cycle + (unpostedBy[name] || 0.0));
    }
  }
  const movedForFunds = Math.min(Math.max(0.0, movedOut - movedForThem), fundCycle);
  const savingsFree = Math.max(0.0, savings + savingsHold - floor
    - ((rolled || savingsHold > 0) ? emergencyCycle : 0.0)
    - Math.min(savingsToCome, savingsHeadroom));
  const fundsToMove = byCycle ? Math.min(Math.max(0.0, fundCycle - movedForFunds), savingsFree) : 0.0;
  cashPool += fundsToMove;
  const cashSpentToday = spentToday - sum(Object.keys(savingsShare)
    .filter((k) => charges[k].date === today && charges[k].bucket === "Day to day")
    .map((k) => savingsShare[k]));
  const cashSetAside = cashHeld;
  let heldLabels = relevant.filter((i) => !i.from_savings).map((i) => i.what);
  if (savingsShort > 0) heldLabels = heldLabels.concat(savingsItems.map((i) => i.what));
  if (paydayHolds.length) heldLabels = ["payday transfers"].concat(heldLabels);
  if (heldLabels.length > 1) heldLabels = [(paydayHolds.length ? "payday transfers and " : "") + "agreed charges"];
  const cashSafeToday = Math.max(0.0, cashPool + cashSpentToday) / Math.max(1, toSalary);
  const cashLeftToday = cashSafeToday - cashSpentToday;

  const [goals, alerts] = goalsAndAlerts(book, today, charges,
    charges.filter((c) => c.needs_tag).length, due);
  const cats = rolled ? [] : categoryTable(book);
  const over = cats.filter((c) => c.pct && c.pct > 1 && c.status !== "Fund")
    .sort((a, b) => b.pct - a.pct).slice(0, 5);

  const payload = {
    generated_at: nowStamp,
    loaded_to: loadedTo,
    balances_as_of: asOf,
    stale_days: diffDays(today, loadedTo),
    month: {
      label: label,
      alerts_only: rolled,
      budget: r2(budget),
      spent: r2(spent),
      spent_ordinary: ordinary,
      spent_oneoff: oneoff,
      spent_month: spentMonth,
      spent_today: spentToday,
      unposted: r2(unpostedTotal),
      unposted_count: charges.length,
      allowance_today: r2(allowanceToday),
      left_today: r2(leftToday),
      allowance_rule: "fixed",
      banked: r2(banked),
      pro_rata: r2(proRata),
      should_be: r2(proRata),
      gap: r2(proRata - spentMonth),
      pace: proRata ? pyRound(spentMonth / proRata, 3) : null,
      pace_ordinary: proRata ? pyRound(spentOrdinaryMonth / proRata, 3) : null,
      projected: r2(spentMonth / Math.max(1, dayOfMonth) * daysInMonthN),
      safe_per_day_cash: r2(perDayCash),
      cash_safe_today: r2(cashSafeToday),
      cash_left_today: r2(cashLeftToday),
      cash_pool: r2(cashPool),
      cash_due_before_payday: r2(cashDue),
      cash_set_aside: r2(cashSetAside),
      cash_held: r2(cashHeld + heldForPayday + savingsShort),
      cash_set_aside_for: heldLabels,
      cash_from_savings: r2(fromSavings),
      cash_from_savings_for: savingsItems.map((i) => i.what)
        .concat(fundsToMove > 0 ? ["fund charges"] : []),
      cash_spent_today: r2(cashSpentToday),
      cash_savings_to_come: r2(Math.min(savingsToCome, savingsHeadroom) + fundsToMove),
      cash_funds_to_move: r2(fundsToMove),
      cash_savings_short: r2(savingsShort),
      days_left: daysLeft,
      days_remaining: daysRemaining,
      oneoffs: oneoffItems,
    },
    cycle: {
      by_cycle: byCycle,
      start: monthStart,
      days: daysInMonthN,
      day: dayOfMonth,
      next_payday: addDays(today, toSalary),
    },
    payday: { pending: paydayHolds, held: r2(heldForPayday) },
    recent: charges.slice(0, 6),
    to_tag: charges.filter((c) => c.needs_tag).map((c) => ({
      id: c.id, at: c.at, where: c.where, amount: c.amount, guess: c.group || c.category,
    })).slice(0, 12),
    tag_choices: Object.keys(tagMap),
    live: {
      card: Boolean(liveCard),
      current: Boolean(liveCurrent),
      savings: Boolean(liveSavings),
      at: (liveCard || liveCurrent || liveSavings || {}).at || null,
      last: (live || {}).last || null,
      checked_at: (live || {}).checked_at || null,
      error: (live || {}).error || null,
    },
    card: {
      limit: CONFIG.cardLimit,
      owed: r2(owed),
      available: r2(CONFIG.cardLimit - owed),
      headroom: r2(spendableHeadroom),
      headroom_with_credit: r2(headroom),
      used_pct: CONFIG.cardLimit ? pyRound(Math.max(0.0, owed) / CONFIG.cardLimit, 3) : null,
      in_credit: inCredit,
      credit: r2(cardCredit),
      credit_reserved: r2(reserved),
      live: Boolean(liveCard),
    },
    accounts: {
      current: r2(current),
      current_live: Boolean(liveCurrent),
      savings_live: Boolean(liveSavings),
      current_low: current < CONFIG.lowCurrentAccount,
      savings: r2(savings),
      floor: r2(floor),
      above_floor: r2(Math.max(0.0, savings - floor)),
      floor_intact: savings >= floor,
    },
    goals: goals,
    alerts: alerts,
    runway: {
      days_to_salary: toSalary,
      due_before_salary: r2(dueBeforeSalary),
      liquidity: r2(liquidity),
      cash_available: r2(cashAvailable),
      reserved_card_credit: r2(reserved),
      savings_headroom: r2(savingsHeadroom),
      upcoming: due,
    },
    committed: {
      total: r2(pendingTotal),
      free_after: r2(freeAfter),
      covered_by_card_credit: r2(cardCredit),
      next: pending.length ? pending[0] : null,
      items: pending,
    },
    categories: cats,
    room: roomTable(book, rolled, charges),
    currency: CONFIG.currency,
    over_budget: over,
    unmapped: Math.trunc(num(book.a1(M, LAYOUT.unmapped))),
    source: "sheet",
  };
  return { payload: payload, ledger: ledgerRows(charges) };
}

// ================================================================ Google side
//
// Everything below talks to Gmail, the Sheet and the web. Everything above
// is plain arithmetic and is tested off-line (tests/ in the repository).

function props() { return PropertiesService.getScriptProperties(); }

function tab(ss, name, header, hidden) {
  let sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name, ss.getNumSheets());
    if (header) {
      sheet.getRange(1, 1, 1, header.length).setValues([header]).setFontWeight("bold");
      sheet.setFrozenRows(1);
    }
    if (hidden) sheet.hideSheet();
  }
  return sheet;
}

const LOG_HEADER = ["Received", "Message ID", "Subject", "Body", "Read as", "Amount", "Currency",
  "Balance", "Merchant", "From"];
const TAGS_HEADER = ["Charge ID", "Tag", "Tagged at"];
const LEDGER_HEADER = ["id", "date", "time", "merchant", "amount_qar", "currency",
  "stated_amount", "category", "group", "bucket", "how", "needs_tag"];

function logSheet(ss) {
  const sheet = tab(ss, TAB_LOG, LOG_HEADER, false);
  return sheet;
}

function readLog(ss) {
  const sheet = logSheet(ss);
  const last = sheet.getLastRow();
  if (last < 2) return [];
  return sheet.getRange(2, 1, last - 1, 4).getValues()
    .filter((r) => r[0] && r[1])
    .map((r) => ({ at: String(r[0]), id: String(r[1]), subject: String(r[2]), body: String(r[3]) }));
}

// ---- reading Gmail, through the Gmail API with read-only access

function header(payload, name) {
  const h = ((payload && payload.headers) || []).find((x) => String(x.name).toLowerCase() === name.toLowerCase());
  return h ? String(h.value) : "";
}

function decodePart(part) {
  const data = part.body && part.body.data;
  if (!data) return "";
  const bytes = typeof data === "string" ? Utilities.base64DecodeWebSafe(data) : data;
  const m = /charset="?([^";\s]+)/i.exec(header(part, "Content-Type"));
  try {
    return Utilities.newBlob(bytes).getDataAsString(m ? m[1] : "UTF-8");
  } catch (e) {
    return Utilities.newBlob(bytes).getDataAsString();
  }
}

// Readable text of a message: the plain part when there is one, otherwise the
// HTML part converted (the alerts arrive as HTML only).
function messageText(payload) {
  let plain = "";
  let html = "";
  (function walk(part) {
    if (!part) return;
    if (part.parts && part.parts.length) { part.parts.forEach(walk); return; }
    const type = String(part.mimeType || "").toLowerCase();
    if (type === "text/plain" && !plain) plain = decodePart(part);
    else if (type === "text/html" && !html) html = decodePart(part);
  })(payload);
  if (plain.trim()) return plain;
  return html ? htmlToText(html) : "";
}

// Messages that match the search but are not alerts (your own replies), so
// they are not downloaded again on every run.
function skippedIds() {
  try { return JSON.parse(props().getProperty("skipped_ids") || "[]"); } catch (e) { return []; }
}

function saveSkipped(list) {
  props().setProperty("skipped_ids", JSON.stringify(list.slice(-300)));
}

// New alerts from Gmail into the log. Returns {added, left, error}: how many
// were added, how many are still waiting (Gmail's rate limit), and the error
// that stopped the run, if one did. Whatever was read is saved either way.
function fetchNewAlerts(ss) {
  const known = {};
  const existing = readLog(ss);
  for (const e of existing) known[e.id] = true;
  const skipped = skippedIds();
  for (const id of skipped) known[id] = true;
  // Keep reading the full 45 days until one run finds nothing left to read
  // there. Only then drop to the last 3 days.
  const backfilled = props().getProperty("backfill_done") === "1";
  const days = backfilled ? 3 : FIRST_RUN_DAYS;
  const query = `subject:"${CONFIG.subjectMarker}" newer_than:${days}d`;

  const ids = [];
  let pageToken = null;
  do {
    const options = { q: query, maxResults: 100 };
    if (pageToken) options.pageToken = pageToken;
    const page = Gmail.Users.Messages.list("me", options);
    for (const m of page.messages || []) if (!known[m.id]) ids.push(m.id);
    pageToken = page.nextPageToken || null;
  } while (pageToken && ids.length < 2000);

  const rows = [];
  let error = null;
  let read = 0;
  for (const id of ids.slice(0, MAX_READS_PER_RUN)) {
    let message;
    try {
      message = Gmail.Users.Messages.get("me", id, { format: "full" });
    } catch (e) {
      error = String(e && e.message || e);
      break;
    }
    read += 1;
    const payload = message.payload || {};
    const subject = header(payload, "Subject");
    if (subject.toLowerCase().indexOf(CONFIG.subjectMarker.toLowerCase()) < 0
        || RE_REPLY_SUBJECT.test(subject)) {
      skipped.push(id);
    } else {
      // The Date header (when the alert was sent), so a charge keeps the
      // same id on every run.
      let when = new Date(header(payload, "Date"));
      if (isNaN(when)) when = new Date(Number(message.internalDate));
      const body = messageText(payload);
      const fact = parseAlert(subject, body) || {};
      rows.push([stampOf(when), id, subject.slice(0, 2000), body.slice(0, 8000),
        fact.kind || "", fact.amount === undefined || fact.amount === null ? "" : fact.amount,
        fact.currency || "", fact.balance === undefined || fact.balance === null ? "" : fact.balance,
        fact.where || "", fact.source || ""]);
    }
    Utilities.sleep(READ_PAUSE_MS);
  }
  saveSkipped(skipped);
  if (rows.length) {
    rows.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    const sheet = logSheet(ss);
    const first = sheet.getLastRow() + 1;
    sheet.getRange(first, 1, rows.length, 4).setNumberFormat("@");
    sheet.getRange(first, 1, rows.length, LOG_HEADER.length).setValues(rows);
  }
  if (!backfilled && !error && ids.length - read === 0) props().setProperty("backfill_done", "1");
  return { added: rows.length, left: ids.length - read, error: error };
}

function readTags(ss) {
  const sheet = tab(ss, TAB_TAGS, TAGS_HEADER, false);
  const last = sheet.getLastRow();
  const tags = {};
  if (last < 2) return tags;
  for (const r of sheet.getRange(2, 1, last - 1, 3).getValues()) {
    if (r[0] && r[1]) tags[String(r[0])] = { tag: String(r[1]), at: String(r[2]) };
  }
  return tags;
}

// Tags from the phone: {charge id: tag name}. Unknown tag names are refused.
function saveTags(ss, picks) {
  const tags = readTags(ss);
  const tagMap = tagCategories(sheetBook(ss));
  const nowIso = new Date().toISOString();
  let saved = 0;
  for (const id of Object.keys(picks)) {
    const tagName = picks[id];
    if (!Object.prototype.hasOwnProperty.call(tagMap, tagName)) continue;
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}\|\d+\.\d{2}$/.test(id)) continue;
    tags[id] = { tag: tagName, at: nowIso };
    saved += 1;
  }
  const oldest = Date.now() - TAG_KEEP_DAYS * DAY_MS;
  const rows = Object.keys(tags)
    .filter((id) => !(new Date(tags[id].at).getTime() < oldest))
    .map((id) => [id, tags[id].tag, tags[id].at]);
  const sheet = tab(ss, TAB_TAGS, TAGS_HEADER, false);
  if (sheet.getLastRow() > 1) sheet.getRange(2, 1, sheet.getLastRow() - 1, 3).clearContent();
  if (rows.length) {
    sheet.getRange(2, 1, rows.length, 3).setNumberFormat("@");
    sheet.getRange(2, 1, rows.length, 3).setValues(rows);
  }
  return saved;
}

function status() {
  const raw = props().getProperty("status");
  try { return raw ? JSON.parse(raw) : {}; } catch (e) { return {}; }
}

function setStatus(update) {
  const s = Object.assign(status(), update);
  props().setProperty("status", JSON.stringify(s));
  return s;
}

// Build the widget data from the Sheet and the log, store it, write the ledger.
function rebuild() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const book = sheetBook(ss);
  const now = new Date();
  const today = dateToYmd(now);
  const loadedTo = asDate(book.a1(LAYOUT.monitor, LAYOUT.loadedTo));
  const live = liveFromLog(readLog(ss), now.getTime(), loadedTo, status());
  const result = buildBudget(book, live, readTags(ss), today, stampOf(now));
  storePayload(ss, result.payload);
  writeLedger(ss, result.ledger);
  setStatus({ built_at: now.getTime() });
  return result.payload;
}

function writeLedger(ss, rows) {
  const text = JSON.stringify(rows);
  const digest = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, text));
  if (props().getProperty("ledger_digest") === digest) return;
  const sheet = tab(ss, TAB_LEDGER, LEDGER_HEADER, false);
  if (sheet.getLastRow() > 1) sheet.getRange(2, 1, sheet.getLastRow() - 1, LEDGER_HEADER.length).clearContent();
  if (rows.length) {
    sheet.getRange(2, 1, rows.length, 3).setNumberFormat("@");
    sheet.getRange(2, 1, rows.length, LEDGER_HEADER.length).setValues(rows);
  }
  props().setProperty("ledger_digest", digest);
}

// The payload is kept in the hidden Widget cache tab, in pieces under the
// 50,000-character cell limit, so the web address can answer at once.
function storePayload(ss, payload) {
  const text = JSON.stringify(payload);
  const parts = [];
  for (let i = 0; i < text.length; i += 40000) parts.push([text.slice(i, i + 40000)]);
  const sheet = tab(ss, TAB_CACHE, null, true);
  sheet.clear();
  sheet.getRange(1, 1, parts.length, 1).setNumberFormat("@").setValues(parts);
  sheet.getRange(1, 2).setValue(Date.now());
  try { CacheService.getScriptCache().put("payload", text, 21600); } catch (e) { /* too big for the cache */ }
}

function loadPayload(ss) {
  const sheet = ss.getSheetByName(TAB_CACHE);
  if (!sheet || sheet.getLastRow() < 1) return null;
  const built = Number(sheet.getRange(1, 2).getValue()) || 0;
  const text = sheet.getRange(1, 1, sheet.getLastRow(), 1).getValues().map((r) => r[0]).join("");
  return { text: text, built: built };
}

// ---------------------------------------------------------------- triggers

// Every 5 minutes.
function pollAlerts() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return;
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    let added = 0;
    try {
      const got = fetchNewAlerts(ss);
      added = got.added;
      // Stopped by Gmail's rate limit with alerts still to read: not an
      // outage. The next run carries on where this one stopped.
      if (got.error && !got.added) throw new Error(got.error);
      setStatus({ checked_at: stampOf(new Date()), error: null, error_at: null, waiting: got.left });
    } catch (error) {
      // A mail outage must not freeze the widget: keep what is on file, say
      // what went wrong, and still rebuild from the Sheet.
      setStatus({ error: String(error && error.message || error), error_at: stampOf(new Date()),
        checked_at: stampOf(new Date()) });
    }
    const builtAt = status().built_at || 0;
    if (added || props().getProperty("dirty") === "1"
        || Date.now() - builtAt > REBUILD_EVERY_MINUTES * 60000) {
      props().deleteProperty("dirty");
      rebuild();
    }
  } finally {
    lock.releaseLock();
  }
}

// When the Sheet is edited by hand, rebuild on the next poll.
function onEdit() {
  try { props().setProperty("dirty", "1"); } catch (e) { /* simple triggers cannot always write */ }
}

// ---------------------------------------------------------------- web address

function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function keyOk(given) {
  const key = props().getProperty("widget_key") || "";
  given = String(given || "");
  if (!key || given.length !== key.length) return false;
  let diff = 0;
  for (let i = 0; i < key.length; i++) diff |= key.charCodeAt(i) ^ given.charCodeAt(i);
  return diff === 0;
}

function doGet(e) {
  const p = (e && e.parameter) || {};
  if (!keyOk(p.key)) return json({ error: "not allowed" });
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  if (p.action === "tags" && p.data) {
    let picks = {};
    try { picks = JSON.parse(p.data); } catch (err) { return json({ error: "bad tags" }); }
    const lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      const saved = saveTags(ss, picks);
      const payload = rebuild();
      return json({ saved: saved, to_tag: payload.to_tag });
    } finally {
      lock.releaseLock();
    }
  }

  const cached = loadPayload(ss);
  if (cached && cached.text && Date.now() - cached.built < SERVE_CACHE_MINUTES * 60000) {
    return ContentService.createTextOutput(cached.text).setMimeType(ContentService.MimeType.JSON);
  }
  const lock = LockService.getScriptLock();
  if (lock.tryLock(25000)) {
    try {
      return json(rebuild());
    } finally {
      lock.releaseLock();
    }
  }
  if (cached && cached.text) {
    return ContentService.createTextOutput(cached.text).setMimeType(ContentService.MimeType.JSON);
  }
  return json({ error: "busy, try again" });
}

function doPost(e) {
  let body = {};
  try { body = JSON.parse((e && e.postData && e.postData.contents) || "{}"); } catch (err) { body = {}; }
  const parameter = Object.assign({}, (e && e.parameter) || {}, body);
  if (body.tags) {
    parameter.data = JSON.stringify(body.tags);
    parameter.action = "tags";
  }
  return doGet({ parameter: parameter });
}

// ---------------------------------------------------------------- setup

// Run once from the editor. Safe to run again: it never makes a second key or
// a second trigger.
function setup() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (ss.getSpreadsheetTimeZone() !== CONFIG.timeZone) ss.setSpreadsheetTimeZone(CONFIG.timeZone);
  logSheet(ss);
  tab(ss, TAB_TAGS, TAGS_HEADER, false);
  tab(ss, TAB_LEDGER, LEDGER_HEADER, false);
  tab(ss, TAB_CACHE, null, true);

  if (!props().getProperty("widget_key")) {
    const key = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, "");
    props().setProperty("widget_key", key);
  }
  const have = ScriptApp.getProjectTriggers().some((t) => t.getHandlerFunction() === "pollAlerts");
  if (!have) ScriptApp.newTrigger("pollAlerts").timeBased().everyMinutes(5).create();

  pollAlerts();
  const payload = rebuild();
  Logger.log("Set up. Alerts in the log: %s, still to read: %s (read over the next runs, %s every 5 minutes). Widget data built for %s, day %s of %s.",
    readLog(ss).length, status().waiting || 0, MAX_READS_PER_RUN, payload.month.label, payload.cycle.day, payload.cycle.days);
  Logger.log("Next: Deploy > New deployment > Web app, then run showWidgetLink.");
}

// Run after deploying. Prints what the phone needs. The editor only knows the
// test address (it ends in /dev and works only when signed in to Google), so
// the address to use is the Web app URL from Deploy > Manage deployments,
// which ends in /exec.
function showWidgetLink() {
  const key = props().getProperty("widget_key");
  const url = ScriptApp.getService().getUrl() || "";
  if (/\/exec$/.test(url)) {
    Logger.log("Widget link (keep it private, it opens your budget):\n%s?key=%s", url, key);
    return;
  }
  Logger.log("1. Deploy > Manage deployments. Copy the Web app URL (it ends in /exec).\n"
    + "2. Add this to the end of it, with no space:\n?key=%s\n"
    + "3. That whole line is the widget link. Keep it private.", key);
}

// If the link ever leaks: a new key, and the phone needs the new link.
function rotateKey() {
  props().setProperty("widget_key", (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, ""));
  showWidgetLink();
}

// For Node tests (ignored by Apps Script).
if (typeof module !== "undefined") {
  module.exports = { parseAlert, latestBalances, htmlToText, normalise, buildBudget, makeBook,
    liveFromLog, ledgerRows, pyRound, fmt0, RE_REPLY_SUBJECT, readLive, accountKind,
    chargeAmount, tagCategories, CONFIG, LAYOUT,
    setTestOffset: (off) => { TEST_OFFSET = off; } };
}
