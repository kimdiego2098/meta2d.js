import type { Pen, Point, Rect } from '../models';

export enum WorkerMessage {
  Init,
  Resize,
  Option,
  RegisterPen,
  Data,
  /** 仅同步视口及可见图元集合；允许复用像素或跳过绘制，强制全量重绘请调用 Meta2d.render()。 */
  UpdateView,
  DragOver,
  Patch,
  Pick,
  PickAnchor,
  PickSize,
  PickRotate,
  PickLinePosition, // 拾取点在线上的位置
  Hover,
  Active,
  ActiveAnchor,
  TranslateScale,
  SelectPens, // 鼠标框选图元动作
  DragPens,
  DrawingLine,
  DragLineFrom,
  DragLineTo,
  DragLineAnchor,
  DragLineAnchorCp1,
  DragLineAnchorCp2,
  DrawingPencil,
  FetchImage,
  ImageFetched,
  GifFetched,
  IconFetch,
  CalcPenBoundary,
  TextOutside,
  TextAutoSize,
  TextInputting,
  AddPath,
  RenderGuidelines,
  RegisterConnection,
  SetConnections,
  AddOrUpdateConnect,
  StartConnect,
  StopConnect,
  SendData,
  AddOrUpdateDataPoint,
  DeleteDataPoints,
  MessageCallback,
  StartAnimate,
  PauseAnimate,
  StopAnimate,
  RenderAnimation,
  UpdateAnimationElement,
  UpdateAnimateState,
  NextAnimation,
  Magnifier,
  ToPng,
  Esc,
  Destory,
  FontLoad,
  JoinRoom,
  LeaveRoom, // 主线程 → utility：退出当前协作房间
  Collaborate,
  PerfProbe, // 主线程 → worker：索要性能探针数据
  PerfReport, // worker → 主线程：回传性能探针数据
  ViewRendered, // render worker → 主线程：上一条 UpdateView 已画完（视口背压用，见 meta2d-message.onUpdateView）
  SwitchDrawingLineType, // 主线程 → hover：画线过程中换线型，整条线按用户点过的拐点重算
  PatchRendered, // render worker → 主线程：setValue 队列发出的 Patch 已画完（数据刷新背压用，见 Meta2d.consumePatchQueue）
  DataChunk, // 主线程 → render / calc：分批打开时视口外的后续图元（见 Meta2d.planProgressiveLoad）
  DataChunkDone, // render / calc → 主线程：一批 DataChunk 处理完（分批打开的背压）
  AnimRendered, // render → 主线程 → calc：一批 RenderAnimation 已画完（动画背压，见 calc/animate.ts 的 animInFlight）
  AddVectors,
  /** 受控宿主完成字体安装或卸载后，使当前线程的测量与字体描述缓存失效。 */
  FontChanged,
  /** 主线程 → render：清屏并全量重绘当前视口，不经过视口快路径。 */
  Render,
  /** 主线程向绘制与交互线程同步语言及短文本词典快照。 */
  Locale,
  /** calc 已发布本次明确输入的全部命中结果，主线程可以继续按顺序处理输入。 */
  PointerPickDone,
  /** utility 请求主线程读取当前通信变量，与连接配置更新分开分派。 */
  RequestConnectionVars,
  /** 主线程返回请求的变量快照，不触发连接的创建、替换或停止。 */
  ConnectionVars,
  /** 主线程 → render / hover：注册 / 替换 / 注销动态组件（AI 自研组件）的 canvas 绘制函数（见 dynamic/runtime.ts） */
  DynamicComponent,
  /** render / hover → 主线程：动态组件运行时错误 */
  DynamicComponentError,
  /** 主线程 ⇄ render：动态组件试渲染（离屏执行 setup / update / draw 收集错误） */
  DynamicComponentTest,
  /** 主线程 → utility：同步最新协作序号，断线重连时作为 lastSeq，避免重放已应用的补丁 */
  CollaborateSeq,
}

/** 主线程向 calc 查询逻辑坐标；普通悬停允许去重，明确输入通过请求号等待完成。 */
export interface PickRequestMessage {
  action: WorkerMessage.Pick;
  /** 编辑悬停的本地序号，只随已有命中结果返回，不要求悬停额外发回执。 */
  editorPickId?: number;
  /** 位置采用画布逻辑坐标，不能与屏幕像素或视口偏移混用。 */
  x: number;
  y: number;
  /** 编辑连线时区分连接起点与终点的锚点约束。 */
  connectFrom?: boolean;
  /** 仅明确输入携带，编号由主线程生成并在完成回执中原样返回。 */
  pointerRequestId?: number;
}

/** calc 返回的悬停结果只更新命中状态，输入完成由独立消息表达。 */
export interface PickResultMessage {
  action: WorkerMessage.Pick;
  /** 当前主体没有待处理的控制点结果时，可直接复用该次编辑拾取。 */
  editorPickId?: number;
  /** 空命中省略图元，主线程据此清除旧悬停。 */
  hover?: Pen;
  /** 连线主体的最近位置用于后续编辑与运行交互。 */
  linePoint?: Point;
  /** 实际最上层图元用于组合内的直接选择与提示。 */
  topId?: string;
  /** 仅更新最上层编号时，不清除已有的悬停图元。 */
  topOnly?: boolean;
  /** 同一图元复用已计算边界，只有目标切换时才返回覆盖邻居。 */
  boundary?: Rect;
  penIds?: string[];
}

/** 输入完成与悬停结果分开发送，同一通道的消息顺序保证先更新目标再继续业务处理。 */
export interface PointerPickDoneMessage {
  action: WorkerMessage.PointerPickDone;
  /** 原样返回请求号，主线程拒绝已经取消或属于其他输入的回执。 */
  pointerRequestId: number;
}

/** 变量请求明确声明消费者，请求编号只负责关联，不承担协议路由。 */
export interface ConnectionVarsRequestMessage {
  action: WorkerMessage.RequestConnectionVars;
  /** 原生通信消费者类别，配置更新不使用此消息。 */
  source: 'iot' | 'sql';
  /** 消费者生成的请求编号，主线程原样返回。 */
  requestId: string;
  /** 只读取本次模板需要的变量。 */
  keys: string[];
}

/** 当前变量快照沿独立回执通道返回所属消费者。 */
export interface ConnectionVarsMessage {
  action: WorkerMessage.ConnectionVars;
  /** 与请求中的消费者一致，不解析请求编号的内容。 */
  source: ConnectionVarsRequestMessage['source'];
  /** 回填原请求编号，由消费者判断请求是否仍有效。 */
  requestId: string;
  /** 变量值保留零、假和空串等有效业务值。 */
  vars: Record<string, unknown>;
}
