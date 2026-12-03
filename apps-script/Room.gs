// Room.gs: room left in each everyday group this pay cycle.
//
// A second file in the same Apps Script project as Code.gs. It shares
// Code.gs's helpers (num, r2, LAYOUT) and is called from buildBudget:
//
//     room: roomTable(book, rolled, charges),
//
// The Weekly Monitor's group rows give each group's budget and what the last
// load of the Transactions tab counted (zero when a new cycle has started and
// nothing is loaded yet). The alert charges since that load are added on top,
// by group, so the figure is live. A day-to-day charge with no group counts
// under Other.

function roomTable(book, rolled, charges) {
  const live = {};
  for (const c of charges || []) {
    if (c.bucket !== "Day to day") continue;
    const key = c.group || "Other";
    live[key] = (live[key] || 0.0) + c.amount;
  }
  const M = LAYOUT.monitor;
  const out = [];
  for (let row = LAYOUT.groupRows[0]; row <= LAYOUT.groupRows[1]; row++) {
    const name = book.cell(M, row, 2);
    if (!name) continue;
    if (String(book.cell(M, row, 7) || "") === "Fund") continue;
    const key = String(name);
    const budget = num(book.cell(M, row, 3));
    const loaded = rolled ? 0.0 : num(book.cell(M, row, 4));
    const spent = loaded + (live[key] || 0.0);
    out.push({ name: key, budget: r2(budget), spent: r2(spent), left: r2(budget - spent) });
  }
  return out;
}
