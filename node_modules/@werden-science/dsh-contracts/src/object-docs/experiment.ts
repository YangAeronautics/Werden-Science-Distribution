import { type Value, ObjectDocumentError, array, bool, count, dict, hash, metric, num, obj, scalar, text, values } from './schema.ts'

const experimentKind = values('confirmatory', 'exploratory', 'ablation', 'reproduction')

const runSource = values('agent_run', 'external_import')

const runStatus = values('planned', 'running', 'completed', 'failed', 'invalidated')

const externalRepoPointer = obj({
  'repoPath?': text,
  'remoteUrl?': text,
  gitCommitSha: text,
  isDirty: bool,
  'dirtyDiffSummary?': text,
  'configDiff?': text,
})

const evidenceStrengthLevel = values(1, 2, 3, 4, 5, 6, 7, 8)

const l2GenerationMode = values('script_generated', 'manual_lab_log', 'manual_unbacked')

const claimChainStatus = values('verified', 'stale_after_rerun', 'manual_unbacked_warning', 'overclaim_violation', 'unverified_l1')

const experimentEvidenceChain = obj({
  evalIntegrityAudit: obj({
    'auditedAt?': text,
    auditorAgentId: text,
    overallStatus: values('pending', 'pass', 'warning', 'fail'),
    checks: obj({
      dataLeakage: obj({
        status: values('pass', 'fail', 'na'),
        note: text,
      }),
      metricSemantics: obj({
        status: values('pass', 'fail', 'na'),
        note: text,
      }),
      alignmentAndEdgeCases: obj({
        status: values('pass', 'fail', 'na'),
        note: text,
      }),
      formulaVsCode: obj({
        status: values('pass', 'warning', 'fail', 'na'),
        note: text,
      }),
      conversionPenaltyChecks: array(obj({
        baselineName: text,
        nativeFormat: text,
        evalFormat: text,
        gtRoundTripScore: num,
        status: values('pass', 'penalized'),
        'mitigationNote?': text,
      })),
    }),
  }),
  claims: array(obj({
    claimId: text,
    title: text,
    l1Sources: obj({
      runIds: array(text),
      'datasetObjectIds?': array(text),
      l1CombinedHash: hash,
    }),
    l2Derived: obj({
      generationMode: l2GenerationMode,
      'scriptPath?': text,
      'scriptSha256?': hash,
      'computedAgainstL1Hash?': hash,
      'manualLabLogEvidence?': obj({
        notebookScanAssetPath: text,
        signedByUser: bool,
        signedAt: text,
      }),
      derivedValues: array(obj({
        label: text,
        value: text,
        'unit?': text,
        'roundingDecimals?': count,
        'statTest?': text,
      })),
      'linkedFigureObjectIds?': array(text),
    }),
    l3Statement: obj({
      text: text,
      basisMetrics: obj({
        settingsCount: count,
        replicatesCount: count,
        'taskCount?': count,
        'independentRuns?': count,
        'seedCount?': count,
        hasFairlyTunedBaseline: bool,
        hasStatisticalCI: bool,
        hasControlledAblation: bool,
        hasMechanisticEvidence: bool,
        hasBoundsAnalysis: bool,
        hasPreregisteredReplication: bool,
      }),
      computedMaxLevel: evidenceStrengthLevel,
      claimedLevel: evidenceStrengthLevel,
      verbAudit: obj({
        status: values('pass', 'overclaim'),
        'flaggedPhrases?': array(text),
        'suggestedRewrite?': text,
      }),
    }),
    chainStatus: claimChainStatus,
  })),
  finalVerdict: obj({
    status: values('pending', 'supported', 'falsified', 'inconclusive', 'replicated', 'reproduction_gap'),
    summary: text,
    'syncedToIdeaAt?': text,
  }),
})

const probes = {
  baseline: text,
  calibrationTaskIds: array(text),
  attempted: count,
  passed: count,
  actionableFailures: count,
  checkerValidated: bool,
  holdoutIsolated: bool,
  decision: values('pass', 'redesign', 'inconclusive'),
}
const requiredCalibration = obj({
  required: bool, ...probes,
  'evidenceHash?': hash,
  'notApplicableReason?': text,
})
const optionalProbes = {
  ...Object.fromEntries(Object.entries(probes).map(([key, codec]) => [key + '?', codec])) as {
    [K in keyof typeof probes as `${K}?`]: typeof probes[K]
  },
  'evidenceHash?': hash,
}
const exemptCalibration = obj({ required: bool, notApplicableReason: text, ...optionalProbes })
const pilotCalibration = {
  schema: obj({ required: bool, 'notApplicableReason?': text, ...optionalProbes }).schema,
  read(input: unknown, path: string) {
    if (input && typeof input === 'object' && 'required' in input && input.required === false) {
      const record = exemptCalibration.read(input, path)
      if (!record.notApplicableReason.trim()) throw new ObjectDocumentError(path + '.notApplicableReason', 'non-empty reason')
      return { ...record, required: false as const }
    }
    return { ...requiredCalibration.read(input, path), required: true as const }
  },
}

export const experimentDocument = obj({
  schemaVersion: values(1),
  protocol: obj({
    kind: experimentKind,
    'calibration?': pilotCalibration,
    'apiBudget?': obj({
      'maxCalls?': count,
      'maxTokens?': count,
      'endpointNote?': text,
    }),
    'linkedIdeaObjectId?': text,
    'linkedHypothesisRef?': text,
    'linkedAssetIds?': array(text),
    objective: text,
    variables: obj({
      independent: array(text),
      dependent: array(text),
      controlled: array(text),
    }),
    baselines: array(obj({
      name: text,
      'sourcePaperId?': text,
      tuningStatus: values('untuned_default', 'paper_reported', 'fairly_tuned_verified'),
      'tuningNotes?': text,
    })),
    successAndKillCriteria: obj({
      primaryMetric: text,
      expectedDirection: values('higher', 'lower', 'within_tolerance'),
      killThreshold: text,
      'statisticalPlan?': text,
    }),
    lock: obj({
      locked: bool,
      'lockedAt?': text,
      'protocolHash?': hash,
      postLockAmendments: array(obj({
        amendedAt: text,
        reason: text,
        diffSummary: text,
      })),
    }),
  }),
  'reproductionTarget?': obj({
    paperId: text,
    'officialRepoUrl?': text,
    claimedMetrics: array(obj({
      metric: text,
      setting: text,
      reportedValue: num,
      'unit?': text,
      'sourceAnchorId?': text,
    })),
    deviations: array(obj({
      aspect: values('hardware', 'software_env', 'data_split', 'hyperparam', 'missing_detail'),
      detail: text,
      suspectedImpact: values('low', 'medium', 'high'),
    })),
    'gapSummary?': array(obj({
      metric: text,
      reportedValue: num,
      reproducedValue: num,
      delta: text,
      diagnosis: values('exact_match', 'within_noise', 'missing_detail', 'env_drift', 'paper_overclaim'),
    })),
  }),
  repoRefs: array(externalRepoPointer),
  runs: array(obj({
    runId: text,
    label: text,
    source: runSource,
    role: values('main', 'baseline', 'ablation', 'sanity_check', 'reproduction', 'exploratory'),
    status: runStatus,
    executedAt: text,
    parameters: dict(scalar),
    'seed?': num,
    environment: obj({
      summary: text,
      'repoCommitSha?': text,
    }),
    rawArtifacts: array(obj({
      label: text,
      pathOrDatasetId: text,
      sha256: hash,
    })),
    headlineMetrics: dict(metric),
    'invalidationReason?': text,
  })),
  resultTables: array(obj({
    tableId: text,
    'tableObjectId?': text,
    title: text,
    kind: values('summary_table', 'per_replicate_table', 'learning_curve', 'parameter_sweep', 'confusion_matrix', 'reproduction_diff'),
    filePath: text,
    format: values('csv', 'parquet', 'json'),
    rowCount: count,
    columns: array(obj({
      name: text,
      'unit?': text,
      role: values('group', 'x_axis', 'y_metric', 'error_bar', 'p_value', 'replicate', 'meta'),
    })),
    sourceRunIds: array(text),
    'generatedByScriptPath?': text,
    // Absent on legacy results. A path alone is not proof of the generating script.
    'scriptSha256?': hash,
    l1InputHash: hash,
    sha256: hash,
  })),
  evidenceChain: experimentEvidenceChain,
})

export type PilotCalibration = Value<typeof pilotCalibration>
export type ExperimentProtocol = ExperimentDocument['protocol']
export type ExperimentKind = Value<typeof experimentKind>
export type RunSource = Value<typeof runSource>
export type RunStatus = Value<typeof runStatus>
export interface ExternalRepoPointer extends Value<typeof externalRepoPointer> {}
export interface ExperimentDocument extends Value<typeof experimentDocument> {}
export type EvidenceStrengthLevel = Value<typeof evidenceStrengthLevel>
export type L2GenerationMode = Value<typeof l2GenerationMode>
export type ClaimChainStatus = Value<typeof claimChainStatus>
export interface ExperimentEvidenceChain extends Value<typeof experimentEvidenceChain> {}

export interface ExperimentBody {
  readonly kind: ExperimentKind
  readonly headline: string
  readonly isProtocolLocked: boolean
  readonly lockedAt?: string
  readonly resultTableCount: number
  readonly totalRuns: number
  readonly completedRuns: number
  readonly claimSummary: {
    readonly total: number
    readonly verified: number
    readonly staleOrBroken: number
    readonly maxEvidenceLevel: number
  }
  readonly hypothesisVerdict: 'pending' | 'supported' | 'falsified' | 'inconclusive' | 'replicated' | 'reproduction_gap'
}
