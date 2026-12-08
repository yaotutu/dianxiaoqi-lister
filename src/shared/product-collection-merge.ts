import type { TaobaoProductSkuMatrixItem, TaobaoProductSnapshot } from './types';

function skuKeys(sku: TaobaoProductSkuMatrixItem): string[] {
  const names = sku.specs.map(({ name, value }) => JSON.stringify([name, value])).sort();
  return [
    sku.skuId && `id:${sku.skuId}`,
    sku.propPath && `path:${sku.propPath.split(';').sort().join(';')}`,
    names.length && `specs:${JSON.stringify(names)}`,
  ].filter((key): key is string => typeof key === 'string' && key.length > 0);
}

/** 只用唯一匹配补齐字段，完整规格表以本次返回的成员为准。 */
export function mergeCollectedSkus(
  current: TaobaoProductSkuMatrixItem[],
  fallback: TaobaoProductSkuMatrixItem[],
  includeUnmatched: boolean,
): TaobaoProductSkuMatrixItem[] {
  const index = new Map<string, TaobaoProductSkuMatrixItem | null>();
  for (const sku of fallback) {
    for (const key of skuKeys(sku)) index.set(key, index.has(key) ? null : sku);
  }
  const used = new Set<TaobaoProductSkuMatrixItem>();
  const merged = current.map(sku => {
    const match = skuKeys(sku).map(key => index.get(key)).find(other => other &&
      (!sku.skuId || !other.skuId || sku.skuId === other.skuId) &&
      (!sku.propPath || !other.propPath || sku.propPath.split(';').sort().join(';') === other.propPath.split(';').sort().join(';')));
    if (!match) return sku;
    used.add(match);
    const hasCurrentPrice = sku.priceMoney !== undefined || Boolean(sku.priceText);
    const hasCurrentStock = sku.quantity !== undefined || Boolean(sku.stockText);
    return {
      ...sku,
      priceMoney: hasCurrentPrice ? sku.priceMoney : match.priceMoney,
      priceText: sku.priceText || (hasCurrentPrice ? '' : match.priceText),
      quantity: hasCurrentStock ? sku.quantity : match.quantity,
      stockText: sku.stockText || (hasCurrentStock ? '' : match.stockText),
      imageUrl: sku.imageUrl || match.imageUrl,
      logisticsTime: sku.logisticsTime || match.logisticsTime,
    };
  });
  return includeUnmatched ? [...merged, ...fallback.filter(sku => !used.has(sku))] : merged;
}

export function mergeCollectionParams(current: TaobaoProductSnapshot['params'], fallback: TaobaoProductSnapshot['params']) {
  const result = new Map(fallback.map(param => [`${param.group}:${param.name}`, param]));
  for (const param of current) {
    const key = `${param.group}:${param.name}`;
    if (param.value || !result.has(key)) result.set(key, param);
  }
  return [...result.values()];
}
