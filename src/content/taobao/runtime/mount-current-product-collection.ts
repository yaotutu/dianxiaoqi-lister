import { collectionFieldLabels, SKU_PRICE_ACCOUNT_WARNING } from '../../../shared/product-collection-fields.ts';
import { detectTaobaoProductDetailPage } from '../adapters/product-detail-collection-adapter.ts';
import { collectCurrentProductPage } from './product-copy-workflow.ts';

type StatusTone = 'info' | 'success' | 'warning' | 'error';

/**
 * 淘宝/天猫商品详情页右下角悬浮采集入口（Shadow DOM 隔离宿主样式）。
 * 与工作台 DESIGN.md 对齐：深靛蓝主色胶囊按钮 + 可关闭的状态反馈卡片。
 */
export function mountCurrentProductCollection(): (() => void) | undefined {
  if (!detectTaobaoProductDetailPage()) return;

  const host = document.createElement('div');
  const shadow = host.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = `
    :host {
      all: initial;
      position: fixed;
      right: 24px;
      bottom: 72px;
      z-index: 2147483647;
      --ease-out: cubic-bezier(0.23, 1, 0.32, 1);
    }
    .panel {
      display: grid;
      justify-items: end;
      gap: 8px;
      font: 13px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", sans-serif;
    }
    .collect-btn {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      height: 38px;
      padding: 0 16px;
      border: 1px solid #1D4ED8;
      border-radius: 999px;
      background: #2563EB;
      color: #FFFFFF;
      font: inherit;
      font-weight: 600;
      cursor: pointer;
      box-shadow: 0 8px 24px rgba(15, 23, 42, 0.16);
      transition: background-color 160ms var(--ease-out),
        transform 160ms var(--ease-out),
        box-shadow 160ms var(--ease-out);
    }
    @media (hover: hover) and (pointer: fine) {
      .collect-btn:hover:not(:disabled) {
        background: #1D4ED8;
        box-shadow: 0 10px 26px rgba(37, 99, 235, 0.28);
      }
    }
    .collect-btn:active:not(:disabled) {
      transform: scale(0.97);
    }
    .collect-btn:focus-visible,
    .status-close:focus-visible {
      outline: 2px solid #2563EB;
      outline-offset: 2px;
    }
    .collect-btn:disabled {
      opacity: 0.78;
      cursor: wait;
    }
    .collect-btn__dot {
      width: 7px;
      height: 7px;
      border-radius: 999px;
      background: #93C5FD;
      flex-shrink: 0;
    }
    .status-card {
      display: flex;
      align-items: flex-start;
      gap: 8px;
      max-width: min(310px, 78vw);
      padding: 10px 12px;
      border: 1px solid #E5E7EB;
      border-radius: 10px;
      background: #FFFFFF;
      color: #111827;
      box-shadow: 0 8px 24px rgba(15, 23, 42, 0.12);
    }
    .status-card[hidden] {
      display: none;
    }
    .status-card--success { border-color: #BBF7D0; background: #F0FDF4; color: #166534; }
    .status-card--warning { border-color: #FDE68A; background: #FFFBEB; color: #92400E; }
    .status-card--error { border-color: #FECACA; background: #FEF2F2; color: #991B1B; }
    .status-card--info { border-color: #BFDBFE; background: #EFF6FF; color: #1E40AF; }
    .status-text {
      flex: 1;
      min-width: 0;
      overflow-wrap: anywhere;
    }
    .status-close {
      width: 22px;
      height: 22px;
      padding: 0;
      border: 0;
      border-radius: 6px;
      background: transparent;
      color: currentColor;
      opacity: 0.65;
      font: inherit;
      font-size: 15px;
      line-height: 1;
      cursor: pointer;
      flex-shrink: 0;
    }
    .status-close:hover {
      opacity: 1;
      background: rgba(15, 23, 42, 0.06);
    }
    @media (prefers-reduced-motion: reduce) {
      .collect-btn {
        transition: none;
      }
      .collect-btn:active:not(:disabled) {
        transform: none;
      }
    }
  `;

  const panel = document.createElement('div');
  panel.className = 'panel';

  const statusCard = document.createElement('div');
  statusCard.className = 'status-card status-card--info';
  statusCard.hidden = true;
  statusCard.setAttribute('role', 'status');
  statusCard.setAttribute('aria-live', 'polite');

  const statusText = document.createElement('div');
  statusText.className = 'status-text';

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'status-close';
  closeBtn.setAttribute('aria-label', '关闭采集提示');
  closeBtn.textContent = '×';
  closeBtn.addEventListener('click', () => {
    statusCard.hidden = true;
  });

  statusCard.append(statusText, closeBtn);

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'collect-btn';
  const dot = document.createElement('span');
  dot.className = 'collect-btn__dot';
  dot.setAttribute('aria-hidden', 'true');
  const label = document.createElement('span');
  label.textContent = '采集当前商品';
  button.append(dot, label);

  function showStatus(tone: StatusTone, message: string) {
    statusCard.className = `status-card status-card--${tone}`;
    statusText.textContent = message;
    statusCard.hidden = false;
  }

  panel.append(statusCard, button);
  shadow.append(style, panel);
  document.body.append(host);

  button.addEventListener('click', async event => {
    if (!event.isTrusted || button.disabled) return;
    button.disabled = true;
    label.textContent = '正在采集…';
    showStatus('info', '正在读取当前页面商品信息…');
    try {
      const record = await collectCurrentProductPage();
      const missing = record.missingFields.map(field => collectionFieldLabels[field] ?? field);
      const saved = missing.length
        ? `已保存到本地商品库（缺少：${missing.join('、')}）。`
        : '已保存到本地商品库，可在插件工作台查看并上传草稿箱。';
      const detail = saved + (record.skuPriceMissingCount ? SKU_PRICE_ACCOUNT_WARNING : '');
      showStatus(missing.length || record.skuPriceMissingCount ? 'warning' : 'success', detail);
    } catch (error) {
      showStatus('error', error instanceof Error ? error.message : '采集失败，请重试');
    } finally {
      button.disabled = false;
      label.textContent = '采集当前商品';
    }
  });

  return () => host.remove();
}
