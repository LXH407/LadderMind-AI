import { useEffect, useMemo, useRef, useState } from 'react';
import type { ConceptTagId, TutorSession } from '../../types';
import Button from '../../components/common/Button';
import { useStoreSelector } from '../../store/hooks';
import { projectStore } from '../../store/projectStore';
import { tutorStore } from '../../store/tutorStore';
import {
  beginTutorProbing,
  conceptTagsForProject,
  continuePausedTutor,
  detectConceptTags,
  discardTutorSession,
  exportAllBlindSpots,
  exportBlindSpot,
  finishTutorNow,
  flushPausedTutor,
  getConceptTag,
  hydrateTutor,
  isTagModelled,
  listConceptTags,
  openTutorSession,
  retryTutorSession,
  submitTutorExplanation,
  type OpenTutorInput,
} from '../../ai/tutor';
import BlindSpotCardView from './BlindSpotCardView';
import BlindSpotDrawer from './BlindSpotDrawer';
import TutorThread from './TutorThread';

const MAX_INPUT = 800;

/** 反向苏格拉底导师：AI 扮演学不懂的同学，学生负责解释 */
export function TutorPanel() {
  const session = useStoreSelector(tutorStore, (state) => state.session);
  const blindSpots = useStoreSelector(tutorStore, (state) => state.blindSpots);
  const busy = useStoreSelector(tutorStore, (state) => state.busy);
  const notice = useStoreSelector(tutorStore, (state) => state.notice);
  const drawerOpen = useStoreSelector(tutorStore, (state) => state.drawerOpen);
  const project = useStoreSelector(projectStore, (state) => state.project);
  const selectedRungId = useStoreSelector(projectStore, (state) => state.selectedRungId);

  const [input, setInput] = useState('');
  const [seed, setSeed] = useState('');
  const [tagChoice, setTagChoice] = useState<ConceptTagId>('interlock');
  const [expanded, setExpanded] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    hydrateTutor();
  }, []);

  const selectedOrder = project.rungs.find((rung) => rung.id === selectedRungId)?.order ?? null;
  const tags = useMemo(() => listConceptTags(), []);
  const detected = useMemo(() => conceptTagsForProject(project), [project]);
  const detectedAll = useMemo(() => detectConceptTags(project), [project]);
  const activeTag = session ? getConceptTag(session.tags[0]) : undefined;
  const card = session
    ? blindSpots.find((item) => item.sessionId === session.id) ??
      (session.blindSpotId ? blindSpots.find((item) => item.id === session.blindSpotId) : undefined)
    : undefined;

  useEffect(() => {
    const node = scrollRef.current;
    if (!node) return;
    node.scrollTop = node.scrollHeight;
  }, [session?.turns.length, session?.phase, busy, card?.id]);

  const locate = (rungIndex?: number | null) => {
    if (!rungIndex) return;
    const rung = project.rungs.find((item) => item.order === rungIndex);
    if (!rung) return;
    projectStore.dispatch({ type: 'project/selectRung', rungId: rung.id });
    window.setTimeout(() => {
      const nodes = Array.from(document.querySelectorAll<HTMLElement>('.lm-panel--ladder .lm-rung'));
      const node = nodes[rungIndex - 1];
      if (!node) return;
      node.scrollIntoView({ block: 'center', behavior: 'smooth' });
      node.classList.add('is-copilot-focus');
      window.setTimeout(() => node.classList.remove('is-copilot-focus'), 1500);
    }, 60);
  };

  const start = (input: OpenTutorInput) => {
    openTutorSession(input);
    setSeed('');
  };

  const focusLine = (value: TutorSession): string => {
    const tagLabel = getConceptTag(value.tags[0])?.label ?? value.tags[0];
    const rung = project.rungs.find((item) => item.order === value.entry.rungIndex);
    const addresses = (rung?.elements ?? [])
      .map((element) => element.address)
      .filter(Boolean)
      .slice(0, 5)
      .join(' / ');
    return `本次聚焦：${tagLabel}${value.entry.rungIndex ? ` · L${value.entry.rungIndex}` : ''}${
      addresses ? ` · ${addresses}` : ''
    }`;
  };

  const submit = (text: string, unknownSignal = false) => {
    if (busy) return;
    void submitTutorExplanation(text, unknownSignal);
    setInput('');
  };

  return (
    <div className={`lm-tutor${expanded ? ' lm-tutor--expanded' : ''}`}>
      <div className="tutor-bar">
        <span className="tutor-badge tutor-badge--warning">
          <span className="tutor-badge__dot" aria-hidden="true" />
          反向教学 · AI 同学装糊涂中
        </span>
        {session ? (
          <span className={`tutor-badge ${session.mode === 'scripted' ? 'tutor-badge--muted' : 'tutor-badge--live'}`}>
            {session.mode === 'scripted' ? '脚本模式 · 判定精度有限' : '模型追问'}
          </span>
        ) : null}
        {session ? (
          <span className="tutor-bar__round" title={`第 ${session.round} 轮 / 共 ${session.maxRounds} 轮`}>
            <span className="tutor-dots">
              {Array.from({ length: session.maxRounds }).map((_, index) => {
                const step = index + 1;
                const className =
                  step < session.round ? 'is-done' : step === session.round ? 'is-current' : '';
                return <span key={step} className={`tutor-dot ${className}`} />;
              })}
            </span>
            第 {session.round}/{session.maxRounds} 轮
          </span>
        ) : null}
        <span className="tutor-bar__spacer" />
        <button
          type="button"
          className="tutor-btn tutor-btn--ghost tutor-expand-btn"
          aria-pressed={expanded}
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? '收起' : '放大'}
        </button>
        <button
          type="button"
          className="tutor-btn tutor-btn--ghost"
          onClick={() => tutorStore.dispatch({ type: 'tutor/setDrawer', open: true })}
        >
          盲区档案{blindSpots.length > 0 ? ` · ${blindSpots.length}` : ''}
        </button>
        {session ? (
          <button
            type="button"
            className="tutor-btn tutor-btn--ghost"
            onClick={() => {
              discardTutorSession();
              tutorStore.dispatch({ type: 'tutor/setMode', mode: 'qa' });
            }}
          >
            退出
          </button>
        ) : null}
      </div>

      {notice ? (
        <div className={`tutor-notice tutor-notice--${notice.tone}`} role="status">
          <span>{notice.text}</span>
          <button
            type="button"
            className="tutor-notice__close"
            aria-label="关闭提示"
            onClick={() => tutorStore.dispatch({ type: 'tutor/setNotice', notice: null })}
          >
            ×
          </button>
        </div>
      ) : null}

      {!session ? (
        <div className="lm-tutor__scroll" ref={scrollRef}>
          <section className="tutor-role tutor-role--intro">
            <p className="tutor-role__title">现在由你来解释</p>
            <p className="tutor-role__body">
              接下来 2~4 轮，我不再讲解。你要用自己的话，把选中的梯级讲给
              <strong>一个没听懂的同学</strong>听。
            </p>
            <p className="tutor-role__body tutor-role__body--muted">
              我会故意装不懂，也会说错话来试探你，这是练习设计，不是程序出错，也不是我在教你错的。
            </p>
          </section>

          <section className="tutor-entry">
            <p className="tutor-entry__label">知识点快选（由当前项目自动识别）</p>
            <div className="tutor-chips">
              {detected.map(({ tag, detection }) => (
                <button
                  key={tag.id}
                  type="button"
                  className="tutor-chip"
                  title={detection.reason}
                  onClick={() => start({ kind: 'concept', tagId: tag.id, rungIndex: detection.rungIndexes[0] })}
                >
                  {tag.label}
                </button>
              ))}
              {detected.length === 0 ? (
                <span className="tutor-entry__empty">当前项目没识别到可教学的结构，可从下拉里手动选一个。</span>
              ) : null}
            </div>

            <div className="tutor-entry__row">
              <Button
                variant="secondary"
                size="sm"
                disabled={!selectedOrder}
                title={selectedOrder ? undefined : '先在梯形图中选中一条梯级'}
                onClick={() => start({ kind: 'rung', rungIndex: selectedOrder })}
              >
                从选中梯级开始
              </Button>
              <span className="tutor-entry__hint">
                {selectedOrder ? `当前选中 L${selectedOrder}` : '先在梯形图中选中一条梯级'}
              </span>
            </div>

            <div className="tutor-entry__row">
              <select
                className="tutor-select"
                aria-label="选择知识点"
                value={tagChoice}
                onChange={(event) => setTagChoice(event.target.value as ConceptTagId)}
              >
                {tags.map((tag) => {
                  const detection = detectedAll.find((item) => item.tag.id === tag.id)?.detection;
                  return (
                    <option key={tag.id} value={tag.id}>
                      {tag.label}
                      {detection ? ` · L${detection.rungIndexes[0] ?? '-'}` : ' · 未在图中检测到'}
                    </option>
                  );
                })}
              </select>
              <Button
                variant="primary"
                size="sm"
                onClick={() => start({ kind: 'concept', tagId: tagChoice, rungIndex: selectedOrder })}
              >
                用这个知识点开始
              </Button>
            </div>

            {!isTagModelled(tagChoice, project) ? (
              <p className="tutor-entry__hint tutor-entry__hint--warning">
                「{getConceptTag(tagChoice)?.label}」尚未在图中建模，判定只基于你的解释。
              </p>
            ) : null}

            <form
              className="tutor-entry__free"
              onSubmit={(event) => {
                event.preventDefault();
                if (!seed.trim()) return;
                start({ kind: 'free', seedText: seed.trim(), rungIndex: selectedOrder });
              }}
            >
              <input
                className="tutor-input"
                value={seed}
                maxLength={120}
                placeholder="或者直接问：为什么正反转要互锁？"
                aria-label="自由提问"
                onChange={(event) => setSeed(event.target.value)}
              />
              <Button type="submit" variant="secondary" size="sm" disabled={!seed.trim()}>
                识别并开始
              </Button>
            </form>
          </section>
        </div>
      ) : (
        <>
          {session.phase === 'paused' ? (
            <div className="tutor-resume" role="status">
              <span>
                上次的反向教学还没结束：{activeTag?.label ?? session.tags[0]} · L{session.entry.rungIndex ?? 1} · 第{' '}
                {session.round}/{session.maxRounds} 轮
              </span>
              <div className="tutor-resume__actions">
                <button type="button" className="tutor-btn tutor-btn--primary" onClick={continuePausedTutor}>
                  继续
                </button>
                <button type="button" className="tutor-btn" onClick={() => void flushPausedTutor()}>
                  直接出卡
                </button>
                <button type="button" className="tutor-btn tutor-btn--ghost" onClick={discardTutorSession}>
                  放弃
                </button>
              </div>
            </div>
          ) : null}

          {session.phase === 'briefing' ? (
            <div className="tutor-role" role="dialog" aria-modal="false" aria-label="角色切换提示">
              <p className="tutor-role__title">现在换你来解释</p>
              <p className="tutor-role__body">
                接下来 2~4 轮，我不再讲解。你要用自己的话，把
                <strong> L{session.entry.rungIndex ?? 1} 这条梯级</strong>讲给我听——就当我是刚进车间的同学。
              </p>
              <p className="tutor-role__body tutor-role__body--muted">
                我会故意装不懂，也会说错话来试探你，这是练习设计，不是程序出错，也不是我在教你错的。
              </p>
              <p className="tutor-role__focus">{focusLine(session)}</p>
              <div className="tutor-role__actions">
                <Button variant="primary" onClick={beginTutorProbing}>
                  开始，我来解释
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => tutorStore.dispatch({ type: 'tutor/setMode', mode: 'qa' })}
                >
                  算了，回问答模式
                </Button>
              </div>
            </div>
          ) : null}

          <div className="lm-tutor__scroll" ref={scrollRef}>
            {session.phase !== 'briefing' ? <TutorThread session={session} onLocate={locate} /> : null}

            {busy ? (
              <div className="tutor-thinking" aria-label="正在判定">
                <span />
                <span />
                <span />
                正在判定并想下一个问题…
              </div>
            ) : null}

            {card ? (
              <BlindSpotCardView
                card={card}
                session={session}
                onLocate={locate}
                onRetry={retryTutorSession}
                onExport={() => exportBlindSpot(card)}
              />
            ) : null}

            {session.phase === 'converged' && !card ? (
              <p className="tutor-empty-line">本次没有生成盲区卡：所有要点都讲清楚了。</p>
            ) : null}
          </div>

          {session.phase === 'probing' ? (
            <form
              className="tutor-composer"
              onSubmit={(event) => {
                event.preventDefault();
                if (!input.trim() || busy) return;
                submit(input);
              }}
            >
              <textarea
                className="tutor-input tutor-input--area"
                value={input}
                rows={2}
                maxLength={MAX_INPUT}
                aria-label="我的解释"
                placeholder="用你自己的话解释……讲不清就说不知道"
                onChange={(event) => setInput(event.target.value.slice(0, MAX_INPUT))}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    if (!busy && input.trim()) submit(input);
                  }
                }}
              />
              <div className="tutor-composer__actions">
                <button
                  type="button"
                  className="tutor-btn tutor-btn--ghost"
                  disabled={busy}
                  onClick={() => submit('我不知道', true)}
                >
                  我不知道
                </button>
                {session.round >= 2 ? (
                  <button
                    type="button"
                    className="tutor-btn"
                    disabled={busy}
                    onClick={() => void finishTutorNow()}
                  >
                    讲完了，出卡
                  </button>
                ) : null}
                <span className="tutor-composer__count">
                  {input.length}/{MAX_INPUT}
                </span>
                <Button type="submit" variant="primary" size="sm" disabled={!input.trim() || busy}>
                  {busy ? '判定中' : '发送'}
                </Button>
              </div>
            </form>
          ) : null}

          {session.phase === 'converged' ? (
            <div className="tutor-done">
              {card ? null : (
                <Button variant="primary" size="sm" onClick={retryTutorSession}>
                  再练一次
                </Button>
              )}
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  discardTutorSession();
                  tutorStore.dispatch({ type: 'tutor/setMode', mode: 'qa' });
                }}
              >
                结束并回到问答
              </Button>
              {card ? (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => tutorStore.dispatch({ type: 'tutor/setDrawer', open: true })}
                >
                  查看盲区档案
                </Button>
              ) : null}
            </div>
          ) : null}
        </>
      )}

      {drawerOpen ? (
        <BlindSpotDrawer
          cards={blindSpots}
          projectName={project.name}
          onClose={() => tutorStore.dispatch({ type: 'tutor/setDrawer', open: false })}
          onLocate={(rungIndex) => {
            locate(rungIndex);
            tutorStore.dispatch({ type: 'tutor/setDrawer', open: false });
          }}
          onExportAll={exportAllBlindSpots}
        />
      ) : null}
    </div>
  );
}

export default TutorPanel;
