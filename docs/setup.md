# Setup

About an hour, most of it deciding your budget. You need a Google account (Gmail and Drive), an iPhone for the widgets, and a computer with Python 3 for step 2. Claude can do steps 1, 2, 3 and 8 for you with the skill in `skill/SKILL.md`.

## 1. Decide the numbers

Copy `config/example-config.json` to `my-config.json` (keep it out of any public repository: it is already in `.gitignore`) and change:

- `currency`, `time_zone` (an IANA name such as `Europe/London`), `salary_day`, `last_payday` (your most recent payday).
- `planning_salary`: the take-home pay you plan with. When more lands, the extra goes to the emergency fund.
- `card_limit`: your credit card limit, or 0.
- `categories`: every category with its bucket (Fixed, Day to day, Fund, Not tracked), its group and its monthly budget. Day-to-day categories sharing a group are budgeted together on the widget. `tag` is the name shown on the phone when you sort a charge. Leave it out to keep a category off the phone.
- `funds`: lumpy costs. Each one becomes a category with bucket Fund. `opening` is what is already set aside for it.
- `bills`: regular bills with their day of the month, so the widget holds the money for them. `taken_on_payday: true` for a loan the bank takes the moment the salary lands.
- `emergency`, `free_cash`: the two goals.
- `accounts`: words or last digits that name your accounts in the alerts. Never a full account number.
- `merchants`: rules from merchant name to category. `ask: true` means the category is only a guess and the phone asks.

A good first budget is your real average spending for the last three months, then trimmed by group.

## 2. Build the workbook

```sh
pip install openpyxl
python3 workbook/build_workbook.py my-config.json out/Finance.xlsx
```

You get `out/Finance.xlsx` and `out/Code.gs` (the script with your settings filled in).

## 3. Make it a Google Sheet

Upload `Finance.xlsx` to Google Drive, open it, then File > Save as Google Sheets. Work in the Google Sheet from now on. (The .xlsx can serve as a backup later: File > Download > Microsoft Excel.)

## 4. Add the script

1. In the Sheet: Extensions > Apps Script.
2. Project Settings (gear) > tick **Show "appsscript.json" manifest file in editor**.
3. Editor: replace the contents of `appsscript.json` with the repository's `apps-script/appsscript.json`. Replace `Code.gs` with your `out/Code.gs`. Add a script file named `Room` and paste `apps-script/Room.gs`. Save.
4. Pick the function **setup** and press Run. Google asks for permission: choose your account, then Advanced > Go to (project) (unsafe). It says that for any script you write yourself. It asks for three things only: this spreadsheet, reading Gmail, and running on a timer.
5. Deploy > New deployment > gear > **Web app**. Execute as: Me. Who has access: Anyone. Deploy.
6. Run **showWidgetLink**. The widget link is the Web app URL from Deploy > Manage deployments (it ends in `/exec`) plus `?key=` and the key it prints. The editor's own test address ends in `/dev` and does not work from the phone.

Treat the link like a password: anyone with it can see your balances. If it leaks, run **rotateKey** and paste the new link on the phone.

To change the code later: paste the new Code.gs, then Deploy > Manage deployments > pencil > Version: New version > Deploy. A "New deployment" would change the link.

## 5. Get the alerts into Gmail

Follow `shortcut/README.md`. Then make a small purchase and check that the **Alert log** tab shows it within ten minutes.

The first run reads up to 45 days of past alerts, 40 every 5 minutes, because Gmail limits how fast one account can be read.

## 6. The phone

1. Install **Scriptable** from the App Store.
2. In Scriptable, tap +, paste `scriptable/Budget.js`, name it **Budget**. Do the same for `Room.js` (**Room**) and, if you want it, `Goals.js` (**Goals**).
3. Copy the widget link so it reaches the phone (Universal Clipboard, or a note you delete afterwards). Run Budget in the app and tap **Use copied link**. It is saved in the phone's Keychain. Room and Goals use the same entry.
4. Long-press the home screen > + > Scriptable. Add a medium widget and choose Budget. Add a large one for Room.

Tap the Budget widget to sort charges the script could not place.

## 7. Start the weekly rhythm

Once a week, load the week's charges into Transactions, set Weekly Monitor C5 to the last day loaded, and type the balances in the balance log. The Alerts ledger tab lists the card charges the script saw, already categorised, so most of the load is copying rows. `reviews.md` has the full weekly and monthly routine, ready to hand to Claude as scheduled tasks.

## 8. Write down your rules

Copy `docs/playbook-template.md` next to your Sheet as **Finance playbook.md** and fill in your decisions as you make them. Every review reads it first. It is what keeps a budget honest over months.

## Checking it works

- The Alert log fills, and the "Read as" column says card, current or savings.
- The Budget widget shows your numbers without an error, and the time in its header moves.
- Tag a charge on the phone. It appears in the **Phone tags** tab, and the widget stops asking about it.
- After the first weekly load, Weekly Monitor C17 (unmapped) is 0.
