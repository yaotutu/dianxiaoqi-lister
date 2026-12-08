import { DEFAULT_CATEGORY_DEPOSIT_LIMIT_FEN, WX_SHOP_IMAGE_LIMITS, type PublishingTemplateItem } from '../../shared/settings.ts';
import type {
  ProductCopyContentSettings,
  ProductCopyDefaultSettings,
  ProductCopyDefaultSettingsPatch,
  ProductCopyPriceRounding,
  ProductPublishingTemplate,
  ProductCopyPricingSettings,
  ProductCopySkuSettings,
} from '../../shared/types.ts';
import { DEFAULT_PRODUCT_COPY_PRICE_MULTIPLIER } from '../../shared/product-copy-pricing.ts';
import { extensionDb } from '../db/extension-db.ts';

const DEFAULT_STOCK_NUM = 999;

const DEFAULT_PRICING: ProductCopyPricingSettings = {
  multiplier: DEFAULT_PRODUCT_COPY_PRICE_MULTIPLIER,
  addAmountFen: 0,
  rounding: 'cent',
};

const DEFAULT_CONTENT: ProductCopyContentSettings = {
  titlePrefix: '',
  titleSuffix: '',
  mainImageSkipFirst: 0,
  mainImageSkipLast: 0,
  detailImageSkipFirst: 0,
  detailImageSkipLast: 0,
};

const DEFAULT_SKU: ProductCopySkuSettings = {
  defaultStockNum: DEFAULT_STOCK_NUM,
};

// 默认参数会被前端表单、草稿生成服务和测试流程复用。
// 这里统一做归一化，避免 UI 传入空字符串或非法数字后污染持久化配置。
function normalizeText(value: unknown): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

function normalizePositiveNumber(value: unknown, fallback: number): number {
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric > 0 ? numeric : fallback;
}

function normalizeNonNegativeInteger(value: unknown, fallback = 0): number {
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric >= 0 ? Math.floor(numeric) : fallback;
}

function normalizeOptionalNonNegativeInteger(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric >= 0 ? Math.floor(numeric) : undefined;
}

function normalizeRounding(value: unknown): ProductCopyPriceRounding {
  return value === 'jiao' || value === 'yuan' ? value : 'cent';
}

function normalizePricing(value?: Partial<ProductCopyPricingSettings>): ProductCopyPricingSettings {
  return {
    multiplier: normalizePositiveNumber(value?.multiplier, DEFAULT_PRICING.multiplier),
    addAmountFen: normalizeNonNegativeInteger(value?.addAmountFen, DEFAULT_PRICING.addAmountFen),
    rounding: normalizeRounding(value?.rounding),
  };
}

function normalizeContent(value?: Partial<ProductCopyContentSettings>): ProductCopyContentSettings {
  const maxDetailImages = normalizeOptionalNonNegativeInteger(value?.maxDetailImages);
  return {
    titlePrefix: normalizeText(value?.titlePrefix),
    titleSuffix: normalizeText(value?.titleSuffix),
    mainImageSkipFirst: normalizeNonNegativeInteger(value?.mainImageSkipFirst),
    mainImageSkipLast: normalizeNonNegativeInteger(value?.mainImageSkipLast),
    detailImageSkipFirst: normalizeNonNegativeInteger(value?.detailImageSkipFirst),
    detailImageSkipLast: normalizeNonNegativeInteger(value?.detailImageSkipLast),
    ...(maxDetailImages === undefined ? {} : { maxDetailImages }),
  };
}

function normalizeSku(value?: Partial<ProductCopySkuSettings>): ProductCopySkuSettings {
  const unifiedStockNum = normalizeOptionalNonNegativeInteger(value?.unifiedStockNum);
  const zeroStockReplacement = normalizeOptionalNonNegativeInteger(value?.zeroStockReplacement);
  const minSkuPriceFen = normalizeOptionalNonNegativeInteger(value?.minSkuPriceFen);
  return {
    defaultStockNum: normalizeNonNegativeInteger(value?.defaultStockNum, DEFAULT_STOCK_NUM),
    ...(unifiedStockNum === undefined ? {} : { unifiedStockNum }),
    ...(zeroStockReplacement === undefined ? {} : { zeroStockReplacement }),
    ...(minSkuPriceFen === undefined ? {} : { minSkuPriceFen }),
  };
}

export function defaultProductCopySettings(accountId: string): ProductCopyDefaultSettings {
  return {
    accountId,
    autoSourceBinding: true,
    pricing: DEFAULT_PRICING,
    content: DEFAULT_CONTENT,
    sku: DEFAULT_SKU,
    updatedAt: 0,
  };
}

// 保存时只接受业务语义上的最终参数，不在 UI 或 service 中散落兼容逻辑。
// 这样后续继续扩展 1688 链路时，也能复用同一套默认参数结构。
export function normalizeProductCopyDefaultSettings(
  accountId: string,
  patch: ProductCopyDefaultSettingsPatch = {},
  updatedAt = Date.now(),
): ProductCopyDefaultSettings {
  return {
    accountId,
    expressTemplateId: normalizeText(patch.expressTemplateId) || undefined,
    expressTemplateName: patch.expressTemplateId ? normalizeText(patch.expressTemplateName) || undefined : undefined,
    afterSaleAddressId: normalizeText(patch.afterSaleAddressId) || undefined,
    brandId: normalizeText(patch.brandId) || undefined,
    autoSourceBinding: patch.autoSourceBinding !== false,
    pricing: normalizePricing(patch.pricing),
    content: normalizeContent(patch.content),
    sku: normalizeSku(patch.sku),
    updatedAt,
  };
}

export async function getProductCopyDefaultSettings(accountId: string): Promise<ProductCopyDefaultSettings> {
  const stored = await extensionDb.productCopyDefaultSettings.get(accountId);
  if (!stored) return defaultProductCopySettings(accountId);
  return normalizeProductCopyDefaultSettings(accountId, stored, stored.updatedAt);
}

export async function saveProductCopyDefaultSettings(
  accountId: string,
  patch: ProductCopyDefaultSettingsPatch,
): Promise<ProductCopyDefaultSettings> {
  const normalized = normalizeProductCopyDefaultSettings(accountId, patch);
  await extensionDb.productCopyDefaultSettings.put(normalized);
  return normalized;
}

/** 修改模板只更新这两个字段，保留同店已有的其他配置。 */
export async function saveProductPublishingTemplate(
  accountId: string,
  template: ProductPublishingTemplate,
): Promise<ProductCopyDefaultSettings> {
  if (!accountId.trim() || !Number.isFinite(template?.priceMultiplier) || template.priceMultiplier <= 0) {
    throw new Error('请选择目标店铺并填写有效的价格系数');
  }
  if (template.expressTemplateId !== undefined && !/^\d+$/u.test(template.expressTemplateId)) {
    throw new Error('请选择店铺的微信运费模板');
  }
  const table = extensionDb.productCopyDefaultSettings;
  return extensionDb.transaction('rw', table, async () => {
    const current = await getProductCopyDefaultSettings(accountId);
    return saveProductCopyDefaultSettings(accountId, {
      ...current,
      expressTemplateId: template.expressTemplateId ?? current.expressTemplateId,
      expressTemplateName: template.expressTemplateId && template.expressTemplateId !== current.expressTemplateId
        ? undefined : current.expressTemplateName,
      pricing: { ...current.pricing, multiplier: template.priceMultiplier },
    });
  });
}

/** 上传前确认店铺运费绑定以及用户选择的全局上架模板。 */
export async function requireProductPublishingTemplate(
  accountId: string,
  selection?: ProductPublishingTemplate,
  availableTemplates?: PublishingTemplateItem[],
): Promise<ProductCopyDefaultSettings & { expressTemplateId: string }> {
  const settings = await getProductCopyDefaultSettings(accountId);
  if (!settings.expressTemplateId) throw new Error('请先在「店铺管理」为目标店铺绑定微信运费模板');
  if (!selection) throw new Error('请选择上架模板');
  if (selection.expressTemplateId !== settings.expressTemplateId) {
    throw new Error('店铺上架模板已变更，请重新选择');
  }

  if (availableTemplates && selection.id) {
    const matched = availableTemplates.find(item => item.id === selection.id);
    if (!matched || matched.priceMultiplier !== selection.priceMultiplier || matched.minSkuPriceFen !== selection.minSkuPriceFen) {
      throw new Error('上架模板已变更，请重新选择');
    }
    return {
      ...settings,
      expressTemplateId: settings.expressTemplateId,
      content: { ...settings.content, platformImageLimits: {
        main: matched.imageLimits?.main ?? WX_SHOP_IMAGE_LIMITS.main,
        detail: matched.imageLimits?.detail ?? WX_SHOP_IMAGE_LIMITS.detail,
      } },
      pricing: { ...settings.pricing, multiplier: matched.priceMultiplier },
      sku: { ...settings.sku, minSkuPriceFen: matched.minSkuPriceFen },
      categoryPolicy: {
        autoApplyCategory: matched.autoApplyCategory !== false,
        maxCategoryDepositFen: matched.maxCategoryDepositFen ?? DEFAULT_CATEGORY_DEPOSIT_LIMIT_FEN,
      },
    };
  }

  if (selection.priceMultiplier !== settings.pricing.multiplier) {
    throw new Error('店铺上架模板已变更，请重新选择');
  }
  return {
    ...settings, expressTemplateId: settings.expressTemplateId,
    categoryPolicy: { autoApplyCategory: true, maxCategoryDepositFen: DEFAULT_CATEGORY_DEPOSIT_LIMIT_FEN },
  };
}

export async function bindProductPublishingFreightTemplate(
  accountId: string,
  expressTemplateId: string,
  expressTemplateName?: string,
): Promise<ProductCopyDefaultSettings> {
  const table = extensionDb.productCopyDefaultSettings;
  return extensionDb.transaction('rw', table, async () => {
    const current = await getProductCopyDefaultSettings(accountId);
    return saveProductCopyDefaultSettings(accountId, { ...current, expressTemplateId, expressTemplateName });
  });
}


/** 普通草稿参数可以保存为默认值，店铺绑定和模板系数走各自的入口。 */
export async function saveProductCopyOptions(
  accountId: string,
  patch: ProductCopyDefaultSettingsPatch,
): Promise<ProductCopyDefaultSettings> {
  const table = extensionDb.productCopyDefaultSettings;
  return extensionDb.transaction('rw', table, async () => {
    const current = await getProductCopyDefaultSettings(accountId);
    return saveProductCopyDefaultSettings(accountId, {
      ...patch,
      expressTemplateId: current.expressTemplateId,
      expressTemplateName: current.expressTemplateName,
      pricing: { ...(patch.pricing ?? current.pricing), multiplier: current.pricing.multiplier },
    });
  });
}
