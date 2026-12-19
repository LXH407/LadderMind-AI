/**
 * 工程视图 · 版本比较。
 *
 * 「保存版本」把当前项目的梯级 / 变量 / 指纹存成本地快照（最多 10 个），
 * 「比较版本」可对比两个快照或「当前项目 vs 某版本」，差异复用行级 diff 渲染。
 * 恢复版本必须二次确认，且只替换梯级 / 变量，不改动当前项目身份与名称。
 */
import { useEffect, useMemo, useState } from 'react';
import Badge from '../../components/common/Badge';
import type { LadderProject } from '../../types';
import { compileProject } from '../../compiler';
import { applyProject, toast } from '../../store/actions';
import { useStoreSelector } from '../../store/hooks';
import { projectStore } from '../../store/projectStore';
import { deleteVersion, saveVersion, versionStore, type ProjectVersion } from '../../store/versionStore';
import { downloadJson, sanitizeFilename } from '../../utils/download';
import { nowIso } from '../../utils/time';
import type { CompilerSnapshot } from './useCompilerArtifact';
import {
  compareProjectSides,
  serializeComparison,
  shortFingerprint,
  type ChangeKind,
  type ProjectSide,
  type VersionComparison,
} from './versionDiff';

const CURRENT = 'current';

const KIND_LABEL: Record<ChangeKind, string> = { add: '新增', remove: '删除', change: '修改' };

function formatMoment(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const pad = (value: number) => value.toString().padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function versionLabel(version: ProjectVersion, index: number): string {
  return `${version.note || `版本 ${index + 1}`} · ${formatMoment(version.savedAt)}`;
}

function cloneRungsAndVariables(project: LadderProject): Pick<LadderProject, 'rungs' | 'variables'> {
  return JSON.parse(JSON.stringify({ rungs: project.rungs, variables: project.variables })) as Pick<
    LadderProject,
    'rungs' | 'variables'
  >;
}

function compileSide(project: LadderProject): ProjectSide {
  const result = compileProject(project);
  return { project, fingerprint: result.fingerprint, instrCount: result.stats.instrCount };
}

interface VersionPanelProps {
  project: LadderProject;
  artifact: CompilerSnapshot;
}

/** 版本列表 + 比较 + 恢复确认 + 导出 JSON */
export function VersionPanel({ project, artifact }: VersionPanelProps) {
  const versions = useStoreSelector(versionStore, (state) => state.versions);
  const [note, setNote] = useState('');
  const [leftId, setLeftId] = useState<string>(versions[0]?.id ?? CURRENT);
  const [rightId, setRightId] = useState<string>(CURRENT);
  const [pendingRestore, setPendingRestore] = useState<ProjectVersion | null>(null);

  // 版本被删 / 首次进入时把选择修正到有效值
  useEffect(() => {
    if (leftId !== CURRENT && !versions.some((version) => version.id === leftId)) {
      setLeftId(versions[0]?.id ?? CURRENT);
    }
    if (rightId !== CURRENT && !versions.some((version) => version.id === rightId)) {
      setRightId(CURRENT);
    }
  }, [versions, leftId, rightId]);

  const currentSide: ProjectSide = useMemo(
    () => ({ project, fingerprint: artifact.result.fingerprint, instrCount: artifact.result.stats.instrCount }),
    [project, artifact],
  );

  const comparison: VersionComparison | null = useMemo(() => {
    if (versions.length === 0) return null;
    if (leftId === rightId) return null;
    const leftVersion = versions.find((version) => version.id === leftId);
    const rightVersion = versions.find((version) => version.id === rightId);
    if (leftId !== CURRENT && !leftVersion) return null;
    if (rightId !== CURRENT && !rightVersion) return null;
    const before = leftId === CURRENT ? currentSide : compileSide(leftVersion!.project);
    const after = rightId === CURRENT ? currentSide : compileSide(rightVersion!.project);
    return compareProjectSides(before, after);
  }, [versions, leftId, rightId, currentSide]);

  const leftLabel =
    leftId === CURRENT ? '当前项目' : versions.find((version) => version.id === leftId)?.note || '所选版本';
  const rightLabel =
    rightId === CURRENT ? '当前项目' : versions.find((version) => version.id === rightId)?.note || '所选版本';

  const handleSave = () => {
    // 快照的指纹必须与快照内容同源：直接编译当前项目，避免 300ms 防抖窗口里取到上一版指纹
    const fingerprint = compileProject(project).fingerprint;
    const saved = saveVersion(project, note, fingerprint);
    setNote('');
    setLeftId(saved.id);
    setRightId(CURRENT);
    toast('success', `已保存版本${saved.note ? `「${saved.note}」` : ''}（本地最多 10 个）`);
  };

  const handleRestore = (version: ProjectVersion) => {
    const current = projectStore.getState().project;
    const content = cloneRungsAndVariables(version.project);
    applyProject({ ...current, ...content, updatedAt: nowIso() }, 'local');
    setPendingRestore(null);
    toast('success', `已恢复版本${version.note ? `「${version.note}」` : ''}，仿真已复位`);
  };

  return (
    <section className="lm-eng__panel lm-eng__versions" data-panel="versions">
      <div className="lm-eng__toolbar lm-eng__ver-toolbar">
        <input
          className="lm-eng__input"
          value={note}
          placeholder={`版本备注（默认「版本 ${versions.length + 1}」）`}
          aria-label="版本备注"
          maxLength={40}
          onChange={(event) => setNote(event.target.value)}
        />
        <button type="button" className="lm-eng__btn lm-eng__btn--primary" onClick={handleSave}>
          保存版本
        </button>
        <span className="lm-eng__count">
          已保存 {versions.length} / 10 个（localStorage，不写入项目文件）
        </span>
      </div>

      <div className="lm-eng__ver-list" role="list" aria-label="已保存版本">
        {versions.length === 0 ? (
          <p className="lm-eng__empty-text">还没有版本快照。先「保存版本」，再改几个梯级，就能比较差异。</p>
        ) : (
          versions.map((version, index) => (
            <article className="lm-eng__ver-item" key={version.id} data-version-id={version.id} role="listitem">
              <div className="lm-eng__ver-head">
                <span className="lm-eng__ver-title">{version.note || `版本 ${versions.length - index}`}</span>
                <span className="lm-eng__ver-time">{formatMoment(version.savedAt)}</span>
                <Badge tone="neutral">指纹 {shortFingerprint(version.fingerprint)}</Badge>
                <span className="lm-eng__ver-meta">
                  {version.project.rungs.length} 梯级 · {version.project.variables.length} 变量
                </span>
              </div>
              <div className="lm-eng__ver-actions">
                <button
                  type="button"
                  className={`lm-eng__btn${leftId === version.id ? ' is-active' : ''}`}
                  aria-pressed={leftId === version.id}
                  onClick={() => setLeftId(version.id)}
                >
                  设为 A
                </button>
                <button
                  type="button"
                  className={`lm-eng__btn${rightId === version.id ? ' is-active' : ''}`}
                  aria-pressed={rightId === version.id}
                  onClick={() => setRightId(version.id)}
                >
                  设为 B
                </button>
                <button type="button" className="lm-eng__btn lm-eng__btn--danger" onClick={() => setPendingRestore(version)}>
                  恢复此版本
                </button>
                <button type="button" className="lm-eng__btn" onClick={() => deleteVersion(version.id)}>
                  删除
                </button>
              </div>
            </article>
          ))
        )}
      </div>

      <div className="lm-eng__cmp">
        <div className="lm-eng__cmp-controls">
          <label className="lm-eng__field">
            <span className="lm-eng__field-label">左侧（A）</span>
            <select
              className="lm-eng__select"
              aria-label="选择左侧版本"
              value={leftId}
              onChange={(event) => setLeftId(event.target.value)}
            >
              <option value={CURRENT}>当前项目</option>
              {versions.map((version, index) => (
                <option value={version.id} key={version.id}>
                  {versionLabel(version, index)}
                </option>
              ))}
            </select>
          </label>
          <label className="lm-eng__field">
            <span className="lm-eng__field-label">右侧（B）</span>
            <select
              className="lm-eng__select"
              aria-label="选择右侧版本"
              value={rightId}
              onChange={(event) => setRightId(event.target.value)}
            >
              <option value={CURRENT}>当前项目</option>
              {versions.map((version, index) => (
                <option value={version.id} key={version.id}>
                  {versionLabel(version, index)}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="lm-eng__btn"
            disabled={!comparison}
            onClick={() => {
              if (!comparison) return;
              const stamp = nowIso().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
              downloadJson(`${sanitizeFilename(project.name)}-compare-${stamp}.json`, serializeComparison(comparison, {
                beforeLabel: leftLabel,
                afterLabel: rightLabel,
                generatedAt: nowIso(),
                projectName: project.name,
              }));
            }}
          >
            导出比较结果 JSON
          </button>
        </div>

        {versions.length === 0 ? (
          <p className="lm-eng__empty-text">保存至少一个版本后即可比较。</p>
        ) : leftId === rightId ? (
          <p className="lm-eng__empty-text">左右两侧选择了同一项，请换一个版本或改为「当前项目」。</p>
        ) : !comparison ? (
          <p className="lm-eng__empty-text">无法读取所选版本。</p>
        ) : (
          <ComparisonView comparison={comparison} leftLabel={leftLabel} rightLabel={rightLabel} />
        )}
      </div>

      {pendingRestore ? (
        <div className="lm-eng__confirm" role="alertdialog" aria-modal="true" aria-labelledby="lm-eng-confirm-title">
          <div className="lm-eng__confirm-card">
            <h3 id="lm-eng-confirm-title">恢复此版本？</h3>
            <p className="lm-eng__confirm-text">
              将用版本「{pendingRestore.note || '未命名'}」的 <strong>{pendingRestore.project.rungs.length} 个梯级</strong>与{' '}
              <strong>{pendingRestore.project.variables.length} 个变量</strong>覆盖当前项目的梯级与变量，并复位仿真。
              当前未保存的修改不会自动另存，建议先「保存版本」。
            </p>
            <div className="lm-eng__confirm-actions">
              <button type="button" className="lm-eng__btn" onClick={() => setPendingRestore(null)} autoFocus>
                取消
              </button>
              <button
                type="button"
                className="lm-eng__btn lm-eng__btn--danger"
                onClick={() => handleRestore(pendingRestore)}
              >
                确认恢复
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}

function Counters({
  label,
  statKey,
  counts,
}: {
  label: string;
  statKey: 'rung' | 'variable';
  counts: { added: number; removed: number; changed: number };
}) {
  return (
    <div className="lm-eng__cmp-block">
      <span className="lm-eng__cmp-label">{label}</span>
      <span className="lm-eng__stat-chip lm-eng__stat-chip--add" data-stat={`${statKey}-add`}>
        +{counts.added}
      </span>
      <span className="lm-eng__stat-chip lm-eng__stat-chip--remove" data-stat={`${statKey}-remove`}>
        -{counts.removed}
      </span>
      <span className="lm-eng__stat-chip lm-eng__stat-chip--change" data-stat={`${statKey}-change`}>
        ~{counts.changed}
      </span>
    </div>
  );
}

function ComparisonView({
  comparison,
  leftLabel,
  rightLabel,
}: {
  comparison: VersionComparison;
  leftLabel: string;
  rightLabel: string;
}) {
  const { summary } = comparison;
  const deltaText = summary.instrDelta === 0 ? '±0' : summary.instrDelta > 0 ? `+${summary.instrDelta}` : `${summary.instrDelta}`;
  return (
    <div className="lm-eng__cmp-result" data-compare-result="ready">
      <p className="lm-eng__cmp-headline">
        {leftLabel} → {rightLabel}
      </p>
      <div className="lm-eng__cmp-summary">
        <Counters label="梯级" statKey="rung" counts={summary.rungs} />
        <Counters label="变量" statKey="variable" counts={summary.variables} />
        <div className="lm-eng__cmp-block">
          <span className="lm-eng__cmp-label">指令条数</span>
          <span className="lm-eng__mono" data-stat="instr-compare">
            {summary.instrBefore} → {summary.instrAfter}（{deltaText}）
          </span>
        </div>
        <div className="lm-eng__cmp-block">
          <span className="lm-eng__cmp-label">指纹</span>
          <span className="lm-eng__mono" data-stat="fingerprint-compare">
            {shortFingerprint(summary.fingerprintBefore)} / {shortFingerprint(summary.fingerprintAfter)}
          </span>
          <Badge tone={summary.fingerprintSame ? 'success' : 'warning'}>
            {summary.fingerprintSame ? '指纹相同' : '指纹不同'}
          </Badge>
        </div>
      </div>

      <div className="lm-eng__changes">
        {comparison.rungs.length === 0 ? (
          <p className="lm-eng__empty-text">梯级没有差异。</p>
        ) : (
          comparison.rungs.map((change) => (
            <article className={`lm-eng__change lm-eng__change--${change.kind}`} key={change.key} data-change={change.kind}>
              <header className="lm-eng__change-head">
                <span className={`lm-eng__badge lm-eng__badge--${change.kind}`}>{KIND_LABEL[change.kind]}</span>
                <span className="lm-eng__change-label">{change.label}</span>
                {change.meta ? <span className="lm-eng__change-meta">{change.meta}</span> : null}
              </header>
              <div className="lm-eng__diff">
                {change.lines.map((line, index) => (
                  <div key={`${change.key}-${index}`} className={`lm-eng__diff-line lm-eng__diff-line--${line.kind}`}>
                    <span className="lm-eng__diff-sign" aria-hidden="true">
                      {line.kind === 'add' ? '+' : line.kind === 'remove' ? '-' : ' '}
                    </span>
                    <span className="lm-eng__diff-text">{line.text}</span>
                  </div>
                ))}
              </div>
            </article>
          ))
        )}

        <h4 className="lm-eng__changes-title">变量差异（{comparison.variables.length}）</h4>
        {comparison.variables.length === 0 ? (
          <p className="lm-eng__empty-text">变量没有差异。</p>
        ) : (
          comparison.variables.map((change) => (
            <article className={`lm-eng__change lm-eng__change--${change.kind}`} key={change.key} data-change={change.kind}>
              <header className="lm-eng__change-head">
                <span className={`lm-eng__badge lm-eng__badge--${change.kind}`}>{KIND_LABEL[change.kind]}</span>
                <span className="lm-eng__change-label">{change.label}</span>
                {change.meta ? <span className="lm-eng__change-meta">{change.meta}</span> : null}
              </header>
              <div className="lm-eng__diff">
                {change.lines.map((line, index) => (
                  <div key={`${change.key}-${index}`} className={`lm-eng__diff-line lm-eng__diff-line--${line.kind}`}>
                    <span className="lm-eng__diff-sign" aria-hidden="true">
                      {line.kind === 'add' ? '+' : line.kind === 'remove' ? '-' : ' '}
                    </span>
                    <span className="lm-eng__diff-text">{line.text}</span>
                  </div>
                ))}
              </div>
            </article>
          ))
        )}
      </div>
    </div>
  );
}

export default VersionPanel;
