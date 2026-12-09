import { useState } from 'react';
import { Button, Checkbox, Empty, Image, Input, Space, Typography } from 'antd';
import { extensionApi } from '../../shared/extension-api';

interface ImageSource {
  cloud: boolean;
  archivedImages?: Record<string, string>;
}

export function ProductThumbnail({ url, label, cloud, archivedImages, width = 108 }: ImageSource & {
  url: string; label: string; width?: number;
}) {
  const [backup, setBackup] = useState<string>();
  const [attempted, setAttempted] = useState(false);
  const source = url.startsWith('//') ? `https:${url}` : url;
  return <Image width={width} height={width} alt={label} loading="lazy" src={backup ?? source}
    style={{ objectFit: 'contain' }} onError={() => {
      if (attempted) return;
      setAttempted(true);
      void extensionApi.productLibrary.previewImage(url, cloud, archivedImages?.[url])
        .then(file => { if (file) setBackup(file); }).catch(() => {});
    }} />;
}

/** 预览和编辑共用缩略图，编辑时按图片索引删除、替换和排序。 */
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
  return <Space orientation="vertical" style={{ width: '100%' }}>
    {onChange && <Space wrap>
      <Button onClick={() => { setInput({ value: '' }); setError(''); }}>添加图片</Button>
      <Button danger disabled={!selection.length}
        onClick={() => change(urls.filter((_, index) => !selection.includes(index)))}>
        删除选中{selection.length ? `（${selection.length}）` : ''}
      </Button>
    </Space>}
    {input && <Space.Compact style={{ width: 680, maxWidth: '100%' }}>
      <Input aria-label="图片地址" placeholder="粘贴图片地址" value={input.value} status={error ? 'error' : undefined}
        onChange={event => { setInput({ ...input, value: event.target.value }); setError(''); }} />
      <Button type="primary" onClick={() => {
        const value = input.value.trim();
        if (!/^https?:\/\//iu.test(value) && !value.startsWith('//')) {
          setError('请输入有效的图片地址');
          return;
        }
        change(input.index === undefined ? [...urls, value] : urls.map((url, i) => i === input.index ? value : url));
      }}>{input.index === undefined ? '添加' : '替换'}</Button>
      <Button onClick={() => { setInput(undefined); setError(''); }}>取消</Button>
    </Space.Compact>}
    {error && <Typography.Text type="danger">{error}</Typography.Text>}
    {!urls.length ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={`暂无${label}`} /> : <Image.PreviewGroup>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', gap: 10 }}>
        {urls.map((url, index) => <div key={`${index}:${url}`}
          style={{ border: '1px solid var(--ant-color-border-secondary, #eee)', padding: 8, borderRadius: 8 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <Typography.Text type="secondary">第 {index + 1} 张</Typography.Text>
            {onChange && <Checkbox aria-label={`选中第 ${index + 1} 张`} checked={selection.includes(index)}
              onChange={event => setSelection(current => event.target.checked ? [...current, index] : current.filter(i => i !== index))} />}
          </div>
          <div style={{ display: 'grid', placeItems: 'center', marginBlock: 6 }}>
            <ProductThumbnail url={url} label={`${label} ${index + 1}`} cloud={cloud} archivedImages={archivedImages} />
          </div>
          {onChange && <Space wrap size={0}>
            <Button type="link" size="small" onClick={() => { setInput({ index, value: url }); setError(''); }}>换图</Button>
            <Button type="link" size="small" disabled={!index} onClick={() => move(index, -1)}>前移</Button>
            <Button type="link" size="small" disabled={index === urls.length - 1} onClick={() => move(index, 1)}>后移</Button>
            <Button type="link" size="small" danger onClick={() => change(urls.filter((_, i) => i !== index))}>删除</Button>
          </Space>}
        </div>)}
      </div>
    </Image.PreviewGroup>}
  </Space>;
}
