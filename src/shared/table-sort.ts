export interface TableSort<Field extends string = string> {
  field: Field;
  direction: 'asc' | 'desc';
}

export const PUBLISHING_SORT_FIELDS = ['title', 'copyId', 'createdAt', 'updatedAt'] as const;
export type PublishingSort = TableSort<(typeof PUBLISHING_SORT_FIELDS)[number]>;
export const DEFAULT_PUBLISHING_SORT: PublishingSort = { field: 'updatedAt', direction: 'desc' };

export const COLLECTION_QUEUE_SORT_FIELDS = ['position', 'key', 'status'] as const;
export type CollectionQueueSort = TableSort<(typeof COLLECTION_QUEUE_SORT_FIELDS)[number]>;
export const DEFAULT_COLLECTION_QUEUE_SORT: CollectionQueueSort = { field: 'position', direction: 'asc' };

const textOrder = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });

/** 小表格和手动读取的草稿摘要共用自然排序，数字组成的 ID 保持字符串精度。 */
export function compareTableText(left: string, right: string): number {
  return textOrder.compare(left, right);
}

/** 缺值与数值分开，价格、库存和耗时按实际数值排序。 */
export function compareTableNumber(left?: number, right?: number): number {
  const a = left ?? Number.NEGATIVE_INFINITY;
  const b = right ?? Number.NEGATIVE_INFINITY;
  return a === b ? 0 : a < b ? -1 : 1;
}

/** 排序协议只接受各数据源声明的索引，旧页面没有传排序时可继续使用默认顺序。 */
export function readTableSort<Field extends string>(value: unknown, fields: readonly Field[]): TableSort<Field> | undefined {
  if (value == null) return undefined;
  const { field, direction } = value as Partial<TableSort>;
  const key = fields.find(candidate => candidate === field);
  if (!key || (direction !== 'asc' && direction !== 'desc')) throw new Error('无效的表格排序参数');
  return { field: key, direction };
}
