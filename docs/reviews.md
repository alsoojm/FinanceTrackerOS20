# The weekly and monthly reviews

The widgets show the day. The reviews keep the workbook true and catch drift early. Do them by hand, or give each prompt below to Claude as a scheduled task (Claude needs the Google Drive and Google Sheets connectors, plus Gmail for the alert replies). Change the words in brackets.

Both prompts assume a folder holding "Finance playbook.md" (from `playbook-template.md`) and a file "Answers for Friday.md", where you note charges you have already explained so the review does not ask again.

## Weekly review (Fridays, about two minutes of reading)

```
Run my weekly finance review.

1. Read "Finance playbook.md" in [folder]. It wins over these steps.
2. In the Google Sheet [name], read the "Alerts ledger" tab (card and debit charges the
   script saw since the last load, already categorised) and the "Alert log" tab (checking
   and savings movements) since 'Weekly Monitor'!C5.
3. Read "Answers for Friday.md". Search Gmail for my replies to alerts
   (subject:"Re: Bank alert") since that date. Use both before asking me anything.
4. Append the charges to the Transactions tab from the first empty row: A date, B source
   (Card or Account), C description, D category (exact names from the Categories tab),
   E type, F amount (money out negative), L "Y" for a one-off. Columns I to M are formulas:
   never write to them. Mark rows that still need me with "(UNCONFIRMED)" in the
   description. Record one leg of a transfer between my own accounts.
5. Set 'Weekly Monitor'!C5 to the last complete day loaded. Fill the balance log row for
   this week (C checking, D savings, E card owed).
6. If a salary landed, put its date and amount in its row of the Payday cycle table and
   check the payday checklist was done (card paid, savings transfer, payday transfer).
   Say plainly if any step is missing.
7. Read back what you wrote and check for error values. Weekly Monitor C17 must be 0.
8. Remove the lines you used from "Answers for Friday.md".
9. Write "Weekly check - [date].md" in [folder] and send me the same text:
   - pace in one line ('Weekly Monitor' C9 against C10, saved so far C18)
   - fund spending this cycle, and any fund below zero
   - the one or two groups doing damage
   - anything on the Funds occasions calendar in the next 35 days, and whether the fund
     holds enough
   - numbered questions, only about what is still unclear.
   If nothing is off, say so in one line.

Never change the four script tabs (Alert log, Phone tags, Alerts ledger, Widget cache).
Never change the script itself in a scheduled run.
```

## Monthly review (the 3rd, about five minutes of reading)

```
Run my monthly finance review for the pay cycle that ended at the last payday.

1. Read "Finance playbook.md" in [folder].
2. Check the cycle is fully loaded ('Weekly Monitor'!C5 at or past its last day). If not,
   load the gap with the weekly steps first.
3. Close the cycle: everyday spending against the budget (Categories H6), fund spending
   and every fund balance, the whole cycle as one surplus or deficit figure, and any group
   more than 25% over, with the charges behind it.
4. Goals: add the free-cash row for the cycle to the Goals tab log (the day before payday),
   the emergency fund against its target and whether this cycle's saving landed.
5. Machinery: the payday checklist for the new cycle, the emergency floor (Settings C11),
   bills that did not arrive or arrived twice, subscriptions renewing in the next 30 days.
6. Write "Financial Review [Month YYYY].md" in [folder] and send it to me. End with
   "What would help" and numbered one-line questions.

Facts and trade-offs only. You are not a licensed financial adviser.
```

## Payday reminder (optional)

A short scheduled message on the usual salary day: "Payday checklist: pay the card to zero, move [Payday C19] to savings, make the payday transfer, raise the floor by [Payday C16]."
