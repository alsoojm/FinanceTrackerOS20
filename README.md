# FinanceTrackerOS20

A personal finance system that runs itself: your bank's alerts flow into a Google Sheet, a script in the Sheet works out what you can safely spend today, and iPhone widgets show it. A weekly and a monthly review (by hand, or by Claude on a schedule) keep the books true.

- **Live**: card and account balances from the bank's own alerts, every 5 minutes.
- **Honest**: "left today" is cash you can carry to payday, after bills, card balance, payday transfers and charges you have already agreed to. Savings and the card's unused limit never count.
- **Pay cycle, not calendar month**: the budget runs salary to salary.
- **Funds** for lumpy costs (travel, gifts, car, medical), so one big month does not wreck the budget.
- **Ask, do not guess**: charges from unknown merchants wait for one tap on the phone.
- **Private**: Gmail is read-only, the data stays in your Google account, the widgets use a link with a 64-character key.
- **No computer left on**: everything runs in Google Apps Script.

## What is in here

| Folder | What |
|---|---|
| `config/` | `example-config.json`: currency, salary, categories, funds, bills, goals |
| `workbook/` | `build_workbook.py`: builds the workbook and a configured `Code.gs` from your config |
| `apps-script/` | `Code.gs`, `Room.gs`, `appsscript.json`: the script that lives in the Sheet |
| `scriptable/` | `Budget.js`, `Room.js`, `Goals.js`: the iPhone widgets (Scriptable app) |
| `shortcut/` | How to get bank alerts into Gmail, including an iPhone Shortcut for text-message alerts |
| `docs/` | Setup, how it works, adapting the parser to your bank, the reviews, a playbook template |
| `tests/` | Off-line tests: `node tests/run.js` |
| `skill/` | `SKILL.md`, so Claude can set the whole thing up with you |

## Start

Read `docs/setup.md`, or ask Claude to set it up with the skill in `skill/SKILL.md`.

```sh
cp config/example-config.json my-config.json      # then edit it
pip install openpyxl
python3 workbook/build_workbook.py my-config.json out/Finance.xlsx
node tests/run.js
```

## Requirements

- A Google account (Gmail, Drive, Sheets, Apps Script). Free accounts work.
- A bank that sends transaction alerts by email or text message, with the balance in them.
- An iPhone with [Scriptable](https://scriptable.app) for the widgets. The Sheet works without it.
- Python 3 with openpyxl to build the workbook. Node 18 or later to run the tests. LibreOffice only to regenerate the test fixture.

## Privacy

Never commit your config, real alerts, account numbers, the widget link or an exported workbook. `.gitignore` covers the usual names. The tests use made-up alerts only.

## Not financial advice

This is a tracking tool. It shows you numbers. Decisions are yours.

## License

MIT. See `LICENSE`.
