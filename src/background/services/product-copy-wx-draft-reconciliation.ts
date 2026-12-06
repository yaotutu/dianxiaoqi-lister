import type { WxProductDraftPreparedAttr, WxProductDraftPreparedSku, WxProductDraftSkuReconciliation, WxProductDraftSkuReconciliationMismatch } from '../../shared/types.ts';
import type { DraftProductSku } from '../wxshop/listing/types.ts';

/**
 * 微信小店草稿创建后的逐 SKU 售价对账（纯函数）。
 *
 * 业务背景：复制商品创建 `listing=0` 草稿后，必须回读微信小店草稿，
 * 把每个 SKU 的售价与本次提交的数据逐条比对。错的金额比没有金额更危险，
 * 因此对账不一致必须如实报告，不能把「请求已发送」包装成完整成功。
 *
 * 对账键的选取顺序：
 * 1. sku_code（创建请求每个 SKU 都带，微信官方文档确认回读会回显）；
 * 2. sku_code 缺失时，用结构化 SKU 属性排序拼接的签名兜底匹配；
 * 3. 都对不上记为「回读中找不到对应 SKU」。
 *
 * 回读里多出的 SKU（无法与提交数据对应）也计为不一致：
 * 这意味着重复、错配或截断，属于核心核对失败。
 */
export function reconcileWxDraftSkuPrices(
  expectedSkus: WxProductDraftPreparedSku[],
  actualSkus: DraftProductSku[],
): WxProductDraftSkuReconciliation {
  const expectedSkuCount = expectedSkus.length;

  // 微信没有回读任何 SKU：核对根本无法进行，按「结果不明」处理，
  // 不冒充一致，也不武断判定价格错误。
  if (actualSkus.length === 0) {
    return {
      status: 'failed',
      expectedSkuCount,
      actualSkuCount: 0,
      mismatches: [],
      error: '微信小店回读商品未返回 SKU，无法逐 SKU 对账',
    };
  }

  const actualByCode = new Map<string, DraftProductSku>();
  const actualBySignature = new Map<string, DraftProductSku>();
  for (const sku of actualSkus) {
    const code = sku.skuCode?.trim();
    if (code) actualByCode.set(code, sku);
    const signature = skuAttrsSignature(sku.skuAttrs);
    if (signature) actualBySignature.set(signature, sku);
  }

  const matchedActual = new Set<DraftProductSku>();
  const mismatches: WxProductDraftSkuReconciliationMismatch[] = [];

  expectedSkus.forEach((sku, index) => {
    const label = expectedSkuLabel(sku, index);
    const code = sku.sku_code?.trim();
    const signature = skuAttrsSignature(sku.sku_attrs);
    const actual = (code ? actualByCode.get(code) : undefined)
      ?? (signature ? actualBySignature.get(signature) : undefined);

    if (!actual) {
      mismatches.push({
        skuLabel: label,
        reason: '微信小店回读草稿中找不到对应 SKU',
        expectedSalePriceFen: sku.sale_price,
      });
      return;
    }
    matchedActual.add(actual);

    // 售价缺失（微信未返回可信数值）按不一致处理：核对必须落在真实回读数值上。
    if (typeof actual.salePrice !== 'number') {
      mismatches.push({
        skuLabel: label,
        reason: '微信小店回读 SKU 未返回售价',
        expectedSalePriceFen: sku.sale_price,
      });
      return;
    }
    if (actual.salePrice !== sku.sale_price) {
      mismatches.push({
        skuLabel: label,
        reason: '售价与提交数据不一致',
        expectedSalePriceFen: sku.sale_price,
        actualSalePriceFen: actual.salePrice,
      });
    }
  });

  const extraCount = actualSkus.filter(sku => !matchedActual.has(sku)).length;
  if (extraCount > 0) {
    mismatches.push({
      skuLabel: '多出的 SKU',
      reason: `微信小店回读草稿中有 ${extraCount} 个 SKU 无法与提交数据对应（可能重复、错配或截断）`,
    });
  }

  return {
    status: mismatches.length === 0 ? 'verified' : 'mismatch',
    expectedSkuCount,
    actualSkuCount: actualSkus.length,
    mismatches,
  };
}

/** 结构化 SKU 属性的匹配签名：键值对清洗后排序拼接，顺序无关。 */
function skuAttrsSignature(attrs?: WxProductDraftPreparedAttr[]): string {
  return (attrs ?? [])
    .map(attr => `${(attr.attr_key || '').trim()}:${(attr.attr_value || '').trim()}`)
    .filter(part => part !== ':')
    .sort()
    .join('|');
}

/** 给人看的 SKU 标识：优先商家编码，其次规格文本，最后序号兜底。 */
function expectedSkuLabel(sku: WxProductDraftPreparedSku, index: number): string {
  const code = sku.sku_code?.trim();
  if (code) return code;
  const attrsText = (sku.sku_attrs ?? [])
    .map(attr => `${attr.attr_key}:${attr.attr_value}`)
    .filter(part => part !== ':')
    .join(' ');
  if (attrsText) return attrsText;
  return `#${index + 1}`;
}
