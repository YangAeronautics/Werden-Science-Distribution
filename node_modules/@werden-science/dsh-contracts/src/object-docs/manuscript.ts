import { type Value, array, bool, count, hash, num, obj, text, values } from './schema.ts'

const manuscriptDocType = values('tech_paper', 'new_problem_paper', 'benchmark_paper', 'survey_paper', 'non_stem_paper', 'thesis', 'grant_proposal')

const manuscriptStage = values('story_and_venue', 'drafting', 'polishing', 'auditing', 'submitted', 'rebuttal', 'camera_ready')

const introOpeningVariant = values('v1_task_then_app', 'v2_app_first', 'v3_general_to_specific', 'v4_challenge_first')

const challengeVariant = values('v1_challenge_chain', 'v2_historical_root', 'v3_novel_task_triad')

const citationDepth = values('L0_common_knowledge', 'L1_fulltext', 'L2_abstract', 'L3_metadata_only')

const managedAssetEntry = obj({
  kind: values('figure', 'table'),
  objectId: text,
  targetRelPath: text,
  'sourceVersion?': count,
  'sourceSha256?': hash,
  'sourceSvgPath?': text,
  'warning?': text,
  'stale?': bool,
  syncedAt: text,
})

const manuscriptCompileState = obj({
  status: values('idle', 'ready', 'failed', 'unconfigured'),
  'engine?': values('tectonic', 'xelatex', 'pdflatex', 'lualatex'),
  'mainPdfRelPath?': text,
  'blindPdfRelPath?': text,
  'synctexRelPath?': text,
  'compiledAt?': text,
  'diagnostics?': array(text),
  'warnings?': obj({
    undefinedCitations: array(text), undefinedReferences: array(text), bibtexRan: bool,
    'pageCount?': count, 'exceedsPageLimit?': bool, messages: array(text),
  }),
})

export const manuscriptDocument = obj({
  schemaVersion: values(1),
  stage: manuscriptStage,
  'storyApprovedAt?': text,
  'sectionPlans?': array(obj({
    sectionId: text, title: text, argumentGoal: text, 'contributionIds?': array(text),
    paragraphs: array(obj({
      paragraphId: text, topicClaim: text, 'evidenceIds?': array(text), 'figureSlotIds?': array(text), 'status?': text,
    })),
  })),
  'templateMeta?': obj({
    templateId: text, source: text, sectionDirectory: text, engine: text, bibliography: text, importedAt: text,
    'pageLimit?': count,
  }),
  venueSelection: obj({
    docType: manuscriptDocType,
    outputLanguage: values('en', 'zh'),
    sourceFormat: values('markdown', 'latex'),
    candidates: array(obj({
      venueName: text,
      tier: values('reach', 'match', 'safe'),
      scopeFit: values('high', 'medium', 'low'),
      'pageLimit?': text,
      doubleBlind: bool,
      'deadline?': text,
      'latexTemplateId?': text,
      keyRisk: text,
      rationale: text,
    })),
    'primaryVenueName?': text,
    'primaryVenue?': text,
    'latexTemplateId?': text,
    backupVenueNames: array(text),
  }),
  story: obj({
    paperLevel: obj({
      tensionAndInsight: text,
      twoSentenceForOutsider: text,
    }),
    'openingVariant?': introOpeningVariant,
    'challengeVariant?': challengeVariant,
    'runningExample?': obj({
      description: text,
      groundedInExperimentOrData: bool,
    }),
    skeleton: obj({
      background: text,
      limitations: array(text),
      keyIdeaOrGoal: text,
      challenges: array(obj({
        id: text,
        statement: text,
        technicalRootCause: text,
      })),
      methodModules: array(obj({
        id: text,
        addressesChallengeId: text,
        name: text,
        motivation: text,
        designSummary: text,
        technicalAdvantage: text,
      })),
      contributions: array(obj({
        falsifiableStatement: text,
        targetSection: text,
        boundClaimIds: array(text),
      })),
      consistencyChecks: obj({
        limitationsToKeyIdea: values('pass', 'fail'),
        keyIdeaToChallenges: values('pass', 'fail'),
        challengesToModules: values('pass', 'fail'),
        modulesToContributions: values('pass', 'fail'),
        introFirstSentenceCausalChain: values('pass', 'fail'),
      }),
    }),
    'grantBlueprint?': obj({
      agency: values('NSFC', 'NSF', 'NIH', 'other'),
      longTermVision: text,
      centralHypothesis: text,
      aims: array(obj({
        id: text,
        questionOrOutcome: text,
        feasibilityFooting: text,
        'fallbackIfUpstreamFails?': text,
      })),
    }),
    antiPatternFlags: array(obj({
      kind: values('laundry_list', 'incremental_patch', 'overclaim', 'module_pileup', 'protagonist_misalignment'),
      location: text,
      detail: text,
    })),
  }),
  figureTableStoryboard: array(obj({
    slotId: text,
    kind: values('figure', 'table'),
    targetSection: text,
    rhetoricalMessage: text,
    boundClaimIds: array(text),
    'referenceMaterialIds?': array(text),
    'linkedFigureObjectId?': text,
    'linkedTableObjectId?': text,
    status: values('planned', 'drafting', 'ready', 'stale_after_rerun'),
  })),
  libraryExemplars: array(obj({
    section: text,
    paperId: text,
    'materialId?': text,
    whatToLearn: text,
  })),
  evidenceMap: array(obj({
    entryId: text,
    section: text,
    claimSentence: text,
    witnesses: array(obj({
      kind: values('experiment_claim', 'figure', 'library_paper', 'common_knowledge'),
      refId: text,
      'sourceAnchorId?': text,
      'citationDepth?': citationDepth,
      'experimentMaxLevel?': num,
      'staleWarning?': bool,
    })),
    status: values('supported', 'weak_evidence', 'overclaim', 'missing', 'stale'),
  })),
  reverseOutline: array(obj({
    section: text,
    paragraphIndex: count,
    topicSentence: text,
    mapsToThesis: bool,
    evidenceIds: array(text),
    'lineCountWarning?': bool,
  })),
  meaningRiskDiffs: array(obj({
    diffId: text,
    section: text,
    before: text,
    after: text,
    reason: text,
    riskNote: text,
    decision: values('pending', 'accepted', 'rejected'),
    // Optional for v1. Only a fully anchored proposal can be applied to source bytes.
    'sourceSha256?': hash,
    'sourceStart?': count,
    'sourceEnd?': count,
  })),
  'auditOutdated?': bool,
  'preSubmissionAudit?': obj({
    auditedAt: text,
    auditorAgentId: text,
    venueFitVerdict: values('strong_fit', 'borderline', 'mismatch'),
    venueFitNote: text,
    paperCheck7: obj({
      numbers: values('pass', 'warning', 'fail'),
      terminology: values('pass', 'warning', 'fail'),
      codeVsPaper: values('pass', 'warning', 'fail'),
      formulasVsCode: values('pass', 'warning', 'fail'),
      citations: values('pass', 'warning', 'fail'),
      evalIntegrityInherited: values('pass', 'warning', 'fail'),
      submissionAndAnonymity: values('pass', 'warning', 'fail'),
    }),
    findings: array(obj({
      id: text,
      source: values('paper_check_7', 'five_dim_review', 'ai_tone', 'anti_pattern'),
      severity: values('CRITICAL', 'MAJOR', 'MINOR'),
      location: text,
      quotedText: text,
      issue: text,
      suggestedFix: text,
      resolved: bool,
    })),
  }),
  rebuttalRounds: array(obj({
    roundId: text,
    venueName: text,
    'decision?': values('major_revision', 'minor_revision', 'rebuttal_open', 'rejected_transfer'),
    reviewers: array(obj({
      reviewerId: text,
      'inferredMindset?': text,
      concerns: array(obj({
        id: text,
        concernType: values('misunderstanding', 'evidence_gap', 'novelty', 'baseline_fairness', 'scope_claim', 'writing_clarity', 'theory', 'efficiency', 'other'),
        summary: text,
        strategyGuidance: text,
        needsNewExperiment: bool,
        'spawnedExperimentObjectId?': text,
        responseStatus: values('planned', 'drafted', 'verified'),
      })),
    })),
  })),
  'managedAssetsManifest?': array(managedAssetEntry),
  'compileState?': manuscriptCompileState,
})

/** Conservative source-level selection, shared by chat and the manuscript writer. Not a DOM/TeX mapper. */
export function isManuscriptSourceRange(source: string, start: number, end: number): boolean {
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end > source.length || end <= start || end - start > 2000) return false
  const quote = source.slice(start, end)
  if (!quote.trim() || /[\r\n\u0000\u2028\u2029]/u.test(quote) || /[\ud800-\udfff]/u.test(quote)) return false
  let fence = '', math = '', offset = 0
  for (const chunk of source.matchAll(/[^\r\n]*(?:\r\n?|\n|$)/gu)) {
    if (!chunk[0]) break
    const raw = chunk[0].replace(/[\r\n]+$/, '')
    const here = start >= offset && start < offset + raw.length
    const block = /^(?:>\s*)* {0,3}(`{3,}|~{3,})(.*)$/.exec(raw)
    if (fence || block) {
      if (here) return false
      if (!fence) fence = block![1]!
      else if (block?.[1]?.startsWith(fence) && !block[2]?.trim()) fence = ''
    } else {
      if (here && /^(?: {4}|\t)/.test(raw)) return false
      // Reject rather than guess in code, links, formula delimiters or a TeX math environment.
      if (here && (math || /[`$]|\]\(|\]\[|\[\[|\\[()[\]]|\\(?:begin|end)\{(?:equation|align|math|displaymath|gather|multline|eqnarray|verbatim|lstlisting)\*?\}/u.test(raw))) return false
      for (const match of raw.matchAll(/\\(?:begin|end)\{(?:equation|align|math|displaymath|gather|multline|eqnarray|verbatim|lstlisting)\*?\}|\\[()[\]]|\${1,2}/gu)) {
        const token = match[0]
        if (math) {
          if (token === math) math = ''
        } else if (token === '$$' || token === '$') math = token
        else if (token === '\\[') math = '\\]'
        else if (token === '\\(') math = '\\)'
        else if (token.startsWith('\\begin')) math = token.replace('begin', 'end')
      }
      if (here) return true
    }
    offset += chunk[0].length
  }
  return false
}

export type ManuscriptDocType = Value<typeof manuscriptDocType>
export type ManuscriptStage = Value<typeof manuscriptStage>
export type IntroOpeningVariant = Value<typeof introOpeningVariant>
export type ChallengeVariant = Value<typeof challengeVariant>
export type CitationDepth = Value<typeof citationDepth>
export interface ManuscriptManagedAsset extends Value<typeof managedAssetEntry> {}
export interface ManuscriptCompileState extends Value<typeof manuscriptCompileState> {}
export interface ManuscriptDocument extends Value<typeof manuscriptDocument> {}

export const cvprSections = ['0_abstract', '1_intro', '2_related', '3_method', '4_experiments', '5_conclusion'] as const
const aliases = new Map([['introduction', 'intro'], ['related_work', 'related'], ['methods', 'method'], ['results', 'experiments']])

export function manuscriptSectionPaths(doc: ManuscriptDocument, section: string): string[] {
  const latex = doc.venueSelection.sourceFormat === 'latex'
  if (section === 'main') return [latex ? 'main.tex' : 'main.md']
  if (latex && /^(?:sec|sections)\/[\w-]{1,120}(?:\.tex)?$/.test(section)) return [section.replace(/(?:\.tex)?$/, '.tex')]
  if (!/^[\w-]{1,120}$/.test(section)) return []
  if (!latex) return [`sections/${section}.md`]
  const name = aliases.get(section) ?? section
  const numbered = cvprSections.find(item => item.slice(2) === name || item === name)
  const canonical = numbered?.slice(2) ?? name
  const names = new Set([section, canonical, ...[...aliases].filter(([, target]) => target === canonical).map(([alias]) => alias)])
  const legacy = [...names].map(stem => `sections/${stem}.tex`)
  const paths = [...new Set([`sec/${numbered ?? section}.tex`, `sec/${section}.tex`])]
  return doc.templateMeta?.sectionDirectory === 'sec' || doc.venueSelection.latexTemplateId?.startsWith('cvpr-') || numbered === section
    ? [...paths, ...legacy] : [...legacy, ...paths]
}

export interface ManuscriptBody {
  readonly docType: ManuscriptDocType
  readonly stage: ManuscriptStage
  readonly sourceFormat: 'markdown' | 'latex'
  readonly outputLanguage: 'en' | 'zh'
  readonly primaryVenueName?: string
  readonly headline: string
  readonly storyboardProgress: { readonly planned: number; readonly ready: number; readonly stale: number }
  readonly auditSummary: { readonly critical: number; readonly major: number; readonly minor: number; readonly readyToSubmit: boolean }
}
