#!/usr/bin/env node
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

// Render the settings component without mounting effects or making network requests.
const react = {
  createElement: (type, props, ...children) => ({ type, props, children }),
  useState: (initial) => [initial, () => {}],
  useCallback: (callback) => callback,
  useEffect: () => {},
};
let client;
runInNewContext(readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8'), {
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
