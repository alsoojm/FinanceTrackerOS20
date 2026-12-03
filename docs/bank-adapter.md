# Making the parser read your bank's alerts

`parseAlert` in `apps-script/Code.gs` turns one alert email into a fact: which account, the amount, the currency, the merchant, and the balance after the transaction. It reads **labelled fields**, one per line:

```
Account: Card | Checking | Savings      (or Card number:, Account number:, From account:, Debit card:)
Type: Purchase | Refund | Salary | Card payment | Transfer in | Transfer out | ATM
Amount: USD 42.50                        (or Payment amount:, a symbol like $42.50)
Currency: EUR                            (optional, beats the code in Amount)
Merchant: WHOLE FOODS MARKET             (or Location:)
Available balance: USD 4,807.50          (or Current balance:)
```

Labels can sit on one long line: the parser splits them. HTML emails are turned into text first.

An alert is ignored (correctly) when the subject lacks `CONFIG.subjectMarker`, or the body has no account or no balance. Refunds are the one exception: they are kept without a balance.

## Step 1: try a real alert, on your own computer

```sh
# alert.txt: the subject on line 1, the body below it
node tests/try-alert.js alert.txt
```

It prints the fields as the parser sees them and what it read. Delete the file afterwards. Real alerts never go in the repository: they hold balances and card details.

## Step 2: fix what it got wrong

Most problems are settings, not code:

| Symptom | Fix |
|---|---|
| `Read as: null`, subject is fine | The body names the account in a way the parser does not know. Add the word to `accounts` in your config (for example `"current": {"words": ["PRIMARY"]}`), or the last 3 or 4 digits of the account to `endings`. |
| A card purchase read as `current` | The card's word is missing from `accounts.card.words`, or the account's word matches first. Savings is tried first, then current, then card. |
| Paying the card shows as card credit | The alert must be read as `current` with `card_payment: true`. With the Shortcut, the model prompt handles this (`Type: Card payment`). Without it, add your bank's wording to `RE_CARD_PAYMENT`. |
| Salary not recognised | Add your bank's wording to `RE_SALARY` (for example `/Salary\s+credit/i`). |
| Amount read in the wrong currency | Put a `Currency:` line in the Shortcut output, or add the code to `fx` in your config. |
| Amounts like `1.234,56` read wrongly | The parser expects a dot for decimals. The Shortcut prompt asks the model for that. For bank emails written this way, adapt `_MONEY` and `moneyText` in Code.gs. |
| The model's lines are fine but the raw SMS is read wrongly | The raw SMS is read first only when it parses. If your bank's raw text half-parses, remove `Original SMS:` from the Shortcut, or fix the regex. |

## Step 3: if you change a regex, test it

1. Copy a case in `tests/run.js` (section 1) and make up an alert in your bank's style with invented numbers and merchants.
2. Run `node tests/run.js`. Every case must still pass.
3. Paste the new Code.gs into Apps Script and deploy a new version (Deploy > Manage deployments > pencil > New version). The link stays the same.

## How the numbers are used

- **Card**: what the card owes is `cardLimit - available balance`. A charge is the amount stated. A foreign charge is taken from the drop in available balance when it is close to the rough conversion in `fx`, because that is what the bank really charged.
- **Checking and savings**: the latest balance wins. Movements are kept for 45 days so the widget can see the payday transfers being made.
- **Debit card and ATM**: spending from checking. It joins the charges to sort and never touches the credit card figures.
- **Salary**: marks payday. The pay cycle starts the day it lands.
