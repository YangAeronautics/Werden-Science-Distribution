import { isAbsolute, normalize, resolve } from 'node:path'
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { ComputePolicy, ComputeTargetKind, ManagedRunCommand } from '@werden-science/dsh-contracts'

export interface PolicyEvaluationInput {
  readonly targetId: string
  readonly targetKind: ComputeTargetKind
  readonly command: ManagedRunCommand
  readonly workDir: string
  readonly gpuCount: number
  readonly requestedGpuIds?: readonly number[]
  readonly walltimeMinutes: number
  readonly secretEnvNames?: readonly string[]
}

const DISALLOWED_SHELL_EXECUTABLES = new Set([
  'sh', 'bash', 'zsh', 'dash', 'ksh', 'csh', 'fish',
  'cmd', 'cmd.exe', 'powershell', 'powershell.exe', 'pwsh', 'pwsh.exe',
])

const BUILTIN_FORBIDDEN_PATTERNS: readonly { readonly re: RegExp; readonly reason: string }[] = [
  { re: /(?:^|\s)sudo(?:\s|$)/i, reason: '禁止使用 sudo 提权命令' },
  { re: /\brm\s+-[a-z]*r[a-z]*f\b|\brm\s+-[a-z]*f[a-z]*r\b/i, reason: '禁止递归强制删除 rm -rf' },
  { re: /\b(?:pkill|killall|shutdown|reboot|poweroff|mkfs|fdisk|parted)\b/i, reason: '禁止系统级进程终止或磁盘破坏命令' },
  { re: /\bdd\s+if=/i, reason: '禁止原始块设备写入 dd' },
  { re: /\bchmod\s+(?:-R\s+)?777\b|\bchown\s+-R\b/i, reason: '禁止递归放开全局权限' },
  { re: /\bcurl\b[^|]*\|\s*(?:sh|bash)\b|\bwget\b[^|]*\|\s*(?:sh|bash)\b/i, reason: '禁止管道直连远程脚本执行' },
]

function baseExecutableName(executable: string): string {
  const normalized = executable.replaceAll('\\', '/')
  const seg = normalized.split('/').at(-1) ?? normalized
  return seg.trim().toLowerCase()
}

function normalizeTargetPath(pathStr: string, kind: ComputeTargetKind): string {
  const raw = pathStr.trim()
  if (!raw || raw.includes('\0')) {
    throw new HarnessError('工作目录路径非法或包含空字节', 'POLICY_PATH_DENIED')
  }
  if (kind === 'ssh') {
    if (!raw.startsWith('/')) {
      throw new HarnessError(`SSH 节点路径必须为 Linux 绝对路径：${raw}`, 'POLICY_PATH_DENIED')
    }
    const parts = raw.split('/')
    if (parts.some(p => p === '..')) {
      throw new HarnessError(`路径不允许包含父级穿越 .. ：${raw}`, 'POLICY_PATH_DENIED')
    }
    const clean = '/' + parts.filter(p => p && p !== '.').join('/')
    return clean
  }
  const abs = isAbsolute(raw) ? resolve(raw) : resolve(normalize(raw))
  const lower = process.platform === 'win32' ? abs.toLowerCase() : abs
  return lower.replaceAll('\\', '/').replace(/\/+$/, '') || '/'
}

function pathWithin(candidate: string, allowedRoot: string): boolean {
  const root = allowedRoot.replace(/\/+$/, '') || '/'
  if (candidate === root) return true
  if (root === '/') return candidate.startsWith('/')
  return candidate.startsWith(`${root}/`)
}

/**
 * Deterministic orchestration-layer compute policy guard.
 * Note: this is a launcher/orchestration gate, not an OS kernel sandbox for arbitrary user code.
 */
export function evaluateComputePolicy(policy: ComputePolicy, input: PolicyEvaluationInput): void {
  // 1. GPU count and explicit GPU ID checks
  if (!Number.isInteger(input.gpuCount) || input.gpuCount < 0) {
    throw new HarnessError(`申请 GPU 数必须为非负整数，收到：${String(input.gpuCount)}`, 'POLICY_GPU_LIMIT')
  }
  if (input.gpuCount > policy.maxGpus) {
    throw new HarnessError(
      `违反节点 ${input.targetId} 规范：申请 ${input.gpuCount} 张 GPU，超过上限 maxGpus=${policy.maxGpus}。`,
      'POLICY_GPU_LIMIT',
    )
  }
  if (input.requestedGpuIds !== undefined) {
    if (input.requestedGpuIds.length !== input.gpuCount) {
      throw new HarnessError(
        `显式指定的 GPU 列表长度（${input.requestedGpuIds.length}）必须等于申请卡数 gpuCount（${input.gpuCount}）。`,
        'POLICY_GPU_LIMIT',
      )
    }
    if (policy.allowedGpuIds && policy.allowedGpuIds.length > 0) {
      const allowed = new Set(policy.allowedGpuIds)
      for (const id of input.requestedGpuIds) {
        if (!allowed.has(id)) {
          throw new HarnessError(
            `GPU #${id} 不在节点 ${input.targetId} 允许列表 [${policy.allowedGpuIds.join(', ')}] 中。`,
            'POLICY_GPU_LIMIT',
          )
        }
      }
    }
  }

  // 2. Walltime check
  if (!Number.isFinite(input.walltimeMinutes) || input.walltimeMinutes <= 0) {
    throw new HarnessError('walltimeMinutes 必须为正数', 'POLICY_WALLTIME_EXCEEDED')
  }
  if (input.walltimeMinutes > policy.maxWalltimeMinutes) {
    throw new HarnessError(
      `违反节点 ${input.targetId} 规范：申请时长 ${input.walltimeMinutes} 分钟，超过上限 ${policy.maxWalltimeMinutes} 分钟。`,
      'POLICY_WALLTIME_EXCEEDED',
    )
  }

  // 3. WorkDir whitelist and read-only path protection
  const normalizedWorkDir = normalizeTargetPath(input.workDir, input.targetKind)
  const allowedRoots = policy.allowedWorkDirs.map(dir => normalizeTargetPath(dir, input.targetKind))
  if (!allowedRoots.some(root => pathWithin(normalizedWorkDir, root))) {
    throw new HarnessError(
      `违反节点 ${input.targetId} 目录白名单：${input.workDir} 不在允许写入目录内。`,
      'POLICY_PATH_DENIED',
    )
  }
  const readOnlyRoots = (policy.readOnlyPaths ?? []).map(dir => normalizeTargetPath(dir, input.targetKind))
  if (readOnlyRoots.some(root => pathWithin(normalizedWorkDir, root))) {
    throw new HarnessError(
      `违反节点 ${input.targetId} 只读保护：工作目录不可落在只读共享路径 ${input.workDir}。`,
      'POLICY_PATH_DENIED',
    )
  }

  // 4. Structured executable & args safety check (block raw shell wrappers & dangerous patterns)
  const exe = input.command.executable?.trim()
  if (!exe || /[\r\n\0;|&`$]/.test(exe)) {
    throw new HarnessError('executable 必须为合法可执行文件名或路径，禁止 shell 控制符', 'POLICY_FORBIDDEN_COMMAND')
  }
  const exeBase = baseExecutableName(exe)
  if (DISALLOWED_SHELL_EXECUTABLES.has(exeBase)) {
    throw new HarnessError(
      `受管运行器禁止直接调用原始 Shell 解释器（${exeBase}）；请将实验写入 draft/*.py 并以 python/torchrun/node 结构化参数启动。`,
      'POLICY_FORBIDDEN_COMMAND',
    )
  }
  for (const arg of input.command.args) {
    if (typeof arg !== 'string' || arg.includes('\0')) {
      throw new HarnessError('命令参数必须为不含空字节的字符串', 'POLICY_FORBIDDEN_COMMAND')
    }
  }
  const combined = [exe, ...input.command.args].join(' ')
  for (const rule of BUILTIN_FORBIDDEN_PATTERNS) {
    if (rule.re.test(combined)) {
      throw new HarnessError(`命令被安全策略拦截：${rule.reason}`, 'POLICY_FORBIDDEN_COMMAND')
    }
  }
  for (const rawPattern of policy.forbiddenPatterns ?? []) {
    try {
      const re = new RegExp(rawPattern, 'i')
      if (re.test(combined)) {
        throw new HarnessError(`命令命中节点自定义禁令：${rawPattern}`, 'POLICY_FORBIDDEN_COMMAND')
      }
    } catch (error) {
      if (error instanceof HarnessError) throw error
      throw new HarnessError(`节点禁令正则无效：${rawPattern}`, 'POLICY_FORBIDDEN_COMMAND', { cause: error })
    }
  }

  // 5. Secret env whitelist check
  const allowedSecrets = new Set(policy.allowedSecretEnvNames ?? [])
  for (const name of input.secretEnvNames ?? []) {
    if (!allowedSecrets.has(name)) {
      throw new HarnessError(
        `环境变量 ${name} 不在节点 ${input.targetId} 的允许透传白名单中。`,
        'POLICY_SECRET_DENIED',
      )
    }
  }
}
