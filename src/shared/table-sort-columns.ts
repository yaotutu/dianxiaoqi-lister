import type { Key } from 'react';
import type { TableSort } from './table-sort';

/** 为分页表格显示排序表头，实际顺序由数据源返回。 */
export function serverSortColumn(field: string, sort?: TableSort) {
  const sortOrder = field === sort?.field ? (sort.direction === 'asc' ? 'ascend' : 'descend') : null;
  return { key: field, sorter: true as const, sortOrder } as const;
}

type ColumnSorter = { columnKey?: Key; order?: 'ascend' | 'descend' | null };

/** 将表头事件转为类型化查询参数，同一张表只按一个字段排序。 */
export function sortFromColumn<Field extends string>(sorter: ColumnSorter | ColumnSorter[], fields: readonly Field[]): TableSort<Field> | undefined {
  const selected = Array.isArray(sorter) ? sorter[0] : sorter;
  const field = fields.find(candidate => candidate === selected?.columnKey);
  if (!field || !selected?.order) return undefined;
  return { field, direction: selected.order === 'ascend' ? 'asc' : 'desc' };
}
