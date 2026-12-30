import { GuideLine, Meta2dData, Options, WorkerMessage } from '../../types';
import type { ConnectionVarsMessage } from '../../types';
import { deepClone } from '../../utils';
import { renderBackground, setBackgroundCtx } from './background';
import {
  onAddOrUpdateDataPoint,
  onDeleteDataPoints,
  // onPatch,
  onAddOrUpdateConnect,
  onStopConnect,
  register,
  setMessageNormalizer,
  onStartConnect,
  onSetConnections,
  setVarMap,
  onSendData,
} from './communications';
import { setMockData, stopMock } from './communications/mock';
import { onFetchImage } from './image';
import { renderRule, RuleArea, setRuleCtx } from './rule';
import { onCollaborateSeq, onJoinRoom, onLeaveRoom, onPatch } from './collaborate';
import { onIotVars } from './communications/iot';
import { onSqlVars } from './communications/sql';

let options: Options = {};
let data: Meta2dData = { x: 0, y: 0, scale: 1 };
let guideLines: any[] = [];
// 标尺上的实时刻度线与选中区域（主线程通过 RenderGuidelines 同步）
let hoverLine: GuideLine | undefined;
let activeRect: RuleArea | undefined;

let dpr = 1;
let width: number;
let height: number;
let bgCtx: CanvasRenderingContext2D;
let ruleCtx: CanvasRenderingContext2D;

const workerFns: { [key: number]: Function } = {
  [WorkerMessage.Init]: onInit,
  [WorkerMessage.Resize]: onResize,
  [WorkerMessage.Option]: onOption,
  [WorkerMessage.FetchImage]: onFetchImage,
  [WorkerMessage.RenderGuidelines]: onRenderGuidelines,
  [WorkerMessage.RegisterConnection]: register,
  [WorkerMessage.SetConnections]: onSetConnections,
  [WorkerMessage.ConnectionVars]: onConnectionVars,
  [WorkerMessage.AddOrUpdateConnect]: onAddOrUpdateConnect,
  [WorkerMessage.StartConnect]: onStartConnect,
  [WorkerMessage.StopConnect]: onStopConnect,
  [WorkerMessage.SendData]: onSendData,
  [WorkerMessage.AddOrUpdateDataPoint]: onAddOrUpdateDataPoint,
  [WorkerMessage.DeleteDataPoints]: onDeleteDataPoints,
  [WorkerMessage.Patch]: onPatch,
  [WorkerMessage.Destory]: onDestory,
  [WorkerMessage.JoinRoom]: onJoinRoom,
  [WorkerMessage.LeaveRoom]: onLeaveRoom,
  [WorkerMessage.CollaborateSeq]: onCollaborateSeq,
};

self.onmessage = (e: MessageEvent) => {
  workerFns[e.data.action](e);
};

if (typeof structuredClone === 'undefined') {
  globalThis.structuredClone = deepClone;
}

/** 变量回执只交给明确的消费者，不通过字段有无或请求编号内容猜测消息用途。 */
function onConnectionVars(e: MessageEvent<ConnectionVarsMessage>) {
  switch (e.data.source) {
    case 'iot': onIotVars(e); break;
    case 'sql': onSqlVars(e); break;
  }
}

function onInit(e: MessageEvent) {
  options = e.data.options || {};

  width = e.data.bgOffscreen.width;
  height = e.data.bgOffscreen.height;
  dpr = e.data.dpr || 1;
  bgCtx = e.data.bgOffscreen.getContext('2d');
  ruleCtx = e.data.ruleOffscreen.getContext('2d');
  setBackgroundCtx(bgCtx, dpr, width, height);
  setRuleCtx(ruleCtx, dpr, width, height);
}

function onResize(e: MessageEvent) {
  width = e.data.width;
  height = e.data.height;
  bgCtx.canvas.width = width;
  bgCtx.canvas.height = height;
  ruleCtx.canvas.width = width;
  ruleCtx.canvas.height = height;
  setBackgroundCtx(bgCtx, dpr, width, height);
  setRuleCtx(ruleCtx, dpr, width, height);
  renderBackground(options, data);
  renderRule(options, data, guideLines, hoverLine, activeRect);
}

function onOption(e: MessageEvent) {
  e.data.options && Object.assign(options, e.data.options);
  e.data.data && Object.assign(data, e.data.data);
  // 打开新文档时同时清掉旧标尺预览，普通选项回声不打断当前悬停。
  if (e.data.guideLines) {
    guideLines = e.data.guideLines;
    hoverLine = undefined;
  }
  setVarMap(e.data.vars);

  renderBackground(options, data);
  renderRule(options, data, guideLines, hoverLine, activeRect);

  if (e.data.data && 'messageNormalizer' in e.data.data) {
    setMessageNormalizer(e.data.data.messageNormalizer);
  }

  // open 时传入模拟开关和图元快照，只有配置发生同步时才重启定时器。
  if (e.data.data?.mock !== undefined || e.data.data?.pens !== undefined) {
    setMockData({ mock: data.mock, pens: data.pens });
  }
}

function onRenderGuidelines(e: MessageEvent) {
  e.data.guideLines && (guideLines = e.data.guideLines);
  'hoverLine' in e.data && (hoverLine = e.data.hoverLine);
  'activeRect' in e.data && (activeRect = e.data.activeRect);
  renderRule(options, data, guideLines, hoverLine, activeRect);
}

async function onDestory(e: MessageEvent) {
  stopMock();
  await onStopConnect({ data: {} } as MessageEvent);
  self.close();
}
