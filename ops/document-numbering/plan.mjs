import { readFile, writeFile } from 'node:fs/promises';

const collections = [
  ['sales', () => 'SO'],
  ['invoices', () => 'INV'],
  ['quotes', () => 'QT'],
  ['billing30', () => 'BN'],
  ['creditNotes', () => 'CN'],
  ['orders', row => /^(PI|PO)(?:\b|_)/i.exec(row.type || row.number || '')?.[1].toUpperCase()],
  ['goodsReceipts', () => 'GR'],
  ['branchMoves', () => 'BF'],
  ['stockIssues26', () => 'GI']
];

const companyCodes = new Map([
  ['13store', '13Store'],
  ['droneinno', 'DroneInno'], ['droneinnovation', 'DroneInno']
]);

const bangkokDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit'
});

function validDay(year, month, day) {
  if (year >= 2400) year -= 543;
  if (year < 1900 || year > 2399 || month < 1 || month > 12 || day < 1 || day > 31) return '';
  const iso = new Date(Date.UTC(year, month - 1, day)).toISOString().slice(0, 10);
  return Number(iso.slice(5, 7)) === month ? iso : '';
}

function parseDay(text) {
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T ])/.exec(text || '');
  if (iso) return validDay(+iso[1], +iso[2], +iso[3]);
  const local = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:$|[\s,])/.exec(text || '');
  return local ? validDay(+local[3], +local[2], +local[1]) : '';
}

function issueDate(row) {
  const timestamps = [row.timestamp, row.at, row.createdAt];
  for (const timestamp of timestamps) {
    if (!/T.*(?:Z|[+-]\d{2}:?\d{2})$/i.test(timestamp || '')) continue;
    const time = Date.parse(timestamp);
    if (Number.isFinite(time)) return { day: parseDay(row.isoDate) || bangkokDay.format(time), time };
  }
  const day = parseDay(row.isoDate) || parseDay(row.date);
  if (day) return { day, time: Date.parse(day) };
  const millis = /^(?:SO|QT|INV|INC|GR|GI|ISS)-([0-9]{13})(?:$|[-. ])/.exec(row.id || '');
  if (!millis) return { day: '', time: 0 };
  const time = Number(millis[1]);
  return { day: bangkokDay.format(time), time };
}

export function planDocumentNumbers(db) {
  const candidates = [];
  const blockers = [];
  const add = (collection, row, prefix, sourceId = row.id ?? row.number) => {
    const legacyNumber = String(sourceId ?? '').trim();
    const company = companyCodes.get(String(row.company || '').toLowerCase().replace(/[\s.-]/g, ''));
    const { day, time } = issueDate(row);
    const missing = [
      !legacyNumber && 'legacy number', !prefix && 'document type', !company && 'issuing company', !day && 'issue date'
    ].filter(Boolean);
    if (missing.length) {
      blockers.push({ collection, legacyNumber, issue: 'Missing or unsupported ' + missing.join(', ') });
      return;
    }
    candidates.push({ collection, legacyNumber, company, day, time, prefix });
  };
  for (const [collection, prefixFor] of collections) {
    const rows = db[collection] ?? [];
    if (!Array.isArray(rows)) throw Error(collection + ' must be an array');
    for (const row of rows) {
      const sourceId = collection === 'orders' ? row.number ?? row.id : row.id;
      add(collection, row, prefixFor(row), sourceId);
      if (collection === 'quotes' || collection === 'invoices') {
        for (const entry of row.history28 ?? []) {
          const previous = entry.previous;
          if (!previous?.id) continue;
          // An invoice can reuse its identifier across revisions.
          if (previous.id !== row.id) add(collection, previous, prefixFor(previous), previous.id);
        }
      }
      if (collection === 'sales') {
        if (row.lines?.some(line => !line.service)) {
          add('deliveryNotes', row, 'DO', row.id ? 'DO-' + row.id.replace(/^SO-/, '') : '');
        }
        for (const claim of row.warrantyClaims ?? []) {
          add('warrantyClaims', { company: row.company, timestamp: claim.at, date: claim.date }, 'WR', claim.id);
        }
      }
    }
  }
  const sales = new Map((db.sales ?? []).map(sale => [sale.id, sale]));
  for (const adjustment of db.returns ?? []) {
    if (!(Number(adjustment.amount) > 0) || adjustment.creditPolicy === 'void-only') continue;
    const sale = sales.get(adjustment.sale);
    if (!sale?.lines?.[adjustment.line]) {
      blockers.push({ collection: 'legacyCreditNotes', legacyNumber: adjustment.id, issue: 'Missing source sale or line' });
      continue;
    }
    add('legacyCreditNotes', { company: sale.company, timestamp: adjustment.at, date: adjustment.date },
      'CN', adjustment.id ? 'CN-' + adjustment.id.replace(/^RET-/, '') : '');
  }
  const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
  candidates.sort((a, b) => compare(a.day, b.day) || a.time - b.time ||
    compare(a.legacyNumber, b.legacyNumber) || compare(a.collection, b.collection));
  const seen = new Set();
  const counters = new Map();
  const mapping = [];
  for (const { collection, legacyNumber, company, day, prefix } of candidates) {
    const identity = JSON.stringify([collection, legacyNumber]);
    if (seen.has(identity)) {
      blockers.push({ collection, legacyNumber, issue: 'Duplicate legacy number in this document collection' });
      continue;
    }
    seen.add(identity);
    const series = prefix + (company === 'DroneInno' ? '-DN-' : '') + day.slice(0, 7).replace('-', '');
    const next = (counters.get(series) || 0) + 1;
    counters.set(series, next);
    if (next > 9999) {
      blockers.push({ collection, legacyNumber, issue: 'Monthly sequence exceeds 9999' });
      continue;
    }
    mapping.push({ collection, company, issueDate: day, legacyNumber, newNumber: series + String(next).padStart(4, '0') });
  }
  return { mapping, blockers };
}

const columns = ['collection', 'company', 'issueDate', 'legacyNumber', 'newNumber'];
function csvValue(value) {
  let text = String(value ?? '');
  if (/^[\s]*[=+@-]|^[\t\r\n]/.test(text)) text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}

const [sourcePath, outputPrefix] = process.argv.slice(2);
if (sourcePath && outputPrefix) {
  const source = JSON.parse(await readFile(sourcePath, 'utf8'));
  if (!source || typeof source !== 'object' || Array.isArray(source) ||
    !['sales', 'invoices', 'quotes'].some(collection => Array.isArray((source.db ?? source)[collection]))) {
    throw Error('Expected a POS backup containing document collections');
  }
  const plan = planDocumentNumbers(source.db ?? source);
  const csv = [columns.join(','), ...plan.mapping.map(row => columns.map(column => csvValue(row[column])).join(','))];
  await writeFile(outputPrefix + '.csv', '\uFEFF' + csv.join('\r\n') + '\r\n', { flag: 'wx' });
  await writeFile(outputPrefix + '.json', JSON.stringify(plan, null, 2) + '\n', { flag: 'wx' });
  console.log(`${plan.mapping.length} proposed mappings, ${plan.blockers.length} blockers; no source records changed.`);
  if (plan.blockers.length) process.exitCode = 2;
}
