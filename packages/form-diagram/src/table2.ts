import { formPen, cellData, Pos, ReplaceMode } from './common';
import { Point } from '@meta2d/core/src/point';
import { Rect } from '@meta2d/core/src/rect';
import { calcRightBottom, calcTextLines, deepClone, makeSafeFn } from '@meta2d/core';

const defaultTableData = [
  ['名称', '数值', '状态'],
  ['设备 A', '--', '正常'],
  ['设备 B', '--', '待机'],
];

/** 结构化列定义在绘制前同步表头、列宽和对齐，二维 data 只保存单元格。 */
function applyStructuredColumns(pen: formPen, rows: any[][]) {
  if (!Array.isArray(pen.columns) || !pen.columns.length) {
    return rows;
  }
  const columns = pen.columns.slice(0, 64).map((column, index) => ({
    id: String(column?.id || `column-${index + 1}`),
    title: String(column?.title || '').slice(0, 128),
    width: Math.min(1000, Math.max(40, Math.round(Number(column?.width) || Number(pen.colWidth) || 120))),
    align: ['left', 'center', 'right'].includes(String(column?.align)) ? column.align : 'left' as const,
  }));
  const columnCount = columns.length;
  const normalizedRows = rows.map((row) =>
    Array.from({ length: columnCount }, (_item, index) => (row[index] == null ? '' : row[index]))
  );
  if (pen.hasHeader !== false) {
    if (!normalizedRows.length) {
      normalizedRows.push(columns.map((column) => column.title));
    } else {
      normalizedRows[0] = columns.map((column) => column.title);
    }
  }
  const nonColumnStyles = (pen.styles || []).filter((style) => style.col === undefined || style.row !== undefined);
  pen.styles = [
    ...nonColumnStyles,
    ...columns.map((column, index) => ({ col: index, width: column.width, textAlign: column.align })),
  ];
  return normalizedRows;
}

function ensureTableData(pen: formPen) {
  // 未显式配置表头时使用默认数据首行，分页、裁切和绘制由此共享同一语义。
  if (pen.hasHeader === undefined) {
    pen.hasHeader = true;
  }
  const source = Array.isArray(pen.data) && pen.data.length ? pen.data : defaultTableData;
  const rows = applyStructuredColumns(pen, source.map((row: any) => (Array.isArray(row) ? row : [row])));
  const colCount = Math.max(1, ...rows.map((row: any[]) => row.length));
  pen.data = rows.map((row: any[]) =>
    Array.from({ length: colCount }, (_item, index) => (row[index] == null ? '' : row[index]))
  );
  pen.rowHeight ||= 40;
  pen.colWidth ||= 150;
}

/** 分页表按页码计算稳定滚动偏移，表头固定且页码不会越过当前数据范围。 */
function syncPaginationOffset(pen: formPen) {
  const paginationPen = pen as formPen & { pagination?: boolean; page?: number };
  if (!paginationPen.pagination || !paginationPen.maxNum) {
    return;
  }
  const headerRows = paginationPen.hasHeader === false ? 0 : 1;
  const bodyPageSize = Math.max(1, paginationPen.maxNum - headerRows);
  const bodyRowCount = Math.max(0, paginationPen.data.length - headerRows);
  const pageCount = Math.max(1, Math.ceil(bodyRowCount / bodyPageSize));
  const page = Math.max(1, Math.min(pageCount, Math.round(Number(paginationPen.page) || 1)));
  paginationPen.page = page;
  paginationPen.offsetY = Math.min(
    Number(paginationPen.calculative.maxOffsetY || 0),
    (page - 1) * bodyPageSize * Number(paginationPen.rowHeight || 40)
  );
}

/** 分页脚高度使用画布缩放后的固定像素，避免页码变化挤压可见数据行。 */
function paginationFooterHeight(pen: formPen) {
  return (pen.pagination ? 32 : 0) * Number(pen.calculative.canvas.store.data.scale || 1);
}

/** 计算分页按钮和页码的稳定命中区域，绘制与交互必须共享同一几何。 */
function paginationLayout(pen: formPen) {
  const { x, y, width, height } = pen.calculative.worldRect;
  const scale = Number(pen.calculative.canvas.store.data.scale || 1);
  const footerHeight = Math.min(paginationFooterHeight(pen), height);
  const buttonSize = Math.min(22 * scale, Math.max(16, footerHeight - 8 * scale));
  const gap = 6 * scale;
  const centerX = x + width / 2;
  const buttonY = y + height - footerHeight + (footerHeight - buttonSize) / 2;
  const pageLabelWidth = 52 * scale;
  return {
    footerHeight,
    bodyBottom: y + height - footerHeight,
    previous: { x: centerX - pageLabelWidth / 2 - gap - buttonSize, y: buttonY, width: buttonSize, height: buttonSize },
    next: { x: centerX + pageLabelWidth / 2 + gap, y: buttonY, width: buttonSize, height: buttonSize },
    label: { x: centerX - pageLabelWidth / 2, y: buttonY, width: pageLabelWidth, height: buttonSize },
  };
}

/** 返回分页表当前页、总页数和每页正文行数，所有入口使用相同的表头语义。 */
function paginationState(pen: formPen) {
  const headerRows = pen.hasHeader === false ? 0 : 1;
  const pageSize = Math.max(1, Number(pen.maxNum || 1) - headerRows);
  const bodyRows = Math.max(0, Number(pen.data?.length || 0) - headerRows);
  const pageCount = Math.max(1, Math.ceil(bodyRows / pageSize));
  const page = Math.max(1, Math.min(pageCount, Math.round(Number(pen.page) || 1)));
  return { page, pageCount, pageSize };
}

/** 操作表按钮经过有界规范化后才参与绘制和命中，空编号不会形成运行入口。 */
type ActionTableButton = { label: string; value: string; disabled: boolean };

/** 从图元读取最多八个有效按钮，并按稳定编号去重。 */
function actionTableButtonsForPen(pen: formPen): ActionTableButton[] {
  if (!Array.isArray(pen.actionButtons)) return [];
  const seen = new Set<string>();
  const buttons: ActionTableButton[] = [];
  for (const source of pen.actionButtons.slice(0, 8)) {
    const value = String(source?.value || '').trim();
    if (!value || seen.has(value)) continue;
    seen.add(value);
    buttons.push({ label: String(source?.label || value).slice(0, 64), value, disabled: source?.disabled === true });
  }
  return buttons;
}

/** 操作列在单元格内等分按钮区域，绘制和命中共用同一组矩形。 */
function actionTableButtonLayout(pen: formPen, row: number, col: number, buttons: ActionTableButton[]) {
  const rect = getCellRect(pen, row, col);
  const scale = Number(pen.calculative.canvas.store.data.scale || 1);
  const inset = Math.min(4 * scale, rect.width / 8, rect.height / 8);
  const gap = Math.min(4 * scale, rect.width / Math.max(8, buttons.length * 4));
  const width = Math.max(0, (rect.width - inset * 2 - gap * Math.max(0, buttons.length - 1)) / Math.max(1, buttons.length));
  return buttons.map((button, index) => ({
    button,
    rect: { x: rect.x + inset + index * (width + gap), y: rect.y + inset, width, height: Math.max(0, rect.height - inset * 2) }
  }));
}

/** 解析运行点击对应的正文行和按钮，表头、分页脚、禁用项及加载项都不可命中。 */
export function resolveActionTableHit(pen: formPen, point: Point) {
  const buttons = actionTableButtonsForPen(pen);
  if (!buttons.length || point.y > paginationLayout(pen).bodyBottom || pen.calculative.actionTableRuntime?.loading) return;
  const cell = getCellIndex(pen, point);
  const headerRows = pen.hasHeader === false ? 0 : 1;
  const actionColumn = Math.max(0, Number(pen.colPos?.length || 1) - 1);
  if (cell.row < headerRows || cell.row >= Number(pen.data?.length || 0) || cell.col !== actionColumn) return;
  const target = actionTableButtonLayout(pen, cell.row, cell.col, buttons)
    .find((item) => pointInRect(point, item.rect));
  if (!target || target.button.disabled) return;
  const sourceRow = Array.isArray(pen.data[cell.row]) ? pen.data[cell.row] : [pen.data[cell.row]];
  return {
    rowIndex: cell.row - headerRows + 1,
    rowData: [...sourceRow],
    buttonId: target.button.value
  };
}

/** 操作列绘制真实按钮，当前在途行只让对应按钮显示加载占位。 */
function drawActionTableButtons(ctx: CanvasRenderingContext2D, pen: formPen, row: number, col: number, buttons: ActionTableButton[]) {
  const headerRows = pen.hasHeader === false ? 0 : 1;
  const rowIndex = row - headerRows + 1;
  const runtime = pen.calculative.actionTableRuntime;
  for (const item of actionTableButtonLayout(pen, row, col, buttons)) {
    const loading = runtime?.loading === true && runtime.rowIndex === rowIndex && runtime.buttonId === item.button.value;
    ctx.save();
    ctx.globalAlpha = item.button.disabled ? 0.38 : loading ? 0.62 : 1;
    ctx.strokeStyle = pen.activeColor || pen.color || '#424B61';
    ctx.fillStyle = pen.activeBackground || pen.background || '#ffffff';
    ctx.fillRect(item.rect.x, item.rect.y, item.rect.width, item.rect.height);
    ctx.strokeRect(item.rect.x, item.rect.y, item.rect.width, item.rect.height);
    ctx.fillStyle = pen.activeTextColor || pen.textColor || pen.color || '#424B61';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `${Math.max(10, 12 * Number(pen.calculative.canvas.store.data.scale || 1))}px ${pen.calculative.fontFamily}`;
    ctx.fillText(loading ? '...' : item.button.label, item.rect.x + item.rect.width / 2, item.rect.y + item.rect.height / 2, Math.max(0, item.rect.width - 6));
    ctx.restore();
  }
}

/** 在表格底部绘制真实分页器，禁用态同时使用透明度和不可命中状态表达。 */
function drawPagination(ctx: CanvasRenderingContext2D, pen: formPen) {
  if (!pen.pagination) return;
  const layout = paginationLayout(pen);
  const state = paginationState(pen);
  ctx.save();
  ctx.beginPath();
  ctx.rect(pen.calculative.worldRect.x, layout.bodyBottom, pen.calculative.worldRect.width, layout.footerHeight);
  ctx.fillStyle = pen.background || '#ffffff';
  ctx.fill();
  ctx.strokeStyle = pen.borderColor || pen.color || '#424B61';
  ctx.moveTo(pen.calculative.worldRect.x, layout.bodyBottom);
  ctx.lineTo(pen.calculative.worldRect.ex, layout.bodyBottom);
  ctx.stroke();
  ctx.font = `${Math.max(11, 12 * Number(pen.calculative.canvas.store.data.scale || 1))}px ${pen.calculative.fontFamily}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = pen.textColor || pen.color || '#424B61';
  ctx.fillText(`${state.page} / ${state.pageCount}`, layout.label.x + layout.label.width / 2, layout.label.y + layout.label.height / 2);
  for (const [direction, rect] of [['previous', layout.previous], ['next', layout.next]] as const) {
    const disabled = direction === 'previous' ? state.page <= 1 : state.page >= state.pageCount;
    ctx.globalAlpha = disabled ? 0.35 : 1;
    ctx.strokeRect(rect.x, rect.y, rect.width, rect.height);
    ctx.fillText(direction === 'previous' ? '<' : '>', rect.x + rect.width / 2, rect.y + rect.height / 2);
  }
  ctx.restore();
}

export function table2(ctx: CanvasRenderingContext2D, pen: formPen) {
  ensureTableData(pen);
  if (!pen.onAdd) {
    pen.onAdd = onAdd;
    if (!pen.rowPos || !pen.colPos || pen.calculative.maxOffsetY === undefined) {
      pen.onAdd(pen);
    }
    pen.onMouseMove = onMouseMove;
    pen.onMouseLeave = onMouseLeave;
    pen.onMouseDown = onMouseDown;
    pen.onShowInput = onShowInput;
    pen.onInput = onInput;
    pen.onValue = onValue;
    pen.onBeforeValue = beforeValue;
    pen.onMouseEnter = onMouseEnter;
    pen.onWheel = onWheel;
    pen.onDestroy = onDestroy;
  }
  syncPaginationOffset(pen);
  if(pen.data.length !== pen.rowPos?.length){
    pen.initWorldRect = null;
    pen.calculative.isUpdateData = true;
    pen.onValue(pen);
  }
  if(pen.data[0].length !== pen.colPos?.length){
    pen.initWorldRect = null;
    pen.calculative.isUpdateData = true;
    pen.onValue(pen);
  }

  const store = pen.calculative.canvas.store;
  const data = pen.calculative.canvas.store.data;
  const options = pen.calculative.canvas.store.options;

  pen.color = pen.color || store.styles.color;
  pen.textColor =
    pen.textColor || pen.color || store.styles.textColor;
  pen.activeColor = pen.activeColor || store.styles.activeColor;
  pen.hoverColor = pen.hoverColor || store.styles.hoverColor;
  pen.activeBackground = pen.activeBackground || store.styles.activeBackground;
  pen.hoverBackground = pen.hoverBackground || store.styles.hoverBackground;
  // 画网格线
  drawGridLine(ctx, pen);

  // 画单元格
  drawCell(ctx, pen);

  // 分页器使用独立页脚，不覆盖最后一行数据。
  drawPagination(ctx, pen);

  // 画title
  drawNote(ctx, pen);
  pen.isFirstTime = false;
}

function drawNote(ctx: CanvasRenderingContext2D, pen: any) {
  if (!pen.calculative.hover) {
    return;
  }
  if (!pen.calculative.hoverCell) {
    return;
  }
  if (pen.calculative.isInput) {
    return;
  }
  if (!pen.calculative.isHover) {
    return;
  }
  let rect = pen.calculative.worldRect;
  let mousePos = pen.calculative.canvas.mousePos;
  if (
    !(
      mousePos.x > rect.x &&
      mousePos.x < rect.x + rect.width &&
      mousePos.y > rect.y &&
      mousePos.y < rect.y + rect.height
    )
  ) {
    pen.calculative.hover = false;
    pen.calculative.isHover = false;
    pen.calculative.hoverCell = undefined;
    return;
  }

  const { row, col } = pen.calculative.hoverCell;
  const { x, y } = pen.calculative.canvas.mousePos;
  if (!pen.data[row]) {
    return;
  }
  let text = pen.data[row][col];
  if (typeof text === 'object' || !text) {
    return;
  }
  ctx.save();
  ctx.beginPath();
  ctx.textAlign = 'start';
  ctx.textBaseline = 'middle';
  ctx.font = ctx.font =
    (pen.calculative.fontStyle || '') +
    ' normal ' +
    (pen.calculative.fontWeight || '') +
    ' ' +
    (pen.calculative.fontSize || 12) +
    'px ' +
    pen.calculative.fontFamily;

  const noteWidth = ctx.measureText(text).width;
  ctx.beginPath();
  ctx.fillStyle = '#fff';
  ctx.strokeStyle = '#000';
  ctx.moveTo(x, y);
  ctx.rect(x - 10, y, noteWidth + 20, 20);
  ctx.fill();
  ctx.stroke();

  ctx.beginPath();
  ctx.fillStyle = '#000';
  ctx.fillText(text, x, y + 10);
  ctx.restore();
}

function initRect(pen: formPen) {
  const colPos = [];
  const rowPos = [];
  const colStyle = {};
  // 已有图元尺寸代表组态边界，数据刷新时只重算单元格布局，不允许内容行数改写边界。
  const configuredWidth = Number(pen.width);
  const configuredHeight = Number(pen.height);

  if (!pen.rowHeight) {
    pen.rowHeight = 40;
  }
  if (!pen.colWidth) {
    pen.colWidth = 150;
  }
  let width = 0;
  //获取所有col width
  const _col =
    pen.styles &&
    pen.styles.filter((item) => {
      return item.col !== undefined && item.row === undefined && item.width;
    });
  let _colWidthMap = {};
  _col &&
    _col.forEach((_c) => {
      _colWidthMap[_c.col] = _c.width;
    });
  for (let i = 0; i < pen.data[0].length; i++) {
    width +=
      (_colWidthMap[i] || pen.colWidth) *
      pen.calculative.canvas.store.data.scale;
    colPos.push(width);

    let style =
      pen.styles &&
      pen.styles.filter((item) => {
        return item.col === i && item.row === undefined;
      });
    if (style) {
      colStyle[i] = style[0];
    }
  }

  let height = 0;

  //获取所有row height
  const _row =
    pen.styles &&
    pen.styles.filter((item) => {
      return item.col === undefined && item.row !== undefined && item.height;
    });
  let _rowHeightMap = {};
  _row &&
    _row.forEach((_r) => {
      _rowHeightMap[_r.row] = _r.height;
    });
  // 显示表头
  let finalHight = height;
  for (let j = 0; j < pen.data.length; j++) {
    height +=
      (_rowHeightMap[j] || pen.rowHeight) *
      pen.calculative.canvas.store.data.scale;
    rowPos.push(height);
    if (j < pen.maxNum) {
      finalHight = height;
    }
  }
  pen.calculative.maxOffsetY =
  (height - finalHight) / pen.calculative.canvas.store.data.scale;
  if(pen.initWorldRect){
    return;
  }
  pen.colPos = colPos;
  pen.rowPos = rowPos;
  pen.colStyle = colStyle;
  pen.initScale = pen.calculative.canvas.store.data.scale;
  pen.tableWidth = width;
  pen.tableHeight = (finalHight || height) + paginationFooterHeight(pen);

  let h = pen.tableHeight;
  let w = width;
  if (Number.isFinite(configuredWidth) && configuredWidth > 0) {
    w = configuredWidth;
  }
  if (Number.isFinite(configuredHeight) && configuredHeight > 0) {
    h = configuredHeight;
  }
  let _h = h;
  /** 仅在表格没有有效组态边界时才使用内容计算尺寸，已有报表边界必须保持不变。 */
  const hasConfiguredWidth = Number.isFinite(configuredWidth) && configuredWidth > 0;
  const hasConfiguredHeight = Number.isFinite(configuredHeight) && configuredHeight > 0;
  if(pen.parentId){
    width = w/pen.calculative.canvas.parent.store.pens[pen.parentId].calculative.worldRect.width;
    _h = h/pen.calculative.canvas.parent.store.pens[pen.parentId].calculative.worldRect.height;
  }
  pen.calculative.width = pen.parentId || !hasConfiguredWidth ? width : w;
  pen.calculative.height = pen.parentId || !hasConfiguredHeight ? _h : h;
 
  if (!hasConfiguredHeight) {
    pen.height = pen.calculative.height;
  }
  if (!hasConfiguredWidth) {
    pen.width = pen.calculative.width;
  }
  let x = pen.x;
  let y = pen.y;
  if (pen.parentId) {
    let parentPen = pen.calculative.canvas.store.pens[pen.parentId];
    x =
      parentPen.calculative.worldRect.x +
      parentPen.calculative.worldRect.width * pen.x;
    y =
      parentPen.calculative.worldRect.y +
      parentPen.calculative.worldRect.height * pen.y;
  }
  pen.calculative.worldRect = {
    x,
    y,
    height:h,
    width: w,
    // center: {
    //   x: pen.x + pen.calculative.width / 2,
    //   y: pen.y + pen.calculative.height / 2,
    // },
  };
  // 已存在的 pen.width/pen.height 是设计尺寸，不能被当前缩放后的列宽和行高覆盖。
  if(!pen.initWorldRect){
    pen.initWorldRect = {
      width: pen.calculative.worldRect.width,
      height: pen.calculative.worldRect.height,
    }
  }
  calcRightBottom(pen.calculative.worldRect);
  //   }
}

function drawGridLine(ctx: CanvasRenderingContext2D, pen: formPen) {
  if (!pen.colPos) {
    return;
  }
  // const worldRect = pen.calculative.worldRect;
  const { x, y, width, height, ex, ey } = pen.calculative.worldRect;
  const bodyBottom = paginationLayout(pen).bodyBottom;
  const bodyHeight = bodyBottom - y;
  ctx.save();
  ctx.beginPath();
  ctx.strokeStyle = pen.color;

  // 绘画最外框
  // ctx.beginPath();
  // ctx.rect(worldRect.x, worldRect.y, worldRect.width, worldRect.height);
  let wr = pen.calculative.borderRadius || 0,
    hr = wr;
  if (wr < 1) {
    wr = width * wr;
    hr = height * hr;
  }
  let r = wr < hr ? wr : hr;
  if (width < 2 * r) {
    r = width / 2;
  }
  if (height < 2 * r) {
    r = height / 2;
  }
  ctx.moveTo(x + r, y);
  ctx.arcTo(ex, y, ex, ey, r);
  ctx.arcTo(ex, ey, x, ey, r);
  ctx.arcTo(x, ey, x, y, r);
  ctx.arcTo(x, y, ex, y, r);

  if (pen.background) {
    ctx.fillStyle = pen.background;
    ctx.fill();
  }
  if (pen.bordered !== false) {
    ctx.strokeStyle = pen.borderColor || pen.color || '#424B61';
    ctx.stroke();
  }
  if (pen.hLine !== false) {
    // 绘画行的线
    let last = pen.rowPos[pen.rowPos.length - 1];
    if (pen.hasHeader) {
      ctx.beginPath();
      ctx.moveTo(
        pen.calculative.worldRect.x,
        pen.calculative.worldRect.y +
          (pen.rowPos[0] * pen.calculative.worldRect.height) / pen.tableHeight
      );
      ctx.lineTo(
        pen.calculative.worldRect.ex,
        pen.calculative.worldRect.y +
          (pen.rowPos[0] * pen.calculative.worldRect.height) / pen.tableHeight
      );
      ctx.strokeStyle = pen.borderColor || pen.color || '#424B61';
      ctx.stroke();
    }
    for (const item of pen.rowPos) {
      if (item === last) {
        continue;
      }
      const y =
        (item * pen.calculative.worldRect.height) / pen.tableHeight -
        pen.offsetY * pen.calculative.canvas.store.data.scale;
      if (pen.hasHeader) {
        if (y < 0 + pen.rowPos[0] || y > bodyHeight) {
          continue;
        }
      } else {
        if (y < 0 || y > bodyHeight) {
          continue;
        }
      }

      ctx.beginPath();
      ctx.moveTo(pen.calculative.worldRect.x, pen.calculative.worldRect.y + y);
      ctx.lineTo(pen.calculative.worldRect.ex, pen.calculative.worldRect.y + y);
      ctx.strokeStyle = pen.borderColor || pen.color || '#424B61';
      ctx.stroke();
    }
  }
  if (pen.vLine !== false) {
    // 绘画列的线
    let last = pen.colPos[pen.colPos.length - 1];
    pen.colPos.forEach((item: number, i: number) => {
      if (item === last) {
        return;
      }
      const x = (item * pen.calculative.worldRect.width) / pen.tableWidth;
      ctx.beginPath();
      ctx.moveTo(pen.calculative.worldRect.x + x, pen.calculative.worldRect.y);
      ctx.lineTo(pen.calculative.worldRect.x + x, bodyBottom);
      ctx.strokeStyle = pen.borderColor || pen.color || '#424B61';
      ctx.stroke();
    });
  }

  ctx.restore();
}

function drawCell(ctx: CanvasRenderingContext2D, pen: formPen) {
  if (!pen.colPos) {
    return;
  }
  const actionButtons = actionTableButtonsForPen(pen);
  const actionColumn = pen.colPos.length - 1;
  const headerRows = pen.hasHeader === false ? 0 : 1;

  if (!pen.calculative.texts) {
    pen.calculative.texts = [];
  }

  const textScale = 1;
  // 无表头表格也必须把正文裁剪在分页页脚上方，并与有表头分支共用一次 save/restore 配对。
  let bodyClipSaved = false;
  if (!pen.hasHeader) {
    const { x, y, width, height } = pen.calculative.worldRect;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x - 1, y - 1, width + 2, Math.max(0, height - paginationFooterHeight(pen)) + 2);
    ctx.clip();
    bodyClipSaved = true;
  }

  for (let i = 0; i < pen.rowPos.length; i++) {
    if (pen.hasHeader && i === 1) {
      ctx.save();
      ctx.beginPath();
      const { x, y, width, height } = pen.calculative.worldRect;
      ctx.fillStyle = '#fff0';
      ctx.rect(
        x-1,
        y +
          (pen.rowPos[0] * pen.calculative.worldRect.height) / pen.tableHeight-1,
        width+2,
          Math.max(0, height - paginationFooterHeight(pen)) -
          (pen.rowPos[0] * pen.calculative.worldRect.height) / pen.tableHeight+2
      );
      ctx.fill();
      ctx.clip();
      bodyClipSaved = true;
    }
    let { style: rowStyle } = getRow(pen, i);
    for (let j = 0; j < pen.colPos.length; j++) {
      let { value: cell, style: cellStyle } = getCell(pen, i, j);
      let isSuccess = true;
      //样式条件成立
      if(Array.isArray(cellStyle) && cellStyle.length > 0){
        let successIdx = 0;
        cellStyle.forEach((item: any, idx: number) => {
          if(item.wheres){
            let success = item.wheres.every((where: any) => {
              let fn = makeSafeFn(
                pen.calculative?.canvas?.store?.options,
                'attr',
                `return attr ${where.comparison} ${where.value}`
              );
              const result = fn(cell);
              fn = null;
              return result;
            });
            if(success){
              successIdx = idx;
            }
          }
        });
        cellStyle = cellStyle[successIdx];
      }else{
        if (
          (cellStyle as any).wheres &&
          Array.isArray((cellStyle as any).wheres)
        ) {
          isSuccess = false;
          isSuccess = (cellStyle as any).wheres.every(function (where: any) {
            let fn = makeSafeFn(
              pen.calculative?.canvas?.store?.options,
              'attr',
              `return attr ${where.comparison} ${where.value}`
            );
            const result = fn(cell);
            fn = null;
            return result;
          });
        }
      }
      let color = pen.color;
      let textColor = pen.textColor || pen.color;
      let background = null;
      let fontSize = null;
      let fontWeight = null;
      let fontStyle = null;
      if (isSuccess) {
        color =
          (cellStyle as any).color || (rowStyle as any).color || pen.color;
        textColor =
          (cellStyle as any).textColor ||
          (rowStyle as any).textColor ||
          pen.textColor;
        background =
          (cellStyle as any).background || (rowStyle as any).background;
        fontSize =
          ((cellStyle as any).fontSize || (rowStyle as any).fontSize || 0) *
          pen.calculative.canvas.store.data.scale;
        fontWeight =
          (cellStyle as any).fontWeight || (rowStyle as any).fontWeight;
        fontStyle = (cellStyle as any).fontStyle || (rowStyle as any).fontStyle;
      }
      let activeColor: any;
      if (pen.stripe) {
        if (pen.hasHeader !== false) {
          if (i % 2 === 1) {
            background = background || pen.stripeColor || '#407FFF1F';
          }
        } else {
          if (i % 2 === 0) {
            background = background || pen.stripeColor || '#407FFF1F';
          }
        }
      }
      // 选中
      if (
        pen.calculative.active &&
        pen.calculative.activeCell?.row === i &&
        pen.calculative.activeCell?.col === j
      ) {
        color = pen.activeColor;
        background = pen.activeBackground;
        activeColor = color;
        textColor = pen.activeTextColor || pen.activeColor;
      }
      // hover
      if (
        pen.calculative.hover &&
        pen.calculative.hoverCell?.row === i &&
        pen.calculative.hoverCell?.col === j
      ) {
        color = pen.hoverColor;
        background = pen.hoverBackground;
        textColor = pen.hoverTextColor || pen.hoverColor;
        activeColor = color;
      }

      const rect = getCellRect(pen, i, j);
      if (
        rect.y + rect.height < pen.calculative.worldRect.y ||
        rect.y > paginationLayout(pen).bodyBottom
      ) {
        continue;
      }
      // 有背景
      if (background) {
        ctx.save();
        ctx.beginPath();
        ctx.fillStyle = background;
        ctx.fillRect(
          rect.x,
          rect.y,
          rect.width + 0.25 * pen.calculative.canvas.store.data.scale,
          rect.height
        );
        ctx.restore();
      }

      // 选中或hover
      if (activeColor) {
        ctx.save();
        ctx.beginPath();
        ctx.strokeStyle = activeColor;
        ctx.strokeRect(rect.x, rect.y, rect.width, rect.height);
        ctx.restore();
      }

      if (actionButtons.length && i >= headerRows && j === actionColumn) {
        drawActionTableButtons(ctx, pen, i, j, actionButtons);
        continue;
      }

      // 绘画文本
      pen.calculative.worldTextRect = rect;

      let rowText = pen.calculative.texts[i];
      if (!pen.calculative.texts[i]) {
        rowText = [];
        pen.calculative.texts.push(rowText);
      }

      if (rowText[j] == null) {
        if (typeof cell === 'object') {
          // TODO 配置 {} 代表添加节点 考虑是否有表头
          const _colPen =
            pen.styles &&
            pen.styles.filter((item) => {
              return item.col === j && item.row === undefined && item.pens;
            });
          if (_colPen.length > 0) {
            rowText[j] = '';
            if (pen.isFirstTime) {
              if (pen.maxNum) {
                if (pen.hasHeader && i >= pen.maxNum) {
                  cell.visible = false;
                }
              }
              let childrenPen = JSON.parse(JSON.stringify(_colPen[0].pens));
              childrenPen.forEach((item: formPen) => {
                Object.assign(item, { row: i, col: j }, cell);
                item.activeBackground = item.background;
                item.hoverBackground = item.background;
                item.activeColor = item.color;
                item.hoverColor = item.color;
                item.activeTextColor = item.textColor;
                item.hoverTextColor = item.textColor;
                item.height *= pen.calculative.canvas.store.data.scale;
                item.width *= pen.calculative.canvas.store.data.scale;
              });
              calcChildrenRect(pen, rect, childrenPen);
              pen.calculative.canvas.parent.pushChildren(pen, childrenPen);
            }
            continue;
          }
        } else if (cell === undefined) {
          rowText[j] = '';
        } else {
          rowText[j] = cell.text || cell + '';
        }

        if (!rowText[j]) {
          continue;
        }
        // 计算换行和省略号
        rowText[j] = calcTextLines(pen, rowText[j]);
      }

      if (!rowText[j]) {
        continue;
      }

      ctx.save();
      ctx.beginPath();
      ctx.fillStyle = textColor;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font =
        (fontStyle || pen.calculative.fontStyle || '') +
        ' normal ' +
        (fontWeight || pen.calculative.fontWeight || '') +
        ' ' +
        (fontSize || pen.calculative.fontSize || 12) * textScale +
        'px ' +
        pen.calculative.fontFamily;
      let textAlign = pen.colStyle && pen.colStyle[j]?.textAlign;
      if (textAlign) {
        ctx.textAlign = textAlign;
      }
      if (rowText[j].length === 1) {
        if (textAlign === 'left') {
          ctx.fillText(rowText[j][0], rect.x, rect.y + rect.height / 2);
        } else if (textAlign === 'right') {
          ctx.fillText(
            rowText[j][0],
            rect.x + rect.width,
            rect.y + rect.height / 2
          );
        } else {
          ctx.fillText(
            rowText[j][0],
            rect.x + rect.width / 2,
            rect.y + rect.height / 2
          );
        }
      } else {
        const y = 0.55;
        const lineHeight =
          (fontSize || pen.calculative.fontSize) *
          pen.calculative.lineHeight *
          textScale;

        const h = rowText[j].length * lineHeight;
        let top = (rect.height - h) / 2;
        if (textAlign === 'left') {
          rowText[j].forEach((text, i) => {
            ctx.fillText(text, rect.x, rect.y + top + (i + y) * lineHeight);
          });
        } else if (textAlign === 'right') {
          rowText[j].forEach((text, i) => {
            ctx.fillText(
              text,
              rect.x + rect.width,
              rect.y + top + (i + y) * lineHeight
            );
          });
        } else {
          rowText[j].forEach((text, i) => {
            ctx.fillText(
              text,
              rect.x + rect.width / 2,
              rect.y + top + (i + y) * lineHeight
            );
          });
        }
      }
      ctx.restore();
    }
  }
  if (bodyClipSaved) {
    ctx.restore();
  }
}

// 添加table节点回调
function onAdd(pen: formPen) {
  createInterval(pen);
  if (!pen.children?.length) {
    pen.isFirstTime = true;
  }
  if (!pen.offsetY) {
    pen.offsetY = 0;
  }
  initRect(pen);
}

function onShowInput(pen: any, e: Point) {
  // 没有活动单元格
  if (!pen.calculative.hoverCell) {
    return;
  }

  const { value: cell } = getCell(
    pen,
    pen.calculative.hoverCell.row,
    pen.calculative.hoverCell.col
  );
  // 子节点，非文本
  if (typeof cell === 'object') {
    return;
  }
  pen.calculative.isHover = false;
  pen.calculative.isInput = true;
  pen.calculative.canvas.render();
  pen.calculative.inputCell = pen.calculative.hoverCell;

  const rect = getCellRect(
    pen,
    pen.calculative.hoverCell.row,
    pen.calculative.hoverCell.col
  );
  pen.calculative.tempText = cell.text || cell + '';
  pen.calculative.canvas.showInput(pen, rect, '#ffffff');
}

//将输入的数据写入到对应的data中
function onInput(pen: formPen, text: string) {
  if (!pen.calculative.inputCell) {
    return;
  }

  setCellText(
    pen,
    pen.calculative.inputCell.row,
    pen.calculative.inputCell.col,
    text
  );
  pen.calculative.isInput = false;
  pen.calculative.isHover = true;
  pen.calculative.canvas.render();
}

function onMouseMove(pen: formPen, e: Point) {
  if (pen.timer) {
    pen.calculative.isHover = false;
    clearTimeout(pen.timer);
  }
  pen.timer = setTimeout(() => {
    pen.calculative.isHover = true;
    pen.calculative.canvas.render();
  }, 500);
  pen.calculative.hoverCell = getCellIndex(pen, e);
  pen.calculative.canvas.render();
}

function onMouseLeave(pen: formPen, e: Point) {
  if (pen.pauseOnHover !== false) {
    createInterval(pen);
  }
  pen.calculative.hoverCell = undefined;
  //   pen.calculative.activeCell = undefined;
  pen.calculative.canvas.render();
}

function onMouseDown(pen: formPen, e: Point) {
  pen.calculative.actionTableHit = undefined;
  if (turnPaginationPage(pen, e)) {
    return;
  }
  // 锁定画布只记录操作按钮命中上下文，正式动作仍由 ThingsScada 声明式运行器执行。
  if (pen.calculative.canvas.store.data.locked) {
    const hit = resolveActionTableHit(pen, e);
    if (hit) {
      pen.calculative.actionTableHit = hit;
      pen.calculative.activeCell = getCellIndex(pen, e);
      pen.calculative.canvas.render();
      return;
    }
  }
  pen.calculative.activeCell = getCellIndex(pen, e);
  pen.calculative.canvas.render();
}

/** 判断画布点是否位于分页按钮矩形内，边界也归属于按钮。 */
function pointInRect(point: Point, rect: { x: number; y: number; width: number; height: number }) {
  return point.x >= rect.x && point.x <= rect.x + rect.width && point.y >= rect.y && point.y <= rect.y + rect.height;
}

/** 运行锁定画布中的分页点击只修改运行副本页码，不创建编辑历史。 */
function turnPaginationPage(pen: formPen, point: Point) {
  if (!pen.pagination || !pen.calculative.canvas.store.data.locked) return false;
  const layout = paginationLayout(pen);
  const direction = pointInRect(point, layout.previous) ? -1 : pointInRect(point, layout.next) ? 1 : 0;
  if (!direction) return false;
  const state = paginationState(pen);
  const nextPage = Math.max(1, Math.min(state.pageCount, state.page + direction));
  if (nextPage !== state.page) {
    pen.page = nextPage;
    syncPaginationOffset(pen);
    pen.children?.forEach((id) => changeChildVisible(pen, pen.calculative.canvas.store.pens[id] as formPen));
    pen.calculative.canvas.render();
  }
  return true;
}

// 根据坐标，计算在哪个cell
function getCellIndex(pen: formPen, e: Point): Pos {
  const scaleX = pen.calculative.worldRect.width / pen.tableWidth;
  const scaleY = pen.calculative.worldRect.height / pen.tableHeight;

  const pos: Pos = { row: 0, col: 0 };

  for (let i = 0; i < pen.colPos.length; i++) {
    if (e.x > pen.calculative.worldRect.x + pen.colPos[i] * scaleX) {
      pos.col = i + 1;
    }
  }
  for (let i = 0; i < pen.rowPos.length; i++) {
    if (
      e.y >
      pen.calculative.worldRect.y +
        pen.rowPos[i] * scaleY -
        pen.offsetY * pen.calculative.canvas.store.data.scale
    ) {
      pos.row = i + 1;
    }
  }

  return pos;
}

// 根据index获取cell
function getCell(pen: formPen, rowIndex: number, colIndex: number) {
  if (!pen.data || !Array.isArray(pen.data)) {
    return;
  }

  const row = pen.data[rowIndex];
  //TODO 没有获取单独设置 某行 某列 的样式
  const style =
    pen.styles &&
    pen.styles.filter((item) => {
      return item.row === rowIndex && item.col === colIndex;
    });
  if (Array.isArray(row)) {
    return { value: row[colIndex], style: style?.length > 0 ? (style.length>1?style : style[0]) : {} };
  } else if (!row.data || !Array.isArray(row.data)) {
    return;
  }
}

// 根据index获取getRow
function getRow(pen: formPen, rowIndex: number) {
  if (!pen.data || !Array.isArray(pen.data)) {
    return;
  }

  const row = pen.data[rowIndex];
  //TODO 没有获取单独设置 某行 某列 的样式
  const style =
    pen.styles &&
    pen.styles.filter((item) => {
      return item.row === rowIndex && item.col === undefined;
    });
  if (Array.isArray(row)) {
    return { value: row, style: style?.length > 0 ? style[0] : {} };
  } else if (!row.data || !Array.isArray(row.data)) {
    return;
  }
}

// 设置cell的文本
function setCellText(
  pen: formPen,
  rowIndex: number,
  colIndex: number,
  text: string
) {
  if (!pen.data || !Array.isArray(pen.data)) {
    return;
  }
  pen.isFirstTime = false;
  pen.calculative.texts = undefined;
  let rowData: any = pen.data[rowIndex];
  if (!rowData) {
    return;
  }

  if (rowData[colIndex] instanceof Object) {
  } else {
    rowData[colIndex] = text;
  }

  pen.calculative.canvas.store.emitter.emit('valueUpdate', pen);
}

// 计算cell世界坐标区域
function getCellRect(pen: formPen, rowIndex: number, colIndex: number) {
  const scaleX = pen.calculative.worldRect.width / pen.tableWidth;
  const scaleY = pen.calculative.worldRect.height / pen.tableHeight;

  let x = 0;
  let ex = pen.colPos[colIndex] * scaleX;
  if (colIndex > 0) {
    x = pen.colPos[colIndex - 1] * scaleX;
  }

  let y = 0;
  let ey = pen.rowPos[rowIndex] * scaleY;
  if (rowIndex > 0) {
    y = pen.rowPos[rowIndex - 1] * scaleY;
  }
  let offset = pen.offsetY * pen.calculative.canvas.store.data.scale;
  if (rowIndex === 0 && pen.hasHeader) {
    offset = 0;
  }
  return {
    x: pen.calculative.worldRect.x + x,
    y: pen.calculative.worldRect.y + y - offset,
    ex: pen.calculative.worldRect.x + ex,
    ey: pen.calculative.worldRect.y + ey - offset,
    width: ex - x,
    height: ey - y,
  };
}

// 计算cell子节点的世界坐标区域
function calcChildrenRect(pen: formPen, rect: Rect, children: formPen[]) {
  if(!(children&&children.length)){
    return;
  }
  const scaleX = pen.calculative.worldRect.width / pen.tableWidth;
  const scaleY = pen.calculative.worldRect.height / pen.tableHeight;
  let resizeX = 1;
  let resizeY = 1;
  if(pen.initWorldRect){
    if(pen.calculative.worldRect.width !== pen.initWorldRect.width){
      resizeX = pen.calculative.worldRect.width / pen.initWorldRect.width;
    }
    if(pen.calculative.worldRect.height !== pen.initWorldRect.height){
      resizeY = pen.calculative.worldRect.height / pen.initWorldRect.height;
    }
  }
  // 计算子节点需要的宽高
  let height = 0;
  let lastX = 0;
  let lastY = 0;
  const scale = pen.calculative.canvas.store.data.scale;
  if (children.length > 1) {
    for (const item of children) {
      if (lastX + item.width * scaleX + 20 * scale * scaleX < rect.width) {
        item.x = rect.x + lastX + 10 * scale * scaleX;
        item.y = rect.y + lastY + 10 * scale * scaleY;

        lastX += (item.width + 10 * scale) * scaleX;
        height = Math.max(height, lastY + (item.height + 10 * scale) * scaleY);
      } else {
        // 超出需要换行
        lastX = 0;
        lastY = height;
        item.x = rect.x + lastX + 10 * scale * scaleX;
        item.y = rect.y + lastY + 10 * scale * scaleY;

        height += (item.height + 10 * scale) * scaleY;
      }
    }

    // 垂直居中
    if (height + 20 * scale * scaleY < rect.height) {
      const top = (rect.height - height - 10 * scale * scaleY) / 2;
      for (const item of children) {
        item.y += top;
      }
    }
  } else {
    //一个子图元默认水平垂直居中
    children[0].x = rect.x + (rect.width - children[0].width) / 2;
    children[0].y = rect.y + (rect.height - children[0].height) / 2;
  }
  children.forEach((item: formPen) => {
    item.width = item.width * resizeX;
    item.height = item.height * resizeY;
  });
}

function onValue(pen: formPen) {
  if (pen.calculative.isUpdateData) {
    delete pen.calculative.isUpdateData;
    let temChildren = deepClone(pen.children);
    pen.children = [];
    onAdd(pen);
    // 数据或可见行数变化后立即夹取页码和偏移，不等待下一次绘制修正空白页。
    syncPaginationOffset(pen);
    temChildren &&
      temChildren.forEach((child: string) => {
        pen.calculative.canvas.delForce(pen.calculative.canvas.findOne(child));
      });
    pen.calculative.texts = undefined;
    // pen.calculative.canvas.active([pen]);
  }
}

function beforeValue(pen: formPen, value: any) {
  pen.calculative.isUpdateData = false;
  if ('swiper' in value || 'pagination' in value || 'swiperInterval' in value) {
    delInterval(pen);
    createInterval(pen, {
      swiper: value.swiper ?? pen.swiper,
      pagination: value.pagination ?? pen.pagination,
      swiperInterval: value.swiperInterval ?? pen.swiperInterval,
    });
  }
  if(value.styles){
    pen.initWorldRect = undefined;
  }
  if (
    (value as any).table ||
    (value.col == undefined && value.row == undefined)
  ) {
    if (value.dataY) {
      const replaceMode = pen.replaceMode;
      let data = [];
      if (!replaceMode) {
        //追加
        data = pen.data.concat(value.dataY);
      } else if (replaceMode === ReplaceMode.Replace) {
        //替换
        data = pen.data;
        value.dataX &&
          value.dataX.forEach((item: number, index: number) => {
            data[item] = value.dataY[index];
          });
      } else if (replaceMode === ReplaceMode.ReplaceAll) {
        //替换指定
        if (value.dataX) {
          data[0] = value.dataX;
        } else {
          data[0] = pen.data[0];
        }
        data = data.concat(value.dataY);
      }
      delete value.dataX;
      delete value.dataY;
      pen.calculative.isUpdateData = true;
      return Object.assign(value, { data });
    }

    if (value.data || value.styles || value.columns || value.maxNum || value.rowHeight || value.colWidth || 'pagination' in value || 'hasHeader' in value) {
      pen.calculative.isUpdateData = true;
      pen.initWorldRect = null;
    }
    for (let key of Object.keys(value)) {
      if (key.includes('data.')) {
        pen.calculative.isUpdateData = true;
      }
    }
    return value;
  }
  let rowData = pen.data[value.row];
  if (!rowData) {
    return value;
  }
  if (rowData[value.col] instanceof Object) {
  } else {
    rowData[value.col] = value.value;
  }
  setCellText(pen, value.row, value.col, value.value);
  pen.calculative.canvas.render();
  delete value.col;
  delete value.row;
  return value;
}

//鼠标滚动
function onWheel(pen: formPen, e: WheelEvent) {
  if (!pen.locked && !pen.calculative.canvas.store.data.locked) {
    return;
  }
  if (!pen.maxNum) {
    return;
  }
  if (pen.pagination) {
    return;
  }
  let offset = 0;
  if (e.deltaY > 0) {
    offset = 4;
  } else {
    offset = -4;
  }
  scroll(pen, offset);
}

//滚动处理
function scroll(pen: formPen, offset: number) {
  if (!pen.offsetY) {
    pen.offsetY = 0;
  }
  pen.offsetY += offset;
  //滚动的最大偏移值
  if (pen.offsetY > pen.calculative.maxOffsetY) {
    pen.offsetY = pen.calculative.maxOffsetY;
  }
  if (pen.offsetY < 0) {
    pen.offsetY = 0;
  }
  //子节点

  pen.children?.forEach((item) => {
    const _pen: formPen = pen.calculative.canvas.store.pens[item];
    changeChildVisible(pen, _pen);
  });
  pen.calculative.canvas.render();
}

//控制子节点
function changeChildVisible(pen: formPen, _pen: formPen) {
  if (!_pen) {
    return;
  }
  if (!_pen.oldY) {
    _pen.oldY = _pen.y;
  }
  const { y, height } = _pen.calculative.worldRect;
  const { y: penY, height: penH } = pen.calculative.worldRect;
  const scale = pen.calculative.canvas.store.data.scale;
  const scaleY = pen.calculative.worldRect.height / pen.tableHeight;
  const rowHeight = pen.rowHeight; //*scale;

  //y值更新
  _pen.y = _pen.oldY - (pen.offsetY * scale) / pen.calculative.worldRect.height;
  const oldOffset =
    ((rowHeight * (pen.initScale || 1)) / pen.tableHeight) * pen.maxNum;
  pen.calculative.canvas.updatePenRect(_pen);

  if (pen.hasHeader) {
    if (_pen.y < pen.rowPos[0] / pen.tableHeight) {
      //显示/隐藏
      _pen.calculative.visible = false;
      _pen.visible = false;
      //颜色及位置更新
      if (_pen.y < pen.rowPos[0] / pen.tableHeight / 2) {
        _pen.oldY += oldOffset;

        let row = _pen.row + pen.maxNum;
        if (!pen.data[row]) {
          return;
        }
        let rowStyle = deepClone(pen.data[row][_pen.col]);
        if (rowStyle.background) {
          rowStyle.activeBackground = rowStyle.background;
          rowStyle.hoverBackground = rowStyle.background;
        }
        if (rowStyle.color) {
          rowStyle.hoverColor = rowStyle.color;
          rowStyle.activeColor = rowStyle.color;
        }
        if (rowStyle.textColor) {
          rowStyle.activeTextColor = rowStyle.textColor;
          rowStyle.hoverTextColor = rowStyle.textColor;
        }
        Object.assign(_pen, rowStyle, { row: row });
        Object.assign(_pen.calculative, rowStyle, { row: row });
      }
    } else if (_pen.y + _pen.height > 1) {
      //显示/隐藏
      _pen.calculative.visible = false;
      _pen.visible = false;

      //颜色及位置更新
      if (_pen.y + _pen.height / 2 > 1) {
        _pen.oldY -= oldOffset;
        let row = _pen.row - pen.maxNum;
        if (!pen.data[row]) {
          return;
        }
        let rowStyle = deepClone(pen.data[row][_pen.col]);
        if (rowStyle.background) {
          rowStyle.activeBackground = rowStyle.background;
          rowStyle.hoverBackground = rowStyle.background;
        }
        if (rowStyle.color) {
          rowStyle.hoverColor = rowStyle.color;
          rowStyle.activeColor = rowStyle.color;
        }
        if (rowStyle.textColor) {
          rowStyle.activeTextColor = rowStyle.textColor;
          rowStyle.hoverTextColor = rowStyle.textColor;
        }
        Object.assign(_pen, rowStyle, { row: row });
        Object.assign(_pen.calculative, rowStyle, { row: row });
      }
    } else {
      _pen.visible = true;
      _pen.calculative.visible = true;
    }
  } else {
    if (_pen.y < 0) {
      _pen.calculative.visible = false;
      _pen.visible = false;

      if (_pen.y < -rowHeight / pen.tableHeight / 2) {
        _pen.oldY += oldOffset;

        let row = _pen.row + pen.maxNum;
        if (!pen.data[row]) {
          return;
        }
        let rowStyle = deepClone(pen.data[row][_pen.col]);
        if (rowStyle.background) {
          rowStyle.activeBackground = rowStyle.background;
          rowStyle.hoverBackground = rowStyle.background;
        }
        if (rowStyle.color) {
          rowStyle.hoverColor = rowStyle.color;
          rowStyle.activeColor = rowStyle.color;
        }
        if (rowStyle.textColor) {
          rowStyle.activeTextColor = rowStyle.textColor;
          rowStyle.hoverTextColor = rowStyle.textColor;
        }

        Object.assign(_pen, rowStyle, { row: row });
        Object.assign(_pen.calculative, rowStyle, { row: row });
      }
    } else if (_pen.y + _pen.height > 1) {
      _pen.calculative.visible = false;
      _pen.visible = false;

      if (_pen.y + _pen.height / 2 > 1) {
        _pen.oldY -= oldOffset;
        let row = _pen.row - pen.maxNum;
        if (!pen.data[row]) {
          return;
        }
        let rowStyle = deepClone(pen.data[row][_pen.col]);
        if (rowStyle.background) {
          rowStyle.activeBackground = rowStyle.background;
          rowStyle.hoverBackground = rowStyle.background;
        }
        if (rowStyle.color) {
          rowStyle.hoverColor = rowStyle.color;
          rowStyle.activeColor = rowStyle.color;
        }
        if (rowStyle.textColor) {
          rowStyle.activeTextColor = rowStyle.textColor;
          rowStyle.hoverTextColor = rowStyle.textColor;
        }
        Object.assign(_pen, rowStyle, { row: row });
        Object.assign(_pen.calculative, rowStyle, { row: row });
      }
    } else {
      _pen.calculative.visible = true;
      _pen.visible = true;
    }
  }
}

function onDestroy(pen: any) {
  delInterval(pen);
  pen.calculative.actionTableHit = undefined;
  pen.calculative.actionTableRuntime = undefined;
  if (pen.timer) {
    globalThis.clearTimeout(pen.timer);
    pen.timer = undefined;
  }
}

/** 释放表格轮播的运行时计时器，不改动持久化配置。 */
function delInterval(pen: formPen) {
  if (pen.calculative.interval) {
    globalThis.clearInterval(pen.calculative.interval);
    pen.calculative.interval = undefined;
  }
}

/** 表格轮播计时配置允许值更新在正式赋值前重建正确节拍。 */
interface TableSwiperTimerSettings {
  swiper?: boolean;
  pagination?: boolean;
  swiperInterval?: number;
}

/** 为启用轮播的表格创建运行时计时器，避免宿主句柄进入保存文档。 */
function createInterval(pen: formPen, settings: TableSwiperTimerSettings = {}) {
  const swiper = settings.swiper ?? pen.swiper;
  const pagination = settings.pagination ?? pen.pagination;
  if (pen.maxNum && swiper && !pagination) {
    if (pen.calculative.interval) {
      return;
    }

    const dwellTicks = Math.max(1, Math.round(Math.max(50, Number(settings.swiperInterval ?? pen.swiperInterval ?? 600)) / 50));
    pen.calculative.interval = globalThis.setInterval(() => {
      if (pen.offsetY >= pen.calculative.maxOffsetY) {
        pen.offsetY = 0;
        initChildrenStyle(pen);
      } else {
        if (!(pen.offsetY % pen.rowHeight)) {
          //完整一行 停顿
          if (!pen.calculative.stap) {
            pen.calculative.stap = 0;
          }
          pen.calculative.stap += 1;
          if (pen.calculative.stap >= dwellTicks) {
            pen.calculative.stap = 0;
            scroll(pen, 1);
          }
        } else {
          scroll(pen, 1);
        }
      }
    }, 50);
  }
}

function initChildrenStyle(pen: formPen) {
  pen.children?.forEach((item) => {
    const rowHeight = pen.rowHeight; //*scale;
    const _pen: formPen = pen.calculative.canvas.store.pens[item];
    if (!_pen) {
      return;
    }
    const oldOffset =
      ((rowHeight * (pen.initScale || 1)) / pen.tableHeight) * pen.maxNum;
    _pen.oldY -= oldOffset;
    const row = _pen.row - pen.maxNum;
    if (!pen.data[row]) {
      return;
    }
    let rowStyle = deepClone(pen.data[row][_pen.col]);
    if (rowStyle.background) {
      rowStyle.activeBackground = rowStyle.background;
      rowStyle.hoverBackground = rowStyle.background;
    }
    if (rowStyle.color) {
      rowStyle.hoverColor = rowStyle.color;
      rowStyle.activeColor = rowStyle.color;
    }
    if (rowStyle.textColor) {
      rowStyle.activeTextColor = rowStyle.textColor;
      rowStyle.hoverTextColor = rowStyle.textColor;
    }
    _pen.calculative.visible = true;
    _pen.visible = true;
    Object.assign(_pen, rowStyle, { row: row });
    Object.assign(_pen.calculative, rowStyle, { row: row });
  });

  pen.calculative.canvas.render();
}

function onMouseEnter(pen: formPen) {
  if (pen.pauseOnHover !== false) {
    delInterval(pen);
  }
}
