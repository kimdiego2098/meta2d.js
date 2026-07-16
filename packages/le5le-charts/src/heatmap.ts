import { defaultChartColors, finiteNumber } from './chartData';
import { leChartPen } from './common';

export function heatmap(ctx: CanvasRenderingContext2D, pen: leChartPen) {
  if (!pen.onBeforeValue) {
    pen.onBeforeValue = beforeValue;
  }
  if (pen.calculative.update === undefined) {
    pen.calculative.update = true;
  }

  if (pen.calculative.update) {
    const dataURL = createHeatMapImg(pen);
    if (dataURL) {
      if (!pen.calculative.img) {
        pen.calculative.img = new Image();
      }
      pen.calculative.img.src = dataURL;
    }

    pen.calculative.update = false;
  }

  if (pen.calculative.img) {
    const { x, y, width, height } = pen.calculative.worldRect;
    ctx.drawImage(pen.calculative.img, x, y, width, height);
  }
}

function beforeValue(pen: leChartPen, value: any) {
  if (value.data || value.min || value.max || value.chartsColor) {
    pen.calculative.update = true;
  }
  return value;
}

function normalizeHeatmapData(value: any): number[][] {
  const rows = Array.isArray(value) ? value : [];
  const cols = Math.max(
    2,
    ...rows.map((row: any) => (Array.isArray(row) ? row.length : 0))
  );
  const matrix = rows
    .filter((row: any) => Array.isArray(row))
    .map((row: any[]) =>
      Array.from({ length: cols }, (_item, index) => finiteNumber(row[index], 0))
    );

  return matrix.length ? matrix : [
    [0, 1],
    [1, 0],
  ];
}

function createHeatMapImg(pen: leChartPen) {
  const { width: w, height: h } = pen.calculative.worldRect;
  const data = normalizeHeatmapData(pen.data);
  const rows = data.length;
  const cols = data[0].length;
  const tempCanvas = document.createElement('canvas');
  const canvasWidth = Math.max(1, Math.round(w));
  const canvasHeight = Math.max(1, Math.round(h));
  tempCanvas.style.width = `${canvasWidth}px`;
  tempCanvas.style.height = `${canvasHeight}px`;
  tempCanvas.width = canvasWidth;
  tempCanvas.height = canvasHeight;
  const width = tempCanvas.width;
  const height = tempCanvas.height;
  const tempCtx = tempCanvas.getContext('2d');
  if (!tempCtx) {
    return;
  }

  const scaleX = cols > 1 ? (cols - 1) / width : 0;
  const scaleY = rows > 1 ? (rows - 1) / height : 0;
  let min = finiteNumber(pen.min, 0);
  let max = finiteNumber(pen.max, 100);
  if (max === min) {
    max = min + 1;
  }
  pen.min = min;
  pen.max = max;
  const imageData = tempCtx.createImageData(width, height);
  const pixels = imageData.data;

  const paddedGrid = padData(data, rows, cols);
  const colorFunc = buildColorMap(min, max, pen.chartsColor);

  for (let py = 0; py < height; py++) {
    const gy = py * scaleY;
    for (let px = 0; px < width; px++) {
      const gx = px * scaleX;
      const temp = bicubicInterpolate(pen, paddedGrid, gx, gy);
      const { r, g, b } = colorFunc(temp);
      const idx = (py * width + px) * 4;
      pixels[idx] = r;
      pixels[idx + 1] = g;
      pixels[idx + 2] = b;
      pixels[idx + 3] = 255;
    }
  }
  tempCtx.putImageData(imageData, 0, 0);
  return tempCanvas.toDataURL();
}

function padData(data: any, r: number, c: number) {
  const padSize = 2;
  const newRows = r + 2 * padSize;
  const newCols = c + 2 * padSize;
  const padded = Array(newRows)
    .fill(null)
    .map(() => Array(newCols).fill(0));
  for (let i = 0; i < r; i++) {
    for (let j = 0; j < c; j++) {
      padded[i + padSize][j + padSize] = finiteNumber(data[i][j], 0);
    }
  }
  for (let i = 0; i < padSize; i++) {
    for (let j = 0; j < newCols; j++) {
      padded[i][j] = padded[padSize + (padSize - i - 1)][j];
    }
  }
  for (let i = 0; i < padSize; i++) {
    const destRow = newRows - padSize + i;
    const srcRow = newRows - padSize - 1 - i;
    for (let j = 0; j < newCols; j++) {
      padded[destRow][j] = padded[srcRow][j];
    }
  }
  for (let j = 0; j < padSize; j++) {
    for (let i = 0; i < newRows; i++) {
      padded[i][j] = padded[i][padSize + (padSize - j - 1)];
    }
  }
  for (let j = 0; j < padSize; j++) {
    const destCol = newCols - padSize + j;
    const srcCol = newCols - padSize - 1 - j;
    for (let i = 0; i < newRows; i++) {
      padded[i][destCol] = padded[i][srcCol];
    }
  }
  return padded;
}

function bicubicInterpolate(
  pen: leChartPen,
  paddedGrid: any,
  fx: number,
  fy: number,
) {
  const padOffset = 2;
  const px = fx + padOffset;
  const py = fy + padOffset;
  const ix = Math.floor(px);
  const iy = Math.floor(py);
  const dx = px - ix;
  const dy = py - iy;
  let result = 0;
  for (let m = -1; m <= 2; m++) {
    const wx = cubicWeight(m - dx);
    for (let n = -1; n <= 2; n++) {
      const wy = cubicWeight(n - dy);
      const val = paddedGrid[iy + n][ix + m];
      result += val * wx * wy;
    }
  }
  return Math.min(pen.max, Math.max(pen.min, result));
}

function cubicWeight(x, a = -0.5) {
  x = Math.abs(x);
  if (x <= 1) return (a + 2) * x * x * x - (a + 3) * x * x + 1;
  if (x < 2) return a * x * x * x - 5 * a * x * x + 8 * a * x - 4 * a;
  return 0;
}

function buildColorMap(minT: number, maxT: number, colorArray: string[]) {
  const colors =
    Array.isArray(colorArray) && colorArray.length >= 2
      ? colorArray
      : defaultChartColors;
  const stops: any[] = [];
  for (let i = 0; i < colors.length; i++) {
    const pos = i / (colors.length - 1);
    const rgb = colorToRgb(colors[i]);
    stops.push({ pos, rgb });
  }
  return function (temp: number) {
    let t = (temp - minT) / (maxT - minT);
    t = Math.min(1, Math.max(0, t));
    let i = 0;
    for (; i < stops.length - 1; i++) {
      if (t <= stops[i + 1].pos) break;
    }
    const left = stops[i];
    const right = stops[Math.min(i + 1, stops.length - 1)];
    if (t <= left.pos) return left.rgb;
    if (t >= right.pos) return right.rgb;
    const ratio = (t - left.pos) / (right.pos - left.pos);
    const r = Math.round(left.rgb.r + (right.rgb.r - left.rgb.r) * ratio);
    const g = Math.round(left.rgb.g + (right.rgb.g - left.rgb.g) * ratio);
    const b = Math.round(left.rgb.b + (right.rgb.b - left.rgb.b) * ratio);
    return { r, g, b };
  };
}

function colorToRgb(colorStr: string) {
  const tempElem = document.createElement('div');
  tempElem.style.color = colorStr;
  tempElem.style.display = 'none';
  document.body.appendChild(tempElem);
  const computed = window.getComputedStyle(tempElem).color;
  document.body.removeChild(tempElem);
  const match = computed.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  if (!match) {
    return { r: 24, g: 144, b: 255 };
  }
  return {
    r: parseInt(match[1]),
    g: parseInt(match[2]),
    b: parseInt(match[3]),
  };
}
