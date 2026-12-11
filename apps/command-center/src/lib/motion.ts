/**
 * Motion detection on video frames (classic computer vision, no trained model): a slowly updated background
 * image, a difference mask, and connected regions. It finds *moving objects*; it does not classify them and it
 * misses vehicles that stand still. Used for the footage demo on the Devices page; everything stays in the
 * browser.
 */

export interface MotionBox {
  /** normalised to 0..1 of the frame */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  area: number; // pixels at analysis resolution
}

export interface MotionState {
  w: number;
  h: number;
  bg: Float32Array | null;
}

export const newMotionState = (w: number, h: number): MotionState => ({ w, h, bg: null });

/** Luma of an RGBA frame. */
export function toGray(rgba: Uint8ClampedArray, out: Uint8Array): Uint8Array {
  for (let i = 0, j = 0; j < out.length; i += 4, j++) out[j] = (rgba[i]! * 77 + rgba[i + 1]! * 150 + rgba[i + 2]! * 29) >> 8;
  return out;
}

export interface MotionOptions {
  threshold?: number; // grey levels a pixel must differ from the background
  learn?: number; // background update rate per frame
  minArea?: number;
  maxArea?: number;
  /** above this share of changed pixels the whole picture moved (camera shake, cut): report nothing */
  maxCoverage?: number;
  /** more regions than this means the picture shook: report nothing */
  maxBoxes?: number;
}

export function detectMotion(st: MotionState, gray: Uint8Array, opt: MotionOptions = {}): { boxes: MotionBox[]; coverage: number } {
  const { w, h } = st;
  const { threshold = 45, learn = 0.1, minArea = 16, maxArea = (w * h) / 25, maxCoverage = 0.2, maxBoxes = 20 } = opt;
  if (!st.bg) {
    st.bg = Float32Array.from(gray);
    return { boxes: [], coverage: 0 };
  }
  const bg = st.bg;
  const raw = new Uint8Array(w * h);
  let changed = 0;
  for (let i = 0; i < raw.length; i++) {
    const g = gray[i]!;
    if (Math.abs(g - bg[i]!) > threshold) {
      raw[i] = 1;
      changed++;
    }
    bg[i]! += learn * (g - bg[i]!);
  }
  const coverage = changed / raw.length;
  if (coverage > maxCoverage) return { boxes: [], coverage };
  // dilate by one pixel so the parts of one vehicle join
  const mask = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!raw[y * w + x]) continue;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx >= 0 && xx < w) mask[yy * w + xx] = 1;
        }
      }
    }
  }
  const boxes: MotionBox[] = [];
  const stack: number[] = [];
  for (let start = 0; start < mask.length; start++) {
    if (mask[start] !== 1) continue;
    let x0 = w;
    let y0 = h;
    let x1 = 0;
    let y1 = 0;
    let area = 0;
    stack.push(start);
    mask[start] = 2;
    while (stack.length) {
      const i = stack.pop()!;
      const x = i % w;
      const y = (i - x) / w;
      area++;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          const k = yy * w + xx;
          if (mask[k] === 1) {
            mask[k] = 2;
            stack.push(k);
          }
        }
      }
    }
    if (area < minArea || area > maxArea) continue;
    // vehicles are compact: drop long thin regions (lane markings, kerbs, shadows of poles)
    const bw = x1 - x0 + 1;
    const bh = y1 - y0 + 1;
    if (Math.max(bw, bh) / Math.min(bw, bh) >= 3.2 || area / (bw * bh) <= 0.35) continue;
    boxes.push({ x0: x0 / w, y0: y0 / h, x1: (x1 + 1) / w, y1: (y1 + 1) / h, area });
  }
  if (boxes.length > maxBoxes) return { boxes: [], coverage }; // the picture shook: edges everywhere, not vehicles
  return { boxes, coverage };
}
