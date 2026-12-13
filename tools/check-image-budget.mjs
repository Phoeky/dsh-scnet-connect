#!/usr/bin/env node
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { REQUEST_IMAGE_BUDGETS } from '../lib/scnet-image-budget.js';

const required = [
  'maxRequestImageBytes',
  'requestImageBudgetCount',
  'requestImagePixelBudget',
  'requestImageMaxBytes',
];
for (const key of required) {
  assert.ok(Number.isSafeInteger(REQUEST_IMAGE_BUDGETS[key]) && REQUEST_IMAGE_BUDGETS[key] > 0,
    `${key} must be provided as a positive safe integer`);
}

// Match dsh-llm-pi-ai's resolveImageRequestBudget base64 allocation: four
// base64 chars carry three raw bytes. Missing requestImageBudgetCount used to
// make this arithmetic NaN and later fail attachment validation on maxImageBytes.
const allocatedBytes = Math.floor(
  REQUEST_IMAGE_BUDGETS.maxRequestImageBytes / REQUEST_IMAGE_BUDGETS.requestImageBudgetCount / 4,
) * 3;
const maxImageBytes = Math.min(allocatedBytes, REQUEST_IMAGE_BUDGETS.requestImageMaxBytes);
assert.ok(Number.isSafeInteger(maxImageBytes) && maxImageBytes > 0,
  'effective per-image maxImageBytes must be a positive safe integer');
assert.equal(maxImageBytes, 786_432);

const entry = fs.readFileSync(new URL('../lib/index.js', import.meta.url), 'utf8');
assert.match(entry, /import \{ REQUEST_IMAGE_BUDGETS \} from '\.\/scnet-image-budget\.js';/,
  'provider entry must import the tested image budgets');
assert.match(entry, /\.\.\.REQUEST_IMAGE_BUDGETS,\s*piProvider: provider,/,
  'provider profile must spread the tested image budgets');

console.log(`✓ 图片预算字段完整、接入 PiAi profile 且有效；有效 maxImageBytes=${maxImageBytes}`);
