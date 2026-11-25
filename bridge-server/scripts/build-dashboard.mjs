#!/usr/bin/env node
// Builds the dashboard (dashboard/) into static files the bridge serves:
//
//   node scripts/build-dashboard.mjs [outdir] [--local]     (default: dist/dashboard)
//
// --local leaves out the Firebase sign-in code, which only a hosted bridge
// uses: that is the build the Mac app carries.
//
// The bridge looks for a `dashboard` folder beside its own script, so the
// default sits next to dist/index.js; the app's bundle puts it next to
// bridge.mjs.

import { build } from 'esbuild'
import { copyFileSync, mkdirSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const src = join(root, 'dashboard')
const args = process.argv.slice(2)
const local = args.includes('--local')
const outdir = resolve(args.find((a) => !a.startsWith('--')) ?? join(root, 'dist/dashboard'))
const noFirebase = join(src, 'src/no-firebase.ts')

rmSync(outdir, { recursive: true, force: true })
mkdirSync(join(outdir, 'assets'), { recursive: true })

await build({
  entryPoints: { main: join(src, 'src/main.tsx') },
  outdir: join(outdir, 'assets'),
  bundle: true,
  // Firebase's sign-in code is loaded only on a hosted bridge that uses it.
  splitting: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  minify: true,
  sourcemap: false,
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' },
  alias: local ? { 'firebase/app': noFirebase, 'firebase/auth': noFirebase } : {},
  // Licence comments of the bundled packages go in a .LEGAL.txt beside each file.
  legalComments: 'linked',
  logLevel: 'warning',
})

copyFileSync(join(src, 'index.html'), join(outdir, 'index.html'))
copyFileSync(join(src, 'favicon.svg'), join(outdir, 'favicon.svg'))
console.log(`built ${outdir}`)
