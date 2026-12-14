import { createReadStream, existsSync, statSync } from 'node:fs'
import type { ServerResponse } from 'node:http'
import { dirname, extname, join, normalize, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

// The dashboard: static files built by scripts/build-dashboard.mjs into a
// `dashboard` folder beside this module (dist/dashboard, or next to
// bridge.mjs in the app's bundle). A bridge built without it serves none.

const root = join(dirname(fileURLToPath(import.meta.url)), 'dashboard')

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
}

export function dashboardAvailable(): boolean {
  return existsSync(join(root, 'index.html'))
}

function fileFor(path: string): string | null {
  let decoded: string
  try {
    decoded = decodeURIComponent(path)
  } catch {
    return null
  }
  const file = normalize(join(root, decoded))
  if (file !== root && !file.startsWith(root + sep)) return null
  try {
    return statSync(file).isFile() ? file : null
  } catch {
    return null
  }
}

/**
 * Answer a GET with a dashboard file. Paths that aren't files get index.html,
 * so the dashboard's own routes survive a reload. False if there is no
 * dashboard to serve.
 */
export function serveDashboard(path: string, res: ServerResponse, headOnly: boolean): boolean {
  if (!dashboardAvailable()) return false
  const file = fileFor(path === '/' ? '/index.html' : path) ?? (extname(path) ? null : join(root, 'index.html'))
  if (!file) return false
  const type = TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream'
  res.writeHead(200, {
    'Content-Type': type,
    'Content-Length': statSync(file).size,
    // Files aren't fingerprinted, so always check back.
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  })
  if (headOnly) res.end()
  else createReadStream(file).pipe(res)
  return true
}
