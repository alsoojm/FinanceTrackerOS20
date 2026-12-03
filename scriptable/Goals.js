// Variables used by Scriptable.
// These must be at the very top of the file. Comments and spacing are ignored.
// icon-color: deep-green; icon-glyph: bullseye;

// Goals: a medium widget for the slow numbers (optional).
//
// Reads the same data as the Budget widget: the Google Sheet's web link
// (saved in the Keychain by Budget.js), with the last good copy as the
// fallback. Shows the emergency fund against its target, three fund
// balances, and the next occasion. This script never writes anything.
// A tap opens DASHBOARD_URL when you set one (any page you keep your
// finance dashboard on). Otherwise a tap opens Scriptable.

const CACHE_FILE = "goals-last-good.json";
const LINK_KEY = "finance_widget_link";   // set by Budget.js, never in this file
const DASHBOARD_URL = "";
// The three funds on the face of the widget, by their names on the Funds tab.
const FUNDS_SHOWN = ["Gifts", "Travel", "Medical"];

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
    return data && data.goals ? data : null;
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
  throw new Error("No goals data yet. Open the Budget script in Scriptable once and paste the widget link.");
}

// ---------------------------------------------------------------- format

function money(value) {
  if (value === null || value === undefined) return "—";
  const negative = value < 0;
  const grouped = Math.round(Math.abs(Number(value))).toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return negative ? `−${grouped}` : grouped;
}

// 69,017 -> "69.0k", 972,083 -> "972k"
function compact(value) {
  if (value === null || value === undefined) return "—";
  const v = Math.abs(value);
  const sign = value < 0 ? "−" : "";
  if (v >= 100000) return `${sign}${Math.round(v / 1000)}k`;
  if (v >= 10000) return `${sign}${(v / 1000).toFixed(1)}k`;
  return `${sign}${money(v)}`;
}

function shortDate(iso) {
  if (!iso) return "—";
  const d = new Date(`${iso}T00:00:00`);
  if (isNaN(d)) return "—";
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun",
                  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${d.getDate()} ${months[d.getMonth()]}`;
}

function addText(parent, text, { size = 12, color = COLORS.ink, bold = false } = {}) {
  const node = parent.addText(text);
  node.font = bold ? Font.boldSystemFont(size) : Font.systemFont(size);
  node.textColor = color;
  node.lineLimit = 1;
  node.minimumScaleFactor = 0.6;
  return node;
}

function bar(parent, fraction, color, width, height = 6) {
  const clamped = Math.max(0, Math.min(1, fraction || 0));
  const ctx = new DrawContext();
  ctx.size = new Size(width, height);
  ctx.opaque = false;
  ctx.respectScreenScale = true;
  ctx.setFillColor(COLORS.rule);
  ctx.fillRect(new Rect(0, 0, width, height));
  ctx.setFillColor(color);
  ctx.fillRect(new Rect(0, 0, width * clamped, height));
  const image = parent.addImage(ctx.getImage());
  image.imageSize = new Size(width, height);
  return image;
}

// ---------------------------------------------------------------- layout

function build(widget, data) {
  const g = data.goals || {};

  const top = widget.addStack();
  addText(top, "GOALS", { size: 9, color: COLORS.mute, bold: true });
  top.addSpacer();
  widget.addSpacer(8);

  // Emergency fund.
  const e = g.emergency || {};
  const pct = e.target ? e.have / e.target : 0;
  const line = widget.addStack();
  addText(line, "Emergency fund", { size: 11, color: COLORS.ink, bold: true });
  line.addSpacer();
  addText(line, `${money(e.have)} of ${money(e.target)}`, { size: 11, color: COLORS.mute });
  widget.addSpacer(4);
  bar(widget, pct, pct >= 1 ? COLORS.good : COLORS.ink, 290, 6);
  widget.addSpacer(2);
  addText(widget, `${Math.round(pct * 100)}% · target ${shortDate(e.by)} ${String(e.by || "").slice(0, 4)}`,
    { size: 9, color: COLORS.mute });

  widget.addSpacer(8);

  // Three funds.
  const funds = (g.funds || []).filter((f) => FUNDS_SHOWN.includes(f.category));
  funds.sort((a, b) => FUNDS_SHOWN.indexOf(a.category) - FUNDS_SHOWN.indexOf(b.category));
  const row = widget.addStack();
  funds.forEach((f, i) => {
    if (i) row.addSpacer();
    const col = row.addStack();
    col.layoutVertically();
    addText(col, money(f.balance), {
      size: 18, bold: true, color: f.balance < 0 ? COLORS.bad : COLORS.good,
    });
    addText(col, f.name.toUpperCase(), { size: 8, color: COLORS.mute });
  });
  const total = (g.funds || []).reduce((sum, f) => sum + (f.balance || 0), 0);
  row.addSpacer();
  const col = row.addStack();
  col.layoutVertically();
  addText(col, money(total), { size: 18, bold: true, color: COLORS.ink });
  addText(col, "ALL FUNDS", { size: 8, color: COLORS.mute });

  widget.addSpacer();

  // Next occasion, and whether the occasions fund covers it.
  const next = (g.occasions || [])[0];
  if (next) {
    const have = next.fund_left_before;
    const short = have !== null && have !== undefined && have < next.amount;
    const when = next.days_away === 0 ? "today" : `in ${next.days_away}d`;
    addText(widget, `Next: ${next.what.split(" (")[0]}, ${shortDate(next.date)} (${when}) · ${money(next.amount)}`,
      { size: 10, color: short ? COLORS.warn : COLORS.mute });
  }
}

// ---------------------------------------------------------------- run

const widget = new ListWidget();
widget.setPadding(14, 14, 12, 14);
widget.backgroundColor = COLORS.bg;
try {
  build(widget, await loadData());
} catch (error) {
  addText(widget, "Goals", { size: 12, color: COLORS.mute, bold: true });
  const node = widget.addText(error.message);
  node.font = Font.systemFont(11);
  node.textColor = COLORS.bad;
  node.lineLimit = 4;
}
if (DASHBOARD_URL) widget.url = DASHBOARD_URL;
widget.refreshAfterDate = new Date(Date.now() + 60 * 60 * 1000);

if (config.runsInWidget) {
  Script.setWidget(widget);
} else {
  await widget.presentMedium();
}
Script.complete();
