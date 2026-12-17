#!/usr/bin/env node
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

// Render the settings component without mounting effects or making network requests.
const react = {
  createElement: (type, props, ...children) => ({ type, props, children }),
  useState: (initial) => [initial?.loading === true ? { ...initial, loading: false } : initial, () => {}],
  useCallback: (callback) => callback,
  useEffect: () => {},
  useRef: (value) => ({ current: value }),
};
let client;
runInNewContext(readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8'), {
  Date: class extends Date {
    static now() { return Date.parse('2026-12-17T10:00:00+08:00'); }
  },
  window: { __ModuleLoader__: { load: ({ factory }) => {
    client = factory((name) => {
      assert.equal(name, 'react');
      return react;
    });
  } } },
});

let SettingsCard;
client.apply({
  effect: (setup) => setup(),
  slots: {
    inject: (_slot, setup) => setup(),
    register: (options, component) => {
      if (options.name === 'settings.section') SettingsCard = component;
    },
  },
});
assert.equal(typeof SettingsCard, 'function');
const tree = SettingsCard();
function elements(node) {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  return [node, ...(node.children || []).flatMap(elements)];
}
const nodes = elements(tree);
const link = nodes.find((node) => node.type === 'a' && node.children.includes('去 GitHub 点 ⭐'));
assert.ok(link, 'Settings header contains the GitHub support link');
assert.equal(link.props.href, 'https://github.com/Phoeky/dsh-scnet-connect');
assert.equal(link.props.target, '_blank');
assert.ok(link.props.rel.split(' ').includes('noopener'));
assert.ok(link.props.rel.split(' ').includes('noreferrer'));
assert.ok(nodes.some((node) => node.type === 'button' && node.children.includes('刷新模型')));
console.log('Client settings GitHub link checks passed.');

const benefitsComponent = nodes.find((node) => typeof node.type === 'function' && node.type.name === 'BenefitsGroup');
assert.ok(benefitsComponent);
const benefitsTree = benefitsComponent.type({ data: { benefits: {
  available: true,
  accounts: ['account-a', 'account-b'].map((accountId) => ({
    accountId,
    activities: [{ id: 'daily', hasResource: true, claimed: true }],
  })),
} } });
const claimedLabels = elements(benefitsTree).filter((node) => node.children?.includes('✓ 今日已领取'));
assert.equal(claimedLabels.length, 2);
for (const label of claimedLabels) {
  assert.equal(label.props.style.whiteSpace, 'nowrap');
  assert.equal(label.props.style.flexShrink, 0);
  const actions = elements(benefitsTree).find((node) => node.children?.includes(label));
  assert.equal(actions.props.style.flex, '0 0 auto');
  assert.equal(actions.props.style.flexDirection, 'column');
}
console.log('Claimed badges keep their width in multi-account action columns.');

const activeList = [
  { model: 'SCNet-Max', balance: 30000000, expireTime: '2026-12-24 23:59:59' },
  { model: 'GLM-5.3-Flash', balance: 10000000, purchaseCount: 10000000 },
  { model: 'SCNet-Max', balance: 20000000, expireTime: '2026-12-17 23:59:59' },
  { model: 'SCNet-Max', balance: 363000, expireTime: '2026-12-17T23:59:59' },
  { model: 'SCNet-Max', balance: 60000000, expireTime: '2026-12-18T10:00:01+08:00' },
  { model: 'SCNet-Max', balance: 0, expireTime: '2026-12-17T12:00:00+08:00' },
];
for (const multi of [false, true]) {
  const groupedTree = benefitsComponent.type({ data: { benefits: {
    available: true,
    credits: { activeList },
    accounts: (multi ? ['a', 'b'] : ['a']).map((accountId) => ({ accountId, credits: { activeList } })),
  } } });
  const rows = elements(groupedTree).filter((node) => node.type === 'div' && node.props?.key === 'SCNet-Max');
  assert.equal(rows.length, multi ? 2 : 1);
  for (const row of rows) {
    const text = row.children.join('');
    assert.equal(text.split('SCNet-Max').length - 1, 1);
    assert.equal(text, 'SCNet-Max：余1.1 亿；即将到期2036.3 万（至 12月17日）');
  }
  const otherRows = elements(groupedTree).filter((node) => node.props?.key === 'GLM-5.3-Flash');
  assert.equal(otherRows.length, multi ? 2 : 1);
  assert.equal(otherRows[0].children.join(''), 'GLM-5.3-Flash：余1000 万');
}
console.log('Credit details are grouped into separate model rows for single and multiple accounts.');
