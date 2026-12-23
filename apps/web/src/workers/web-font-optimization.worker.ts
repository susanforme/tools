import { init as initSubset, subset } from 'hb-subset-wasm';
import subsetWasm from 'hb-subset-wasm/hb-subset.wasm?url';
import { encode, init as initWoff2 } from 'woff2-encode-wasm';
import encoderWasm from 'woff2-encode-wasm/encoder.wasm?url';
import { MAX_FONT_FILE_SIZE } from '../lib/font-inspector';
import {
  collectFontCodePoints,
  cssFontFamily,
  cssUnicodeRanges,
  partitionFontCodePoints,
  type WebFontAsset,
  type WebFontRequest,
  type WebFontResult,
} from '../lib/web-font-optimization';

self.onmessage = async (event: MessageEvent<WebFontRequest>): Promise<void> => {
  try {
    const { file, split, text } = event.data;
    if (file.size > MAX_FONT_FILE_SIZE || text.length > 60_000) {
      throw new Error('LIMIT');
    }
    const input = new Uint8Array(await file.arrayBuffer());
    const signature = new TextDecoder().decode(input.subarray(0, 4));
    if (
      input.length < 12 ||
      (signature !== 'OTTO' &&
        new DataView(input.buffer).getUint32(0) !== 0x10000)
    ) {
      throw new Error('BAD_FONT');
    }
    const { create } = await import('fontkit');
    const font = create(input as unknown as Buffer);
    if ('fonts' in font) throw new Error('BAD_FONT');

    const requested = collectFontCodePoints(text);
    // cmap 没有为连接符和变体选择符指定独立字形时，仍将它们交给 HarfBuzz。
    const shapingControl = (point: number): boolean =>
      point === 0x200c ||
      point === 0x200d ||
      (point >= 0xfe00 && point <= 0xfe0f) ||
      (point >= 0xe0100 && point <= 0xe01ef);
    const supported = requested.filter((point) =>
      font.hasGlyphForCodePoint(point),
    );
    const missing = requested.filter(
      (point) => !shapingControl(point) && !font.hasGlyphForCodePoint(point),
    );
    const controls = requested.filter(shapingControl);
    if (!supported.length) throw new Error('NO_GLYPHS');

    const { wght, ital, slnt } = font.variationAxes ?? {};
    const weight = wght
      ? `${Math.max(1, wght.min)} ${Math.min(1000, wght.max)}`
      : String(Math.max(1, Math.min(1000, font['OS/2']?.usWeightClass || 400)));
    const styles =
      ital && ital.min <= 0 && ital.max >= 1
        ? ['normal', 'italic']
        : slnt && slnt.min < slnt.max
          ? [`oblique ${-slnt.max}deg ${-slnt.min}deg`]
          : [font.italicAngle || ital?.default === 1 ? 'italic' : 'normal'];
    const family = cssFontFamily(
      font.familyName || file.name.replace(/\.[^.]+$/, ''),
    );
    const fonts: WebFontAsset[] = [];
    const rules: string[] = [];
    const groups = partitionFontCodePoints(supported, split);
    await Promise.all([
      fetch(subsetWasm)
        .then((response) => response.arrayBuffer())
        .then(initSubset),
      initWoff2(fetch(encoderWasm)),
    ]);
    for (const [index, points] of groups.entries()) {
      const sfnt = await subset(input, {
        unicodes: [...points, ...controls],
        layoutFeatures: '*',
      });
      const bytes = await encode(sfnt);
      const name = groups.length > 1 ? `font-${index + 1}.woff2` : 'font.woff2';
      fonts.push({ name, bytes });
      for (const style of styles)
        rules.push(
          [
            '@font-face {',
            `  font-family: ${family};`,
            `  src: url("./${name}") format("woff2");`,
            `  font-weight: ${weight};`,
            `  font-style: ${style};`,
            '  font-display: swap;',
            `  unicode-range: ${cssUnicodeRanges(points)};`,
            '}',
          ].join('\n'),
        );
    }
    const css = `${rules.join('\n\n')}\n`;
    const { zipSync } = await import('fflate');
    const zip = zipSync(
      Object.fromEntries([
        ...fonts.map((font) => [font.name, font.bytes] as const),
        ['fonts.css', new TextEncoder().encode(css)],
      ]),
      { level: 0 },
    );
    const result: WebFontResult = {
      fonts,
      css,
      zip,
      missing,
      originalSize: file.size,
    };
    self.postMessage({ result });
  } catch (cause) {
    self.postMessage({ error: (cause as Error).message });
  }
};
