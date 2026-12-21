import { execFile } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { HarnessError } from '@deepseek-ai/dsh-error'
import {
  MANAGED_RUN_STATES,
  redactSecretsFullLine,
  type ComputeGpuInfo,
  type ComputeLaunchContext,
  type ComputePreflightResult,
  type ComputeRunner,
  type ComputeStatusResult,
  type ComputeStopResult,
  type ComputeTargetRecord,
  type ManagedRunHandle,
  type ManagedRunLogsPage,
  type ManagedRunMetricRow,
  type ManagedRunState,
} from '@werden-science/dsh-contracts'

export type SshExecFn = (
  hostAlias: string,
  pythonScript: string,
  stdinPayloadJson: string,
  timeoutMs: number,
  signal?: AbortSignal,
) => Promise<string>

const SSH_HOST_ALIAS_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/

/**
 * Re-throw a cancellation that an "unreachable" fallback would otherwise swallow. `defaultSshExec` wraps the
 * child's AbortError in an `SSH_EXEC_FAILED` HarnessError, so the original is only reachable via the `cause` chain.
 */
function rethrowIfCancelled(error: unknown, signal?: AbortSignal): void {
  for (let current: unknown = error, depth = 0; current instanceof Error && depth < 8; depth += 1) {
    if (current.name === 'AbortError') throw current
    current = current.cause
  }
  signal?.throwIfAborted()
}

/** The complete script sent to `python3 -`: the fixed prelude that decodes the payload, then the driver itself. */
export function buildRemoteScript(pythonScript: string, stdinPayloadJson: string): string {
  const b64Payload = Buffer.from(stdinPayloadJson, 'utf8').toString('base64')
  return `import base64, json\nPAYLOAD = json.loads(base64.b64decode(${JSON.stringify(b64Payload)}).decode('utf-8'))\n${pythonScript}\n`
}

/**
 * Execute a fixed Python driver over `ssh hostAlias python3 -`, passing structured JSON via a
 * delimiter in stdin so ZERO user strings ever touch a remote shell parser.
 *
 * `execFileImpl` exists so the cancellation and failure mapping below is testable without an `ssh` binary;
 * production callers never pass it.
 */
export function defaultSshExec(
  hostAlias: string,
  pythonScript: string,
  stdinPayloadJson: string,
  timeoutMs: number,
  signal?: AbortSignal,
  execFileImpl: typeof execFile = execFile,
): Promise<string> {
  if (!SSH_HOST_ALIAS_RE.test(hostAlias)) {
    return Promise.reject(new HarnessError(`非法的 SSH Host 别名：${hostAlias}`, 'INVALID_SSH_HOST'))
  }
  // An already cancelled call must not spawn anything, whatever `ssh` is installed on this host.
  if (signal?.aborted) {
    return Promise.reject(signal.reason)
  }
  const fullScript = buildRemoteScript(pythonScript, stdinPayloadJson)
  return new Promise((resolve, reject) => {
    const child = execFileImpl(
      'ssh',
      [
        '-o', 'BatchMode=yes',
        '-o', 'ConnectTimeout=15',
        '-o', 'ServerAliveInterval=30',
        '-o', 'ServerAliveCountMax=3',
        hostAlias,
        'python3', '-',
      ],
      { timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024, windowsHide: true, signal },
      (error, stdout, stderr) => {
        if (error) {
          // A cancellation is the caller's own decision; it must reach the caller unchanged, never as an SSH failure.
          if (error.name === 'AbortError') {
            reject(error)
            return
          }
          const detail = redactSecretsFullLine((stderr || error.message || '').trim()).slice(0, 800)
          reject(new HarnessError(`SSH 执行失败（${hostAlias}）：${detail}`, 'SSH_EXEC_FAILED', { cause: error }))
          return
        }
        resolve(stdout)
      },
    )
    child.stdin?.end(fullScript, 'utf8')
  })
}

const REMOTE_PREFLIGHT_PY = `
import os, shutil, socket, subprocess

base_dir = PAYLOAD['remoteBaseDir']
python_bin = PAYLOAD.get('pythonBin') or 'python3'

out = {
  'hostname': socket.gethostname(),
  'tmuxAvailable': bool(shutil.which('tmux')),
  'gpus': [],
}

try:
  p = subprocess.run([python_bin, '--version'], capture_output=True, text=True, timeout=5)
  out['pythonVersion'] = (p.stdout + ' ' + p.stderr).strip()
except Exception as e:
  out['pythonVersion'] = f'unavailable: {e}'

try:
  os.makedirs(base_dir, exist_ok=True)
  test_file = os.path.join(base_dir, '.werden_preflight_probe')
  with open(test_file, 'w') as f:
    f.write('ok')
  os.remove(test_file)
  out['writable'] = True
except Exception as e:
  out['writable'] = False
  out['writeError'] = str(e)

try:
  p = subprocess.run(['df', '-h', base_dir], capture_output=True, text=True, timeout=5)
  lines = [l for l in p.stdout.strip().splitlines() if l.strip()]
  if len(lines) >= 2:
    cols = lines[-1].split()
    if len(cols) >= 4:
      out['diskFreeHuman'] = cols[3]
except Exception:
  pass

try:
  p = subprocess.run(
    ['nvidia-smi', '--query-gpu=index,name,memory.total,memory.free,utilization.gpu', '--format=csv,noheader'],
    capture_output=True, text=True, timeout=8,
  )
  if p.returncode == 0:
    gpus = []
    for line in p.stdout.splitlines():
      parts = [x.strip() for x in line.split(',')]
      if len(parts) < 5:
        continue
      try:
        gpus.append({
          'index': int(parts[0]),
          'name': parts[1],
          'memoryTotalMb': int(float(parts[2].split()[0])),
          'memoryFreeMb': int(float(parts[3].split()[0])),
          'utilizationPct': int(float(parts[4].split()[0])),
        })
      except Exception:
        continue
    out['gpus'] = gpus
except Exception:
  pass

print(json.dumps(out))
`

export const REMOTE_SUPERVISOR_PY = `
import json, os, re, signal, subprocess, sys, threading, time

run_dir = sys.argv[1]
spec_path = os.path.join(run_dir, '.supervisor-spec.json')
status_path = os.path.join(run_dir, 'status.json')
log_path = os.path.join(run_dir, 'stdout.log')

with open(spec_path, 'r', encoding='utf-8') as f:
  spec = json.load(f)
try:
  os.unlink(spec_path)
except OSError:
  pass

literal_secrets = [s for s in spec.get('literalSecrets', []) if isinstance(s, str) and len(s) >= 6]
secret_res = [
  re.compile(r'-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\\s\\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----'),
  re.compile(r'\\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{35})\\b'),
  re.compile(r'\\b(Bearer\\s+)[A-Za-z0-9._~+/=-]{16,}\\b', re.IGNORECASE),
  re.compile(r'\\b((?:api[_-]?key|secret|token|password|passwd)\\s*[:=]\\s*[\\x27\\"]?)[^\\s\\x27\\"]{8,}', re.IGNORECASE),
]

def redact(text):
  for s in literal_secrets:
    text = text.replace(s, '[REDACTED]')
  text = secret_res[0].sub('[REDACTED_PRIVATE_KEY]', text)
  text = secret_res[1].sub('[REDACTED_TOKEN]', text)
  text = secret_res[2].sub(r'\\1[REDACTED_TOKEN]', text)
  text = secret_res[3].sub(r'\\1[REDACTED]', text)
  return text

def write_status(data):
  tmp = f'{status_path}.tmp.{os.getpid()}'
  with open(tmp, 'w', encoding='utf-8') as f:
    json.dump(data, f, ensure_ascii=False, indent=2)
  os.replace(tmp, status_path)

started_at = int(time.time() * 1000)
env = os.environ.copy()
env.update(spec.get('env', {}))

cmd = [spec['executable']] + list(spec.get('args', []))
proc = subprocess.Popen(
  cmd,
  cwd=run_dir,
  env=env,
  stdin=subprocess.DEVNULL,
  stdout=subprocess.PIPE,
  stderr=subprocess.STDOUT,
  start_new_session=True,
)

state = {
  'state': 'running',
  'pid': proc.pid,
  'supervisorPid': os.getpid(),
  'processToken': spec['processToken'],
  'tmuxSession': spec.get('tmuxSession'),
  'startedAt': started_at,
  'updatedAt': int(time.time() * 1000),
}
write_status(state)

stop_reason = {'value': None}
stop_lock = threading.Lock()

def kill_child(reason):
  with stop_lock:
    if stop_reason['value'] is not None:
      return
    stop_reason['value'] = reason
  # proc was started with start_new_session, so proc.pid is its PGID until the whole group is gone.
  try:
    os.killpg(proc.pid, signal.SIGTERM)
  except Exception:
    try:
      proc.terminate()
    except Exception:
      pass
  time.sleep(3)
  # A descendant may hold stdout open after the leader exits. Do not gate escalation on proc.poll():
  # the reader cannot reach wait() and close the log until the last writer exits.
  try:
    os.killpg(proc.pid, signal.SIGKILL)
  except ProcessLookupError:
    return
  except OSError:
    if proc.poll() is None:
      proc.kill()

def on_signal(_signum, _frame):
  threading.Thread(target=kill_child, args=('stopped',), daemon=True).start()

signal.signal(signal.SIGTERM, on_signal)
signal.signal(signal.SIGINT, on_signal)

walltime_sec = max(5, int(float(spec.get('walltimeMinutes', 60)) * 60))
timer = threading.Timer(walltime_sec, lambda: kill_child('walltime_exceeded'))
timer.daemon = True
timer.start()

tail_lines = []
last_hb = time.time()
with open(log_path, 'a', encoding='utf-8') as lf:
  assert proc.stdout is not None
  for raw in iter(proc.stdout.readline, b''):
    line = redact(raw.decode('utf-8', errors='replace'))
    lf.write(line)
    lf.flush()
    if line.strip():
      tail_lines.append(line.rstrip())
      if len(tail_lines) > 25:
        tail_lines = tail_lines[-25:]
    now = time.time()
    if now - last_hb >= 3.0:
      state['updatedAt'] = int(now * 1000)
      write_status(state)
      last_hb = now

code = proc.wait()
timer.cancel()
# The run is over once its main process exits, so nothing it left in its session may outlive it.
# Without this a grandchild that ignores SIGTERM keeps the GPU while the terminal state releases the quota.
# The leader is already reaped here, so getpgid() would raise and the group would be missed; proc.pid is the PGID.
try:
  os.killpg(proc.pid, signal.SIGKILL)
except Exception:
  pass
finished_at = int(time.time() * 1000)
reason = stop_reason['value']
if reason == 'stopped':
  final_state = 'stopped'
elif reason == 'walltime_exceeded':
  final_state = 'failed'
else:
  final_state = 'completed' if code == 0 else 'failed'

error_tail = None
if final_state != 'completed':
  if reason == 'walltime_exceeded':
    error_tail = f"超出最大运行时间限制（{spec.get('walltimeMinutes')} 分钟）"
  else:
    error_tail = '\\n'.join(tail_lines[-8:]) or f'退出码 {code}'

state['state'] = final_state
state['exitCode'] = code
state['updatedAt'] = finished_at
state['finishedAt'] = finished_at
if error_tail:
  state['errorTail'] = error_tail
write_status(state)
`

const REMOTE_LAUNCH_PY = `
import os, shutil, stat, subprocess, time

run_dir = PAYLOAD['remoteRunDir']
os.makedirs(run_dir, exist_ok=True)

# The record must exist before anything else is written or started: a launch cancelled mid-staging is then
# never mistaken for a run that never started. It is replaced atomically so a concurrent reader never sees a
# partial file, and it names this driver so status and stop can tell "still starting" from "never started".
status_path = os.path.join(run_dir, 'status.json')
status_tmp = f'{status_path}.launch.tmp.{os.getpid()}'
with open(status_tmp, 'w', encoding='utf-8') as f:
  json.dump({
    'state': 'queued',
    'processToken': PAYLOAD['supervisorSpec']['processToken'],
    'tmuxSession': PAYLOAD['tmuxSession'],
    'launcherPid': os.getpid(),
    'startedAt': int(time.time() * 1000),
    'updatedAt': int(time.time() * 1000),
  }, f)
os.replace(status_tmp, status_path)

for item in PAYLOAD.get('stagedFiles', []):
  rel = item['relPath'].lstrip('/')
  if '..' in rel.split('/'):
    raise RuntimeError(f'unsafe relPath: {rel}')
  dest = os.path.join(run_dir, 'staged', rel)
  os.makedirs(os.path.dirname(dest), exist_ok=True)
  with open(dest, 'wb') as f:
    f.write(base64.b64decode(item['contentB64']))

with open(os.path.join(run_dir, 'config.json'), 'w', encoding='utf-8') as f:
  f.write(PAYLOAD['configJson'])

sup_path = os.path.join(run_dir, 'remote_supervisor.py')
with open(sup_path, 'w', encoding='utf-8') as f:
  f.write(PAYLOAD['supervisorSource'])

spec_path = os.path.join(run_dir, '.supervisor-spec.json')
fd = os.open(spec_path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
with os.fdopen(fd, 'w', encoding='utf-8') as f:
  json.dump(PAYLOAD['supervisorSpec'], f, ensure_ascii=False)

status_path = os.path.join(run_dir, 'status.json')

tmux_bin = shutil.which('tmux')
tmux_session = PAYLOAD['tmuxSession']
used_tmux = False
if tmux_bin:
  subprocess.run(
    [tmux_bin, 'new-session', '-d', '-s', tmux_session, 'python3', sup_path, run_dir],
    check=True,
  )
  used_tmux = True
else:
  subprocess.Popen(
    ['python3', sup_path, run_dir],
    cwd=run_dir,
    stdin=subprocess.DEVNULL,
    stdout=subprocess.DEVNULL,
    stderr=subprocess.DEVNULL,
    start_new_session=True,
  )

status = None
for _ in range(15):
  time.sleep(0.1)
  try:
    with open(status_path, 'r', encoding='utf-8') as f:
      cur = json.load(f)
    if cur.get('state') != 'queued':
      status = cur
      break
  except Exception:
    pass

print(json.dumps({
  'usedTmux': used_tmux,
  'tmuxSession': tmux_session if used_tmux else None,
  'status': status or {},
}))
`

// Status and stop must agree about live processes, including groups with a reaped leader.
const REMOTE_LIVENESS_PY = `
STARTING_WINDOW_MS = 60000

def valid_pid(pid):
  return type(pid) is int and 1 < pid <= 2147483647

def alive(pid):
  if not valid_pid(pid):
    return False
  try:
    os.kill(pid, 0)
    return True
  except PermissionError:
    return True
  except OSError:
    return False

def still_starting(status):
  updated_at = status.get('updatedAt')
  fresh = isinstance(updated_at, (int, float)) and abs(int(time.time() * 1000) - updated_at) < STARTING_WINDOW_MS
  return fresh or alive(status.get('launcherPid'))

def group_alive(pid):
  if not valid_pid(pid):
    return False
  try:
    os.killpg(pid, 0)
    return True
  except PermissionError:
    return True
  except ProcessLookupError:
    return False
`

export const REMOTE_STATUS_PY = `
import os, shutil, subprocess, time
${REMOTE_LIVENESS_PY}
run_dir = PAYLOAD['remoteRunDir']
expected_token = PAYLOAD['processToken']
tmux_session = PAYLOAD.get('tmuxSession')
status_path = os.path.join(run_dir, 'status.json')
summary_path = os.path.join(run_dir, 'summary.json')

try:
  with open(status_path, 'r', encoding='utf-8') as f:
    status = json.load(f)
  if not isinstance(status, dict):
    raise ValueError('invalid status record')
except FileNotFoundError:
  status = None

summary = None
if os.path.isfile(summary_path):
  try:
    with open(summary_path, 'r', encoding='utf-8') as f:
      summary = json.load(f)
  except Exception:
    summary = None

live = starting = leftover = False
if status and status.get('processToken') == expected_token:
  child = status.get('pid')
  live = alive(status.get('supervisorPid')) or alive(child) or group_alive(child)
  if status.get('state') in ('completed', 'failed', 'stopped', 'lost'):
    leftover = live
  elif not live and tmux_session and shutil.which('tmux'):
    r = subprocess.run(['tmux', 'has-session', '-t', tmux_session], capture_output=True)
    live = (r.returncode == 0)
  if not live and status.get('state') == 'queued':
    starting = still_starting(status)

print(json.dumps({
  'status': status,
  'summary': summary,
  'alive': live,
  'starting': starting,
  'leftover': leftover,
}))
`

const REMOTE_LOGS_PY = `
import os

run_dir = PAYLOAD['remoteRunDir']
tail_lines = max(1, min(500, int(PAYLOAD.get('tailLines', 80))))
log_path = os.path.join(run_dir, 'stdout.log')
metrics_path = os.path.join(run_dir, 'metrics.jsonl')

stdout_tail = ''
total_lines = 0
if os.path.isfile(log_path):
  with open(log_path, 'r', encoding='utf-8', errors='replace') as f:
    lines = f.read().splitlines()
  total_lines = len(lines)
  stdout_tail = '\\n'.join(lines[-tail_lines:])

metrics_raw = ''
if os.path.isfile(metrics_path):
  size = os.path.getsize(metrics_path)
  with open(metrics_path, 'rb') as f:
    if size > 512 * 1024:
      f.seek(size - 512 * 1024)
    metrics_raw = f.read().decode('utf-8', errors='replace')

print(json.dumps({
  'stdoutTail': stdout_tail,
  'totalLines': total_lines,
  'metricsRaw': metrics_raw,
}))
`

export const REMOTE_STOP_PY = `
import os, shutil, signal, subprocess, time

run_dir = PAYLOAD['remoteRunDir']
expected_token = PAYLOAD['processToken']
tmux_session = PAYLOAD.get('tmuxSession')
status_path = os.path.join(run_dir, 'status.json')

${REMOTE_LIVENESS_PY}

def signal_group(pid, sig):
  try:
    os.killpg(pid, sig)
    return None
  except Exception as e:
    return str(e)

def write_status(data):
  tmp = f'{status_path}.stop.tmp'
  with open(tmp, 'w', encoding='utf-8') as f:
    json.dump(data, f, ensure_ascii=False, indent=2)
  os.replace(tmp, status_path)

def result(**fields):
  print(json.dumps(fields))
  raise SystemExit(0)

try:
  with open(status_path, 'r', encoding='utf-8') as f:
    status = json.load(f)
except FileNotFoundError:
  result(stopped=False, state='running', absent=True, note='远端 status.json 缺失，无法确认终止')
except (ValueError, OSError):
  result(stopped=False, state='running', note='远端 status.json 无法读取，无法确认终止')

if status.get('processToken') != expected_token:
  result(stopped=False, state='lost', note='processToken 不匹配，拒绝误杀远端进程')

sup_pid = status.get('supervisorPid')
child_pid = status.get('pid')
if any(p is not None and not valid_pid(p) for p in (sup_pid, child_pid)):
  result(stopped=False, state='running', note='无效的进程标识，拒绝发送信号')
tracked = [p for p in (sup_pid, child_pid) if valid_pid(p)]

def survivors():
  left = [f'PID {p}' for p in tracked if alive(p)]
  if group_alive(child_pid):
    left.append(f'进程组 {child_pid}')
  return left

def unconfirmed(left, note):
  # Nothing is written: the run stays active with its quota, and whoever looks next decides again.
  recorded = status.get('state') or 'running'
  active = 'running' if recorded in ('completed', 'failed', 'stopped') else recorded
  result(stopped=False, state=active, note=f'{note}（{"；".join(left)} 仍存活）')

if status.get('state') not in ('queued', 'running', 'completed', 'failed', 'stopped'):
  result(stopped=False, state='running', note='远端状态不明，拒绝发送信号')
if status.get('state') in ('completed', 'failed', 'stopped'):
  left = survivors()
  if left:
    unconfirmed(left, '远端状态文件已记录终态，但仍有进程在执行，无法确认终止')
  result(
    stopped=True,
    state=status['state'],
    note='远端任务已处于终态',
    **({'exitCode': status['exitCode']} if 'exitCode' in status else {}),
    **({'errorTail': status['errorTail']} if 'errorTail' in status else {}),
    **({'finishedAt': status['finishedAt']} if 'finishedAt' in status else {}),
  )

if status.get('state') == 'queued' and not isinstance(sup_pid, int) and not isinstance(child_pid, int):
  # Nothing is recorded that could be signalled. A fresh record, or one whose launch driver is still running,
  # may still become a run, so it is not declared abandoned yet.
  if still_starting(status):
    result(stopped=False, state='queued', note='远端启动结果未知（尚未记录任何进程），暂不能确认终止；请稍后刷新状态或重试停止')
  status['state'] = 'lost'
  status['updatedAt'] = int(time.time() * 1000)
  status['finishedAt'] = status['updatedAt']
  status['errorTail'] = '远端未启动任何进程，标记为 lost'
  write_status(status)
  result(stopped=False, state='lost', note='远端未启动任何进程，标记为 lost')

errors = []
if alive(sup_pid):
  try:
    os.kill(sup_pid, signal.SIGTERM)
  except OSError as e:
    errors.append(f'SIGTERM → 监督进程: {e}')
time.sleep(1.0)
if tmux_session and shutil.which('tmux'):
  subprocess.run(['tmux', 'kill-session', '-t', tmux_session], capture_output=True)
if isinstance(child_pid, int) and child_pid > 0:
  failure = signal_group(child_pid, signal.SIGTERM)
  if failure:
    errors.append(f'SIGTERM → 子进程组: {failure}')

def wait_gone(timeout_s):
  deadline = time.time() + timeout_s
  while time.time() < deadline:
    if not survivors():
      return []
    time.sleep(0.1)
  return survivors()

left = wait_gone(8.0)
if left and isinstance(child_pid, int) and child_pid > 0:
  # Escalating to PIDs read earlier is only safe while the record still belongs to this run.
  try:
    with open(status_path, 'r', encoding='utf-8') as f:
      if json.load(f).get('processToken') != expected_token:
        result(stopped=False, state='lost', note='等待期间 processToken 已变更，拒绝继续发送信号')
  except Exception:
    result(stopped=False, state='lost', note='等待期间状态文件缺失或损坏，拒绝继续发送信号')
  failure = signal_group(child_pid, signal.SIGKILL)
  if failure:
    errors.append(f'SIGKILL → 子进程组: {failure}')
  left = wait_gone(2.0)
  if left and alive(sup_pid):
    try:
      os.kill(sup_pid, signal.SIGKILL)
    except OSError as e:
      errors.append(f'SIGKILL → 监督进程: {e}')
    left = wait_gone(2.0)

if left:
  unconfirmed(left, f'终止信号已发送但进程未在限定时间内退出（{"；".join(errors)}）')

# Nothing is executing any more. If the supervisor already wrote its own terminal state, that is the record.
try:
  with open(status_path, 'r', encoding='utf-8') as f:
    final = json.load(f)
except (OSError, ValueError):
  result(stopped=False, state='running', note='等待期间状态文件缺失或损坏，拒绝写入终态')
if final.get('processToken') != expected_token:
  result(stopped=False, state='lost', note='等待期间 processToken 已变更，拒绝写入终态')
if final.get('state') in ('completed', 'failed', 'stopped'):
  result(
    stopped=True,
    state=final['state'],
    note='远端任务已自行结束',
    **({'exitCode': final['exitCode']} if 'exitCode' in final else {}),
    **({'errorTail': final['errorTail']} if 'errorTail' in final else {}),
    **({'finishedAt': final['finishedAt']} if 'finishedAt' in final else {}),
  )

status['state'] = 'stopped'
status['updatedAt'] = int(time.time() * 1000)
status['finishedAt'] = status['updatedAt']
status['errorTail'] = '已由受管运行器主动终止'
write_status(status)
result(stopped=True, state='stopped')
`

const REMOTE_FETCH_PY = `
import os

run_dir = os.path.realpath(PAYLOAD['remoteRunDir'])
rel = PAYLOAD['relPath'].lstrip('/')
max_bytes = int(PAYLOAD['maxBytes'])
if not rel or '..' in rel.split('/'):
  print(json.dumps({'error': 'INVALID_ARTIFACT_PATH', 'message': f'非法路径 {rel}'}))
  raise SystemExit(0)

target = os.path.join(run_dir, rel)
if os.path.islink(target):
  print(json.dumps({'error': 'INVALID_ARTIFACT_PATH', 'message': f'禁止读取符号链接 {rel}'}))
  raise SystemExit(0)
real = os.path.realpath(target)
if real != run_dir and not real.startswith(run_dir + os.sep):
  print(json.dumps({'error': 'INVALID_ARTIFACT_PATH', 'message': '产物路径越界'}))
  raise SystemExit(0)
if not os.path.isfile(real):
  print(json.dumps({'error': 'ARTIFACT_NOT_FOUND', 'message': f'未找到远端产物 {rel}'}))
  raise SystemExit(0)
size = os.path.getsize(real)
if size > max_bytes:
  print(json.dumps({'error': 'ARTIFACT_TOO_LARGE', 'message': f'远端产物 {rel} 超过上限 {max_bytes} B'}))
  raise SystemExit(0)

with open(real, 'rb') as f:
  data = f.read()
print(json.dumps({'bytes': len(data), 'contentB64': base64.b64encode(data).decode('ascii')}))
`

function parseMetricsJsonlLocal(rawText: string, maxRows = 500): ManagedRunMetricRow[] {
  const rows: ManagedRunMetricRow[] = []
  let autoStep = 0
  for (const line of rawText.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed) continue
    let parsed: Record<string, unknown>
    try {
      parsed = JSON.parse(trimmed) as Record<string, unknown>
    } catch (_partialTrailingLine) {
      // A half-written final line is normal while the remote writer is still flushing; skip it.
      continue
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue
    const ts = typeof parsed.ts === 'string' ? parsed.ts : undefined
    const step = typeof parsed.step === 'number' && Number.isFinite(parsed.step) ? parsed.step : ++autoStep
    const metrics: Record<string, number> = {}
    if (parsed.metrics && typeof parsed.metrics === 'object' && !Array.isArray(parsed.metrics)) {
      for (const [k, v] of Object.entries(parsed.metrics as Record<string, unknown>)) {
        if (typeof v === 'number' && Number.isFinite(v)) metrics[k] = v
      }
    } else {
      for (const [k, v] of Object.entries(parsed)) {
        if (k === 'step' || k === 'ts' || k === 'timestamp') continue
        if (typeof v === 'number' && Number.isFinite(v)) metrics[k] = v
      }
    }
    if (Object.keys(metrics).length > 0) rows.push({ step, ...(ts ? { ts } : {}), metrics })
  }
  return rows.length > maxRows ? rows.slice(-maxRows) : rows
}

function extractHeadline(summary: Record<string, unknown> | null | undefined): Record<string, number> | undefined {
  if (!summary || typeof summary !== 'object') return undefined
  const src = (summary.headlineMetrics && typeof summary.headlineMetrics === 'object' && !Array.isArray(summary.headlineMetrics))
    ? summary.headlineMetrics as Record<string, unknown>
    : summary
  const out: Record<string, number> = {}
  for (const [k, v] of Object.entries(src)) {
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = v
  }
  return Object.keys(out).length ? out : undefined
}

export class SshComputeRunner implements ComputeRunner {
  readonly kind = 'ssh' as const

  constructor(private readonly sshExec: SshExecFn = defaultSshExec) {}

  private requireHost(target: ComputeTargetRecord): { hostAlias: string; remoteBaseDir: string } {
    if (!target.hostAlias || !SSH_HOST_ALIAS_RE.test(target.hostAlias)) {
      throw new HarnessError(`SSH 节点 ${target.id} 缺少合法的 hostAlias`, 'INVALID_SSH_HOST')
    }
    if (!target.remoteBaseDir || !target.remoteBaseDir.startsWith('/')) {
      throw new HarnessError(`SSH 节点 ${target.id} 缺少合法的 remoteBaseDir`, 'INVALID_SSH_CONFIG')
    }
    return { hostAlias: target.hostAlias, remoteBaseDir: target.remoteBaseDir }
  }

  async preflight(target: ComputeTargetRecord, signal?: AbortSignal): Promise<ComputePreflightResult> {
    signal?.throwIfAborted()
    const { hostAlias, remoteBaseDir } = this.requireHost(target)
    try {
      const stdout = await this.sshExec(
        hostAlias,
        REMOTE_PREFLIGHT_PY,
        JSON.stringify({ remoteBaseDir, pythonBin: target.pythonBin }),
        25_000,
        signal,
      )
      const parsed = JSON.parse(stdout.trim()) as {
        hostname?: string
        pythonVersion?: string
        tmuxAvailable?: boolean
        diskFreeHuman?: string
        writable?: boolean
        writeError?: string
        gpus?: ComputeGpuInfo[]
      }
      const gpus = Array.isArray(parsed.gpus) ? parsed.gpus : []
      return {
        targetId: target.id,
        kind: 'ssh',
        reachable: parsed.writable !== false,
        ...(parsed.hostname ? { hostname: parsed.hostname } : {}),
        ...(parsed.pythonVersion ? { pythonVersion: parsed.pythonVersion } : {}),
        ...(parsed.tmuxAvailable !== undefined ? { tmuxAvailable: parsed.tmuxAvailable } : {}),
        ...(parsed.diskFreeHuman ? { diskFreeHuman: parsed.diskFreeHuman } : {}),
        gpus,
        policy: target.policy,
        activeReservedGpus: 0,
        availableQuotaGpus: target.policy.maxGpus,
        ...(parsed.writable === false ? { error: `远端目录不可写：${parsed.writeError ?? remoteBaseDir}` } : {}),
        note: `SSH 节点 ${hostAlias}（${parsed.hostname ?? 'unknown'}）目录${parsed.writable === false ? '不可写' : '可写'}，检测到 ${gpus.length} 张 GPU，策略上限 maxGpus=${target.policy.maxGpus}。`,
      }
    } catch (error) {
      // An unreachable host is a preflight answer, but a cancellation is the caller's decision and must propagate.
      rethrowIfCancelled(error, signal)
      return {
        targetId: target.id,
        kind: 'ssh',
        reachable: false,
        gpus: [],
        policy: target.policy,
        activeReservedGpus: 0,
        availableQuotaGpus: 0,
        error: error instanceof Error ? error.message : String(error),
      }
    }
  }

  /**
   * One SSH call stages the files and starts the remote supervisor. Once that call goes out the remote run may
   * exist even if the call is cancelled, so `markStartIssued` fires first and every later rejection leaves the
   * outcome unknown: the caller keeps the reservation and lets a status check decide.
   */
  async launch(ctx: ComputeLaunchContext, signal?: AbortSignal, markStartIssued?: () => void): Promise<ManagedRunHandle> {
    signal?.throwIfAborted()
    const { hostAlias } = this.requireHost(ctx.target)
    const remoteRunDir = ctx.workDir
    const safeSessionSuffix = ctx.runId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40)
    const tmuxSession = `werden_${safeSessionSuffix}`

    const stagedFiles = ctx.stagedFiles.map(f => ({
      relPath: f.relPath,
      contentB64: readFileSync(f.absPath).toString('base64'),
    }))
    const configJson = readFileSync(join(ctx.runDir, 'config.json'), 'utf8')
    const cudaDevices = ctx.gpuCount > 0 ? ctx.allocatedGpuIds.join(',') : ''

    const remoteEnv: Record<string, string> = {
      ...ctx.env,
      ...ctx.secretEnv,
      CUDA_VISIBLE_DEVICES: cudaDevices,
      PYTHONUNBUFFERED: '1',
      PYTHONUTF8: '1',
      WERDEN_RUN_ID: ctx.runId,
      WERDEN_RUN_DIR: remoteRunDir,
      WERDEN_METRICS_FILE: `${remoteRunDir}/metrics.jsonl`,
      WERDEN_SUMMARY_FILE: `${remoteRunDir}/summary.json`,
      WERDEN_PROCESS_TOKEN: ctx.processToken,
    }

    signal?.throwIfAborted()
    markStartIssued?.()
    const stdout = await this.sshExec(
      hostAlias,
      REMOTE_LAUNCH_PY,
      JSON.stringify({
        remoteRunDir,
        tmuxSession,
        stagedFiles,
        configJson,
        supervisorSource: REMOTE_SUPERVISOR_PY,
        supervisorSpec: {
          executable: ctx.command.executable,
          args: ctx.command.args,
          env: remoteEnv,
          walltimeMinutes: ctx.walltimeMinutes,
          processToken: ctx.processToken,
          tmuxSession,
          literalSecrets: Object.values(ctx.secretEnv),
        },
      }),
      45_000,
      signal,
    )
    const parsed = JSON.parse(stdout.trim()) as {
      usedTmux?: boolean
      tmuxSession?: string | null
      status?: { pid?: number; supervisorPid?: number }
    }
    return {
      runId: ctx.runId,
      targetId: ctx.target.id,
      targetKind: 'ssh',
      runDir: ctx.runDir,
      remoteRunDir,
      ...(parsed.tmuxSession ? { tmuxSession: parsed.tmuxSession } : {}),
      ...(parsed.status?.pid ? { pid: parsed.status.pid } : {}),
      ...(parsed.status?.supervisorPid ? { supervisorPid: parsed.status.supervisorPid } : {}),
      processToken: ctx.processToken,
    }
  }

  async status(target: ComputeTargetRecord, handle: ManagedRunHandle, signal?: AbortSignal): Promise<ComputeStatusResult> {
    signal?.throwIfAborted()
    const { hostAlias } = this.requireHost(target)
    if (!handle.remoteRunDir) {
      return { state: 'lost', errorTail: '缺少 remoteRunDir，无法查询远端状态' }
    }
    const stdout = await this.sshExec(
      hostAlias,
      REMOTE_STATUS_PY,
      JSON.stringify({
        remoteRunDir: handle.remoteRunDir,
        processToken: handle.processToken,
        tmuxSession: handle.tmuxSession,
      }),
      20_000,
      signal,
    )
    const parsed = JSON.parse(stdout.trim()) as {
      status?: {
        state?: ManagedRunState
        pid?: number
        supervisorPid?: number
        processToken?: string
        exitCode?: number | null
        errorTail?: string
        finishedAt?: number
      } | null
      summary?: Record<string, unknown> | null
      alive?: boolean
      starting?: boolean
      leftover?: boolean
    }
    const st = parsed.status
    const headlineMetrics = extractHeadline(parsed.summary)

    if (st === null) {
      return {
        state: 'lost',
        errorTail: '远端 status.json 缺失',
        absent: true,
        ...(headlineMetrics ? { headlineMetrics } : {}),
      }
    }
    if (!st || !st.processToken || !st.state || !MANAGED_RUN_STATES.includes(st.state) || typeof parsed.alive !== 'boolean') {
      throw new HarnessError('远端状态响应无效，无法确认运行状态', 'SSH_INVALID_STATUS')
    }
    if (st.processToken !== handle.processToken) {
      return { state: 'lost', errorTail: '远端 processToken 不匹配' }
    }
    mkdirSync(handle.runDir, { recursive: true })
    const cached = { ...st, ...(st.errorTail ? { errorTail: redactSecretsFullLine(st.errorTail) } : {}) }
    writeFileSync(join(handle.runDir, 'status.json'), JSON.stringify(cached, null, 2), 'utf8')
    if (parsed.summary) writeFileSync(join(handle.runDir, 'summary.json'), JSON.stringify(parsed.summary, null, 2), 'utf8')
    let finalState: ManagedRunState = st.state
    // A freshly written queued record without a live process may belong to a supervisor that is still starting.
    if ((finalState === 'running' || finalState === 'queued') && !parsed.alive && parsed.starting !== true) {
      finalState = 'lost'
    }
    // A terminal record whose child group still holds processes must not release the quota.
    if (parsed.leftover === true && (finalState === 'completed' || finalState === 'failed' || finalState === 'stopped' || finalState === 'lost')) {
      return {
        state: 'running',
        ...(st.pid ? { pid: st.pid } : {}),
        ...(st.supervisorPid ? { supervisorPid: st.supervisorPid } : {}),
        errorTail: `远端状态文件已记录终态 ${finalState}，但子进程组仍有进程在执行，配额继续占用；进程退出后恢复为 ${finalState}`,
        ...(headlineMetrics ? { headlineMetrics } : {}),
      }
    }
    return {
      state: finalState,
      ...(st.pid ? { pid: st.pid } : {}),
      ...(st.supervisorPid ? { supervisorPid: st.supervisorPid } : {}),
      ...(st.exitCode !== undefined ? { exitCode: st.exitCode } : {}),
      ...(st.errorTail ? { errorTail: redactSecretsFullLine(st.errorTail) } : {}),
      ...(headlineMetrics ? { headlineMetrics } : {}),
      ...(st.finishedAt ? { finishedAt: st.finishedAt } : {}),
    }
  }
  async logs(target: ComputeTargetRecord, handle: ManagedRunHandle, tailLines: number, signal?: AbortSignal): Promise<ManagedRunLogsPage> {
    signal?.throwIfAborted()
    const { hostAlias } = this.requireHost(target)
    if (!handle.remoteRunDir) {
      return { runId: handle.runId, stdoutTail: '', totalLines: 0, metrics: [] }
    }
    const stdout = await this.sshExec(
      hostAlias,
      REMOTE_LOGS_PY,
      JSON.stringify({ remoteRunDir: handle.remoteRunDir, tailLines }),
      25_000,
      signal,
    )
    const parsed = JSON.parse(stdout.trim()) as {
      stdoutTail?: string
      totalLines?: number
      metricsRaw?: string
    }
    const cleanTail = redactSecretsFullLine(parsed.stdoutTail ?? '')
    const cleanMetricsRaw = redactSecretsFullLine(parsed.metricsRaw ?? '')
    mkdirSync(handle.runDir, { recursive: true })
    writeFileSync(join(handle.runDir, 'stdout.log'), cleanTail, 'utf8')
    if (cleanMetricsRaw) writeFileSync(join(handle.runDir, 'metrics.jsonl'), cleanMetricsRaw, 'utf8')
    return {
      runId: handle.runId,
      stdoutTail: cleanTail,
      totalLines: parsed.totalLines ?? cleanTail.split(/\r?\n/).length,
      metrics: parseMetricsJsonlLocal(cleanMetricsRaw),
    }
  }

  async stop(target: ComputeTargetRecord, handle: ManagedRunHandle, signal?: AbortSignal): Promise<ComputeStopResult> {
    // A cancelled stop must never reach the remote driver that sends signals.
    signal?.throwIfAborted()
    const { hostAlias } = this.requireHost(target)
    if (!handle.remoteRunDir) {
      return { stopped: false, state: 'lost', note: '缺少 remoteRunDir' }
    }
    const stdout = await this.sshExec(
      hostAlias,
      REMOTE_STOP_PY,
      JSON.stringify({
        remoteRunDir: handle.remoteRunDir,
        processToken: handle.processToken,
        tmuxSession: handle.tmuxSession,
      }),
      40_000,
      signal,
    )
    // The remote driver's answer is untrusted input: only the documented fields pass, and its text is redacted.
    const parsed = JSON.parse(stdout.trim()) as Partial<ComputeStopResult>
    const known = typeof parsed.state === 'string' && (MANAGED_RUN_STATES as readonly string[]).includes(parsed.state)
    const rawState = known ? parsed.state as ManagedRunState : 'running'
    const stopped = parsed.stopped === true && !parsed.absent && (rawState === 'completed' || rawState === 'failed' || rawState === 'stopped')
    return {
      stopped,
      state: stopped || rawState === 'queued' ? rawState : 'running',
      ...(parsed.absent === true ? { absent: true } : {}),
      ...(typeof parsed.note === 'string' ? { note: redactSecretsFullLine(parsed.note) } : {}),
      ...(typeof parsed.exitCode === 'number' || parsed.exitCode === null ? { exitCode: parsed.exitCode } : {}),
      ...(typeof parsed.errorTail === 'string' ? { errorTail: redactSecretsFullLine(parsed.errorTail) } : {}),
      ...(typeof parsed.finishedAt === 'number' && Number.isFinite(parsed.finishedAt) ? { finishedAt: parsed.finishedAt } : {}),
    }
  }

  async fetchArtifact(target: ComputeTargetRecord, handle: ManagedRunHandle, relPath: string, destPath: string, maxBytes: number, signal?: AbortSignal): Promise<{ readonly bytes: number }> {
    signal?.throwIfAborted()
    const { hostAlias } = this.requireHost(target)
    if (!handle.remoteRunDir) {
      throw new HarnessError('缺少 remoteRunDir', 'ARTIFACT_NOT_FOUND')
    }
    const stdout = await this.sshExec(
      hostAlias,
      REMOTE_FETCH_PY,
      JSON.stringify({ remoteRunDir: handle.remoteRunDir, relPath, maxBytes }),
      30_000,
      signal,
    )
    const parsed = JSON.parse(stdout.trim()) as { error?: string; message?: string; bytes?: number; contentB64?: string }
    if (parsed.error) {
      throw new HarnessError(parsed.message ?? parsed.error, parsed.error)
    }
    const buf = Buffer.from(parsed.contentB64 ?? '', 'base64')
    if (buf.length > maxBytes) {
      throw new HarnessError(`远端产物大小超过上限 ${maxBytes} B`, 'ARTIFACT_TOO_LARGE')
    }
    mkdirSync(dirname(destPath), { recursive: true })
    writeFileSync(destPath, buf)
    return { bytes: buf.length }
  }
}
