# Income & Expense Cashflow Tracker

Turn your bank's SMS alerts into a live income and expense ledger in **your own Google Sheet** — no paid apps, no sharing your data with a finance company, and no coding needed to set it up.

```
Bank SMS  →  MacroDroid (Android)  →  Google Apps Script  →  Google Sheet
                                                              ├─ Ledger   (one row per transaction)
                                                              ├─ Rules    (merchant → category)
                                                              ├─ Summary  (year-to-date totals, monthly table, categories)
                                                              └─ Log      (what happened to every message received)
```

## What it does

- Records completed debits and credits from SMS (amount, direction, merchant/UPI ID, balance).
- Ignores OTPs, bill reminders and offers.
- Tags refunds and links them to the original purchase when it can (same amount, within 45 days). Refunds it can't match are flagged for you to review.
- Auto-categorises merchants using your own keyword rules.
- Masks long numbers (8+ digits) before saving, and ignores the same SMS arriving twice.
- Builds a year-to-date summary: money in, spending after refunds, net, average daily spend, monthly table, spending by category.
- Optional evening email listing the day's transactions and rows needing a category.

## Requirements

- An **Android** phone (iPhone cannot forward SMS automatically).
- A personal Google account (work/school accounts may block Apps Script).
- A **computer** for the one-time setup. Apps Script does not work properly on phone browsers.
- The free version of [MacroDroid](https://play.google.com/store/apps/details?id=com.arlosoft.macrodroid).

## Setup

### Part 1 — Sheet and script (about 10 minutes)

1. Create a blank **Google Sheet** (use sheets.google.com; an uploaded `.xlsx` file will not work until you choose *File → Save as Google Sheets*).
2. Set the time zone: **File → Settings → Time zone**.
3. Open **Extensions → Apps Script** and delete the sample code.
4. Paste the contents of [`Code.gs`](Code.gs).
5. Change `CHANGE-THIS-TO-A-LONG-RANDOM-WORD` to your own long secret. Keep the quotes, and keep the secret private.
6. Click **Save**, choose **setup** in the function dropdown and click **Run**. Google shows an "unverified app" warning because you wrote the script yourself: click **Advanced → Go to project (unsafe)**, tick every permission and **Allow**.
7. Back in the sheet you should see the tabs **Ledger**, **Rules** and **Summary**.
8. Test: run **testSample** (and **testTaggedDebit**), check the Ledger, then delete the test rows.
9. Click **Deploy → New deployment → Web app**. Set **Execute as: Me** and **Who has access: Anyone**. Deploy and copy the **Web app URL**.
10. Add your secret to the end: `https://script.google.com/macros/s/XXXX/exec?key=your-secret`
11. Open that full URL in an incognito window. It should say `ok - script is alive`.

> "Anyone" access is needed so your phone can post to the link. The secret key rejects every other request, and the link can only add rows — it cannot read your sheet.

### Part 2 — Phone (about 10 minutes)

1. Install MacroDroid and allow the SMS permission.
2. **Add Macro → Trigger → SMS Received → Enter Number**, and type your bank's sender ID with stars, e.g. `*HDFCBK*` (find it by searching your Messages app for "debited"). Choose **Any content**.
3. **Action → HTTP Request**:
   - Request method: **POST**
   - URL: your full URL with `?key=...`
   - Keep **Follow redirects** ticked
   - **Content Body** tab: insert the magic text **SMS Message**; content type `text/plain`
4. Save the macro. Set MacroDroid's battery option to **Unrestricted** so Android doesn't stop it.
5. Add one trigger or macro per bank sender ID.
6. Live test with a small payment (₹1–5).

## Using it

- Add notes in **Your comment**; fix categories by overwriting them.
- Add keywords to **Rules** (`zomato → Food`).
- Check the **Review** column for unmatched refunds and missing merchant names.
- Optional: run `createDailyTrigger` once for a 9 pm summary email.
- Once a month, compare the sheet to your bank statement. Banks don't always send an SMS for every credit (small credits, refunds, interest), so this is your safety net.

## Troubleshooting

| Problem | What to check |
|---|---|
| "Unable to open the file" from Extensions → Apps Script | Several Google accounts signed in. Use an incognito window with one account. If the file is `.xlsx`, use *Save as Google Sheets*. |
| MacroDroid log shows `200` but no row | Open the **Log** tab. It records the result for every message and the (masked) text received. |
| Executions page in Apps Script is empty | Wrong URL, a `/dev` URL, or access is not set to **Anyone**. Test the URL in incognito. |
| Changed the code but nothing changed | Redeploy: **Deploy → Manage deployments → pencil → Version: New version → Deploy**. |
| Log says `skipped: not a completed transaction` for a real transaction | Your bank's wording is not recognised yet. Look at the text in the Log row and add the missing keyword in `parseSms`. |
| Log says `unauthorized` | The `?key=` in MacroDroid doesn't match `SECRET` exactly. |
| Message text starts with something like `VM-HDFCBK-T` | MacroDroid sticks the sender tag to the message. The script strips it automatically. |

## Limitations

- Tested mostly on HDFC-style wording plus generic formats. Other banks may need small keyword additions.
- Rule-based, not AI: new wording is skipped (visible in the **Log** tab) until a rule is added.
- Transfers between your own accounts and credit-card bill payments are not detected automatically — classify them by hand so they aren't counted as spending and income.
- Android only. Needs the phone to be on and online when the SMS arrives.
- Missing SMS = missing rows. Reconcile with statements regularly.

## Privacy and safety

- Your data stays in your Google account. Only SMS from the sender IDs you choose leave the phone.
- **Never publish** your secret, your Web app URL, your sheet, or screenshots of real transactions.
- Never share bank passwords, PINs or OTPs with any tool.
- Use 2-step verification on the Google account that owns the sheet.

## Disclaimer

This is a personal hobby tool, provided as-is with no warranty. It is not financial, tax or legal advice. Always verify totals against your official bank and card statements.

## License

MIT — see [LICENSE](LICENSE).
