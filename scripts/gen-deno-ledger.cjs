#!/usr/bin/env node
/**
 * Regenerates the Deno ports used by supabase/functions/simulate-ledger from
 * their browser sources so server-side simulation and browser fallback share
 * identical 12-master and strategy-decision logic:
 *
 *   src/lib/masterAnalysis.ts   -> simulate-ledger/masterAnalysis.ts
 *   src/lib/tradeSimulator.ts   -> simulate-ledger/tradeSimulator.ts
 *
 * masterAnalysis.ts has one type-only import from ./stockData; tradeSimulator.ts
 * has no imports at all. Both ports are a header + the source verbatim.
 *
 * Run after editing either browser source:
 *   node scripts/gen-deno-ledger.cjs
 */
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const destDir = path.join(root, 'supabase/functions/simulate-ledger');

const port = (srcRel, destName, transform) => {
  const src = fs.readFileSync(path.join(root, srcRel), 'utf8');
  const out = `// GENERATED FILE — do not edit by hand.\n` +
    `// Regenerate with scripts/gen-deno-ledger.cjs (mirrors ${srcRel}).\n\n` +
    transform(src);
  fs.writeFileSync(path.join(destDir, destName), out, 'utf8');
  console.log(`wrote ${destName} (${out.split('\n').length} lines)`);
};

const importLine = "import { StockData, Stock } from './stockData';";
port('src/lib/masterAnalysis.ts', 'masterAnalysis.ts', src => {
  if (!src.includes(importLine)) throw new Error('expected stockData import not found');
  return src.replace(importLine, `// Local equivalents of src/lib/stockData.ts types (type-only in browser).
export interface StockData {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface Stock {
  symbol: string;
  name: string;
  sector: string;
  price: number;
  change: number;
  changePercent: number;
  volume: number;
  marketCap: string;
  pe: number;
  week52High: number;
  week52Low: number;
}`);
});

port('src/lib/tradeSimulator.ts', 'tradeSimulator.ts', src => src);
