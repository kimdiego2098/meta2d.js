import type { Meta2d } from '../meta2d';
import { getBoundary } from '../models';
import type { Pen, Point, Rect } from '../models';

const MAP_WIDTH = 320;
const MAP_HEIGHT = 180;
const MAP_PADDING = 5;
const MAP_BORDER = 1;

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

/** 鹰眼只在打开时保留当前文档的缩略图，视口和选区按设计坐标单独绘制。 */
export class ViewMap {
  boxWidth = MAP_WIDTH;
  boxHeight = MAP_HEIGHT;
  readonly padding = MAP_PADDING;
  private get ratio() { return this.boxWidth / this.boxHeight; }

  readonly box: HTMLDivElement;
  readonly img: HTMLImageElement;
  readonly view: HTMLDivElement;

  isShow = false;
  /** 宿主使用状态显示可本地化的加载、空画布和重试入口。 */
  state: 'loading' | 'empty' | 'ready' | 'error' = 'loading';
  private readonly selection = document.createElement('div');
  private bounds?: Rect;
  private dragging?: { id: number; display: Rect };
  private refreshTimer?: number;
  private requestId = 0;
  private exporting = false;
  private refreshPending = false;
  private dragOffset: Point = { x: 0, y: 0 };
  private imageUrl?: string;
  private contentRect?: Rect;
  private displayRect?: Rect;
  private readonly container: HTMLElement;
  private readonly originalContainerPosition?: string;

  private readonly onViewChange = () => {
    if (this.isShow) {
      this.setView();
    }
  };
  private readonly onContentChange = () => this.scheduleRefresh();
  /** 文档切换先撤销旧缩略图，晚到的导出不允许覆盖新图。 */
  private readonly onOpened = () => {
    this.clear();
    if (this.isShow) this.scheduleRefresh(0);
  };

  constructor(private readonly parent: Meta2d) {
    this.box = document.createElement('div');
    this.img = document.createElement('img');
    this.view = document.createElement('div');

    this.box.className = 'meta2d-map';
    this.img.alt = '';
    this.img.draggable = false;
    this.selection.className = 'meta2d-map-selection';
    this.view.className = 'meta2d-map-viewport';
    this.box.append(this.img, this.selection, this.view);
    this.container = this.parent.parentElement || document.body;
    if (this.container !== document.body && getComputedStyle(this.container).position === 'static') {
      this.originalContainerPosition = this.container.style.position;
      this.container.style.position = 'relative';
    }
    this.container.appendChild(this.box);
    this.initStyle();

    this.box.addEventListener('pointerdown', this.onPointerDown);
    this.box.addEventListener('pointermove', this.onPointerMove);
    this.box.addEventListener('pointerup', this.onPointerUp);
    this.box.addEventListener('pointercancel', this.onPointerUp);
    this.box.addEventListener('lostpointercapture', this.onPointerUp);
    this.box.addEventListener('wheel', this.onWheel, { passive: false });

    this.parent.on('scale', this.onViewChange);
    this.parent.on('translate', this.onViewChange);
    this.parent.on('resizeView', this.onViewChange);
    this.parent.on('opened', this.onOpened);
    this.parent.on('layer', this.onContentChange);
    this.parent.on('valueUpdate', this.onContentChange);
  }

  /** 保留原生 M 键入口，菜单和工具栏由同一显示状态驱动。 */
  show() {
    if (this.isShow) return;
    this.isShow = true;
    this.box.style.display = 'block';
    this.parent.emitter.emit('mapVisibility', true);
    this.refreshImage();
  }

  /** 隐藏后不再持有采样快照，也不继续处理手势。 */
  hide() {
    if (!this.isShow) return;
    this.isShow = false;
    this.box.style.display = 'none';
    this.clear();
    this.parent.emitter.emit('mapVisibility', false);
  }

  /** 宿主尺寸含边框和内边距。按实际可用大小定位，避免缩放 CSS 后鼠标与视口错位。 */
  resize(width: number, height: number) {
    const inset = (this.padding + MAP_BORDER) * 2;
    if (!Number.isFinite(width + height) || width <= inset || height <= inset) return;
    if (width === this.boxWidth + inset && height === this.boxHeight + inset) return;
    this.endDrag();
    this.boxWidth = width - inset;
    this.boxHeight = height - inset;
    this.box.style.width = this.boxWidth + 'px';
    this.box.style.height = this.boxHeight + 'px';
    if (this.isShow) this.setView();
  }

  /** 选区轮廓独立于缩略图，切换图层选中项不触发 PNG 导出。 */
  highlight(bounds?: Rect) {
    this.bounds = bounds;
    this.drawSelection();
  }

  /** 方向键按视口的相对距离平移，和鼠标共享内容边界。 */
  panBy(horizontal: number, vertical: number) {
    if (!this.isShow || !Number.isFinite(horizontal + vertical)) return;
    const viewport = this.getViewportRect();
    this.gotoView({ x: viewport.x + viewport.width * (0.5 + horizontal),
      y: viewport.y + viewport.height * (0.5 + vertical) });
  }

  /** 仅在状态变化时通知宿主，不让平移和缩放触发整栏重绘。 */
  private setState(state: ViewMap['state']) {
    if (state === this.state) return;
    this.state = state;
    this.parent.emitter.emit('mapState', state);
  }

  /** 释放当前页面的图片、选区和待执行刷新。 */
  clear() {
    this.endDrag();
    this.requestId++;
    this.refreshPending = false;
    if (this.refreshTimer !== undefined) window.clearTimeout(this.refreshTimer);
    this.refreshTimer = undefined;
    if (this.imageUrl) URL.revokeObjectURL(this.imageUrl);
    this.imageUrl = undefined;
    this.img.removeAttribute('src');
    this.img.style.display = this.view.style.display = this.selection.style.display = 'none';
    this.bounds = this.displayRect = this.contentRect = undefined;
    this.setState('loading');
  }

  scheduleRefresh(delay = 200) {
    if (!this.isShow) {
      return;
    }
    if (this.refreshTimer !== undefined) {
      window.clearTimeout(this.refreshTimer);
    }
    this.refreshTimer = window.setTimeout(() => {
      this.refreshTimer = undefined;
      this.refreshImage();
    }, delay);
  }

  setView() {
    const contentRect = this.contentRect || this.getContentRect();
    if (!contentRect) {
      this.img.style.display = this.view.style.display = this.selection.style.display = 'none';
      return;
    }

    const viewport = this.getViewportRect();
    const displayRect = this.dragging?.display || this.getDisplayRect(contentRect, viewport);
    this.displayRect = displayRect;

    const contentLeft = (contentRect.x - displayRect.x) / displayRect.width;
    const contentTop = (contentRect.y - displayRect.y) / displayRect.height;
    const contentWidth = contentRect.width / displayRect.width;
    const contentHeight = contentRect.height / displayRect.height;
    this.img.style.left = `${this.padding + contentLeft * this.boxWidth}px`;
    this.img.style.top = `${this.padding + contentTop * this.boxHeight}px`;
    this.img.style.width = `${contentWidth * this.boxWidth}px`;
    this.img.style.height = `${contentHeight * this.boxHeight}px`;

    const left = clamp((viewport.x - displayRect.x) / displayRect.width, 0, 1);
    const top = clamp((viewport.y - displayRect.y) / displayRect.height, 0, 1);
    const right = clamp((viewport.x + viewport.width - displayRect.x) / displayRect.width, 0, 1);
    const bottom = clamp((viewport.y + viewport.height - displayRect.y) / displayRect.height, 0, 1);
    this.view.style.left = `${this.padding + left * this.boxWidth}px`;
    this.view.style.top = `${this.padding + top * this.boxHeight}px`;
    this.view.style.width = `${Math.max(0, right - left) * this.boxWidth}px`;
    this.view.style.height = `${Math.max(0, bottom - top) * this.boxHeight}px`;
    this.view.style.display = 'block';
    this.drawSelection();
  }

  /** 只画可投影的选区，极细管线和很小的点位也保留可见标记。 */
  private drawSelection() {
    const display = this.displayRect;
    const bounds = this.bounds;
    if (!display || !bounds || !this.isShow) {
      this.selection.style.display = 'none';
      return;
    }
    const scaleX = this.boxWidth / display.width, scaleY = this.boxHeight / display.height;
    const width = (bounds.width || 0) * scaleX, height = (bounds.height || 0) * scaleY;
    this.selection.style.display = 'block';
    this.selection.style.left = this.padding + (bounds.x - display.x) * scaleX - Math.max(0, 5 - width) / 2 + 'px';
    this.selection.style.top = this.padding + (bounds.y - display.y) * scaleY - Math.max(0, 5 - height) / 2 + 'px';
    this.selection.style.width = Math.max(5, width) + 'px';
    this.selection.style.height = Math.max(5, height) + 'px';
  }

  destroy() {
    this.isShow = false;
    this.clear();
    this.parent.off('scale', this.onViewChange);
    this.parent.off('translate', this.onViewChange);
    this.parent.off('resizeView', this.onViewChange);
    this.parent.off('opened', this.onOpened);
    this.parent.off('layer', this.onContentChange);
    this.parent.off('valueUpdate', this.onContentChange);
    this.box.removeEventListener('pointerdown', this.onPointerDown);
    this.box.removeEventListener('pointermove', this.onPointerMove);
    this.box.removeEventListener('pointerup', this.onPointerUp);
    this.box.removeEventListener('pointercancel', this.onPointerUp);
    this.box.removeEventListener('lostpointercapture', this.onPointerUp);
    this.box.removeEventListener('wheel', this.onWheel);
    this.box.remove();
    if (this.originalContainerPosition !== undefined) {
      this.container.style.position = this.originalContainerPosition;
    }
  }

  /** 按缩略图尺寸限制导出，不随主画布分辨率申请等大的位图。 */
  private refreshImage() {
    if (!this.isShow) return;
    if (this.exporting) {
      this.refreshPending = true;
      return;
    }
    const contentRect = this.getContentRect();
    this.contentRect = contentRect;
    if (!contentRect) {
      this.clear();
      this.setState('empty');
      return;
    }

    if (!this.imageUrl) this.setState('loading');
    this.img.style.display = this.imageUrl ? 'block' : 'none';
    this.setView();
    const currentRequest = ++this.requestId;
    const owner = this.parent.data;
    const maxWidth = Math.max(1, Math.floor(Math.min(MAP_WIDTH * 2, MAP_HEIGHT * 2 * contentRect.width / contentRect.height)));
    const current = () => this.isShow && currentRequest === this.requestId && this.parent.data === owner;
    /** 失败时不保留与当前位置不符的旧图片，宿主可在当前画布重试。 */
    const failed = () => {
      this.exporting = false;
      if (current()) {
        if (this.imageUrl) URL.revokeObjectURL(this.imageUrl);
        this.imageUrl = undefined;
        this.img.removeAttribute('src');
        this.img.style.display = 'none';
        this.setState('error');
      }
      this.consumePendingRefresh();
    };
    this.exporting = true;
    void this.parent.toPng(
      {
        maxWidth,
        padding: 0,
        backgroundImage: true,
      },
      (buffer, error) => {
        this.exporting = false;
        if (error || !buffer?.byteLength) return failed();
        if (!current()) {
          this.consumePendingRefresh();
          return;
        }
        const url = URL.createObjectURL(new Blob([buffer], { type: 'image/png' }));
        if (this.imageUrl) {
          URL.revokeObjectURL(this.imageUrl);
        }
        this.imageUrl = url;
        this.img.src = url;
        this.img.style.display = 'block';
        this.setState('ready');
        this.setView();
        this.consumePendingRefresh();
      },
    ).catch(failed);
  }

  private consumePendingRefresh() {
    if (!this.refreshPending) {
      return;
    }
    this.refreshPending = false;
    this.scheduleRefresh(0);
  }

  private getContentRect(): Rect | undefined {
    const width = this.parent.data.width;
    const height = this.parent.data.height;
    if (width && height) {
      return { x: 0, y: 0, width, height, ex: width, ey: height };
    }

    const pens = Array.from(this.parent.penMap.values()).filter((pen) => !pen.parentId && pen.visible !== false);
    if (!pens.length) {
      return undefined;
    }
    const boundary = getBoundary(pens, this.parent.textBoxs);
    const rect = boundary.box || boundary;
    const rectWidth = rect.width || ((rect.ex || 0) - (rect.x || 0));
    const rectHeight = rect.height || ((rect.ey || 0) - (rect.y || 0));
    if (!Number.isFinite(rectWidth) || !Number.isFinite(rectHeight) || rectWidth <= 0 || rectHeight <= 0) {
      return undefined;
    }
    return {
      x: rect.x || 0,
      y: rect.y || 0,
      width: rectWidth,
      height: rectHeight,
      ex: (rect.x || 0) + rectWidth,
      ey: (rect.y || 0) + rectHeight,
    };
  }

  private getViewportRect(): Rect {
    const scale = this.parent.data.scale || 1;
    const width = this.parent.topElement.clientWidth || this.parent.renderCanvas.clientWidth;
    const height = this.parent.topElement.clientHeight || this.parent.renderCanvas.clientHeight;
    return {
      x: -this.parent.data.x / scale,
      y: -this.parent.data.y / scale,
      width: width / scale,
      height: height / scale,
    };
  }

  private getDisplayRect(content: Rect, viewport: Rect): Rect {
    let x = Math.min(content.x || 0, viewport.x || 0);
    let y = Math.min(content.y || 0, viewport.y || 0);
    let width = Math.max((content.ex || 0), (viewport.x || 0) + (viewport.width || 0)) - x;
    let height = Math.max((content.ey || 0), (viewport.y || 0) + (viewport.height || 0)) - y;
    width = Math.max(width, 1);
    height = Math.max(height, 1);
    const rectRatio = width / height;
    if (rectRatio > this.ratio) {
      const nextHeight = width / this.ratio;
      y -= (nextHeight - height) / 2;
      height = nextHeight;
    } else {
      const nextWidth = height * this.ratio;
      x -= (nextWidth - width) / 2;
      width = nextWidth;
    }
    return { x, y, width, height, ex: x + width, ey: y + height };
  }

  /** 拖动期间沿用按下时的显示范围，越过边缘时不反复重算鼠标的基准位置。 */
  private getMapPoint(e: PointerEvent | WheelEvent): Point {
    const rect = this.box.getBoundingClientRect();
    const x = clamp(e.clientX - rect.left - MAP_BORDER - this.padding, 0, this.boxWidth);
    const y = clamp(e.clientY - rect.top - MAP_BORDER - this.padding, 0, this.boxHeight);
    const display = this.dragging?.display || this.displayRect || this.contentRect;
    return {
      x: (display?.x || 0) + (x / this.boxWidth) * (display?.width || 1),
      y: (display?.y || 0) + (y / this.boxHeight) * (display?.height || 1),
    };
  }

  private onPointerDown = (e: PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.button !== 0 || this.dragging || !this.displayRect || this.parent.data.disableTranslate) return;
    this.dragging = { id: e.pointerId, display: this.displayRect };
    this.box.setPointerCapture?.(e.pointerId);
    const point = this.getMapPoint(e);
    const viewport = this.getViewportRect();
    const inViewport =
      point.x >= viewport.x &&
      point.x <= viewport.x + viewport.width &&
      point.y >= viewport.y &&
      point.y <= viewport.y + viewport.height;
    this.dragOffset = inViewport
      ? {
          x: point.x - (viewport.x + viewport.width / 2),
          y: point.y - (viewport.y + viewport.height / 2),
        }
      : { x: 0, y: 0 };
    if (!inViewport) this.gotoView(point);
  };

  private onPointerMove = (e: PointerEvent) => {
    if (this.dragging?.id !== e.pointerId) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    const point = this.getMapPoint(e);
    this.gotoView({ x: point.x - this.dragOffset.x, y: point.y - this.dragOffset.y });
  };

  /** 释放指针捕获时先清理拖动状态，避免 lostpointercapture 二次结束同一手势。 */
  private endDrag() {
    const drag = this.dragging;
    this.dragging = undefined;
    if (drag && this.box.hasPointerCapture?.(drag.id)) this.box.releasePointerCapture(drag.id);
  }

  private onPointerUp = (e: PointerEvent) => {
    if (this.dragging?.id !== e.pointerId) return;
    e.preventDefault();
    e.stopPropagation();
    this.endDrag();
    if (this.isShow) this.setView();
  };

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (this.parent.data.disableScale || this.dragging || !this.displayRect || !e.deltaY) return;
    const point = this.getMapPoint(e);
    const topRect = this.parent.topElement.getBoundingClientRect();
    const scale = this.parent.data.scale || 1;
    this.parent.scale(scale + this.getWheelOffset(e), {
      x: topRect.left + this.parent.data.x + point.x * scale,
      y: topRect.top + this.parent.data.y + point.y * scale,
    });
  };

  private getWheelOffset(e: WheelEvent) {
    let offset = this.parent.options.scaleOffset || 0.015;
    if (this.parent.options.scaleOffset) {
      return e.deltaY > 0 ? -offset : offset;
    }
    const isMac = /mac os /i.test(navigator.userAgent);
    if (isMac && !e.ctrlKey) {
      return offset * ((e as WheelEvent & { wheelDeltaY?: number }).wheelDeltaY || 0) / 240;
    }
    if (e.deltaY > 0) {
      return -((e.deltaY.toString().includes('.') ? 0.01 : 0.2));
    }
    return e.deltaY.toString().includes('.') ? 0.01 : 0.2;
  }

  private gotoView(point: Point) {
    if (this.parent.data.disableTranslate) return;
    const viewport = this.getViewportRect();
    const content = this.contentRect || this.getContentRect();
    if (!content) {
      return;
    }
    // 将视口中心限制在内容边界内，避免连续拖动把画布无限推离地图范围。
    const minCenterX = (content.x || 0) + (viewport.width || 0) / 2;
    const maxCenterX = (content.ex || 0) - (viewport.width || 0) / 2;
    const minCenterY = (content.y || 0) + (viewport.height || 0) / 2;
    const maxCenterY = (content.ey || 0) - (viewport.height || 0) / 2;
    const centerX = clamp(point.x, Math.min(minCenterX, maxCenterX), Math.max(minCenterX, maxCenterX));
    const centerY = clamp(point.y, Math.min(minCenterY, maxCenterY), Math.max(minCenterY, maxCenterY));
    this.parent.setViewPosition(
      this.parent.data.x + (viewport.x + viewport.width / 2 - centerX) * (this.parent.data.scale || 1),
      this.parent.data.y + (viewport.y + viewport.height / 2 - centerY) * (this.parent.data.scale || 1),
    );
  }

  private initStyle() {
    Object.assign(this.box.style, {
      display: 'none',
      position: 'absolute',
      right: '0',
      bottom: '0',
      zIndex: '9999',
      width: `${this.boxWidth}px`,
      height: `${this.boxHeight}px`,
      padding: `${this.padding}px`,
      boxSizing: 'content-box',
      background: '#f4f4f4',
      border: '1px solid #fff',
      borderRadius: '8px',
      boxShadow: '0 0 14px 0 rgba(0,10,38,0.30)',
      overflow: 'hidden',
      userSelect: 'none',
      touchAction: 'none',
    });
    Object.assign(this.selection.style, {
      display: 'none', position: 'absolute', pointerEvents: 'none', boxSizing: 'border-box',
      border: '2px solid var(--meta2d-selection-color, #fa8c16)',
      outline: '1px solid #fff',
    });
    Object.assign(this.img.style, {
      position: 'absolute',
      pointerEvents: 'none',
      objectFit: 'fill',
    });
    Object.assign(this.view.style, {
      display: 'none',
      position: 'absolute',
      pointerEvents: 'none',
      border: '1px solid #1890ff',
      boxSizing: 'border-box',
    });
  }
}
