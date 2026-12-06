import type { CreatePreparedWxDraftBoxProductInput, ProductCopyRecord } from '../../shared/types.ts';
import type { WxShopCategoryProductRule } from '../wxshop/listing/types.ts';
import { getProductCopyRecord } from '../store/product-copy-record-repository.ts';
import { readCategoryMapping, readProductResult, saveCategoryMapping, saveProductResult } from '../store/product-copy-reuse-repository.ts';

async function fingerprint(value: unknown): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(value)));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

/** 排除每次采集都会变化的时间戳，分别比较选类目和填属性的依据。 */
export function categoryFingerprint(listing: ProductCopyRecord): Promise<string> {
  return fingerprint([listing.title, listing.category.source, listing.detail.text, listing.params, listing.price.rangeText, listing.delivery.text]);
}

export function attributeFingerprint(listing: ProductCopyRecord, rule: WxShopCategoryProductRule): Promise<string> {
  return fingerprint([listing.title, listing.category.source, listing.detail.text, listing.params,
    listing.price.rangeText, listing.delivery.text, listing.sku.groups,
    listing.sku.matrix.map(row => [row.specs, row.priceText, row.stockText]),
    rule.catId, rule.productAttrs.filter(attr => attr.required)]);
}

export async function getProductCopyCategoryReuse(copyId: string, loadProduct = getProductCopyRecord) {
  const listing = await loadProduct(copyId);
  if (!listing) return {};
  const categoryId = listing.category.source?.id;
  const [product, mappedCatIds, signature] = await Promise.all([
    readProductResult(copyId),
    categoryId ? readCategoryMapping(listing.identity.platform, categoryId) : undefined,
    categoryFingerprint(listing),
  ]);
  return { productCatIds: product?.categoryFingerprint === signature ? product?.catIds : undefined, mappedCatIds };
}

/** 仅在草稿创建成功后记录确认的结果。单品改类目默认保留已存在的跨商品映射。 */
export async function rememberCreatedDraft(input: CreatePreparedWxDraftBoxProductInput, loadProduct = getProductCopyRecord): Promise<void> {
  const snapshot = input.reuseSnapshot;
  if (!snapshot) return;
  const listing = await loadProduct(input.copyId);
  if (!listing || await categoryFingerprint(listing) !== snapshot.categoryFingerprint) return;
  const catIds = input.request.cats_v2.map(category => category.cat_id);
  const attrs = (input.request.attrs ?? []).map(attr => ({ attrKey: attr.attr_key, attrValue: attr.attr_value }));
  await saveProductResult(input.copyId, { ...snapshot, catIds, attrs });
  const categoryId = listing.category.source?.id;
  const platform = listing.identity.platform;
  if (categoryId) {
    await saveCategoryMapping(platform, categoryId, catIds, input.updateCategoryMapping === true);
  }
}
