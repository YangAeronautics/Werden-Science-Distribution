"""Print and audit one offline HTML figure. Requires Python 3.10+, playwright and pymupdf."""

import argparse
from contextlib import contextmanager
import json
import math
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time
import uuid


VENUES = {
    'cvpr-double': (6.875, 4.5), 'cvpr-single': (3.25, 4.5),
    'icml-double': (6.75, 4.5), 'neurips': (5.5, 4.5),
    'nature-double': (7.205, 4.6), 'nature-single': (3.504, 4.6),
}
GATES = ('no_overflow', 'no_text_overlap', 'min_font_pt', 'valid_media',
         'vector_pdf', 'aspect_and_density', 'honest_audit_receipt')


def positive(value):
    number = float(value)
    if not math.isfinite(number) or number <= 0:
        raise argparse.ArgumentTypeError('expected a finite positive number')
    return number


def arguments():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--html', type=Path, required=True)
    parser.add_argument('--out-prefix', type=Path, required=True)
    parser.add_argument('--venue', choices=VENUES, default='cvpr-double')
    parser.add_argument('--width-in', type=positive)
    parser.add_argument('--max-height-in', type=positive)
    parser.add_argument('--min-font-pt', type=positive, default=7.0)
    parser.add_argument('--dpi', type=int, default=300)
    parser.add_argument('--browser-path', type=Path)
    parser.add_argument('--json-only', action='store_true')
    args = parser.parse_args()
    if args.dpi <= 0 or args.min_font_pt < 7:
        parser.error('require --dpi > 0 and --min-font-pt >= 7')
    width, height = VENUES[args.venue]
    args.width_in = args.width_in or width
    args.max_height_in = args.max_height_in or height
    return args


def installed_browsers():
    for name in ('chromium', 'chromium-browser', 'google-chrome', 'google-chrome-stable', 'microsoft-edge', 'msedge', 'chrome'):
        executable = shutil.which(name)
        if executable:
            yield Path(executable)
    if sys.platform == 'darwin':
        for base in (Path('/Applications'), Path.home() / 'Applications'):
            for name in ('Google Chrome', 'Microsoft Edge', 'Chromium'):
                yield base / (name + '.app') / 'Contents/MacOS' / name
    if os.name == 'nt':
        for variable in ('PROGRAMFILES', 'PROGRAMFILES(X86)', 'LOCALAPPDATA'):
            if base := os.environ.get(variable):
                yield Path(base) / 'Google/Chrome/Application/chrome.exe'
                yield Path(base) / 'Microsoft/Edge/Application/msedge.exe'


AUDIT = r"""async ({width, minPt}) => {
  const style = document.createElement('style');
  document.head.append(style);
  style.textContent = `html,body{margin:0!important;padding:0!important;width:${width}in!important}
    *{animation:none!important;transition:none!important;print-color-adjust:exact}`;
  const root = document.querySelector('.figure-root') || document.querySelector('body > :first-child') || document.body;
  for (const image of document.images) image.loading = 'eager';
  const pending = [...document.images].filter(image => !image.complete);
  if (pending.length) await Promise.race([
    Promise.allSettled(pending.map(image => image.decode())),
    new Promise(resolve => setTimeout(resolve, 5000))
  ]);
  await document.fonts.ready;
  const frame = root.getBoundingClientRect();
  const height = Math.max(1, Math.ceil(frame.height));
  style.textContent += `@page{size:${width}in ${height / 96}in;margin:0}`;
  const issues = [], runs = [], boxes = [], seen = new Set();
  function selector(node) {
    if (node.id && document.querySelectorAll('#' + CSS.escape(node.id)).length === 1)
      return '#' + CSS.escape(node.id);
    if (node === document.body) return 'body';
    const siblings = [...node.parentElement.children].filter(item => item.localName === node.localName);
    const suffix = siblings.length > 1 ? `:nth-of-type(${siblings.indexOf(node)+1})` : '';
    return selector(node.parentElement) + ' > ' + node.localName + suffix;
  }
  function fail(gate, node, message, hint) {
    const target = selector(node);
    const key = JSON.stringify([gate,target,message]);
    if (seen.has(key)) return;
    seen.add(key);
    issues.push({gate, selector:target, message, hint});
  }
  function inside(rect, limit, node, boundary) {
    const excess = Math.max(limit.left-rect.left, rect.right-limit.right, limit.top-rect.top, rect.bottom-limit.bottom);
    if (excess > 0.5) fail('no_overflow', node, `outside ${selector(boundary)} by ${excess.toFixed(2)}px`,
      `Move inside ${selector(boundary)} or enlarge its track by ${Math.ceil(excess)}px; do not clip.`);
  }
  if (root === document.body) fail('no_overflow', root, 'Missing figure container', 'Wrap the figure in a .figure-root element.');
  if (Math.abs(frame.width-width*96) > 0.5 || Math.abs(frame.left) > 0.5 || Math.abs(frame.top) > 0.5 || !frame.height)
    fail('no_overflow', root, `root ${frame.width}x${frame.height} at ${frame.left},${frame.top}`,
      `Set width:100% (${width*96}px), margin:0 and a nonzero in-flow height; reflow columns.`);
  for (const node of [document.body, ...document.body.querySelectorAll('*')]) {
    const rect = node.getBoundingClientRect(), css = getComputedStyle(node);
    const geometry = node instanceof SVGSVGElement && node.getBBox();
    if (node.matches('img,svg') && (!rect.width || !rect.height || (geometry && !geometry.width && !geometry.height) ||
        (node.matches('img') && !(node.complete && node.naturalWidth > 0))))
      fail('valid_media', node, `invalid ${node.localName} ${rect.width}x${rect.height}`,
        node.matches('img') ? 'Embed a decodable base64 data image and size it.' : 'Add visible SVG geometry, a viewBox and positive width and height.');
    if (!node.checkVisibility({checkOpacity:true, checkVisibilityCSS:true})) continue;
    if (node instanceof HTMLElement && css.display !== 'inline') {
      const extraX = node.scrollWidth-node.clientWidth, extraY = node.scrollHeight-node.clientHeight;
      if (extraX > 0 || extraY > 0 || [css.overflowX,css.overflowY].includes('scroll'))
        fail('no_overflow', node, `scroll excess ${extraX}px x ${extraY}px`,
          `Remove scrolling; wrap or shorten the label, add ${extraX}px width or ${extraY}px height as needed.`);
    }
    if (node !== document.body && (rect.width || rect.height)) inside(rect, frame, node, root);
    for (let parent=node.parentElement; parent && parent !== root; parent=parent.parentElement) {
      const clipping = getComputedStyle(parent);
      if (parent.matches('svg') || clipping.overflowX !== 'visible' || clipping.overflowY !== 'visible')
        inside(rect, parent.getBoundingClientRect(), node, parent);
    }
    if (node.matches('.badge,.pill,.tag,[data-badge]')) boxes.push({node, rect, badge:true});
    for (const child of node.childNodes) {
      if (child.nodeType !== Node.TEXT_NODE || !child.textContent.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(child);
      const matrix = node instanceof SVGGraphicsElement && node.getScreenCTM();
      let scale = matrix ? Math.hypot(matrix.c,matrix.d) : node.currentCSSZoom || 1;
      if (!matrix) {
        for (let parent=node; parent; parent=parent.parentElement) {
          const transform = getComputedStyle(parent).transform;
          if (transform === 'none') continue;
          const local = new DOMMatrix(transform);
          scale *= Math.hypot(local.c,local.d);
        }
      }
      const points = parseFloat(css.fontSize)*scale*0.75;
      for (const part of range.getClientRects()) {
        if (!part.width || !part.height) continue;
        inside(part, frame, node, root);
        const bound = node.closest('svg,.badge,.tag,.pill,[data-badge],.card,section');
        if (bound) inside(part, bound.getBoundingClientRect(), node, bound);
        if (points < minPt - 0.001) fail('min_font_pt', node, `${points.toFixed(3)}pt: ${child.textContent.trim().slice(0,40)}`,
          `Use font-size >= ${Math.max(9.6,Math.ceil(minPt/0.75/scale*10)/10)}px here; shorten text rather than scaling it down.`);
        runs.push({node, rect:part, points});
      }
    }
  }
  boxes.push(...runs);
  boxes.sort((first,second) => first.rect.left-second.rect.left);
  for (const [index, first] of boxes.entries()) {
    for (let next=index+1; next<boxes.length; next++) {
      const second = boxes[next];
      const dx = Math.min(first.rect.right,second.rect.right)-second.rect.left;
      if (second.rect.left >= first.rect.right) break;
      const dy = Math.min(first.rect.bottom,second.rect.bottom)-Math.max(first.rect.top,second.rect.top);
      if (dx <= 0.45 || dy <= 0.45 || (first.badge && first.node.contains(second.node)) ||
          (second.badge && second.node.contains(first.node))) continue;
      fail('no_text_overlap', first.node, `overlap ${selector(second.node)}: ${dx.toFixed(2)} x ${dy.toFixed(2)}px`,
        `Separate from ${selector(second.node)} by ${Math.ceil(dx+2)}px horizontally or ${Math.ceil(dy+2)}px vertically.`);
    }
  }
  return {issues, root:selector(root), heightPx:height, widthPx:frame.width, textRuns:runs.length,
    minDomPt:runs.length ? Math.min(...runs.map(run=>run.points)) : null,
    textAreaRatio:runs.reduce((sum,run)=>sum+run.rect.width*run.rect.height,0)/(width*96*height)};
}"""


def windows_pipes_available():
    if os.name != 'nt':
        return True
    from asyncio.windows_utils import pipe
    import _winapi
    try:
        for handle in pipe():
            _winapi.CloseHandle(handle)
        return True
    except PermissionError:
        return False


@contextmanager
def scratch(parent):
    parent = Path(parent).resolve()
    folder = parent / ('figure-print-' + uuid.uuid4().hex)
    folder.mkdir()
    try:
        yield folder
    finally:
        if folder.resolve().parent == parent:
            shutil.rmtree(folder)


def print_windows_shell(options, path, pdf):
    """Use Playwright's bundled driver over loopback when asyncio cannot open Windows named pipes."""
    import playwright
    driver = Path(playwright.__file__).parent / 'driver'
    cache = Path(os.environ.get('PLAYWRIGHT_BROWSERS_PATH') or Path(os.environ['LOCALAPPDATA']) / 'ms-playwright')
    shells = cache.glob('chromium_headless_shell-*/**/chrome-headless-shell.exe')
    executable = path or max(shells, key=lambda item: item.stat().st_mtime, default=None)
    if not executable:
        executable = next((item for item in installed_browsers() if item.is_file()), None)
    if not executable:
        raise RuntimeError('No installed Chromium; run python -m playwright install chromium')
    script = """
    const input = JSON.parse(require('fs').readFileSync(0,'utf8'));
    (async () => {
      const browser = await require(input.driver).chromium.connectOverCDP(input.endpoint);
      const page = browser.contexts()[0].pages()[0];
      await page.setViewportSize(input.viewport);
      await page.context().setOffline(true);
      await page.emulateMedia({media:'print'});
      await page.setContent(`<!doctype html><meta http-equiv="Content-Security-Policy" content="script-src 'none'; object-src 'none'; frame-src 'none'">` + input.html);
      const result = await page.evaluate(""" + AUDIT + """, input.settings);
      await page.pdf({path:input.pdf, printBackground:true, preferCSSPageSize:true});
      await browser.close();
      process.stdout.write(JSON.stringify(result));
    })().catch(error => {console.error(error.message);process.exit(1)});
    """
    with scratch(tempfile.gettempdir()) as profile:
        command = [str(executable.resolve()), '--headless', '--single-process', '--in-process-gpu', '--disable-gpu',
                   '--disable-background-networking', '--disable-features=UseSkiaRenderer,VizDisplayCompositor,MojoIpcz',
                   '--disable-threaded-compositing', '--disable-threaded-animation', '--remote-debugging-port=0',
                   '--user-data-dir=' + str(profile), 'about:blank']
        process = subprocess.Popen(command, cwd=profile, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            port_file = Path(profile) / 'DevToolsActivePort'
            for attempt in range(100):
                if port_file.exists() or process.poll() is not None:
                    break
                time.sleep(0.1)
            if not port_file.exists():
                raise RuntimeError('Chromium did not start in the Windows print environment')
            port, endpoint = port_file.read_text(encoding='utf-8').splitlines()
            request = dict(options, driver=str(driver / 'package'), pdf=str(pdf), endpoint=f'ws://127.0.0.1:{port}{endpoint}')
            try:
                result = subprocess.run([driver / 'node.exe', '-e', script], input=json.dumps(request).encode(),
                                        capture_output=True, timeout=60)
            except subprocess.TimeoutExpired as error:
                raise RuntimeError('Chromium print timed out after 60 seconds') from error
            if result.returncode:
                raise RuntimeError(result.stderr.decode(errors='replace').strip())
            return json.loads(result.stdout)
        finally:
            if process.poll() is None:
                process.terminate()
                process.wait(timeout=10)


def print_figure(args, pdf):
    from playwright.sync_api import Error, sync_playwright
    options = dict(html=args.html.read_text(encoding='utf-8-sig'),
                   viewport=dict(width=math.ceil(args.width_in*96), height=math.ceil(args.max_height_in*96)),
                   settings=dict(width=args.width_in, minPt=args.min_font_pt))
    if not windows_pipes_available():
        return print_windows_shell(options, args.browser_path, pdf)
    with sync_playwright() as engine:
        paths = [args.browser_path] if args.browser_path else [None, *(item for item in installed_browsers() if item.is_file())]
        for path in dict.fromkeys(paths):
            try:
                browser = engine.chromium.launch(executable_path=path, headless=True)
                break
            except Error as error:
                failure = error
        else:
            raise failure
        try:
            page = browser.new_page(viewport=options['viewport'], offline=True, java_script_enabled=False)
            page.emulate_media(media='print')
            page.set_content(options['html'])
            result = page.evaluate(AUDIT, options['settings'])
            page.pdf(path=pdf, print_background=True, prefer_css_page_size=True)
            return result
        finally:
            browser.close()


def density(page, pymupdf):
    sample = page.get_pixmap(dpi=96, colorspace=pymupdf.csGRAY, alpha=False)
    light = sample.samples.translate(bytes(int(value >= 225) for value in range(256)))
    rows = [sum(light[offset:offset+sample.width]) for offset in range(0, len(light), sample.width)]
    columns = [sum(light[index::sample.width]) for index in range(sample.width)]

    def gap(counts, length):
        pattern = ''.join(' ' if count >= length*0.99 else '.' for count in counts)
        return max(map(len, pattern.split('.'))) / len(counts)

    return sum(light)/len(light), max(gap(rows, sample.width), gap(columns, sample.height))


def inspect_pdf(args, pdf, png, metrics, fail):
    import pymupdf
    with pymupdf.open(pdf) as document:
        page = document[0]
        page.get_pixmap(dpi=args.dpi, alpha=False).save(png)
        width, height = page.rect.width / 72, page.rect.height / 72
        preview = pymupdf.Pixmap(str(png))
        metrics.update(pngPixels=[preview.width, preview.height], pngDpi=[preview.xres, preview.yres])
        if (preview.xres != args.dpi or preview.yres != args.dpi or
                abs(preview.width-width*args.dpi) > 1 or abs(preview.height-height*args.dpi) > 1):
            fail('honest_audit_receipt', metrics['root'], 'PNG size or DPI differs from printed page',
                 'Regenerate the preview directly from this PDF at the requested DPI.')
        chars = len(page.get_text().strip())
        paths = len(page.get_drawings())
        root = metrics['root']
        metrics.update(pages=len(document), widthIn=width, heightIn=height, text_chars=chars, vectorPaths=paths)
        if len(document) != 1 or abs(width-args.width_in) > 0.03 or abs(height-metrics['heightPx']/96) > 0.03:
            fail('vector_pdf', root, f'{len(document)} page(s), {width:.3f} x {height:.3f}in',
                 'Remove page breaks, extra body siblings and competing @page rules; fit the measured root.')
        if not chars or not paths:
            fail('vector_pdf', root, f'{chars} text characters, {paths} paths',
                 'Keep labels as HTML or SVG text and geometry as inline vector paths, not a screenshot.')
        spans = [span for block in page.get_text('dict', flags=pymupdf.TEXTFLAGS_TEXT)['blocks']
                 for line in block.get('lines', []) for span in line['spans'] if span['text'].strip()]
        if spans:
            smallest = min(spans, key=lambda span: span['size'])
            metrics['minPdfPt'] = smallest['size']
            if smallest['size'] < args.min_font_pt - 0.001:
                fail('min_font_pt', root, f'PDF {smallest["size"]:.3f}pt: {smallest["text"][:50]}',
                     f'Remove transforms or increase this printed label to at least {args.min_font_pt}pt.')
        ratio, empty = density(page, pymupdf)
        metrics.update(whitespaceRatio=ratio, largestGapRatio=empty)
        if height > args.max_height_in + 0.001 or metrics['heightPx'] > args.max_height_in*96 + 0.01:
            fail('aspect_and_density', root, f'height {height:.3f}in exceeds {args.max_height_in}in',
                 f'Reduce vertical padding or split panels to fit {math.floor(args.max_height_in*96)}px.')
        if not 0.20 <= ratio <= 0.98 or empty >= 0.45 or metrics['textAreaRatio'] > 0.65:
            fail('aspect_and_density', root, f"whitespace {ratio:.1%}, gap {empty:.1%}, text {metrics['textAreaRatio']:.1%}",
                 'Remove empty tracks and fixed heights.' if ratio > 0.98 or empty >= 0.45 else
                 'Move prose to the caption; add gutters and use lighter card fills.')


def main():
    args = arguments()
    prefix = args.out_prefix
    pdf, png, receipt = (Path(str(prefix) + suffix) for suffix in ('.pdf', '.png', '.audit.json'))
    issues, hints = [], []
    gates = dict.fromkeys(GATES, False)
    metrics = dict(dpi=args.dpi, targetWidthIn=args.width_in, maxHeightIn=args.max_height_in, minFontPt=args.min_font_pt)

    def fail(gate, selector, message, hint):
        issues.append(dict(gate=gate, selector=selector, message=message))
        hints.append(f'{selector}: {hint}')
        gates[gate] = False

    try:
        prefix.parent.mkdir(parents=True, exist_ok=True)
        if args.html.resolve() in (pdf.resolve(), png.resolve(), receipt.resolve()):
            raise ValueError('Input must differ from all output files')
        with scratch(prefix.parent) as folder:
            draft = folder / 'figure.pdf'
            preview = folder / 'figure.png'
            layout = print_figure(args, draft)
            for gate in GATES[:4]:
                gates[gate] = True
            for issue in layout.pop('issues'):
                fail(**issue)
            metrics.update(layout)
            inspect_pdf(args, draft, preview, metrics, fail)
            draft.replace(pdf)
            preview.replace(png)
            for gate in GATES[4:]:
                gates[gate] = not any(issue['gate'] == gate for issue in issues)
    except Exception as error:
        fail('honest_audit_receipt', 'body', f'{type(error).__name__}: {error}',
             'Check input, writable output, playwright, pymupdf and Chromium (--browser-path); do not use stale outputs.')
    report = {'journal': args.venue, 'pass': all(gates.values()), 'gates': gates, 'metrics': metrics,
              'issues': issues, 'repairHints': hints}
    if 'widthIn' in metrics:
        report['geometry'] = {'width_mm': metrics['widthIn']*25.4, 'height_mm': metrics['heightIn']*25.4}
    if 'minPdfPt' in metrics:
        report['fonts'] = {'min_pt': metrics['minPdfPt']}
    try:
        if args.html.resolve() != receipt.resolve():
            receipt.write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    except OSError as error:
        fail('honest_audit_receipt', 'body', str(error), 'Choose a writable --out-prefix.')
        report['pass'] = False
    if not args.json_only:
        print(f'{sum(gates.values())}/7 gates; {len(issues)} issue(s); {receipt}', file=sys.stderr)
    print(json.dumps(report))
    return 0 if report['pass'] else 2


if __name__ == '__main__':
    sys.exit(main())
