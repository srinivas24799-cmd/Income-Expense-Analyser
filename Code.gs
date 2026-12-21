// =====================================================
//  SMS CASHFLOW LEDGER  -  Google Apps Script
//  Paste this whole file into Extensions > Apps Script of a Google Sheet.
//  See README.md for the full setup. Never publish your real SECRET or URL.
// =====================================================

// ---- SETTINGS: change only the SECRET ----
var SECRET = 'CHANGE-THIS-TO-A-LONG-RANDOM-WORD';   // e.g. mango-tiger-8842-blue-river
var LEDGER = 'Ledger';
var RULES = 'Rules';
var SUMMARY = 'Summary';
var HEADERS = ['Date/Time', 'Direction', 'Amount', 'Counterparty', 'Balance', 'Type',
               'Category', 'Your comment', 'Linked row', 'Review', 'Raw SMS'];
// Columns: A Date, B Direction, C Amount, D Counterparty, E Balance, F Type,
//          G Category, H Your comment, I Linked row, J Review, K Raw SMS


// ---------- RECEIVING SMS FROM THE PHONE ----------
function doPost(e) {
  var result = '';
  var sms = '';
  try {
    if (!e.parameter.key || e.parameter.key !== SECRET) {
      result = 'unauthorized';
    } else {
      sms = e.parameter.sms ? e.parameter.sms : (e.postData ? e.postData.contents : '');
      result = handleSms(sms);
    }
  } catch (err) {
    result = 'error: ' + err;
  }
  writeLog(sms, result);
  return reply(result);
}

// Writes one line per received message to a "Log" tab (masked), so you can see why a message was skipped.
function writeLog(sms, result) {
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var lg = ss.getSheetByName('Log') || ss.insertSheet('Log');
    lg.appendRow([new Date(), result, maskNumbers(String(sms)).slice(0, 300)]);
  } catch (x) {}
}
function doGet(e) { return reply('ok - script is alive'); }
function reply(t) { return ContentService.createTextOutput(t); }


// ---------- READING ONE SMS ----------
function parseSms(sms) {
  var low = sms.toLowerCase();
  var moved = /debited|credited|(?:^|[^a-z])[a-z]?(?:sent|paid|spent)\b|withdrawn|received|refund|reversal|reversed/.test(low);
  var isOtp = /\botp\b|one.time.password|verification code/.test(low) && !/debited|credited/.test(low);
  var isPromo = /if (already )?paid|\bdue (on|by|date)|pre-?approved|\boffer\b/.test(low);
  if (!moved || isOtp || isPromo) return { skip: 'not a completed transaction' };

  var amount = parseAmount(sms);
  if (amount === null) return { skip: 'no amount found' };

  var isRefund = /refund|reversal|reversed/.test(low);
  var isDebit = !isRefund && /debited|(?:^|[^a-z])[a-z]?(?:sent|paid|spent)\b|withdrawn/.test(low);
  return {
    amount: amount,
    direction: isDebit ? 'Debit' : 'Credit',
    isRefund: isRefund,
    counterparty: parseCounterparty(sms, isDebit),
    balance: parseBalance(sms)
  };
}

function parseAmount(sms) {
  var m = sms.match(/(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d+)?)/i);
  return m ? parseFloat(m[1].replace(/,/g, '')) : null;
}

function parseBalance(sms) {
  var m = sms.match(/\bbal(?:ance)?\b[^\d]{0,15}([\d,]+(?:\.\d+)?)/i);
  return m ? parseFloat(m[1].replace(/,/g, '')) : '';
}

function parseCounterparty(sms, isDebit) {
  var vpa = sms.match(/[\w.\-]+@[a-z]{2,}/i);
  if (vpa) return vpa[0];
  var slash = sms.match(/UPI\/(?:P2M\/|P2A\/|P2P\/)?\d+\/([A-Za-z0-9 &_\-]+)/i);
  if (slash) return slash[1].trim();
  var words = isDebit ? 'to|at' : 'from|by';
  var re = new RegExp('\\b(?:' + words + ')\\s+([A-Za-z0-9][A-Za-z0-9 .&\'_\\-]{1,40}?)' +
    '(?=\\s+(?:on|ref|upi|via|avl|avail|available|if|not|call|\\d{2}[\\-\\/])|[.,;]|$)', 'i');
  var m = sms.match(re);
  return m ? m[1].trim() : '';
}

function maskNumbers(sms) {
  return sms.replace(/\d{8,}/g, function (d) { return 'XXXX' + d.slice(-4); });
}


// ---------- SAVING TO THE SHEET ----------
function handleSms(sms) {
  sms = String(sms || '').trim();
  sms = sms.replace(/^[A-Za-z]{2}-[A-Za-z0-9]+-[A-Za-z](?=[A-Z])/, '');   // remove sender tag like VM-HDFCBK-T
  if (!sms) return 'empty';
  var p = parseSms(sms);
  if (p.skip) return 'skipped: ' + p.skip;

  var sh = getSheet(LEDGER);
  var masked = maskNumbers(sms);
  var now = new Date();

  // ignore the same SMS arriving twice within 2 minutes
  var last = sh.getLastRow();
  if (last > 1) {
    var from = Math.max(2, last - 9);
    var recent = sh.getRange(from, 1, last - from + 1, 11).getValues();
    for (var i = 0; i < recent.length; i++) {
      if (recent[i][10] === masked && (now - new Date(recent[i][0])) < 120000) return 'duplicate ignored';
    }
  }

  var type = p.direction === 'Debit' ? 'Spend' : (p.isRefund ? 'Refund' : 'Income');
  var category = type === 'Spend' || type === 'Income' ? lookupCategory(p.counterparty, sms) : 'Refund';
  var review = '';
  var linkedRow = 0;

  if (type === 'Refund') {
    linkedRow = findOriginalSpend(sh, p.amount, p.counterparty, now);
    if (!linkedRow) {
      type = 'Refund - unmatched';
      review = 'Which purchase was this refund for? Put the row number in "Linked row".';
    }
  } else if (type === 'Spend' && !p.counterparty) {
    review = 'Check merchant';
  }

  sh.appendRow([now, p.direction, p.amount, p.counterparty, p.balance, type,
                category, '', linkedRow || '', review, masked]);
  var newRow = sh.getLastRow();
  if (linkedRow) sh.getRange(linkedRow, 9).setValue(newRow);   // point the original purchase to this refund
  return 'saved row ' + newRow + ' (' + type + ')';
}

function findOriginalSpend(sh, amount, counterparty, when) {
  var last = sh.getLastRow();
  if (last < 2) return 0;
  var data = sh.getRange(2, 1, last - 1, 10).getValues();
  var found = [];
  for (var i = data.length - 1; i >= 0; i--) {
    var r = data[i];
    var days = (when - new Date(r[0])) / 86400000;
    if (r[5] === 'Spend' && Number(r[2]) === amount && !r[8] && days >= 0 && days <= 45) {
      found.push({ row: i + 2, cp: String(r[3]).toLowerCase() });
    }
  }
  if (found.length === 1) return found[0].row;
  if (found.length > 1 && counterparty) {
    var c = counterparty.toLowerCase();
    var narrowed = found.filter(function (f) { return f.cp && (f.cp.indexOf(c) > -1 || c.indexOf(f.cp) > -1); });
    if (narrowed.length === 1) return narrowed[0].row;
  }
  return 0;
}

function lookupCategory(counterparty, sms) {
  var sh = getSheet(RULES);
  var n = sh.getLastRow();
  if (n < 2) return 'Uncategorised';
  var rules = sh.getRange(2, 1, n - 1, 2).getValues();
  var hay = (counterparty || sms).toLowerCase();
  for (var i = 0; i < rules.length; i++) {
    var key = String(rules[i][0]).toLowerCase().trim();
    if (key && hay.indexOf(key) > -1) return rules[i][1];
  }
  return 'Uncategorised';
}

function getSheet(name) {
  return SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
}


// ---------- ONE-TIME SETUP (run once from the Apps Script menu) ----------
function setup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();

  var led = ss.getSheetByName(LEDGER) || ss.insertSheet(LEDGER);
  led.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]).setFontWeight('bold');
  led.setFrozenRows(1);
  led.getRange('A:A').setNumberFormat('dd-mmm-yyyy hh:mm');
  led.getRange('C:C').setNumberFormat('#,##0.00');
  led.getRange('E:E').setNumberFormat('#,##0.00');

  var rules = ss.getSheetByName(RULES) || ss.insertSheet(RULES);
  if (rules.getLastRow() < 1) {
    rules.getRange(1, 1, 1, 2).setValues([['If counterparty contains', 'Category']]).setFontWeight('bold');
    rules.getRange(2, 1, 5, 2).setValues([
      ['swiggy', 'Food'], ['zomato', 'Food'], ['uber', 'Travel'], ['amazon', 'Shopping'], ['bigbasket', 'Groceries']
    ]);
  }

  var s = ss.getSheetByName(SUMMARY) || ss.insertSheet(SUMMARY);
  s.clear();
  var yStart = 'DATE(YEAR(TODAY()),1,1)';
  s.getRange('A1').setValue('Cashflow summary - year to date').setFontWeight('bold').setFontSize(14);
  s.getRange('A3:A6').setValues([['YTD money in'], ['YTD spending (after refunds)'], ['YTD net savings'], ['Average daily spend']]);
  s.getRange('B3').setFormula('=SUMIFS(Ledger!C:C,Ledger!F:F,"Income",Ledger!A:A,">="&' + yStart + ')');
  s.getRange('B4').setFormula('=SUMIFS(Ledger!C:C,Ledger!F:F,"Spend",Ledger!A:A,">="&' + yStart + ')' +
    '-SUMIFS(Ledger!C:C,Ledger!F:F,"Refund*",Ledger!A:A,">="&' + yStart + ')');
  s.getRange('B5').setFormula('=B3-B4');
  s.getRange('B6').setFormula('=B4/MAX(1,TODAY()-' + yStart + '+1)');
  s.getRange('B3:B6').setNumberFormat('#,##0.00');

  s.getRange('A9:D9').setValues([['Month', 'Money in', 'Spending', 'Net']]).setFontWeight('bold');
  for (var m = 1; m <= 12; m++) {
    var r = 9 + m;
    s.getRange(r, 1).setFormula('=DATE(YEAR(TODAY()),' + m + ',1)').setNumberFormat('mmm yyyy');
    s.getRange(r, 2).setFormula('=SUMIFS(Ledger!C:C,Ledger!F:F,"Income",Ledger!A:A,">="&A' + r + ',Ledger!A:A,"<"&EDATE(A' + r + ',1))');
    s.getRange(r, 3).setFormula('=SUMIFS(Ledger!C:C,Ledger!F:F,"Spend",Ledger!A:A,">="&A' + r + ',Ledger!A:A,"<"&EDATE(A' + r + ',1))' +
      '-SUMIFS(Ledger!C:C,Ledger!F:F,"Refund*",Ledger!A:A,">="&A' + r + ',Ledger!A:A,"<"&EDATE(A' + r + ',1))');
    s.getRange(r, 4).setFormula('=B' + r + '-C' + r);
  }
  s.getRange('B10:D21').setNumberFormat('#,##0.00');

  s.getRange('F3').setValue('Spending by category (YTD)').setFontWeight('bold');
  s.getRange('F4').setFormula('=IFERROR(QUERY(Ledger!A:G,"select G, sum(C) where F = \'Spend\' and A >= datetime \'"&TEXT(' + yStart +
    ',"yyyy-mm-dd")&" 00:00:00\' group by G order by sum(C) desc label G \'Category\', sum(C) \'YTD spend\'",1),"No data yet")');
  s.setColumnWidth(1, 220);
  s.setColumnWidth(6, 180);

  SpreadsheetApp.getActiveSpreadsheet().toast('Setup done. Now deploy as a web app.');
}


// ---------- TEST WITHOUT YOUR PHONE (run, then delete test rows 2-4 in Ledger) ----------
function testSample() {
  var samples = [
    'Rs.250.00 debited from A/c XX1234 on 20-12-26 and credited to swiggy@icici UPI Ref 123456789012. Avl bal Rs 10,500.00',
    'Rs 5,000.00 credited to A/c XX1234 on 20-12-26 by VPA rahul@oksbi. Avl Bal Rs 15,500.00',
    'Refund of Rs.250.00 credited to your A/c XX1234. Avl bal Rs 15,750.00',
    'Your OTP for transaction of Rs 500 is 482913. Do not share.'
  ];
  for (var i = 0; i < samples.length; i++) Logger.log(handleSms(samples[i]));
}


// A sample with the sender tag stuck to the front, as MacroDroid sends it (run to check debits work)
function testTaggedDebit() {
  Logger.log(handleSms('VM-HDFCBK-TSent Rs.6.00\nFrom HDFC Bank A/C *1234\nTo TEST PERSON\nOn 20/12/26\nRef 123456789012\nNot You?'));
}


// ---------- OPTIONAL: DAILY EVENING EMAIL ----------
function dailySummary() {
  var sh = getSheet(LEDGER);
  var last = sh.getLastRow();
  if (last < 2) return;
  var data = sh.getRange(2, 1, last - 1, 10).getValues();
  var start = new Date(); start.setHours(0, 0, 0, 0);
  var inn = 0, out = 0, lines = [], todo = [];
  data.forEach(function (r, i) {
    if (new Date(r[0]) < start) return;
    var type = r[5];
    if (type === 'Income') inn += Number(r[2]);
    if (type === 'Spend') out += Number(r[2]);
    if (String(type).indexOf('Refund') === 0) out -= Number(r[2]);
    lines.push(r[1] + '  ' + r[2] + '  ' + r[3] + '  [' + r[6] + ']  ' + r[7]);
    if (r[6] === 'Uncategorised' || r[9]) todo.push('Row ' + (i + 2) + ': ' + r[1] + ' ' + r[2] + ' ' + r[3] + ' ' + r[9]);
  });
  if (!lines.length) return;
  var body = 'Money in: ' + inn.toFixed(2) + '\nSpending (after refunds): ' + out.toFixed(2) +
    '\nNet: ' + (inn - out).toFixed(2) + '\n\nToday:\n' + lines.join('\n') +
    (todo.length ? '\n\nPlease add a category/comment for:\n' + todo.join('\n') : '');
  MailApp.sendEmail(Session.getEffectiveUser().getEmail(), 'Cashflow today', body);
}
function createDailyTrigger() {
  ScriptApp.newTrigger('dailySummary').timeBased().atHour(21).everyDays(1).create();
}
