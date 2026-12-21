#!/usr/bin/env node
/**
 * 安装科研角色头像的真实二进制文件。
 *
 * shadcn registry:file 以 UTF-8 文本写文件，不能直接分发 PNG。此脚本改为下载
 * 版本化 ZIP，验证 SHA-256、文件清单和 PNG/IHDR 后再写入 public/assets。
 * 用法：node scripts/install-research-agent-avatar-assets.mjs
 * 离线：node scripts/install-research-agent-avatar-assets.mjs --archive <zip 路径>
 */
import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { unzipSync } from "fflate"

const manifest = JSON.parse(
  fs.readFileSync(
    path.join(import.meta.dirname, "research-agent-avatar-assets.json"),
    "utf8"
  )
)

function argument(name) {
  const index = process.argv.indexOf(name)
  if (index < 0) return undefined
  const value = process.argv[index + 1]
  if (!value || value.startsWith("--")) {
    throw new Error(`${name} 缺少参数值`)
  }
  return value
}

const cwd = path.resolve(argument("--cwd") ?? process.cwd())
const archive = argument("--archive") ?? manifest.archiveUrl

async function readArchive(source) {
  if (/^https?:\/\//.test(source)) {
    const response = await fetch(source, {
      signal: AbortSignal.timeout(30_000),
    })
    if (!response.ok) {
      throw new Error(`头像压缩包下载失败：HTTP ${response.status} ${source}`)
    }
    return Buffer.from(await response.arrayBuffer())
  }
  if (/^[a-z][a-z\d+.-]*:\/\//i.test(source)) {
    throw new Error(`不支持的头像压缩包协议：${source}`)
  }
  return fs.readFileSync(path.resolve(cwd, source))
}

const archiveBytes = await readArchive(archive)
const actualSha256 = crypto
  .createHash("sha256")
  .update(archiveBytes)
  .digest("hex")
if (actualSha256 !== manifest.sha256 || archiveBytes.length !== manifest.bytes) {
  throw new Error("头像压缩包校验失败：SHA-256 或字节长度与清单不一致")
}

const entries = unzipSync(new Uint8Array(archiveBytes))
const actualFiles = Object.keys(entries).sort()
const expectedFiles = [...manifest.files].sort()
if (JSON.stringify(actualFiles) !== JSON.stringify(expectedFiles)) {
  throw new Error("头像压缩包文件清单与版本清单不一致")
}

const destination = path.join(
  cwd,
  "public",
  "assets",
  "research-agent-avatars"
)
for (const relative of expectedFiles) {
  if (!/^png\/(32|64|128|256|512)\/[a-z0-9-]+\.png$/.test(relative)) {
    throw new Error(`头像压缩包包含不安全或未知路径：${relative}`)
  }
  const bytes = Buffer.from(entries[relative])
  if (
    bytes.length < 24 ||
    bytes.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a"
  ) {
    throw new Error(`不是有效 PNG：${relative}`)
  }
  const expectedSize = Number(relative.split("/")[1])
  if (
    bytes.readUInt32BE(16) !== expectedSize ||
    bytes.readUInt32BE(20) !== expectedSize
  ) {
    throw new Error(`PNG 实际尺寸与目录不一致：${relative}`)
  }
  const output = path.join(destination, ...relative.split("/"))
  fs.mkdirSync(path.dirname(output), { recursive: true })
  fs.writeFileSync(output, bytes)
}

console.log(
  `[research-agent-avatars] 已安装并验证 ${expectedFiles.length} 张 PNG（v${manifest.version}）：${destination}`
)
