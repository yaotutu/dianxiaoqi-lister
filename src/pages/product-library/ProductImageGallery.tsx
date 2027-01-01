import { useState } from 'react';
import { Button, Checkbox, Empty, Image, Input, Space, Typography } from 'antd';
import { ArrowLeftOutlined, ArrowRightOutlined, DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { extensionApi } from '../../shared/extension-api';

interface ImageSource {
  cloud: boolean;
  archivedImages?: Record<string, string>;
}

export function ProductThumbnail({ url, label, cloud, archivedImages, width = 112 }: ImageSource & {
  url: string; label: string; width?: number;
}) {
  const [backup, setBackup] = useState<string>();
  const [attempted, setAttempted] = useState(false);
  const source = url.startsWith('//') ? `https:${url}` : url;
  return (
    <Image
      width={width}
      height={width}
      alt={label}
      loading="lazy"
      src={backup ?? source}
      style={{ objectFit: 'contain', borderRadius: 6, background: '#F8FAFC' }}
      onError={() => {
        if (attempted) return;
        setAttempted(true);
        void extensionApi.productLibrary.previewImage(url, cloud, archivedImages?.[url])
          .then(file => { if (file) setBackup(file); })
          .catch(() => {});
      }}
    />
  );
}

/** 预览和编辑共用图片画廊，支持按顺序调整、替换、新增和批量删除。 */
export default function ProductImageGallery({ urls, label, cloud, archivedImages, onChange }: ImageSource & {
  urls: string[]; label: string; onChange?: (urls: string[]) => void;
}) {
  const [selection, setSelection] = useState<number[]>([]);
  const [input, setInput] = useState<{ index?: number; value: string }>();
  const [error, setError] = useState('');

  function change(next: string[]) {
    onChange?.(next);
    setSelection([]);
    setInput(undefined);
    setError('');
  }

  function move(index: number, distance: number) {
    const next = [...urls];
    const to = index + distance;
    [next[index], next[to]] = [next[to]!, next[index]!];
    change(next);
  }

  return (
    <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
      {onChange && (
        <div className="workspace-toolbar">
          <Space wrap>
            <Button icon={<PlusOutlined />} onClick={() => { setInput({ value: '' }); setError(''); }}>
              添加{label}
            </Button>
            {urls.length > 0 && (
              <Button
                onClick={() => setSelection(
                  selection.length === urls.length ? [] : urls.map((_, index) => index),
                )}
              >
                {selection.length === urls.length ? '取消全选' : '全选'}
              </Button>
            )}
            <Button
              danger
              icon={<DeleteOutlined />}
              disabled={!selection.length}
              onClick={() => change(urls.filter((_, index) => !selection.includes(index)))}
            >
              删除选中{selection.length ? `（${selection.length}）` : ''}
            </Button>
          </Space>
          {urls.length > 0 && (
            <Typography.Text type="secondary" className="tabular-nums">
              共 {urls.length} 张{selection.length > 0 ? ` · 已选 ${selection.length} 张` : ''}
            </Typography.Text>
          )}
        </div>
      )}

      {input && (
        <Space.Compact style={{ width: 680, maxWidth: '100%' }}>
          <Input
            aria-label="图片地址"
            placeholder="粘贴有效的 HTTP/HTTPS 图片地址…"
            value={input.value}
            status={error ? 'error' : undefined}
            onChange={event => { setInput({ ...input, value: event.target.value }); setError(''); }}
          />
          <Button
            type="primary"
            onClick={() => {
              const value = input.value.trim();
              if (!/^https?:\/\//iu.test(value) && !value.startsWith('//')) {
                setError('请输入有效的图片地址');
                return;
              }
              change(input.index === undefined ? [...urls, value] : urls.map((url, i) => i === input.index ? value : url));
            }}
          >
            {input.index === undefined ? '确认添加' : '替换图片'}
          </Button>
          <Button onClick={() => { setInput(undefined); setError(''); }}>取消</Button>
        </Space.Compact>
      )}
      {error && <Typography.Text type="danger">{error}</Typography.Text>}

      {!urls.length ? (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={`暂无${label}`} />
      ) : (
        <Image.PreviewGroup>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(152px, 1fr))', gap: 12 }}>
            {urls.map((url, index) => (
              <div
                key={`${index}:${url}`}
                style={{
                  border: `1px solid ${selection.includes(index) ? '#2563EB' : '#E5E7EB'}`,
                  background: selection.includes(index) ? '#EFF6FF' : '#FFFFFF',
                  padding: 10,
                  borderRadius: 8,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Typography.Text type="secondary" className="tabular-nums" style={{ fontSize: 12 }}>
                    #{index + 1}
                  </Typography.Text>
                  {onChange && (
                    <Checkbox
                      aria-label={`选中第 ${index + 1} 张`}
                      checked={selection.includes(index)}
                      onChange={event => setSelection(current => (
                        event.target.checked ? [...current, index] : current.filter(i => i !== index)
                      ))}
                    />
                  )}
                </div>
                <div style={{ display: 'grid', placeItems: 'center', padding: 8, borderRadius: 6, background: '#F8FAFC' }}>
                  <ProductThumbnail url={url} label={`${label} ${index + 1}`} cloud={cloud} archivedImages={archivedImages} />
                </div>
                {onChange && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 2 }}>
                    <Button type="link" size="small" style={{ paddingInline: 4 }}
                      onClick={() => { setInput({ index, value: url }); setError(''); }}>
                      换图
                    </Button>
                    <Space size={0}>
                      <Button
                        type="text"
                        size="small"
                        aria-label={`第 ${index + 1} 张前移`}
                        icon={<ArrowLeftOutlined />}
                        disabled={!index}
                        onClick={() => move(index, -1)}
                      />
                      <Button
                        type="text"
                        size="small"
                        aria-label={`第 ${index + 1} 张后移`}
                        icon={<ArrowRightOutlined />}
                        disabled={index === urls.length - 1}
                        onClick={() => move(index, 1)}
                      />
                      <Button
                        type="text"
                        size="small"
                        danger
                        aria-label={`删除第 ${index + 1} 张`}
                        icon={<DeleteOutlined />}
                        onClick={() => change(urls.filter((_, i) => i !== index))}
                      />
                    </Space>
                  </div>
                )}
              </div>
            ))}
          </div>
        </Image.PreviewGroup>
      )}
    </Space>
  );
}
