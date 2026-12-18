import { useRef } from 'react';
import type { SimRunStatus } from '../../types';
import type { BadgeTone } from '../common/Badge';
import Badge from '../common/Badge';
import Button from '../common/Button';
import { IconDownload, IconLogo, IconTheme, IconUpload } from '../icons';
import { CONNECTION_LABELS, SIM_STATUS_LABELS } from '../../constants/addresses';
import { exportCurrentProject, importProjectFile, setMobileMode, setPlcMode, toggleTheme } from '../../store/actions';
import { useStoreSelector } from '../../store/hooks';
import { projectStore } from '../../store/projectStore';
import { remoteStore } from '../../store/remoteStore';
import { simStore } from '../../store/simStore';
import { uiStore } from '../../store/uiStore';
import { getTemplate } from '../../templates';
import TemplateMenu from '../../features/project/TemplateMenu';
import { RemoteRuntime } from '../remote/RemoteRuntime';
import { formatClock } from '../../utils/time';

const SIM_TONE: Record<SimRunStatus, BadgeTone> = {
  idle: 'neutral',
  running: 'success',
  paused: 'warning',
  estopped: 'danger',
};

interface TopBarProps {
  variant: 'desktop' | 'mobile';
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
  const lastSavedAt = useStoreSelector(projectStore, (state) => state.lastSavedAt);
  const simStatus = useStoreSelector(simStore, (state) => state.status);
  const adapterLabel = useStoreSelector(simStore, (state) => state.adapterLabel);
  const adapterStatus = useStoreSelector(simStore, (state) => state.adapterStatus);
  const connection = useStoreSelector(remoteStore, (state) => state.session.connection);
  const theme = useStoreSelector(uiStore, (state) => state.theme);
  const plcMode = useStoreSelector(uiStore, (state) => state.plcMode);
  const mobileMode = useStoreSelector(uiStore, (state) => state.mobileMode);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const template = project.meta.templateId ? getTemplate(project.meta.templateId) : undefined;
  const connectionLabel = CONNECTION_LABELS[connection];
  const connectionTone: BadgeTone =
    connection === 'connected' ? 'success' : connection === 'connecting' ? 'warning' : connection === 'demo' ? 'primary' : 'neutral';
  const adapterTone: BadgeTone =
    adapterStatus === 'connected'
      ? 'primary'
      : adapterStatus === 'connecting'
        ? 'warning'
        : adapterStatus === 'error'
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
            <Button
              size="sm"
              variant="ghost"
              aria-label="切换主题"
              icon={<IconTheme size={16} />}
              onClick={toggleTheme}
            />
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
          <span className="lm-topbar__mobile-plc">
            <Badge tone={adapterTone} dot>
              {adapterLabel}
            </Badge>
          </span>
        </div>
        <RemoteRuntime />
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
          {template ? <Badge tone="outline">{template.category}</Badge> : null}
          <span className="lm-topbar__saved" title="localStorage 自动保存（600ms 防抖）">
            {lastSavedAt ? `已保存 ${formatClock(lastSavedAt)}` : '自动保存已开启'}
          </span>
        </div>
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
            <span className="lm-plc-switch__hint">未连接</span>
          </button>
        </div>
        <StatusItem label="运行状态" value={SIM_STATUS_LABELS[simStatus]} tone={SIM_TONE[simStatus]} />
        <StatusItem label="PLC 模式" value={adapterLabel} tone={adapterTone} />
        <StatusItem label="连接状态" value={connectionLabel} tone={connectionTone} />
        <Button size="sm" variant="ghost" onClick={openPairPanel} aria-label="打开手机远程配对面板">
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
          aria-label="切换主题"
          title="切换主题（暗色为预留入口，阶段 2 完善）"
          icon={<IconTheme size={16} />}
          onClick={toggleTheme}
        >
          {theme === 'light' ? '浅色' : '深色'}
        </Button>
      </div>
      <RemoteRuntime />
    </header>
  );
}

export default TopBar;
