/** 店铺与微信商品 ID 是唯一键。来源字段只用于查询。 */
export interface ListingSource {
  shopAppId: string;
  productId: string;
  platform: 'taobao' | 'tmall';
  sourceItemId: string;
  sourceUrl: string;
  state: 'created' | 'deleted';
  createdAt: number;
}

export interface ListingSourceSyncRecord extends ListingSource {
  destination?: { baseUrl: string; userId: string };
  attempts: number;
  nextAt?: number;
}
