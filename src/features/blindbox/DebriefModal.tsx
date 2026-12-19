import { useState } from 'react';
import { useFormatAddress } from '../../hooks/useAddressDisplay';
import { useStoreSelector } from '../../store/hooks';
import { blindBoxStore, closeDebrief, exportCurrentDebrief } from '../../store/blindBoxStore';
import type { DebriefReport } from '../../types/faults';

interface SectionProps {
  title: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
}

function Section({ title, defaultOpen = false, children }: SectionProps) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className={`lm-debrief__section${open ? ' is-open' : ''}`}>
      <button type="button" className="lm-debrief__section-head" onClick={() => setOpen((value) => !value)}>
        <span>{title}</span>
        <span aria-hidden="true">{open ? '−' : '+'}</span>
      </button>
      {open ? <div className="lm-debrief__section-body">{children}</div> : null}
    </section>
  );
}

function ScoreBar({ label, value, max, reason }: { label: string; value: number; max: number; reason: string }) {
  return (
    <div className="lm-debrief__score-row" title={reason}>
      <span className="lm-debrief__score-label">{label}</span>
      <span className="lm-debrief__score-track">
        <span className="lm-debrief__score-fill" style={{ width: `${Math.round((value / max) * 100)}%` }} />
      </span>
      <span className="lm-debrief__score-value">
        {value}/{max}
      </span>
      <span className="lm-debrief__score-reason">{reason}</span>
    </div>
  );
}

const GRADE_LABELS: Record<DebriefReport['score']['grade'], string> = {
  excellent: '优秀',
  good: '良好',
  pass: '合格',
  'needs-practice': '需要练习',
};

/** 复盘弹窗：六段式 + 四维评分 + 导出（结束训练后才解锁标准答案） */
export function DebriefModal() {
  const report = useStoreSelector(blindBoxStore, (state) => state.debrief);
  const open = useStoreSelector(blindBoxStore, (state) => state.debriefOpen);
  const format = useFormatAddress();
  if (!report || !open) return null;

  return (
    <div className="lm-debrief-overlay" role="dialog" aria-modal="true" aria-label="排障复盘">
      <div className="lm-debrief">
        <header className="lm-debrief__head">
          <div>
            <strong>排障复盘</strong>
            <span className="lm-debrief__meta">
              {report.projectName} · {new Date(report.createdAt).toLocaleString('zh-CN')}
            </span>
          </div>
          <button type="button" className="lm-debrief__close" aria-label="关闭复盘" onClick={closeDebrief}>
            ×
          </button>
        </header>

        <div className="lm-debrief__body">
          <div className="lm-debrief__score">
            <div className="lm-debrief__total">
              <span className="lm-debrief__total-value">{report.score.total}</span>
              <span className="lm-debrief__total-max">/ 100 · {GRADE_LABELS[report.score.grade]}</span>
            </div>
            <ScoreBar label="定位准确度" value={report.score.location} max={40} reason={report.score.reason.location} />
            <ScoreBar label="提问效率" value={report.score.questioning} max={25} reason={report.score.reason.questioning} />
            <ScoreBar label="观测充分性" value={report.score.observation} max={20} reason={report.score.reason.observation} />
            <ScoreBar label="耗时" value={report.score.efficiency} max={15} reason={report.score.reason.efficiency} />
            {report.integrity.forceMasked ? (
              <p className="lm-debrief__flag">! {report.integrity.note}</p>
            ) : null}
          </div>

          <Section title="一、现象描述" defaultOpen>
            <p>{report.phenomenon.summary}</p>
            <p className="lm-debrief__muted">
              首次异常：扫描 #{report.phenomenon.firstAnomalyScan ?? '—'}
            </p>
          </Section>

          <Section title="二、观测记录">
            {report.observations.length === 0 ? (
              <p className="lm-debrief__muted">本次没有记录到地址级观测。</p>
            ) : (
              report.observations.map((item) => (
                <div key={item.address} className="lm-debrief__obs">
                  <span className="lm-debrief__mono">{format(item.address)}</span>
                  <span className="lm-debrief__mono">
                    {item.samples.map((sample) => `#${sample.scanCount}=${String(sample.value)}`).join(' → ')}
                  </span>
                  <span className="lm-debrief__muted">{item.anomaly}</span>
                </div>
              ))
            )}
            {report.integrity.forceMasked ? (
              <p className="lm-debrief__muted">
                强制记录：{report.integrity.forcedInputs.map((item) => `${format(item.address)}×${item.times}`).join('、')}
              </p>
            ) : null}
          </Section>

          <Section title="三、假设列表">
            {report.hypotheses.length === 0 ? (
              <p className="lm-debrief__muted">未提交假设。</p>
            ) : (
              <ol className="lm-debrief__list">
                {report.hypotheses.map((item) => (
                  <li key={item.id}>
                    [{item.category}] {item.address ? format(item.address) : '—'} · {item.narrative}
                  </li>
                ))}
              </ol>
            )}
          </Section>

          <Section title="四、验证动作">
            {report.verifications.length === 0 ? (
              <p className="lm-debrief__muted">没有单步或强制记录。</p>
            ) : (
              <ul className="lm-debrief__list">
                {report.verifications.slice(-8).map((item, index) => (
                  <li key={`${item.at}-${index}`}>
                    <span className="lm-debrief__tag">{item.kind}</span>
                    {item.detail}
                  </li>
                ))}
              </ul>
            )}
          </Section>

          <Section title="五、根因">
            <p>学生表述：{report.rootCause.studentText}</p>
            <p>
              判定：{report.rootCause.verdict} · 标准答案类别 {report.rootCause.groundTruth.category} / 地址{' '}
              {format(report.rootCause.groundTruth.address)}
            </p>
            <p className="lm-debrief__muted">{report.rootCause.groundTruth.summary}</p>
          </Section>

          <Section title="六、正确修复">
            <p>{report.correctFix.summary}</p>
            <p className="lm-debrief__muted">
              验证方式：{report.correctFix.verifiedBy === 'rule-engine' ? '规则引擎复算 0 error' : '人工确认'}
            </p>
          </Section>

          <Section title="七、改进建议">
            <ul className="lm-debrief__list">
              {report.suggestions.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </Section>

          <Section title="八、扫描快照与时间线">
            <p className="lm-debrief__muted">
              快照 {report.scanSnapshots.length} 帧（≤12）· 时间线 {report.timeline.length} 条 · 单步{' '}
              {report.metrics.stepCount} 次 · 强制 {report.metrics.forceCount} 次 · 用时{' '}
              {Math.round(report.metrics.durationMs / 1000)}s
            </p>
            <ul className="lm-debrief__list lm-debrief__mono">
              {report.timeline.slice(-10).map((entry) => (
                <li key={entry.seq}>
                  #{entry.scanCount} {entry.kind} · {entry.detail}
                </li>
              ))}
            </ul>
          </Section>
        </div>

        <footer className="lm-debrief__foot">
          <span className="lm-debrief__flag">containsGroundTruth: true（仅用于教学留档）</span>
          <button type="button" className="lm-btn lm-btn--secondary lm-btn--sm" onClick={() => exportCurrentDebrief('txt')}>
            导出文本
          </button>
          <button type="button" className="lm-btn lm-btn--secondary lm-btn--sm" onClick={() => exportCurrentDebrief('json')}>
            导出 JSON
          </button>
          <button type="button" className="lm-btn lm-btn--primary lm-btn--sm" onClick={closeDebrief}>
            关闭
          </button>
        </footer>
      </div>
    </div>
  );
}

export default DebriefModal;
