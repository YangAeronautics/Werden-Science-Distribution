/** The browser exposes upload byte counts on XMLHttpRequest.upload. Keep 100% for a committed receipt. */
export function uploadWithProgress(url: string, file: File, signal: AbortSignal, report: (progress: number) => void): Promise<string> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const xhr = new XMLHttpRequest()
    const abort = () => xhr.abort()
    xhr.open('POST', url)
    xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream')
    xhr.responseType = 'json'
    xhr.upload.onprogress = event => {
      if (event.lengthComputable && event.total > 0) report(Math.min(99, Math.floor(100 * event.loaded / event.total)))
    }
    xhr.onload = () => {
      if (xhr.status < 200 || xhr.status >= 300) reject(new Error(`上传失败：${file.name}（${xhr.status}）`))
      else if (typeof xhr.response?.receiptId !== 'string' || !xhr.response.receiptId.trim()) reject(new Error('宿主未返回附件回执'))
      else resolve(xhr.response.receiptId)
    }
    xhr.onerror = () => reject(new Error(`附件上传网络错误：${file.name}`))
    xhr.onabort = () => reject(signal.reason ?? new DOMException('Aborted', 'AbortError'))
    xhr.onloadend = () => signal.removeEventListener('abort', abort)
    signal.addEventListener('abort', abort, { once: true })
    try { xhr.send(file) } catch (error) {
      signal.removeEventListener('abort', abort)
      reject(error)
    }
  })
}
