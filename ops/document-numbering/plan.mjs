import { readFile, writeFile } from 'node:fs/promises';

import '../../dist/document-numbering.js';
export const { planDocumentNumbers } = globalThis.posDocumentNumbers;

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
