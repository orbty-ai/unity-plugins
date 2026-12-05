// A stand-in for Unity's custom editor host: the same shell (CSP, design tokens, html class, and the
// part of `window.weunity` this viewer uses) in a sandboxed srcdoc frame, posting the file's bytes once
// the editor is ready. Headless Chromium only.
import { chromium } from 'playwright-core'
import { readFileSync } from 'node:fs'
import path from 'node:path'

const HERE = import.meta.dirname
export const EDITOR_HTML = readFileSync(path.resolve(HERE, '..', '..', 'editor', 'index.html'), 'utf8')

// Same as PLUGIN_PANEL_CSP in Unity's src/shared/plugins/plugin-panel-shell.ts.
const CSP =
  "default-src 'none'; connect-src 'none'; script-src 'unsafe-inline'; " +
  "style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'"

// Unity's light and dark tokens from src/renderer/src/assets/main.css.
const TOKENS = {
  light: {
    background: '#fff', foreground: '#0a0a0a', card: '#fff', 'card-foreground': '#0a0a0a', popover: '#fff',
    'popover-foreground': '#0a0a0a', primary: '#171717', 'primary-foreground': '#fafafa', secondary: '#f5f5f5',
    'secondary-foreground': '#171717', muted: '#f5f5f5', 'muted-foreground': '#737373', accent: '#f5f5f5',
    'accent-foreground': '#171717', destructive: '#e40014', 'destructive-foreground': '#fcf3f3', border: '#e5e5e5',
    input: '#e5e5e5', ring: '#a1a1a1', radius: '0.625rem'
  },
  dark: {
    background: '#0a0a0a', foreground: '#fafafa', card: '#171717', 'card-foreground': '#fafafa', popover: '#171717',
    'popover-foreground': '#fafafa', primary: '#e5e5e5', 'primary-foreground': '#171717', secondary: '#262626',
    'secondary-foreground': '#fafafa', muted: '#262626', 'muted-foreground': '#a1a1a1', accent: '#404040',
    'accent-foreground': '#fafafa', destructive: '#ff6568', 'destructive-foreground': '#df2225',
    border: 'rgb(255 255 255 / 0.07)', input: 'rgb(255 255 255 / 0.15)', ring: '#737373', radius: '0.625rem'
  }
}

// The document half of Unity's frame API; the real one is in Unity's plugin-panel-shell.ts.
const UNITY_SHIM = `(function () {
  var listeners = []
  var post = function (message) { window.parent.postMessage(Object.assign({ weunity: 1 }, message), '*') }
  window.weunity = Object.freeze({
    document: Object.freeze({
      onDidChange: function (fn) { listeners.push(fn); return { dispose: function () {} } }
    })
  })
  window.addEventListener('message', function (event) {
    var m = event.data
    if (event.source !== window.parent || !m || m.weunity !== 1 || m.kind !== 'evt') return
    if (m.event === 'ping') post({ kind: 'evt', event: 'pong', payload: m.payload })
    if (m.event === 'editor.document') listeners.forEach(function (fn) { fn(m.payload) })
  })
  post({ kind: 'evt', event: 'ready', payload: { protocol: 1 } })
})()`

export function frameDocument(theme = 'light', html = EDITOR_HTML) {
  const tokens = Object.entries(TOKENS[theme]).map(([name, value]) => `--unity-${name}:${value};`).join('')
  return (
    `<!doctype html>\n<html class="${theme}">\n<head>\n<meta charset="utf-8">\n` +
    `<meta http-equiv="Content-Security-Policy" content="${CSP}">\n` +
    `<style id="unity-design-tokens">:root{${tokens}}</style>\n` +
    `<script>${UNITY_SHIM}</script>\n</head>\n${html}`
  )
}

const HOST_PAGE = `<!doctype html><html><head><style>html,body{margin:0;height:100%}iframe{border:0;width:100%;height:100%;display:block}</style></head>
<body><iframe id="editor" sandbox="allow-scripts"></iframe><script>
window.__messages = []
window.__readyCount = 0
window.addEventListener('message', (event) => {
  if (event.source !== document.getElementById('editor').contentWindow) return
  window.__messages.push(event.data)
  if (event.data && event.data.event === 'ready') window.__readyCount++
})
window.__post = (payload) => document.getElementById('editor').contentWindow.postMessage(
  { weunity: 1, kind: 'evt', event: 'editor.document', payload },
  '*'
)
window.__version = 0
window.__postBytes = (base64, fileType, version = ++window.__version) => {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  const sentAt = Date.now()
  document.getElementById('editor').contentWindow.postMessage(
    { weunity: 1, kind: 'evt', event: 'editor.document', payload: { version, readOnly: true, fileType, content: { kind: 'bytes', bytes: bytes.buffer } } },
    '*',
    [bytes.buffer]
  )
  return sentAt
}
</script></body></html>`

export async function launch() {
  return chromium.launch({ headless: true })
}

/**
 * Opens a fresh host page with the editor frame and waits for `ready`.
 * @returns {Promise<{ page: import('playwright-core').Page, frame: import('playwright-core').Frame }>}
 */
export async function openEditor(browser, { theme = 'light', width = 1280, height = 800 } = {}) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2 })
  const errors = []
  page.on('pageerror', (error) => errors.push(error))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(new Error(message.text()))
  })
  await page.setContent(HOST_PAGE)
  await page.evaluate((srcdoc) => (document.getElementById('editor').srcdoc = srcdoc), frameDocument(theme))
  await page.waitForFunction(() => window.__readyCount > 0)
  const frame = page.frames().find((candidate) => candidate !== page.mainFrame())
  return { page, frame, errors }
}

/** Posts the file and resolves with milliseconds from the post to the first painted grid cell. */
export async function postFile(page, frame, bytes, fileType, { waitFor = '#count:not(:empty)' } = {}) {
  const painted = frame.evaluate(async (selector) => {
    const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve))
    while (!document.querySelector(selector)) await nextFrame()
    await nextFrame()
    return Date.now()
  }, waitFor)
  const sentAt = await page.evaluate(
    ([base64, type]) => window.__postBytes(base64, type),
    [Buffer.from(bytes).toString('base64'), fileType]
  )
  return (await painted) - sentAt
}
