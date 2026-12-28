/** 各采集入口共用同一组缺项名称。 */
export const collectionFieldLabels: Record<string, string> = {
  sourceCategory: '淘宝商品类目',
  sourceCategoryPath: '淘宝类目路径',
  title: '标题',
  price: '商品价格',
  mainImages: '主图',
  detailImages: '详情图',
  productParams: '商品参数',
  skuMatrix: 'SKU 明细',
  skuPrice: '部分 SKU 价格',
  skuStock: '部分 SKU 库存',
};

/** 页面给出了具体规格，重读后仍未给出价格时显示。 */
export const SKU_PRICE_ACCOUNT_WARNING = '疑似账号问题，请切换账号后重试。';

/** 一次提交的链接远小于扩展消息上限；多批可继续追加到同一个采集队列。 */
export const COLLECTION_QUEUE_LINKS_LIMIT = 1024 * 1024;
