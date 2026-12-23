import {
  addCaptureTimestamp,
  findCaptureTimestamp,
  heicOutputName,
  HEIC_MAX_BYTES,
  HEIC_MAX_FILES,
  type HeicRequest,
  type HeicResult,
} from '../lib/heic-conversion';

const MAX_PIXELS = 50_000_000;
const MAX_OUTPUT_BYTES = 150 * 1024 * 1024;

self.onmessage = async (event: MessageEvent<HeicRequest>): Promise<void> => {
  try {
    const { files, format, quality, keepDate } = event.data;
    if (
      !files.length ||
      files.length > HEIC_MAX_FILES ||
      files.reduce((total, file) => total + file.size, 0) > HEIC_MAX_BYTES
    ) {
      throw new Error('LIMIT');
    }
    if (typeof OffscreenCanvas === 'undefined') {
      throw new Error('CANVAS');
    }
    const { default: loadLibheif } =
      await import('libheif-js/libheif-wasm/libheif-bundle.mjs');
    const { HeifDecoder } = await loadLibheif();
    const decoder = new HeifDecoder();
    const mime = format === 'png' ? 'image/png' : 'image/jpeg';
    const names = new Set<string>();
    const result: HeicResult[] = [];
    let outputBytes = 0;
    for (const file of files) {
      const name = heicOutputName(file.name, format, names);
      const source = file.name;
      try {
        const data = new Uint8Array(await file.arrayBuffer());
        const images = decoder.decode(data);
        try {
          const image = images.find((item) => item.is_primary()) ?? images[0];
          if (!image) throw new Error('INVALID_IMAGE');
          const width = image.get_width();
          const height = image.get_height();
          if (
            width < 1 ||
            height < 1 ||
            width * height > MAX_PIXELS ||
            width > 16384 ||
            height > 16384
          ) {
            throw new Error('IMAGE_LIMIT');
          }
          const pixels = await new Promise<ImageData>((resolve, reject) => {
            image.display(
              {
                width,
                height,
                data: new Uint8ClampedArray(width * height * 4),
              },
              (frame) => {
                if (frame) resolve(new ImageData(frame.data, width, height));
                else reject(new Error('INVALID_IMAGE'));
              },
            );
          });
          const canvas = new OffscreenCanvas(width, height);
          const context = canvas.getContext('2d');
          if (!context) throw new Error('CANVAS');
          context.putImageData(pixels, 0, 0);
          if (format === 'jpg') {
            context.globalCompositeOperation = 'destination-over';
            context.fillStyle = '#fff';
            context.fillRect(0, 0, width, height);
          }
          let blob = await canvas.convertToBlob({ type: mime, quality });
          canvas.width = 1;
          canvas.height = 1;
          if (blob.type !== mime) throw new Error('ENCODE');
          const timestamp = keepDate ? await findCaptureTimestamp(data) : null;
          if (timestamp) blob = addCaptureTimestamp(blob, timestamp);
          if (outputBytes + blob.size > MAX_OUTPUT_BYTES) {
            throw new Error('OUTPUT_LIMIT');
          }
          outputBytes += blob.size;
          result.push({
            source,
            name,
            blob,
            width,
            height,
            captureDate: timestamp?.date ?? null,
          });
        } finally {
          for (const image of images) image.free();
        }
      } catch (cause) {
        result.push({ source, name, error: (cause as Error).message });
      }
    }
    self.postMessage({ result });
  } catch (cause) {
    self.postMessage({ error: (cause as Error).message });
  }
};
