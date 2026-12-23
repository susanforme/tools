export type TrackInfo = { title: string; subtitle: string; cover: Blob | null };

self.onmessage = async ({ data: file }: MessageEvent<File>) => {
  try {
    const { parseBlob } = await import('music-metadata');
    const { common } = await parseBlob(file, {
      duration: false,
      skipCovers: false,
    });
    const picture = common.picture?.[0];
    const cover =
      picture &&
      picture.data.byteLength <= 5_000_000 &&
      /^image\/(jpeg|png|webp)$/i.test(picture.format)
        ? new Blob([new Uint8Array(picture.data)], { type: picture.format })
        : null;
    self.postMessage({
      title: common.title || '',
      subtitle: [common.artist, common.album].filter(Boolean).join(' · '),
      cover,
    } satisfies TrackInfo);
  } catch {
    // 标签缺失或无法解析时沿用文件名。
    self.postMessage(null);
  }
};
