import { type Value, array, bool, count, fraction, hash, num, obj, text, values } from './schema.ts'

const datasetOriginKind = values(
  'self_collected',
  'self_annotated',
  'derived_from_public',
  'synthetic',
  'external_benchmark',
  'user_uploaded',
  'agent_built',
)

const datasetReleasePolicy = values('public_now', 'upon_acceptance', 'private_restricted')

const datasetFileTreeIndex = obj({
  totalFiles: count,
  totalFolders: count,
  totalSizeBytes: count,
  primaryFormats: array(text),
  entries: array(obj({
    path: text,
    kind: values('folder', 'file'),
    'sizeBytes?': count,
    'role?': values('raw', 'script', 'derived', 'other'),
    integrity: values('ok', 'missing', 'mismatch'),
  })),
  'truncatedCount?': count,
})

export const datasetDocument = obj({
  schemaVersion: values(1),
  datasheet: obj({
    originKind: datasetOriginKind,
    description: text,
    collectionProtocolSummary: text,
    'rowUnit?': text,
    'hasHeader?': bool,
    'sourcePaperIds?': array(text),
    'builtByScriptPath?': text,
    'sourceDatasetId?': text,
    'license?': text,
    releasePolicy: datasetReleasePolicy,
    containsHumanOrPrivateData: bool,
    'ethicsApprovalId?': text,
  }),
  storage: obj({
    mode: values('bundled_assets', 'external_pointer'),
    'bundledPaths?': array(text),
    'externalPointer?': obj({
      uriOrPath: text,
      'versionOrCommit?': text,
      totalSizeHuman: text,
      'samplePreviewPath?': text,
    }),
    manifestSha256: hash,
    'fileTreeIndex?': datasetFileTreeIndex,
  }),
  cohortCounts: array(obj({
    unitName: text,
    count: count,
    computedByScriptPath: text,
  })),
  columns: array(obj({
    name: text,
    dtype: text,
    'description?': text,
    'unit?': text,
    missingRate: fraction,
    rangeOrSummary: text,
  })),
  exclusionLog: array(obj({
    rule: text,
    excludedCount: count,
    reason: text,
  })),
  'splitManifest?': obj({
    strategy: values('random', 'stratified', 'grouped', 'temporal', 'k_fold'),
    'groupKey?': text,
    'seed?': num,
    splits: array(obj({
      name: text,
      count: count,
      ratio: fraction,
    })),
    crossSplitOverlapCount: count,
    // Only the registration service can issue this from the actual split index bytes.
    'scan?': obj({
      indexPath: text,
      indexSha256: hash,
      scannedAt: text,
      rowCount: count,
      overlapCount: count,
    }),
    preparedByScriptPath: text,
  }),
  qualityAudit: obj({
    'auditedAt?': text,
    duplicateCount: count,
    'outlierSummary?': text,
    'interAnnotatorAgreement?': text,
    'physicalBoundsCheck?': values('pass', 'warning', 'fail', 'na'),
    warnings: array(text),
  }),
})

export type DatasetOriginKind = Value<typeof datasetOriginKind>
export type DatasetReleasePolicy = Value<typeof datasetReleasePolicy>
export interface DatasetFileTreeIndex extends Value<typeof datasetFileTreeIndex> {}
export interface DatasetDocument extends Value<typeof datasetDocument> {}

export interface DatasetBody {
  readonly originKind: DatasetOriginKind
  readonly storageMode: 'bundled_assets' | 'external_pointer'
  readonly primaryCountLabel: string
  readonly releasePolicy: DatasetReleasePolicy
  readonly license?: string
  readonly leakageCheckStatus: 'pass' | 'fail' | 'not_applicable' | 'pending'
  readonly manifestSha256: string
}
