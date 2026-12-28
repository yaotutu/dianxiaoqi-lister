import type {
  DraftProduct,
  ProductQrcodeResult,
  ProductCopyPublication,
  QuotaResult,
  WxProductCategoryPath,
  WxProductDraftPreparedAttr,
  WxProductDraftPreparedRequest,
  WxProductDraftPreparedSku,
} from '../../../shared/types';

export type { DraftProduct, ProductQrcodeResult, QuotaResult, WxProductCategoryPath };

export interface ProductListResult {
  productIds: string[];
  nextKey: string;
  hasMore: boolean;
}

export interface ListingResult {
  errcode: number;
  errmsg: string;
}

export interface WxShopProductImageUploadResult {
  imgUrl: string;
}

export type WxShopAddProductAttr = WxProductDraftPreparedAttr;

export type WxShopAddProductSku = WxProductDraftPreparedSku;

export type WxShopAddProductRequest = WxProductDraftPreparedRequest;

export interface WxShopAddProductResult {
  shopAppId?: string;
  productId: string;
  createTime?: string;
}

export interface WxShopMerchantAddressDetail {
  addressId: string;
  defaultSend: boolean;
  defaultRecv: boolean;
  sendAddr: boolean;
  recvAddr: boolean;
}

export interface WxShopFreightTemplateSummary {
  templateId: string;
  name?: string;
  valuationType?: number;
}

export interface WxShopCategoryPrecheckResult {
  catId: string;
  allPass: boolean;
  failReasons: string[];
  failCodes?: number[];
}

export interface WxShopCategoryProductAttrRule {
  name: string;
  type: string;
  values: string[];
  required: boolean;
  appendAllowed: boolean;
  hint?: string;
}

export interface WxShopCategoryProductRule {
  catId: string;
  name?: string;
  productAttrs: WxShopCategoryProductAttrRule[];
  saleAttrs: WxShopCategoryProductAttrRule[];
}

/**
 * 带全量可扫描字段的商品详情。
 *
 * 供合规扫描等「需要更多文本字段」的场景使用。
 * 与 DraftProduct 的区别：后者是草稿通用载体（提审/删除/展示共用），
 * 只带最小字段；这里额外带商品描述、属性、SKU 属性聚合文本，
 * 避免污染通用类型，也让扫描字段提取器有料可抽。
 */
export interface DraftProductFull extends DraftProduct {
  /** 商品描述纯文本（来自 desc_info.desc）。可能为空。 */
  desc?: string;
  /** 商品属性聚合文本（attrs 拼成「键:值」文本）。可能为空。 */
  attrsText?: string;
  /** SKU 属性聚合文本（skus[].sku_attrs 拼成「键:值」文本）。可能为空。 */
  skuAttrsText?: string;
  /**
   * 回读到的 SKU 价格事实（来自 edit_product.skus）。
   * 商品复制创建草稿后，用它对提交的每个 SKU 售价做逐条对账。
   * 微信文档约定：添加时未录入的字段回包可能不包含，因此全部可选。
   */
  skus?: DraftProductSku[];
}

/**
 * 微信小店商品回读里的单个 SKU 事实（/channels/ec/product/get 的 skus[] 项）。
 * 只保留对账需要的字段：商家自定义编码、售价（分）、结构化 SKU 属性。
 */
export interface DraftProductSku {
  /** 微信侧 SKU ID（数字字符串）。 */
  skuId?: string;
  /** 商家自定义 SKU 编码，对应创建请求里的 sku_code。未录入时可能缺失。 */
  skuCode?: string;
  /** 售卖价格，以分为单位。缺失或非法时记为未知。 */
  salePrice?: number;
  /** 结构化 SKU 属性（attr_key/attr_value），作为 sku_code 缺失时的对账兜底键。 */
  skuAttrs?: WxProductDraftPreparedAttr[];
}

export interface WxShopListingClient {
  getDraftProducts(pageSize?: number, nextKey?: string): Promise<ProductListResult>;
  getPublishedProducts(state: 'online' | 'offline', nextKey?: string): Promise<ProductListResult>;
  getProductDetail(productId: string): Promise<DraftProduct>;
  getPublication(productId: string): Promise<ProductCopyPublication>;
  isDeletableFailedDraft(productId: string): Promise<boolean>;
  /**
   * 获取带全量可扫描字段的商品详情。
   * 相比 getProductDetail 多返回 desc / attrsText / skuAttrsText，
   * 供合规扫描使用。其它模块继续用精简的 getProductDetail。
   */
  getProductDetailFull(productId: string): Promise<DraftProductFull>;
  getProductQrcode(productId: string): Promise<ProductQrcodeResult>;
  getAllCategoryPaths(): Promise<WxProductCategoryPath[]>;
  getCategoryDeposit(catId: string): Promise<number | undefined>;
  applyListingCategory(catIds: string[]): Promise<{ auditId?: number; pending: boolean }>;
  getListingCategoryAudit(auditId: number): Promise<{ status: number; reason?: string }>;
  precheckProductCategory(catId: string): Promise<WxShopCategoryPrecheckResult>;
  getCategoryProductRule(catId: string): Promise<WxShopCategoryProductRule>;
  getFreightTemplates(): Promise<WxShopFreightTemplateSummary[]>;
  getFreightTemplateIds(): Promise<string[]>;
  getMerchantAddressIds(): Promise<string[]>;
  getMerchantAddressDetail(addressId: string): Promise<WxShopMerchantAddressDetail>;
  uploadImageByUrl(imgUrl: string): Promise<WxShopProductImageUploadResult>;
  uploadImageFile?(image: Blob, filename: string): Promise<WxShopProductImageUploadResult>;
  addProduct(input: WxShopAddProductRequest): Promise<WxShopAddProductResult>;
  submitProductAudit(productId: string): Promise<ListingResult>;
  getAuditQuota(): Promise<QuotaResult>;
  deleteProduct(productId: string): Promise<ListingResult & { shopAppId?: string }>;
}
