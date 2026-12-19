import { useCallback, useMemo, useState, type ReactNode } from 'react';
import type {
  AICard,
  AIDiff,
  CodeCard,
  DiagnosisCard,
  PredictCard,
  SimExplainCard,
  SimVerdict,
} from '../../types';
import { useFormatAddress, useLocalizeAddressText } from '../../hooks/useAddressDisplay';
import { useStoreSelector } from '../../store/hooks';
import { simStore } from '../../store/simStore';
import type { SimState } from '../../types';
import { describeRungElements } from '../../ai/ladderText';

/* ============================ 公共外壳 ============================ */

const LEVEL_LABEL: Record<'error' | 'warning' | 'info', string> = {
  error: '错误',
  warning: '警告',
  info: '提示',
};

interface CardShellProps {
  kind: AICard['cardType'];
  level?: 'error' | 'warning' | 'info';
  title: string;
  badge?: string;
  applyState: AICard['applyState'];
  footer?: ReactNode;
  children: ReactNode;
}

const APPLY_LABEL: Record<AICard['applyState'], string | null> = {
  idle: null,
  previewing: '预览中',
  applied: '已应用',
  rejected: '已取消',
  stale: '已过期',
};

function CardShell({ kind, level, title, badge, applyState, footer, children }: CardShellProps) {
  const stateLabel = APPLY_LABEL[applyState];
  return (
    <section className={`lm-card lm-card--${kind}${level ? ` lm-card--${level}` : ''}`} aria-label={title}>
      <header className="lm-card__head">
        <span className="lm-card__kind">{KIND_LABEL[kind]}</span>
        {level ? <span className={`lm-card__level lm-card__level--${level}`}>{LEVEL_LABEL[level]}</span> : null}
        <span className="lm-card__title" title={title}>
          {title}
        </span>
        {badge ? <span className="lm-card__badge">{badge}</span> : null}
        {stateLabel ? <span className="lm-card__state">{stateLabel}</span> : null}
      </header>
      <div className="lm-card__body">{children}</div>
      {footer ? <footer className="lm-card__foot">{footer}</footer> : null}
    </section>
  );
}

const KIND_LABEL: Record<AICard['cardType'], string> = {
  code: '代码卡',
  diagnosis: '诊断卡',
  predict: '预测卡',
  'sim-explain': '仿真解释卡',
};

/* ============================ 复制 ============================ */

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const area = document.createElement('textarea');
      area.value = text;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand('copy');
      area.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

/* ============================ 代码卡 ============================ */

export interface CardCallbacks {
  onOpenDiff: (diff: AIDiff) => void;
  onLocate: (card: DiagnosisCard) => void;
}

export function CodeCardView({ card, onOpenDiff }: { card: CodeCard; onOpenDiff: CardCallbacks['onOpenDiff'] }) {
  const [copied, setCopied] = useState(false);
  const lineCount = card.code.split('\n').length;
  const canApply = Boolean(card.diff);

  return (
    <CardShell
      kind="code"
      title={card.title ?? `${card.language === 'st' ? 'ST' : '梯形图描述'} · ${lineCount} 行`}
      badge={card.language === 'st' ? 'ST' : 'LADDER'}
      applyState={card.applyState}
      footer={
        <>
          <button
            type="button"
            className="lm-btn lm-btn--secondary lm-btn--sm"
            onClick={async () => {
              const ok = await copyText(card.code);
              setCopied(ok);
              window.setTimeout(() => setCopied(false), 1600);
            }}
          >
            {copied ? '已复制' : '复制'}
          </button>
          <button
            type="button"
            className="lm-btn lm-btn--secondary lm-btn--sm"
            disabled={!canApply}
            title={canApply ? '把这份代码转成梯形图（Diff 预览后写入）' : '本卡没有可写入的梯级差异'}
            onClick={() => card.diff && onOpenDiff(card.diff)}
          >
            转梯形图
          </button>
          <button
            type="button"
            className="lm-btn lm-btn--primary lm-btn--sm"
            disabled={!canApply}
            title={canApply ? '先预览 Diff，确认后写入左窗口' : '本卡不带 Diff，无法直接应用'}
            onClick={() => card.diff && onOpenDiff(card.diff)}
          >
            应用到左窗口
          </button>
        </>
      }
    >
      <pre className="lm-card__code">
        <code>{card.code}</code>
      </pre>
    </CardShell>
  );
}

/* ============================ 诊断卡 ============================ */

export function DiagnosisCardView({
  card,
  onOpenDiff,
  onLocate,
}: {
  card: DiagnosisCard;
  onOpenDiff: CardCallbacks['onOpenDiff'];
  onLocate: CardCallbacks['onLocate'];
}) {
  const canFix = Boolean(card.diff && card.diff.ops.length > 0);
  const localize = useLocalizeAddressText();
  return (
    <CardShell
      kind="diagnosis"
      level={card.level}
      title={localize(card.title)}
      badge={card.rungIndex ? `R${card.rungIndex}` : '全局'}
      applyState={card.applyState}
      footer={
        <>
          <button
            type="button"
            className="lm-btn lm-btn--secondary lm-btn--sm"
            disabled={!card.target?.rungId && !card.rungIndex}
            onClick={() => onLocate(card)}
          >
            定位
          </button>
          <button
            type="button"
            className="lm-btn lm-btn--primary lm-btn--sm"
            disabled={!canFix}
            title={canFix ? '先预览 Diff，确认后写入左窗口' : '该问题没有可自动应用的补丁，请人工确认'}
            onClick={() => card.diff && onOpenDiff(card.diff)}
          >
            一键修复
          </button>
          {card.ruleId ? <span className="lm-card__rule">规则 {card.ruleId}</span> : null}
        </>
      }
    >
      <dl className="lm-card__fields">
        <div className="lm-card__field">
          <dt>所在梯级</dt>
          <dd>{card.rungIndex ? `R${card.rungIndex}` : '与具体梯级无关'}</dd>
        </div>
        <div className="lm-card__field">
          <dt>原因</dt>
          <dd>{localize(card.reason)}</dd>
        </div>
        <div className="lm-card__field">
          <dt>修复建议</dt>
          <dd>{localize(card.suggestion)}</dd>
        </div>
      </dl>
    </CardShell>
  );
}

/* ============================ 预测卡 ============================ */

export function PredictCardView({ card, onOpenDiff }: { card: PredictCard; onOpenDiff: CardCallbacks['onOpenDiff'] }) {
  const format = useFormatAddress();
  const preview = card.rungSuggestion ? describeRungElements(card.rungSuggestion.elements) : '';
  const variableTags = useMemo(() => {
    const tags: string[] = [];
    card.diff?.ops.forEach((op) => {
      if (op.type === 'add-variable') tags.push(`${format(op.variable.address)} ${op.variable.name}`);
    });
    if (tags.length === 0 && card.variableSuggestion) {
      tags.push(`${format(card.variableSuggestion.address)} ${card.variableSuggestion.name}`);
    }
    return tags;
  }, [card, format]);
  const canApply = Boolean(card.diff && card.diff.ops.length > 0);

  return (
    <CardShell
      kind="predict"
      title={card.title}
      badge={card.mode === 'next-rung' ? '下一梯级' : '变量声明'}
      applyState={card.applyState}
      footer={
        <>
          <button
            type="button"
            className="lm-btn lm-btn--primary lm-btn--sm"
            disabled={!canApply}
            title={canApply ? '先预览 Diff，确认后插入' : '该建议没有可应用的变更'}
            onClick={() => card.diff && onOpenDiff(card.diff)}
          >
            {card.mode === 'next-rung' ? '采纳并插入' : '采纳并声明'}
          </button>
          {card.diff?.stats ? (
            <span className="lm-card__stats">
              +{card.diff.stats.added} / -{card.diff.stats.removed} / ~{card.diff.stats.changed}
            </span>
          ) : null}
        </>
      }
    >
      {preview ? (
        <div className="lm-card__rung">
          <span className="lm-card__rung-index">
            R{(card.rungSuggestion?.order ?? 0) || '-'}
          </span>
          <span className="lm-card__rung-body">{preview}</span>
        </div>
      ) : null}
      {variableTags.length > 0 ? (
        <div className="lm-card__tags">
          {variableTags.map((tag) => (
            <span key={tag} className="lm-card__tag">
              {tag}
            </span>
          ))}
        </div>
      ) : null}
      <p className="lm-card__rationale">{card.rationale}</p>
    </CardShell>
  );
}

/* ============================ 仿真解释卡 ============================ */

const VERDICT_LABEL: Record<SimVerdict, string> = { pass: '排除', fail: '命中', check: '核对' };

export function SimExplainCardView({ card }: { card: SimExplainCard }) {
  const format = useFormatAddress();
  const addresses = card.refs.map((ref) => ref.address);
  const selectSignature = useCallback(
    (state: SimState) => addresses.map((address) => String(state.values[address] ?? '')).join('|'),
    // addresses 由卡片自身决定，卡片不变时引用稳定
    [addresses.join(',')],
  );
  const signature = useStoreSelector(simStore, selectSignature);
  const liveValues = signature ? signature.split('|') : [];

  const renderValue = (address: string, original: boolean | number) => {
    const index = addresses.indexOf(address);
    const raw = index >= 0 ? liveValues[index] : undefined;
    if (raw === undefined || raw === '') return original ? '1' : '0';
    if (raw === 'true') return '1';
    if (raw === 'false') return '0';
    return `${raw}ms`;
  };

  return (
    <CardShell
      kind="sim-explain"
      title={card.title ?? '仿真解释'}
      badge="实时值"
      applyState={card.applyState}
      footer={
        <span className="lm-card__stats">
          {card.snapshot
            ? `第 ${card.snapshot.scanCount} 次扫描 · ${card.snapshot.cycleMs}ms/周期`
            : '仿真快照缺失'}
        </span>
      }
    >
      <div className="lm-card__chips">
        {card.refs.map((ref) => (
          <span key={ref.address} className={`lm-card__chip${ref.key ? ' is-key' : ''}`}>
            <span className="lm-card__chip-addr">{format(ref.address)}</span>
            <span className="lm-card__chip-value">{renderValue(ref.address, ref.value)}</span>
            <span className="lm-card__chip-name">{ref.name}</span>
          </span>
        ))}
      </div>
      <p className="lm-card__conclusion">{card.conclusion}</p>
      {card.checkOrder && card.checkOrder.length > 0 ? (
        <ol className="lm-card__check">
          {card.checkOrder.map((step) => (
            <li key={`${step.step}-${step.address}`} className={`lm-card__check-row is-${step.verdict}`}>
              <span className="lm-card__check-step">{step.step}</span>
              <span className="lm-card__check-addr">{format(step.address)}</span>
              <span className="lm-card__check-value">{renderValue(step.address, step.value)}</span>
              <span className={`lm-card__check-verdict is-${step.verdict}`}>{VERDICT_LABEL[step.verdict]}</span>
              <span className="lm-card__check-note">{step.note}</span>
            </li>
          ))}
        </ol>
      ) : null}
    </CardShell>
  );
}

/* ============================ 分发 ============================ */

export function AICardView({
  card,
  callbacks,
}: {
  card: AICard;
  callbacks: CardCallbacks;
}) {
  switch (card.cardType) {
    case 'code':
      return <CodeCardView card={card} onOpenDiff={callbacks.onOpenDiff} />;
    case 'diagnosis':
      return <DiagnosisCardView card={card} onOpenDiff={callbacks.onOpenDiff} onLocate={callbacks.onLocate} />;
    case 'predict':
      return <PredictCardView card={card} onOpenDiff={callbacks.onOpenDiff} />;
    case 'sim-explain':
      return <SimExplainCardView card={card} />;
    default:
      return null;
  }
}
