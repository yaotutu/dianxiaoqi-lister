import { collectionFieldLabels, SKU_PRICE_ACCOUNT_WARNING } from '../../../shared/product-collection-fields.ts';
import { detectTaobaoProductDetailPage } from '../adapters/product-detail-collection-adapter.ts';
import { collectCurrentProductPage } from './product-copy-workflow.ts';

export function mountCurrentProductCollection(): (() => void) | undefined {
  if (!detectTaobaoProductDetailPage()) return;

  const host = document.createElement('div');
  const shadow = host.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = `
    :host { all: initial; position: fixed; right: 24px; bottom: 72px; z-index: 2147483647; }
    .panel { display: grid; justify-items: end; gap: 6px; font: 14px/1.5 system-ui, sans-serif; }
    button { padding: 8px 14px; border: 0; border-radius: 8px; background: #1e40af;
      color: white; font: inherit; cursor: pointer; box-shadow: 0 2px 8px #0003; }
    button:disabled { opacity: .75; cursor: wait; }
    [role="status"]:not(:empty) { max-width: min(280px, 75vw); padding: 8px 12px;
      border: 1px solid #dbe3ef; border-radius: 8px; background: #fff; color: #17233a; }
  `;
  const panel = document.createElement('div');
  panel.className = 'panel';
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = '采集当前商品';
  const status = document.createElement('div');
  status.setAttribute('role', 'status');
  panel.append(button, status);
  shadow.append(style, panel);
  document.body.append(host);

  button.addEventListener('click', async event => {
    if (!event.isTrusted || button.disabled) return;
    button.disabled = true;
    status.textContent = '正在读取当前页面…';
    try {
      const record = await collectCurrentProductPage();
      const missing = record.missingFields.map(field => collectionFieldLabels[field] ?? field);
      const saved = missing.length
        ? `已保存到本地商品库。缺少${missing.join('、')}。`
        : '已保存到本地商品库。';
      status.textContent = saved + (record.skuPriceMissingCount ? SKU_PRICE_ACCOUNT_WARNING : '');
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : '采集失败，请重试';
    } finally {
      button.disabled = false;
    }
  });

  return () => host.remove();
}
