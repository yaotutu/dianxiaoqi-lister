import type { ProductCopyReuseSnapshot, WxProductDraftAttribute } from '../../shared/types.ts';

interface ProductResult extends ProductCopyReuseSnapshot {
  catIds: string[];
  attrs: WxProductDraftAttribute[];
}

/** 每条记录独立存储，避免不同商品并发保存时覆盖整张表。 */
const productKey = (copyId: string) => `productCopy.reuse.v1.product:${copyId}`;
const categoryKey = (platform: string, categoryId: string) => `productCopy.reuse.v1.category:${platform}:${categoryId}`;

export async function readProductResult(copyId: string): Promise<ProductResult | undefined> {
  const key = productKey(copyId);
  return (await chrome.storage.local.get([key]))[key];
}

export async function readCategoryMapping(platform: string, categoryId: string): Promise<string[] | undefined> {
  const key = categoryKey(platform, categoryId);
  return (await chrome.storage.local.get([key]))[key];
}

export async function saveProductResult(copyId: string, result: ProductResult): Promise<void> {
  await chrome.storage.local.set({ [productKey(copyId)]: result });
}

// Chrome storage does not support compare-and-set. Serialize mapping writes in the background worker.
let pendingMappingWrite = Promise.resolve();

export function saveCategoryMapping(platform: string, categoryId: string, catIds: string[], replace: boolean): Promise<void> {
  const write = pendingMappingWrite.then(async () => {
    if (replace || !await readCategoryMapping(platform, categoryId)) {
      await chrome.storage.local.set({ [categoryKey(platform, categoryId)]: catIds });
    }
  });
  pendingMappingWrite = write.catch(() => {});
  return write;
}
