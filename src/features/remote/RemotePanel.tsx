import { useMemo, useRef, useState } from 'react';
import './remote.css';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import Panel from '../../components/layout/Panel';
import ClientPairPanel from '../../components/remote/ClientPairPanel';
import ConnectionLogList from '../../components/remote/ConnectionLogList';
import { IconPause, IconPlay, IconReset, IconStep, IconStop } from '../../components/icons';
import type {
  RemoteCommandPayloadMap,
  RemoteWireCommandType,
  VariableArea,
  VariableOrigin,
  VariableType,
} from '../../types';
import { ORIGIN_LABELS, SIM_STATUS_LABELS } from '../../constants/addresses';
import { toast } from '../../store/actions';
import { useFormatAddress, useLocalizeAddressText } from '../../hooks/useAddressDisplay';
import { useStoreSelector } from '../../store/hooks';
import { projectStore } from '../../store/projectStore';
import { remoteStore } from '../../store/remoteStore';
import { selectVariableRows } from '../../store/selectors';
import { simStore } from '../../store/simStore';
import { requestRemoteControl, sendRemoteCommand } from '../../remote/session';
import { formatClock } from '../../utils/time';

interface VarView {
  address: string;
  name: string;
  area: VariableArea;
  dataType: VariableType;
  value: boolean | number;
  origin: VariableOrigin;
  forced: boolean;
  remoteWritable: boolean;
}

const TRANSPORT_LABELS: Record<string, string> = {
  mqtt: 'MQTT over WebSocket',
  broadcast: '演示模式（本地）· 同浏览器通道',
  'local-demo': '本地演示（无对端）',
};

function formatVarValue(view: VarView): string {
  if (view.dataType === 'TIMER') return `${Math.round(Number(view.value))}ms`;
  return Boolean(view.value) ? '1' : '0';
}

/** 移动端「远程控制」页：连接状态 / 配对 / 变量监控 / 控制 / AI 提醒 / 权限 / 连接日志 */
export function RemotePanel() {
  const project = useStoreSelector(projectStore, (state) => state.project);
  const sim = useStoreSelector(simStore, (state) => state);
  const session = useStoreSelector(remoteStore, (state) => state.session);
  const remoteVars = useStoreSelector(remoteStore, (state) => state.vars);
  const run = useStoreSelector(remoteStore, (state) => state.run);
  const projectSummary = useStoreSelector(remoteStore, (state) => state.projectSummary);
  const aiFeed = useStoreSelector(remoteStore, (state) => state.aiFeed);
  const sent = useStoreSelector(remoteStore, (state) => state.sent);
  const estop = useStoreSelector(remoteStore, (state) => state.estop);
  const format = useFormatAddress();
  const localize = useLocalizeAddressText();

  const [estopArming, setEstopArming] = useState(false);
  const estopTimer = useRef<number | undefined>(undefined);

  const isClient = session.role === 'client';
  const localDemo = session.transportId === 'local-demo';
  const connected = session.connection === 'connected' || session.connection === 'demo';

  const localRows = useMemo(() => selectVariableRows(project, sim), [project, sim]);
  const views: VarView[] = useMemo(() => {
    if (isClient && !localDemo && remoteVars) {
      return remoteVars.map((item) => ({
        address: item.address,
        name: item.name,
        area: item.area,
        dataType: item.dataType,
        value: item.value,
        origin: item.origin,
        forced: item.forced,
        remoteWritable: item.remoteWritable,
      }));
    }
    return localRows.map((row) => ({
      address: row.variable.address,
      name: row.variable.name,
      area: row.variable.area,
      dataType: row.variable.type,
      value: row.value,
      origin: row.origin,
      forced: row.forced,
      remoteWritable: row.variable.area === 'X' && row.variable.remoteState !== 'blocked',
    }));
  }, [isClient, localDemo, remoteVars, localRows]);

  const simStatus = run?.status ?? sim.status;
  const scanCount = run?.scanCount ?? sim.scanCount;
  const permission = session.permission;

  const issue = <T extends RemoteWireCommandType>(type: T, payload: RemoteCommandPayloadMap[T]) => {
    const result = sendRemoteCommand(type, payload);
    if (result === 'permission-required') {
      toast('info', '首次控制需电脑端确认，已发送控制权申请');
      requestRemoteControl();
      return result;
    }
    if (result === 'demo-local') {
      toast('warning', '当前为本地演示，指令不会影响电脑端');
    } else if (result === 'unavailable') {
      toast('warning', '远程会话未就绪，请先连接电脑端');
    }
    return result;
  };

  const beginEstop = () => {
    if (estopTimer.current) return;
    setEstopArming(true);
    estopTimer.current = window.setTimeout(() => {
      estopTimer.current = undefined;
      setEstopArming(false);
      issue('ESTOP', { reason: '手机远程急停' });
    }, 600);
  };

  const cancelEstop = () => {
    if (estopTimer.current) {
      window.clearTimeout(estopTimer.current);
      estopTimer.current = undefined;
    }
    setEstopArming(false);
  };

  const statusTone = !connected
    ? 'neutral'
    : session.connection === 'connected'
      ? 'success'
      : 'primary';
  const estopActive = estop.latched || simStatus === 'estopped';

  return (
    <Panel
      className="lm-panel--remote"
      title="远程控制"
      hint={isClient ? '手机端 · 远程 HMI' : '电脑端'}
      actions={
        <Badge tone={statusTone} dot>
          {connected ? (session.connection === 'connected' ? '已连接' : '演示模式（本地）') : '未连接'}
        </Badge>
      }
      footer={
        <div className="lm-remote__footer">
          <span>{TRANSPORT_LABELS[session.transportId] ?? session.transportId}</span>
          <span className="lm-remote__footer-right">演示用途 · 公共 MQTT 通道 · 请勿连接真实设备</span>
        </div>
      }
    >
      <div className="lm-remote">
        <section className="lm-remote__card">
          <header className="lm-remote__card-head">
            <h3>连接状态</h3>
            <Badge tone={statusTone} dot>
              {connected ? (session.connection === 'connected' ? '已连接' : '演示模式（本地）') : session.connection === 'connecting' ? '连接中' : '未连接'}
            </Badge>
          </header>
          <dl className="lm-remote__facts">
            <div>
              <dt>配对码</dt>
              <dd className="lm-mono">{session.pairingCode ?? '——'}</dd>
            </div>
            <div>
              <dt>通道</dt>
              <dd>{TRANSPORT_LABELS[session.transportId] ?? session.transportId}</dd>
            </div>
            <div>
              <dt>电脑端</dt>
              <dd>{session.peer?.deviceLabel ?? '——'}</dd>
            </div>
            <div>
              <dt>运行状态</dt>
              <dd>{SIM_STATUS_LABELS[simStatus]}</dd>
            </div>
            <div>
              <dt>扫描计数</dt>
              <dd className="lm-mono">#{scanCount}</dd>
            </div>
            <div>
              <dt>权限</dt>
              <dd>{permission === 'control' ? '可控制' : '只读（急停可用）'}</dd>
            </div>
          </dl>
          <p className="lm-remote__hint">{session.statusDetail}</p>
          {projectSummary ? (
            <p className="lm-remote__hint">
              电脑端项目：{projectSummary.name} · {projectSummary.rungCount} 梯级 · {projectSummary.variableCount} 变量
            </p>
          ) : null}
          {session.connection === 'demo' ? (
            <p className="lm-remote__demo">演示模式（本地）：MQTT 不可用，已通过本地通道连接，指令仍会同步到电脑端。</p>
          ) : null}
        </section>

        {!connected ? (
          <section className="lm-remote__card">
            <header className="lm-remote__card-head">
              <h3>配对码 / 扫码</h3>
              <Badge tone="neutral">6 位数字</Badge>
            </header>
            <ClientPairPanel />
          </section>
        ) : null}

        <section className="lm-remote__card">
          <header className="lm-remote__card-head">
            <h3>变量监控</h3>
            <span className="lm-remote__meta">{views.length} 个 · 横向可滚</span>
          </header>
          <div className="lm-vscroll" role="region" aria-label="远程变量监控" tabIndex={0}>
            <div className="lm-vscroll__inner">
              <div className="lm-vscroll__head">
                <span>地址</span>
                <span>名称</span>
                <span>值</span>
                <span>来源</span>
                <span>远程</span>
                <span>操作</span>
              </div>
              {views.map((view) => {
                const on = view.dataType === 'TIMER' ? Number(view.value) > 0 : Boolean(view.value);
                const canWrite = view.area === 'X' && view.remoteWritable;
                return (
                  <div key={view.address} className={`lm-vscroll__row${view.origin === 'mobile-remote' ? ' is-remote' : ''}`}>
                    <span className={`lm-addr lm-addr--${view.area.toLowerCase()}`}>{format(view.address)}</span>
                    <span className="lm-vscroll__name" title={view.name}>
                      {view.name}
                    </span>
                    <span className={`lm-value${on ? ' is-true' : ''}`}>{formatVarValue(view)}</span>
                    <span className={`lm-origin${view.origin === 'mobile-remote' ? ' is-remote' : ''}`}>
                      {ORIGIN_LABELS[view.origin]}
                    </span>
                    <span className="lm-vscroll__remote">{view.forced ? '强制' : view.remoteWritable ? '可写' : '只读'}</span>
                    <span>
                      {canWrite ? (
                        <button
                          type="button"
                          className="lm-vscroll__toggle"
                          aria-pressed={Boolean(view.value)}
                          onClick={() => issue('FORCE_INPUT', { address: view.address, value: !Boolean(view.value) })}
                          title={`${format(view.address)} 远程切换`}
                        >
                          {Boolean(view.value) ? '置 0' : '置 1'}
                        </button>
                      ) : (
                        <span className="lm-vscroll__toggle is-disabled">—</span>
                      )}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
          <p className="lm-remote__hint">输入区可远程写入，来源列会显示「手机远程」；输出区由扫描周期写入。</p>
        </section>

        <section className="lm-remote__card">
          <header className="lm-remote__card-head">
            <h3>运行控制</h3>
            <Badge tone={estopActive ? 'danger' : simStatus === 'running' ? 'success' : 'warning'} dot>
              {SIM_STATUS_LABELS[simStatus]}
            </Badge>
          </header>
          <div className="lm-remote__controls">
            <Button variant="primary" block icon={<IconPlay size={18} />} onClick={() => issue('START', {})}>
              启动
            </Button>
            <Button variant="secondary" block icon={<IconPause size={18} />} onClick={() => issue('PAUSE', {})}>
              暂停
            </Button>
            <Button variant="secondary" block icon={<IconStep size={18} />} onClick={() => issue('STEP', {})}>
              单步
            </Button>
            <Button variant="secondary" block icon={<IconReset size={18} />} onClick={() => issue('RESET', {})}>
              复位
            </Button>
            <button
              type="button"
              className={`lm-estop-btn${estopArming ? ' is-arming' : ''}`}
              onPointerDown={beginEstop}
              onPointerUp={cancelEstop}
              onPointerLeave={cancelEstop}
              onPointerCancel={cancelEstop}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') beginEstop();
              }}
              onKeyUp={cancelEstop}
              aria-label="急停（长按 600ms 确认）"
            >
              <IconStop size={20} />
              <span>{estopArming ? '保持 600ms 确认急停…' : '急停（长按）'}</span>
            </button>
          </div>
          <label className="lm-remote__scene">
            <span>切换示例场景</span>
            <select
              className="lm-remote__select"
              defaultValue=""
              onChange={(event) => {
                const value = event.target.value as 'motor' | 'conveyor' | 'trafficLight' | '';
                if (!value) return;
                issue('SET_SCENE', { scene: value });
                event.target.value = '';
              }}
            >
              <option value="" disabled>
                选择场景…
              </option>
              <option value="motor">电机正反转</option>
              <option value="conveyor">传送带延时停止</option>
              <option value="trafficLight">交通灯</option>
            </select>
          </label>
          <p className="lm-remote__hint">
            急停优先级最高，会抢占其他指令；只读会话也可急停。首次控制需电脑端确认一次（本会话有效）。
          </p>
        </section>

        <section className="lm-remote__card">
          <header className="lm-remote__card-head">
            <h3>权限状态</h3>
            <Badge tone={permission === 'control' ? 'success' : 'neutral'} dot>
              {permission === 'control' ? '可控制' : '只读'}
            </Badge>
          </header>
          {permission === 'readonly' ? (
            <Button size="md" block variant="secondary" onClick={() => requestRemoteControl()}>
              申请控制权（电脑端确认）
            </Button>
          ) : (
            <p className="lm-remote__hint">已获得控制权：本次配对会话内有效，电脑端可随时收回。</p>
          )}
          {estopActive ? <p className="lm-remote__demo">急停已锁存：启动 / 单步 / 复位会被电脑端拒绝，需在电脑端解除急停。</p> : null}
        </section>

        <section className="lm-remote__card">
          <header className="lm-remote__card-head">
            <h3>指令回执</h3>
            <Badge tone="neutral">{sent.length} 条</Badge>
          </header>
          {sent.length === 0 ? (
            <p className="lm-remote__hint">暂无指令。发送后会显示「已送达 / 已执行」。</p>
          ) : (
            <ul className="lm-remote__sent">
              {[...sent].reverse().slice(0, 5).map((item) => (
                <li key={item.id} className="lm-remote__sent-row" title={item.message}>
                  <span className="lm-mono">{formatClock(item.at)}</span>
                  <span className="lm-remote__sent-label">{item.label}</span>
                  <Badge
                    tone={
                      item.delivery === 'acked'
                        ? 'success'
                        : item.delivery === 'rejected' || item.delivery === 'failed'
                          ? 'danger'
                          : 'neutral'
                    }
                  >
                    {item.delivery === 'acked'
                      ? `已执行${item.latencyMs ? ` ${item.latencyMs}ms` : ''}`
                      : item.delivery === 'rejected'
                        ? '已拒绝'
                        : item.delivery === 'failed'
                          ? '未确认'
                          : item.delivery === 'sent'
                            ? '已送达'
                            : '发送中'}
                  </Badge>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="lm-remote__card">
          <header className="lm-remote__card-head">
            <h3>AI 诊断提醒</h3>
            <Badge tone="neutral">{aiFeed.length} 条</Badge>
          </header>
          {aiFeed.length === 0 ? (
            <p className="lm-remote__hint">暂无诊断。电脑端 Copilot 产生诊断后会推送到这里。</p>
          ) : (
            <ul className="lm-remote__ai">
              {[...aiFeed].reverse().map((item) => (
                <li key={item.messageId} className={`lm-remote__ai-row is-${item.level}`}>
                  <div className="lm-remote__ai-head">
                    <strong>{localize(item.title)}</strong>
                    <span className={`lm-remote__ai-level is-${item.level}`}>
                      {item.level === 'error' ? '严重' : item.level === 'warning' ? '警告' : '提示'}
                    </span>
                    {item.rungIndex !== null ? <span className="lm-remote__ai-rung">梯级 {item.rungIndex}</span> : null}
                  </div>
                  <span>{localize(item.summary)}</span>
                  {item.addresses.length > 0 ? (
                    <span className="lm-remote__ai-addrs">
                      {item.addresses.map((address) => (
                        <code key={`${item.messageId}-${address}`}>{format(address)}</code>
                      ))}
                    </span>
                  ) : null}
                  {item.suggestion ? <span className="lm-remote__ai-fix">建议：{localize(item.suggestion)}</span> : null}
                  <span className="lm-remote__ai-time">{formatClock(item.ts)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="lm-remote__card">
          <header className="lm-remote__card-head">
            <h3>连接日志</h3>
            <span className="lm-remote__meta">最近 8 条</span>
          </header>
          <ConnectionLogList limit={8} compact />
        </section>
      </div>
    </Panel>
  );
}

export default RemotePanel;
