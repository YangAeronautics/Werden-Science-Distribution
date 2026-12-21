import { type Value, array, bool, count, dict, obj, text, values } from './schema.ts'

const surveyMode = values('whale', 'fishing')

const epistemicOwnership = values('ai_suggested', 'user_confirmed', 'user_revised', 'rejected')

const questionSource = obj({ paperId: text, parseId: text, anchorId: text })

export const surveyDocument = obj({
  schemaVersion: values(1),
  'citationAudit?': obj({ unverifiedCiteCount: count }),
  brief: obj({
    mode: surveyMode,
    domain: text,
    'angle?': text,
    'timeWindow?': text,
    'coverageNote?': text,
    researchQuestions: array(obj({
      id: text,
      question: text,
      'answerSummary?': text,
      'confidence?': values('high', 'medium', 'low'),
    })),
  }),
  // A missing link is not permission to infer a stance from a global claim.
  'questionEvidence?': array(obj({
    questionId: text,
    conditions: array(text),
    support: array(questionSource),
    oppose: array(questionSource),
    contradictionIds: array(text),
    opportunityIds: array(text),
  })),
  cognition: obj({
    taxonomy: obj({
      axes: array(obj({
        name: text,
        values: array(text),
      })),
      branches: array(obj({
        id: text,
        name: text,
        definition: text,
        mechanismSummary: text,
        limitations: text,
        paperIds: array(text),
      })),
      milestones: array(obj({
        period: text,
        title: text,
        problemSolved: text,
        'newBottleneck?': text,
        keyPaperIds: array(text),
      })),
      emptyCells: array(obj({
        id: text,
        coords: dict(text, {
          description: 'Coordinate map whose keys must match EVERY taxonomy.axes[].name exactly (each value is a string label on that axis). Coords in emptyCells and cells must be disjoint.',
          examples: [{ 维度A: '值1', 维度B: '值2' }],
        }),
        note: text,
        'linkedOpportunityId?': text,
      })),
      'cells?': array(obj({
        coords: dict(text, {
          description: 'Coordinate map whose keys must match EVERY taxonomy.axes[].name exactly (each value is a string label on that axis). Must be distinct across cells and disjoint from emptyCells[].coords.',
          examples: [{ 维度A: '值1', 维度B: '值1' }],
        }),
        paperIds: array(text),
      })),
      straddlers: array(obj({
        paperId: text,
        crossedBranchIds: array(text),
        insight: text,
      })),
    }),
    comparison: obj({
      fields: array(obj({
        key: text,
        label: text,
        description: text,
      })),
      rows: array(obj({
        targetId: text,
        targetKind: values('branch', 'paper'),
        label: text,
        values: dict(obj({
          text: text,
          status: values('reported', 'not_reported', 'uncertain', 'pending'),
          'anchorId?': text,
        }), {
          description: 'Maps each comparison.fields[].key to { text: string, status: "reported" | "not_reported" | "uncertain" | "pending", anchorId?: string }.',
          examples: [{ latency: { text: '12.4 ms', status: 'reported', anchorId: 'anc-1' } }],
        }),
      })),
    }),
    insights: obj({
      consensus: array(obj({
        id: text,
        claim: text,
        paperIds: array(text),
        anchorIds: array(text),
        strength: values('strong', 'moderate', 'preliminary'),
      })),
      contradictions: array(obj({
        id: text,
        topic: text,
        sideA: obj({
          claim: text,
          conditions: text,
          paperIds: array(text),
        }),
        sideB: obj({
          claim: text,
          conditions: text,
          paperIds: array(text),
        }),
        conditionDiff: text,
        'decisiveTestHint?': text,
        ownership: epistemicOwnership,
      })),
      opportunities: array(obj({
        id: text,
        kind: values('sub_question', 'validated_gap'),
        title: text,
        statement: text,
        origin: values('empty_cell', 'contradiction', 'unexamined_premise', 'method_limit'),
        whyItMatters: text,
        'validation?': obj({
          altPhrasingsSearched: array(text),
          recentVenuesChecked: bool,
          arxivChecked: bool,
          evidenceOfAbsence: text,
          confidence: values('high', 'medium', 'low'),
        }),
        ownership: epistemicOwnership,
        'spawnedObjectId?': text,
      })),
    }),
  }),
  papers: array(obj({
    paperId: text,
    role: values('seminal', 'representative', 'critic', 'straddler', 'supporting'),
    readDepth: values('fulltext', 'abstract_only', 'pending_fulltext'),
    'branchId?': text,
    takeaway: text,
  })),
})

export type SurveyMode = Value<typeof surveyMode>
export type EpistemicOwnership = Value<typeof epistemicOwnership>
export interface SurveyDocument extends Value<typeof surveyDocument> {}

export interface SurveyBody {
  readonly mode: SurveyMode
  readonly headline: string
  readonly paperCount: number
  readonly fulltextCount: number
  readonly branchCount: number
  readonly confirmedGapCount: number
  readonly contradictionCount: number
  readonly unverifiedCiteCount: number | null
}
