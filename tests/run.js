#!/usr/bin/env node
// Off-line tests for apps-script/Code.gs and Room.gs.
//
//     node tests/run.js
//
// 1. The alert parser, on made-up alerts in the format the iPhone Shortcut
//    writes, and on the labelled style some banks send themselves.
// 2. The whole widget build, on the example workbook (calculated by
//    LibreOffice, see make_fixture.py) plus a short run of alerts.
//
// Add a case for your own bank's alerts to tests/my-bank.js (see
// docs/bank-adapter.md). Never commit real alerts: they hold balances.

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.join(__dirname, "..");
let failed = 0;
let passed = 0;

function load() {
  const ctx = { module: { exports: {} }, console };
  vm.createContext(ctx);
  const src = ["Room.gs", "Code.gs"]
    .map((f) => fs.readFileSync(path.join(ROOT, "apps-script", f), "utf8")).join("\n");
  // A helper that turns {"$date": "..."} into a Date made inside the sandbox,
  // so the script's "instanceof Date" checks hold. Like Google Sheets, a
  // date cell is midnight in the Sheet's time zone.
  vm.runInContext(src + `
    module.exports.__grids = function (json, offset) {
      return JSON.parse(json, (k, v) => (v && typeof v === "object" && v.$date)
        ? new Date(v.$date + "T00:00:00" + offset) : v);
    };`, ctx);
  return ctx.module.exports;
}

function eq(name, got, want) {
  const ok = typeof want === "number" ? Math.abs(got - want) < 0.005 : JSON.stringify(got) === JSON.stringify(want);
  if (ok) passed += 1;
  else { failed += 1; console.log(`FAIL ${name}\n   got  ${JSON.stringify(got)}\n   want ${JSON.stringify(want)}`); }
}

// ------------------------------------------------------------ 1. parser

const G = load();
G.CONFIG.currency = "USD";
G.CONFIG.subjectMarker = "Bank alert";
G.CONFIG.fx = { EUR: 1.10, GBP: 1.30 };

const SHORTCUT = (lines) => lines.join("\n");

const CASES = [
  ["card purchase, Shortcut format", "Bank alert: card purchase",
    SHORTCUT(["Account: Card", "Type: Purchase", "Amount: USD 42.50", "Merchant: WHOLE FOODS MARKET",
      "Available balance: USD 4,807.50",
      "Original SMS: Your card ending 1234 was used for USD 42.50 at WHOLE FOODS MARKET."]),
    { kind: "card", balance: 4807.5, amount: 42.5, currency: "USD", where: "WHOLE FOODS MARKET" }],
  ["dollar sign instead of a code", "Bank alert: card purchase",
    SHORTCUT(["Account: Credit card", "Type: Purchase", "Amount: $6.75", "Merchant: BLUE BOTTLE COFFEE",
      "Available balance: $4,800.75"]),
    { kind: "card", balance: 4800.75, amount: 6.75, currency: "USD" }],
  ["foreign currency", "Bank alert: card purchase",
    SHORTCUT(["Account: Card", "Type: Purchase", "Amount: EUR 20.00", "Merchant: CAFE DE FLORE PARIS",
      "Available balance: USD 4,778.75"]),
    { kind: "card", amount: 20, currency: "EUR" }],
  ["salary", "Bank alert: salary",
    SHORTCUT(["Account: Checking", "Type: Salary", "Amount: USD 5,600.00", "Available balance: USD 8,800.00"]),
    { kind: "current", salary: true, amount: 5600, balance: 8800 }],
  ["paying the card: the balance is the checking account's", "Bank alert: card payment",
    SHORTCUT(["Account: Checking", "Type: Card payment", "Amount: USD 900.00", "Available balance: USD 2,300.00"]),
    { kind: "current", card_payment: true, balance: 2300 }],
  ["cash machine", "Bank alert: ATM",
    SHORTCUT(["Account: Checking", "Type: ATM", "Amount: USD 100", "Merchant: ATM MAIN ST",
      "Available balance: USD 1,500.00"]),
    { kind: "current", debit_card: true, amount: 100 }],
  ["savings transfer", "Bank alert: transfer",
    SHORTCUT(["Account: Savings", "Type: Transfer in", "Amount: USD 845.00", "Available balance: USD 7,245.00"]),
    { kind: "savings", amount: 845, balance: 7245 }],
  ["refund has no balance", "Bank alert: refund",
    SHORTCUT(["Account: Card", "Type: Refund", "Amount: USD 18.49", "Merchant: GOOGLE"]),
    { kind: "refund", amount: 18.49 }],
  ["bank's own labelled SMS on one line", "Bank alert",
    "Original SMS: Your credit card has been used for a purchase. Details: Card number: CARD1 "
      + "Amount: USD 37 Location: CORNER SHOP Available balance: USD 4,200.00. Call us if this was not you.",
    { kind: "card", amount: 37, balance: 4200, where: "CORNER SHOP" }],
  ["a promotion is not an alert", "Bank alert: offer",
    "Get 5% cashback on groceries this weekend!", null],
  ["another subject is ignored", "Weekly newsletter",
    SHORTCUT(["Account: Card", "Amount: USD 1", "Available balance: USD 1"]), null],
];

for (const [name, subject, body, want] of CASES) {
  const got = G.parseAlert(subject, body);
  if (want === null) { eq(name, got, null); continue; }
  if (!got) { eq(name, got, want); continue; }
  for (const key of Object.keys(want)) eq(`${name}: ${key}`, got[key], want[key]);
}

eq("account by ending", (() => {
  G.CONFIG.accounts.savings.endings = ["9876"];
  const k = G.accountKind("0001-22-9876");
  G.CONFIG.accounts.savings.endings = [];
  return k;
})(), "savings");
eq("HTML alert to text", G.htmlToText("<p>Amount: USD 5</p><br>Available balance: USD 10&nbsp;"),
  "Amount: USD 5\n\nAvailable balance: USD 10 ");
eq("banker's rounding", [G.pyRound(0.125, 2), G.pyRound(0.135, 2), G.pyRound(2.5, 0)], [0.12, 0.14, 2]);
eq("reply subjects are skipped", G.RE_REPLY_SUBJECT.test("Re: Bank alert: card purchase"), true);

// ------------------------------------------------------------ 2. build

G.setTestOffset("-05:00");
G.CONFIG.cardLimit = 5000;
G.CONFIG.salaryDay = 25;
const grids = G.__grids(fs.readFileSync(path.join(__dirname, "fixtures", "workbook-values.json"), "utf8"), "-05:00");
const book = G.makeBook((name) => grids[name] || null);

const ALERTS = [
  ["2026-12-01T07:05:00-05:00", "a1", "Bank alert: card purchase", CASES[0][2]],
  ["2026-12-01T08:10:00-05:00", "a2", "Bank alert: transfer",
    SHORTCUT(["Account: Checking", "Type: Transfer out", "Amount: USD 1,600.00", "Available balance: USD 1,600.00"])],
  ["2026-12-01T12:30:00-05:00", "a3", "Bank alert: card purchase", CASES[1][2]],
  ["2026-12-02T09:00:00-05:00", "a4", "Bank alert: card purchase", CASES[2][2]],
  ["2026-12-02T18:00:00-05:00", "a5", "Bank alert: ATM", CASES[5][2]],
  ["2026-12-02T18:30:00-05:00", "a6", "Bank alert: offer", CASES[9][2]],
].map(([at, id, subject, body]) => ({ at, id, subject, body }));

const now = Date.parse("2026-12-02T20:00:00-05:00");
const live = G.liveFromLog(ALERTS, now, "2026-11-30", { checked_at: "2026-12-02T19:55:00-05:00" });

eq("live card owed", live.card.owed, 221.25);
eq("foreign charge taken from the balance drop", live.transactions.find((t) => t.currency === "EUR").amount, 22);
eq("ATM counted as spending", live.transactions.some((t) => t.debit && t.amount === 100), true);

function build(tags) {
  return G.buildBudget(book, live, tags || {}, "2026-12-02", "2026-12-02T20:00:00-05:00").payload;
}
const p = build();

eq("cycle label", p.month.label, "December 2026");
eq("cycle start", p.cycle.start, "2026-11-25");
eq("everyday budget", p.month.budget, 1960);
eq("loaded spending (one-off included)", p.month.spent, 433.59);
eq("one-off split out", p.month.spent_oneoff, 210);
eq("unposted everyday charges", p.month.unposted, 171.25);
eq("spent this cycle", p.month.spent_month, 604.84);
eq("card owed", p.card.owed, 221.25);
eq("current account from the alert", p.accounts.current, 1500);
eq("savings from the balance log", p.accounts.savings, 6400);
eq("emergency floor", p.accounts.floor, 1200);
eq("charges to sort", p.to_tag.map((c) => c.where), ["CAFE DE FLORE PARIS", "BLUE BOTTLE COFFEE"]);
eq("rule found the groceries", p.recent.find((c) => c.where === "WHOLE FOODS MARKET").category, "Groceries");
eq("rule found the cash machine", p.recent.find((c) => c.amount === 100).group, "Other");
eq("phone choices come from the Categories tab", p.tag_choices.slice(0, 3), ["Bill or subscription", "Groceries", "Restaurants"]);
eq("fund tags offered", p.tag_choices.includes("Travel (fund)"), true);
eq("Travel fund balance", p.goals.funds.find((f) => f.category === "Travel").balance, 400);
eq("committed item", p.committed.items[0].what, "Concert tickets");
eq("a bill after the load date stays upcoming until loaded", p.runway.upcoming.some((u) => u.what === "Rent"), true);
eq("next payday", p.cycle.next_payday, "2026-12-25");
const room = p.room.find((r) => r.name === "Groceries");
eq("room: groceries spent live", room.spent, 162.9);
eq("room: groceries left", room.left, 487.1);
eq("currency in the payload", p.currency, "USD");

const id = p.to_tag.find((c) => c.where === "BLUE BOTTLE COFFEE").id;
eq("charge id carries the local offset", /-05:00\|6\.75$/.test(id), true);
const tagged = build({ [id]: { tag: "Restaurants", at: "2026-12-02T20:00:00Z" } });
eq("a tag beats the guess", tagged.recent.find((c) => c.id === id).category, "Restaurants & cafes");
eq("one left to sort after tagging", tagged.to_tag.length, 1);

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
