import assert from 'node:assert/strict';
import test from 'node:test';
import type { ProductCopyRecord } from '../src/shared/types.ts';
import type { WxShopListingClient } from '../src/background/wxshop/listing/types.ts';
import {
  buildWxDraftImageUploadSources,
  downloadProductCopyImage,
  uploadWxDraftSourceImages,
} from '../src/background/services/product-copy-image-transfer-service.ts';
import { sampleProductCopyRecord } from './product-copy-fixtures.ts';

function oneImageListing(): ProductCopyRecord {
  const normalizedUrl = 'https://img.alicdn.com/imgextra/i1/100/O1CN-demo.jpg';
  const rawUrl = 'https://img.alicdn.com/imgextra/i1/100/O1CN-demo_790x790q90.jpg';
  return sampleProductCopyRecord({
    images: {
      main: [normalizedUrl, 'https://img.alicdn.com/main-2.jpg', 'https://img.alicdn.com/main-3.jpg'],
      detail: [],
      assets: [{
        url: rawUrl,
        normalizedUrl,
        role: 'main',
        source: 'pageModel',
        flags: [],
      }],
    },
    detail: {
      text: '',
      source: 'none',
      images: [],
    },
    sku: {
      ...sampleProductCopyRecord().sku,
      matrix: [],
    },
  });
}

function silentLogger() {
  return {
    info() {},
    warn() {},
    error() {},
  };
}

test('downloads the next candidate when a normalized Taobao image URL is not reachable', async () => {
  const attemptedUrls: string[] = [];
  const downloaded = await downloadProductCopyImage({
    sourceUrl: 'https://img.alicdn.com/imgextra/i1/100/O1CN-demo.jpg',
    candidates: [
      'https://img.alicdn.com/imgextra/i1/100/O1CN-demo.jpg',
      'https://img.alicdn.com/imgextra/i1/100/O1CN-demo_790x790q90.jpg',
    ],
    role: 'main',
  }, {
    fetch: async url => {
      attemptedUrls.push(String(url));
      if (String(url).endsWith('O1CN-demo.jpg')) {
        return new Response('not found', {
          status: 404,
          headers: { 'content-type': 'text/plain' },
        });
      }
      return new Response(new Uint8Array([1, 2, 3, 4]), {
        status: 200,
        headers: { 'content-type': 'image/jpeg' },
      });
    },
  });

  assert.deepEqual(attemptedUrls, [
    'https://img.alicdn.com/imgextra/i1/100/O1CN-demo.jpg',
    'https://img.alicdn.com/imgextra/i1/100/O1CN-demo_790x790q90.jpg',
  ]);
  assert.equal(downloaded.fetchedUrl, 'https://img.alicdn.com/imgextra/i1/100/O1CN-demo_790x790q90.jpg');
  assert.equal(downloaded.mimeType, 'image/jpeg');
  assert.equal(downloaded.data.byteLength, 4);
});

test('keeps rendered Taobao image variants as upload candidates for the same source image', () => {
  const sourceUrl = 'https://img.alicdn.com/imgextra/i3/1658664522/O1CN01XfBEui1jH83p8WysA_!!1658664522.jpg';
  const renderedVariantUrl = 'https://img.alicdn.com/imgextra/i3/1658664522/O1CN01XfBEui1jH83p8WysA_!!1658664522.jpg_q50.jpg_.webp';
  const listing = sampleProductCopyRecord({
    images: {
      main: [sourceUrl, 'https://img.alicdn.com/main-2.jpg', 'https://img.alicdn.com/main-3.jpg'],
      detail: [],
      assets: [
        {
          url: sourceUrl,
          normalizedUrl: sourceUrl,
          role: 'main',
          source: 'pageModel',
          flags: [],
        },
        {
          url: renderedVariantUrl,
          normalizedUrl: renderedVariantUrl,
          role: 'fallback',
          source: 'documentDom',
          flags: [],
        },
      ],
    },
    detail: {
      text: '',
      source: 'none',
      images: [],
    },
    sku: {
      ...sampleProductCopyRecord().sku,
      matrix: [],
    },
  });

  const [source] = buildWxDraftImageUploadSources(listing);

  assert.equal(source.sourceUrl, sourceUrl);
  assert.deepEqual(source.candidates, [sourceUrl, renderedVariantUrl]);
});

test('uploads the locally validated fetched URL to WeChat', async () => {
  const uploadUrlCalls: string[] = [];
  const client = {
    async uploadImageByUrl(imgUrl: string) {
      uploadUrlCalls.push(imgUrl);
      return { imgUrl: `https://mmecimage.cn/p/${uploadUrlCalls.length}.jpg` };
    },
  } as Partial<WxShopListingClient> as WxShopListingClient;

  const uploaded = await uploadWxDraftSourceImages(oneImageListing(), client, {
    logger: silentLogger(),
    downloadImage: async source => ({
      sourceUrl: source.sourceUrl,
      fetchedUrl: source.candidates[0],
      data: new Uint8Array([9, 8, 7]).buffer,
      mimeType: 'image/jpeg',
      filename: 'dianxiaoqi-taobao-main-1.jpg',
    }),
  });

  assert.equal(uploadUrlCalls.length, 3);
  assert.equal(uploadUrlCalls[0], 'https://img.alicdn.com/imgextra/i1/100/O1CN-demo_790x790q90.jpg');
  assert.equal(uploaded.get('https://img.alicdn.com/imgextra/i1/100/O1CN-demo.jpg'), 'https://mmecimage.cn/p/1.jpg');
});

test('falls back to WeChat URL upload when local Taobao image download is blocked', async () => {
  const uploadUrlCalls: string[] = [];
  const client = {
    async uploadImageByUrl(imgUrl: string) {
      uploadUrlCalls.push(imgUrl);
      return { imgUrl: `https://mmecimage.cn/p/${uploadUrlCalls.length}.jpg` };
    },
  } as Partial<WxShopListingClient> as WxShopListingClient;

  const uploaded = await uploadWxDraftSourceImages(oneImageListing(), client, {
    logger: silentLogger(),
    downloadImage: async () => {
      throw new Error('图片下载失败：https://img.alicdn.com/imgextra/i1/100/O1CN-demo.jpg Failed to fetch');
    },
  });

  assert.equal(uploadUrlCalls[0], 'https://img.alicdn.com/imgextra/i1/100/O1CN-demo_790x790q90.jpg');
  assert.equal(uploaded.get('https://img.alicdn.com/imgextra/i1/100/O1CN-demo.jpg'), 'https://mmecimage.cn/p/1.jpg');
});

test('cleans both Taobao CDN URL formats at upload and retains the original image keys', async () => {
  const sourceUrls = [
    'https://img.alicdn.com/bao/uploaded///asearch.alicdn.com/bao/uploaded/demo.jpg_460x460q90.jpg_.webp',
    '//gw.alicdn.com/bao/uploaded//imgextra/i2/demo.jpg?tag=a//b',
  ];
  const listing = oneImageListing();
  listing.images = { main: [], detail: [...sourceUrls], assets: [] };
  const attemptedUrls: string[] = [];
  const client = {
    async uploadImageByUrl(url: string) {
      attemptedUrls.push(url);
      return { imgUrl: `https://mmecimage.cn/p/${attemptedUrls.length}.jpg` };
    },
  } as Partial<WxShopListingClient> as WxShopListingClient;

  const uploaded = await uploadWxDraftSourceImages(listing, client, {
    logger: silentLogger(),
    downloadImage: async source => {
      // 第二张模拟浏览器侧下载失败，覆盖微信直接拉图的回退路径。
      if (source.sourceUrl === sourceUrls[1]) throw new Error('Failed to fetch');
      return {
        sourceUrl: source.sourceUrl,
        fetchedUrl: source.candidates[0],
        data: new Uint8Array([1]).buffer,
        mimeType: 'image/webp',
        filename: 'demo.webp',
      };
    },
  });

  assert.deepEqual(attemptedUrls, [
    'https://asearch.alicdn.com/bao/uploaded/demo.jpg_460x460q90.jpg_.webp',
    'https://gw.alicdn.com/bao/uploaded/imgextra/i2/demo.jpg?tag=a//b',
  ]);
  assert.deepEqual(listing.images.detail, sourceUrls);
  assert.deepEqual([...uploaded.keys()], sourceUrls);
});

test('uploads a stored image as a file even when the source URL is expired', async () => {
  const listing = oneImageListing();
  const sourceUrl = listing.images.main[0]!;
  listing.images.main = [sourceUrl];
  const image = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' });
  const client = {
    async uploadImageByUrl() {
      assert.fail('已有本机归档时不应向微信提交淘宝 URL');
    },
    async uploadImageFile(file: Blob, filename: string) {
      assert.equal(file, image);
      assert.match(filename, /\.jpg$/u);
      return { imgUrl: 'https://mmecimage.cn/p/example.jpg' };
    },
  } as Partial<WxShopListingClient> as WxShopListingClient;
  const uploaded = await uploadWxDraftSourceImages(listing, client, {
    readLocalImage: async url => url === sourceUrl ? image : undefined,
    downloadImage: async () => assert.fail('已有本机归档时不应回淘宝下载'),
  });
  assert.equal(uploaded.get(sourceUrl), 'https://mmecimage.cn/p/example.jpg');
});
