#!/usr/bin/env node
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

// Render the settings component without mounting effects or making network requests.
const react = {
  createElement: (type, props, ...children) => ({ type, props, children }),
  useState: (initial) => {
    const value = typeof initial === 'function' ? initial() : initial;
    return [value?.loading === true ? { ...value, loading: false } : value, () => {}];
  },
  useCallback: (callback) => callback,
  useEffect: () => {},
  useRef: (value) => ({ current: value }),
};
let client;
const clientSource = readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8')
  .replace('exports.apply = apply;', 'exports.__test = { composerBadgeView, publishStatus }; exports.apply = apply;');
runInNewContext(clientSource, {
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

const realNameActivity = {
  id: 'daily-realname',
  title: '每日免费领 3000 万 Tokens',
  hasResource: true,
  claimed: false,
  eligible: false,
  needsRealName: true,
  eligibilityReason: '请在「设置-账户」完成实名认证后领取。',
  realNameHint: '每日签到免费额度需要先完成实名认证',
};
for (const multi of [false, true]) {
  const realNameTree = benefitsComponent.type({
    data: {
      benefits: {
        available: true,
        totalNeedsRealName: multi ? 2 : 1,
        totalClaimableCount: 0,
        activities: [realNameActivity],
        accounts: (multi ? ['a', 'b'] : ['a']).map((accountId) => ({
          accountId,
          needsRealName: true,
          realNameHint: '每日签到免费额度需要先完成实名认证',
          activities: [realNameActivity],
        })),
      },
    },
  });
  const realNameNodes = elements(realNameTree);
  assert.equal(realNameNodes.some((node) => node.children?.includes('需实名认证')), false, 'no separate real-name badge');
  const claimButtons = realNameNodes.filter(
    (node) => node.type === 'button' && node.children?.includes('立即领取'),
  );
  assert.equal(claimButtons.length, multi ? 2 : 1, 'original claim button stays in place');
  for (const button of claimButtons) {
    assert.equal(button.props.disabled, true, 'unverified claim button is disabled');
    assert.equal(button.props.title, '每日签到免费额度需要先完成实名认证');
  }
  assert.equal(
    realNameNodes.some((node) => Array.isArray(node.children) && node.children.join('').includes('请打开 SCNet 客户端')),
    false,
    'no long real-name guidance prompt',
  );
  const verifyLinks = realNameNodes.filter(
    (node) =>
      node.type === 'a' &&
      node.props?.href === 'https://www.scnet.cn/ui/console/index.html#/personal/system-safe?entry=identity',
  );
  assert.equal(verifyLinks.length, multi ? 2 : 1, 'real-name verification link stays beside the claim button');
  for (const link of verifyLinks) {
    assert.equal(link.props.target, '_blank');
    assert.ok(link.props.rel.split(' ').includes('noopener'));
    assert.equal(link.children.includes('前往实名认证 ↗'), true);
  }
}
console.log('Real-name check keeps the original claim button disabled with a short tooltip and verification link.');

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

const catalogComponent = nodes.find((node) => typeof node.type === 'function' && node.type.name === 'CatalogGroup');
assert.ok(catalogComponent);
const catalogTree = catalogComponent.type({
  data: {
    models: [
      { id: 'SCNet-Max', priceLabel: 'free', reasoning: true, input: ['text', 'image'], contextWindow: 1048576, maxTokens: 131072 },
    ],
    catalog: { freeOnly: true, source: 'gateway' },
  },
});
const catalogNodes = elements(catalogTree);
assert.ok(
  catalogNodes.some((node) => node.children?.includes('1M ctx · 128K out') && node.props?.title === '1048576 ctx / 131072 out'),
  'Model window sizes render in compact human-readable form with exact tooltip',
);
assert.ok(
  catalogNodes.some((node) => typeof node.type === 'function' && node.type.name === 'ToggleSwitch'),
  'CatalogGroup uses ToggleSwitch for freeOnly toggle',
);

const usageComponent = nodes.find((node) => typeof node.type === 'function' && node.type.name === 'UsageGroup');
assert.ok(usageComponent);
const usageTree = usageComponent.type({
  data: {
    usage: {
      enabled: true,
      requests: 12,
      promptTokens: 2_500_000,
      outputTokens: 150_000,
      cacheHitRate: 0.725,
    },
  },
});
const usageNodes = elements(usageTree);
assert.ok(usageNodes.some((node) => node.children?.includes('2.50M')), 'UsageGroup renders prompt metric tile');
assert.ok(usageNodes.some((node) => node.children?.includes('0.150M')), 'UsageGroup renders output metric tile');
assert.ok(usageNodes.some((node) => node.children?.includes('72.5%')), 'UsageGroup renders cache hit rate metric tile');
console.log('Catalog compact window formatting and Usage KPI metric tiles checks passed.');

const loginComponent = nodes.find((node) => typeof node.type === 'function' && node.type.name === 'LoginGroup');
const statusBadgesComponent = nodes.find((node) => typeof node.type === 'function' && node.type.name === 'StatusBadges');
assert.ok(loginComponent && statusBadgesComponent);
const firstRunData = {
  registered: true,
  credential: {
    source: 'unavailable',
    error: '还没有完成登录：请在设置页用手机号登录 SCNet。',
  },
  login: { phase: 'idle', accounts: [] },
};
const firstRunLoginNodes = elements(loginComponent.type({ data: firstRunData }));
assert.equal(
  firstRunLoginNodes.some((node) => node.props?.key === 'credential-error'),
  false,
  'First-run unauthenticated state hides missing credential error',
);
const firstRunBadgesNodes = elements(statusBadgesComponent.type({ data: firstRunData }));
assert.ok(firstRunBadgesNodes.some((node) => node.children?.includes('待登录')), 'First-run badge shows 待登录 instead of error');
assert.equal(
  firstRunBadgesNodes.some((node) => node.children?.includes('凭据不可用')),
  false,
  'First-run badge does not show 凭据不可用 warning',
);

const configBadgeNodes = elements(
  statusBadgesComponent.type({ data: { ...firstRunData, credential: { source: 'config', maskedKey: 'sk-…' } } }),
);
assert.ok(configBadgeNodes.some((node) => node.children?.includes('配置 apiKey')));
console.log('First-run unauthenticated UI suppression checks passed.');

const routedStatus = {
  ...firstRunData,
  account: { id: 'pref-1', userName: 'acapuk29if' },
  credential: { source: 'login', maskedKey: 'sk-…' },
  benefits: {
    available: true,
    totalClaimableCount: 0,
    accountRoutingMode: 'preferred-first',
    routing: {
      selectedAccountId: 'pref-1',
      selectedLabel: 'acpm79vqc1',
      failover: false,
    },
  },
};
const preferredBadge = client.__test.composerBadgeView(routedStatus, false);
assert.equal(preferredBadge.label, 'SCNet · acpm79vqc1');
assert.ok(preferredBadge.title.includes('当前使用首选账号「acpm79vqc1」'));
const failoverBadge = client.__test.composerBadgeView({
  ...routedStatus,
  benefits: {
    ...routedStatus.benefits,
    routing: { ...routedStatus.benefits.routing, selectedAccountId: 'acc-2', selectedLabel: 'acc-two', failover: true },
  },
}, false);
assert.equal(failoverBadge.label, 'SCNet · acc-two');
assert.ok(failoverBadge.title.includes('已自动切换至「acc-two」'));

client.__test.publishStatus(routedStatus);
const badgeGate = (() => {
  let gate;
  client.apply({
    effect: (setup) => setup(),
    slots: {
      inject: (_slot, setup) => setup(),
      register: (options, component) => {
        if (options.name === 'conversation.input.right') gate = component;
      },
    },
  });
  return gate;
})();
assert.ok(badgeGate);
const badgeElement = badgeGate({ useProjection: () => ({ next: { provider: 'scnet' } }) });
const badgeButton = badgeElement.type(badgeElement.props);
assert.ok(elements(badgeButton).some((node) => node.children?.includes('SCNet · acpm79vqc1')));
console.log('Composer badge follows routed account and shared status updates.');

const realNameBadge = client.__test.composerBadgeView(
  {
    ...routedStatus,
    benefits: { ...routedStatus.benefits, totalNeedsRealName: 1 },
  },
  false,
);
assert.equal(realNameBadge.label, 'SCNet · acpm79vqc1');
assert.equal(realNameBadge.title.includes('实名认证'), false);
console.log('Composer badge stays focused on routed account without real-name prompt.');

// Keepalive card renders in both single-account and multi-account modes with styled inputs.
for (const multi of [false, true]) {
  const kaTree = benefitsComponent.type({
    data: {
      benefits: {
        available: true,
        keepalive: { intervalHours: 8, jitterMinutes: 120 },
        accounts: (multi ? ['a', 'b'] : ['a']).map((accountId) => ({
          accountId,
          label: `acc-${accountId}`,
          activities: [],
          ...(accountId === 'a' ? { reason: 'expired', sessionExpired: true } : {}),
        })),
      },
    },
  });
  const kaNodes = elements(kaTree);
  const kaCard = kaNodes.find((node) => node.props?.key === 'keepalive-card');
  assert.ok(kaCard, `keepalive-card renders in ${multi ? 'multi' : 'single'}-account mode`);
  const numberInputs = elements(kaCard).filter((node) => node.type === 'input' && node.props?.type === 'number');
  assert.equal(numberInputs.length, 2, 'keepalive-card has 2 number inputs');
  for (const input of numberInputs) {
    assert.ok(input.props?.style?.border, 'keepalive input includes border style from styles.input');
    assert.ok(input.props?.['aria-label'], 'keepalive input includes aria-label');
  }
  if (multi) {
    const amberBadge = kaNodes.find(
      (node) => node.type === 'span' && node.children?.includes('会话已过期 · Key 仍有效'),
    );
    assert.ok(amberBadge, 'BenefitsGroup shows sessionExpired badge even when reason === expired');
    assert.equal(amberBadge.props.style.color, '#d97706', 'BenefitsGroup sessionExpired badge is amber');
  }
}

const softExpiredLoginData = {
  registered: true,
  credential: { source: 'login', maskedKey: 'sk-…' },
  login: {
    phase: 'authorized',
    accounts: [
      {
        id: 'acc-1',
        label: 'acc-one',
        preferred: true,
        phase: 'authorized',
        sessionExpired: true,
        maskedKey: 'sk-…',
      },
    ],
  },
};
const softExpiredNodes = elements(loginComponent.type({ data: softExpiredLoginData }));
const softExpiredBadge = softExpiredNodes.find(
  (node) => node.type === 'span' && node.children?.includes('会话已过期 · Key 仍有效'),
);
assert.ok(softExpiredBadge, 'LoginGroup renders sessionExpired badge');
assert.equal(softExpiredBadge.props.style.color, '#d97706', 'LoginGroup sessionExpired badge is amber');
assert.ok(
  softExpiredNodes.some((node) => node.type === 'button' && node.children?.includes('续期会话')),
  'LoginGroup shows renew session button for sessionExpired account',
);
assert.equal(
  softExpiredNodes.some((node) => node.props?.key === 'form-panel'),
  false,
  'LoginGroup does not auto-expand login form for sessionExpired account',
);
console.log('Keepalive card (single/multi) and sessionExpired amber badge checks passed.');
