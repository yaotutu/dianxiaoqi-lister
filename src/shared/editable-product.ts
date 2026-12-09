import { z } from 'zod';

const short = z.string().max(512);
const optionalId = short.optional();
const image = z.string().max(2048);
const images = z.array(image).max(120);

// 价格快照保留货源原始数值，上货时再校验售价。
const skuPrice = z.number().optional();
const skuQuantity = z.number().optional();

/** 编辑表单与后台共用业务字段校验，采集身份和原稿始终由存储层保留。 */
export const editableProductSchema = z.object({
  title: short.trim().min(1),
  shop: z.object({ name: short }),
  seller: z.object({ shopName: short, sellerId: short, shopId: short }),
  category: z.object({ source: z.object({
    id: optionalId, rootId: optionalId, name: short.optional(), path: z.array(short).max(20).optional(),
  }).optional() }),
  price: z.object({ rangeText: short }),
  images: z.object({ main: images, detail: images }),
  detail: z.object({ text: z.string().max(16000), source: z.enum(['detailDom', 'documentDom', 'pageModel', 'none']), images }),
  params: z.array(z.object({ name: short, value: short, group: z.enum(['basic', 'enhance', 'other']) })).max(200),
  sku: z.object({
    groups: z.array(z.object({ pid: optionalId, name: short, values: z.array(short).max(200) })).max(20),
    properties: z.array(z.object({
      pid: optionalId, name: short,
      values: z.array(z.object({ vid: optionalId, name: short, imageUrl: image.optional() })).max(200),
    })).max(20),
    matrix: z.array(z.object({
      id: short, skuId: optionalId, propPath: short.optional(),
      specs: z.array(z.object({ pid: optionalId, vid: optionalId, name: short, value: short })).max(20),
      priceText: short, priceMoney: skuPrice,
      stockText: short, quantity: skuQuantity,
      imageUrl: image, logisticsTime: short.optional(),
    })).max(1000),
  }),
  sales: z.object({ text: short }),
  delivery: z.object({ text: short }),
});


export type EditableProduct = z.infer<typeof editableProductSchema>;

export interface ProductVersions {
  current: import('./types.ts').ProductCopyRecord;
  original?: EditableProduct;
  canEdit: boolean;
  archivedImages?: Record<string, string>;
}

export function parseEditableProduct(input: unknown): EditableProduct {
  const result = editableProductSchema.safeParse(input);
  if (!result.success) throw new Error(`商品字段无效：${result.error.issues[0]?.path.join('.') || '商品资料'}`);
  const content = result.data;
  if ([...content.images.main, ...content.images.detail].some(url => !url.trim())) {
    throw new Error('请填写图片地址或删除空白图片行');
  }
  for (const value of [...content.images.main, ...content.images.detail,
    ...content.sku.matrix.map(item => item.imageUrl),
    ...content.sku.properties.flatMap(item => item.values.map(value => value.imageUrl))].filter(Boolean)) {
    const url = URL.parse(value!.startsWith('//') ? `https:${value}` : value!);
    if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
      throw new Error('图片必须使用有效的 HTTP 或 HTTPS 地址');
    }
  }
  return { ...content, detail: { ...content.detail, images: content.images.detail } };
}

/** 取商品业务字段，排除内部标识、采集诊断和归档索引。 */
export function editableFields(product: EditableProduct): EditableProduct {
  const { title, shop, seller, category, price, images, detail, params, sku, sales, delivery } = product;
  return { title, shop, seller, category, price, images: { main: images.main, detail: images.detail },
    detail: { ...detail, images: images.detail }, params, sku, sales, delivery };
}
