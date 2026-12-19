import { lazy, Suspense, useRef } from 'react';
import type { AdapterId, AdapterState, SimRunStatus } from '../../types';
import type { FallbackRecord } from '../../store/adapterStore';
import type { BadgeTone } from '../common/Badge';
import Badge from '../common/Badge';
import Button from '../common/Button';
import { IconCode, IconDownload, IconLogo, IconTheme, IconUpload } from '../icons';
import { CONNECTION_LABELS, SIM_STATUS_LABELS } from '../../constants/addresses';
import {
  exportCurrentProject,
  importProjectFile,
  setAddressConvention,
  setMobileMode,
  setPlcMode,
  toggleTheme,
} from '../../store/actions';
import { useAddressConvention } from '../../hooks/useAddressDisplay';
import { adapterStore } from '../../store/adapterStore';
import { useStoreSelector } from '../../store/hooks';
import { projectStore } from '../../store/projectStore';
import { remoteStore } from '../../store/remoteStore';
import { simStore } from '../../store/simStore';
import { uiStore } from '../../store/uiStore';
import { openEngineering } from '../../store/engineeringStore';
import { openLibrary } from '../../library/catalog';
import { getTemplate } from '../../templates';
import { getPou } from '../../project/pous';
import TemplateMenu from '../../features/project/TemplateMenu';
import { useDeferredMount } from '../../hooks/useDeferredMount';
import { formatClock } from '../../utils/time';

// 手机远程运行时（会话引擎 + 配对浮层）低频且重：首屏之后按需挂载
const RemoteRuntime = lazy(() => import('../remote/RemoteRuntime'));

const SIM_TONE: Record<SimRunStatus, BadgeTone> = {
  idle: 'neutral',
  running: 'success',
  paused: 'warning',
  estopped: 'danger',
};

interface TopBarProps {
  variant: 'desktop' | 'mobile';
}

/**
 * 顶栏适配器三态文案（只读 adapterStore，不再从 simStore 猜）：
 * 模拟 PLC / 真实 PLC 网关（未连接）/ Web Serial（不支持）。
 * 回退状态下优先显示「回退来源」，让观众一眼知道当前是降级运行。
 */
function adapterTriLabel(mode: AdapterId, state: AdapterState, fallback: FallbackRecord | null): string {
  if (fallback) return fallback.from === 'webserial' ? 'Web Serial 不支持' : '真实 PLC 网关未连接';
  if (mode === 'modbus-gateway') {
    return state.id === 'modbus-gateway' && state.status === 'connected' ? '真实 PLC 网关' : '真实 PLC 网关未连接';
  }
  if (mode === 'webserial') {
    if (state.id === 'webserial' && state.status === 'connected') return 'Web Serial 已连接';
    if (state.id === 'webserial' && state.status === 'error') return 'Web Serial 不支持';
    return 'Web Serial 未连接';
  }
  return '模拟 PLC';
}

function StatusItem({ label, value, tone }: { label: string; value: string; tone: BadgeTone }) {
  return (
    <span className="lm-status">
      <span className="lm-status__label">{label}</span>
      <Badge tone={tone} dot>
        {value}
      </Badge>
    </span>
  );
}

export function TopBar({ variant }: TopBarProps) {
  const project = useStoreSelector(projectStore, (state) => state.project);
  const activePouId = useStoreSelector(projectStore, (state) => state.activePouId);
  const lastSavedAt = useStoreSelector(projectStore, (state) => state.lastSavedAt);
  const simStatus = useStoreSelector(simStore, (state) => state.status);
  const connection = useStoreSelector(remoteStore, (state) => state.session.connection);
  const theme = useStoreSelector(uiStore, (state) => state.theme);
  const addressConvention = useAddressConvention();
  const plcMode = useStoreSelector(uiStore, (state) => state.plcMode);
  const mobileMode = useStoreSelector(uiStore, (state) => state.mobileMode);
  const adapterMode = useStoreSelector(adapterStore, (state) => state.mode);
  const adapterState = useStoreSelector(adapterStore, (state) => state.state);
  const adapterFallback = useStoreSelector(adapterStore, (state) => state.lastFallback);
  const remoteRuntimeReady = useDeferredMount();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const template = project.meta.templateId ? getTemplate(project.meta.templateId) : undefined;
  const activePou = getPou(project, activePouId);
  const connectionLabel = CONNECTION_LABELS[connection];
  const connectionTone: BadgeTone =
    connection === 'connected' ? 'success' : connection === 'connecting' ? 'warning' : connection === 'demo' ? 'primary' : 'neutral';
  const adapterLabel = adapterTriLabel(adapterMode, adapterState, adapterFallback);
  const fallbackReason = adapterFallback?.reason ?? adapterState.fallbackReason ?? adapterState.message;
  const gatewayConnected = adapterMode === 'modbus-gateway' && adapterState.id === 'modbus-gateway' && adapterState.status === 'connected';
  const adapterTone: BadgeTone = adapterFallback
    ? 'warning'
    : adapterState.status === 'connected'
      ? adapterState.id === 'mock'
        ? 'primary'
        : 'success'
      : adapterState.status === 'connecting'
        ? 'warning'
        : adapterState.status === 'error'
          ? 'danger'
          : 'neutral';

  const handleFileChange = (files: FileList | null) => {
    const file = files?.[0];
    if (file) importProjectFile(file);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const fileInput = (
    <input
      ref={fileInputRef}
      type="file"
      accept="application/json,.json"
      className="lm-topbar__file"
      onChange={(event) => handleFileChange(event.target.files)}
    />
  );

  // 远程运行时在首屏之后挂载：配对面板 / 急停条稍晚出现，但不占首屏预算
  const remoteRuntime = remoteRuntimeReady ? (
    <Suspense fallback={null}>
      <RemoteRuntime />
    </Suspense>
  ) : null;

  const openPairPanel = () => remoteStore.dispatch({ type: 'remote/setPairPanel', open: true });

  if (variant === 'mobile') {
    return (
      <header className="lm-topbar lm-topbar--mobile">
        <div className="lm-topbar__mobile-row">
          <div className="lm-topbar__brand">
            <IconLogo size={20} />
            <span className="lm-topbar__name">LadderMind AI</span>
          </div>
          <div className="lm-topbar__mobile-actions">
            {fileInput}
            <Button
              size="sm"
              variant="ghost"
              className="lm-topbar__addr-toggle"
              aria-label="切换地址显示约定"
              title={addressConvention === 'iec' ? '当前显示 I/Q/M，点击切换为 X/Y' : '当前显示 X/Y，点击切换为 I/Q/M'}
              onClick={() => setAddressConvention(addressConvention === 'iec' ? 'legacy' : 'iec')}
            >
              {addressConvention === 'iec' ? 'I/Q' : 'X/Y'}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              aria-label="导入项目 JSON"
              icon={<IconUpload size={16} />}
              onClick={() => fileInputRef.current?.click()}
            />
            <Button
              size="sm"
              variant="ghost"
              aria-label="导出项目 JSON"
              icon={<IconDownload size={16} />}
              onClick={exportCurrentProject}
            />
            <TemplateMenu compact />
          </div>
        </div>

        <div className="lm-topbar__mobile-row lm-topbar__mobile-row--mode">
          <div className="lm-mode-switch" role="group" aria-label="移动端模式">
            <button
              type="button"
              className={`lm-mode-switch__btn${mobileMode === 'remote' ? ' is-active' : ''}`}
              aria-pressed={mobileMode === 'remote'}
              onClick={() => setMobileMode('remote')}
            >
              移动远程端
            </button>
            <button
              type="button"
              className={`lm-mode-switch__btn${mobileMode === 'local' ? ' is-active' : ''}`}
              aria-pressed={mobileMode === 'local'}
              onClick={() => setMobileMode('local')}
            >
              本地工作台
            </button>
          </div>
          <div className="lm-topbar__mobile-status">
            <Badge tone={SIM_TONE[simStatus]} dot>
              {SIM_STATUS_LABELS[simStatus]}
            </Badge>
            <button
              type="button"
              className="lm-topbar__remote-chip"
              onClick={openPairPanel}
              aria-label="打开手机远程配对"
            >
              <Badge tone={connectionTone} dot>
                {connectionLabel}
              </Badge>
            </button>
          </div>
        </div>

        <div className="lm-topbar__mobile-project">
          <span className="lm-topbar__project-name">{project.name}</span>
          <button
            type="button"
            className="lm-topbar__pou-chip"
            data-active-pou={activePou.name}
            onClick={() => projectStore.dispatch({ type: 'pou/select', pouId: activePou.id })}
            title={`当前编辑对象：${activePou.name}（${activePou.kind}）`}
          >
            POU {activePou.name}
          </button>
          <span className="lm-topbar__mobile-plc" title={adapterFallback ? `已回退：${fallbackReason ?? ''}` : undefined}>
            <Badge tone={adapterTone} dot>
              {adapterLabel}
            </Badge>
            {adapterFallback ? <span className="lm-status__fallback">已回退</span> : null}
          </span>
        </div>
        {remoteRuntime}
      </header>
    );
  }

  return (
    <header className="lm-topbar">
      <div className="lm-topbar__left">
        <div className="lm-topbar__brand">
          <IconLogo size={24} />
          <span className="lm-topbar__name">LadderMind AI</span>
        </div>
        <span className="lm-topbar__divider" aria-hidden="true" />
        <div className="lm-topbar__project">
          <span className="lm-topbar__project-name" title={project.name}>
            {project.name}
          </span>
          <Badge tone="primary">POU {activePou.name}</Badge>
          {template ? <Badge tone="outline">{template.category}</Badge> : null}
          <span className="lm-topbar__saved" title="localStorage 自动保存（600ms 防抖）">
            {lastSavedAt ? `已保存 ${formatClock(lastSavedAt)}` : '自动保存已开启'}
          </span>
        </div>
        <Button
          size="sm"
          variant="ghost"
          className="lm-topbar__engineering"
          icon={<IconCode size={14} />}
          title="工程视图：指令表 / 交叉引用 / 内存映射 / 版本比较（只读）"
          onClick={() => openEngineering()}
        >
          工程
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className="lm-topbar__library"
          icon={<IconDownload size={14} />}
          title="功能块库：导出 / 导入 / 版本与冲突管理（FB + UDT 打包成 JSON）"
          onClick={() => openLibrary()}
        >
          库
        </Button>
      </div>

      <div className="lm-topbar__center">
        <div className="lm-plc-switch" role="group" aria-label="PLC 模式">
          <button
            type="button"
            className={`lm-plc-switch__btn${plcMode === 'mock' ? ' is-active' : ''}`}
            aria-pressed={plcMode === 'mock'}
            onClick={() => setPlcMode('mock')}
          >
            模拟 PLC
          </button>
          <button
            type="button"
            className={`lm-plc-switch__btn${plcMode === 'gateway' ? ' is-active' : ''}`}
            aria-pressed={plcMode === 'gateway'}
            onClick={() => setPlcMode('gateway')}
          >
            真实 PLC 网关
            <span className="lm-plc-switch__hint">{gatewayConnected ? '已连接' : '未连接'}</span>
          </button>
        </div>
        <StatusItem label="运行状态" value={SIM_STATUS_LABELS[simStatus]} tone={SIM_TONE[simStatus]} />
        <span className="lm-status" title={adapterFallback ? `已回退原因：${fallbackReason ?? '未知'}` : adapterState.message}>
          <span className="lm-status__label">PLC 模式</span>
          <Badge tone={adapterTone} dot>
            {adapterLabel}
          </Badge>
          {adapterFallback ? <span className="lm-status__fallback">已回退</span> : null}
        </span>
        <button
          type="button"
          className="lm-remote-status"
          onClick={openPairPanel}
          aria-label="连接状态与配对入口（点击打开配对面板）"
        >
          <StatusItem label="连接状态" value={connectionLabel} tone={connectionTone} />
        </button>
        <Button className="lm-topbar__pair" size="sm" variant="ghost" onClick={openPairPanel}>
          配对
        </Button>
      </div>

      <div className="lm-topbar__right">
        {fileInput}
        <Button size="sm" icon={<IconUpload size={14} />} onClick={() => fileInputRef.current?.click()}>
          导入
        </Button>
        <Button size="sm" icon={<IconDownload size={14} />} onClick={exportCurrentProject}>
          导出
        </Button>
        <TemplateMenu />
        <Button
          size="sm"
          variant="ghost"
          aria-label="切换地址显示约定"
          title={
            addressConvention === 'iec'
              ? '地址按 IEC 习惯显示为 I/Q/M；点击切换为 X/Y（不改变工程数据）'
              : '地址按传统写法显示为 X/Y；点击切换为 I/Q/M（不改变工程数据）'
          }
          onClick={() => setAddressConvention(addressConvention === 'iec' ? 'legacy' : 'iec')}
        >
          地址 {addressConvention === 'iec' ? 'I/Q' : 'X/Y'}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          aria-label="切换主题"
          title="切换主题（暗色为预留入口，阶段 2 完善）"
          icon={<IconTheme size={16} />}
          onClick={toggleTheme}
        >
          {theme === 'light' ? '浅色' : '深色'}
        </Button>
      </div>
      {remoteRuntime}
    </header>
  );
}

export default TopBar;
