import type { ProductCopyRecord, TaobaoProductSkuMatrixItem } from './types';

const WX_SKU_MAX_COUNT = 500;

/** 只接受单一金额，保留符号，不从区间或“起”价中猜测售价。 */
export function parseSourcePriceFen(text: string): number | undefined {
  const amount = text.trim().match(/^(?:[¥￥]\s*)?([+-]?\d+(?:[.．]\d{1,2})?)\s*元?$/u)?.[1];
  return amount === undefined ? undefined : Math.round(Number(amount.replace('．', '.')) * 100);
}

export function sourcePriceRejection(price: number | undefined, minimum: number | undefined): string | undefined {
  if (price === undefined || !Number.isSafeInteger(price) || price <= 0) return '缺少有效价格';
  if (minimum !== undefined && price < minimum) return '低于最低货源 SKU 价';
}

/** 图片计划和草稿使用同一批通过货源价格校验的规格。 */
export function selectSourceSkus(listing: ProductCopyRecord, minimum?: number) {
  const accepted: { sku: TaobaoProductSkuMatrixItem; price: number }[] = [];
  const warnings: string[] = [];
  for (const sku of listing.sku.matrix) {
    const price = sku.priceMoney ?? parseSourcePriceFen(sku.priceText);
    const reason = sourcePriceRejection(price, minimum);
    if (reason || price === undefined) {
      const specs = sku.specs.map(spec => spec.value).join(' / ');
      warnings.push(`跳过 SKU「${specs || sku.id}」：${reason ?? '缺少有效价格'}`);
    } else if (accepted.length < WX_SKU_MAX_COUNT) {
      accepted.push({ sku, price });
    }
  }
  return { accepted, warnings };
}
