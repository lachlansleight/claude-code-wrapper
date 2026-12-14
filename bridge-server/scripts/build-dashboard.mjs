#!/usr/bin/env node
// Builds the dashboard (dashboard/) into static files the bridge serves:
//
//   node scripts/build-dashboard.mjs [outdir] [--local]     (default: dist/dashboard)
//
// --local leaves out what only a hosted bridge uses, the Firebase sign-in
// code and the Face Editor: that is the build the Mac app carries.
//
// The pages are React, bundled by esbuild; the styles are Tailwind
// (dashboard/tailwind.config.cjs, dashboard/src/site.css).
//
// The bridge looks for a `dashboard` folder beside its own script, so the
// default sits next to dist/index.js; the app's bundle puts it next to
// bridge.mjs.

import autoprefixer from 'autoprefixer'
import { build, transform } from 'esbuild'
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import postcss from 'postcss'
import tailwindcss from 'tailwindcss'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const src = join(root, 'dashboard')
const args = process.argv.slice(2)
const local = args.includes('--local')
const outdir = resolve(args.find((a) => !a.startsWith('--')) ?? join(root, 'dist/dashboard'))
const noFirebase = join(src, 'src/no-firebase.ts')

/** A local bridge keeps no presets, so its site has no editor for them. */
const withoutFaceEditor = {
  name: 'without-face-editor',
  setup(build) {
    build.onResolve({ filter: /^\.\/FaceEditor$/ }, () => ({ path: join(src, 'src/no-face-editor.tsx') }))
  },
}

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
  plugins: local ? [withoutFaceEditor] : [],
  // Licence comments of the bundled packages go in a .LEGAL.txt beside each file.
  legalComments: 'linked',
  logLevel: 'warning',
})

// The stylesheet: Tailwind, with the classes the source actually uses.
const stylesheet = join(src, 'src/site.css')
const styled = await postcss([tailwindcss({ config: join(src, 'tailwind.config.cjs') }), autoprefixer]).process(
  readFileSync(stylesheet, 'utf8'),
  { from: stylesheet },
)
for (const warning of styled.warnings()) console.warn(String(warning))
writeFileSync(join(outdir, 'assets/main.css'), (await transform(styled.css, { loader: 'css', minify: true })).code)

// The font the stylesheet names, so no page asks a font service for it.
copyFileSync(
  join(root, 'node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2'),
  join(outdir, 'assets/inter-latin.woff2'),
)

// The verb editor's synth is an AudioWorklet, which a page loads by address.
if (!local) {
  copyFileSync(join(src, 'public/verb-synth.worklet.js'), join(outdir, 'assets/verb-synth.worklet.js'))
}

copyFileSync(join(src, 'index.html'), join(outdir, 'index.html'))
copyFileSync(join(src, 'favicon.svg'), join(outdir, 'favicon.svg'))
console.log(`built ${outdir}`)
