import { type Value, array, bool, count, num, obj, text, textOrNum, values } from './schema.ts'

const ideationStage = values('diverging', 'scoring', 'iterating', 'committed', 'archived')

const ideationMode = values('explore', 'refine')

const ideationLens = values('problem_vs_solution', 'abstraction_ladder', 'tension_hunting', 'cross_pollination', 'what_changed', 'failure_boundary', 'simplicity_test', 'stakeholder_rotation', 'compose_decompose', 'two_sentence_test')

const candidateStatus = values('raw', 'shortlisted', 'wildcard', 'iterating', 'selected', 'eliminated', 'dead_end')

const noveltyKind = values('capability_gap', 'mechanism_shift', 'problem_reframing', 'incremental')

/**
 * 实验前必须锁定的验证标准。缺任一项即视为未锁定，不得派发实验：
 * 先定标准再跑实验，避免事后挑选对自己有利的指标。
 */
const verificationCriteria = obj({
  dataset: text,
  metric: text,
  method: text,
})

export const ideaDocument = obj({
  schemaVersion: values(1),
  'parentSelectionObjectId?': text,
  context: obj({
    goal: text,
    'mode?': ideationMode,
    'sourceSurveyObjectId?': text,
    'sourceOpportunityIds?': array(text),
    'resourceConstraints?': obj({
      'compute?': text,
      'dataAccess?': text,
      'timelineMonths?': num,
    }),
    stage: ideationStage,
  }),
  candidates: array(obj({
    id: text,
    title: text,
    lens: ideationLens,
    originMode: values('problem_first', 'solution_first'),
    ifThenDraft: text,
    summary: text,
    status: candidateStatus,
    'statusNote?': text,
    'mergedFromIds?': array(text),
  })),
  scorecards: array(obj({
    id: text,
    candidateId: text,
    round: count,
    reviewerAgentId: text,
    l0QuestionGate: obj({
      canWriteIfThen: bool,
      falsifiableByData: bool,
      verdict: values('pass', 'solution_only', 'unfalsifiable_belief'),
      note: text,
    }),
    finer: obj({
      feasible: obj({
        score: values(1, 2, 3, 4, 5),
        reason: text,
      }),
      interesting: obj({
        score: values(1, 2, 3, 4, 5),
        reason: text,
      }),
      novel: obj({
        score: values(1, 2, 3, 4, 5),
        reason: text,
      }),
      ethical: obj({
        score: values(1, 2, 3, 4, 5),
        reason: text,
      }),
      relevant: obj({
        score: values(1, 2, 3, 4, 5),
        reason: text,
      }),
      average: num,
      minScore: values(1, 2, 3, 4, 5),
      isWildcard: bool,
    }),
    l2Novelty: obj({
      kind: noveltyKind,
      closestPriorWorks: array(obj({
        'paperId?': text,
        title: text,
        'year?': num,
        differingAxis: values('object', 'mechanism', 'granularity', 'setting', 'none'),
        diffNote: text,
      })),
      retrievalVerified: bool,
    }),
    l1ImportancePrompts: obj({
      whoHurtsHint: text,
      decisionChangedHint: text,
      'soWhatWarning?': text,
    }),
    feasibility: obj({
      lifecycleMonths: textOrNum,
      computeRisk: values('green', 'yellow', 'red'),
      dataRisk: values('green', 'yellow', 'red'),
      engineeringRisk: values('green', 'yellow', 'red'),
      timelineRisk: values('green', 'yellow', 'red'),
    }),
    recommendation: values('shortlist', 'wildcard', 'revise', 'eliminate'),
  })),
  iterations: array(obj({
    round: count,
    candidateId: text,
    steelMan: text,
    attacks: array(obj({
      id: text,
      severity: values('CRITICAL', 'MAJOR', 'MINOR'),
      failureMode: text,
      critique: text,
      defenseHint: text,
    })),
    'revisionResponse?': obj({
      summaryOfChanges: text,
      addressedAttackIds: array(text),
      remainingRisks: array(text),
      updatedIfThen: text,
    }),
  })),
  selected: array(obj({
    candidateId: text,
    title: text,
    contributionType: values('novel_problem', 'novel_method', 'new_setting', 'theoretical_insight'),
    twoSentenceStory: obj({
      problemAndConsequence: text,
      methodAndWhyItWorks: text,
    }),
    l1ResearcherSignoff: obj({
      whoHurts: text,
      whoseDecisionChanges: text,
      stillCareIn3Years: bool,
      confirmedByUser: bool,
    }),
    hypothesisContract: obj({
      subkind: values('empirical', 'theoretical'),
      mainHypothesis: obj({
        statement: text,
        scopeConditions: text,
        mechanism: text,
        predictedOutcome: text,
      }),
      rivals: array(obj({
        label: text,
        kind: values('null', 'confound', 'simpler_baseline', 'artifact'),
        statement: text,
        contrastingPrediction: text,
      })),
      killCriterion: text,
      minimumDiscriminatingTest: text,
      /** 结构化验证标准；缺省表示尚未制定。 */
      'verificationCriteria?': verificationCriteria,
      /** 研究者是否已确认该标准。Agent 起草不算确认。 */
      'criteriaConfirmed?': bool,
    }),
    outcomeState: values('ready_to_test', 'supported', 'falsified', 'pivoted'),
    'pivotOrDeadEndLesson?': text,
    'promotedObjectId?': text,
    'linkedExperimentObjectIds?': array(text),
  })),
})

export type IdeationStage = Value<typeof ideationStage>
export type IdeationMode = Value<typeof ideationMode>
export type IdeationLens = Value<typeof ideationLens>
export type CandidateStatus = Value<typeof candidateStatus>
export type NoveltyKind = Value<typeof noveltyKind>
export interface IdeaDocument extends Value<typeof ideaDocument> {}

export type VerificationCriteria = Value<typeof verificationCriteria>
export type SelectedHypothesis = IdeaDocument['selected'][number]
export type HypothesisContract = SelectedHypothesis['hypothesisContract']

/** Why a hypothesis may not be handed to an experiment yet. */
export type CriteriaBlocker = 'missing-criteria' | 'incomplete-criteria' | 'unconfirmed-criteria'

const nonEmpty = (value: unknown): boolean => typeof value === 'string' && value.trim() !== ''

/**
 * Single rule for "may this hypothesis be dispatched to an experiment": the criteria must be
 * present, every field filled, and confirmed by the researcher. Agent drafts do not count as
 * confirmation. Canvas text, tool errors and dispatch gating all read this one function.
 */
export function criteriaBlocker(contract: HypothesisContract | undefined): CriteriaBlocker | null {
  if (!contract?.verificationCriteria) return 'missing-criteria'
  const { dataset, metric, method } = contract.verificationCriteria
  if (!nonEmpty(dataset) || !nonEmpty(metric) || !nonEmpty(method)) return 'incomplete-criteria'
  if (contract.criteriaConfirmed !== true) return 'unconfirmed-criteria'
  return null
}

export function canDispatchHypothesis(contract: HypothesisContract | undefined): boolean {
  return criteriaBlocker(contract) === null
}

export interface IdeaBody {
  readonly stage: IdeationStage
  readonly headline: string
  readonly candidateCount: number
  readonly shortlistedCount: number
  readonly iterationRounds: number
  readonly selectedCount: number
  readonly verdictState: 'pending' | 'ready_to_test' | 'supported' | 'falsified' | 'pivoted'
  readonly parentSelectionObjectId?: string
  /**
   * Why a selected hypothesis may not be dispatched, or `null` when its criteria are locked.
   * Also `null` when no hypothesis is selected yet, so read `dispatchable` for the decision.
   */
  readonly criteriaBlocker: CriteriaBlocker | null
  /** True only when a hypothesis is selected and its criteria are complete and confirmed. */
  readonly dispatchable: boolean
}
