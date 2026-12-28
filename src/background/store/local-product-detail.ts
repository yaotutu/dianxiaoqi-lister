import { editableFields, type ProductVersions } from '../../shared/editable-product.ts';
import { extensionDb } from '../db/extension-db.ts';
import { withCollectionGaps } from '../db/product-library-index.ts';

/** 工作台和后台共享扩展的 IndexedDB。详情直接按 ID 读取，避免把大快照再发一遍。 */
export async function getLocalProductVersions(id: string): Promise<ProductVersions> {
  const row = await extensionDb.productLibraryRecords.get(id);
  if (!row) throw new Error('本地商品不存在');
  const { rawModel: _rawModel, ...current } = withCollectionGaps(row.edited ?? row.original);
  return { current, original: row.edited ? editableFields(row.original) : undefined, canEdit: true };
}
