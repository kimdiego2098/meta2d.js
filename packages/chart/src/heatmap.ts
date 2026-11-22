import type { Pen } from '@meta2d/core';
import { ChartPen, getColors, getFiniteNumericValue } from './common';

interface HeatmapCache {
  width: number;
  height: number;
  /** 保存规范化输入用于精确比较，原位修改与缺测变化都能使位图失效。 */
  rows: number[][];
  colors: string[];
  min?: number;
  max?: number;
  smooth: boolean;
  canvas?: OffscreenCanvas;
  /** 无离屏能力时保存相同平滑像素，重绘只投影当前坐标。 */
  pixels?: ImageData;
  columnCount?: number;
}

// 按图元缓存生成结果；拖拽只改变坐标时直接复用缓存。
const heatmapCaches = new Map<string, HeatmapCache>();
// 拖入画布前的预览图元没有 id，坐标又逐帧变化，统一占用一个槽位，避免每帧新建缓存导致内存暴涨。
const NO_ID_KEY = '__heatmap_no_id__';

/** 正式热力绘制按内容复用位图，坐标变化继续走已有局部重绘。 */
export function heatmap(ctx: CanvasRenderingContext2D, pen: ChartPen) {
  const width = Math.max(1, Math.floor(pen.width) || 1);
  const height = Math.max(1, Math.floor(pen.height) || 1);
  const key = pen.id || NO_ID_KEY;
  let cache = heatmapCaches.get(key);

  if (cache && cache.width === width && cache.height === height && matchesCache(pen, cache)) {
    drawCache(ctx, pen, cache);
    return;
  }

  const rows = normalizeRows(pen.data);
  const columnCount = Math.max(0, ...rows.map((row) => row.length));
  if (!rows.length || !columnCount || !rows.some(row => row.some(Number.isFinite))) {
    heatmapCaches.delete(key);
    return;
  }
  cache = createCache(rows, pen, width, height, columnCount);
  heatmapCaches.set(key, cache);
  drawCache(ctx, pen, cache);
}

/** 图元删除时释放对应缓存，避免长期编辑造成 Worker 内存增长。 */
export function destroyHeatmap(this: unknown, pen: Pen) {
  if (pen.id) heatmapCaches.delete(pen.id);
}

/** 缓存只保存本图元生成的像素，绘制仍遵循当前变换与裁剪。 */
function drawCache(ctx: CanvasRenderingContext2D, pen: ChartPen, cache: HeatmapCache) {
  if (cache.canvas) {
    // drawImage 受变换和裁剪区约束，目标尺寸按图元真实宽高铺满，局部重绘时不会越界留痕。
    ctx.drawImage(cache.canvas, pen.x, pen.y, pen.width, pen.height);
  } else if (cache.pixels) {
    drawPixels(ctx, pen, cache.pixels);
  } else if (cache.rows && cache.columnCount) {
    // 无 OffscreenCanvas 时不能用 putImageData：它无视变换与裁剪，会画到错误位置且无法被局部重绘擦除。
    drawCells(ctx, pen, cache.rows, cache.columnCount);
  }
}

/** 一维数据作为单行，空行仍保留原始纵坐标。 */
function getRows(data: ChartPen['data']): unknown[][] {
  if (!Array.isArray(data) || !data.length) return [];
  const source = Array.isArray(data[0]) ? (data as unknown[]) : [data];
  return source.filter(Array.isArray) as unknown[][];
}

/** 缺测使用非有限标记保留位置，绝不转换成有效零采样。 */
function normalizeRows(data: ChartPen['data']): number[][] {
  return getRows(data).map((row) => row.map((value) => getFiniteNumericValue(value) ?? Number.NaN));
}

/** 配置先判定，数据只做数值比较；无需每次重绘混入完整双精度字节。 */
function matchesCache(pen: ChartPen, cache: HeatmapCache): boolean {
  if (cache.min !== (Number.isFinite(pen.min) ? pen.min : undefined) ||
    cache.max !== (Number.isFinite(pen.max) ? pen.max : undefined) || cache.smooth !== !!pen.smooth) return false;
  const colors = getColors(pen);
  if (colors.length !== cache.colors.length) return false;
  for (let i = 0; i < colors.length; i++) if (colors[i] !== cache.colors[i]) return false;
  const rows = getRows(pen.data);
  if (rows.length !== cache.rows.length) return false;
  for (let row = 0; row < rows.length; row++) {
    const values = rows[row], previous = cache.rows[row];
    if (values.length !== previous.length) return false;
    for (let column = 0; column < values.length; column++) {
      const raw = values[column];
      const value = typeof raw === 'number' ? raw : getFiniteNumericValue(raw);
      // 所有缺测都透明；有效值直接比较，不依赖可能碰撞的有限位数指纹。
      if (value !== previous[column] && (Number.isFinite(value) || Number.isFinite(previous[column]))) return false;
    }
  }
  return true;
}

/** 自动量程只统计有效单元，缺测不压低最小值。 */
function getRange(rows: number[][], pen: ChartPen): { min: number; max: number } {
  let dataMin = Infinity;
  let dataMax = -Infinity;
  for (const row of rows) {
    for (const value of row) {
      if (value < dataMin) dataMin = value;
      if (value > dataMax) dataMax = value;
    }
  }
  const min = Number.isFinite(pen.min) ? (pen.min as number) : Number.isFinite(dataMin) ? dataMin : 0;
  const max = Number.isFinite(pen.max) ? (pen.max as number) : Number.isFinite(dataMax) ? dataMax : 1;
  return { min, max };
}

/** 输入快照与像素属于同一缓存；相同内容的新引用也能复用位图。 */
function createCache(rows: number[][], pen: ChartPen, width: number, height: number, columnCount: number): HeatmapCache {
  const base = { width, height, rows, colors: getColors(pen).slice(),
    min: Number.isFinite(pen.min) ? pen.min : undefined, max: Number.isFinite(pen.max) ? pen.max : undefined, smooth: !!pen.smooth };
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(width, height);
    const canvasContext = canvas.getContext('2d');
    if (canvasContext) {
      canvasContext.putImageData(createImageData(rows, pen, width, height, columnCount), 0, 0);
      return { ...base, canvas };
    }
  }
  return pen.smooth
    ? { ...base, pixels: createImageData(rows, pen, width, height, columnCount) }
    : { ...base, rows, columnCount };
}

/** 合并同色水平像素段；矩形绘制服从宿主变换和裁剪，透明单元不触碰画布。 */
function drawPixels(ctx: CanvasRenderingContext2D, pen: ChartPen, image: ImageData) {
  const pixelWidth = pen.width / image.width;
  const pixelHeight = pen.height / image.height;
  const data = image.data;
  ctx.save();
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width;) {
      const offset = (y * image.width + x) * 4;
      if (!data[offset + 3]) { x++; continue; }
      let end = x + 1;
      while (end < image.width) {
        const next = (y * image.width + end) * 4;
        if (data[next] !== data[offset] || data[next + 1] !== data[offset + 1] || data[next + 2] !== data[offset + 2] || data[next + 3] !== data[offset + 3]) break;
        end++;
      }
      ctx.fillStyle = `rgb(${data[offset]},${data[offset + 1]},${data[offset + 2]})`;
      ctx.fillRect(pen.x + x * pixelWidth, pen.y + y * pixelHeight, (end - x) * pixelWidth, pixelHeight);
      x = end;
    }
  }
  ctx.restore();
}

/**
 * 可分离双三次插值：先沿 x 方向把每行数据插值到目标宽度，再沿 y 方向插值到目标高度。
 * 结果与逐像素 4×4 卷积一致，但计算量从 16·W·H 降到 4·(rows·W + W·H)，且权重按行/列预计算。
 */
function createImageData(rows: number[][], pen: ChartPen, width: number, height: number, columnCount: number): ImageData {
  const { min, max } = getRange(rows, pen);
  const palette = createPalette(getColors(pen).map(parseColor));
  const lastIndex = PALETTE_SIZE - 1;
  const span = max - min;
  const image = typeof ImageData !== 'undefined' ? new ImageData(width, height) : ({ width, height, data: new Uint8ClampedArray(width * height * 4) } as ImageData);
  const rowCount = rows.length;

  // 平滑仍使用可分离双三次计算；缺测邻居不参与权重，不把间隙填成零值。
  let horizontal: Float64Array | undefined;
  if (pen.smooth) {
    const xTaps = createTaps(width, columnCount);
    horizontal = new Float64Array(rowCount * width);
    for (let row = 0; row < rowCount; row++) {
      const source = rows[row];
      for (let px = 0; px < width; px++) {
        let sum = 0, weight = 0;
        for (let k = 0; k < 4; k++) {
          const tap = px * 4 + k, value = source[xTaps.indexes[tap]];
          if (!Number.isFinite(value)) continue;
          sum += value * xTaps.weights[tap];
          weight += xTaps.weights[tap];
        }
        horizontal[row * width + px] = Math.abs(weight) > Number.EPSILON ? sum / weight : Number.NaN;
      }
    }
  }

  // 缺测所属单元始终透明；离散模式直接采样，只有平滑模式分配纵向权重。
  const yTaps = horizontal ? createTaps(height, rowCount) : undefined;
  const data = image.data;
  for (let py = 0; py < height; py++) {
    const row = rows[Math.min(rowCount - 1, Math.floor(py * rowCount / height))];
    for (let px = 0; px < width; px++) {
      let value = row[Math.min(columnCount - 1, Math.floor(px * columnCount / width))];
      if (!Number.isFinite(value)) continue;
      if (horizontal && yTaps) {
        let sum = 0, weight = 0;
        for (let k = 0; k < 4; k++) {
          const tap = py * 4 + k, sample = horizontal[yTaps.indexes[tap] * width + px];
          if (!Number.isFinite(sample)) continue;
          sum += sample * yTaps.weights[tap];
          weight += yTaps.weights[tap];
        }
        if (Math.abs(weight) > Number.EPSILON) value = sum / weight;
      }
      value = Math.min(max, Math.max(min, value));
      const percent = span === 0 ? 0 : (value - min) / span;
      const color = Math.round(Math.min(1, Math.max(0, percent)) * lastIndex) * 3;
      const offset = (py * width + px) * 4;
      data[offset] = palette[color];
      data[offset + 1] = palette[color + 1];
      data[offset + 2] = palette[color + 2];
      data[offset + 3] = 255;
    }
  }
  return image;
}

/** 预计算每个目标像素对应的 4 个源索引及双三次权重。 */
function createTaps(size: number, count: number): { indexes: Int32Array; weights: Float64Array } {
  const indexes = new Int32Array(size * 4);
  const weights = new Float64Array(size * 4);
  for (let p = 0; p < size; p++) {
    const position = (p / Math.max(1, size - 1)) * (count - 1);
    const base = Math.floor(position);
    const delta = position - base;
    for (let k = 0; k < 4; k++) {
      const offset = k - 1;
      indexes[p * 4 + k] = Math.max(0, Math.min(count - 1, base + offset));
      weights[p * 4 + k] = cubic(offset - delta);
    }
  }
  return { indexes, weights };
}

/** 双三次权重保留原来的局部插值曲线。 */
function cubic(value: number, coefficient = -0.5): number {
  const absolute = Math.abs(value);
  if (absolute <= 1) return (coefficient + 2) * absolute ** 3 - (coefficient + 3) * absolute ** 2 + 1;
  if (absolute < 2) return coefficient * absolute ** 3 - 5 * coefficient * absolute ** 2 + 8 * coefficient * absolute - 4 * coefficient;
  return 0;
}

/** 无 OffscreenCanvas 环境的兜底：按单元格填充矩形，遵循当前变换与裁剪。 */
function drawCells(ctx: CanvasRenderingContext2D, pen: ChartPen, rows: number[][], columnCount: number) {
  const { min, max } = getRange(rows, pen);
  const colors = getColors(pen).map(parseColor);
  const cellWidth = pen.width / columnCount;
  const cellHeight = pen.height / rows.length;
  ctx.save();
  rows.forEach((row, rowIndex) => {
    for (let col = 0; col < columnCount; col++) {
      const value = row[col];
      if (!Number.isFinite(value)) continue;
      const [r, g, b] = interpolatePalette(colors, max === min ? 0 : (value - min) / (max - min));
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      // 不向邻格扩张，缺测透明区和图元边界必须保持准确。
      ctx.fillRect(pen.x + col * cellWidth, pen.y + rowIndex * cellHeight, cellWidth, cellHeight);
    }
  });
  ctx.restore();
}

const PALETTE_SIZE = 1024;

/** 把渐变色带预先展开成查找表，避免每个像素都分配数组做插值。 */
function createPalette(colors: Array<[number, number, number]>): Uint8ClampedArray {
  const palette = new Uint8ClampedArray(PALETTE_SIZE * 3);
  for (let i = 0; i < PALETTE_SIZE; i++) {
    const color = interpolatePalette(colors, i / (PALETTE_SIZE - 1));
    palette[i * 3] = color[0];
    palette[i * 3 + 1] = color[1];
    palette[i * 3 + 2] = color[2];
  }
  return palette;
}

function parseColor(color: string): [number, number, number] {
  const value = String(color || '').trim().replace('#', '');
  if (/^[0-9a-f]{3}$/i.test(value)) return value.split('').map((part) => Number.parseInt(part + part, 16)) as [number, number, number];
  if (/^[0-9a-f]{6}$/i.test(value)) return [Number.parseInt(value.slice(0, 2), 16), Number.parseInt(value.slice(2, 4), 16), Number.parseInt(value.slice(4), 16)];
  return [128, 128, 128];
}

function interpolatePalette(colors: Array<[number, number, number]>, percent: number): [number, number, number] {
  const safe = colors.length ? colors : [[24, 144, 255] as [number, number, number]];
  const position = Math.min(1, Math.max(0, percent)) * (safe.length - 1);
  const index = Math.max(0, Math.min(safe.length - 2, Math.floor(position)));
  const ratio = position - index;
  const left = safe[index]; const right = safe[index + 1] || left;
  return [0, 1, 2].map((key) => Math.round(left[key] + (right[key] - left[key]) * ratio)) as [number, number, number];
}
