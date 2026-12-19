import { lazy, Suspense, useEffect, useMemo } from 'react';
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
import { formatDuration } from '../../utils/time';
import { toPercent } from '../../utils/format';
import PlantAnimation from './PlantAnimation';

// 故障盲盒（教学排障训练）低频：入口 / 状态条 / 抽屉 / 复盘都按需加载，
// 首屏只保留仿真控制条本身。
const BlindBoxEntry = lazy(() => import('../blindbox/BlindBoxEntry'));
const BlindBoxBar = lazy(() => import('../blindbox/BlindBoxBar'));
const BlindBoxDrawer = lazy(() => import('../blindbox/BlindBoxDrawer'));
const DebriefModal = lazy(() => import('../blindbox/DebriefModal'));

/** 盲盒埋点按需加载：避免把故障注入 / 复盘模块打进首屏 */
async function blindBoxModule(): Promise<typeof import('../../store/blindBoxStore')> {
  return import('../../store/blindBoxStore');
}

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
    void blindBoxModule().then((mod) => mod.hydrateBlindBox());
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
          <Button size="sm" icon={<IconStep size={14} />} onClick={() => { controlSim('step'); void blindBoxModule().then((mod) => mod.noteStep()); }} disabled={sim.status === 'estopped'}>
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
          <Suspense fallback={null}>
            <BlindBoxEntry isMobile={isMobile} />
          </Suspense>
        </div>

        <Suspense fallback={null}>
          <BlindBoxBar isMobile={isMobile} />
        </Suspense>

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
            定时器 TON / TOF / TP / TONR
            <span className="lm-sim__io-hint">
              {sim.status === 'running' ? '计时中' : sim.status === 'paused' ? '已暂停（定时器冻结）' : '未运行'}
            </span>
          </h3>
          {sim.timers.length === 0 ? (
            <p className="lm-sim__empty">当前项目没有定时器</p>
          ) : (
            sim.timers.map((timer) => (
              <div key={timer.address} className={`lm-timer${timer.done ? ' is-done' : ''}`} data-timer-kind={timer.kind}>
                <span className="lm-timer__addr">{format(timer.address)}</span>
                <span className="lm-timer__track" aria-hidden="true">
                  <span
                    className="lm-timer__fill"
                    style={{ width: `${toPercent(timer.elapsedMs, timer.presetMs)}%` }}
                  />
                </span>
                <span className="lm-timer__value">
                  {timer.kind ?? 'TON'} · 剩余 {formatDuration(timer.remainMs)} / {formatDuration(timer.presetMs)}
                </span>
                <span className={`lm-timer__flag${timer.done ? ' is-done' : timer.timing ? ' is-timing' : ''}`}>
                  {timer.kind === 'TP'
                    ? timer.done
                      ? '脉冲中'
                      : '待触发'
                    : timer.kind === 'TONR'
                      ? timer.reset
                        ? '复位中'
                        : timer.timing
                          ? '累计中'
                          : timer.done
                            ? '已保持'
                            : '保持'
                      : timer.kind === 'TOF'
                        ? timer.timing
                          ? '延时中断电'
                          : timer.done
                            ? '输出中'
                            : '已断开'
                        : timer.done
                          ? '已完成'
                          : timer.timing
                            ? '计时中'
                            : '未计时'}
                </span>
              </div>
            ))
          )}
        </div>

        <div className="lm-sim__timers" data-panel="pid">
          <h3 className="lm-sim__io-title">
            PID 功能块
            <span className="lm-sim__io-hint">
              {sim.pids.length === 0 ? '当前项目没有 PID' : '条件积分抗饱和 · 输出限幅'}
            </span>
          </h3>
          {sim.pids.length === 0 ? (
            <p className="lm-sim__empty">从元件库插入 PID，或载入「恒温箱 PID 调温」模板</p>
          ) : (
            sim.pids.map((pid) => (
              <div key={pid.address} className={`lm-pid${pid.mode === 'manual' ? ' is-manual' : ''}`} data-pid={pid.address}>
                <div className="lm-pid__head">
                  <span className="lm-pid__addr">{pid.address}</span>
                  <span className={`lm-pid__mode${pid.mode === 'auto' ? ' is-auto' : ''}`}>
                    {pid.mode === 'auto' ? '自动' : '手动'}
                  </span>
                  {pid.saturated ? <span className="lm-pid__sat">限幅</span> : null}
                </div>
                <div className="lm-pid__row">
                  <span>SP {pid.sp}</span>
                  <span>PV {pid.pv}</span>
                  <span>误差 {pid.error}</span>
                  <span>MV {pid.mv}</span>
                </div>
                <div className="lm-pid__track" aria-hidden="true">
                  <span className="lm-pid__fill" style={{ width: `${toPercent(pid.mv, 100)}%` }} />
                </div>
                <div className="lm-pid__row lm-pid__row--muted">
                  <span>P {pid.p.toFixed(2)}</span>
                  <span>I {pid.i.toFixed(2)}</span>
                  <span>D {pid.d.toFixed(2)}</span>
                  <span>{pid.sampled ? '本拍采样' : '保持输出'}</span>
                </div>
              </div>
            ))
          )}
        </div>

        {!isMobile ? (
          <Suspense fallback={null}>
            <BlindBoxDrawer />
          </Suspense>
        ) : null}
        <Suspense fallback={null}>
          <DebriefModal />
        </Suspense>
      </div>
    </Panel>
  );
}

export default SimulationPanel;
