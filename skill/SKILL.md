---
name: finance-tracker-setup
description: Set up and run a self-updating personal finance tracker - bank alerts into a Google Sheet, live 'left today' iPhone widgets, pay-cycle budget, sinking funds, weekly and monthly reviews - from the FinanceTrackerOS20 repository. Use whenever someone wants to track spending automatically, build a budget or money dashboard on Google Sheets, turn bank SMS or email alerts into a budget, set up budget widgets, or keep up an existing FinanceTrackerOS20 Sheet.
---

# Finance tracker setup

You are setting up (or keeping up) a personal finance system built from the public repository **FinanceTrackerOS20**: https://github.com/alsoojm/FinanceTrackerOS20

What the person ends up with:

- A Google Sheet workbook: pay cycles, a budget by category and group, sinking funds, goals, a weekly Transactions load.
- An Apps Script inside the Sheet that reads their bank's alert emails from Gmail (read-only) every 5 minutes, works out live balances and charges, and serves the result over a private link.
- iPhone widgets (Scriptable) that show cash left today, room left in each spending group and fund balances, and let them sort unknown charges with a tap.
- A playbook of their own rules, and a weekly and monthly review they or you run.

Read `docs/how-it-works.md` in the repository once before you start. It explains the rules behind the numbers (pay cycle, four buckets, funds, cash not budget). You will need them to answer questions and to choose defaults.

## Ground rules

These protect the person. Follow them even when asked otherwise.

- Never ask for, see or type bank passwords, card numbers, full account numbers or one-time codes. Accounts are named in the config by a word or their last 3 or 4 digits only.
- The widget link (`.../exec?key=...`) is a password. Never write it into a file, a doc, a memory or a scheduled task prompt. The person copies it to the phone themselves.
- Real alerts hold balances. Use them only in your own working folder to test the parser, and delete them afterwards. Never put them in a repository, a doc or a test.
- The person clicks through Google's permission screens and deploys the web app themselves. You give exact steps and check the result.
- You are not a licensed financial adviser. Give facts and trade-offs. Budgets and goals are their decisions.
- Their config file (`my-config.json`) is personal. Keep it in their own folder, never in a public place.

## Step 1. Get the kit

Clone it into your working folder (or download the ZIP from GitHub if git is not available):

```sh
git clone https://github.com/alsoojm/FinanceTrackerOS20
cd FinanceTrackerOS20
pip install openpyxl
node tests/run.js        # must end with "0 failed"
```

## Step 2. Interview

Ask in a few short rounds (use the question tool where you have one). Start from `config/example-config.json` and change only what differs. File each answer straight into their config as you go.

1. **Money basics**: home currency, time zone, take-home pay they plan with, usual payday and the most recent payday, credit card limit (or none).
2. **How alerts arrive**: bank emails, bank text messages (iPhone needed), or app push only (then they must switch on SMS or email alerts first). Do alerts show the balance after each transaction? If not, the live balances will not work: say so.
3. **Fixed bills**: rent or mortgage, loans, phone, utilities, subscriptions, insurance, school or childcare, with the day each one goes out. Is any loan taken by the bank the moment the salary lands?
4. **Everyday spending**: walk the example groups (groceries, eating out, shopping, transport, fun, kids and family, personal care, giving, other) and set a monthly amount each. If they can share three months of statements or exports, add up the real averages first and propose budgets from them. Offer, do not insist.
5. **Funds**: lumpy costs (travel, gifts, medical, car, home repairs, big purchases, government fees). A monthly amount for each, and what is already set aside.
6. **Goals**: emergency fund (months of core cost, what is already saved, monthly saving, target date) and a free-cash target. A payday transfer to another account (for example a child's), if any.
7. **Occasions**: birthdays, holidays and other dated costs the Gifts fund should cover.

Check the arithmetic before moving on: planned surplus = salary less fixed, everyday, funds and emergency saving. If it is negative, show them the gap and let them choose what to cut. Do not decide for them.

## Step 3. Build

```sh
python3 workbook/build_workbook.py my-config.json out/Finance.xlsx
```

It writes `out/Finance.xlsx` and `out/Code.gs` (the script with their settings). If LibreOffice is available, recalculate a copy and confirm there are no formula errors:

```sh
soffice --headless --calc --convert-to xlsx --outdir out/calc out/Finance.xlsx
```

then read `out/calc/Finance.xlsx` with openpyxl (`data_only=True`) and scan every sheet for values starting with `#`. Also check Categories H9 (planned surplus) matches what you told them.

## Step 4. Into Google Sheets

With a Google Drive connector: upload `Finance.xlsx` converted to a Google Sheet (create the file with the Google Sheets type and the xlsx as content). Otherwise send them the file and ask them to upload it to Drive and use File > Save as Google Sheets.

Then send them three files: `out/Code.gs`, `apps-script/Room.gs`, `apps-script/appsscript.json`, and walk them through `docs/setup.md` step 4 (Apps Script, run `setup`, deploy as a web app, run `showWidgetLink`). Stay with them through the permission screen: Google shows "unsafe" for any personal script, and that is expected.

Check with the Google Sheets connector, if you have it, that the tabs **Alert log**, **Phone tags**, **Alerts ledger** appeared.

## Step 5. Alerts

Follow `shortcut/README.md` with them: route A (the bank emails alerts) or route B (the iPhone Shortcut for text messages, with the one-time-code filter). Then ask for one small real purchase.

Within ten minutes the Alert log should have a row whose "Read as" column says card, current or savings. If it is empty or wrong:

1. Ask them to paste one alert email (they can blank out the card digits) and save it as `alert.txt` in your working folder, subject on line 1.
2. `node tests/try-alert.js alert.txt my-config.json`
3. Fix per `docs/bank-adapter.md`. Most fixes are words in `accounts` in their config, then rebuild Code.gs. A regex change goes with a made-up test case in `tests/run.js`, and `node tests/run.js` must pass.
4. Send the new Code.gs. They paste it and deploy a **new version** of the existing deployment (Deploy > Manage deployments > pencil). A new deployment would change the link.
5. Delete `alert.txt`.

## Step 6. The phone

`docs/setup.md` step 6: Scriptable, the Budget and Room scripts (Goals is optional), "Use copied link", then the widgets. Ask them to tap the Budget widget once to see the sorting screen.

## Step 7. Their playbook

Make "Finance playbook.md" from `docs/playbook-template.md`, filled with what they decided in Step 2 and dated. Put it next to their Sheet in Drive (or wherever they keep documents), plus an empty "Answers for Friday.md". From now on, every decision they make about money goes into the playbook the same day, in the change log.

## Step 8. Reviews

Offer the weekly review (Fridays) and the monthly review (the 3rd) from `docs/reviews.md`, as scheduled tasks if you can create them, with the brackets filled in (Sheet name, folder). Ask before creating them. Mention the optional payday reminder.

## Step 9. Confirm it works

Go through the checklist at the end of `docs/setup.md` with them. Then tell them, in a few lines, what lives where: the Sheet, the playbook, the widgets, the review schedule, and what they do on payday.

## Keeping it up later

When someone with this system asks for a change:

- **Budget amounts, new categories, merchant rules, occasions, bills, agreed charges**: edit the Sheet directly (Categories, Merchants, Funds, Settings tabs). A new category needs a bucket and a group. A new fund needs a Categories row with bucket Fund and a Funds row (rows 5 to 18, before the Total row). Write dates as YYYY-MM-DD and numbers as numbers. Read back after writing and scan for error values.
- **Upcoming purchases they mention**: add them to Settings "Agreed, not yet charged" (rows 33 to 44) the same day, filling from the top.
- **A charge they explain**: add a line to "Answers for Friday.md" so the weekly review does not ask again.
- **Code changes**: only in conversation with them, never in a scheduled run. Change the repository copy, add a test, run `node tests/run.js`, then they paste and deploy a new version.
- **Never** edit the four script tabs (Alert log, Phone tags, Alerts ledger, Widget cache) by hand, except adding a missed alert to the Alert log with a Message ID starting "manual-" when they ask.
- **More rows than the layout allows** (14 funds, 23 groups, 14 bills, 12 agreed charges): change `LAYOUT` in Code.gs and the constants in `build_workbook.py` together, rebuild a test workbook, run the tests.

## Troubleshooting

| What they see | Likely cause | Fix |
|---|---|---|
| Widget: "not allowed" or asks for the link again | Key changed, or the /dev address was saved | Run `showWidgetLink`, use the /exec URL plus `?key=` |
| Alert log empty after an hour | Subject words differ from `subjectMarker`, or the Shortcut did not run | Search Gmail for the subject. Check the automation is set to Run Immediately |
| "Read as" empty for every row | Parser does not know their bank's wording | Step 5 points 1 to 5 |
| Left today far too low | Payday transfers not seen yet, or an agreed charge already happened | Check the Payday checklist was done. Zero the agreed charge once it is on Transactions |
| Weekly Monitor C17 above 0 | A Transactions category not on the Categories tab | Fix the spelling or add the category |
| "Quota exceeded" in the script log | Gmail read limit on the first backfill | Nothing. It reads 40 alerts every 5 minutes until done |
| A fund below zero | A fund charge before its first deposit, or a real overspend | Say which. A first-cycle dip is expected |
