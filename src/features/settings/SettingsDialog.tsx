/**
 * 设置页容器（阶段 5）：右侧浮层 + PLC 适配器分区 + 项目 JSON 分区。
 * 危险操作确认（切到真实 PLC 网关）单独做成一层弹窗，顶栏入口也会用到。
 */
import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import Button from '../../components/common/Button';
import { adapterStore, cancelAdapterMode, closeSettings, confirmAdapterMode } from '../../store/adapterStore';
import { switchEngineMode } from '../../store/actions';
import { useStoreSelector } from '../../store/hooks';
import { uiStore } from '../../store';
import PlcSection from './PlcSection';
import ProjectIoSection from './ProjectIoSection';

/**
 * 隐藏的实验开关：执行引擎 VM / 旧解释引擎。
 * 折叠在「实验特性」里，不占主流程版面；默认 vm，选择持久化到 laddermind:engine:v1。
 */
function EngineExperimentSection() {
  const mode = useStoreSelector(uiStore, (state) => state.engineMode);
  return (
    <details className="lm-settings__section lm-settings__subsection">
      <summary className="lm-settings__hint" style={{ cursor: 'pointer' }}>
        实验特性 · 执行引擎（默认 VM）
      </summary>
      <p className="lm-settings__hint">
        默认按编译产物（IR）在虚拟机里执行；关闭后回退旧的解释引擎，用于对拍与排障。
        编译失败或 VM 异常时引擎会自动回退旧引擎并提示一次，仿真不中断。
      </p>
      <label className="lm-field lm-field--check">
        <input
          type="checkbox"
          checked={mode === 'vm'}
          onChange={(event) => switchEngineMode(event.target.checked ? 'vm' : 'legacy')}
        />
        <span>使用 VM 执行（关闭 = 旧解释引擎）</span>
      </label>
      <p className="lm-settings__hint">
        当前：<code>{mode === 'vm' ? 'vm' : 'legacy'}</code>　持久化键：<code>laddermind:engine:v1</code>
      </p>
    </details>
  );
}

export function SettingsDialog() {
  const open = useStoreSelector(adapterStore, (state) => state.settingsOpen);
  const closeRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeSettings();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  if (!open) return null;

  return createPortal(
    <div
      className="lm-settings-modal"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) closeSettings();
      }}
    >
      <div className="lm-settings-card" role="dialog" aria-modal="true" aria-labelledby="lm-settings-title">
        <header className="lm-settings-card__head">
          <div>
            <h3 id="lm-settings-title">设置</h3>
            <p className="lm-settings__hint">PLC 适配器 · 项目 JSON · 部署与安全</p>
          </div>
          <button
            ref={closeRef}
            type="button"
            className="lm-settings-card__close"
            aria-label="关闭设置"
            onClick={closeSettings}
          >
            ×
          </button>
        </header>

        <div className="lm-settings-card__body">
          <PlcSection />
          <ProjectIoSection />
          <EngineExperimentSection />
          <section className="lm-settings__section" aria-labelledby="settings-deploy-title">
            <h4 id="settings-deploy-title">部署与 AI Key 风险</h4>
            <p className="lm-settings__hint">
              部署步骤见仓库 <code>docs/deployment.md</code>：自有服务器 Nginx（主目标）、Vercel、GitHub Pages。
              构建时内置的 <code>VITE_AI_API_KEY</code> 会被打包进前端，<strong>任何访问者都能在 DevTools 里看到</strong>；
              公开部署请改用运行时填写 Key 或同源代理（<code>VITE_AI_PROXY_URL</code>）。
            </p>
          </section>
        </div>

        <footer className="lm-settings-card__foot">
          <span className="lm-settings__hint">Esc 关闭</span>
          <Button size="sm" onClick={closeSettings}>
            完成
          </Button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}

/** 危险操作二次确认：切换到真实 PLC 网关 */
export function ConfirmAdapterDialog() {
  const open = useStoreSelector(adapterStore, (state) => state.confirmOpen);
  const gateway = useStoreSelector(adapterStore, (state) => state.gateway);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') cancelAdapterMode();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  if (!open) return null;

  return createPortal(
    <div className="lm-settings-modal lm-settings-modal--top" role="presentation">
      <div
        className="lm-settings-card lm-settings__confirm"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="lm-confirm-title"
        aria-describedby="lm-confirm-desc"
      >
        <header className="lm-settings-card__head">
          <h3 id="lm-confirm-title">切换到真实 PLC 网关？</h3>
        </header>
        <div className="lm-settings-card__body">
          <p id="lm-confirm-desc" className="lm-settings__confirm-text">
            连接后，本机扫描得到的输出映像会通过网关下发到真实输出。
            <strong>手机远程控制需要电脑端二次确认</strong>，远程写操作不会直接生效。
          </p>
          <p className="lm-settings__hint">
            目标网关：<code>{gateway.gatewayUrl}</code>（{gateway.protocol.toUpperCase()}，站号 {gateway.unitId}）
          </p>
          <p className="lm-settings__hint">
            网关未启动时会自动回退模拟 PLC 并说明原因；正在运行的仿真不会被暂停或复位。
          </p>
        </div>
        <footer className="lm-settings-card__foot">
          <Button size="sm" onClick={cancelAdapterMode} autoFocus>
            取消
          </Button>
          <Button size="sm" variant="danger" onClick={confirmAdapterMode}>
            确认切换
          </Button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}

export default SettingsDialog;
