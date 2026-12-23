export type Track = { name: string; file: File };

export async function createNcmZip(tracks: Track[]): Promise<File> {
  // ZIP32 包含尾记录、两份文件名、本地文件头、数据描述符和中央目录。
  if (tracks.length >= 65535) throw new Error('zipLimit');
  const encoder = new TextEncoder();
  let size = 22;
  for (const { name, file } of tracks) {
    const length = encoder.encode(name).length;
    size += file.size + 92 + 2 * length;
    if (length > 65535 || size >= 0xffffffff) throw new Error('zipLimit');
  }

  const { Zip, ZipPassThrough } = await import('fflate');
  const parts: BlobPart[] = [];
  let input: Uint8Array | null = null;
  const zip = new Zip((error, chunk) => {
    if (error) throw error;
    // STORE 同步原样返回输入块。仅保留 ZIP 元数据，音频直接引用 OPFS 文件。
    if (chunk !== input && chunk.length) parts.push(chunk);
  });
  for (const { name, file } of tracks) {
    const entry = new ZipPassThrough(name);
    zip.add(entry);
    const reader = file.stream().getReader();
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        input = value;
        entry.push(value);
        input = null;
      }
    } finally {
      reader.releaseLock();
    }
    if (entry.size !== file.size) throw new Error('ioError');
    // 首块已触发文件头输出，在结束条目、写入数据描述符之前插入文件。
    if (file.size) parts.push(file);
    entry.push(new Uint8Array(), true);
  }
  zip.end();
  const archive = new File(parts, 'batch.zip', { type: 'application/zip' });
  if (archive.size !== size) throw new Error('ioError');
  return archive;
}
