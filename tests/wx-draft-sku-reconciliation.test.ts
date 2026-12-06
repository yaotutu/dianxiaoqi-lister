import assert from 'node:assert/strict';
import test from 'node:test';
import type { WxProductDraftPreparedSku } from '../src/shared/types.ts';
import type { DraftProductSku } from '../src/background/wxshop/listing/types.ts';
import { reconcileWxDraftSkuPrices } from '../src/background/services/product-copy-wx-draft-reconciliation.ts';

/** 构造一个提交侧 SKU：必填字段齐全，属性与编码可自定义。 */
function expectedSku(overrides: Partial<WxProductDraftPreparedSku> = {}): WxProductDraftPreparedSku {
  return {
    thumb_img: 'https://mmecimage.cn/p/1.jpg',
    sale_price: 1590,
    stock_num: 999,
    sku_code: 'taobao-1010-1',
    sku_attrs: [
      { attr_key: '颜色', attr_value: '白色' },
      { attr_key: '尺寸', attr_value: 'L' },
    ],
    sku_deliver_info: { stock_type: 0 },
    ...overrides,
  };
}

/** 构造一个回读侧 SKU 事实：全部字段可选，模拟微信「未录入则不返回」。 */
function actualSku(overrides: Partial<DraftProductSku> = {}): DraftProductSku {
  return {
    skuId: '10001',
    skuCode: 'taobao-1010-1',
    salePrice: 1590,
    skuAttrs: [
      { attr_key: '颜色', attr_value: '白色' },
      { attr_key: '尺寸', attr_value: 'L' },
    ],
    ...overrides,
  };
}

test('passes reconciliation when every readback SKU matches the submitted code and price', () => {
  const result = reconcileWxDraftSkuPrices(
    [expectedSku(), expectedSku({ sku_code: 'taobao-1010-2', sale_price: 1690 })],
    [actualSku(), actualSku({ skuCode: 'taobao-1010-2', salePrice: 1690 })],
  );

  assert.deepEqual(result, {
    status: 'verified',
    expectedSkuCount: 2,
    actualSkuCount: 2,
    mismatches: [],
  });
});

test('matches by sku attrs signature when the readback omits sku_code', () => {
  const result = reconcileWxDraftSkuPrices(
    [expectedSku()],
    [actualSku({ skuCode: undefined })],
  );

  assert.equal(result.status, 'verified');
  assert.deepEqual(result.mismatches, []);
});

test('reports a price mismatch with both expected and actual amounts', () => {
  const result = reconcileWxDraftSkuPrices(
    [expectedSku({ sale_price: 1590 })],
    [actualSku({ salePrice: 1690 })],
  );

  assert.equal(result.status, 'mismatch');
  assert.deepEqual(result.mismatches, [{
    skuLabel: 'taobao-1010-1',
    reason: '售价与提交数据不一致',
    expectedSalePriceFen: 1590,
    actualSalePriceFen: 1690,
  }]);
});

test('reports a missing price as a mismatch instead of treating it as zero or matching', () => {
  const result = reconcileWxDraftSkuPrices(
    [expectedSku()],
    [actualSku({ salePrice: undefined })],
  );

  assert.equal(result.status, 'mismatch');
  assert.equal(result.mismatches[0]?.reason, '微信小店回读 SKU 未返回售价');
  assert.equal(result.mismatches[0]?.expectedSalePriceFen, 1590);
  assert.equal(result.mismatches[0]?.actualSalePriceFen, undefined);
});

test('reports expected SKUs that are missing from the readback', () => {
  const result = reconcileWxDraftSkuPrices(
    [expectedSku(), expectedSku({ sku_code: 'taobao-1010-2', sku_attrs: [{ attr_key: '颜色', attr_value: '黑色' }] })],
    [actualSku()],
  );

  assert.equal(result.status, 'mismatch');
  assert.equal(result.mismatches.length, 1);
  assert.equal(result.mismatches[0]?.skuLabel, 'taobao-1010-2');
  assert.equal(result.mismatches[0]?.reason, '微信小店回读草稿中找不到对应 SKU');
});

test('counts extra readback SKUs that cannot be matched to the submitted data', () => {
  const result = reconcileWxDraftSkuPrices(
    [expectedSku()],
    [actualSku(), actualSku({ skuCode: 'taobao-1010-2', skuAttrs: [{ attr_key: '颜色', attr_value: '黑色' }] })],
  );

  assert.equal(result.status, 'mismatch');
  assert.equal(result.mismatches.length, 1);
  assert.equal(result.mismatches[0]?.skuLabel, '多出的 SKU');
  assert.equal(result.mismatches[0]?.reason?.includes('1 个 SKU'), true);
});

test('fails with an explicit error when the readback returns no SKUs at all', () => {
  const result = reconcileWxDraftSkuPrices([expectedSku()], []);

  assert.deepEqual(result, {
    status: 'failed',
    expectedSkuCount: 1,
    actualSkuCount: 0,
    mismatches: [],
    error: '微信小店回读商品未返回 SKU，无法逐 SKU 对账',
  });
});

test('labels SKUs by attrs text and position when codes are absent on both sides', () => {
  const expected = expectedSku({
    sku_code: undefined,
    sku_attrs: [{ attr_key: '规格', attr_value: '大号' }],
  });
  const result = reconcileWxDraftSkuPrices(
    [expected, expectedSku({ sku_code: undefined, sku_attrs: [{ attr_key: '规格', attr_value: '小号' }], sale_price: 1200 })],
    [actualSku({ skuCode: undefined, skuAttrs: [{ attr_key: '规格', attr_value: '小号' }], salePrice: 1300 })],
  );

  assert.equal(result.status, 'mismatch');
  // 大号在回读里缺失，小号价格不一致：两条差异都要报，标签用规格文本。
  assert.deepEqual(result.mismatches.map(mismatch => mismatch.skuLabel), ['规格:大号', '规格:小号']);
  assert.equal(result.mismatches[1]?.expectedSalePriceFen, 1200);
  assert.equal(result.mismatches[1]?.actualSalePriceFen, 1300);
});

test('matches the default single SKU with empty attrs by sku_code', () => {
  const result = reconcileWxDraftSkuPrices(
    [expectedSku({ sku_attrs: [], sale_price: 8800 })],
    [actualSku({ skuAttrs: undefined, salePrice: 8800 })],
  );

  assert.equal(result.status, 'verified');
  assert.deepEqual(result.mismatches, []);
});
