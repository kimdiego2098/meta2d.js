import { Pen, setElemPosition } from '../pen';
import { Point } from '../point';
import { deepClone, getRootDomain } from '../utils';

const iframes:{
  [key: string]: HTMLElement;
} = {};

/** iframe 沙箱只开放当前产品明确支持且不破坏同源隔离的能力。 */
const allowedIframeSandboxTokens = new Set(['allow-forms', 'allow-scripts', 'allow-popups', 'allow-downloads']);
/** iframe Permissions Policy 只开放当前网页控件明确支持的媒体与全屏能力。 */
const allowedIframeFeatures = new Set(['autoplay', 'encrypted-media', 'fullscreen', 'picture-in-picture']);

export function clearIframes() {
  for(const key in iframes){
    iframes[key]?.remove();
    delete iframes[key];
  }
}

export function updateIframes(pens: Pen[]) {
  for(const key in iframes){
    if (!pens.some((pen) => pen.name == 'iframe' && pen.iframe == key)) {
      iframes[key]?.remove();
      delete iframes[key];
    }
  }
}

export function iframe(pen: Pen) {
  // 隐藏状态不创建可执行 iframe 文档。
  if (pen.calculative.stateHidden) {
    return;
  }
  if (!pen.onDestroy) {
    pen.onDestroy = destory;
    pen.onMove = move;
    pen.onResize = move;
    pen.onRotate = move;
    pen.onValue = value;
    pen.onMouseMove = mouseMove;
    pen.onBeforeValue = beforeValue;
    pen.onRenderPenRaw = renderPenRaw;
  }
  if (!pen.calculative.singleton) {
    pen.calculative.singleton = {};
  }
  const worldRect = pen.calculative.worldRect;

  if (!pen.calculative.singleton.div) {
    const div = document.createElement('div');
    div.style.position = 'absolute';
    div.style.outline = 'none';
    div.style.left = '-9999px';
    div.style.top = '-9999px';
    div.style.width = worldRect.width + 'px';
    div.style.height = worldRect.height + 'px';
    pen.calculative.canvas.externalElements?.parentElement.appendChild(div);
    setElemPosition(pen, div);
    pen.calculative.singleton.div = div;
    const iframe = document.createElement('iframe');
    iframe.style.width = '100%';
    iframe.style.height = '100%';
    iframe.frameBorder = '0';
    iframe.style.border = 'none';
    iframe.referrerPolicy = 'no-referrer';
    applyIframeConfiguration(pen, iframe);
    const iframeUrl = normalizeIframeUrl(pen.iframe);
    iframe.allowFullscreen = true;
    div.appendChild(iframe);
    generateAroundDiv(pen);
    installIframeStatus(pen, div, iframe);
    iframe.src = iframeUrl;
    pen.calculative.iframe = iframeUrl;
  }

  if (pen.calculative.patchFlags) {
    setElemPosition(pen, pen.calculative.singleton.div);
  }
  pen.onRenderPenRaw(pen);
  return new Path2D();
}

/** 网页控件销毁时始终断开文档和事件，页面切换不得缓存可执行 iframe。 */
function destory(pen: Pen) {
  updatePointerEvents(pen);
  if (pen.calculative.singleton && pen.calculative.singleton.div) {
    const element = pen.calculative.singleton.div.children[0];
    if (element instanceof HTMLIFrameElement) {
      element.onload = null;
      element.onerror = null;
      element.src = 'about:blank';
    }
    pen.calculative.singleton.div.remove();
    iframes[pen.calculative.iframe] = null;
    delete pen.calculative.singleton.div;
    pen.calculative.iframe = undefined;
    pen.calculative.iframeStatus = undefined;
  }
}

function move(pen: Pen) {
  pen.calculative.singleton.div &&
    setElemPosition(pen, pen.calculative.singleton.div);
}

/** iframe 值更新后同步位置和右栏安全配置，不重建外部文档宿主。 */
function value(pen: Pen) {
  move(pen);
  generateAroundDiv(pen);
  const element = pen.calculative.singleton?.div?.children?.[0];
  if (element instanceof HTMLIFrameElement) {
    applyIframeConfiguration(pen, element);
    refreshIframeStatusText(pen, pen.calculative.singleton.div);
  }
}

/** 把右栏沙箱、权限、滚动和交互字段应用到真实 iframe 元素。 */
function applyIframeConfiguration(pen: Pen, element: HTMLIFrameElement) {
  const sandboxTokens = String(pen.iframeSandbox || '')
    .split(/\s+/)
    .filter((token) => allowedIframeSandboxTokens.has(token));
  element.setAttribute('sandbox', [...new Set(sandboxTokens)].join(' '));
  element.allow = [...new Set(String(pen.iframeAllow || '')
    .split(';')
    .map((item) => item.trim().split(/\s+/)[0])
    .filter((feature): feature is string => Boolean(feature) && allowedIframeFeatures.has(feature)))].join('; ');
  element.scrolling = ['auto', 'yes', 'no'].includes(String(pen.scrolling)) ? String(pen.scrolling) : 'no';
  const interactive = pen.interactive !== false;
  element.style.pointerEvents = interactive ? 'auto' : 'none';
  element.tabIndex = interactive ? 0 : -1;
}

/** iframe 加载状态层只显示受控文字，不读取或注入子页面内容。 */
function installIframeStatus(pen: Pen, container: HTMLElement, element: HTMLIFrameElement) {
  const status = document.createElement('div');
  status.dataset.meta2dIframeStatus = 'true';
  status.style.position = 'absolute';
  status.style.inset = '0';
  status.style.display = 'flex';
  status.style.alignItems = 'center';
  status.style.justifyContent = 'center';
  status.style.padding = '12px';
  status.style.boxSizing = 'border-box';
  status.style.pointerEvents = 'none';
  status.style.zIndex = '3';
  status.style.background = String(pen.background || '#ffffff');
  status.style.color = String(pen.textColor || pen.color || '#424b61');
  status.style.font = '12px sans-serif';
  status.style.textAlign = 'center';
  container.appendChild(status);
  setIframeStatus(pen, container, 'loading');
  element.onload = () => setIframeStatus(pen, container, 'loaded');
  element.onerror = () => setIframeStatus(pen, container, 'error');
}

/** iframe 状态切换同步计算态和可见层，加载成功后完整释放遮罩命中。 */
function setIframeStatus(pen: Pen, container: HTMLElement, state: 'loading' | 'loaded' | 'error') {
  pen.calculative.iframeStatus = state;
  const status = container.querySelector<HTMLElement>('[data-meta2d-iframe-status="true"]');
  if (!status) return;
  status.style.display = state === 'loaded' ? 'none' : 'flex';
  status.textContent = state === 'error' ? String(pen.iframeErrorText || '') : String(pen.iframeLoadingText || '');
}

/** 右栏修改状态文字时只更新当前可见状态，不重启 iframe 导航。 */
function refreshIframeStatusText(pen: Pen, container: HTMLElement) {
  setIframeStatus(pen, container, pen.calculative.iframeStatus || 'loading');
}

function beforeValue(pen: Pen, value: any) {
  if (Object.prototype.hasOwnProperty.call(value, 'iframe')) {
    if (pen.calculative.singleton.div) {
      const iframeUrl = normalizeIframeUrl(value.iframe);
      const element = pen.calculative.singleton.div.children[0];
      if (element instanceof HTMLIFrameElement) element.src = iframeUrl;
      pen.calculative.iframe = iframeUrl;
      setIframeStatus(pen, pen.calculative.singleton.div, 'loading');
    }
  }

  if (
    value.operationalRect ||
    value['operationalRect.x'] !== undefined ||
    value['operationalRect.y'] !== undefined ||
    value['operationalRect.width'] !== undefined ||
    value['operationalRect.height'] !== undefined
  ) {
    if (!pen.operationalRect) {
      pen.operationalRect = {};
    }
    let _value = deepClone(value);
    if (!_value.operationalRect) {
      _value.operationalRect = {};
    }
    if (_value['operationalRect.x'] !== undefined) {
      _value.operationalRect.x = _value['operationalRect.x'];
    }
    if (_value['operationalRect.y'] !== undefined) {
      _value.operationalRect.y = _value['operationalRect.y'];
    }
    if (_value['operationalRect.width'] !== undefined) {
      _value.operationalRect.width = _value['operationalRect.width'];
    }
    if (_value['operationalRect.height'] !== undefined) {
      _value.operationalRect.height = _value['operationalRect.height'];
    }
    Object.assign(pen.operationalRect, _value.operationalRect);
    if (pen.calculative.singleton.div) {
      generateAroundDiv(pen);
    }
  }
  if (value.blur !== undefined) {
    applyOperationalMaskAppearance(pen);
  }
  if (value.blurBackground !== undefined) {
    applyOperationalMaskAppearance(pen);
  }
  return value;
}

/** 仅允许 HTTP、HTTPS 和站内相对地址进入沙箱 iframe。 */
function normalizeIframeUrl(value: unknown) {
  const candidate = String(value || '').trim();
  if (!candidate || /[\u0000-\u001f\u007f]/.test(candidate) || candidate.startsWith('\\') || candidate.startsWith('//')) {
    return 'about:blank';
  }
  if (candidate.startsWith('/') || candidate.startsWith('./') || candidate.startsWith('../')) {
    return candidate;
  }
  try {
    const url = new URL(candidate);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : 'about:blank';
  } catch {
    return 'about:blank';
  }
}

function mouseMove(pen: Pen, e: Point) {
  if (!pen.calculative.canvas.store.data.locked && !pen.locked) {
    return;
  }
  if (initOperationalRect(pen.operationalRect)) {
    if (
      pen.calculative.zIndex < 5 &&
      e.x > pen.x + pen.width * pen.operationalRect.x &&
      e.x <
        pen.x +
          pen.width * (pen.operationalRect.x + pen.operationalRect.width) &&
      e.y > pen.y + pen.height * pen.operationalRect.y &&
      e.y <
        pen.y +
          pen.height * (pen.operationalRect.y + pen.operationalRect.height)
    ) {
      if (pen.calculative.singleton.div) {
        let children: HTMLElement[] =
          pen.calculative.singleton.div.parentNode.children;
        for (let i = 0; i < 6; i++) {
          children[i].style.pointerEvents = 'none';
        }
      }
    }
  }
}

function initOperationalRect(operationalRect) {
  if (operationalRect) {
    if (!operationalRect.width || !operationalRect.height) {
      return false;
    }
    //默认居中
    if (operationalRect.x === undefined) {
      operationalRect.x = (1 - operationalRect.width) / 2;
    }
    if (operationalRect.y === undefined) {
      operationalRect.y = (1 - operationalRect.height) / 2;
    }
    return true;
  } else {
    return false;
  }
}

function generateAroundDiv(pen: Pen) {
  const div = pen.calculative.singleton.div;
  if (!div) {
    return;
  }
  div.querySelectorAll('[data-meta2d-iframe-mask]').forEach((element) => element.remove());
  if (!initOperationalRect(pen.operationalRect)) {
    return;
  }
  const isLinux = navigator.userAgent.indexOf('Linux') > -1; //Kylin OS会闪屏
  const top = document.createElement('div');
  top.dataset.meta2dIframeMask = 'top';
  top.style.position = 'absolute';
  top.style.left = pen.operationalRect.x * 100 + '%';
  top.style.top = '0px';
  top.style.width = pen.operationalRect.width * 100 + '%';
  top.style.height = pen.operationalRect.y * 100 + '%';
  if(!isLinux && pen.blur){
    top.style['backdrop-filter'] = `blur(${pen.blur}px)`;
  }
  top.style.backgroundColor = pen.blurBackground;
  div.appendChild(top);

  const right = document.createElement('div');
  right.dataset.meta2dIframeMask = 'right';
  right.style.position = 'absolute';
  right.style.right = '0px';
  right.style.top = '0px';
  right.style.width =
    (1 - pen.operationalRect.x - pen.operationalRect.width) * 100 + '%';
  right.style.height = '100%';
  if(!isLinux && pen.blur){
    right.style['backdrop-filter'] = `blur(${pen.blur}px)`;
  }
  right.style.backgroundColor = pen.blurBackground;
  div.appendChild(right);

  const bottom = document.createElement('div');
  bottom.dataset.meta2dIframeMask = 'bottom';
  bottom.style.position = 'absolute';
  bottom.style.left = pen.operationalRect.x * 100 + '%';
  bottom.style.bottom = '0px';
  bottom.style.width = pen.operationalRect.width * 100 + '%';
  bottom.style.height =
    (1 - pen.operationalRect.y - pen.operationalRect.height) * 100 + '%';
  if(!isLinux && pen.blur){
    bottom.style['backdrop-filter'] = `blur(${pen.blur}px)`;
  }
  bottom.style.backgroundColor = pen.blurBackground;
  div.appendChild(bottom);

  const left = document.createElement('div');
  left.dataset.meta2dIframeMask = 'left';
  left.style.position = 'absolute';
  left.style.left = '0px';
  left.style.top = '0px';
  left.style.width = pen.operationalRect.x * 100 + '%';
  left.style.height = '100%';
  if(!isLinux && pen.blur){
    left.style['backdrop-filter'] = `blur(${pen.blur}px)`;
  }
  left.style.backgroundColor = pen.blurBackground;
  div.appendChild(left);

  let mouseEnter = () => {
    updatePointerEvents(pen);
  };

  top.onmouseenter = mouseEnter;
  bottom.onmouseenter = mouseEnter;
  right.onmouseenter = mouseEnter;
  left.onmouseenter = mouseEnter;
  div.onmouseleave = mouseEnter;
  applyOperationalMaskAppearance(pen);
  // }
}

/** 模糊和背景统一应用到四个可操作区域外遮罩，不影响加载状态层。 */
function applyOperationalMaskAppearance(pen: Pen) {
  const div = pen.calculative.singleton?.div;
  if (!div) return;
  const supportsBackdrop = navigator.userAgent.indexOf('Linux') < 0;
  div.querySelectorAll<HTMLElement>('[data-meta2d-iframe-mask]').forEach((element) => {
    element.style.backdropFilter = supportsBackdrop && pen.blur ? `blur(${pen.blur}px)` : '';
    element.style.backgroundColor = String(pen.blurBackground || '');
    element.style.zIndex = '1';
  });
}

function updatePointerEvents(pen: Pen) {
  if (!pen.calculative.canvas.store.data.locked && !pen.locked) {
    return;
  }
  if (pen.calculative.zIndex < 5) {
    let children: any = pen.calculative.singleton.div.parentNode.children;
    for (let i = 1; i < 6; i++) {
      children[i].style.pointerEvents = 'initial';
    }
  }
}

function renderPenRaw(pen: Pen) {
  if (pen.thumbImg) {
    if (!pen.calculative.img) {
      const img = new Image();
      img.crossOrigin =
        pen.crossOrigin === 'undefined'
          ? undefined
          : pen.crossOrigin || pen.calculative.canvas.store.options.crossOrigin || 'anonymous';
      if (
        pen.calculative.canvas.store.options.cdn &&
        !(
          pen.thumbImg.startsWith('http') ||
          pen.thumbImg.startsWith('//') ||
          pen.thumbImg.startsWith('data:image')
        )
      ) {
        img.src = pen.calculative.canvas.store.options.cdn + pen.thumbImg;
      } else {
        img.src = pen.thumbImg;
      }
      img.onerror = (e) => {
        img.remove();
        pen.calculative.img = undefined;
      };
      pen.calculative.img = img;
    }
  } else {
    // if (pen.calculative.singleton && pen.calculative.singleton.div) {
    //   try {
    //     // handleSaveImg(pen);
    //   } catch (e) {
    //     console.warn(e);
    //     pen.calculative.img = null;
    //   }
    // }
  }
}

async function handleSaveImg(pen: Pen) {
  let iframeHtml = pen.calculative.singleton.div.children[0].contentWindow;
  const iframeBody = iframeHtml.document.getElementsByTagName('body')[0];
  const iframeScrollY = iframeHtml.document.documentElement.scrollTop;
  const iframeScrollX = iframeHtml.document.documentElement.scrollLeft;
  var fillContent = document.createElement('div');
  // 把需要转换成图片的元素内容赋给创建的元素
  fillContent.innerHTML = iframeBody.outerHTML;
  document.body.appendChild(fillContent);
  iframeHtml.document.domain = getRootDomain();
  if (globalThis.html2canvas) {
    const canvas = await globalThis.html2canvas(fillContent, {
      allowTaint: true,
      useCORS: true,
      width: pen.width, // TODO 截屏按照1920*1080分辨率下的预览窗口宽高
      height: pen.height,
      x: iframeScrollX,
      y: iframeScrollY,
      // foreignObjectRendering: true,
    });
    // canvas.getContext('2d', {
    //   willReadFrequently: true,
    // });
    const img = new Image();
    img.crossOrigin =
      pen.crossOrigin === 'undefined'
        ? undefined
        : pen.crossOrigin || pen.calculative.canvas.store.options.crossOrigin || 'anonymous';
    img.src = canvas.toDataURL('image/png', 0.1);
    if (img.src.length > 10) {
      pen.calculative.img = img;
    }
    document.body.removeChild(fillContent);
  }
  // globalThis.html2canvas &&
  //   globalThis
  //     .html2canvas(iframeBody, {
  //       allowTaint: true,
  //       useCORS: true,
  //       width: pen.width, // TODO 截屏按照1920*1080分辨率下的预览窗口宽高
  //       height: pen.height,
  //       x: iframeScrollX,
  //       y: iframeScrollY,
  //       foreignObjectRendering: true,
  //     })
  //     .then((canvas) => {
  //       // 转成图片，生成图片地址
  //       // imgBase64 = canvas.toDataURL('image/png');
  //       const img = new Image();
  //       img.crossOrigin =
  //         pen.crossOrigin === 'undefined'
  //           ? undefined
  //           : pen.crossOrigin || 'anonymous';
  //       img.src = canvas.toDataURL('image/png', 0.1);
  //       if (img.src.length > 10) {
  //         pen.calculative.img = img;
  //       }
  //     })
  //     .catch((e) => {
  //       console.warn(e);
  //     });
}
