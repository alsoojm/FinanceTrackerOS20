# Bank alerts into Gmail

The script in the Sheet reads your bank's transaction alerts from Gmail. This page gets them there.

There are two routes. Pick the one that matches your bank.

| Your bank sends alerts by | Route |
|---|---|
| Email, with the amount and the balance in it | **A. Bank email.** No phone setup. |
| Text message (SMS) | **B. iPhone Shortcut.** It turns each text into a short email. |
| Push notification in its app only | Not supported. Turn on SMS or email alerts in the bank's settings first. |

Whichever route you use, every alert email must have the same words in its subject (`CONFIG.subjectMarker` in Code.gs, `Bank alert` by default) and must show **the balance after the transaction**. The balance is what keeps the widget honest: amounts can be missed, a balance cannot.

## A. Your bank emails the alerts

1. Set `CONFIG.subjectMarker` in Code.gs to words that appear in every alert subject and nowhere else (for example `Transaction alert`).
2. Forward three or four real alerts to yourself and run them through the parser on your computer (see `docs/bank-adapter.md`). If the parser reads them, you are done.
3. If it does not, adapt the parser (same page), or use route B's model step through an email automation instead.

## B. iPhone Shortcut for text-message alerts

You need iOS 17 or later. The model step needs Apple Intelligence (iOS 18.4 or later on a supported iPhone) or the ChatGPT extension. Without either, skip step 4 and the raw text is sent alone. That works when your bank's text has labelled fields ("Amount: ... Available balance: ..."), otherwise see `docs/bank-adapter.md`.

### Make the shortcut

Open Shortcuts, tap **+**, name it **Email bank alert**, then add these actions:

1. **Receive** `Text` input from `Shortcut Input` (tap the input field at the top and allow Text).
2. **If** `Shortcut Input` **contains** `code` → **Stop This Shortcut**. Add the same check for `OTP` and `password`. One-time passcodes must never be emailed anywhere.
3. **If** `Shortcut Input` **does not contain** a word that every transaction text from your bank has (for example `balance`) → **Stop This Shortcut**. Offers and reminders then stay on the phone.
4. **Use Model** (Private Cloud Compute is fine) with this prompt, inserting `Shortcut Input` where it says so:

   ```
   Rewrite this bank text message as exactly these lines and nothing else:
   Account: Card, Checking or Savings. Use the account whose balance the message quotes.
   Type: Purchase, Refund, Salary, Card payment, Transfer in, Transfer out, ATM or Other.
   Amount: the three-letter currency code, a space, then the amount with a dot for decimals.
   Merchant: where the money went, exactly as written. Leave it empty if there is none.
   Available balance: the three-letter currency code, a space, then the balance it quotes.
   Paying off the credit card from the checking account is Type: Card payment, Account: Checking.
   If the message is not about money moving, write only: Not a transaction

   Message:
   [Shortcut Input]
   ```

5. **Send Email**
   - To: the Gmail address the Sheet belongs to
   - Subject: `Bank alert`
   - Body: the **Response** from step 4, a blank line, then `Original SMS: ` followed by `Shortcut Input`
   - Turn **Show Compose Sheet** off. The email is sent from the Mail app's default account.

### Run it on every bank text

Shortcuts > Automation > **+** > **Message**.

- Sender: your bank (pick the contact, or type the sender name exactly as it shows in Messages).
- Message contains: leave empty (the shortcut filters), or a word every alert has.
- **Run Immediately**, and turn off Notify When Run.
- Action: **Run Shortcut** > Email bank alert, with the **Message** as input.

### Check it

Make a small card purchase. Within a minute an email with the subject `Bank alert` should arrive. Its body should read like:

```
Account: Card
Type: Purchase
Amount: USD 4.50
Merchant: BLUE BOTTLE COFFEE
Available balance: USD 4,795.50

Original SMS: Your card ending 1234 was used for USD 4.50 at BLUE BOTTLE COFFEE. Available balance USD 4,795.50.
```

Within five more minutes the Sheet's **Alert log** tab shows it, with `card` in the "Read as" column.

## Keeping the inbox tidy (optional)

In Gmail, make a filter for `subject:"Bank alert"` that applies a label and skips the inbox. Do not choose "Delete it" or "Mark as spam": the script does not search Trash or Spam.

## Why the Original SMS is kept

Model output can change its wording over time. The bank's own text is the stable record. The parser reads the bank's text first when it has labelled fields, and the model's lines otherwise. Both are stored in the Alert log, so a future parser fix can be tested against real history (on your own computer, never in the repository).
