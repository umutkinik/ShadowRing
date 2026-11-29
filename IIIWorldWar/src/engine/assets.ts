import * as THREE from 'three';

export interface HeightField {
  width: number;
  height: number;
  /** Tek kanal, satır 0 = kuzey (tools/topography/build_heightmap.py kodlaması). */
  data: Uint8Array;
}

/**
 * Yükseklik haritasını CPU'ya çözer. Aynı bayt dizisi hem GPU'ya `R8` doku olarak
 * yüklenir hem de CPU tarafında fare seçiminde (raycast yükseklik düzeltmesi) kullanılır.
 */
export async function loadHeightField(url: string): Promise<HeightField> {
  const blob = await (await fetch(url)).blob();
  const bmp = await createImageBitmap(blob, {
    colorSpaceConversion: 'none',
    premultiplyAlpha: 'none',
  });
  const { width, height } = bmp;
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('2D bağlam oluşturulamadı');
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  const rgba = ctx.getImageData(0, 0, width, height).data;
  const data = new Uint8Array(width * height);
  for (let i = 0, j = 0; i < data.length; i++, j += 4) data[i] = rgba[j];
  return { width, height, data };
}

export function loadTexture(url: string): Promise<THREE.Texture> {
  return new Promise((resolve, reject) => {
    new THREE.TextureLoader().load(url, resolve, undefined, () =>
      reject(new Error(`Doku yüklenemedi: ${url}`)),
    );
  });
}
