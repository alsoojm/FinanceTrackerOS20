#!/usr/bin/env python3
"""
build_workbook.py: builds the finance workbook from a config file.

    python3 workbook/build_workbook.py config/my-config.json [out/Finance.xlsx]

It writes two files into the same folder:
  Finance.xlsx  every tab, formula and cell address that apps-script/Code.gs
                reads (its LAYOUT block). Upload it to Google Drive and open
                it as a Google Sheet.
  Code.gs       the script with your settings in its CONFIG block.

Needs openpyxl (pip install openpyxl). Nothing personal is ever written by
this script except what is in your config file.
"""

import json
import sys
from datetime import date, datetime, timedelta
from pathlib import Path

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.datavalidation import DataValidation

# ---------------------------------------------------------------- layout
# Must match LAYOUT in apps-script/Code.gs.
GROUP_ROWS = (26, 48)
BALANCE_ROWS = (85, 136)
BILL_ROWS = (16, 29)
COMMITTED_FIRST, COMMITTED_LAST = 33, 44   # total on the row after
CATEGORY_FIRST = 5
FUND_ROWS = (5, 18)                      # the Total row follows the last fund
OCCASION_ROWS = (22, 80)
CYCLE_ROWS = (27, 60)
TX_FIRST, TX_LAST = 5, 2004
MERCHANT_FIRST = 5
BUCKETS = ["Fixed", "Day to day", "Fund", "Not tracked"]

# ---------------------------------------------------------------- styles
BOLD = Font(bold=True)
TITLE = Font(bold=True, size=14)
MUTED = Font(italic=True, color="666666")
INPUT = PatternFill("solid", fgColor="FFF2CC")      # yellow: yours to type in
HEAD = PatternFill("solid", fgColor="DDE5EE")
WRAP = Alignment(wrap_text=True, vertical="top")


def d(text):
    return datetime.strptime(text, "%Y-%m-%d")


def add_months(day, n):
    y, m = day.year + (day.month - 1 + n) // 12, (day.month - 1 + n) % 12 + 1
    last = (date(y + (m == 12), m % 12 + 1, 1) - timedelta(days=1)).day
    return day.replace(year=y, month=m, day=min(day.day, last))


def header(ws, row, labels, col=2):
    for i, label in enumerate(labels):
        c = ws.cell(row=row, column=col + i, value=label)
        c.font = BOLD
        c.fill = HEAD
        c.alignment = WRAP


def title(ws, text, note=None):
    ws.cell(row=1, column=2, value=text).font = TITLE
    if note:
        c = ws.cell(row=2, column=2, value=note)
        c.font = MUTED


def put(ws, ref, value, fmt=None, yours=False, bold=False):
    c = ws[ref]
    c.value = value
    if fmt:
        c.number_format = fmt
    if yours:
        c.fill = INPUT
    if bold:
        c.font = BOLD
    return c


def widths(ws, spec):
    for col, w in spec.items():
        ws.column_dimensions[col].width = w


def check(cfg):
    names = [c["name"] for c in cfg["categories"]]
    funds = [f["name"] for f in cfg["funds"]]
    for c in cfg["categories"]:
        if c["bucket"] not in BUCKETS:
            sys.exit(f"Category {c['name']!r}: bucket must be one of {BUCKETS}")
    dupes = {n for n in names + funds if (names + funds).count(n) > 1}
    if dupes:
        sys.exit(f"Names used twice (a fund is a category of its own, do not list it twice): {sorted(dupes)}")
    groups = []
    for c in cfg["categories"]:
        if c["bucket"] == "Day to day" and c["group"] not in groups:
            groups.append(c["group"])
    if len(groups) + len(funds) > GROUP_ROWS[1] - GROUP_ROWS[0] + 1:
        sys.exit("Too many everyday groups plus funds for the Weekly Monitor (23 at most).")
    if len(funds) > FUND_ROWS[1] - FUND_ROWS[0]:
        sys.exit(f"At most {FUND_ROWS[1] - FUND_ROWS[0]} funds.")
    if len(cfg.get("bills", [])) > BILL_ROWS[1] - BILL_ROWS[0] + 1:
        sys.exit("Too many bills (14 at most).")
    for b in cfg.get("bills", []):
        if b.get("category") and b["category"] not in names:
            sys.exit(f"Bill {b['name']!r}: category {b['category']!r} is not in categories.")
    for m in cfg.get("merchants", []):
        if m["category"] not in names + funds:
            sys.exit(f"Merchant rule {m['pattern']!r}: category {m['category']!r} is not a category or fund.")
    if cfg.get("occasions_fund") and cfg["occasions_fund"] not in funds:
        sys.exit("occasions_fund must be one of the funds.")
    return groups


# ---------------------------------------------------------------- tabs

def start_here(wb, cfg):
    ws = wb.active
    ws.title = "Start Here"
    title(ws, "Your finance workbook")
    lines = [
        "Yellow cells are yours to type in. Every other cell is a formula: leave it alone.",
        "",
        "Each week (or ask Claude to do it):",
        "  1. Add the week's charges to Transactions: date, source, description, category, amount (money out is negative).",
        "     The Alerts ledger tab lists the card charges the script saw, already categorised.",
        "  2. Set Weekly Monitor C5 to the last day those charges cover.",
        "  3. Type the balances on the Weekly Monitor balance log (row 85 down).",
        "",
        "On payday: put the salary on the Payday tab (its row in the cycle table) and follow the checklist there.",
        "",
        "Tabs:",
        "  Weekly Monitor: this cycle against its budget, group by group, plus the weekly balance log.",
        "  Payday: the pay cycles and the payday checklist (what goes to savings).",
        "  Categories: every category, its bucket (Fixed, Day to day, Fund, Not tracked), its group and its monthly budget.",
        "  Funds: money set aside each payday for costs that come in lumps, with an occasions calendar.",
        "  Goals: free cash and the emergency fund.",
        "  Settings: salary, emergency money, regular bills and charges you have agreed to but not paid yet.",
        "  Transactions: every charge, loaded weekly.",
        "  Merchants: rules that name a category from the merchant in an alert.",
        "",
        "The script adds four tabs of its own the first time it runs: Alert log, Phone tags, Alerts ledger, Widget cache.",
        "Never edit those four by hand.",
    ]
    for i, line in enumerate(lines):
        ws.cell(row=3 + i, column=2, value=line)
    widths(ws, {"A": 2, "B": 120})


def categories(wb, cfg):
    ws = wb.create_sheet("Categories")
    title(ws, "Categories and the monthly budget",
          "Bucket decides how a charge counts: Fixed (bills), Day to day (the everyday budget), "
          "Fund (paid from money set aside), Not tracked (transfers, salary).")
    header(ws, 4, ["Category", "Bucket", "Group", "Monthly budget", "Phone tag", "Notes"], col=1)
    rows = list(cfg["categories"])
    for f in cfg["funds"]:
        rows.append({"name": f["name"], "bucket": "Fund", "group": f["name"],
                     "monthly": f.get("monthly", 0), "tag": f.get("tag", f"{f['name']} (fund)")})
    for i, c in enumerate(rows):
        r = CATEGORY_FIRST + i
        ws.cell(row=r, column=1, value=c["name"]).fill = INPUT
        ws.cell(row=r, column=2, value=c["bucket"]).fill = INPUT
        ws.cell(row=r, column=3, value=c["group"]).fill = INPUT
        m = ws.cell(row=r, column=4, value=float(c.get("monthly", 0)))
        m.fill = INPUT
        m.number_format = "#,##0.00"
        ws.cell(row=r, column=5, value=c.get("tag") or None).fill = INPUT
        if c.get("note"):
            ws.cell(row=r, column=6, value=c["note"])
    dv = DataValidation(type="list", formula1='"' + ",".join(BUCKETS) + '"', allow_blank=True)
    ws.add_data_validation(dv)
    dv.add(f"B{CATEGORY_FIRST}:B200")

    totals = [
        ("Fixed bills a month", '=SUMIFS($D:$D,$B:$B,"Fixed")'),
        ("Everyday budget a month", '=SUMIFS($D:$D,$B:$B,"Day to day")'),
        ("Funds a month", '=SUMIFS($D:$D,$B:$B,"Fund")'),
        ("Core monthly cost (fixed + everyday)", "=H5+H6"),
        ("Planned surplus (salary less all of the above and emergency saving)",
         "=Settings!$C$5-H5-H6-H7-Settings!$C$10"),
    ]
    header(ws, 4, ["", "Totals"], col=7)
    for i, (label, formula) in enumerate(totals):
        ws.cell(row=5 + i, column=7, value=label).alignment = WRAP
        c = ws.cell(row=5 + i, column=8, value=formula)
        c.number_format = "#,##0.00"
        c.font = BOLD
    ws.freeze_panes = "A5"
    widths(ws, {"A": 28, "B": 14, "C": 18, "D": 15, "E": 22, "F": 30, "G": 34, "H": 14})
    return rows


def settings(wb, cfg):
    ws = wb.create_sheet("Settings")
    title(ws, "Settings", "Yellow cells are yours.")
    cur = cfg["currency"]
    em = cfg["emergency"]
    pt = cfg.get("payday_transfer") or {}
    loan = sum(b["amount"] for b in cfg.get("bills", []) if b.get("taken_on_payday"))
    rows = [
        (5, f"Planning salary, after deductions ({cur})", cfg["planning_salary"],
         "The salary you plan with. When more lands, the extra goes to the emergency fund."),
        (6, "Annual bonus, if any", cfg.get("annual_bonus", 0), "Information only."),
        (8, pt.get("label") or "Payday transfer", pt.get("amount", 0),
         "Moved to another account on payday (for example a child's account). Also list it as a Fixed category."),
        (10, "Emergency saving each payday", em["per_cycle"], "Goes to savings and raises the floor below."),
        (11, "Emergency money inside savings (the no-touch floor)", em.get("already_saved", 0),
         "Raise it by the emergency saving each payday, once the transfer has landed."),
        (12, "Loan taken by the bank the moment the salary lands", loan,
         "So the widget does not count it twice. 0 if none."),
        (13, "Emergency fund target, in months of core cost", em.get("target_months", 3), ""),
        (14, "Emergency money held elsewhere (cash, another account)", em.get("cash_held_elsewhere", 0), ""),
    ]
    for r, label, value, note in rows:
        ws.cell(row=r, column=2, value=label)
        put(ws, f"C{r}", float(value), "#,##0.00", yours=True)
        if note:
            ws.cell(row=r, column=4, value=note).font = MUTED

    header(ws, BILL_ROWS[0] - 1, ["Regular bill", "Amount", "Day of month", "Taken on payday? (Y)", "Category"])
    bills = cfg.get("bills", [])
    for i in range(BILL_ROWS[1] - BILL_ROWS[0] + 1):
        r = BILL_ROWS[0] + i
        b = bills[i] if i < len(bills) else {}
        for col, key in [(2, "name"), (3, "amount"), (4, "day"), (5, "taken_on_payday"), (6, "category")]:
            v = b.get(key)
            if key == "taken_on_payday":
                v = "Y" if v else None
            c = ws.cell(row=r, column=col, value=v)
            c.fill = INPUT
            if key == "amount":
                c.number_format = "#,##0.00"

    header(ws, COMMITTED_FIRST - 1, ["Agreed, not yet charged", "Amount", "Expected", "Notes",
                                     "Paid from (Savings or blank)", "Until (instalments)"])
    for r in range(COMMITTED_FIRST, COMMITTED_LAST + 1):
        for col in range(2, 8):
            c = ws.cell(row=r, column=col)
            c.fill = INPUT
            if col == 3:
                c.number_format = "#,##0.00"
            if col in (4, 7):
                c.number_format = "yyyy-mm-dd"
    t = COMMITTED_LAST + 1
    ws.cell(row=t, column=2, value="Total committed").font = BOLD
    put(ws, f"C{t}", f"=SUM(C{COMMITTED_FIRST}:C{COMMITTED_LAST})", "#,##0.00", bold=True)
    ws.cell(row=t, column=5, value="Fill from the top. Zero a row once its charge is on Transactions.").font = MUTED
    widths(ws, {"A": 2, "B": 52, "C": 14, "D": 16, "E": 22, "F": 22, "G": 16})


def payday(wb, cfg):
    ws = wb.create_sheet("Payday")
    title(ws, "Payday: the pay cycle and the payday checklist",
          "A budget month runs from one salary to the next. Fill each salary into the cycle table when it lands.")
    M = "'Weekly Monitor'!$C$5"
    rng = f"$B${CYCLE_ROWS[0]}:$B${CYCLE_ROWS[1]}"
    def col(c):
        return f"${c}${CYCLE_ROWS[0]}:${c}${CYCLE_ROWS[1]}"
    rows = [
        (3, "Cycle start (the payday)", f"=LOOKUP({M},{rng})", "yyyy-mm-dd"),
        (4, "Cycle end", f"=LOOKUP({M},{rng},{col('E')})", "yyyy-mm-dd"),
        (5, "Days in the cycle", "=C4-C3+1", "0"),
        (6, "Day of the cycle", f"={M}-C3+1", "0"),
        (7, "Budget month", f"=LOOKUP({M},{rng},{col('D')})", None),
        (8, "Salary received", f"=LOOKUP({M},{rng},{col('C')})", "#,##0.00"),
        (9, "Everyday top-up this cycle", f"=N(LOOKUP({M},{rng},{col('J')}))", "#,##0.00"),
        (11, "Salary (received, or the planning figure until it lands)", "=IF(N(C8)>0,C8,Settings!$C$5)", "#,##0.00"),
        (12, "Less fixed bills", "=Categories!$H$5", "#,##0.00"),
        (13, "Less the everyday budget (with any top-up)", "=Categories!$H$6+$C$9", "#,##0.00"),
        (14, "Not for spending this cycle", "=C11-C12-C13", "#,##0.00"),
        (15, "   of which the funds",
         f"=SUMPRODUCT((Funds!$D${FUND_ROWS[0]}:$D${FUND_ROWS[1]}<>\"\")*(Funds!$D${FUND_ROWS[0]}:$D${FUND_ROWS[1]}<=$C$3)"
         f"*Funds!$C${FUND_ROWS[0]}:$C${FUND_ROWS[1]})", "#,##0.00"),
        (16, "   of which emergency money (raise the floor on Settings by this)",
         "=Settings!$C$10+MAX(0,C11-Settings!$C$5)", "#,##0.00"),
        (17, "   of which surplus", "=C14-C15-C16", "#,##0.00"),
        (18, "One-time adjustment for this cycle", f"=N(LOOKUP({M},{rng},{col('H')}))", "#,##0.00"),
        (19, "1. MOVE TO SAVINGS", "=C14+C18", "#,##0.00"),
        (20, "2. " + ((cfg.get("payday_transfer") or {}).get("label") or "Payday transfer"), "=Settings!$C$8", "#,##0.00"),
        (21, "3. PAY THE CREDIT CARD TO ZERO", None, None),
    ]
    for r, label, formula, fmt in rows:
        ws.cell(row=r, column=2, value=label).font = BOLD if label[:2] in ("1.", "2.", "3.") else Font()
        if formula:
            put(ws, f"C{r}", formula, fmt)
    ws.cell(row=10, column=2, value="PAYDAY CHECKLIST for this cycle. Do these the day the salary lands.").font = BOLD

    header(ws, CYCLE_ROWS[0] - 1, ["Payday", "Salary received", "Budget month", "Cycle ends", "Days",
                                   "Status", "Adjustment to the savings transfer", "Note", "Everyday top-up"])
    first = d(cfg["last_payday"]).date()
    n = CYCLE_ROWS[1] - CYCLE_ROWS[0] + 1
    for i in range(n):
        r = CYCLE_ROWS[0] + i
        pay = first
        if i:
            month = add_months(first.replace(day=1), i)
            last_day = (add_months(month, 1) - timedelta(days=1)).day
            pay = month.replace(day=min(cfg["salary_day"], last_day))
        label_day = pay + timedelta(days=15)
        put(ws, f"B{r}", datetime(pay.year, pay.month, pay.day), "yyyy-mm-dd", yours=True)
        put(ws, f"C{r}", None, "#,##0.00", yours=True)
        ws.cell(row=r, column=4, value=label_day.strftime("%B %Y"))
        put(ws, f"E{r}", f"=B{r + 1}-1" if i < n - 1 else f"=B{r}+30", "yyyy-mm-dd")
        put(ws, f"F{r}", f"=E{r}-B{r}+1", "0")
        ws.cell(row=r, column=7, value="expected")
        put(ws, f"H{r}", None, "#,##0.00", yours=True)
        put(ws, f"J{r}", None, "#,##0.00", yours=True)
    widths(ws, {"A": 2, "B": 58, "C": 16, "D": 18, "E": 13, "F": 7, "G": 11, "H": 18, "I": 30, "J": 14})


def funds(wb, cfg):
    ws = wb.create_sheet("Funds")
    title(ws, "Funds: money set aside each payday for costs that come in lumps",
          "The money sits in savings. A fund's charges are paid from it, so they never count against the everyday budget.")
    header(ws, 4, ["Fund", "Per month", "Started (first payday)", "Opening balance", "Paydays since start",
                   "Set aside", "Spent since start", "Spent this cycle", "Balance"])
    M = "'Weekly Monitor'!$C$5"
    T = f"Transactions!$K${TX_FIRST}:$K${TX_LAST}"
    TD = f"Transactions!$D${TX_FIRST}:$D${TX_LAST}"
    TA = f"Transactions!$A${TX_FIRST}:$A${TX_LAST}"
    nxt = add_months(d(cfg["last_payday"]).date(), 1)
    for i, f in enumerate(cfg["funds"]):
        r = FUND_ROWS[0] + i
        ws.cell(row=r, column=2, value=f["name"])
        put(ws, f"C{r}", f"=IFERROR(INDEX(Categories!$D:$D,MATCH($B{r},Categories!$A:$A,0)),0)", "#,##0.00")
        start = d(f["started"]) if f.get("started") else datetime(nxt.year, nxt.month, nxt.day)
        put(ws, f"D{r}", start, "yyyy-mm-dd", yours=True)
        put(ws, f"E{r}", float(f.get("opening", 0)), "#,##0.00", yours=True)
        put(ws, f"F{r}", f'=COUNTIFS(Payday!$B${CYCLE_ROWS[0]}:$B${CYCLE_ROWS[1]},">="&$D{r},'
                         f'Payday!$B${CYCLE_ROWS[0]}:$B${CYCLE_ROWS[1]},"<="&{M})', "0")
        put(ws, f"G{r}", f"=C{r}*F{r}", "#,##0.00")
        put(ws, f"H{r}", f'=SUMIFS({T},{TD},$B{r},{TA},">="&$D{r},{TA},"<="&{M})', "#,##0.00")
        put(ws, f"I{r}", f'=SUMIFS({T},{TD},$B{r},{TA},">="&Payday!$C$3,{TA},"<="&{M})', "#,##0.00")
        put(ws, f"J{r}", f"=E{r}+G{r}-H{r}", "#,##0.00")
    t = FUND_ROWS[0] + len(cfg["funds"])
    ws.cell(row=t, column=2, value="Total").font = BOLD
    last = t - 1
    for c in "CEGHIJ":
        put(ws, f"{c}{t}", f"=SUM({c}{FUND_ROWS[0]}:{c}{last})", "#,##0.00", bold=True)

    ws.cell(row=OCCASION_ROWS[0] - 2, column=2,
            value=f"OCCASIONS CALENDAR, paid from the {cfg.get('occasions_fund') or 'Gifts'} fund").font = BOLD
    header(ws, OCCASION_ROWS[0] - 1, ["Date", "Occasion", "Planned", "Notes"])
    occ = sorted(cfg.get("occasions", []), key=lambda o: o["date"])
    for i in range(OCCASION_ROWS[1] - OCCASION_ROWS[0] + 1):
        r = OCCASION_ROWS[0] + i
        o = occ[i] if i < len(occ) else {}
        put(ws, f"B{r}", d(o["date"]) if o else None, "yyyy-mm-dd", yours=True)
        put(ws, f"C{r}", o.get("what"), yours=True)
        put(ws, f"D{r}", float(o["amount"]) if o else None, "#,##0.00", yours=True)
        put(ws, f"E{r}", o.get("note"), yours=True)
    widths(ws, {"A": 2, "B": 26, "C": 30, "D": 14, "E": 14, "F": 10, "G": 12, "H": 14, "I": 14, "J": 13})


def goals(wb, cfg):
    ws = wb.create_sheet("Goals")
    title(ws, "Goals", "Two measures the widgets show. The monthly review updates them.")
    header(ws, 4, ["Goal", "Target", "Where you are now", "Gap", "By when", "Per month needed"])
    fc, em = cfg["free_cash"], cfg["emergency"]
    ws.cell(row=5, column=2, value="Free cash the day before payday goes up every cycle")
    put(ws, "C5", float(fc["target"]), "#,##0", yours=True)
    put(ws, "D5", f"=IFERROR(LOOKUP(1E+308,$F$33:$F$120),0)", "#,##0")
    put(ws, "E5", "=MAX(0,C5-D5)", "#,##0")
    put(ws, "F5", d(fc["target_date"]), "yyyy-mm-dd", yours=True)
    put(ws, "G5", '=IFERROR(E5/MAX(1,DATEDIF(TODAY(),F5,"m")),"")', "#,##0")
    ws.cell(row=6, column=2, value="Emergency fund (months of core cost)")
    put(ws, "C6", "=Categories!$H$8*Settings!$C$13", "#,##0")
    put(ws, "D6", "=Settings!$C$11+Settings!$C$14", "#,##0")
    put(ws, "E6", "=MAX(0,C6-D6)", "#,##0")
    put(ws, "F6", d(em["target_date"]), "yyyy-mm-dd", yours=True)
    put(ws, "G6", "=Settings!$C$10", "#,##0")

    ws.cell(row=31, column=2, value="FREE CASH LOG: one row per cycle, the day before payday").font = BOLD
    header(ws, 32, ["Date", "Current account", "Savings", "Card owed", "Free cash"])
    for r in range(33, 121):
        put(ws, f"B{r}", None, "yyyy-mm-dd", yours=True)
        for c in "CDE":
            put(ws, f"{c}{r}", None, "#,##0.00", yours=True)
        put(ws, f"F{r}", f'=IF(B{r}="","",C{r}+D{r}-E{r})', "#,##0.00")
    widths(ws, {"A": 2, "B": 50, "C": 14, "D": 18, "E": 12, "F": 13, "G": 16})


def monitor(wb, cfg, groups):
    ws = wb.create_sheet("Weekly Monitor", 1)
    title(ws, "Weekly Monitor", "Fed by the Transactions tab. The only cell anyone types is C5, plus the balance log.")
    T = f"Transactions!$K${TX_FIRST}:$K${TX_LAST}"
    TJ = f"Transactions!$J${TX_FIRST}:$J${TX_LAST}"
    TA = f"Transactions!$A${TX_FIRST}:$A${TX_LAST}"
    TD = f"Transactions!$D${TX_FIRST}:$D${TX_LAST}"
    TM = f"Transactions!$M${TX_FIRST}:$M${TX_LAST}"
    cyc = f'{TA},">="&Payday!$C$3,{TA},"<="&$C$5'
    week = f'{TA},">"&$C$5-7,{TA},"<="&$C$5'
    ws.cell(row=5, column=2, value="Transactions loaded up to").font = BOLD
    put(ws, "C5", d(cfg["last_payday"]), "yyyy-mm-dd", yours=True)
    ws.cell(row=5, column=5, value="The last day the Transactions tab covers.").font = MUTED
    ws.cell(row=7, column=2, value="THIS PAY CYCLE: everyday money, payday to the date above").font = BOLD
    rows = [
        (8, "Everyday budget for the cycle", "=Categories!$H$6+Payday!$C$9"),
        (9, "Spent so far", f'=SUMIFS({T},{TJ},"Day to day",{cyc})'),
        (10, "Where you should be by now", "=C8*Payday!$C$6/Payday!$C$5"),
        (11, "Pace (under 100% is good)", '=IFERROR(C9/C10,"")'),
        (12, "Projected at this pace", '=IFERROR(C9/Payday!$C$6*Payday!$C$5,"")'),
        (13, "Over / (under) the cycle's budget", '=IFERROR(C12-C8,"")'),
        (14, "Daily allowance", "=C8/Payday!$C$5"),
        (15, "Fixed bills paid so far", f'=SUMIFS({T},{TJ},"Fixed",{cyc})'),
        (16, "Everything spent this cycle", f'=C9+C15+SUMIFS({T},{TJ},"Fund",{cyc})'),
        (17, "Unmapped transactions (should be 0)", f'=COUNTIF({TJ},"UNMAPPED")'),
        (18, "Saved so far this cycle", "=C10-C9"),
        (20, "Spent in the seven days to the date above", f'=SUMIFS({T},{TJ},"Day to day",{week})'),
        (21, "A week's share of the budget", "=C8/Payday!$C$5*7"),
        (22, "Over / (under) for the week", "=C20-C21"),
    ]
    for r, label, formula in rows:
        ws.cell(row=r, column=2, value=label)
        put(ws, f"C{r}", formula, "0%" if r == 11 else ("0" if r == 17 else "#,##0.00"))
    ws.cell(row=19, column=2, value="THE LAST SEVEN DAYS").font = BOLD

    ws.cell(row=24, column=2, value="EVERY GROUP AGAINST ITS BUDGET (everyday groups, then the funds)").font = BOLD
    header(ws, 25, ["Group", "Cycle budget", "Spent this cycle", "% used", "Last 7 days", "Status"])
    r = GROUP_ROWS[0]
    for g in groups:
        ws.cell(row=r, column=2, value=g)
        put(ws, f"C{r}", f'=SUMIFS(Categories!$D:$D,Categories!$C:$C,$B{r},Categories!$B:$B,"Day to day")', "#,##0.00")
        put(ws, f"D{r}", f'=SUMIFS({T},{TM},$B{r},{TJ},"Day to day",{cyc})', "#,##0.00")
        put(ws, f"E{r}", f'=IFERROR($D{r}/$C{r},"")', "0%")
        put(ws, f"F{r}", f'=SUMIFS({T},{TM},$B{r},{TJ},"Day to day",{week})', "#,##0.00")
        put(ws, f"G{r}", f'=IF($C{r}=0,"",IF($D{r}>$C{r},"OVER",IF($D{r}>$C{r}*Payday!$C$6/Payday!$C$5*1.15,"Ahead of pace","OK")))')
        r += 1
    for f in cfg["funds"]:
        ws.cell(row=r, column=2, value=f["name"])
        put(ws, f"C{r}", f"=IFERROR(INDEX(Categories!$D:$D,MATCH($B{r},Categories!$A:$A,0)),0)", "#,##0.00")
        put(ws, f"D{r}", f'=SUMIFS({T},{TD},$B{r},{cyc})', "#,##0.00")
        put(ws, f"E{r}", f'=IFERROR($D{r}/$C{r},"")', "0%")
        put(ws, f"F{r}", f'=SUMIFS({T},{TD},$B{r},{week})', "#,##0.00")
        ws.cell(row=r, column=7, value="Fund")
        r += 1
    ws.cell(row=GROUP_ROWS[1] + 1, column=2, value="Everyday total (funds excluded)").font = BOLD
    put(ws, f"C{GROUP_ROWS[1] + 1}", "=$C$8", "#,##0.00", bold=True)
    put(ws, f"D{GROUP_ROWS[1] + 1}", "=$C$9", "#,##0.00", bold=True)

    extra = (cfg.get("extra_balance_columns") or [])[:5]
    ws.cell(row=BALANCE_ROWS[0] - 2, column=2, value="BALANCE LOG: type the balances once a week").font = BOLD
    header(ws, BALANCE_ROWS[0] - 1, ["Date", "Current account", "Savings", "Card owed",
                                     "Everyday spent this cycle"] + extra)
    start = d(cfg["last_payday"])
    for i in range(BALANCE_ROWS[1] - BALANCE_ROWS[0] + 1):
        r = BALANCE_ROWS[0] + i
        put(ws, f"B{r}", start + timedelta(days=7 * i), "yyyy-mm-dd")
        for c in "CDE":
            put(ws, f"{c}{r}", None, "#,##0.00", yours=True)
        put(ws, f"F{r}", f'=IF($B{r}>$C$5,"",SUMIFS({T},{TJ},"Day to day",{TA},">="&LOOKUP($B{r},'
                         f'Payday!$B${CYCLE_ROWS[0]}:$B${CYCLE_ROWS[1]}),{TA},"<="&$B{r}))', "#,##0.00")
        for j in range(len(extra)):
            put(ws, f"{get_column_letter(7 + j)}{r}", None, "#,##0.00", yours=True)
    ws.freeze_panes = "A6"
    widths(ws, {"A": 2, "B": 44, "C": 15, "D": 16, "E": 13, "F": 16, "G": 14, "H": 14, "I": 14})


def transactions(wb, cfg):
    ws = wb.create_sheet("Transactions")
    title(ws, "Transactions", "One row per charge or transfer. Money out is negative. Columns I to M are formulas.")
    header(ws, 4, ["Date", "Source", "Description", "Category", "Type", f"Amount ({cfg['currency']})",
                   "FX currency", "FX amount", "Month", "Bucket", "Spent", "One-off? (Y)", "Group"], col=1)
    for r in range(TX_FIRST, TX_LAST + 1):
        ws.cell(row=r, column=1).number_format = "yyyy-mm-dd"
        ws.cell(row=r, column=6).number_format = "#,##0.00"
        ws.cell(row=r, column=9, value=f'=IF($A{r}="","",TEXT($A{r},"YYYY-MM"))')
        ws.cell(row=r, column=10,
                value=f'=IF($D{r}="","",IFERROR(INDEX(Categories!$B:$B,MATCH($D{r},Categories!$A:$A,0)),"UNMAPPED"))')
        c = ws.cell(row=r, column=11, value=f'=IF($F{r}="","",MAX(0,-$F{r}))')
        c.number_format = "#,##0.00"
        ws.cell(row=r, column=13,
                value=f'=IF($D{r}="","",IFERROR(INDEX(Categories!$C:$C,MATCH($D{r},Categories!$A:$A,0)),""))')
    dv = DataValidation(type="list", formula1=f"=Categories!$A${CATEGORY_FIRST}:$A$200", allow_blank=True)
    ws.add_data_validation(dv)
    dv.add(f"D{TX_FIRST}:D{TX_LAST}")
    ws.freeze_panes = "A5"
    widths(ws, {"A": 12, "B": 10, "C": 44, "D": 24, "E": 12, "F": 14, "G": 9, "H": 11,
                "I": 9, "J": 12, "K": 12, "L": 10, "M": 16})


def merchants(wb, cfg):
    ws = wb.create_sheet("Merchants")
    title(ws, "Merchant rules",
          "A pattern matches when it appears in the merchant name (capitals and punctuation ignored). "
          "The longest match wins. Ask? = Y means the category is only a guess and the phone asks you.")
    header(ws, 4, ["Pattern", "Category", "Ask? (Y)", "Note"], col=1)
    for i, m in enumerate(cfg.get("merchants", [])):
        r = MERCHANT_FIRST + i
        ws.cell(row=r, column=1, value=m["pattern"].upper())
        ws.cell(row=r, column=2, value=m["category"])
        ws.cell(row=r, column=3, value="Y" if m.get("ask") else None)
        ws.cell(row=r, column=4, value=m.get("note"))
    dv = DataValidation(type="list", formula1=f"=Categories!$A${CATEGORY_FIRST}:$A$200", allow_blank=True)
    ws.add_data_validation(dv)
    dv.add(f"B{MERCHANT_FIRST}:B500")
    ws.freeze_panes = "A5"
    widths(ws, {"A": 28, "B": 26, "C": 9, "D": 40})


# ---------------------------------------------------------------- the script

DEFAULT_ACCOUNTS = {
    "current": {"words": ["CURRENT", "CHECKING", "DEBIT"], "endings": []},
    "savings": {"words": ["SAVING"], "endings": []},
    "card": {"words": ["CARD", "CREDIT", "VISA", "MASTERCARD", "AMEX"], "endings": []},
}


def script_config(cfg):
    """The CONFIG block for Code.gs, from the config file."""
    pt = cfg.get("payday_transfer") or {}
    accounts = json.loads(json.dumps(DEFAULT_ACCOUNTS))
    for kind, rule in (cfg.get("accounts") or {}).items():
        accounts.setdefault(kind, {"words": [], "endings": []}).update(rule)
    for rule in accounts.values():
        for e in rule.get("endings", []):
            if len(str(e)) > 4:
                sys.exit("Account endings: use the last 3 or 4 digits only, never a full account number.")
    conf = {
        "currency": cfg["currency"],
        "fx": cfg.get("fx", {}),
        "fxTolerance": 0.08,
        "timeZone": cfg["time_zone"],
        "cardLimit": cfg.get("card_limit", 0),
        "salaryDay": cfg["salary_day"],
        "lowCurrentAccount": cfg.get("low_current_account", 500),
        "countCardCreditAsSpendable": False,
        "subjectMarker": cfg.get("subject_marker", "Bank alert"),
        "accounts": accounts,
        "paydayTransferLabel": pt.get("label", "") if pt.get("amount") else "",
        "occasionsFund": cfg.get("occasions_fund", ""),
        "fundLabels": cfg.get("fund_labels", {}),
        "alertOccasionDays": 21,
        "alertBillDays": 2,
    }
    return ("// Written by workbook/build_workbook.py from your config file. Change it there and\n"
            "// rebuild, or edit the values here. Never put a full account number in it.\n"
            "const CONFIG = " + json.dumps(conf, indent=2, ensure_ascii=False) + ";\n")


def write_script(cfg, folder):
    """Code.gs with your CONFIG filled in, next to the workbook."""
    src = (Path(__file__).resolve().parent.parent / "apps-script" / "Code.gs").read_text()
    start = src.index("const CONFIG = {")
    end = src.index("};\n", start) + 3
    out = src[:start] + script_config(cfg) + src[end:]
    target = Path(folder) / "Code.gs"
    target.write_text(out)
    return target


def build(cfg, out):
    groups = check(cfg)
    wb = Workbook()
    start_here(wb, cfg)
    payday(wb, cfg)
    categories(wb, cfg)
    funds(wb, cfg)
    goals(wb, cfg)
    settings(wb, cfg)
    transactions(wb, cfg)
    merchants(wb, cfg)
    monitor(wb, cfg, groups)
    wb.save(out)
    return out


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    cfg = json.loads(Path(sys.argv[1]).read_text())
    out = Path(sys.argv[2]) if len(sys.argv) > 2 else Path("Finance.xlsx")
    out.parent.mkdir(parents=True, exist_ok=True)
    build(cfg, out)
    script = write_script(cfg, out.parent)
    totals = {}
    for c in cfg["categories"]:
        totals[c["bucket"]] = totals.get(c["bucket"], 0) + c.get("monthly", 0)
    funds_total = sum(f.get("monthly", 0) for f in cfg["funds"])
    surplus = (cfg["planning_salary"] - totals.get("Fixed", 0) - totals.get("Day to day", 0)
               - funds_total - cfg["emergency"]["per_cycle"])
    print(f"Fixed {totals.get('Fixed', 0):,.0f} + everyday {totals.get('Day to day', 0):,.0f} + funds "
          f"{funds_total:,.0f} + emergency {cfg['emergency']['per_cycle']:,.0f} against salary "
          f"{cfg['planning_salary']:,.0f}: surplus {surplus:,.0f} a month.")
    if surplus < 0:
        print("WARNING: the plan spends more than the salary. Trim the budget before you rely on it.")
    print(f"Wrote {out}")
    print(f"Wrote {script} (Code.gs with your settings: paste it into Apps Script with Room.gs and appsscript.json)")


if __name__ == "__main__":
    main()
