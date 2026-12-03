// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: light-gray; icon-glyph: sf:wand.and.stars;
// Variables used by Scriptable.
// These must be at the very top of the file. Comments and spacing are ignored.
// icon-color: deep-green; icon-glyph: shopping-cart;

// Room: what is left to spend this pay cycle, group by group.
//
// As a widget (large is best, medium shows the four tightest groups):
//   the month bar (everyday money left, spent against where it should be),
//   each group's room against its budget, and every
//   fund's balance with what it gets each payday. (Committed items are on
//   the Budget widget.)
// Run in the app, from a tap on the widget, or from a "Can I buy it?"
// Shortcut (Run Script: Room): asks for an amount and a group or fund and
// says yes or no.
//
// Reads the same data as the Budget widget: the Google Sheet's web link
// (saved in the Keychain by Budget.js), with the last good copy as the
// fallback. This script never writes anything back.

const CACHE_FILE = "room-last-good.json";
const LINK_KEY = "finance_widget_link";   // set by Budget.js, never in this file
// A group is "ahead of pace" when its share used is this much over the
// share of the cycle gone.
const PACE_SLACK = 0.10;
// Month bar colours, same as the Budget widget: pace is spent / should be.
const PACE_LIMITS = { good: 0.95, warn: 1.1 };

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

function parseData(text) {
  if (!text) return null;
  try {
    const data = JSON.parse(text);
    return data && data.month ? data : null;
  } catch (error) {
    return null;
  }
}

async function loadWeb() {
  try {
    if (!Keychain.contains(LINK_KEY)) return null;
    const request = new Request(Keychain.get(LINK_KEY));
    request.timeoutInterval = 20;
    const text = await request.loadString();
    const data = parseData(text);
    if (!data) return null;
    const local = FileManager.local();
    try { local.writeString(local.joinPath(local.documentsDirectory(), CACHE_FILE), text); } catch (e) { /* nicety */ }
    return data;
  } catch (error) {
    return null;
  }
}

async function loadData() {
  const web = await loadWeb();
  if (web) return web;
  const local = FileManager.local();
  const cachePath = local.joinPath(local.documentsDirectory(), CACHE_FILE);
  const cached = local.fileExists(cachePath) ? parseData(local.readString(cachePath)) : null;
  if (cached) return cached;
  throw new Error("No budget data yet. Open the Budget script in Scriptable once and paste the widget link.");
}

// ---------------------------------------------------------------- numbers

// Days left in the cycle, today included.
function daysLeft(data) {
  const c = data.cycle || {};
  if (c.days && c.day) return Math.max(1, c.days - c.day + 1);
  return Math.max(1, (data.runway && data.runway.days_to_salary) || 1);
}

function cycleShare(data) {
  const c = data.cycle || {};
  return c.days && c.day ? Math.min(1, c.day / c.days) : null;
}

// Everyday groups with their room. Uses data.room (live, from Room.gs).
// Without it (an older copy of the data), uses the loaded categories only.
function groups(data) {
  if (Array.isArray(data.room) && data.room.length) return data.room;
  return (data.categories || [])
    .filter((c) => c.status !== "Fund")
    .map((c) => ({ name: c.name, budget: c.budget, spent: c.spent, left: c.budget - c.spent }));
}

function isLive(data) {
  return Array.isArray(data.room) && data.room.length > 0;
}

function grade(group, share) {
  if (group.left < 0) return COLORS.bad;
  if (share !== null && group.budget > 0 && group.spent / group.budget > share + PACE_SLACK) return COLORS.warn;
  return COLORS.good;
}

function funds(data) {
  return ((data.goals && data.goals.funds) || []);
}

// ---------------------------------------------------------------- format

function money(value) {
  if (value === null || value === undefined || isNaN(value)) return "—";
  const negative = value < 0;
  const grouped = Math.round(Math.abs(Number(value))).toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return negative ? `−${grouped}` : grouped;
}

function shortDate(iso) {
  if (!iso) return "—";
  const d = new Date(`${iso}T00:00:00`);
  if (isNaN(d)) return "—";
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun",
                  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${d.getDate()} ${months[d.getMonth()]}`;
}

function addMonths(iso, n) {
  const d = new Date(`${iso}T00:00:00`);
  d.setMonth(d.getMonth() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function addText(parent, text, { size = 12, color = COLORS.ink, bold = false } = {}) {
  const node = parent.addText(text);
  node.font = bold ? Font.boldSystemFont(size) : Font.systemFont(size);
  node.textColor = color;
  node.lineLimit = 1;
  node.minimumScaleFactor = 0.6;
  return node;
}

function cell(row, text, width, opts) {
  const box = row.addStack();
  box.size = new Size(width, 0);
  box.addSpacer();
  addText(box, text, opts);
  return box;
}

// ---------------------------------------------------------------- widget

function header(widget, data) {
  const c = data.cycle || {};
  const top = widget.addStack();
  addText(top, isLive(data) ? "ROOM TO SPEND ●" : "ROOM TO SPEND", { size: 9, color: COLORS.mute, bold: true });
  top.addSpacer();
  const when = c.day && c.days ? `day ${c.day} of ${c.days} · ` : "";
  addText(top, `${when}payday ${shortDate(c.next_payday)}`, { size: 9, color: COLORS.mute, bold: true });
  widget.addSpacer(4);

  // The month bar. Graded on
  // everything spent this cycle, one-offs included. The dark tick is where
  // spending should be by today.
  const m = data.month || {};
  const list = groups(data);
  const budget = m.budget || list.reduce((s, g) => s + g.budget, 0);
  const spent = m.spent_month !== undefined ? m.spent_month : list.reduce((s, g) => s + g.spent, 0);
  const left = budget - spent;
  const shouldBe = m.should_be !== undefined ? m.should_be : m.pro_rata;
  const color = gradeLow(m.pace, PACE_LIMITS);

  const line = widget.addStack();
  line.bottomAlignContent();
  addText(line, money(left), { size: 20, bold: true, color: left < 0 ? COLORS.bad : COLORS.ink });
  addText(line, `  left of ${money(budget)}`, { size: 11, color: COLORS.mute });
  widget.addSpacer(4);
  progressBar(widget, budget ? spent / budget : 0, color, 290, 6, {
    oneoff: spent > 0 ? (m.spent_oneoff || 0) / spent : 0,
    mark: budget && shouldBe !== undefined ? shouldBe / budget : null,
  });
  widget.addSpacer(3);
  const under = widget.addStack();
  const oneoffs = m.spent_oneoff > 0 ? ` (${money(m.spent_oneoff)} one-offs)` : "";
  addText(under, `spent ${money(spent)}${oneoffs}`, { size: 10, color: COLORS.mute });
  under.addSpacer();
  if (shouldBe !== undefined) addText(under, `should be ${money(shouldBe)}`, { size: 10, color, bold: true });

  // The month verdict and the alert lines.
  const call = verdict(m);
  if (call) {
    widget.addSpacer(5);
    addText(widget, call.text, { size: 12, color: call.color, bold: true });
  }
  const alerts = (data.alerts || []).slice(0, 2);
  if (alerts.length) {
    const worst = alerts.some((a) => a.level === "bad") ? COLORS.bad
      : alerts.some((a) => a.level === "warn") ? COLORS.warn : COLORS.mute;
    widget.addSpacer(1);
    const node = addText(widget, alerts.map((a) => a.text).join(" · "), { size: 10, color: worst });
    node.lineLimit = 2;
  }
}

// Same wording and colours as the Budget widget's month verdict.
function verdict(m) {
  if (!m || m.budget === undefined) return null;
  const gap = m.gap !== undefined ? m.gap : m.banked;
  if (gap === undefined || gap === null) return null;
  if (gap < 0 && m.pace > PACE_LIMITS.warn) return { text: `${money(-gap)} over where you should be`, color: COLORS.bad };
  if (gap < 0) return { text: `${money(-gap)} over where you should be`, color: COLORS.warn };
  if (m.pace > PACE_LIMITS.good) return { text: "Slightly ahead of pace", color: COLORS.warn };
  if (gap > 0) return { text: `${money(gap)} under where you should be`, color: COLORS.good };
  return { text: `Inside the line, ${m.days_left}d left`, color: COLORS.good };
}

function gradeLow(value, limit) {
  if (value === null || value === undefined) return COLORS.mute;
  if (value <= limit.good) return COLORS.good;
  if (value <= limit.warn) return COLORS.warn;
  return COLORS.bad;
}

// Same bar as the Budget widget had: fill, lighter one-off share, a tick
// where spending should be by today, and a white tick when over 100%.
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
  const oneoffShare = clamped * Math.max(0, Math.min(1, oneoff || 0));
  if (oneoffShare > 0) {
    ctx.setFillColor(new Color("#FFFFFF", 0.45));
    ctx.fillRect(new Rect(width * (clamped - oneoffShare), 0, width * oneoffShare, height));
  }
  if (mark !== null && mark !== undefined) {
    const x = Math.max(0, Math.min(width - 2, width * Math.min(1, mark) - 1));
    ctx.setFillColor(COLORS.ink);
    ctx.fillRect(new Rect(x, 0, 2, height));
  }
  if (clamped >= 1) {
    ctx.setFillColor(new Color("#FFFFFF", 0.85));
    ctx.fillRect(new Rect(width - 2, 0, 2, height));
  }
  const image = parent.addImage(ctx.getImage());
  image.imageSize = new Size(width, height);
  return image;
}

function groupRows(widget, data, list, { size = 11 } = {}) {
  const share = cycleShare(data);
  const head = widget.addStack();
  addText(head, "", { size: 8 });
  head.addSpacer();
  cell(head, "SPENT", 56, { size: 8, color: COLORS.mute, bold: true });
  cell(head, "LEFT", 56, { size: 8, color: COLORS.mute, bold: true });
  cell(head, "BUDGET", 56, { size: 8, color: COLORS.mute, bold: true });
  widget.addSpacer(2);
  for (const g of list) {
    const color = grade(g, share);
    const row = widget.addStack();
    row.centerAlignContent();
    const dot = row.addText("● ");
    dot.font = Font.systemFont(size - 3);
    dot.textColor = color;
    addText(row, g.name, { size, color: COLORS.ink });
    row.addSpacer();
    cell(row, money(g.spent), 56, { size, color: COLORS.mute });
    cell(row, money(g.left), 56, { size, color: g.left < 0 ? COLORS.bad : COLORS.ink, bold: true });
    cell(row, money(g.budget), 56, { size, color: COLORS.mute });
  }
}

// Every fund, two columns: balance, and what it gets each payday.
function fundGrid(widget, data, { size = 11 } = {}) {
  const list = funds(data);
  if (!list.length) return;
  const head = widget.addStack();
  addText(head, "FUNDS  balance (per payday)", { size: 8, color: COLORS.mute, bold: true });
  widget.addSpacer(3);
  const half = Math.ceil(list.length / 2);
  for (let i = 0; i < half; i++) {
    const row = widget.addStack();
    row.centerAlignContent();
    [list[i], list[i + half]].forEach((f, k) => {
      if (k) row.addSpacer(12);
      const col = row.addStack();
      col.size = new Size(144, 0);
      col.centerAlignContent();
      if (!f) return;
      addText(col, f.name, { size, color: COLORS.ink });
      col.addSpacer();
      addText(col, money(f.balance), { size, bold: true, color: f.balance < 0 ? COLORS.bad : COLORS.ink });
      addText(col, ` (${money(f.per_cycle)})`, { size: size - 2, color: COLORS.mute });
    });
    widget.addSpacer(1);
  }
}

function buildLarge(widget, data) {
  header(widget, data);
  widget.addSpacer(4);
  groupRows(widget, data, groups(data), { size: 10.5 });
  widget.addSpacer();
  fundGrid(widget, data, { size: 10 });
}

function buildMedium(widget, data) {
  header(widget, data);
  widget.addSpacer(6);
  const share = cycleShare(data);
  // The four tightest: over first, then most used.
  const list = groups(data).slice().sort((a, b) => {
    const ua = a.budget ? a.spent / a.budget : 0, ub = b.budget ? b.spent / b.budget : 0;
    return ub - ua;
  }).slice(0, 4);
  groupRows(widget, data, list, { size: 10 });
}

function buildSmall(widget, data) {
  const list = groups(data);
  const left = list.reduce((s, g) => s + g.left, 0);
  addText(widget, "ROOM", { size: 9, color: COLORS.mute, bold: true });
  addText(widget, money(left), { size: 24, bold: true });
  addText(widget, `left of ${money(list.reduce((s, g) => s + g.budget, 0))}`, { size: 11, color: COLORS.mute });
  widget.addSpacer();
  const share = cycleShare(data);
  const worst = list.filter((g) => grade(g, share) !== COLORS.good);
  addText(widget, worst.length ? `Watch: ${worst[0].name}` : "All groups on pace",
    { size: 10, color: worst.length ? COLORS.warn : COLORS.good });
}

// ---------------------------------------------------------------- can I buy it

async function canIBuyIt(data) {
  const ask = new Alert();
  ask.title = "Can I buy it?";
  ask.message = `Amount in ${data.currency || "your currency"}`;
  const field = ask.addTextField("Amount", "");
  field.setDecimalPadKeyboard();
  ask.addAction("Next");
  ask.addCancelAction("Cancel");
  if (await ask.presentAlert() === -1) return;
  const amount = Number(String(ask.textFieldValue(0)).replace(/,/g, ""));
  if (!amount || amount <= 0) return;

  const list = groups(data);
  const fundList = funds(data);
  const pick = new Alert();
  pick.title = `${money(amount)} from where?`;
  for (const g of list) pick.addAction(`${g.name} (${money(g.left)} left)`);
  for (const f of fundList) pick.addAction(`${f.name} fund (${money(f.balance)})`);
  pick.addCancelAction("Cancel");
  const choice = await pick.presentSheet();
  if (choice === -1) return;

  const totalLeft = list.reduce((s, g) => s + g.left, 0);
  let title, text;
  if (choice < list.length) {
    const g = list[choice];
    const after = g.left - amount;
    if (after >= 0) {
      title = "Yes";
      text = `${g.name} has ${money(g.left)} of ${money(g.budget)}. After it: ${money(after)}.`;
    } else if (totalLeft - amount >= 0) {
      title = "Only by taking from other groups";
      text = `${g.name} has ${money(g.left)}, so ${money(-after)} would come from the rest. `
        + `Everyday money left after it: ${money(totalLeft - amount)} of ${money(totalLeft)}.`;
    } else {
      title = "No";
      text = `It puts the cycle ${money(amount - totalLeft)} over. Everyday money left is ${money(totalLeft)} until payday ${shortDate(data.cycle && data.cycle.next_payday)}.`;
    }
  } else {
    const f = fundList[choice - list.length];
    const payday = data.cycle && data.cycle.next_payday;
    if (f.balance >= amount) {
      title = "Yes";
      text = `${f.name} fund holds ${money(f.balance)}. After it: ${money(f.balance - amount)}. Move ${money(amount)} from savings to current when you pay.`;
    } else {
      const short = amount - Math.max(0, f.balance);
      const paydays = f.per_cycle > 0 ? Math.ceil(short / f.per_cycle) : null;
      title = "Not yet";
      text = `${f.name} fund holds ${money(f.balance)}, ${money(short)} short.`;
      if (paydays && payday) {
        text += ` At ${money(f.per_cycle)} a payday it has enough after the ${shortDate(addMonths(payday, paydays - 1))} payday.`;
      }
      text += " Savings are not spending money: wait for the fund, or pick a smaller buy.";
    }
  }
  if (!isLive(data)) text += "\n\n(Figures as of the last Friday load, live charges not counted.)";
  const answer = new Alert();
  answer.title = title;
  answer.message = text;
  answer.addAction("OK");
  await answer.presentAlert();
}

// ---------------------------------------------------------------- run

async function run() {
  let data = null;
  try {
    data = await loadData();
  } catch (error) {
    if (config.runsInWidget) {
      const widget = new ListWidget();
      widget.backgroundColor = COLORS.bg;
      addText(widget, "Room", { size: 12, color: COLORS.mute, bold: true });
      const node = widget.addText(error.message);
      node.font = Font.systemFont(11);
      node.textColor = COLORS.bad;
      node.lineLimit = 4;
      Script.setWidget(widget);
    } else {
      const a = new Alert();
      a.title = "Room";
      a.message = error.message;
      a.addAction("OK");
      await a.presentAlert();
    }
    return;
  }

  if (config.runsInWidget) {
    const widget = new ListWidget();
    widget.setPadding(14, 14, 12, 14);
    widget.backgroundColor = COLORS.bg;
    const family = config.widgetFamily;
    if (family === "small") buildSmall(widget, data);
    else if (family === "medium") buildMedium(widget, data);
    else buildLarge(widget, data);
    // A tap runs this script in the app, which asks "Can I buy it?".
    widget.url = URLScheme.forRunningScript();
    widget.refreshAfterDate = new Date(Date.now() + 15 * 60 * 1000);
    Script.setWidget(widget);
    return;
  }

  // In the app, from a tap on the widget, or from the Shortcut: straight to
  // the question. Run with ?preview=1 in the URL to see the large widget.
  const preview = args.queryParameters && args.queryParameters.preview;
  if (!preview) {
    await canIBuyIt(data);
  } else {
    const widget = new ListWidget();
    widget.setPadding(14, 14, 12, 14);
    widget.backgroundColor = COLORS.bg;
    buildLarge(widget, data);
    await widget.presentLarge();
  }
}

await run();
Script.complete();
