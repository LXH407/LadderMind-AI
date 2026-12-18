/**
 * 反向教学模块统一入口（供 Copilot 面板动态 import，独立拆包）。
 */
export {
  openTutorSession,
  beginTutorProbing,
  submitTutorExplanation,
  finishTutorNow,
  continuePausedTutor,
  flushPausedTutor,
  discardTutorSession,
  retryTutorSession,
  hydrateTutor,
  exportBlindSpot,
  exportAllBlindSpots,
  resolveTutorEntry,
} from './tutorRuntime';
export type { OpenTutorInput } from './tutorRuntime';

export {
  listConceptTags,
  getConceptTag,
  detectConceptTags,
  conceptTagsForProject,
  inferTagFromRung,
  inferTagFromText,
  isTagModelled,
} from './tutorConcepts';

export { getRubric, CONCEPT_RUBRICS, UNMODELLED_TAGS } from './tutorRubrics';
export { buildTutorFacts, buildTutorContext, formatTimerSeconds } from './tutorFacts';
export {
  evaluateExplanation,
  evaluateWithRules,
  checkExplanationConsistency,
  findContradictions,
  LEVEL_LABELS,
  LEVEL_SYMBOLS,
  levelSeverity,
  worstLevel,
} from './tutorEvaluator';
export type { ModelEvaluator, ModelVerdict, ConsistencyResult } from './tutorEvaluator';
export { guardPeerTurn, describeRef } from './tutorPeerGuard';
export { startTutorSession, nextTutorTurn, finishTutorSession, decideProbeLevel, TUTOR_LIMITS } from './tutorSession';
export {
  buildBlindSpotCard,
  mergeBlindSpots,
  aggregateBlindSpots,
  blindSpotKey,
  blindSpotTitle,
} from './tutorBlindSpot';
export type { BlindSpotAggregate } from './tutorBlindSpot';
export { buildScriptVars, pickScriptForTag, pickScriptedStep, META_REPLY, IDLE_HINT, STALLED_HINT } from './tutorScripts';
export { publishTutorEvent, subscribeTutorEvents } from './tutorSync';
export { tutorModelAvailable } from './tutorModel';
