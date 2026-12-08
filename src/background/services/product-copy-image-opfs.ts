// OPFS 以原始地址的哈希查找文件，商品记录继续保留采集到的地址。
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const directoryName = 'product-copy-images-v1';
const headerSize = 64;

async function imageLocation(sourceUrl: string) {
  const root = await navigator.storage.getDirectory();
  const key = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(sourceUrl));
  const filename = Array.from(new Uint8Array(key), byte => byte.toString(16).padStart(2, '0')).join('');
  return { root, filename };
}

export async function readProductCopyImage(sourceUrl: string): Promise<Blob | undefined> {
  try {
    const { root, filename } = await imageLocation(sourceUrl);
    const directory = await root.getDirectoryHandle(directoryName);
    const file = await (await directory.getFileHandle(filename)).getFile();
    const type = (await file.slice(0, headerSize).text()).trim();
    if (file.size > headerSize && type.startsWith('image/')) return file.slice(headerSize, file.size, type);
  } catch (error) {
    // 文件不存在或浏览器存储不可用时继续走其他图片来源。
    if (!(error instanceof DOMException && error.name === 'NotFoundError')) throw error;
  }
}

export async function writeProductCopyImage(sourceUrl: string, image: Blob): Promise<void> {
  if (!image.size || image.size > MAX_IMAGE_BYTES || !image.type.startsWith('image/') || image.type.length > headerSize) {
    throw new Error('图片格式或大小超出本地归档范围');
  }
  const { root, filename } = await imageLocation(sourceUrl);
  const directory = await root.getDirectoryHandle(directoryName, { create: true });
  const file = await directory.getFileHandle(filename, { create: true });
  // 文件头保存 MIME 类型，方便重启后以正确的格式上传。关闭时提交完整文件。
  const writer = await file.createWritable();
  try {
    await writer.write(new Blob([image.type.padEnd(headerSize), image]));
    await writer.close();
  } catch (error) {
    await writer.abort().catch(() => {});
    throw error;
  }
}
