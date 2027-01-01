/**
 * 淘宝工作台标签页 Shadow DOM 样式。
 * 已清理旧版发货/采购遗留样式，仅保留工作台身份告知卡片样式并对齐 DESIGN.md Tokens。
 */
export const toolbarCss = `
  :host {
    position: fixed !important;
    top: 0 !important;
    left: 0 !important;
    z-index: 2147483647 !important;
    pointer-events: none !important;
    --ease-out: cubic-bezier(0.23, 1, 0.32, 1);
  }
  .dianxiaoqi-work-tab-notice {
    box-sizing: border-box;
    position: fixed;
    top: 14px;
    /* 默认靠右上角，避免遮挡页面主体内容（尤其是淘宝登录页的二维码）。 */
    right: 16px;
    left: auto;
    z-index: 2147483647;
    width: min(380px, calc(100vw - 32px));
    padding: 12px 14px;
    border: 1px solid #BFDBFE;
    border-radius: 10px;
    background: rgba(255, 255, 255, 0.98);
    box-shadow: 0 8px 24px rgba(15, 23, 42, 0.14);
    color: #111827;
    font: 13px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", sans-serif;
    pointer-events: auto;
  }
  .dianxiaoqi-work-tab-notice__header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 8px;
    margin-bottom: 4px;
  }
  .dianxiaoqi-work-tab-notice strong {
    display: block;
    color: #1D4ED8;
    font-size: 13px;
    font-weight: 600;
  }
  .dianxiaoqi-work-tab-notice__close {
    width: 24px;
    height: 24px;
    padding: 0;
    border: 1px solid #E5E7EB;
    border-radius: 6px;
    background: #FFFFFF;
    color: #4B5563;
    cursor: pointer;
    flex: 0 0 auto;
    line-height: 20px;
    transition: border-color 150ms var(--ease-out), color 150ms var(--ease-out);
  }
  .dianxiaoqi-work-tab-notice__close:hover {
    border-color: #2563EB;
    color: #2563EB;
  }
  .dianxiaoqi-work-tab-notice__close:focus-visible {
    outline: 2px solid #2563EB;
    outline-offset: 1px;
  }
  .dianxiaoqi-work-tab-notice span {
    display: block;
    color: #4B5563;
    overflow-wrap: anywhere;
  }
  .dianxiaoqi-work-tab-notice__footer {
    margin-top: 8px;
  }
  .dianxiaoqi-work-tab-notice__state {
    color: #6B7280;
    font-size: 12px;
  }
  @media (prefers-reduced-motion: reduce) {
    .dianxiaoqi-work-tab-notice__close {
      transition: none;
    }
  }
`;
