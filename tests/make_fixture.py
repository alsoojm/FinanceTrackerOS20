#!/usr/bin/env python3
"""
make_fixture.py: builds the example workbook, fills in a small test scenario,
lets LibreOffice calculate every formula, and saves the values the script
reads to tests/fixtures/workbook-values.json.

    python3 tests/make_fixture.py

Needs openpyxl and LibreOffice (soffice). Run it after changing
workbook/build_workbook.py, then run the tests with: node tests/run.js
"""

import json
import shutil
import subprocess
import sys
import tempfile
from datetime import date, datetime
from pathlib import Path

import openpyxl

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path.insert(0, str(ROOT / "workbook"))
import build_workbook  # noqa: E402

SHEETS = ["Weekly Monitor", "Payday", "Categories", "Funds", "Goals", "Settings",
          "Transactions", "Merchants"]

# The scenario: a household paid on 25 Nov 2026, transactions loaded to 30 Nov.
TRANSACTIONS = [
    ("2026-11-25", "Account", "Salary", "Salary", "Credit", 5600.00, None),
    ("2026-11-26", "Card", "WHOLE FOODS MARKET", "Groceries", "Purchase", -120.40, None),
    ("2026-11-27", "Card", "CHIPOTLE", "Restaurants & cafes", "Purchase", -38.20, None),
    ("2026-11-28", "Card", "AMAZON MKTPLACE", "Online shopping", "Purchase", -64.99, None),
    ("2026-11-28", "Card", "AIRBNB", "Travel", "Purchase", -300.00, None),
    ("2026-11-29", "Card", "TV wall mount", "Online shopping", "Purchase", -210.00, "Y"),
]


def scenario(path):
    wb = openpyxl.load_workbook(path)
    tx = wb["Transactions"]
    for i, (when, source, what, cat, kind, amount, oneoff) in enumerate(TRANSACTIONS):
        r = 5 + i
        tx.cell(row=r, column=1, value=datetime.strptime(when, "%Y-%m-%d"))
        tx.cell(row=r, column=2, value=source)
        tx.cell(row=r, column=3, value=what)
        tx.cell(row=r, column=4, value=cat)
        tx.cell(row=r, column=5, value=kind)
        tx.cell(row=r, column=6, value=amount)
        tx.cell(row=r, column=12, value=oneoff)
    wm = wb["Weekly Monitor"]
    wm["C5"] = datetime(2026, 11, 30)
    wm["C85"], wm["D85"], wm["E85"] = 3200.0, 6400.0, 150.0
    funds = wb["Funds"]
    funds["D5"], funds["E5"] = datetime(2026, 11, 25), 500.0          # Travel
    st = wb["Settings"]
    st["B33"], st["C33"], st["D33"] = "Concert tickets", 180.0, datetime(2026, 12, 10)
    wb["Payday"]["C27"] = 5600.0
    wb.save(path)


def value(v):
    if isinstance(v, datetime):
        return {"$date": v.strftime("%Y-%m-%d")}
    if isinstance(v, date):
        return {"$date": v.isoformat()}
    return v


def main():
    cfg = json.loads((ROOT / "config" / "example-config.json").read_text())
    with tempfile.TemporaryDirectory() as tmp:
        raw = Path(tmp) / "scenario.xlsx"
        build_workbook.build(cfg, raw)
        scenario(raw)
        out = Path(tmp) / "calc"
        soffice = shutil.which("soffice") or shutil.which("libreoffice")
        if not soffice:
            sys.exit("LibreOffice (soffice) is needed to calculate the formulas.")
        subprocess.run([soffice, "--headless", "--calc", "--convert-to", "xlsx", "--outdir", str(out), str(raw)],
                       check=True, capture_output=True, timeout=180)
        wb = openpyxl.load_workbook(out / raw.name, data_only=True)
        grids = {}
        for name in SHEETS:
            ws = wb[name]
            rows = []
            for r in ws.iter_rows(min_row=1, max_row=min(ws.max_row, 140), values_only=True):
                rows.append([value(v) for v in r])
            while rows and all(v is None or v == "" for v in rows[-1]):
                rows.pop()
            grids[name] = rows
    errors = [(n, i, v) for n, g in grids.items() for i, row in enumerate(g)
              for v in row if isinstance(v, str) and v.startswith("#") and v[1:4].isupper()]
    if errors:
        sys.exit(f"Formula errors: {errors[:5]}")
    target = HERE / "fixtures" / "workbook-values.json"
    target.write_text(json.dumps(grids, separators=(",", ":")))
    print(f"Wrote {target}")


if __name__ == "__main__":
    main()
