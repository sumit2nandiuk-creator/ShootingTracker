'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { parseMessage, classifyLine, findDate, findAmount } = require('../../server/domain/message-parser');

// A fixed Saturday, so relative words and year inference are deterministic.
const NOW = new Date(2026, 11, 19, 10, 0, 0);
const NOW_YMD = '2026-12-19';

const parse = (text, now = NOW) => parseMessage(text, { now });
const only = (result) => {
  assert.equal(result.expenses.length, 1, `expected exactly one expense, got ${JSON.stringify(result.expenses)}`);
  return result.expenses[0];
};

test('a plain "spent …" line becomes an expense dated today', () => {
  const result = parse('spent 450 lights');
  assert.equal(result.events.length, 0);
  const expense = only(result);
  assert.equal(expense.details, 'Lights');
  assert.equal(expense.amount, 450);
  assert.equal(expense.expense_date, '2026-12-19');
  assert.equal(expense.assumedToday, true);
  assert.match(expense.warnings.join(' '), /using today/);
  assert.equal(expense.raw, 'spent 450 lights');
});

test('Bengali lines keep their words and read Bengali numerals', () => {
  const bazar = only(parse('বাজার ৩০০ গতকাল'));
  assert.equal(bazar.details, 'বাজার');
  assert.equal(bazar.amount, 300);
  assert.equal(bazar.expense_date, '2026-12-18', 'গতকাল is yesterday');
  assert.equal(bazar.assumedToday, false);

  const lights = only(parse('খরচ ৪৫০ লাইট'));
  assert.equal(lights.details, 'লাইট');
  assert.equal(lights.amount, 450);
});

test('currency markers, thousands separators and "/-" are understood', () => {
  assert.equal(only(parse('₹1,200 makeup 12 dec')).amount, 1200);
  assert.equal(only(parse('450 taka light 12 dec')).amount, 450);
  assert.equal(only(parse('Rs. 700/- transport 12 dec')).amount, 700);
  assert.equal(only(parse('recharge 199 12 dec')).details, 'Recharge');
});

test('dates without a year pick the nearest one', () => {
  const december = only(parse('12 dec lights 300'));
  assert.equal(december.expense_date, '2026-12-12');
  const january = only(parse('5 jan bazar 800'));
  assert.equal(january.expense_date, '2027-01-05', 'January typed in December is the coming January');
});

test('a dated show is an entry, even when the message says "paid"', () => {
  const result = parse('paid 2000 advance Show Academy 1 jan');
  assert.equal(result.expenses.length, 0);
  assert.equal(result.events.length, 1);
  assert.equal(result.events[0].shoot_date, '2027-01-01');
  assert.equal(result.events[0].title, 'Show Academy', 'the payment words are not part of the title');
});

test('times and show words keep a line on the entry side', () => {
  const withTime = parse('31-12-26 Show Madhusudan, Academy, 6:30 pm');
  assert.equal(withTime.expenses.length, 0);
  assert.equal(withTime.events.length, 1);
  assert.equal(withTime.events[0].start_time, '18:30');

  assert.equal(parse('1 jan 2027 deb').events.length, 1);
  assert.equal(parse('3 pm rehearsal 500').expenses.length, 0, 'a clock time is never an expense amount');
});

test('expense words win over a bare date', () => {
  const expense = only(parse('lights 300 12 dec'));
  assert.equal(expense.details, 'Lights');
  assert.equal(expense.expense_date, '2026-12-12');
});

test('chatter, totals and blank lines are ignored rather than imported', () => {
  const result = parse('Hi\n\ntotal 5000\nthanks');
  assert.equal(result.expenses.length, 0);
  assert.equal(result.events.length, 0);
  assert.equal(result.unrecognizedLines.length, 0);
  assert.deepEqual(result.ignoredLines, ['Hi', 'total 5000', 'thanks']);
});

test('an amount with no purpose is flagged, not guessed', () => {
  const result = parse('500');
  assert.equal(result.expenses.length, 0);
  assert.equal(result.unrecognizedLines.length, 1);
  assert.match(result.unrecognizedLines[0].reason, /Just an amount/);

  const noAmount = parse('next week payment');
  assert.equal(noAmount.expenses.length, 0);
  assert.match(noAmount.unrecognizedLines[0].reason, /no amount was found/);
});

test('one message can carry entries and expenses together', () => {
  const result = parse(
    [
      'Bazar 320 kal',
      '1 jan 2027 Show Academy 8000',
      'paid 1500 lights 15 dec',
      'Hi all',
      '500'
    ].join('\n')
  );
  assert.equal(result.expenses.length, 2);
  assert.deepEqual(
    result.expenses.map((expense) => [expense.details, expense.expense_date, expense.amount]),
    [
      ['Bazar', '2026-12-20', 320],
      ['Lights', '2026-12-15', 1500]
    ]
  );
  assert.equal(result.events.length, 1);
  assert.equal(result.events[0].shoot_date, '2027-01-01');
  assert.equal(result.unrecognizedLines.length, 1);
  assert.equal(result.unrecognizedLines[0].lineNumber, 5, 'the flagged line points at the original message line');
});

test('every expense carries a stable uid and its original wording', () => {
  const result = parse('spent 100 lights\nspent 200 fuel');
  assert.deepEqual(
    result.expenses.map((expense) => expense.uid),
    ['msg-exp-1', 'msg-exp-2']
  );
  assert.deepEqual(
    result.expenses.map((expense) => expense.raw),
    ['spent 100 lights', 'spent 200 fuel']
  );
});

test('bullets, numbering and markdown are stripped before matching', () => {
  const result = parse('- 500 lights 12 dec\n1. 300 makeup 13 dec\n* fuel 200');
  assert.deepEqual(
    result.expenses.map((expense) => [expense.details, expense.amount]),
    [
      ['Lights', 500],
      ['Makeup', 300],
      ['Fuel', 200]
    ]
  );
});

test('the date helper understands the formats people actually paste', () => {
  assert.equal(findDate('12 dec lights', { now: NOW }).ymd, '2026-12-12');
  assert.equal(findDate('Dec 12 lights', { now: NOW }).ymd, '2026-12-12');
  assert.equal(findDate('31-12-26 lights', { now: NOW }).ymd, '2026-12-31');
  assert.equal(findDate('31/12/2026 lights', { now: NOW }).ymd, '2026-12-31');
  assert.equal(findDate('2026-12-31 lights', { now: NOW }).ymd, '2026-12-31');
  assert.equal(findDate('lights aj', { now: NOW }).ymd, '2026-12-19');
  assert.equal(findDate('lights kal', { now: NOW }).ymd, '2026-12-20');
  assert.equal(findDate('no date here', { now: NOW }).ymd, null);
  assert.equal(findDate('31 feb lights', { now: NOW }).ymd, null, 'an impossible date is not a date');
});

test('the amount helper prefers the money that is marked as money', () => {
  assert.equal(findAmount('lights 450').value, 450, 'no marker → the last number');
  assert.equal(findAmount('₹450 2 lights').value, 450, 'marker wins over position');
  assert.equal(findAmount('2 lights ₹450').value, 450);
  assert.equal(findAmount('6:30 pm show').value, null, 'a clock time is not money');
  assert.equal(findAmount('nothing here').value, null);
});

test('a line can be classified on its own, without a message around it', () => {
  assert.equal(classifyLine('spent 450 lights', { now: NOW }).kind, 'expense');
  assert.equal(classifyLine('1 jan 2027 deb', { now: NOW }).kind, 'schedule');
  assert.equal(classifyLine('hello', { now: NOW }).kind, 'unknown');
});

test('a message that is only expenses never fails for "no dated entries"', () => {
  const result = parse('spent 450 lights\nbazar 300');
  assert.equal(result.events.length, 0);
  assert.equal(result.unrecognizedLines.length, 0, 'expenses alone are a complete message');
  assert.equal(result.expenses.length, 2);
});

test('the Bengali flag travels with the parse so the preview can say so', () => {
  assert.equal(parse('বাজার ৩০০').sourceLanguage, 'bn');
  assert.equal(parse('bazar 300').sourceLanguage, 'en');
});

test('a whole expense list pasted from a chat is read line by line', () => {
  const message = [
    'Expenses today',
    '',
    'Rishkaw-30',
    '',
    'Train-10',
    '',
    'Cha badam -20',
    '',
    'Rishkaw-50',
    '',
    'Donate-20',
    '',
    'Kfc - 154',
    '',
    'Commission 2400',
    '',
    'Auto-15',
    '',
    'Putu pocket 4000'
  ].join('\n');

  const result = parse(message);
  assert.deepEqual(
    result.expenses.map((expense) => [expense.details, expense.amount]),
    [
      ['Rishkaw', 30],
      ['Train', 10],
      ['Cha badam', 20],
      ['Rishkaw', 50],
      ['Donate', 20],
      ['Kfc', 154],
      ['Commission', 2400],
      ['Auto', 15],
      ['Putu pocket', 4000]
    ]
  );
  assert.equal(result.expenses.reduce((sum, expense) => sum + expense.amount, 0), 6699);
  assert.equal(result.unrecognizedLines.length, 0, 'nothing is left unread');
  assert.deepEqual(result.ignoredLines, ['Expenses today'], 'the heading is a heading, not an expense');
  assert.ok(
    result.expenses.every((expense) => expense.expense_date === '2026-12-19'),
    'the heading "today" dates the whole list'
  );
  assert.ok(
    result.expenses.every((expense) => expense.assumedToday === false),
    'a date read from the heading is not an assumption'
  );
});

test('"name - price" is an expense even when the name means nothing to us', () => {
  const result = parse('- Kfc - 154\n- Auto-15\n- Rishkaw-30');
  assert.deepEqual(
    result.expenses.map((expense) => [expense.details, expense.amount]),
    [
      ['Kfc', 154],
      ['Auto', 15],
      ['Rishkaw', 30]
    ]
  );
});

test('"Bubu 30" is an expense on its own — no keyword, no list, no dash', () => {
  const bubu = parse('Bubu 30');
  assert.deepEqual(bubu.expenses.map((expense) => [expense.details, expense.amount]), [['Bubu', 30]]);
  assert.equal(bubu.unrecognizedLines.length, 0, 'a name and a price is enough');
  assert.equal(bubu.expenses[0].expense_date, '2026-12-19', 'dated today when the message says nothing');

  assert.deepEqual(parse('Cha badam 20').expenses.map((expense) => [expense.details, expense.amount]), [
    ['Cha badam', 20]
  ]);
  assert.deepEqual(parse('Commission 2400').expenses.map((expense) => [expense.details, expense.amount]), [
    ['Commission', 2400]
  ]);
  assert.deepEqual(parse('- Bubu ₹30').expenses.map((expense) => [expense.details, expense.amount]), [['Bubu', 30]]);

  // a name with a price is an expense; a show with a fee is still a show
  assert.equal(parse('Show Academy 5000').expenses.length, 0);
  assert.equal(parse('Sonarpur 6:30 pm').expenses.length, 0, 'a clock time is not a price');
  assert.equal(parse('Bubu').expenses.length, 0, 'a name with no price is not an expense');
});

test('a keyword-less line rides along inside a list that already has expenses', () => {
  const inList = parse('bazar 300\nKfc 154 cash');
  assert.deepEqual(
    inList.expenses.map((expense) => [expense.details, expense.amount]),
    [
      ['Bazar', 300],
      ['Kfc cash', 154]
    ]
  );

  const alone = parse('Kfc 154 cash');
  assert.equal(alone.expenses.length, 0, 'on its own the price is not at the end, so it is still asked about');
  assert.equal(alone.unrecognizedLines.length, 1);
});

test('an expense in a schedule message never swallows the numbered show lines', () => {
  const message = ['bazar 300', 'December 2026', '- 21 — Shesh Proshno', '- 27 — Cholo Potol Tuli'].join('\n');
  const result = parse(message);
  assert.deepEqual(result.expenses.map((expense) => expense.details), ['Bazar']);
  assert.equal(result.events.length, 2, 'the day-only continuation lines stay entries');
});

test('the shooting-entry box reads only entries, the expense box only expenses', () => {
  const message = ['31/12/27 xyz 1000', 'spent 450 lights', 'Cha badam 20'].join('\n');

  const entries = parseMessage(message, { now: NOW, mode: 'entries' });
  assert.equal(entries.mode, 'entries');
  assert.equal(entries.events.length, 1, 'one dated entry');
  assert.deepEqual(entries.expenses, [], 'no expenses come out of the entry box');
  assert.deepEqual(entries.ignoredLines, ['spent 450 lights', 'Cha badam 20'], 'money lines are left for the other box');

  const expenses = parseMessage(message, { now: NOW, mode: 'expenses' });
  assert.equal(expenses.mode, 'expenses');
  assert.deepEqual(expenses.events, [], 'no entries come out of the expense box');
  assert.deepEqual(
    expenses.expenses.map((expense) => [expense.details, expense.amount, expense.expense_date]),
    [
      // in the expense box a dated price line is money spent that day
      ['Xyz', 1000, '2027-12-31'],
      ['Lights', 450, NOW_YMD],
      ['Cha badam', 20, NOW_YMD]
    ]
  );
  assert.deepEqual(expenses.unrecognizedLines, [], 'nothing here is a broken line');

  const both = parseMessage(message, { now: NOW });
  assert.equal(both.mode, 'both');
  assert.equal(both.events.length, 1);
  assert.equal(both.expenses.length, 2);
});

test('"31/12/27 xyz 1000" is a dated entry called xyz with a ₹1,000 payment', () => {
  const result = parseMessage('31/12/27 xyz 1000', { now: NOW, mode: 'entries' });
  assert.equal(result.events.length, 1);
  const [event] = result.events;
  assert.equal(event.shoot_date, '2027-12-31', 'DD/MM/YY, in full');
  assert.match(event.title, /^xyz/, 'the price is not part of the title');
  assert.equal(event.fee, 1000, 'the price becomes the payment amount');

  // the same line through the expense box is money spent on that date — the
  // box decides what the line means
  const asExpense = parseMessage('31/12/27 xyz 1000', { now: NOW, mode: 'expenses' });
  assert.deepEqual(
    asExpense.expenses.map((expense) => [expense.details, expense.amount, expense.expense_date]),
    [['Xyz', 1000, '2027-12-31']]
  );
  assert.deepEqual(asExpense.events, [], 'still no entries from the expense box');
});

test('a hand-typed expense list with short prices is read in full', () => {
  const message = ['Ghh 43', '', 'Hhg 45', '', 'Vhh 54', '', 'Hh43'].join('\n');
  const result = parseMessage(message, { now: NOW, mode: 'expenses' });
  assert.deepEqual(
    result.expenses.map((expense) => [expense.details, expense.amount]),
    [
      ['Ghh', 43],
      ['Hhg', 45],
      ['Vhh', 54],
      ['Hh', 43]
    ],
    'two-digit prices and a price glued to the name both count'
  );
  assert.deepEqual(result.unrecognizedLines, [], 'nothing to warn about here');
});

test('the expense box reports the lines it could not read', () => {
  const result = parseMessage(['Nonsense here', '500', 'Kfc 154'].join('\n'), { now: NOW, mode: 'expenses' });
  assert.deepEqual(result.expenses.map((expense) => [expense.details, expense.amount]), [['Kfc', 154]]);
  assert.deepEqual(
    result.unrecognizedLines.map((line) => [line.lineNumber, line.text]),
    [
      [1, 'Nonsense here'],
      [2, '500']
    ],
    'the unreadable lines are named, not dropped'
  );
  assert.ok(result.unrecognizedLines.every((line) => line.reason), 'each with a reason');
});

test('"31/01 djdj 7000" fills the date, the title and the payment — and keeps the year out of the title', () => {
  const result = parseMessage('31/01 djdj 7000', { now: NOW, mode: 'entries' });
  assert.equal(result.events.length, 1);
  const [event] = result.events;
  assert.equal(event.shoot_date, '2027-01-31', '31 January (day first)');
  assert.equal(event.title, 'djdj', 'no year bracketed onto the name');
  assert.equal(event.fee, 7000, 'the price is the payment amount');

  // a venue is still worth keeping, the year is not
  const withVenue = parseMessage('29 Dec 2026 — Sonarpur, 6:30 pm — Some Show', { now: NOW, mode: 'entries' });
  assert.equal(withVenue.events[0].title, 'Some Show (Sonarpur)');
  assert.doesNotMatch(withVenue.events[0].title, /20\d\d/, 'the date already says the year');
});

test('the expense box reads a dated line, a glued price and a plain price', () => {
  const message = ['20/12 Hhh 555', '', 'Bhh45', '', 'Hj55'].join('\n');
  const result = parseMessage(message, { now: NOW, mode: 'expenses' });

  assert.deepEqual(
    result.expenses.map((expense) => [expense.details, expense.amount, expense.expense_date]),
    [
      ['Hhh', 555, '2026-12-20'], // the date on the line, not today
      ['Bhh', 45, NOW_YMD],
      ['Hj', 55, NOW_YMD]
    ]
  );
  assert.deepEqual(result.unrecognizedLines, []);
  assert.deepEqual(result.ignoredLines, []);

  // the month-name form works the same way
  const named = parseMessage('20 Dec Hhh 555', { now: NOW, mode: 'expenses' });
  assert.deepEqual(
    named.expenses.map((expense) => [expense.details, expense.amount, expense.expense_date]),
    [['Hhh', 555, '2026-12-20']]
  );

  // and the shooting box still reads that line as a show entry
  const entries = parseMessage('20/12 Hhh 555', { now: NOW, mode: 'entries' });
  assert.deepEqual(entries.expenses, [], 'no expenses from the entry box');
  assert.equal(entries.events.length, 1, 'it is an entry there');
});

test('a date on a line of its own dates every expense under it', () => {
  // the user's shape: a date, a blank line, then the expenses
  const message = ['01/01', '', 'Ghh 45', '', 'Ghhj 66'].join('\n');
  const result = parseMessage(message, { now: NOW, mode: 'expenses' });

  assert.deepEqual(
    result.expenses.map((expense) => [expense.details, expense.amount, expense.expense_date]),
    [
      ['Ghh', 45, '2027-01-01'],
      ['Ghhj', 66, '2027-01-01']
    ],
    'both expenses carry the date above them, not today'
  );
  assert.deepEqual(
    result.expenses.map((expense) => expense.assumedToday),
    [false, false],
    'the date was in the message, so nothing is assumed'
  );
  assert.deepEqual(result.unrecognizedLines, [], 'the date line is not reported as unreadable');
  assert.deepEqual(result.ignoredLines, ['01/01'], 'the date line itself is not an expense');

  // a later date takes over for the lines below it
  const twoDates = parseMessage(['01/01', 'Ghh 45', '02/02', 'Ghhj 66'].join('\n'), { now: NOW, mode: 'expenses' });
  assert.deepEqual(
    twoDates.expenses.map((expense) => [expense.details, expense.amount, expense.expense_date]),
    [
      ['Ghh', 45, '2027-01-01'],
      ['Ghhj', 66, '2027-02-02']
    ]
  );

  // a date with a weekday, a label, or a month name is still just a date
  const headers = [
    ['Monday 01/01', '2027-01-01'],
    ['Date: 01/01', '2027-01-01'],
    ['1 Jan', '2027-01-01'],
    ['01/01/27', '2027-01-01'],
    ['25/12', '2026-12-25'],
    ['আজ', NOW_YMD]
  ];
  for (const [header, expected] of headers) {
    const dated = parseMessage([header, 'Ghh 45'].join('\n'), { now: NOW, mode: 'expenses' });
    assert.deepEqual(
      dated.expenses.map((expense) => [expense.details, expense.amount, expense.expense_date]),
      [['Ghh', 45, expected]],
      `"${header}" dates the line under it`
    );
  }

  // a line that carries a price as well is an expense, not a heading
  const inline = parseMessage('01/01 Ghh 45', { now: NOW, mode: 'expenses' });
  assert.deepEqual(
    inline.expenses.map((expense) => [expense.details, expense.amount, expense.expense_date]),
    [['Ghh', 45, '2027-01-01']]
  );

  // "Expenses today" still works as a heading, and a date line after it wins
  const heading = parseMessage(['Expenses today', 'Ghh 45', '02/02', 'Ghhj 66'].join('\n'), {
    now: NOW,
    mode: 'expenses'
  });
  assert.deepEqual(
    heading.expenses.map((expense) => [expense.details, expense.amount, expense.expense_date]),
    [
      ['Ghh', 45, NOW_YMD],
      ['Ghhj', 66, '2027-02-02']
    ]
  );
});
