# How it works

## The pieces

```
Bank text or email ──► Gmail ──► Apps Script in the Sheet ──► private web link ──► iPhone widgets
                                   │   every 5 minutes                              (Scriptable)
                                   ▼
                       Google Sheet (the workbook) ◄── weekly load of Transactions (you or Claude)
```

- **The workbook** is the record. Transactions are loaded once a week. Budgets, funds, goals and the pay cycles live there.
- **The script** (`Code.gs`, `Room.gs`) reads alerts from Gmail (read-only), keeps an Alert log, works out live balances and every charge since the last weekly load, sorts each charge into a category, and builds what the widgets show. It runs in Google's cloud, so no computer has to stay on.
- **The widgets** (`Budget.js`, `Room.js`, optional `Goals.js`) fetch that data over a private link with a 64-character key. Tapping Budget lets you sort charges the script could not place. Your picks go back to the Sheet.
- **Reviews**: a weekly and a monthly routine (by hand, or as Claude scheduled tasks) load the week's charges, check the payday steps, and write a two-minute note. See `reviews.md`.

## The rules the numbers follow

These came out of months of real use. Each one exists because the simpler version gave a wrong answer.

**The budget month is the pay cycle.** It runs from one salary to the next and is named after the month it pays for (a salary on 25 November pays for December). Salaries land early and late, so the Payday tab holds the real dates.

**Four buckets.** Every category is one of:

| Bucket | Meaning | Counts against the everyday budget? |
|---|---|---|
| Fixed | Bills: rent, loans, phone, subscriptions | No. They are planned and paid. |
| Day to day | Groceries, eating out, shopping, fuel | Yes. This is the budget you steer. |
| Fund | Lumpy costs paid from money set aside: travel, gifts, car repairs, medical | No. The fund pays. |
| Not tracked | Salary, transfers between your own accounts, card payments | No. |

**Funds, not monthly lines, for lumpy costs.** Each fund gets a fixed amount every payday. The money sits in savings. A fund charge is never "over budget". It is paid from what the fund holds, and the widget shows it as money still to move from savings.

**One-offs count.** If money left the account this cycle, it counts this cycle. The One-off column only labels it.

**A fixed daily allowance.** The cycle's everyday budget divided by its days. Unspent money is saved, not extra room tomorrow.

**LEFT TODAY is cash, not budget.** It is what the checking account can carry each day to payday: checking less what the card owes, less bills due before payday, less the payday transfers not yet made, less agreed charges, divided by the days left. Savings never count as spending money. The card's unused limit is not money.

**The card is paid to zero on payday.** Last cycle's spending is paid by last cycle's money.

**Savings has three jobs.** Emergency money (never touched, tracked as a floor on the Settings tab), the funds, and surplus. Money leaves savings only for a fund's purpose, up to what that fund holds, or a real emergency.

**Agreed, not yet charged.** Charges you have committed to (a booking, instalments) go on the Settings tab. The widget holds the cash for them so the same money is not counted twice, and matches each one to its charge when the alert arrives.

**Ask, do not guess.** A charge from an unknown merchant, or one whose rule is marked Ask, waits for you to tag it on the phone. Your tag beats any rule.

## The payday checklist (Payday tab)

On the day the salary lands:

1. Pay the credit card to zero.
2. Move to savings: salary less fixed bills less the everyday budget. That covers the funds, the emergency saving and the surplus.
3. Make the payday transfer if you set one (for example a child's account).
4. Raise the emergency floor on Settings by the emergency share (Payday C16).

The widget shows each step as "held" until an alert shows it done.

## What the widget data contains

`buildBudget` in Code.gs returns one JSON object. The main parts:

- `month`: budget, spent (loaded plus unposted), pace, daily allowance, cash left today and why.
- `card`, `accounts`: live balances when an alert is newer than the last weekly balance.
- `to_tag`, `tag_choices`: charges waiting to be sorted, and the choices (the Phone tag column of the Categories tab).
- `goals`: fund balances, the occasions calendar, free cash and the emergency fund.
- `alerts`: one-line warnings, most urgent first (charges to sort, a fund below zero, an occasion coming, a bill due).
- `room`: each everyday group's budget, spent and left, live.
- `runway`, `committed`, `payday`: what is due before payday and what is held back.

## Limits

- iPhone only for the widgets (Scriptable). The Sheet and the script work for anyone.
- Gmail only. The script reads one Gmail account: the one that owns the Sheet.
- 14 funds, 23 everyday groups plus funds on the Weekly Monitor, 14 regular bills, 12 agreed charges. Change `LAYOUT` in Code.gs and the constants in `build_workbook.py` together if you need more.
- Alerts are as good as the bank's. A charge with no alert appears at the weekly load, from the statement.
