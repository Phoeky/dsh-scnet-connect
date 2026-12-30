window.__ModuleLoader__.load({
  id: 'dsh-scnet-connect',
  factory: (require) => {
    const module = { exports: {} };
    const exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' });
    const react = require('react');

    /**
     * 设置页 section id（与 Host 侧路由 / 插件 entry id 无关，仅用于导航定位）。
     */
    const SECTION_ID = 'scnet-connect';
    /** 设置页导航里的分区标题（DOM 兜底跳转时按它找行）。 */
    const SETTINGS_LABEL = 'SCNet Connect';
    /** 本插件在模型选择器里的 provider 路由名。 */
    const PROVIDER_ID = 'scnet';
    /** Host 侧只读状态路由。 */
    const STATUS_PATH = '/plugins/dsh-scnet-connect/status';
    /** Host 侧「刷新模型」路由。 */
    const REFRESH_PATH = '/plugins/dsh-scnet-connect/refresh';
    /** 免客户端登录相关路由。 */
    const LOGIN_PATHS = {
      captcha: '/plugins/dsh-scnet-connect/login/captcha',
      sms: '/plugins/dsh-scnet-connect/login/sms',
      submit: '/plugins/dsh-scnet-connect/login/submit',
      logout: '/plugins/dsh-scnet-connect/logout',
      validate: '/plugins/dsh-scnet-connect/validate',
      resume: '/plugins/dsh-scnet-connect/resume',
      freeOnly: '/plugins/dsh-scnet-connect/catalog/free-only',
    };
    /** 活动福利（每日免费领 3000 万 Tokens）与免费额度路由。 */
    const BENEFITS_PATHS = {
      refresh: '/plugins/dsh-scnet-connect/benefits/refresh',
      claim: '/plugins/dsh-scnet-connect/benefits/claim',
      autoClaim: '/plugins/dsh-scnet-connect/benefits/auto-claim',
    };
    /** 多账号管理路由。 */
    const ACCOUNT_PATHS = {
      prefer: '/plugins/dsh-scnet-connect/accounts/prefer',
      remove: '/plugins/dsh-scnet-connect/accounts/remove',
      routingMode: '/plugins/dsh-scnet-connect/accounts/routing-mode',
      keepalive: '/plugins/dsh-scnet-connect/accounts/keepalive',
    };
    /** 平台要求领取每日免费额度前先完成实名认证时的按钮提示与直达链接。 */
    const REAL_NAME_GUIDE = '每日签到免费额度需要先完成实名认证';
    const REAL_NAME_VERIFY_URL =
      'https://www.scnet.cn/ui/console/index.html#/personal/system-safe?entry=identity';

    const h = react.createElement;

    const STYLE_ELEMENT_ID = 'dsh-scnet-connect-ui-styles';
    const SCOPED_CSS = `
.dsh-scnet-root {
  -webkit-font-smoothing: antialiased;
}
.dsh-scnet-btn {
  transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease, transform 100ms ease, opacity 140ms ease;
}
.dsh-scnet-btn:hover:not(:disabled) {
  background-color: rgba(128, 128, 128, 0.12) !important;
  border-color: rgba(128, 128, 128, 0.42) !important;
}
.dsh-scnet-btn:active:not(:disabled) {
  transform: scale(0.98);
}
.dsh-scnet-btn:focus-visible,
.dsh-scnet-btn-primary:focus-visible,
.dsh-scnet-btn-danger:focus-visible,
.dsh-scnet-seg-btn:focus-visible,
.dsh-scnet-composer-badge:focus-visible {
  outline: 2px solid rgba(56, 114, 246, 0.55);
  outline-offset: 1px;
}
.dsh-scnet-btn-primary {
  transition: background-color 140ms ease, border-color 140ms ease, transform 100ms ease, opacity 140ms ease;
}
.dsh-scnet-btn-primary:hover:not(:disabled) {
  background-color: rgba(56, 114, 246, 0.22) !important;
  border-color: rgba(56, 114, 246, 0.85) !important;
}
.dsh-scnet-btn-primary:active:not(:disabled) {
  transform: scale(0.98);
}
.dsh-scnet-btn-danger {
  transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease, transform 100ms ease;
}
.dsh-scnet-btn-danger:hover:not(:disabled) {
  background-color: rgba(220, 38, 38, 0.1) !important;
  border-color: rgba(220, 38, 38, 0.45) !important;
  color: #dc2626 !important;
}
.dsh-scnet-btn-danger:active:not(:disabled) {
  transform: scale(0.98);
}
.dsh-scnet-input {
  transition: border-color 140ms ease, box-shadow 140ms ease, background-color 140ms ease;
}
.dsh-scnet-input:hover {
  border-color: rgba(128, 128, 128, 0.48) !important;
}
.dsh-scnet-input:focus {
  outline: none;
  border-color: #3872f6 !important;
  box-shadow: 0 0 0 3px rgba(56, 114, 246, 0.16);
}
.dsh-scnet-seg-btn {
  transition: background-color 140ms ease, color 140ms ease, box-shadow 140ms ease, opacity 140ms ease;
}
.dsh-scnet-seg-btn:hover:not(:disabled) {
  background-color: rgba(128, 128, 128, 0.12) !important;
}
.dsh-scnet-row-hover {
  transition: background-color 140ms ease;
}
.dsh-scnet-row-hover:hover {
  background-color: rgba(128, 128, 128, 0.06);
}
.dsh-scnet-switch-input {
  position: absolute;
  opacity: 0;
  width: 1px;
  height: 1px;
  margin: 0;
  pointer-events: none;
}
.dsh-scnet-switch-input:focus-visible + .dsh-scnet-switch-track {
  box-shadow: 0 0 0 3px rgba(56, 114, 246, 0.25);
}
.dsh-scnet-composer-badge {
  transition: background-color 140ms ease, border-color 140ms ease, opacity 140ms ease, transform 100ms ease;
}
.dsh-scnet-composer-badge:hover {
  background-color: rgba(128, 128, 128, 0.12) !important;
  border-color: rgba(128, 128, 128, 0.42) !important;
  opacity: 1 !important;
}
.dsh-scnet-composer-badge:active {
  transform: scale(0.98);
}
.dsh-scnet-link:hover {
  opacity: 1 !important;
}
`;

    function ensureInjectedStyles() {
      try {
        if (typeof document === 'undefined' || !document.head) return;
        if (document.getElementById(STYLE_ELEMENT_ID)) return;
        const styleEl = document.createElement('style');
        styleEl.id = STYLE_ELEMENT_ID;
        styleEl.textContent = SCOPED_CSS;
        document.head.appendChild(styleEl);
      } catch {
        // 无 DOM 或只读文档环境安全降级。
      }
    }

    const styles = {
      root: {
        display: 'flex',
        flexDirection: 'column',
        gap: '16px',
        fontSize: '13px',
        lineHeight: 1.55,
        color: 'inherit',
        padding: '4px 0 14px',
        maxWidth: '740px',
      },
      header: {
        display: 'flex',
        alignItems: 'flex-start',
        justifyContent: 'space-between',
        gap: '14px',
        flexWrap: 'wrap',
        paddingBottom: '2px',
      },
      headerMain: {
        minWidth: 0,
        flex: '1 1 320px',
      },
      title: {
        margin: 0,
        fontSize: '17px',
        fontWeight: 650,
        letterSpacing: '-0.015em',
        lineHeight: 1.3,
      },
      subtitle: {
        margin: '4px 0 0',
        opacity: 0.64,
        fontSize: '12px',
        lineHeight: 1.5,
      },
      group: {
        border: '1px solid rgba(128,128,128,0.18)',
        background: 'rgba(128,128,128,0.032)',
        borderRadius: '12px',
        padding: '14px 16px',
        display: 'flex',
        flexDirection: 'column',
        gap: '10px',
      },
      groupTitle: {
        fontSize: '13px',
        fontWeight: 600,
        opacity: 0.9,
        letterSpacing: '0.01em',
        display: 'flex',
        alignItems: 'center',
        gap: '6px',
      },
      groupHeader: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '8px',
        flexWrap: 'wrap',
      },
      row: { display: 'flex', gap: '10px', alignItems: 'baseline' },
      key: { minWidth: '78px', opacity: 0.58, fontSize: '12px', flex: '0 0 auto' },
      value: { wordBreak: 'break-word', minWidth: 0, flex: '1 1 auto' },
      mono: {
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
        fontSize: '12px',
      },
      button: {
        appearance: 'none',
        border: '1px solid rgba(128,128,128,0.28)',
        background: 'rgba(128,128,128,0.04)',
        color: 'inherit',
        borderRadius: '8px',
        padding: '5px 12px',
        fontSize: '12px',
        fontWeight: 500,
        lineHeight: 1.4,
        cursor: 'pointer',
        flex: '0 0 auto',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '4px',
      },
      buttonPrimary: {
        appearance: 'none',
        border: '1px solid rgba(56,114,246,0.6)',
        background: 'rgba(56,114,246,0.14)',
        color: '#3872f6',
        borderRadius: '8px',
        padding: '5px 12px',
        fontSize: '12px',
        fontWeight: 600,
        lineHeight: 1.4,
        cursor: 'pointer',
        flex: '0 0 auto',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '4px',
      },
      buttonDisabled: { opacity: 0.45, cursor: 'default' },
      buttonSmall: {
        appearance: 'none',
        border: '1px solid rgba(128,128,128,0.28)',
        background: 'rgba(128,128,128,0.04)',
        color: 'inherit',
        borderRadius: '7px',
        padding: '3px 9px',
        fontSize: '11.5px',
        fontWeight: 500,
        lineHeight: 1.4,
        cursor: 'pointer',
        flex: '0 0 auto',
        whiteSpace: 'nowrap',
      },
      badge: {
        display: 'inline-flex',
        alignItems: 'center',
        gap: '4px',
        whiteSpace: 'nowrap',
        flexShrink: 0,
        fontSize: '11px',
        fontWeight: 500,
        lineHeight: '16px',
        padding: '1px 7px',
        borderRadius: '999px',
        border: '1px solid rgba(128,128,128,0.24)',
        background: 'rgba(128,128,128,0.06)',
        opacity: 0.88,
      },
      badgeSuccess: {
        color: '#229954',
        borderColor: 'rgba(34,153,84,0.34)',
        background: 'rgba(34,153,84,0.09)',
        opacity: 0.98,
      },
      badgeAmber: {
        color: '#d97706',
        borderColor: 'rgba(217,119,6,0.38)',
        background: 'rgba(217,119,6,0.1)',
        opacity: 0.98,
      },
      badgePrimary: {
        color: '#3872f6',
        borderColor: 'rgba(56,114,246,0.38)',
        background: 'rgba(56,114,246,0.1)',
        opacity: 0.98,
      },
      badgeInfo: {
        color: '#0891b2',
        borderColor: 'rgba(8,145,178,0.34)',
        background: 'rgba(8,145,178,0.09)',
        opacity: 0.96,
      },
      badgeDanger: {
        color: '#dc2626',
        borderColor: 'rgba(220,38,38,0.36)',
        background: 'rgba(220,38,38,0.09)',
        opacity: 0.96,
      },
      statusDot: {
        width: '6px',
        height: '6px',
        borderRadius: '50%',
        flex: '0 0 auto',
        background: 'currentColor',
      },
      infoBox: {
        border: '1px solid rgba(56,114,246,0.32)',
        background: 'rgba(56,114,246,0.07)',
        borderRadius: '9px',
        padding: '9px 12px',
        fontSize: '12px',
        lineHeight: 1.55,
      },
      warnBox: {
        border: '1px solid rgba(217,119,6,0.38)',
        background: 'rgba(217,119,6,0.08)',
        borderRadius: '9px',
        padding: '9px 12px',
        color: '#c26a06',
        fontSize: '12px',
        lineHeight: 1.55,
      },
      successBox: {
        border: '1px solid rgba(34,153,84,0.36)',
        background: 'rgba(34,153,84,0.08)',
        borderRadius: '9px',
        padding: '9px 12px',
        color: '#229954',
        fontSize: '12px',
        lineHeight: 1.5,
      },
      errorBox: {
        border: '1px solid rgba(220,38,38,0.38)',
        background: 'rgba(220,38,38,0.07)',
        borderRadius: '9px',
        padding: '9px 12px',
        color: '#dc2626',
        fontSize: '12px',
        lineHeight: 1.55,
      },
      actionRow: {
        display: 'flex',
        alignItems: 'center',
        gap: '6px',
        flexWrap: 'wrap',
        justifyContent: 'flex-end',
      },
      surfacePanel: {
        border: '1px solid rgba(128,128,128,0.14)',
        background: 'rgba(128,128,128,0.04)',
        borderRadius: '9px',
        padding: '10px 12px',
        display: 'flex',
        flexDirection: 'column',
        gap: '6px',
      },
      heroBanner: {
        border: '1px solid rgba(34,153,84,0.24)',
        background: 'linear-gradient(135deg, rgba(34,153,84,0.08) 0%, rgba(56,114,246,0.04) 100%)',
        borderRadius: '10px',
        padding: '12px 14px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '12px',
        flexWrap: 'wrap',
      },
      heroBannerEmpty: {
        border: '1px solid rgba(217,119,6,0.3)',
        background: 'linear-gradient(135deg, rgba(217,119,6,0.09) 0%, rgba(217,119,6,0.02) 100%)',
        borderRadius: '10px',
        padding: '12px 14px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '12px',
        flexWrap: 'wrap',
      },
      heroLabel: {
        fontSize: '11.5px',
        opacity: 0.68,
        fontWeight: 500,
      },
      heroValue: {
        fontSize: '20px',
        fontWeight: 700,
        letterSpacing: '-0.02em',
        lineHeight: 1.25,
      },
      segmentedControl: {
        display: 'inline-flex',
        alignItems: 'center',
        padding: '3px',
        gap: '2px',
        borderRadius: '9px',
        border: '1px solid rgba(128,128,128,0.18)',
        background: 'rgba(128,128,128,0.07)',
      },
      segmentedOption: {
        appearance: 'none',
        border: '1px solid transparent',
        background: 'transparent',
        color: 'inherit',
        opacity: 0.72,
        borderRadius: '6px',
        padding: '4px 11px',
        fontSize: '12px',
        fontWeight: 500,
        cursor: 'pointer',
        whiteSpace: 'nowrap',
      },
      segmentedOptionActive: {
        appearance: 'none',
        border: '1px solid rgba(56,114,246,0.35)',
        background: 'rgba(56,114,246,0.14)',
        color: '#3872f6',
        opacity: 1,
        borderRadius: '6px',
        padding: '4px 11px',
        fontSize: '12px',
        fontWeight: 600,
        cursor: 'default',
        whiteSpace: 'nowrap',
      },
      benefitItem: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '12px',
        padding: '10px 12px',
        borderRadius: '9px',
        border: '1px solid rgba(128,128,128,0.15)',
        background: 'rgba(128,128,128,0.025)',
      },
      benefitItemPreferred: {
        borderColor: 'rgba(56,114,246,0.28)',
        background: 'rgba(56,114,246,0.04)',
      },
      benefitItemActive: {
        borderColor: 'rgba(34,153,84,0.3)',
        background: 'rgba(34,153,84,0.04)',
      },
      benefitInfo: {
        display: 'flex',
        flexDirection: 'column',
        gap: '3px',
        minWidth: 0,
        flex: '1 1 auto',
      },
      benefitTitleRow: {
        display: 'flex',
        alignItems: 'center',
        gap: '6px',
        flexWrap: 'wrap',
        fontWeight: 600,
        fontSize: '13px',
      },
      benefitMeta: {
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        flexWrap: 'wrap',
        fontSize: '11.5px',
        opacity: 0.65,
      },
      benefitActions: {
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'flex-end',
        gap: '5px',
        flex: '0 0 auto',
      },
      link: {
        color: '#3872f6',
        textDecoration: 'none',
        fontSize: '12px',
        fontWeight: 500,
        opacity: 0.88,
      },
      modelRow: {
        display: 'flex',
        gap: '10px',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '7px 8px',
        margin: '0 -8px',
        borderRadius: '8px',
        borderTop: '1px solid rgba(128,128,128,0.11)',
        flexWrap: 'wrap',
      },
      modelName: { display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap' },
      muted: { opacity: 0.6 },
      warn: { color: '#dc2626' },
      footer: { fontSize: '11.5px', opacity: 0.52, lineHeight: 1.5, paddingLeft: '2px' },
      list: { display: 'flex', flexDirection: 'column', gap: '8px' },
      modelList: { display: 'flex', flexDirection: 'column' },
      metricGrid: {
        display: 'grid',
        gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
        gap: '8px',
      },
      metricCard: {
        border: '1px solid rgba(128,128,128,0.15)',
        background: 'rgba(128,128,128,0.035)',
        borderRadius: '9px',
        padding: '10px 12px',
        display: 'flex',
        flexDirection: 'column',
        gap: '2px',
        minWidth: 0,
      },
      metricLabel: {
        fontSize: '11.5px',
        opacity: 0.6,
        fontWeight: 500,
      },
      metricValue: {
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
        fontSize: '17px',
        fontWeight: 650,
        letterSpacing: '-0.02em',
        lineHeight: 1.3,
      },
      metricSub: {
        fontSize: '11px',
        opacity: 0.56,
      },
      switchRow: {
        position: 'relative',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '12px',
        padding: '8px 10px',
        borderRadius: '9px',
        border: '1px solid rgba(128,128,128,0.14)',
        background: 'rgba(128,128,128,0.03)',
        cursor: 'pointer',
      },
      switchRowDisabled: {
        opacity: 0.6,
        cursor: 'default',
      },
      switchText: {
        display: 'flex',
        flexDirection: 'column',
        gap: '1px',
        minWidth: 0,
        flex: '1 1 auto',
      },
      switchTitle: {
        fontSize: '12.5px',
        fontWeight: 500,
        lineHeight: 1.4,
      },
      switchDesc: {
        fontSize: '11.5px',
        opacity: 0.6,
        lineHeight: 1.45,
      },
      switchTrack: {
        width: '34px',
        height: '18px',
        borderRadius: '999px',
        background: 'rgba(128,128,128,0.32)',
        position: 'relative',
        flex: '0 0 auto',
        transition: 'background-color 160ms ease',
      },
      switchTrackOn: {
        background: '#3872f6',
      },
      switchThumb: {
        position: 'absolute',
        top: '2px',
        left: '2px',
        width: '14px',
        height: '14px',
        borderRadius: '50%',
        background: '#ffffff',
        boxShadow: '0 1px 2px rgba(0,0,0,0.22)',
        transition: 'transform 160ms ease',
      },
      switchThumbOn: {
        transform: 'translateX(16px)',
      },
      formPanel: {
        border: '1px solid rgba(128,128,128,0.16)',
        background: 'rgba(128,128,128,0.035)',
        borderRadius: '10px',
        padding: '12px',
        display: 'flex',
        flexDirection: 'column',
        gap: '10px',
      },
      input: {
        appearance: 'none',
        border: '1px solid rgba(128,128,128,0.3)',
        background: 'rgba(128,128,128,0.04)',
        color: 'inherit',
        borderRadius: '8px',
        padding: '6px 10px',
        fontSize: '12.5px',
        fontFamily: 'inherit',
        minWidth: 0,
        // 外层是纵向 flex：这里只能让宽度撑满、高度固定；
        // 写 flex-basis 会作用在高度上，输入框会被拉成 120px 高的大块。
        alignSelf: 'stretch',
        flex: '0 0 auto',
        height: '34px',
        boxSizing: 'border-box',
      },
      inputInline: {
        flex: '1 1 160px',
        alignSelf: 'auto',
      },
      form: { display: 'flex', flexDirection: 'column', gap: '8px' },
      formRow: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' },
      captcha: {
        width: '112px',
        height: '34px',
        borderRadius: '7px',
        border: '1px solid rgba(128,128,128,0.24)',
        cursor: 'pointer',
        objectFit: 'cover',
        flex: '0 0 auto',
      },
      hint: { fontSize: '11.5px', opacity: 0.62, lineHeight: 1.5 },
      linkRow: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' },
      badges: { display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center', marginTop: '8px' },
      composerBadge: {
        appearance: 'none',
        border: '1px solid rgba(128,128,128,0.26)',
        background: 'rgba(128,128,128,0.05)',
        color: 'inherit',
        borderRadius: '999px',
        height: '24px',
        padding: '0 9px',
        display: 'inline-flex',
        alignItems: 'center',
        gap: '6px',
        fontSize: '11.5px',
        fontWeight: 500,
        fontFamily: 'inherit',
        cursor: 'pointer',
        maxWidth: '196px',
        whiteSpace: 'nowrap',
        flex: '0 0 auto',
      },
      composerBadgeAmber: {
        borderColor: 'rgba(217,119,6,0.42)',
        background: 'rgba(217,119,6,0.1)',
      },
      composerDot: { width: '6px', height: '6px', borderRadius: '50%', flex: '0 0 auto', background: 'currentColor' },
      composerText: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
    };

    /** 将上下文/输出 token 窗口格式化为易读单位（如 1048576 → 1M、131072 → 128K）。 */
    function formatCompactTokens(value) {
      const n = typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
      if (n === 0) return '0';
      if (n >= 1048576 && n % 1048576 === 0) return `${n / 1048576}M`;
      if (n >= 1000000) return `${(n / 1000000).toFixed(1).replace(/\.0$/, '')}M`;
      if (n >= 1024 && n % 1024 === 0) return `${n / 1024}K`;
      if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}K`;
      return String(n);
    }

    /** 现代滑动开关组件（底层保留原生 checkbox，保证无障碍与键盘交互）。 */
    function ToggleSwitch({ checked, disabled, onChange, label, description }) {
      return h(
        'label',
        {
          style: disabled ? { ...styles.switchRow, ...styles.switchRowDisabled } : styles.switchRow,
        },
        h(
          'div',
          { style: styles.switchText },
          h('span', { style: styles.switchTitle }, label),
          description ? h('span', { style: styles.switchDesc }, description) : null,
        ),
        h('input', {
          type: 'checkbox',
          className: 'dsh-scnet-switch-input',
          checked: Boolean(checked),
          disabled: Boolean(disabled),
          onChange,
        }),
        h(
          'span',
          {
            className: 'dsh-scnet-switch-track',
            'aria-hidden': 'true',
            style: checked ? { ...styles.switchTrack, ...styles.switchTrackOn } : styles.switchTrack,
          },
          h('span', {
            style: checked ? { ...styles.switchThumb, ...styles.switchThumbOn } : styles.switchThumb,
          }),
        ),
      );
    }

    function formatExpiry(iso) {
      if (typeof iso !== 'string' || iso.length === 0) return undefined;
      const ms = Date.parse(iso);
      if (!Number.isFinite(ms)) return undefined;
      const days = Math.floor((ms - Date.now()) / 86400000);
      if (days < 0) return '已过期';
      if (days === 0) return '今天内';
      return `还剩约 ${days} 天`;
    }

    /** 动作失败时把 `error` / `reason` 收敛成一句中文；成功返回空串。 */
    function actionErrorText(result) {
      if (!result) return '';
      if (typeof result.error === 'string' && result.error) return result.error;
      if (result.ok !== false) return '';
      if (result.reason === 'no-session') return '还没有登录会话';
      if (result.reason === 'expired') return '平台会话已过期，请重新登录';
      if (result.reason === 'network') return '网络连接失败，请稍后重试';
      return '操作失败，请稍后重试';
    }

    function formatCount(value) {
      const n = typeof value === 'number' && Number.isFinite(value) ? Math.floor(value) : 0;
      return n.toLocaleString('zh-CN');
    }

    /** Token 数统一按 M 展示；小数值保留足够位数，避免输出显示成 0.00M。 */
    function formatMillions(value) {
      const n = typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : 0;
      if (n === 0) return '0M';
      if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
      const millions = n / 1_000_000;
      return `${millions.toFixed(millions >= 0.001 ? 3 : 4)}M`;
    }

    /** 0–1 的比例 → 百分比；缓存命中率用。 */
    function formatPercent(value) {
      const n = typeof value === 'number' && Number.isFinite(value) ? value : 0;
      return `${(Math.max(0, Math.min(1, n)) * 100).toFixed(1)}%`;
    }

    /** 面向中文的 Token 额度展示（如 3000 万、1 亿）。 */
    function formatTokensZh(value) {
      const n = typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : 0;
      if (n === 0) return '0';
      if (n >= 100_000_000) {
        const yi = n / 100_000_000;
        return `${Number.isInteger(yi) ? yi : yi.toFixed(2).replace(/\.?0+$/, '')} 亿`;
      }
      if (n >= 10_000) {
        const wan = n / 10_000;
        return `${Number.isInteger(wan) ? wan : wan.toFixed(1).replace(/\.0$/, '')} 万`;
      }
      return formatCount(n);
    }

    /** 平台时间串（`YYYY-MM-DD ...`）→ `M月D日`，解析失败则回退原串日期部分。 */
    function formatShortDate(raw) {
      if (typeof raw !== 'string' || !raw.trim()) return '';
      const m = raw.trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
      if (m) return `${Number(m[2])}月${Number(m[3])}日`;
      const ms = Date.parse(raw);
      if (Number.isFinite(ms)) {
        const d = new Date(ms);
        return `${d.getMonth() + 1}月${d.getDate()}日`;
      }
      return raw.trim();
    }

    function isFirstRunUnauthenticated(data) {
      if (!data || data.suspended) return false;
      const credential = data.credential;
      if (!credential || credential.source !== 'unavailable') return false;
      const login = data.login || {};
      const loginAccounts = Array.isArray(login.accounts) ? login.accounts : [];
      if (loginAccounts.length > 0) return false;
      return !login.phase || login.phase === 'idle' || login.phase === 'none';
    }

    function credentialSourceText(source) {
      if (source === 'config') return '插件配置里的 apiKey（明文）';
      if (source === 'login') return '免客户端登录（设置页）';
      if (source === 'unavailable') return '不可用';
      return source || '未知';
    }

    /** 打开「设置 → SCNet Connect」。优先走外壳公开的 store 座位，失败再驱动 DOM。 */
    function openPluginSettings(ctx) {
      try {
        const seat = ctx?.slots?.entries?.('sidebar.settings')?.[0]?.store;
        const actions = seat?.create?.()?.actions;
        if (typeof actions?.openSection === 'function') {
          actions.openSection(SECTION_ID);
          return true;
        }
      } catch {
        // 外壳没有这个座位：走下面的 DOM 兜底。
      }
      try {
        const panelSelector = '[data-shortcut-modal="settings"]';
        if (!document.querySelector(panelSelector)) {
          const trigger = Array.from(
            document.querySelectorAll('button[aria-haspopup="dialog"][aria-expanded]'),
          ).find((button) => button.getAttribute('aria-expanded') !== 'true');
          trigger?.click();
        }
        // 面板与导航行不是同一帧挂上的；四次、每次 70ms 足够覆盖一次布局。
        for (const delay of [0, 70, 70, 120]) {
          setTimeout(() => {
            const scope = document.querySelector(panelSelector) || document;
            const row = Array.from(scope.querySelectorAll('button')).find(
              (button) => (button.textContent || '').trim() === SETTINGS_LABEL,
            );
            row?.click();
          }, delay);
        }
        return true;
      } catch {
        return false;
      }
    }

    function accountIsLoggedIn(data) {
      if (!data || data.suspended) return false;
      const source = data.credential && data.credential.source;
      return source === 'login' || source === 'config';
    }

    function composerAccountLabel(data) {
      if (!data) return 'SCNet · …';
      if (data.suspended) return 'SCNet · 已停用';
      const account = data.account;
      if (account) {
        const name = account.userName || account.mobile;
        return name ? `SCNet · ${name}` : 'SCNet · 已登录';
      }
      return accountIsLoggedIn(data) ? 'SCNet · 已登录' : 'SCNet · 未登录';
    }

    /** 输入框左侧账号徽标：只在本会话选中 scnet 模型时渲染。 */
    function ComposerAccountBadgeGate(props) {
      const projection = props.useProjection && props.useProjection('modelSelection');
      const provider = (projection?.next ?? projection?.lastUsed)?.provider;
      if (provider !== PROVIDER_ID) return null;
      return h(ComposerAccountBadge, props);
    }

    function composerBadgeView(data, failed) {
      const loggedIn = accountIsLoggedIn(data);
      const benefits = data && data.benefits;
      const claimableCount =
        loggedIn && benefits
          ? typeof benefits.totalClaimableCount === 'number'
            ? benefits.totalClaimableCount
            : typeof benefits.claimableCount === 'number'
              ? benefits.claimableCount
              : 0
          : 0;
      const routing = loggedIn && benefits && benefits.routing;
      const routingMode =
        loggedIn && benefits && benefits.accountRoutingMode === 'earliest-expiry-first'
          ? 'earliest-expiry-first'
          : 'preferred-first';
      // 徽标直接显示 SCNet-Max 当前路由选中的账号，不再只在 failover=true 时显示。
      const selectedLabel = routing && routing.selectedLabel ? routing.selectedLabel : null;
      const selectedLabelText = selectedLabel ? `SCNet · ${selectedLabel}` : null;
      const baseLabel = failed && !data ? 'SCNet · 状态未知' : selectedLabelText || composerAccountLabel(data);
      const label = claimableCount > 0 ? 'SCNet · 待领福利' : baseLabel;
      const dotColor = !data ? 'currentColor' : !loggedIn ? '#c0392b' : claimableCount > 0 ? '#d97706' : '#2e9e5b';
      const error = (data && (data.credential?.error || data.error)) || (failed ? '无法读取插件状态，请打开设置检查' : '');
      const routingHint = selectedLabel
        ? routingMode === 'earliest-expiry-first'
          ? `\nSCNet-Max 当前使用最快到期账号「${selectedLabel}」`
          : routing.failover
            ? `\n首选账号 SCNet-Max 余量为 0，当前已自动切换至「${selectedLabel}」（最快到期）`
            : `\nSCNet-Max 当前使用首选账号「${selectedLabel}」`
        : '';
      const benefitHint = claimableCount > 0 ? `\n今日有 ${claimableCount} 个账号可领取免费 3000 万 Tokens` : '';
      const title = `${baseLabel}${routingHint}${benefitHint}${error ? `\n${error}` : ''}\n点击打开「设置 → ${SETTINGS_LABEL}」`;
      return { label, baseLabel, dotColor, title, claimableCount };
    }

    function ComposerAccountBadge({ openSettings }) {
      const [data, setData] = react.useState(() => sharedStatus);
      const [failed, setFailed] = react.useState(false);

      react.useEffect(() => {
        ensureInjectedStyles();
        let alive = true;
        const unsubscribe = subscribeStatus((body) => {
          if (alive) {
            setData(body);
            setFailed(false);
          }
        });
        const load = async () => {
          try {
            const body = await fetchJson(
              STATUS_PATH,
              { headers: { accept: 'application/json' }, cache: 'no-store' },
              10_000,
            );
            if (alive) {
              publishStatus(body);
              setData(body);
              setFailed(false);
            }
          } catch {
            if (alive) setFailed(true);
          }
        };
        load();
        const timer = setInterval(load, 30_000);
        const onFocus = () => load();
        window.addEventListener('focus', onFocus);
        return () => {
          alive = false;
          unsubscribe();
          clearInterval(timer);
          window.removeEventListener('focus', onFocus);
        };
      }, []);

      const loggedIn = accountIsLoggedIn(data);
      const { label, dotColor, title, claimableCount } = composerBadgeView(data, failed);

      return h(
        'button',
        {
          type: 'button',
          className: 'dsh-scnet-composer-badge',
          style: {
            ...styles.composerBadge,
            ...(claimableCount > 0 ? styles.composerBadgeAmber : {}),
            opacity: data ? 0.92 : 0.65,
          },
          onClick: openSettings,
          title,
          'aria-label': `${label}，打开 SCNet Connect 设置`,
        },
        h('span', {
          style: {
            ...styles.composerDot,
            color: dotColor,
            boxShadow: data ? `0 0 0 2px ${loggedIn ? (claimableCount > 0 ? 'rgba(217,119,6,0.22)' : 'rgba(34,153,84,0.22)') : 'rgba(220,38,38,0.22)'}` : 'none',
          },
        }),
        h('span', { style: styles.composerText }, label),
      );
    }

    /** 免客户端登录状态 → 一句话。 */
    function loginPhaseText(login) {
      if (!login) return '未知';
      switch (login.phase) {
        case 'authorized':
          return '已登录';
        case 'pending':
          return '登录中…';
        case 'expired':
          return '会话已过期';
        case 'failed':
          return '上次登录失败';
        default:
          return '未登录';
      }
    }

    async function postJson(path, body) {
      const response = await fetch(path, {
        method: 'POST',
        headers: { accept: 'application/json', 'content-type': 'application/json' },
        body: JSON.stringify(body || {}),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok && !(payload && typeof payload === 'object')) {
        throw new Error(`HTTP ${response.status}`);
      }
      return payload || {};
    }

    /** 带超时的 GET/POST JSON；设置页读取状态不应该无限转圈。 */
    async function fetchJson(path, init, timeoutMs) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const response = await fetch(path, { ...init, signal: controller.signal });
        const body = await response.json().catch(() => null);
        if (!response.ok) throw new Error(body && body.error ? body.error : `HTTP ${response.status}`);
        return body || {};
      } catch (error) {
        if (error && error.name === 'AbortError') throw new Error('请求超时，请稍后重试');
        throw error;
      } finally {
        clearTimeout(timer);
      }
    }

    /** 设置卡片与输入框徽标共享的状态总线：任一处拿到新状态立即广播给另一处。 */
    let sharedStatus = null;
    const statusListeners = new Set();
    function publishStatus(body) {
      if (!body || typeof body !== 'object') return;
      sharedStatus = body;
      for (const listener of Array.from(statusListeners)) {
        try {
          listener(body);
        } catch {
          // 单个订阅者异常不影响其它订阅者。
        }
      }
    }
    function subscribeStatus(listener) {
      statusListeners.add(listener);
      return () => statusListeners.delete(listener);
    }

    function useStatus() {
      const [state, setState] = react.useState(() => ({
        loading: !sharedStatus,
        data: sharedStatus,
        error: null,
        refreshing: false,
      }));

      const load = react.useCallback(async () => {
        try {
          const body = await fetchJson(STATUS_PATH, { headers: { accept: 'application/json' }, cache: 'no-store' }, 15_000);
          publishStatus(body);
          setState((prev) => ({ ...prev, loading: false, error: null, data: body }));
        } catch (error) {
          setState((prev) => ({ ...prev, loading: false, error: String((error && error.message) || error) }));
        }
      }, []);

      react.useEffect(() => {
        const unsubscribe = subscribeStatus((body) => {
          setState((prev) => ({ ...prev, loading: false, error: null, data: body }));
        });
        load();
        return unsubscribe;
      }, [load]);

      const refresh = react.useCallback(async () => {
        setState((prev) => ({ ...prev, refreshing: true, error: null }));
        try {
          const body = await fetchJson(REFRESH_PATH, { method: 'POST', headers: { accept: 'application/json' } }, 30_000);
          publishStatus(body);
          setState({ loading: false, refreshing: false, error: null, data: body });
        } catch (error) {
          setState((prev) => ({
            ...prev,
            refreshing: false,
            error: String((error && error.message) || error),
          }));
        }
      }, []);

      return { ...state, refresh };
    }

    /**
     * 注册失败诊断卡。
     *
     * issue #1：provider 路由名被别的插件占用时，旧版会提前 return，连设置页
     * 路由都不注册，用户只看到「HTTP 404」。现在注册失败也会照常挂路由，
     * 这里把原因和修复步骤直接摆在设置页上，不用再去翻诊断快照。
     */
    function RegistrationNotice({ data }) {
      if (!data || data.registered !== false) return null;
      const error = typeof data.error === 'string' ? data.error : '';
      const conflict = data.conflict && typeof data.conflict === 'object' ? data.conflict : null;
      const steps =
        conflict && Array.isArray(conflict.steps)
          ? conflict.steps.filter((step) => typeof step === 'string' && step)
          : [];
      return h(
        'div',
        { style: styles.errorBox },
        h('div', { style: { fontWeight: 600, marginBottom: '4px' } }, '插件未注册，模型暂不可用'),
        conflict && typeof conflict.hint === 'string' && conflict.hint
          ? h('div', null, conflict.hint)
          : null,
        steps.length > 0
          ? h(
              'ol',
              { style: { margin: '6px 0 0 18px', padding: 0, lineHeight: 1.6 } },
              steps.map((step, index) => h('li', { key: index }, step)),
            )
          : null,
        error
          ? h('div', { style: { ...styles.mono, marginTop: '6px', opacity: 0.75 } }, error)
          : null,
      );
    }

    function renderCreditDetails(activeList) {
      const groups = new Map();
      const now = Date.now();
      for (const item of activeList) {
        const model = item.model || '未知模型';
        if (!groups.has(model)) groups.set(model, { total: 0, expiring: new Map() });
        const group = groups.get(model);
        const balance = typeof item.balance === 'number' && Number.isFinite(item.balance) ? Math.max(0, item.balance) : 0;
        group.total += balance;
        const raw = typeof item.expireTime === 'string' ? item.expireTime.trim() : '';
        // 平台无时区的时间按东八区解析，与 Host 侧口径一致。
        const normalized = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(raw)
          ? `${raw.replace(' ', 'T')}+08:00`
          : raw;
        const expiresAt = Date.parse(normalized);
        if (balance > 0 && expiresAt > now && expiresAt <= now + 24 * 60 * 60 * 1000) {
          const date = formatShortDate(raw);
          const previous = group.expiring.get(date);
          group.expiring.set(date, { balance: (previous?.balance || 0) + balance, expiresAt });
        }
      }
      return h(
        'div',
        { style: { fontSize: '11.5px', opacity: 0.65, minWidth: 0, overflowWrap: 'anywhere' } },
        Array.from(groups, ([model, group]) => {
          const expiring = Array.from(group.expiring)
            .sort((a, b) => a[1].expiresAt - b[1].expiresAt)
            .map(([date, info]) => `即将到期${formatTokensZh(info.balance)}（至 ${date}）`);
          return h('div', { key: model }, `${model}：余${formatTokensZh(group.total)}${expiring.length ? `；${expiring.join('；')}` : ''}`);
        }),
      );
    }

    /**
     * 未实名时的领取操作：原「立即领取」按钮置灰禁用，实名认证直达链接放在按钮下方。
     */
    function renderRealNameAction() {
      return h(
        'span',
        { style: { display: 'inline-flex', flexDirection: 'column', alignItems: 'flex-end', gap: '4px' } },
        h(
          'span',
          { title: REAL_NAME_GUIDE, style: { display: 'inline-flex' } },
          h(
            'button',
            {
              type: 'button',
              className: 'dsh-scnet-btn-primary',
              style: { ...styles.buttonPrimary, ...styles.buttonDisabled },
              disabled: true,
              title: REAL_NAME_GUIDE,
            },
            '立即领取',
          ),
        ),
        h(
          'a',
          {
            href: REAL_NAME_VERIFY_URL,
            target: '_blank',
            rel: 'noopener noreferrer',
            style: { ...styles.link, fontSize: '11.5px', whiteSpace: 'nowrap' },
            title: '打开 SCNet 实名认证页面',
          },
          '前往实名认证 ↗',
        ),
      );
    }

    /**
     * 活动福利与免费额度卡片：展示多账号 SCNet-Max 免费余量、最快到期路由、单账号/一键全领与每日自动领取开关。
     */
    function BenefitsGroup({ data, onChanged }) {
      const benefits = (data && data.benefits) || {};
      const available = benefits.available === true;
      const activities = Array.isArray(benefits.activities) ? benefits.activities : [];
      const accountBenefits = Array.isArray(benefits.accounts) ? benefits.accounts : [];
      const isMulti = accountBenefits.length > 1;
      const credits = benefits.credits && typeof benefits.credits === 'object' ? benefits.credits : null;
      const routing = benefits.routing && typeof benefits.routing === 'object' ? benefits.routing : null;
      const autoClaim = benefits.autoClaim === true;
      const routingMode = benefits.accountRoutingMode === 'earliest-expiry-first' ? 'earliest-expiry-first' : 'preferred-first';
      const keepalive =
        benefits.keepalive && typeof benefits.keepalive === 'object'
          ? benefits.keepalive
          : { intervalHours: 12, jitterMinutes: 240 };
      const totalClaimableCount =
        typeof benefits.totalClaimableCount === 'number'
          ? benefits.totalClaimableCount
          : benefits.claimableCount || 0;
      const totalScnetMaxBalance =
        typeof benefits.totalScnetMaxBalance === 'number'
          ? benefits.totalScnetMaxBalance
          : credits && typeof credits.scnetMaxBalance === 'number'
            ? credits.scnetMaxBalance
            : 0;
      const consoleUrl =
        typeof benefits.consoleUrl === 'string' && benefits.consoleUrl
          ? benefits.consoleUrl
          : 'https://www.scnet.cn/ui/console/index.html#/llm/free-credit';

      const [refreshing, setRefreshing] = react.useState(false);
      const [claimingKey, setClaimingKey] = react.useState('');
      const [switchingId, setSwitchingId] = react.useState('');
      const [switchingMode, setSwitchingMode] = react.useState(false);
      const [kaHours, setKaHours] = react.useState(() => String(keepalive.intervalHours ?? 12));
      const [kaJitter, setKaJitter] = react.useState(() => String(keepalive.jitterMinutes ?? 240));
      const [savingKeepalive, setSavingKeepalive] = react.useState(false);
      const [togglingAuto, setTogglingAuto] = react.useState(false);
      const [notice, setNotice] = react.useState(null);
      const [localError, setLocalError] = react.useState(null);
      const autoFetchedRef = react.useRef(false);

      react.useEffect(() => {
        setKaHours(String(keepalive.intervalHours ?? 12));
        setKaJitter(String(keepalive.jitterMinutes ?? 240));
      }, [keepalive.intervalHours, keepalive.jitterMinutes]);

      const refreshBenefits = react.useCallback(async () => {
        setRefreshing(true);
        setLocalError(null);
        try {
          const res = await fetchJson(
            BENEFITS_PATHS.refresh,
            {
              method: 'POST',
              headers: { accept: 'application/json', 'content-type': 'application/json' },
              body: '{}',
            },
            25_000,
          );
          if (res.status && onChanged) onChanged(res.status);
          if (res.ok === false && res.error) setLocalError(res.error);
        } catch (error) {
          setLocalError(String((error && error.message) || error));
        } finally {
          setRefreshing(false);
        }
      }, [onChanged]);

      // 打开设置页时若已登录且任一账号尚未查询（或跨日了），自动拉取一次最新状态。
      react.useEffect(() => {
        if (!available) {
          autoFetchedRef.current = false;
          return;
        }
        const anyStale =
          accountBenefits.length > 0
            ? accountBenefits.some((a) => !a.checkedAt || (benefits.today && a.checkedDay !== benefits.today))
            : !benefits.checkedAt || (benefits.today && benefits.checkedDay !== benefits.today);
        if (anyStale && !autoFetchedRef.current) {
          autoFetchedRef.current = true;
          refreshBenefits();
        }
      }, [available, accountBenefits.length, benefits.checkedAt, benefits.checkedDay, benefits.today, refreshBenefits]);

      const claimActivity = async (activity, accountId, accountLabel) => {
        const id = activity && activity.id;
        if (!id || claimingKey) return;
        const key = `${accountId || 'default'}:${id}`;
        setClaimingKey(key);
        setLocalError(null);
        setNotice(null);
        try {
          const res = await postJson(BENEFITS_PATHS.claim, {
            activityId: id,
            ...(accountId ? { accountId } : {}),
          });
          if (res.status && onChanged) onChanged(res.status);
          if (res.ok) {
            const who = accountLabel ? `（${accountLabel}）` : '';
            setNotice(`「${activity.title || id}」${who}领取成功，免费额度已更新。`);
          } else {
            setLocalError(res.error || '领取未完成，请稍后刷新查看');
          }
        } catch (error) {
          setLocalError(String((error && error.message) || error));
        } finally {
          setClaimingKey('');
        }
      };

      const claimAllAccounts = async () => {
        if (claimingKey) return;
        setClaimingKey('__all__');
        setLocalError(null);
        setNotice(null);
        try {
          const res = await postJson(BENEFITS_PATHS.claim, {});
          if (res.status && onChanged) onChanged(res.status);
          const list = Array.isArray(res.results) ? res.results : [];
          const okList = list.filter((r) => r && r.ok);
          const failList = list.filter((r) => r && !r.ok);
          if (okList.length > 0 && failList.length === 0) {
            setNotice(`已为 ${okList.length} 个账号领取每日免费 3000 万 Tokens。`);
          } else if (okList.length > 0 && failList.length > 0) {
            setNotice(`已成功领取 ${okList.length} 个账号，${failList.length} 个账号未完成。`);
            setLocalError(failList.map((f) => `${f.label || f.accountId}：${f.error || f.outcome}`).join('；'));
          } else if (res.outcome === 'nothing-to-claim') {
            setNotice('所有账号今日均已领取，暂无待领福利。');
          } else {
            setLocalError(res.error || '领取未完成，请稍后刷新查看');
          }
        } catch (error) {
          setLocalError(String((error && error.message) || error));
        } finally {
          setClaimingKey('');
        }
      };

      const setPreferred = async (accountId, label) => {
        if (!accountId || switchingId) return;
        setSwitchingId(accountId);
        setLocalError(null);
        setNotice(null);
        try {
          const res = await postJson(ACCOUNT_PATHS.prefer, { accountId });
          if (res.status && onChanged) onChanged(res.status);
          if (res.ok) {
            setNotice(`已将「${label || accountId}」设为首选账号。`);
          } else {
            setLocalError(res.error || '切换首选账号失败');
          }
        } catch (error) {
          setLocalError(String((error && error.message) || error));
        } finally {
          setSwitchingId('');
        }
      };

      const changeRoutingMode = async (mode) => {
        if (!mode || mode === routingMode || switchingMode) return;
        setSwitchingMode(true);
        setLocalError(null);
        setNotice(null);
        try {
          const res = await postJson(ACCOUNT_PATHS.routingMode, { mode });
          if (res.status && onChanged) onChanged(res.status);
          if (res.ok) {
            setNotice(
              mode === 'earliest-expiry-first'
                ? '已切换为「最快到期优先」：忽略首选，优先使用最快到期的免费 Token。'
                : '已切换为「首选优先」：首选账号有余量时先用首选，用尽后自动切到最快到期账号。',
            );
          } else {
            setLocalError(res.error || '切换账号路由策略失败');
          }
        } catch (error) {
          setLocalError(String((error && error.message) || error));
        } finally {
          setSwitchingMode(false);
        }
      };

      const saveKeepalive = async () => {
        if (savingKeepalive) return;
        const hours = Number(kaHours);
        const jitter = Number(kaJitter);
        if (
          !Number.isFinite(hours) ||
          hours < 1 ||
          hours > 720 ||
          !Number.isFinite(jitter) ||
          jitter < 0 ||
          jitter > 1440
        ) {
          setLocalError('请填写有效的续期参数：基准 1–720 小时，波动 0–1440 分钟');
          return;
        }
        setSavingKeepalive(true);
        setLocalError(null);
        setNotice(null);
        try {
          const res = await postJson(ACCOUNT_PATHS.keepalive, {
            intervalHours: hours,
            jitterMinutes: jitter,
          });
          if (res.status && onChanged) onChanged(res.status);
          if (res.ok) {
            if (res.keepalive) {
              setKaHours(String(res.keepalive.intervalHours));
              setKaJitter(String(res.keepalive.jitterMinutes));
            }
            setNotice(
              `已保存：会话保活每 ${res.keepalive.intervalHours} 小时 ± ${res.keepalive.jitterMinutes} 分钟内随机续期（每个账号独立计时）。`,
            );
          } else {
            setLocalError(res.error || '保存会话保活参数失败');
          }
        } catch (error) {
          setLocalError(String((error && error.message) || error));
        } finally {
          setSavingKeepalive(false);
        }
      };

      const toggleAutoClaim = async (event) => {
        const next = Boolean(event.target.checked);
        setTogglingAuto(true);
        setLocalError(null);
        setNotice(null);
        try {
          const res = await postJson(BENEFITS_PATHS.autoClaim, { enabled: next });
          if (res.status && onChanged) onChanged(res.status);
          const claimedList = Array.isArray(res.autoClaimed) ? res.autoClaimed.filter((item) => item && item.ok) : [];
          const realNameList = Array.isArray(res.autoClaimed)
            ? res.autoClaimed.filter(
                (item) => item && (item.outcome === 'real-name-required' || item.reason === 'real-name-required'),
              )
            : [];
          if (next && claimedList.length > 0) {
            setNotice(
              `已开启每日自动领取，并已自动领取 ${claimedList.length} 项：${claimedList
                .map((i) => (i.label ? `${i.label}` : i.title || i.activityId))
                .join('、')}`,
            );
          } else if (next && realNameList.length > 0) {
            setNotice(`已开启每日自动领取；${REAL_NAME_GUIDE}。`);
          } else if (next) {
            setNotice('已开启每日自动领取（启动及每日 0 点后自动为所有已登录账号领取）。');
          } else {
            setNotice('已关闭每日自动领取。');
          }
        } catch (error) {
          setLocalError(String((error && error.message) || error));
        } finally {
          setTogglingAuto(false);
        }
      };

      const children = [];
      const busy = refreshing || Boolean(claimingKey) || Boolean(switchingId) || switchingMode || togglingAuto;

      if (!available) {
        children.push(
          h(
            'div',
            { style: styles.hint, key: 'no-session' },
            '在插件内查看与领取每日免费 Tokens 需要平台登录会话。请先在下方用手机号完成「免客户端登录」，或直接前往 ',
            h(
              'a',
              { href: consoleUrl, target: '_blank', rel: 'noopener noreferrer', style: styles.link },
              'SCNet 免费额度控制台 ↗',
            ),
            '。',
          ),
        );
      } else {
        // 多账号自动切号路由提示条
        if (isMulti && routing) {
          if (routing.failover && routing.selectedLabel) {
            const hasRouteBal = typeof routing.scnetMaxBalance === 'number';
            const detail = hasRouteBal
              ? `「${routing.selectedLabel}」（剩余 ${formatTokensZh(routing.scnetMaxBalance)} Tokens${
                  routing.earliestExpireTime ? `，最快 ${formatShortDate(routing.earliestExpireTime)} 到期` : ''
                }）`
              : `「${routing.selectedLabel}」（余量未知）`;
            children.push(
              h(
                'div',
                { style: styles.infoBox, key: 'routing-failover' },
                routingMode === 'earliest-expiry-first'
                  ? `当前策略为「最快到期优先」：本次请求使用最快到期账号${detail}。首选设置保持不变。`
                  : `首选账号 SCNet-Max 免费余量为 0，当前已自动切换至最快到期账号${detail}。首选设置保持不变，首选账号领到新额度后将自动切回。`,
              ),
            );
          } else if (routing.reason === 'all-exhausted') {
            children.push(
              h(
                'div',
                { style: styles.warnBox, key: 'routing-exhausted' },
                totalClaimableCount > 0
                  ? `所有账号的 SCNet-Max 免费余量均为 0（有 ${totalClaimableCount} 个账号今日可领），点击右上角「一键领取全部」即可恢复使用。`
                  : '所有账号的 SCNet-Max 免费余量均为 0，请明日领取或添加新账号。',
              ),
            );
          }
        }

        if (isMulti) {
          // 多账号模式：顶部余量高光卡片 + 分段路由策略切换 + 逐账号独立微卡片
          children.push(
            h(
              'div',
              {
                style: totalScnetMaxBalance > 0 ? styles.heroBanner : styles.heroBannerEmpty,
                key: 'multi-summary',
              },
              h(
                'div',
                { style: { display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 } },
                h('span', { style: styles.heroLabel }, `SCNet-Max 合计免费余量 · 共 ${accountBenefits.length} 个账号`),
                h(
                  'div',
                  {
                    style: {
                      ...styles.heroValue,
                      color: totalScnetMaxBalance > 0 ? '#229954' : '#d97706',
                    },
                  },
                  `${formatTokensZh(totalScnetMaxBalance)} Tokens`,
                ),
                h(
                  'span',
                  { style: styles.hint },
                  routingMode === 'earliest-expiry-first'
                    ? '忽略首选账号，优先消耗最快到期的免费 Token'
                    : '首选账号有余量时先用首选，用尽后自动切最快到期账号',
                ),
              ),
              h(
                'div',
                { style: { display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '4px' } },
                h('span', { style: styles.heroLabel }, '账号路由策略'),
                h(
                  'div',
                  { style: styles.segmentedControl, role: 'group', 'aria-label': '账号路由策略' },
                  [
                    { mode: 'preferred-first', label: '首选优先' },
                    { mode: 'earliest-expiry-first', label: '最快到期优先' },
                  ].map((option) => {
                    const active = routingMode === option.mode;
                    return h(
                      'button',
                      {
                        type: 'button',
                        key: option.mode,
                        className: active ? undefined : 'dsh-scnet-seg-btn',
                        'aria-pressed': active,
                        style: active
                          ? { ...styles.segmentedOptionActive, ...(switchingMode ? styles.buttonDisabled : {}) }
                          : switchingMode
                            ? { ...styles.segmentedOption, ...styles.buttonDisabled }
                            : styles.segmentedOption,
                        disabled: switchingMode || active,
                        onClick: () => changeRoutingMode(option.mode),
                        title:
                          option.mode === 'earliest-expiry-first'
                            ? '忽略首选账号，每次请求都优先使用最快到期的免费 Token'
                            : '首选账号有余量时先用首选，用尽后自动切换到最快到期账号',
                      },
                      option.label,
                    );
                  }),
                ),
              ),
            ),
          );

          if (localError) children.push(h('div', { style: styles.errorBox, key: 'local-err' }, localError));
          if (notice) children.push(h('div', { style: styles.successBox, key: 'notice' }, notice));

          children.push(
            h(
              'div',
              { style: styles.list, key: 'multi-accounts' },
              accountBenefits.map((acc) => {
                const act = Array.isArray(acc.activities) ? acc.activities[0] : null;
                const hasBalance = typeof acc.scnetMaxBalance === 'number';
                const scnetBal = hasBalance ? acc.scnetMaxBalance : 0;
                const isSelected = Boolean(routing && routing.selectedAccountId === acc.accountId);
                const isClaimingThis = Boolean(act && claimingKey === `${acc.accountId}:${act.id}`);
                const isSwitchingThis = switchingId === acc.accountId;
                const needsRealName = Boolean(acc.needsRealName || (act && act.needsRealName));

                let claimNode = null;
                if (acc.sessionExpired) {
                  claimNode = h('span', { style: { ...styles.badge, ...styles.badgeAmber } }, '会话已过期 · Key 仍有效');
                } else if (acc.reason === 'expired') {
                  claimNode = h('span', { style: { ...styles.badge, ...styles.badgeDanger } }, '会话已过期');
                } else if (act && act.hasResource) {
                  if (act.claimed === true) {
                    claimNode = h('span', { style: { ...styles.badge, ...styles.badgeSuccess } }, '✓ 今日已领取');
                  } else if (act.claimed === false && needsRealName) {
                    claimNode = renderRealNameAction();
                  } else if (act.claimed === false && act.eligible) {
                    claimNode = h(
                      'button',
                      {
                        type: 'button',
                        className: 'dsh-scnet-btn-primary',
                        style: isClaimingThis || busy ? { ...styles.buttonPrimary, ...styles.buttonDisabled } : styles.buttonPrimary,
                        disabled: isClaimingThis || busy,
                        onClick: () => claimActivity(act, acc.accountId, acc.label),
                      },
                      isClaimingThis ? '领取中…' : '立即领取',
                    );
                  } else if (act.claimed === false) {
                    claimNode = h(
                      'span',
                      { style: styles.badge, title: act.eligibilityReason || '暂不可领' },
                      '暂不可领',
                    );
                  }
                } else if (acc.error) {
                  claimNode = h('span', { style: { ...styles.hint, ...styles.warn } }, acc.error);
                }

                return h(
                  'div',
                  {
                    style: {
                      ...styles.benefitItem,
                      ...(isSelected ? styles.benefitItemActive : acc.preferred ? styles.benefitItemPreferred : {}),
                    },
                    key: acc.accountId,
                  },
                  h(
                    'div',
                    { style: styles.benefitInfo },
                    h(
                      'div',
                      { style: styles.benefitTitleRow },
                      h('span', null, acc.label || acc.accountId),
                      acc.preferred ? h('span', { style: { ...styles.badge, ...styles.badgePrimary } }, '首选') : null,
                      isSelected ? h('span', { style: { ...styles.badge, ...styles.badgeSuccess } }, '当前生效') : null,
                    ),
                    h(
                      'div',
                      { style: { fontSize: '12px', opacity: 0.9 } },
                      'SCNet-Max：',
                      hasBalance
                        ? h(
                            'strong',
                            { style: scnetBal > 0 ? { color: '#229954' } : { color: '#d97706' } },
                            `剩余 ${formatTokensZh(scnetBal)} Tokens`,
                          )
                        : acc.reason === 'expired'
                          ? h('span', { style: styles.muted }, '会话已过期，暂无法查询')
                          : acc.creditsError
                            ? h('span', { style: styles.warn }, `查询失败（${acc.creditsError}）`)
                            : h('span', { style: styles.muted }, '余量暂未获取'),
                      hasBalance && acc.earliestExpireTime
                        ? h('span', { style: styles.muted }, ` · 最快 ${formatShortDate(acc.earliestExpireTime)} 到期`)
                        : null,
                    ),
                    acc.credits && Array.isArray(acc.credits.activeList) && acc.credits.activeList.length > 0
                      ? renderCreditDetails(acc.credits.activeList)
                      : null,
                  ),
                  h(
                    'div',
                    { style: styles.benefitActions },
                    !acc.preferred
                      ? h(
                          'button',
                          {
                            type: 'button',
                            className: 'dsh-scnet-btn',
                            style: isSwitchingThis || busy ? { ...styles.buttonSmall, ...styles.buttonDisabled } : styles.buttonSmall,
                            disabled: isSwitchingThis || busy,
                            onClick: () => setPreferred(acc.accountId, acc.label),
                          },
                          isSwitchingThis ? '切换中…' : '设为首选',
                        )
                      : null,
                    claimNode,
                  ),
                );
              }),
            ),
          );
        } else {
          // 单账号模式：高光余量横幅 + 活动卡片
          const singleAcc = accountBenefits[0];
          if (credits) {
            const activeList = Array.isArray(credits.activeList) ? credits.activeList : [];
            const scnetMaxBalance =
              typeof credits.scnetMaxBalance === 'number'
                ? credits.scnetMaxBalance
                : activeList
                    .filter((item) => item && typeof item.model === 'string' && item.model.toLowerCase() === 'scnet-max')
                    .reduce((sum, item) => sum + (typeof item.balance === 'number' ? item.balance : 0), 0);
            children.push(
              h(
                'div',
                {
                  style: scnetMaxBalance > 0 ? styles.heroBanner : styles.heroBannerEmpty,
                  key: 'credits-total',
                },
                h(
                  'div',
                  { style: { display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 } },
                  h('span', { style: styles.heroLabel }, 'SCNet-Max 专属免费余量'),
                  h(
                    'div',
                    {
                      style: {
                        ...styles.heroValue,
                        color: scnetMaxBalance > 0 ? '#229954' : '#d97706',
                      },
                    },
                    `${formatTokensZh(scnetMaxBalance)} Tokens`,
                  ),
                  h(
                    'div',
                    { style: styles.benefitMeta },
                    credits.earliestScnetMaxExpireTime
                      ? h('span', null, `最快 ${formatShortDate(credits.earliestScnetMaxExpireTime)} 到期`)
                      : null,
                    credits.totalBalance !== scnetMaxBalance
                      ? h('span', null, `全模型总余量 ${formatTokensZh(credits.totalBalance)}`)
                      : credits.totalPurchaseCount > 0
                        ? h('span', null, `总量 ${formatTokensZh(credits.totalPurchaseCount)} · 已用 ${formatTokensZh(credits.totalUsed)}`)
                        : null,
                  ),
                ),
              ),
            );
            if (activeList.length > 0) {
              children.push(
                h(
                  'div',
                  { style: { ...styles.row, ...styles.muted }, key: 'credits-detail' },
                  h('span', { style: styles.key }, '生效额度'),
                  renderCreditDetails(activeList),
                ),
              );
            }
            if (scnetMaxBalance <= 0 && benefits.claimableCount > 0) {
              children.push(
                h(
                  'div',
                  { style: styles.warnBox, key: 'credits-empty' },
                  '当前 SCNet-Max 免费余量为 0，点击下方「立即领取」后即可免费使用 SCNet-Max。',
                ),
              );
            }
          } else if (benefits.creditsError) {
            children.push(
              h(
                'div',
                { style: styles.hint, key: 'credits-err' },
                `免费额度统计暂不可用：${benefits.creditsError}`,
              ),
            );
          }

          if (benefits.error && !localError) {
            children.push(h('div', { style: styles.errorBox, key: 'server-err' }, benefits.error));
          }
          if (localError) {
            children.push(h('div', { style: styles.errorBox, key: 'local-err' }, localError));
          }
          if (notice) {
            children.push(h('div', { style: styles.successBox, key: 'notice' }, notice));
          }

          if (activities.length === 0) {
            children.push(
              h(
                'div',
                { style: styles.muted, key: 'empty' },
                refreshing
                  ? '正在获取每日免费额度活动…'
                  : benefits.checkedAt
                    ? '当前暂无每日免费 Tokens 领取活动。'
                    : '尚未加载活动状态，点击右上角「刷新」获取。',
              ),
            );
          } else {
            children.push(
              h(
                'div',
                { style: styles.list, key: 'activities' },
                activities.map((act) => {
                  const start = formatShortDate(act.startTime);
                  const end = formatShortDate(act.endTime);
                  const range = start && end ? `${start} – ${end}` : start ? `${start} 开始` : end ? `${end} 截止` : '';
                  const accId = singleAcc ? singleAcc.accountId : undefined;
                  const isClaiming = claimingKey === `${accId || 'default'}:${act.id}` || act.claiming === true;
                  const claimedLabel = act.badge && act.badge.includes('每日') ? '✓ 今日已领取' : '✓ 已领取';

                  let actionNode = null;
                  if (act.hasResource) {
                    if (act.claimed === true) {
                      actionNode = h(
                        'span',
                        { style: { ...styles.badge, ...styles.badgeSuccess } },
                        claimedLabel,
                      );
                    } else if (act.claimed === false) {
                      if (act.needsRealName) {
                        actionNode = renderRealNameAction();
                      } else if (act.eligible) {
                        actionNode = h(
                          'button',
                          {
                            type: 'button',
                            className: 'dsh-scnet-btn-primary',
                            style: isClaiming || busy ? { ...styles.buttonPrimary, ...styles.buttonDisabled } : styles.buttonPrimary,
                            disabled: isClaiming || busy,
                            onClick: () => claimActivity(act, accId, singleAcc && singleAcc.label),
                          },
                          isClaiming ? '领取中…' : '立即领取',
                        );
                      } else {
                        actionNode = h(
                          'button',
                          {
                            type: 'button',
                            style: { ...styles.button, ...styles.buttonDisabled },
                            disabled: true,
                            title: act.eligibilityReason || '暂不符合领取条件',
                          },
                          '暂不可领',
                        );
                      }
                    } else {
                      actionNode = h(
                        'span',
                        { style: styles.hint },
                        act.statusError || '状态待确认',
                      );
                    }
                  }

                  return h(
                    'div',
                    { style: styles.benefitItem, key: act.id },
                    h(
                      'div',
                      { style: styles.benefitInfo },
                      h(
                        'div',
                        { style: styles.benefitTitleRow },
                        h('span', null, act.title || act.name || act.id),
                        act.badge ? h('span', { style: { ...styles.badge, ...styles.badgePrimary } }, act.badge) : null,
                      ),
                      act.description
                        ? h('div', { style: { fontSize: '12px', opacity: 0.85, whiteSpace: 'pre-line' } }, act.description)
                        : null,
                      act.notice ? h('div', { style: styles.hint }, act.notice) : null,
                      range ? h('div', { style: styles.benefitMeta }, h('span', null, range)) : null,
                    ),
                    h('div', { style: styles.benefitActions }, actionNode),
                  );
                }),
              ),
            );
          }
        }

        children.push(
          h(ToggleSwitch, {
            key: 'auto-claim',
            checked: autoClaim,
            disabled: togglingAuto,
            onChange: toggleAutoClaim,
            label: '每日自动领取免费额度',
            description: isMulti
              ? '启动及每日北京时间 0 点后自动为所有已登录账号领取'
              : '启动及每日北京时间 0 点后自动领取符合条件的免费活动',
          }),
        );

        children.push(
          h(
            'div',
            { style: styles.surfacePanel, key: 'keepalive-card' },
            h(
              'div',
              { style: styles.benefitTitleRow },
              h('span', { key: 'ka-title' }, '会话保活（自动续期）'),
              h('span', { style: { ...styles.muted, fontSize: '11.5px', fontWeight: 400 }, key: 'ka-sub' }, 'Cookie 滑动续期 · Key 定期保活'),
            ),
            h(
              'div',
              { style: { display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap' } },
              h(
                'label',
                { style: { ...styles.heroLabel, display: 'inline-flex', alignItems: 'center', gap: '6px' }, key: 'ka-hours-label' },
                '基准',
                h('input', {
                  type: 'number',
                  min: '1',
                  max: '720',
                  'aria-label': '会话保活基准小时数',
                  className: 'dsh-scnet-input',
                  style: { ...styles.input, width: '76px', flex: '0 0 auto', alignSelf: 'auto', textAlign: 'center' },
                  value: kaHours,
                  onChange: (event) => setKaHours(event.target.value),
                }),
                '小时',
              ),
              h(
                'label',
                { style: { ...styles.heroLabel, display: 'inline-flex', alignItems: 'center', gap: '6px' }, key: 'ka-jitter-label' },
                '波动',
                h('input', {
                  type: 'number',
                  min: '0',
                  max: '1440',
                  'aria-label': '会话保活波动分钟数',
                  className: 'dsh-scnet-input',
                  style: { ...styles.input, width: '76px', flex: '0 0 auto', alignSelf: 'auto', textAlign: 'center' },
                  value: kaJitter,
                  onChange: (event) => setKaJitter(event.target.value),
                }),
                '分钟',
              ),
              h(
                'button',
                {
                  type: 'button',
                  key: 'ka-save',
                  className: 'dsh-scnet-btn',
                  style: savingKeepalive ? { ...styles.button, ...styles.buttonDisabled } : styles.button,
                  disabled: savingKeepalive,
                  onClick: saveKeepalive,
                },
                savingKeepalive ? '保存中…' : '保存',
              ),
            ),
            h(
              'span',
              { style: styles.hint },
              '每个账号每次续期都在「基准±波动」内随机（如基准 8 小时、波动 240 分钟，则在 4–12 小时内随机），避免多账号同时打平台；DSH 常开时平台会话 Cookie 滑动续期、模型 Key 定期保活。',
            ),
          ),
        );
      }

      return h(
        'div',
        { style: styles.group },
        h(
          'div',
          { style: styles.groupHeader },
          h('div', { style: styles.groupTitle }, '活动福利与免费额度'),
          available
            ? h(
                'div',
                { style: styles.actionRow },
                isMulti && totalClaimableCount > 0
                  ? h(
                      'button',
                      {
                        type: 'button',
                        className: 'dsh-scnet-btn-primary',
                        style: busy ? { ...styles.buttonPrimary, ...styles.buttonDisabled } : styles.buttonPrimary,
                        disabled: busy,
                        onClick: claimAllAccounts,
                        title: '为所有今日未领取的已登录账号一键领取每日免费 3000 万 Tokens',
                      },
                      claimingKey === '__all__' ? '领取中…' : `一键领取全部 (${totalClaimableCount})`,
                    )
                  : null,
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'dsh-scnet-btn',
                    style: refreshing ? { ...styles.button, ...styles.buttonDisabled } : styles.button,
                    disabled: refreshing,
                    onClick: refreshBenefits,
                    title: '重新查询每日领取状态与免费额度余量',
                  },
                  refreshing ? '刷新中…' : '刷新',
                ),
              )
            : null,
        ),
        children,
      );
    }

    /** 顶部状态摘要：一眼看出插件/凭据/登录是否正常，不用逐段读。 */
    function StatusBadges({ data }) {
      if (!data) return null;
      const items = [];
      if (data.registered === false) items.push({ text: '插件未注册', warn: true });
      else items.push({ text: '插件已注册' });
      if (data.suspended) items.push({ text: '已停用', warn: true });
      if (data.credential && data.credential.source === 'login') items.push({ text: '免客户端登录' });
      else if (data.credential && data.credential.source === 'config') {
        items.push({ text: '配置 apiKey' });
      } else if (isFirstRunUnauthenticated(data)) {
        items.push({ text: '待登录' });
      } else if (data.credential && data.credential.source === 'unavailable') {
        items.push({ text: '凭据不可用', warn: true });
      }
      if (data.login && data.login.phase === 'expired') items.push({ text: '登录已过期', warn: true });
      const loginAccounts = data.login && Array.isArray(data.login.accounts) ? data.login.accounts : [];
      if (loginAccounts.length > 1) {
        items.push({ text: `${loginAccounts.length} 个账号` });
      }
      if (data.benefits && data.benefits.available) {
        const totalClaimable =
          typeof data.benefits.totalClaimableCount === 'number'
            ? data.benefits.totalClaimableCount
            : data.benefits.claimableCount || 0;
        const totalScnetBal =
          typeof data.benefits.totalScnetMaxBalance === 'number'
            ? data.benefits.totalScnetMaxBalance
            : data.benefits.credits && typeof data.benefits.credits.scnetMaxBalance === 'number'
              ? data.benefits.credits.scnetMaxBalance
              : 0;
        if (totalClaimable > 0) {
          items.push({ text: `待领福利 (${totalClaimable})`, tone: 'amber' });
        } else if (totalScnetBal > 0) {
          items.push({
            text: `SCNet-Max 余量 ${formatTokensZh(totalScnetBal)}`,
            tone: 'success',
          });
        }
      }
      return h(
        'div',
        { style: styles.badges },
        items.map((item, index) => {
          const badgeToneStyle = item.warn
            ? styles.badgeDanger
            : item.tone === 'amber'
              ? styles.badgeAmber
              : item.tone === 'success'
                ? styles.badgeSuccess
                : {};
          const showDot = Boolean(item.warn || item.tone === 'amber' || item.tone === 'success');
          return h(
            'span',
            {
              style: { ...styles.badge, ...badgeToneStyle },
              key: index,
            },
            showDot ? h('span', { style: styles.statusDot, 'aria-hidden': 'true' }) : null,
            item.text,
          );
        }),
      );
    }

    /** Token 用量：累计（单位 M）+ 缓存命中率 + 最近一次；数据来自现有 /status。 */
    function UsageGroup({ data }) {
      const usage = (data && data.usage) || {};
      const enabled = usage.enabled !== false;
      const requests = typeof usage.requests === 'number' ? usage.requests : 0;
      const hasUsage = requests > 0;
      // 输入总量 = 未命中 + 缓存命中 + 缓存写入；兼容只有 inputTokens 的旧快照。
      const promptTokens =
        typeof usage.promptTokens === 'number' ? usage.promptTokens : typeof usage.inputTokens === 'number' ? usage.inputTokens : 0;
      const outputTokens = typeof usage.outputTokens === 'number' ? usage.outputTokens : 0;
      const cacheHitRate =
        typeof usage.cacheHitRate === 'number'
          ? usage.cacheHitRate
          : promptTokens > 0 && typeof usage.cacheReadTokens === 'number'
            ? usage.cacheReadTokens / promptTokens
            : 0;
      const last = usage.last && typeof usage.last === 'object' ? usage.last : null;
      const children = [];

      if (hasUsage) {
        children.push(
          h(
            'div',
            { style: styles.metricGrid, key: 'metrics' },
            h(
              'div',
              { style: styles.metricCard },
              h('span', { style: styles.metricLabel }, '累计输入'),
              h('span', { style: styles.metricValue }, formatMillions(promptTokens)),
              h('span', { style: styles.metricSub }, '含缓存命中'),
            ),
            h(
              'div',
              { style: styles.metricCard },
              h('span', { style: styles.metricLabel }, '累计输出'),
              h('span', { style: styles.metricValue }, formatMillions(outputTokens)),
              h('span', { style: styles.metricSub }, '模型生成'),
            ),
            h(
              'div',
              { style: styles.metricCard },
              h('span', { style: styles.metricLabel }, '缓存命中率'),
              h(
                'span',
                { style: { ...styles.metricValue, color: cacheHitRate >= 0.5 ? '#229954' : 'inherit' } },
                formatPercent(cacheHitRate),
              ),
              h('span', { style: styles.metricSub }, `共 ${formatCount(requests)} 次请求`),
            ),
          ),
        );
      } else {
        children.push(
          h(
            'div',
            { style: styles.surfacePanel, key: 'total' },
            h(
              'span',
              { style: styles.muted },
              enabled ? '还没有记录到模型请求' : '配置里已关闭 recordUsage',
            ),
          ),
        );
      }

      if (last && last.at) {
        const lastRate =
          typeof last.cacheHitRate === 'number'
            ? last.cacheHitRate
            : typeof last.promptTokens === 'number' && last.promptTokens > 0 && typeof last.cacheReadTokens === 'number'
              ? last.cacheReadTokens / last.promptTokens
              : 0;
        const lastPrompt = typeof last.promptTokens === 'number' ? last.promptTokens : last.inputTokens;
        children.push(
          h(
            'div',
            { style: { ...styles.surfacePanel, gap: '2px' }, key: 'last' },
            h(
              'div',
              { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' } },
              h(
                'span',
                { style: { fontSize: '12px', fontWeight: 500 } },
                '最近一次 · ',
                h('span', { style: styles.mono }, last.model || '未知模型'),
              ),
              h('span', { style: styles.hint }, new Date(last.at).toLocaleString()),
            ),
            h(
              'div',
              { style: styles.hint },
              `${formatMillions(lastPrompt)} 输入 / ${formatMillions(last.outputTokens)} 输出 · 命中率 ${formatPercent(lastRate)}`,
            ),
          ),
        );
      }

      children.push(
        h(
          'div',
          { style: styles.hint, key: 'hint' },
          '输入含缓存命中的部分，单位 M（百万 token）；只统计 token 计数，不记录 prompt。',
        ),
      );

      return h('div', { style: styles.group }, h('div', { style: styles.groupTitle }, 'Token 用量'), children);
    }

    function CatalogGroup({ data, onChanged }) {
      const models = (data && data.models) || [];
      const catalog = (data && data.catalog) || {};
      const gateway = catalog.gateway;
      const freeOnly = catalog.freeOnly !== false;
      const explicitModels = Array.isArray(catalog.explicitModels) ? catalog.explicitModels : [];
      const lockedByConfig = explicitModels.length > 0;
      const [busy, setBusy] = react.useState(false);
      const [toggleError, setToggleError] = react.useState(null);

      const toggleFreeOnly = async () => {
        setBusy(true);
        setToggleError(null);
        try {
          const result = await postJson(LOGIN_PATHS.freeOnly, { freeOnly: !freeOnly });
          if (result && result.error) setToggleError(result.error);
          if (result && result.status && onChanged) onChanged(result.status);
        } catch (error) {
          // 之前这里静默失败：开关弹回去，用户不知道发生了什么。
          setToggleError(String((error && error.message) || error));
        } finally {
          setBusy(false);
        }
      };

      const sourceLabel =
        catalog.source === 'gateway'
          ? '网关实时列表'
          : catalog.source === 'builtin'
            ? '内置 SCNet-Max'
            : null;
      const children = [
        h(ToggleSwitch, {
          key: 'switch',
          checked: freeOnly,
          disabled: busy || lockedByConfig,
          onChange: toggleFreeOnly,
          label: '只显示免费模型',
          description: lockedByConfig
            ? '已用 modelIds 指定模型，这个开关不生效'
            : freeOnly
              ? '关闭后会拉取网关实时模型列表并全部注册进 DSH，可能产生费用'
              : '已注册全部实时模型进 DSH，注意计费',
        }),
      ];
      if (toggleError) {
        children.push(h('div', { style: styles.errorBox, key: 'toggle-error' }, toggleError));
      }
      if (models.length === 0) {
        children.push(h('div', { key: 'empty', style: styles.muted }, '没有可用模型。请先在 SCNet 客户端登录并发起一次对话。'));
      } else {
        children.push(
          h(
            'div',
            { style: styles.modelList, key: 'list' },
            models.map((model, index) =>
              h(
                'div',
                {
                  className: 'dsh-scnet-row-hover',
                  style: { ...styles.modelRow, borderTop: index === 0 ? 'none' : styles.modelRow.borderTop },
                  key: model.id,
                },
                h(
                  'span',
                  { style: styles.modelName },
                  h('span', { style: { ...styles.mono, fontWeight: 600 } }, model.id),
                  model.priceLabel === 'free'
                    ? h('span', { style: { ...styles.badge, ...styles.badgeSuccess } }, '免费')
                    : h('span', { style: { ...styles.badge, ...styles.badgeAmber } }, model.priceLabel || '计费'),
                  model.reasoning ? h('span', { style: { ...styles.badge, ...styles.badgePrimary } }, '思考') : null,
                  Array.isArray(model.input) && model.input.includes('image')
                    ? h('span', { style: { ...styles.badge, ...styles.badgeInfo } }, '图片')
                    : null,
                  // 目录明确说「不支持工具调用」时标出来：DSH 是 agent，仍然会下发
                  // 工具定义，用户选它之前值得知道这个模型可能忽略工具。
                  model.toolCalling === false
                    ? h('span', { style: { ...styles.badge, ...styles.badgeDanger } }, '不支持工具')
                    : null,
                ),
                h(
                  'span',
                  {
                    style: { ...styles.mono, ...styles.muted, fontSize: '11.5px' },
                    title: `${model.contextWindow} ctx / ${model.maxTokens} out`,
                  },
                  `${formatCompactTokens(model.contextWindow)} ctx · ${formatCompactTokens(model.maxTokens)} out`,
                ),
              ),
            ),
          ),
        );
      }

      if (gateway) {
        children.push(
          h(
            'div',
            { style: { ...styles.hint, paddingTop: '2px' }, key: 'gw' },
            gateway.ok
              ? `${catalog.source === 'gateway' ? '网关实时列表' : '网关校验'}：在线 ${gateway.count} 个模型${
                  Array.isArray(gateway.missing) && gateway.missing.length > 0
                    ? `，本地多出 ${gateway.missing.join('、')}`
                    : ''
                }`
              : `网关校验未执行/失败：${gateway.error || '未知原因'}（不影响使用）`,
          ),
        );
      }
      if (catalog.error) {
        children.push(h('div', { style: styles.hint, key: 'cerr' }, catalog.error));
      }

      return h(
        'div',
        { style: styles.group },
        h(
          'div',
          { style: styles.groupHeader },
          h('div', { style: styles.groupTitle }, '模型'),
          h(
            'div',
            { style: styles.actionRow },
            h('span', { style: styles.badge }, `已注册 ${models.length} 个`),
            freeOnly ? h('span', { style: { ...styles.badge, ...styles.badgeSuccess } }, '仅免费') : null,
            sourceLabel ? h('span', { style: styles.badge }, sourceLabel) : null,
          ),
        ),
        children,
      );
    }

    /**
     * 免客户端登录卡片（只做短信登录）。
     *
     * 为什么只有短信：
     *   · 账号密码要把密码交给插件进程，收益低于风险；
     *   · 微信扫码接口对非微信客户端恒 402（docs/scnet-api.md §9.4），做不了。
     */
    function LoginGroup({ data, onChanged }) {
      const login = (data && data.login) || {};
      const loginAccounts = Array.isArray(login.accounts) ? login.accounts : [];
      const [phone, setPhone] = react.useState('');
      const [smsCode, setSmsCode] = react.useState('');
      const [captchaText, setCaptchaText] = react.useState('');
      const [captchaImage, setCaptchaImage] = react.useState(null);
      const [setAsPreferred, setSetAsPreferred] = react.useState(false);
      const [showAddForm, setShowAddForm] = react.useState(false);
      const [busy, setBusy] = react.useState(null); // 'captcha' | 'sms' | 'submit' | 'logout' | 'validate' | 'prefer:*' | 'remove:*'
      const [notice, setNotice] = react.useState(null);
      const [smsSent, setSmsSent] = react.useState(false);
      const [cooldown, setCooldown] = react.useState(0);

      const hasAnyAccount = loginAccounts.length > 0;
      const authorized = login.phase === 'authorized' || loginAccounts.some((a) => a.phase === 'authorized');
      const expired = login.phase === 'expired';

      // 发送成功后 60 秒倒计时（平台文案就是「请 60 秒后重试」）。
      react.useEffect(() => {
        if (cooldown <= 0) return undefined;
        const timer = setTimeout(() => setCooldown((n) => n - 1), 1000);
        return () => clearTimeout(timer);
      }, [cooldown]);

      const applyStatus = (result) => {
        if (result && result.status && onChanged) onChanged(result.status);
      };

      const run = async (key, path, body, successText) => {
        if (typeof path !== 'string' || !path.startsWith('/plugins/')) {
          setNotice({ kind: 'error', text: `内部错误：请求路径无效（${String(path)}）` });
          return null;
        }
        setBusy(key);
        setNotice(null);
        try {
          const result = await postJson(path, body);
          const failure = actionErrorText(result);
          if (failure) setNotice({ kind: 'error', text: failure });
          else if (successText) setNotice({ kind: 'ok', text: successText });
          applyStatus(result);
          return result;
        } catch (error) {
          setNotice({ kind: 'error', text: String((error && error.message) || error) });
          return null;
        } finally {
          setBusy(null);
        }
      };

      const loadCaptcha = async () => {
        setBusy('captcha');
        try {
          const result = await postJson(LOGIN_PATHS.captcha, {});
          if (result && result.ok && result.image) setCaptchaImage(result.image);
          else if (result && result.message) setNotice({ kind: 'error', text: result.message });
        } catch (error) {
          setNotice({ kind: 'error', text: String((error && error.message) || error) });
        } finally {
          setBusy(null);
        }
      };

      const sendSms = async () => {
        if (!phone.trim()) {
          setNotice({ kind: 'error', text: '请先填写手机号' });
          return;
        }
        const result = await run(
          'sms',
          LOGIN_PATHS.sms,
          { phone: phone.trim(), captcha: captchaText.trim() },
          null,
        );
        if (result && result.ok) {
          setSmsSent(true);
          setCooldown(60);
          setNotice({ kind: 'ok', text: '验证码已发送，请查收短信（60 秒内可重发）' });
          setCaptchaText('');
        } else if (result) {
          const reason = result.reason;
          if (reason === 'too-frequent') setNotice({ kind: 'error', text: '发送过于频繁，请稍后再试' });
          else if (reason === 'captcha-invalid') {
            setNotice({ kind: 'error', text: '图形验证码不正确，请重新输入' });
            loadCaptcha();
          } else if (reason === 'virtual-number') {
            setNotice({ kind: 'error', text: '平台不支持虚拟号码，请更换手机号' });
          } else {
            setNotice({ kind: 'error', text: result.message || '发送失败，请稍后重试' });
            loadCaptcha();
          }
        }
      };

      const submit = async () => {
        if (!phone.trim()) {
          setNotice({ kind: 'error', text: '请填写手机号' });
          return;
        }
        if (!smsCode.trim()) {
          setNotice({ kind: 'error', text: '请填写短信验证码' });
          return;
        }
        const addingMore = hasAnyAccount;
        const result = await run(
          'submit',
          LOGIN_PATHS.submit,
          {
            phone: phone.trim(),
            smsCode: smsCode.trim(),
            captcha: captchaText.trim(),
            setAsPreferred: addingMore ? setAsPreferred : true,
          },
          addingMore ? '账号添加成功' : '登录成功',
        );
        if (result && result.ok) {
          setPhone('');
          setSmsCode('');
          setCaptchaText('');
          setCaptchaImage(null);
          setSmsSent(false);
          setCooldown(0);
          setSetAsPreferred(false);
          setShowAddForm(false);
          if (result.via === 'register') {
            setNotice({ kind: 'ok', text: '登录成功，已为你自动注册 SCNet 账号' });
          }
        } else if (result && result.error) {
          setNotice({ kind: 'error', text: result.error });
        }
      };

      const signOut = async () => {
        await run('logout', LOGIN_PATHS.logout, {}, '已退出全部登录账号（本插件已停用）');
      };

      const resume = async () => {
        await run('resume', LOGIN_PATHS.resume, {}, '已恢复使用');
      };

      const validate = async () => {
        const result = await run(
          'validate',
          LOGIN_PATHS.validate,
          {},
          null,
        );
        if (result && result.ok) {
          setNotice({ kind: 'ok', text: loginAccounts.length > 1 ? '全部账号平台会话有效，过期的模型 Key 已尝试换新' : '平台会话有效，过期的模型 Key 已尝试换新' });
        } else if (result && result.anyOk) {
          setNotice({
            kind: 'error',
            text: result.error || '部分账号平台会话已过期（若模型 Key 仍有效可继续使用，否则请重新登录）',
          });
        }
      };

      const preferAccount = async (acc) => {
        await run(`prefer:${acc.id}`, ACCOUNT_PATHS.prefer, { accountId: acc.id }, `已将「${acc.label || acc.id}」设为首选账号`);
      };

      const removeAccount = async (acc) => {
        await run(`remove:${acc.id}`, ACCOUNT_PATHS.remove, { accountId: acc.id }, `已移除账号「${acc.label || acc.id}」`);
      };

      const buttonStyle = (disabled) =>
        disabled ? { ...styles.button, ...styles.buttonDisabled } : styles.button;

      const credential = data?.credential;
      const firstRunUnauthenticated = isFirstRunUnauthenticated(data);
      const children = [
        h(
          'div',
          { style: styles.surfacePanel, key: 'summary-panel' },
          h(
            'div',
            { style: styles.row },
            h('span', { style: styles.key }, '当前模型 Key'),
            h(
              'span',
              { style: styles.value },
              firstRunUnauthenticated ? '待登录（完成下方手机号登录后自动获取）' : credentialSourceText(credential?.source),
              credential?.maskedKey
                ? h('span', { style: { ...styles.mono, ...styles.muted } }, `　${credential.maskedKey}`)
                : null,
            ),
          ),
          h(
            'div',
            { style: styles.row },
            h('span', { style: styles.key }, '状态'),
            h(
              'span',
              { style: styles.value },
              hasAnyAccount
                ? `已登录 ${loginAccounts.length} 个账号`
                : loginPhaseText(login),
              login.account && login.account.userName
                ? h('span', { style: styles.muted }, `　首选：${login.account.userName}`)
                : null,
              login.account && login.account.mobile
                ? h('span', { style: styles.muted }, `　${login.account.mobile}`)
                : null,
            ),
          ),
        ),
        !firstRunUnauthenticated && credential?.error && (hasAnyAccount || credential.error !== login.error)
          && !loginAccounts.some((account) => account.error === credential.error)
          ? h('div', { style: styles.errorBox, key: 'credential-error' }, credential.error)
          : null,
      ];

      const suspendedView = Boolean(data && data.suspended);
      if (suspendedView) {
        children.push(
          h(
            'div',
            { key: 'suspended', style: styles.warnBox },
            '已退出登录，本插件已停用（不会再向 DSH 提供任何 Key；重启 DSH 后仍保持停用）。',
          ),
        );
        children.push(
          h(
            'div',
            { style: styles.linkRow, key: 'resume' },
            h(
              'button',
              {
                type: 'button',
                className: 'dsh-scnet-btn-primary',
                style: busy !== null ? { ...styles.buttonPrimary, ...styles.buttonDisabled } : styles.buttonPrimary,
                disabled: busy !== null,
                onClick: resume,
              },
              busy === 'resume' ? '恢复中…' : '恢复使用',
            ),
            h(
              'span',
              { style: styles.hint },
              '恢复后按当前登录会话重新供 key；也可以直接在下面重新登录。',
            ),
          ),
        );
      }

      // 已登录账号池列表（可选择首选账号、单独移除、或添加新账号）
      if (hasAnyAccount && !suspendedView) {
        children.push(
          h(
            'div',
            { style: styles.list, key: 'account-pool' },
            loginAccounts.map((acc) => {
              const isPref = acc.preferred === true;
              const isExpiredAcc = acc.phase === 'expired';
              const isSessionExpired = Boolean(acc.sessionExpired);
              const isFailedAcc = acc.phase === 'failed';
              return h(
                'div',
                {
                  style: {
                    ...styles.benefitItem,
                    ...(isPref ? styles.benefitItemPreferred : {}),
                  },
                  key: acc.id,
                },
                h(
                  'div',
                  { style: styles.benefitInfo },
                  h(
                    'div',
                    { style: styles.benefitTitleRow },
                    h('span', null, acc.label || acc.userName || acc.mobile || acc.id),
                    isPref ? h('span', { style: { ...styles.badge, ...styles.badgePrimary } }, '首选账号') : null,
                    isExpiredAcc
                      ? h('span', { style: { ...styles.badge, ...styles.badgeDanger } }, '会话已过期')
                      : isSessionExpired
                        ? h('span', { style: { ...styles.badge, ...styles.badgeAmber } }, '会话已过期 · Key 仍有效')
                        : isFailedAcc
                        ? h('span', { style: { ...styles.badge, ...styles.badgeDanger } }, '状态异常')
                        : null,
                  ),
                  h(
                    'div',
                    { style: styles.benefitMeta },
                    acc.mobile && acc.label !== acc.mobile ? h('span', null, acc.mobile) : null,
                    acc.maskedKey ? h('span', { style: styles.mono }, acc.maskedKey) : null,
                    acc.expiresAt ? h('span', null, `${formatExpiry(acc.expiresAt)}换新`) : null,
                  ),
                  acc.error
                    ? h('div', { style: { ...styles.hint, ...styles.warn } }, acc.error)
                    : null,
                ),
                h(
                  'div',
                  { style: styles.actionRow },
                  !isPref
                    ? h(
                        'button',
                        {
                          type: 'button',
                          className: 'dsh-scnet-btn',
                          style: busy !== null ? { ...styles.buttonSmall, ...styles.buttonDisabled } : styles.buttonSmall,
                          disabled: busy !== null,
                          onClick: () => preferAccount(acc),
                        },
                        busy === `prefer:${acc.id}` ? '切换中…' : '设为首选',
                      )
                    : null,
                  isExpiredAcc || isSessionExpired
                    ? h(
                        'button',
                        {
                          type: 'button',
                          className: 'dsh-scnet-btn-primary',
                          style: busy !== null ? { ...styles.buttonPrimary, ...styles.buttonDisabled, padding: '3px 9px', fontSize: '11.5px' } : { ...styles.buttonPrimary, padding: '3px 9px', fontSize: '11.5px' },
                          disabled: busy !== null,
                          onClick: () => {
                            setShowAddForm(true);
                            setNotice({ kind: 'ok', text: '请填写该账号手机号并重新获取短信验证码' });
                          },
                          title: '使用该账号手机号重新登录，续期平台会话',
                        },
                        isExpiredAcc ? '重新登录' : '续期会话',
                      )
                    : null,
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'dsh-scnet-btn-danger',
                      style: busy !== null ? { ...styles.buttonSmall, ...styles.buttonDisabled } : styles.buttonSmall,
                      disabled: busy !== null,
                      onClick: () => removeAccount(acc),
                      title: '退出并移除该账号（不影响其他已登录账号）',
                    },
                    busy === `remove:${acc.id}` ? '移除中…' : '移除',
                  ),
                ),
              );
            }),
          ),
        );
      }

      if (login.error && !hasAnyAccount) {
        children.push(h('div', { key: 'err', style: styles.errorBox }, login.error));
      }
      if (notice) {
        children.push(
          h(
            'div',
            {
              key: 'notice',
              role: notice.kind === 'error' ? 'alert' : 'status',
              'aria-live': notice.kind === 'error' ? 'assertive' : 'polite',
              style: notice.kind === 'error' ? styles.errorBox : styles.successBox,
            },
            notice.text,
          ),
        );
      }

      if (hasAnyAccount && !suspendedView) {
        children.push(
          h(
            'div',
            { style: styles.linkRow, key: 'actions' },
            h(
              'button',
              {
                type: 'button',
                className: 'dsh-scnet-btn-primary',
                style: busy !== null ? { ...styles.buttonPrimary, ...styles.buttonDisabled } : styles.buttonPrimary,
                disabled: busy !== null,
                onClick: () => setShowAddForm((prev) => !prev),
                key: 'add',
              },
              showAddForm ? '收起添加表单' : '+ 添加账号',
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'dsh-scnet-btn',
                style: buttonStyle(busy !== null),
                disabled: busy !== null,
                onClick: validate,
                key: 'v',
              },
              busy === 'validate' ? '检查中…' : '检查登录',
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'dsh-scnet-btn-danger',
                style: buttonStyle(busy !== null),
                disabled: busy !== null,
                onClick: signOut,
                key: 'o',
                title: '清除全部登录会话，并停用本插件的 Key 供给；可随时点「恢复使用」',
              },
              busy === 'logout' ? '退出中…' : loginAccounts.length > 1 ? '全部退出' : '退出登录',
            ),
            h(
              'span',
              { style: styles.hint, key: 'hint' },
              login.sessionFile ? `凭据保存在 ${login.sessionFile}` : '',
            ),
          ),
        );
      }

      const hasExpiredAccount = loginAccounts.some((account) => account.phase === 'expired');
      const shouldShowForm = !hasAnyAccount || suspendedView || showAddForm || (!authorized && (expired || hasExpiredAccount));

      if (shouldShowForm) {
        children.push(
          h(
            'div',
            { style: styles.formPanel, key: 'form-panel' },
            h(
              'div',
              { style: styles.hint, key: 'intro' },
              hasAnyAccount && !suspendedView
                ? '输入另一个手机号添加新账号（或输入已过期账号的手机号重新登录续期）；首选账号 SCNet-Max 余量用完后会自动切换至最快到期账号。'
                : suspendedView
                  ? '重新登录会同时恢复本插件供 key。'
                  : expired
                    ? '平台会话已过期，重新用手机验证码登录一次即可（不需要客户端）。'
                    : '不安装 SCNet 客户端也能用：用手机号收一条短信验证码登录平台，插件会自己换到模型 Key，支持添加多个账号轮换。',
            ),
            h(
              'form',
              {
                style: styles.form,
                key: 'form',
                onSubmit: (event) => {
                  event.preventDefault();
                  if (busy === null) submit();
                },
              },
              h('input', {
                className: 'dsh-scnet-input',
                style: styles.input,
                placeholder: '手机号（国内 11 位）',
                value: phone,
                inputMode: 'tel',
                autoComplete: 'tel',
                maxLength: 16,
                'aria-label': '手机号',
                onChange: (event) => setPhone(event.target.value),
              }),
              h(
                'div',
                { style: styles.formRow },
                h('input', {
                  className: 'dsh-scnet-input',
                  style: { ...styles.input, ...styles.inputInline },
                  placeholder: '图形验证码',
                  value: captchaText,
                  autoComplete: 'off',
                  maxLength: 8,
                  'aria-label': '图形验证码',
                  onChange: (event) => setCaptchaText(event.target.value),
                }),
                captchaImage
                  ? h('img', {
                      src: captchaImage,
                      alt: '图形验证码',
                      style: styles.captcha,
                      onClick: loadCaptcha,
                      title: '点击刷新图形验证码',
                    })
                  : h(
                      'button',
                      {
                        type: 'button',
                        className: 'dsh-scnet-btn',
                        style: { ...buttonStyle(busy === 'captcha'), height: '34px' },
                        disabled: busy === 'captcha',
                        onClick: loadCaptcha,
                      },
                      busy === 'captcha' ? '获取中…' : '获取验证码',
                    ),
              ),
              h(
                'div',
                { style: styles.formRow },
                h('input', {
                  className: 'dsh-scnet-input',
                  style: { ...styles.input, ...styles.inputInline },
                  placeholder: '6 位短信验证码',
                  value: smsCode,
                  inputMode: 'numeric',
                  autoComplete: 'one-time-code',
                  maxLength: 6,
                  'aria-label': '短信验证码',
                  onChange: (event) => setSmsCode(event.target.value),
                }),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'dsh-scnet-btn',
                    style: { ...buttonStyle(busy !== null || cooldown > 0), height: '34px' },
                    disabled: busy !== null || cooldown > 0,
                    onClick: sendSms,
                  },
                  busy === 'sms' ? '发送中…' : cooldown > 0 ? `${cooldown} 秒后重发` : '发送短信验证码',
                ),
              ),
              h(
                'div',
                { style: styles.hint },
                smsSent ? '短信已发送，请填入上方 6 位验证码。' : '先获取并填写图形验证码，再点击「发送短信验证码」。',
              ),
              hasAnyAccount && !suspendedView
                ? h(ToggleSwitch, {
                    checked: setAsPreferred,
                    disabled: busy !== null,
                    onChange: (event) => setSetAsPreferred(Boolean(event.target.checked)),
                    label: '登录后设为首选账号',
                  })
                : null,
              h(
                'div',
                { style: styles.linkRow },
                h(
                  'button',
                  {
                    type: 'submit',
                    className: 'dsh-scnet-btn-primary',
                    style: busy !== null ? { ...styles.buttonPrimary, ...styles.buttonDisabled } : styles.buttonPrimary,
                    disabled: busy !== null,
                  },
                  busy === 'submit' ? '登录中…' : hasAnyAccount && !suspendedView ? '添加并登录' : '登录',
                ),
                h('span', { style: styles.hint }, '短信验证码只用于这一次登录，不落盘、不回显。'),
              ),
            ),
          ),
        );
      }

      return h(
        'div',
        { style: styles.group },
        h(
          'div',
          { style: styles.groupHeader },
          h('div', { style: styles.groupTitle }, '账号与凭据'),
          hasAnyAccount
            ? h('span', { style: { ...styles.badge, ...styles.badgePrimary } }, `${loginAccounts.length} 个已登录账号`)
            : null,
        ),
        children,
      );
    }

    function ScnetCard() {
      react.useEffect(() => {
        ensureInjectedStyles();
      }, []);

      const status = useStatus();
      const { loading, data, error, refreshing, refresh } = status;
      const [override, setOverride] = react.useState(null);
      // 登录/切换开关会带回新的 status；优先显示它，直到下一次 load/refresh。
      const view = override || data;

      /**
       * 「刷新模型」必须先把 override 清掉。
       *
       * 否则一旦本页做过登录/退出/切换开关（`override` 被写入），
       * 之后每次刷新都只是更新 `data`，而 `view` 仍然取 `override` ——
       * 请求确实发出去了，界面却停在旧状态（连「状态更新于」的时间都不动）。
       */
      const doRefresh = react.useCallback(async () => {
        setOverride(null);
        await refresh();
      }, [refresh]);

      // 子卡片动作带回最新 status 时广播给徽标，同时清掉本地 override 让共享 data 生效。
      const handleChanged = react.useCallback((next) => {
        setOverride(null);
        if (next) publishStatus(next);
      }, []);

      const buttonStyle = refreshing ? { ...styles.button, ...styles.buttonDisabled } : styles.button;

      return h(
        'div',
        { className: 'dsh-scnet-root', style: styles.root },
        h(
          'div',
          { style: styles.header },
          h(
            'div',
            { style: styles.headerMain },
            h('h3', { style: styles.title }, 'SCNet Connect'),
            h(
              'p',
              { style: styles.subtitle },
              '把 SCNet 的免费模型接入 DSH。在本页用手机号登录即可使用，无需安装或读取 SCNet 客户端凭据。',
            ),
            h(StatusBadges, { data: view }),
          ),
          h(
            'div',
            { style: styles.actionRow },
            h(
              'a',
              {
                href: 'https://github.com/Phoeky/dsh-scnet-connect',
                target: '_blank',
                rel: 'noopener noreferrer',
                className: 'dsh-scnet-btn',
                style: { ...styles.button, textDecoration: 'none', whiteSpace: 'nowrap' },
                title: '在新标签页打开项目 GitHub 仓库，点击 Star 支持项目',
              },
              '去 GitHub 点 ⭐',
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'dsh-scnet-btn',
                style: buttonStyle,
                disabled: refreshing,
                onClick: doRefresh,
                title: '获取网关实时模型列表并同步注册进 DSH',
              },
              refreshing ? '刷新中…' : '刷新模型',
            ),
          ),
        ),
        error ? h('div', { style: styles.errorBox }, error) : null,
        h(RegistrationNotice, { data: view }),
        loading && !view
          ? h('div', { style: { ...styles.surfacePanel, ...styles.muted } }, '正在读取插件状态…')
          : h(
              react.Fragment,
              null,
              h(LoginGroup, { data: view, onChanged: handleChanged }),
              h(BenefitsGroup, { data: view, onChanged: handleChanged }),
              h(CatalogGroup, { data: view, onChanged: handleChanged }),
              h(UsageGroup, { data: view }),
              h(
                'div',
                { style: styles.footer },
                view && view.updatedAt
                  ? `状态更新于 ${new Date(view.updatedAt).toLocaleString()}。`
                  : null,
              ),
            ),
      );
    }

    function apply(ctx) {
      /** 输入框徽标与设置页共用同一个「打开本插件设置」动作。 */
      const openSettings = () => {
        try {
          openPluginSettings(ctx);
        } catch {
          // 导航失败不应影响对话输入区。
        }
      };

      ctx.effect(() => {
        const disposers = [];
        const keep = (dispose) => {
          if (typeof dispose === 'function') disposers.push(dispose);
        };

        try {
          keep(
            ctx.slots.inject('settings.section', () =>
              ctx.slots.register(
                {
                  name: 'settings.section',
                  id: SECTION_ID,
                  order: 70,
                  label: () => SETTINGS_LABEL,
                  inject: () => ({ surface: 'settings' }),
                },
                ScnetCard,
              ),
            ),
          );
        } catch (error) {
          console.error('[dsh-scnet-connect] 设置页卡片注册失败（不影响模型 provider）：', error);
        }

        try {
          // `conversation.input.right` 在宿主里渲染在模型选择器左侧
          // （qoder-connect 用的也是这个座位）。徽标只在当前会话选中
          // scnet 模型时显示，点击直接打开本插件设置页。
          keep(
            ctx.slots.inject('conversation.input.right', () =>
              ctx.slots.register(
                {
                  name: 'conversation.input.right',
                  id: 'scnet-connect-account',
                  order: 5,
                  inject: () => ({ openSettings }),
                },
                ComposerAccountBadgeGate,
              ),
            ),
          );
        } catch (error) {
          console.error('[dsh-scnet-connect] 输入框账号徽标注册失败（不影响模型 provider）：', error);
        }

        return () => {
          for (const dispose of disposers) {
            try {
              dispose();
            } catch {
              // 页面卸载时宿主可能已经先释放了 slot。
            }
          }
        };
      }, 'dsh-scnet-connect: settings section + composer account badge');
    }

    exports.apply = apply;
    exports.inject = ['slots'];
    exports.name = 'dsh-scnet-connect';
    return module.exports;
  },
});
