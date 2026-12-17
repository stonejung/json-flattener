import { readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs';

const inDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';

const files = readdirSync(inDir);
let inName = files[0];
for (let i = 0; i < files.length; i++) {
  if (files[i].endsWith('.in')) { inName = files[i]; break; }
}
const outName = inName.endsWith('.in') ? inName.slice(0, -3) + '.out' : inName + '.out';

const rows = JSON.parse(readFileSync(inDir + '/' + inName, 'utf8'));

const NEED_QUOTE = /[",\n\r]/;

function escapeText(s) {
  // Short strings: indexOf scans beat the regex. Long strings: one regex
  // scan beats four indexOf scans when no special character is present.
  if (s.length > 64) {
    if (!NEED_QUOTE.test(s)) return s;
    if (s.indexOf('"') !== -1) s = s.replaceAll('"', '""');
    return '"' + s + '"';
  }
  const q = s.indexOf('"');
  if (q === -1 && s.indexOf(',') === -1 && s.indexOf('\n') === -1 && s.indexOf('\r') === -1) return s;
  if (q !== -1) s = s.replaceAll('"', '""');
  return '"' + s + '"';
}

function escapeArray(s) {
  // JSON.stringify text never holds a raw LF or CR.
  if (s.indexOf('"') !== -1) return '"' + s.replaceAll('"', '""') + '"';
  if (s.indexOf(',') !== -1) return '"' + s + '"';
  return s;
}

// A trie of key paths: each distinct path is one node, created once, so a
// repeated nested path costs one dictionary lookup per key instead of
// building and hashing its whole dotted name for every row. A leaf node
// gets an id the first time it names a column. Per row we keep flat
// [nodeId, escapedCell] pairs; null and empty-string cells name their
// column but store nothing, since they print exactly like a missing field.
const root = { ch: Object.create(null), id: -1, name: '' };
const nodes = [];
const rowPairs = new Array(rows.length);

function walk(obj, node, pairs) {
  for (const key in obj) {
    const v = obj[key];
    let child = node.ch[key];
    if (child === undefined) {
      child = { ch: Object.create(null), id: -1, name: node === root ? key : node.name + '.' + key };
      node.ch[key] = child;
    }
    const t = typeof v;
    if (t === 'object') {
      if (v === null) {
        if (child.id === -1) { child.id = nodes.length; nodes.push(child); }
        continue;
      }
      if (!Array.isArray(v)) { walk(v, child, pairs); continue; }
      if (child.id === -1) { child.id = nodes.length; nodes.push(child); }
      pairs.push(child.id, escapeArray(JSON.stringify(v)));
    } else if (t === 'string') {
      if (child.id === -1) { child.id = nodes.length; nodes.push(child); }
      if (v !== '') pairs.push(child.id, escapeText(v));
    } else if (t === 'number') {
      if (child.id === -1) { child.id = nodes.length; nodes.push(child); }
      pairs.push(child.id, '' + v);
    } else {
      if (child.id === -1) { child.id = nodes.length; nodes.push(child); }
      pairs.push(child.id, v ? 'true' : 'false');
    }
  }
}

for (let i = 0; i < rows.length; i++) {
  const pairs = [];
  walk(rows[i], root, pairs);
  rowPairs[i] = pairs;
}

// Merge nodes by full name: a dotted key and the same nested path are one
// column. Sort the unique names (default string order), then map each
// node id to its column index.
const byName = Object.create(null);
const cols = [];
for (let i = 0; i < nodes.length; i++) {
  const nm = nodes[i].name;
  if (byName[nm] === undefined) { byName[nm] = 1; cols.push(nm); }
}
cols.sort();
const nCols = cols.length;
const indexOfName = Object.create(null);
for (let i = 0; i < nCols; i++) indexOfName[cols[i]] = i;
const finalIdx = new Int32Array(nodes.length);
for (let i = 0; i < nodes.length; i++) finalIdx[i] = indexOfName[nodes[i].name];

const headerParts = new Array(nCols);
for (let i = 0; i < nCols; i++) headerParts[i] = escapeText(cols[i]);

const commaRuns = [''];
function commas(k) {
  let s = commaRuns[k];
  if (s === undefined) { s = ','.repeat(k); commaRuns[k] = s; }
  return s;
}

const lines = new Array(rows.length + 1);
lines[0] = headerParts.join(',');
for (let r = 0; r < rows.length; r++) {
  const pairs = rowPairs[r];
  const m = pairs.length >> 1;
  if (m === 0) {
    lines[r + 1] = nCols > 1 ? commas(nCols - 1) : '';
    continue;
  }
  if (m * 2 >= nCols) {
    // Dense row: drop each cell straight into its column slot (holes join
    // as empty fields) and skip sorting altogether.
    const parts = new Array(nCols);
    for (let i = 0; i < m; i++) parts[finalIdx[pairs[i * 2]]] = pairs[i * 2 + 1];
    lines[r + 1] = parts.join(',');
    continue;
  }
  // Sparse row: sort the few present cells by column index (insertion sort
  // for the usual handful, native sort beyond that so a wide row in
  // reverse order cannot go quadratic), then emit runs of commas for the
  // empty fields between them.
  const idxs = new Int32Array(m);
  const order = new Int32Array(m);
  for (let i = 0; i < m; i++) { idxs[i] = finalIdx[pairs[i * 2]]; order[i] = i; }
  if (m <= 48) {
    for (let i = 1; i < m; i++) {
      const o = order[i];
      const iv = idxs[o];
      let j = i - 1;
      while (j >= 0 && idxs[order[j]] > iv) { order[j + 1] = order[j]; j--; }
      order[j + 1] = o;
    }
  } else {
    const arr = Array.from(order);
    arr.sort((a, b) => idxs[a] - idxs[b]);
    for (let i = 0; i < m; i++) order[i] = arr[i];
  }
  const sink = [];
  let prev = -1;
  for (let i = 0; i < m; i++) {
    const o = order[i];
    const idx = idxs[o];
    if (prev === -1) { if (idx > 0) sink.push(commas(idx)); }
    else sink.push(commas(idx - prev));
    sink.push(pairs[o * 2 + 1]);
    prev = idx;
  }
  const tail = nCols - 1 - prev;
  if (tail > 0) sink.push(commas(tail));
  lines[r + 1] = sink.join('');
}

mkdirSync(outDir, { recursive: true });
writeFileSync(outDir + '/' + outName, lines.join('\n') + '\n');
