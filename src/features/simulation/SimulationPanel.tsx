import { useEffect, useMemo } from 'react';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import Panel from '../../components/layout/Panel';
import { IconPause, IconPlay, IconReset, IconStep, IconStop } from '../../components/icons';
import { SIM_STATUS_LABELS, SPEED_OPTIONS } from '../../constants/addresses';
import { useAddressConvention, useFormatAddress } from '../../hooks/useAddressDisplay';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { controlSim, setSimSpeed, toggleInput } from '../../store/actions';
import { openSettings } from '../../store/adapterStore';
import { useStoreSelector } from '../../store/hooks';
import { projectStore } from '../../store/projectStore';
import { selectInputs, selectOutputs } from '../../store/selectors';
import { simStore } from '../../store/simStore';
import { hydrateBlindBox, noteStep } from '../../store/blindBoxStore';
import BlindBoxBar from '../blindbox/BlindBoxBar';
import BlindBoxDrawer from '../blindbox/BlindBoxDrawer';
import BlindBoxEntry from '../blindbox/BlindBoxEntry';
import DebriefModal from '../blindbox/DebriefModal';
import { formatDuration } from '../../utils/time';
import { toPercent } from '../../utils/format';
import PlantAnimation from './PlantAnimation';

const PHASE_HINT = '四阶段：读输入 → 逐梯级求值 → 扫描末刷新输出映像 → 扫描计数 +1';

/** 右上窗口：PLC 实时仿真区（运行控制 / I/O 指示 / TON 剩余 / 被控对象动画） */
export function SimulationPanel() {
  const project = useStoreSelector(projectStore, (state) => state.project);
  const sim = useStoreSelector(simStore, (state) => state);
  const isMobile = useMediaQuery('(max-width: 899px)');
  const convention = useAddressConvention();
  const format = useFormatAddress();
  const inputs = useMemo(() => selectInputs(project), [project]);
  const outputs = useMemo(() => selectOutputs(project), [project]);
  const activeRung = project.rungs.find((rung) => rung.id === sim.activeRungId);
  const activeIndex = project.rungs.findIndex((rung) => rung.id === sim.activeRungId);

  // 刷新恢复：只尝试一次（指纹不符会自动归档本次训练）
  useEffect(() => {
    hydrateBlindBox();
  }, []);

  return (
    <Panel
      className="lm-panel--sim"
      title="PLC 实时仿真"
      hint={`${sim.adapterLabel} · 扫描周期 ${sim.cycleMs}ms`}
      actions={
        <>
          <Badge
            tone={sim.status === 'running' ? 'success' : sim.status === 'estopped' ? 'danger' : sim.status === 'paused' ? 'warning' : 'neutral'}
            dot
          >
            {SIM_STATUS_LABELS[sim.status]}
          </Badge>
          <Button size="sm" variant="ghost" onClick={openSettings} title="PLC 适配器与项目导入导出">
            连接设置
          </Button>
        </>
      }
      footer={
        <div className="lm-sim__status">
          <span>扫描 {sim.scanCount}</span>
          <span>{sim.lastScanDurationMs.toFixed(2)}ms</span>
          <span className="lm-sim__status-right" title={PHASE_HINT}>
            输出映像扫描末刷新
          </span>
        </div>
      }
    >
      <div className="lm-sim">
        <div className="lm-sim__controls">
          <Button
            size="sm"
            variant={sim.status === 'running' ? 'secondary' : 'primary'}
            icon={<IconPlay size={14} />}
            onClick={() => controlSim('run')}
            disabled={sim.status === 'running' || sim.status === 'estopped'}
          >
            运行
          </Button>
          <Button
            size="sm"
            icon={<IconPause size={14} />}
            onClick={() => controlSim('pause')}
            disabled={sim.status !== 'running'}
          >
            暂停
          </Button>
          <Button size="sm" icon={<IconStep size={14} />} onClick={() => { controlSim('step'); noteStep(); }} disabled={sim.status === 'estopped'}>
            单步
          </Button>
          <Button size="sm" icon={<IconReset size={14} />} onClick={() => controlSim('reset')}>
            复位
          </Button>
          <Button
            size="sm"
            variant="danger"
            icon={<IconStop size={14} />}
            onClick={() => controlSim('estop')}
            disabled={sim.status === 'estopped'}
          >
            急停
          </Button>
          <BlindBoxEntry isMobile={isMobile} />
        </div>

        <BlindBoxBar isMobile={isMobile} />

        <div className="lm-sim__speed">
          <span className="lm-sim__label">速度</span>
          {SPEED_OPTIONS.map((speed) => (
            <button
              key={speed}
              type="button"
              className={`lm-sim__speed-btn${sim.speed === speed ? ' is-active' : ''}`}
              aria-pressed={sim.speed === speed}
              onClick={() => setSimSpeed(speed)}
            >
              {speed}×
            </button>
          ))}
          <span
            className="lm-sim__scan"
            title={activeRung ? `扫描头：梯级 ${activeIndex + 1} · ${activeRung.comment}` : '扫描头：—'}
          >
            扫描头：{activeIndex >= 0 ? `梯级 ${activeIndex + 1}` : '—'}
            {activeRung ? ` · ${activeRung.comment}` : ''}
          </span>
        </div>

        <div className="lm-sim__plant">
          <PlantAnimation
            plant={sim.plant}
            io={sim.io}
            timers={sim.timers}
            animations={sim.status !== 'estopped'}
          />
        </div>
        <div className="lm-sim__io">
          <div className="lm-sim__io-group">
            <h3 className="lm-sim__io-title">
              输入 {convention === 'iec' ? 'I' : 'X'}
              <span className="lm-sim__io-hint">点击切换（写入输入映像）</span>
            </h3>
            <div className="lm-sim__io-list">
              {inputs.map((variable) => {
                const on = Boolean(sim.values[variable.address]);
                return (
                  <button
                    key={variable.id}
                    type="button"
                    className={`lm-io${on ? ' is-on' : ''}`}
                    onClick={() => toggleInput(variable.address, 'local')}
                    aria-pressed={on}
                    title={`${format(variable.address)} ${variable.name}`}
                  >
                    <span className="lm-io__dot" aria-hidden="true" />
                    <span className="lm-io__addr">{format(variable.address)}</span>
                    <span className="lm-io__name">{variable.name}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="lm-sim__io-group">
            <h3 className="lm-sim__io-title">
              输出 {convention === 'iec' ? 'Q' : 'Y'}
              <span className="lm-sim__io-hint">只读 · 扫描写入</span>
            </h3>
            <div className="lm-sim__io-list">
              {outputs.map((variable) => {
                const on = Boolean(sim.values[variable.address]);
                return (
                  <div
                    key={variable.id}
                    className={`lm-io lm-io--readonly${on ? ' is-on' : ''}`}
                    title={`${format(variable.address)} ${variable.name}`}
                  >
                    <span className="lm-io__dot" aria-hidden="true" />
                    <span className="lm-io__addr">{format(variable.address)}</span>
                    <span className="lm-io__name">{variable.name}</span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        <div className="lm-sim__timers">
          <h3 className="lm-sim__io-title">
            定时器 TON
            <span className="lm-sim__io-hint">
              {sim.status === 'running' ? '计时中' : sim.status === 'paused' ? '已暂停（定时器冻结）' : '未运行'}
            </span>
          </h3>
          {sim.timers.length === 0 ? (
            <p className="lm-sim__empty">当前项目没有 TON 定时器</p>
          ) : (
            sim.timers.map((timer) => (
              <div key={timer.address} className={`lm-timer${timer.done ? ' is-done' : ''}`}>
                <span className="lm-timer__addr">{format(timer.address)}</span>
                <span className="lm-timer__track" aria-hidden="true">
                  <span
                    className="lm-timer__fill"
                    style={{ width: `${toPercent(timer.elapsedMs, timer.presetMs)}%` }}
                  />
                </span>
                <span className="lm-timer__value">
                  剩余 {formatDuration(timer.remainMs)} / {formatDuration(timer.presetMs)}
                </span>
                <span className={`lm-timer__flag${timer.done ? ' is-done' : timer.timing ? ' is-timing' : ''}`}>
                  {timer.done ? '已完成' : timer.timing ? '计时中' : '未计时'}
                </span>
              </div>
            ))
          )}
        </div>

        {!isMobile ? <BlindBoxDrawer /> : null}
        <DebriefModal />
      </div>
    </Panel>
  );
}

export default SimulationPanel;
