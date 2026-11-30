// Copies core's green/share.ts and everything it imports (plus the grid helpers the
// share job uses) into supabase/functions/_shared/core/, keeping the folder layout
// and adding the `.ts` extensions Deno needs (#1505). `--check` reports drift instead.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { addTsExt } from './vendor-transform.mjs'

const SRC = 'packages/core/src'
const VEN = 'supabase/functions/_shared/core'
const ENTRIES = ['green/share.ts', 'green/week-summary.ts', 'green/codec.ts', 'green/frame.ts', 'green/slope.ts', 'green/polyline.ts']

/** Every core file the entries reach through relative imports. */
export function greenShareFiles() {
  const seen = new Set()
  const walk = (file) => {
    if (seen.has(file)) return
    seen.add(file)
    const src = readFileSync(join(SRC, file), 'utf8')
    for (const m of src.matchAll(/^(?:import|export)(\s+type)?[^'"]*?\bfrom\s*['"]([^'"]+)['"]/gm)) {
      const spec = m[2]
      if (!spec.startsWith('.')) {
        if (m[1]) continue // a type-only import is erased
        throw new Error(`${file} imports ${spec}; the share job can't vendor it`)
      }
      const base = join(dirname(file), spec)
      walk(existsSync(join(SRC, base + '.ts')) ? base + '.ts' : join(base, 'index.ts'))
    }
  }
  ENTRIES.forEach(walk)
  return [...seen].sort()
}

export function checkGreenShare() {
  let drift = false
  for (const f of greenShareFiles()) {
    const want = addTsExt(readFileSync(join(SRC, f), 'utf8'))
    const have = existsSync(join(VEN, f)) ? readFileSync(join(VEN, f), 'utf8') : null
    if (have !== want) {
      drift = true
      console.error(`DRIFT: ${VEN}/${f} != ${SRC}/${f}${have == null ? ' (missing)' : ''}`)
    }
  }
  return !drift
}

if (process.argv[1] && relative(process.cwd(), process.argv[1]) === 'scripts/vendor-green-share.mjs') {
  if (process.argv.includes('--check')) process.exit(checkGreenShare() ? 0 : 1)
  for (const f of greenShareFiles()) {
    mkdirSync(dirname(join(VEN, f)), { recursive: true })
    writeFileSync(join(VEN, f), addTsExt(readFileSync(join(SRC, f), 'utf8')))
    console.log(`vendored: ${f}`)
  }
}
