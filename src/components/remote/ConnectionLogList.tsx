import { useLocalizeAddressText } from '../../hooks/useAddressDisplay';
import { useStoreSelector } from '../../store/hooks';
import { logStore } from '../../store/logStore';
import { formatClock } from '../../utils/time';
import type { EmergencyStopRecord, OperationLog } from '../../types';

const ACTOR_LABELS: Record<OperationLog['actor'], string> = {
  local: '本机',
  remote: '手机远程',
  ai: 'AI',
  system: '系统',
};

const RESULT_LABELS: Record<OperationLog['result'], string> = {
  success: '成功',
  failed: '失败',
  rejected: '拒绝',
};

interface ConnectionLogListProps {
  limit?: number;
  compact?: boolean;
  className?: string;
}

function EstopRow({ record }: { record: EmergencyStopRecord }) {
  const localize = useLocalizeAddressText();
  return (
    <li className="lm-logline lm-logline--estop">
      <span className="lm-logline__time">{formatClock(record.at)}</span>
      <span className="lm-logline__action">急停</span>
      <span className="lm-logline__detail">
        {record.source === 'remote' ? '手机远程' : '电脑端本地'}
        {record.pairingCode ? ` · 配对码 ${record.pairingCode}` : ''}
        {record.commandId ? ` · 指令 ${record.commandId}` : ''}
        {` · 扫描 #${record.snapshot.scanCount}`}
        {record.snapshot.activeOutputs.length > 0
          ? ` · 得电输出 ${localize(record.snapshot.activeOutputs.join('/'))}`
          : ' · 无输出得电'}
      </span>
      <span className="lm-logline__result">
        {record.releasedAt
          ? `${record.releasedBy === 'remote' ? '远程' : '本机'}解除 ${formatClock(record.releasedAt)}`
          : '未解除'}
      </span>
    </li>
  );
}

/** 连接日志：指令 / 配对 / 权限 / 急停，急停单独分组 */
export function ConnectionLogList({ limit = 8, compact = false, className }: ConnectionLogListProps) {
  const logs = useStoreSelector(logStore, (state) => state.logs);
  const estops = useStoreSelector(logStore, (state) => state.estops);
  const localize = useLocalizeAddressText();
  const recentLogs = logs.slice(-limit).reverse();
  const recentEstops = estops.slice(-3).reverse();

  return (
    <div className={`lm-loglist${compact ? ' lm-loglist--compact' : ''}${className ? ` ${className}` : ''}`}>
      <ul className="lm-loglist__items">
        {recentLogs.length === 0 ? (
          <li className="lm-loglist__empty">暂无连接日志</li>
        ) : (
          recentLogs.map((entry) => (
            <li key={entry.id} className={`lm-logline lm-logline--${entry.result}`}>
              <span className="lm-logline__time">{formatClock(entry.at)}</span>
              <span className="lm-logline__action">{ACTOR_LABELS[entry.actor]}</span>
              <span className="lm-logline__detail">{localize(entry.detail)}</span>
              <span className="lm-logline__result">{RESULT_LABELS[entry.result]}</span>
            </li>
          ))
        )}
      </ul>

      {recentEstops.length > 0 ? (
        <div className="lm-loglist__estop">
          <h4>急停审计（{estops.length} 条）</h4>
          <ul className="lm-loglist__items">
            {recentEstops.map((record) => (
              <EstopRow key={record.id} record={record} />
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

export default ConnectionLogList;
