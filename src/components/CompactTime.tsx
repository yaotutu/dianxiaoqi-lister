import React from 'react';
import { Tooltip } from 'antd';

const sameYearFormat = new Intl.DateTimeFormat('zh-CN', {
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const fullDateTimeFormat = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

const crossYearFormat = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

interface CompactTimeProps {
  value?: number | null;
  fallback?: string;
}

/**
 * 紧凑时间戳组件：表格中展示 MM-DD HH:mm（跨年带年份）并启用等宽数字，
 * 悬停 Tooltip 可查看完整秒级时间，节省列宽给商品标题和状态。
 */
export const CompactTime: React.FC<CompactTimeProps> = ({ value, fallback = '—' }) => {
  if (!value || !Number.isFinite(value)) {
    return <span className="tabular-nums">{fallback}</span>;
  }
  const date = new Date(value);
  const currentYear = new Date().getFullYear();
  const shortText = date.getFullYear() === currentYear
    ? sameYearFormat.format(date)
    : crossYearFormat.format(date);

  return (
    <Tooltip title={fullDateTimeFormat.format(date)}>
      <time dateTime={date.toISOString()} className="tabular-nums workspace-time-nowrap">
        {shortText}
      </time>
    </Tooltip>
  );
};
