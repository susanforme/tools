declare module 'libheif-js/libheif-wasm/libheif-bundle.mjs' {
  type HeifPixels = {
    data: Uint8ClampedArray<ArrayBuffer>;
    width: number;
    height: number;
  };

  type HeifImage = {
    get_width(): number;
    get_height(): number;
    free(): void;
    is_primary(): boolean;
    display(
      pixels: HeifPixels,
      callback: (pixels: HeifPixels | null) => void,
    ): void;
  };

  export default function loadLibheif(): Promise<{
    HeifDecoder: new () => { decode(bytes: Uint8Array): HeifImage[] };
  }>;
}
