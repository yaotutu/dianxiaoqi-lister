import { extensionDb } from '../db/extension-db.ts';
import { deleteFailedDraft } from '../modules/draft-box-operations.ts';
import { removeProductCopyCreatedProduct } from '../store/product-copy-created-product-repository.ts';
import { setProductSources } from '../store/product-source-repository.ts';
import type { WxShopListingClient } from '../wxshop/listing/types.ts';
import { recordPublishingChange } from './product-copy-publishing-records.ts';

/** 提审与草稿箱复用同一删除动作。调用方持有店铺写锁。 */
export async function deleteStoreFailedDraft(
  api: Pick<WxShopListingClient, 'isDeletableFailedDraft' | 'deleteProduct'>,
  accountId: string,
  productId: string,
  signal?: AbortSignal,
) {
  const result = await deleteFailedDraft(api, productId, signal);
  if (result.outcome === 'deleted') {
    try {
      await cleanLocalDraft(accountId, productId);
    } catch {
      result.message = '微信已删除草稿，本地上架记录同步失败';
    }
  }
  return result;
}

/** 微信确认删除后，保留历史流水并释放相应的复制映射。 */
async function cleanLocalDraft(accountId: string, productId: string): Promise<void> {
  const copies = await extensionDb.productCopyCreatedProducts.where('productId').equals(productId)
    .filter(row => row.accountId === accountId).toArray();
  for (const draft of copies) {
    await recordPublishingChange(draft, '已从草稿箱删除失效草稿', { deleted: true });
    await removeProductCopyCreatedProduct(accountId, draft.copyId, productId);
  }
  await setProductSources(accountId, productId, []);
}
