// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: deep-blue; icon-glyph: wallet;
// Variables used by Scriptable.
// These must be at the very top of the file. Comments and spacing are ignored.
// icon-color: deep-blue; icon-glyph: wallet;

// Budget: a glance at your finance Google Sheet.
//
// The data comes from the Sheet's own script (apps-script/Code.gs), over a
// private web link kept in this phone's Keychain. Without a connection it
// shows the last good copy, kept on the phone.
//
// Sizes: small, medium, large, and the rectangular lock-screen accessory.
// Tap the widget to sort charges the script could not place.

// Shown until the first data arrives. After that the Sheet's currency is used.
let CURRENCY = "USD";
const STALE_AFTER_DAYS = 3;      // older than this and the widget says so
const WATCHER_STALE_MINUTES = 20; // mail not checked for this long = amber
const COMMITTED_WARN_DAYS = 10;  // start warning about a big agreed charge
const RECENT_SHOWN = 3;          // how many charges to list
const COMMITTED_SHOWN = 5;       // committed items on the large widget (Settings tab)
const ROW_CHARS = 38;            // longer names are cut, so every row keeps one size

// Thresholds that drive the colours, in your currency. Tune these to taste.
const LIMITS = {
  leftTodayWarnFraction: 0.25,  // below this share of today's allowance = amber
  debitAccount: { good: 5000, warn: 2000 },
  cardAvailable: { good: 4000, warn: 1500 },
  pace: { good: 0.95, warn: 1.1 },  // low is good here
};

const COLORS = {
  good: new Color("#2E9E5B"),
  warn: new Color("#C8861A"),
  bad: new Color("#C0392B"),
  ink: Color.dynamic(new Color("#1F3B57"), new Color("#E8EDF2")),
  mute: Color.dynamic(new Color("#6B7785"), new Color("#9AA7B4")),
  rule: Color.dynamic(new Color("#D8DFE6"), new Color("#3A444E")),
  bg: Color.dynamic(new Color("#FFFFFF"), new Color("#15191E")),
};

// ---------------------------------------------------------------- data

// When the web link cannot be reached, the widget shows the last good copy,
// kept on the phone, so the header's time simply reads older instead of the
// widget breaking.
const CACHE_FILE = "budget-last-good.json";
// Sorting charges. Tapping the widget opens the script in the app. Charges
// the Sheet could not place (a new merchant, or a rule marked Ask) are shown
// one by one with the choices from the Categories tab. The picks go to the
// Sheet at once, or wait on the phone until there is a connection.
const TAG_PROMPT_MAX = 8;
// The web link (…/exec?key=…), saved once in Scriptable's Keychain. Room.js
// and Goals.js read the same entry. It is never written into this file.
const LINK_KEY = "finance_widget_link";
const WEB_TIMEOUT_S = 20;
const RE_LINK = /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec\?key=[0-9a-f]{32,}$/;

function parseData(text) {
  if (!text) return null;
  try {
    const data = JSON.parse(text);
    return data && data.month ? data : null;
  } catch (error) {
    return null;
  }
}

function savedLink() {
  try {
    return Keychain.contains(LINK_KEY) ? Keychain.get(LINK_KEY) : null;
  } catch (error) {
    return null;
  }
}

// Asked once, in the app. Copy the widget link first: the copied link is
// read from the clipboard, or it can be pasted into the box.
async function askForLink(reason) {
  const ask = new Alert();
  ask.title = "Widget link";
  ask.message = (reason ? reason + "\n\n" : "")
    + "Copy the widget link (the Web app URL ending in /exec, then ?key= and the code), "
    + "then tap Use copied link. It stays in this phone's Keychain.";
  ask.addTextField("or paste it here");
  ask.addAction("Use copied link");
  ask.addAction("Save what I pasted");
  ask.addCancelAction("Not now");
  const choice = await ask.presentAlert();
  if (choice === -1) return null;
  let typed = "";
  try { typed = ask.textFieldValue(0) || ""; } catch (error) { typed = ""; }
  let copied = "";
  try { copied = Pasteboard.pasteString() || ""; } catch (error) { copied = ""; }
  const link = String((choice === 0 ? (copied || typed) : (typed || copied)) || "").trim();
  if (!RE_LINK.test(link)) {
    const no = new Alert();
    no.title = "That is not the widget link";
    no.message = /\/dev\?key=/.test(link)
      ? "That is the test address (it ends in /dev). Use the Web app URL from Deploy > Manage deployments, which ends in /exec, with the same ?key= part."
      : "It should start with https://script.google.com/macros/s/, end in /exec, then ?key= and a long code.";
    no.addAction("OK");
    await no.presentAlert();
    return null;
  }
  Keychain.set(LINK_KEY, link);
  return link;
}

async function fetchWeb(link) {
  const request = new Request(link);
  request.timeoutInterval = WEB_TIMEOUT_S;
  return await request.loadString();
}

async function loadData() {
  // 1. The Sheet's web link.
  let link = savedLink();
  if (!link && config.runsInApp) link = await askForLink();
  let refused = false;
  if (link) {
    try {
      const text = await fetchWeb(link);
      const web = parseData(text);
      if (web) {
        web.source = "web";
        cacheGood(text);
        const list = await sendUnsent(link);
        if (list) web.to_tag = list;
        return web;
      }
      refused = /not allowed/.test(text || "");
    } catch (error) {
      // No signal, or Google is slow: fall back below.
    }
  }
  if (refused && config.runsInApp) {
    const again = await askForLink("The saved link was refused (the key may have changed).");
    if (again) return loadData();
  }
  return loadFromFiles();
}

function cacheGood(text) {
  const local = FileManager.local();
  try {
    local.writeString(local.joinPath(local.documentsDirectory(), CACHE_FILE), text);
  } catch (error) { /* cache is a nicety */ }
}

// 2. The last good copy on this phone.
async function loadFromFiles() {
  const local = FileManager.local();
  const cachePath = local.joinPath(local.documentsDirectory(), CACHE_FILE);
  const cached = local.fileExists(cachePath) ? parseData(local.readString(cachePath)) : null;
  if (cached) {
    cached.from_cache = true;
    return cached;
  }
  throw new Error(
    `No budget data yet. Open this script in Scriptable once and paste the widget link.`
  );
}

// ---------------------------------------------------------------- sorting charges

async function sortCharges(data) {
  const pending = data.to_tag || [];
  const choices = data.tag_choices || [];
  if (!config.runsInApp || !pending.length || !choices.length) return 0;

  // Picks not yet sent are not asked again.
  const tags = {};
  for (const id of Object.keys(readUnsent())) tags[id] = true;

  let sorted = 0;
  const picks = {};
  const queue = pending.filter((charge) => !tags[charge.id]).slice(0, TAG_PROMPT_MAX);
  for (let i = 0; i < queue.length; i += 1) {
    const charge = queue[i];
    const sheet = new Alert();
    sheet.title = `${charge.where}  ${money(charge.amount, { decimals: 2 })}`;
    const lines = [`${dayMonth(charge.at)}, ${clockAmPm(charge.at)}`];
    if (charge.guess) lines.push(`Usually: ${charge.guess}`);
    lines.push(`${i + 1} of ${queue.length}`);
    sheet.message = lines.join("\n");
    for (const choice of choices) sheet.addAction(choice);
    sheet.addAction("Skip this one");
    sheet.addCancelAction("Stop");
    const picked = await sheet.presentSheet();
    if (picked === -1) break;
    if (picked < choices.length) {
      tags[charge.id] = true;
      picks[charge.id] = choices[picked];
      sorted += 1;
    }
  }

  if (sorted) {
    data.to_tag = pending.filter((charge) => !tags[charge.id]);
    // The Sheet: saved there at once, and the answer is its new list. If
    // there is no connection the picks wait on the phone and go next time.
    writeUnsent(Object.assign(readUnsent(), picks));
    const link = savedLink();
    if (link) {
      const list = await sendUnsent(link);
      if (list) {
        data.to_tag = list;
      } else {
        const note = new Alert();
        note.title = "Tags saved on the phone";
        note.message = "No connection to the Sheet right now. They will be sent the next time the widget loads.";
        note.addAction("OK");
        await note.presentAlert();
      }
    }
  }
  return sorted;
}

const UNSENT_FILE = "tags-unsent.json";

function readUnsent() {
  const local = FileManager.local();
  const path = local.joinPath(local.documentsDirectory(), UNSENT_FILE);
  try {
    return local.fileExists(path) ? (JSON.parse(local.readString(path)) || {}) : {};
  } catch (error) {
    return {};
  }
}

function writeUnsent(picks) {
  const local = FileManager.local();
  const path = local.joinPath(local.documentsDirectory(), UNSENT_FILE);
  try { local.writeString(path, JSON.stringify(picks)); } catch (error) { /* best effort */ }
}

// Sends the waiting tags. Returns the Sheet's new to-sort list, or null.
async function sendUnsent(link) {
  const picks = readUnsent();
  if (!Object.keys(picks).length) return null;
  try {
    const sent = `${link}&action=tags&data=${encodeURIComponent(JSON.stringify(picks))}`;
    const answer = JSON.parse(await fetchWeb(sent));
    if (answer && Array.isArray(answer.to_tag)) {
      writeUnsent({});
      return answer.to_tag;
    }
  } catch (error) {
    // still offline
  }
  return null;
}

// ---------------------------------------------------------------- format

function money(value, { decimals = 0 } = {}) {
  if (value === null || value === undefined) return "—";
  const negative = value < 0;
  const rounded = Math.abs(Number(value)).toFixed(decimals);
  const [whole, fraction] = rounded.split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const shown = fraction ? `${grouped}.${fraction}` : grouped;
  return negative ? `−${shown}` : shown;
}

// "10:27 PM"
function clockAmPm(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d)) return "";
  const minutes = String(d.getMinutes()).padStart(2, "0");
  const suffix = d.getHours() >= 12 ? "PM" : "AM";
  const hour = d.getHours() % 12 || 12;
  return `${hour}:${minutes} ${suffix}`;
}

// "17/10"
function dayMonth(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d)) return "";
  return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function shortDate(iso) {
  if (!iso) return "—";
  const d = new Date(`${iso}T00:00:00`);
  if (isNaN(d)) return "—";
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun",
                  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${d.getDate()} ${months[d.getMonth()]}`;
}

function gradeHigh(value, limit) {
  if (value >= limit.good) return COLORS.good;
  if (value >= limit.warn) return COLORS.warn;
  return COLORS.bad;
}

function gradeLow(value, limit) {
  if (value === null || value === undefined) return COLORS.mute;
  if (value <= limit.good) return COLORS.good;
  if (value <= limit.warn) return COLORS.warn;
  return COLORS.bad;
}

// Today's remaining allowance, judged against today's allowance rather than
// an absolute figure — the allowance itself shrinks as the month tightens.
// "Today" is CASH: what the current account
// and the card's room can carry each day to payday, savings never counted.
// The budget's fixed daily figure (472 in November) is no longer shown; the
// month bar carries the budget. Older budget.json files without the cash
// fields fall back to the budget figures.
function todayLimit(month) {
  return month.cash_safe_today !== undefined ? month.cash_safe_today : month.allowance_today;
}
function todaySpent(month) {
  return month.cash_spent_today !== undefined ? month.cash_spent_today : month.spent_today;
}
function todayLeft(month) {
  return month.cash_left_today !== undefined ? month.cash_left_today : month.left_today;
}

function gradeLeftToday(month) {
  const left = todayLeft(month);
  if (left < 0) return COLORS.bad;
  const allowance = todayLimit(month) || 0;
  if (allowance > 0 && left < allowance * LIMITS.leftTodayWarnFraction) {
    return COLORS.warn;
  }
  return COLORS.good;
}

function isLive(data) {
  return Boolean(data.live && (data.live.card || data.live.current));
}

// ---------------------------------------------------------------- verdict

function verdict(data) {
  const { month, card, accounts, runway } = data;

  if (todayLeft(month) < 0) {
    return {
      text: `${money(-todayLeft(month))} over today's cash`,
      color: COLORS.bad,
    };
  }
  if (!accounts.floor_intact) {
    return { text: `Savings below the no-touch floor`, color: COLORS.bad };
  }
  // A big agreed charge the card cannot absorb is worth saying before it
  // arrives, not after it declines.
  const next = data.committed && data.committed.next;
  if (next && next.days_away !== null && next.days_away <= COMMITTED_WARN_DAYS
      && next.amount > card.available) {
    return {
      text: `${money(next.amount)} due in ${next.days_away}d — card has ${money(card.available)}`,
      color: COLORS.warn,
    };
  }
  // Graded on everything spent this month, one-offs included: if it left the
  // account this month, it counts this month.
  const gap = month.gap !== undefined ? month.gap : month.banked;
  if (gap < 0 && month.pace > LIMITS.pace.warn) {
    return { text: `${money(-gap)} over where you should be`, color: COLORS.bad };
  }
  if (gap < 0) {
    return { text: `${money(-gap)} over where you should be`, color: COLORS.warn };
  }
  if (month.pace > LIMITS.pace.good) {
    return { text: `Slightly ahead of pace`, color: COLORS.warn };
  }
  // The point of a fixed daily figure is what does not get spent.
  if (gap > 0) {
    return { text: `${money(gap)} under where you should be`, color: COLORS.good };
  }
  return { text: `Inside the line — ${month.days_left}d left`, color: COLORS.good };
}

// One line of what needs you, most urgent first: charges to
// sort, a fund below zero, an occasion coming, a bill due. Written by the
// Sheet's script as data.alerts. Nothing to say means no line at all.
function alertsLine(widget, data, { size = 10, max = 2 } = {}) {
  const alerts = (data.alerts || []).slice(0, max);
  if (!alerts.length) return;
  const worst = alerts.some((a) => a.level === "bad") ? COLORS.bad
    : alerts.some((a) => a.level === "warn") ? COLORS.warn : COLORS.mute;
  widget.addSpacer(2);
  const node = addText(widget, alerts.map((a) => a.text).join(" · "), { size, color: worst });
  node.lineLimit = 2;
}

// ---------------------------------------------------------------- pieces

function addText(parent, text, { size = 12, color = COLORS.ink, bold = false } = {}) {
  const node = parent.addText(text);
  node.font = bold ? Font.boldSystemFont(size) : Font.systemFont(size);
  node.textColor = color;
  node.lineLimit = 1;
  node.minimumScaleFactor = 0.6;
  return node;
}

// One size for every row: no shrinking to fit.
function fixed(node) {
  node.minimumScaleFactor = 1;
  return node;
}

function clip(text, max) {
  const t = String(text);
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

function metric(parent, value, label, color, { size = 22 } = {}) {
  const column = parent.addStack();
  column.layoutVertically();
  column.spacing = 0;
  addText(column, value, { size, color, bold: true });
  addText(column, label.toUpperCase(), { size: 8, color: COLORS.mute });
  return column;
}

function progressBar(parent, fraction, color, width, height = 6, { oneoff = 0, mark = null } = {}) {
  const clamped = Math.max(0, Math.min(1, fraction || 0));
  const ctx = new DrawContext();
  ctx.size = new Size(width, height);
  ctx.opaque = false;
  ctx.respectScreenScale = true;

  ctx.setFillColor(COLORS.rule);
  ctx.fillRect(new Rect(0, 0, width, height));
  ctx.setFillColor(color);
  ctx.fillRect(new Rect(0, 0, width * clamped, height));

  // The one-off share sits at the end of the fill, lighter, so it reads as
  // part of the month's spending rather than something set aside. `oneoff` is
  // its share of what was spent, so it stays in proportion past 100%.
  const oneoffShare = clamped * Math.max(0, Math.min(1, oneoff || 0));
  if (oneoffShare > 0) {
    ctx.setFillColor(new Color("#FFFFFF", 0.45));
    ctx.fillRect(new Rect(width * (clamped - oneoffShare), 0, width * oneoffShare, height));
  }

  // Where you should be by tonight.
  if (mark !== null && mark !== undefined) {
    const x = Math.max(0, Math.min(width - 2, width * Math.min(1, mark) - 1));
    ctx.setFillColor(COLORS.ink);
    ctx.fillRect(new Rect(x, 0, 2, height));
  }

  // A tick at 100%, so "over budget" reads differently from "exactly full".
  if (clamped >= 1) {
    ctx.setFillColor(new Color("#FFFFFF", 0.85));
    ctx.fillRect(new Rect(width - 2, 0, 2, height));
  }

  const image = parent.addImage(ctx.getImage());
  image.imageSize = new Size(width, height);
  return image;
}

function header(widget, data) {
  const row = widget.addStack();
  row.centerAlignContent();

  addText(row, data.month.label.toUpperCase(), { size: 9, color: COLORS.mute, bold: true });
  row.addSpacer();

  if (isLive(data) && (data.live.checked_at || data.live.at)) {
    // When the script last checked the mailbox, not when the last charge was.
    // A quiet day with no spending is fine; a watcher that has stopped is
    // not, and the two used to look identical. Amber when the last check
    // failed, or when it is older than WATCHER_STALE_MINUTES.
    const checked = data.live.checked_at || data.live.at;
    const ageMinutes = (Date.now() - new Date(checked).getTime()) / 60000;
    const late = !(ageMinutes <= WATCHER_STALE_MINUTES);
    addText(row, `LAST UPDATED ${clockAmPm(checked)} · ${dayMonth(checked)}`,
      { size: 9, color: data.live.error || late ? COLORS.warn : COLORS.good, bold: true });
    return;
  }

  const stale = data.stale_days >= STALE_AFTER_DAYS;
  addText(row, stale ? `${data.stale_days}d OLD` : shortDate(data.loaded_to).toUpperCase(), {
    size: 9,
    color: stale ? COLORS.warn : COLORS.mute,
  });
}

// Today: the day's allowance, what has gone on it, and what is left.
// The allowance is fixed for the day (see the setup doc); the fill is today's
// spending against it, coloured the same way as LEFT TODAY.
function dayBar(widget, data, width) {
  const { month } = data;
  const allowance = todayLimit(month) || 0;
  const spent = todaySpent(month) || 0;
  const color = gradeLeftToday(month);

  progressBar(widget, allowance > 0 ? spent / allowance : (spent > 0 ? 1 : 0), color, width);
  widget.addSpacer(4);

  const under = widget.addStack();
  addText(under, "TODAY  ", { size: 10, color: COLORS.mute, bold: true });
  addText(under, `${money(spent)} spent of ${money(allowance)}`, { size: 10, color: COLORS.mute });
  under.addSpacer();
  const left = todayLeft(month);
  addText(under, left < 0 ? `${money(-left)} over` : `${money(left)} left`, {
    size: 10, color, bold: true,
  });

  cashNotes(widget, data);
}

// What the day's cash figure has had to hold back, and what is still to come
// from savings for the planned items. Only the first changes the figure; the
// second is a reminder.
function cashNotes(widget, data) {
  const { month } = data;
  // What the cash line has had to hold back, and what is coming from savings
  // instead. Only the first matters for the figure; the second is a reminder.
  const short = (labels) => {
    const names = (labels || []).map((label) => String(label).split(" — ")[0]);
    return names.length === 1 ? names[0] : "agreed charges";
  };
  const notes = [];
  if (month.cash_held > 0) {
    notes.push(`after ${money(month.cash_held)} held for the ${short(month.cash_set_aside_for)}`);
  }
  if (month.cash_savings_to_come > 0) {
    const planned = month.cash_from_savings_for || [];
    const what = planned.length === 1 ? short(planned) : `${planned.length} planned items`;
    notes.push(`${money(month.cash_savings_to_come)} to move from savings for ${what}`);
  }
  if (notes.length) {
    widget.addSpacer(1);
    addText(widget, notes.join(" · "), { size: 9, color: COLORS.mute });
  }
}

// The month bar plus the line under it.
function spendBar(widget, data, width, { tagged = false } = {}) {
  const { month } = data;
  const color = gradeLow(month.pace, LIMITS.pace);
  const shouldBe = month.should_be !== undefined ? month.should_be : month.pro_rata;
  progressBar(widget, month.spent_month / month.budget, color, width, 6, {
    oneoff: month.spent_month > 0 ? (month.spent_oneoff || 0) / month.spent_month : 0,
    mark: shouldBe / month.budget,
  });
  widget.addSpacer(4);

  const under = widget.addStack();
  if (tagged) addText(under, "MONTH  ", { size: 10, color: COLORS.mute, bold: true });
  addText(under, `${money(month.spent_month)} of ${money(month.budget)}`, {
    size: 10, color: COLORS.mute,
  });
  under.addSpacer();
  addText(under, `should be ${money(shouldBe)}`, { size: 10, color, bold: true });

  if (month.spent_oneoff > 0) {
    widget.addSpacer(2);
    addText(widget, `includes ${money(month.spent_oneoff)} of one-offs`, { size: 9, color: COLORS.mute });
  }
}

// ---------------------------------------------------------------- layouts

function buildSmall(widget, data) {
  header(widget, data);
  widget.addSpacer(6);

  const { month } = data;
  addText(widget, money(todayLeft(month)), {
    size: 34, color: gradeLeftToday(month), bold: true,
  });
  addText(widget, `${CURRENCY} LEFT TODAY`, { size: 8, color: COLORS.mute });

  widget.addSpacer(8);
  spendBar(widget, data, 130);

  widget.addSpacer();
  const call = verdict(data);
  addText(widget, call.text, { size: 9, color: call.color });
}

function buildMedium(widget, data, { withDay = false } = {}) {
  header(widget, data);
  widget.addSpacer(8);

  const { month, card, accounts, runway } = data;
  const row = widget.addStack();
  row.spacing = 0;

  metric(row, money(todayLeft(month)), "left today", gradeLeftToday(month));
  row.addSpacer();
  metric(row, money(accounts.current, { decimals: accounts.current < 100 ? 2 : 0 }),
    accounts.current_live ? "debit a/c ●" : "debit a/c",
    gradeHigh(accounts.current, LIMITS.debitAccount));
  row.addSpacer();
  metric(row, money(card.available), card.live ? "card ●" : "card",
    gradeHigh(card.available, LIMITS.cardAvailable));
  row.addSpacer();
  metric(row, `${runway.days_to_salary}d`, "to payday", COLORS.ink);

  widget.addSpacer(10);
  if (withDay) {
    // Large: today only. The month bar is on the Room widget.
    dayBar(widget, data, 290);
  } else {
    spendBar(widget, data, 290);
  }

  widget.addSpacer();
  // Large: the verdict and the alert lines are on the Room widget.
  if (withDay) return;
  const call = verdict(data);
  addText(widget, call.text, { size: 11, color: call.color, bold: true });
  alertsLine(widget, data, { max: 2 });
}

function buildLarge(widget, data) {
  buildMedium(widget, data, { withDay: true });
  widget.addSpacer(8);

  const { month } = data;

  const recent = (data.recent || []).slice(0, RECENT_SHOWN);
  if (recent.length) {
    addText(widget, `LAST ${recent.length}`, { size: 8, color: COLORS.mute, bold: true });
    widget.addSpacer(3);
    for (const item of recent) {
      const line = widget.addStack();
      addText(line, `${dayMonth(item.at)}  ${clockAmPm(item.at)}`,
        { size: 12, color: COLORS.mute });
      fixed(addText(line, clip(`  ${item.where || "—"}`, ROW_CHARS - 14), { size: 12, color: COLORS.ink }));
      line.addSpacer();
      addText(line, money(item.amount, { decimals: 2 }), { size: 12, color: COLORS.ink });
      widget.addSpacer(2);
    }
    widget.addSpacer(8);
  }

  // Over-budget groups are on the Room widget.

  const pending = (data.committed && data.committed.items) || [];
  if (pending.length) {
    addText(widget, "COMMITTED", { size: 8, color: COLORS.mute, bold: true });
    widget.addSpacer(3);
    for (const item of pending.slice(0, COMMITTED_SHOWN)) {
      const line = widget.addStack();
      const when = item.expected ? shortDate(item.expected) : "—";
      fixed(addText(line, clip(`${when}  ${item.what}`, ROW_CHARS), { size: 12, color: COLORS.ink }));
      line.addSpacer();
      addText(line, money(item.amount), {
        size: 12,
        color: item.amount > data.card.available ? COLORS.warn : COLORS.mute,
      });
      widget.addSpacer(2);
    }
    widget.addSpacer(3);
    const foot = widget.addStack();
    addText(foot, "Savings free after these", { size: 10, color: COLORS.mute });
    foot.addSpacer();
    addText(foot, money(data.committed.free_after), {
      size: 10,
      color: data.committed.free_after > 0 ? COLORS.good : COLORS.bad,
    });
  }

  widget.addSpacer();
}

// Lock screen: one line, no colour (the accessory family renders monochrome).
function buildAccessory(widget, data) {
  addText(widget, `${money(todayLeft(data.month))} left today`, { size: 15, bold: true });
  addText(widget, `card ${money(data.card.available)} · debit ${money(data.accounts.current)}`, { size: 11 });
  addText(widget, `payday in ${data.runway.days_to_salary}d`, { size: 11 });
}

function buildError(widget, message) {
  addText(widget, "Budget", { size: 12, color: COLORS.mute, bold: true });
  widget.addSpacer(6);
  const node = widget.addText(message);
  node.font = Font.systemFont(11);
  node.textColor = COLORS.bad;
  node.lineLimit = 5;
}

// ---------------------------------------------------------------- run

async function build() {
  const widget = new ListWidget();
  widget.setPadding(14, 14, 12, 14);
  widget.backgroundColor = COLORS.bg;

  let data;
  try {
    data = await loadData();
    if (data.currency) CURRENCY = data.currency;
  } catch (error) {
    buildError(widget, error.message);
    return widget;
  }

  // Opened in the app (a tap on the widget): sort any waiting charges first.
  try {
    await sortCharges(data);
  } catch (error) {
    // Sorting is a convenience. Never let it stop the widget drawing.
  }

  const family = config.widgetFamily || "medium";
  if (family === "small") buildSmall(widget, data);
  else if (family === "large" || family === "extraLarge") buildLarge(widget, data);
  else if (family.startsWith("accessory")) buildAccessory(widget, data);
  else buildMedium(widget, data);

  // A tap on the widget runs this script in the Scriptable app, where
  // sortCharges() asks about waiting charges. Newer Scriptable has no "When
  // Interacting" setting, so the widget carries the link itself.
  try {
    widget.url = URLScheme.forRunningScript();
  } catch (error) {
    // Older Scriptable: a tap simply opens the app.
  }

  // A hint, not a guarantee — iOS decides when a widget actually redraws.
  // Ask more often when balances are coming from alerts, since those move
  // through the day; hourly is plenty for workbook-only figures.
  const minutes = data.from_cache ? 5 : (isLive(data) ? 15 : 60);
  widget.refreshAfterDate = new Date(Date.now() + minutes * 60 * 1000);
  return widget;
}

const widget = await build();

if (config.runsInWidget) {
  Script.setWidget(widget);
} else {
  await widget.presentLarge();
}
Script.complete();
