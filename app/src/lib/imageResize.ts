/**
 * Shrinks a photo in the browser before it is uploaded, so a 6 MB phone picture
 * becomes a crisp ~100 KB file. `square` crops the centre (logos); otherwise the
 * picture is fitted inside max × maxH (cover photos). WebP keeps a logo's
 * transparent background; browsers that cannot write WebP fall back to PNG/JPEG.
 */
export async function resizeImage(file: File, max: number, opts: { square?: boolean; maxH?: number; quality?: number } = {}): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Could not read the picture')); i.src = url; });
    let sx = 0, sy = 0, sw = img.naturalWidth, sh = img.naturalHeight, w: number, h: number;
    if (opts.square) {
      const side = Math.min(sw, sh); sx = (sw - side) / 2; sy = (sh - side) / 2; sw = sh = side;
      w = h = Math.min(max, side);
    } else {
      const scale = Math.min(1, max / sw, (opts.maxH || max) / sh);
      w = Math.round(sw * scale); h = Math.round(sh * scale);
    }
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const ctx = c.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, w, h);
    const blob = await new Promise<Blob | null>((res) => c.toBlob(res, 'image/webp', opts.quality ?? 0.86));
    if (blob && blob.type === 'image/webp') return blob;
    const jpg = await new Promise<Blob | null>((res) => c.toBlob(res, opts.square ? 'image/png' : 'image/jpeg', opts.quality ?? 0.86));
    if (!jpg) throw new Error('Could not prepare the picture');
    return jpg;
  } finally { URL.revokeObjectURL(url); }
}
