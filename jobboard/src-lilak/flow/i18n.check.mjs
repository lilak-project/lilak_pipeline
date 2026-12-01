// Every word jobboard asks for has a Korean and an English string: node src-lilak/flow/i18n.check.mjs
// (2026-12-02: three keys were lost with a line of dead ones, and buttons showed the key's name.)
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const src = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const files = []
const walk = (d) => { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) { if (f !== 'i18n') walk(p) } else if (/\.(jsx?|mjs)$/.test(f)) files.push(p) } }
walk(src)
const used = new Set(files.flatMap((f) => [...fs.readFileSync(f, 'utf8').matchAll(/\btrx?\(\s*['"`]([a-z0-9_]+)['"`]/g)].map((m) => m[1])))
const keys = (lang) => new Set(['flow/i18n', 'i18n'].flatMap((d) => [...fs.readFileSync(path.join(src, d, `${lang}.js`), 'utf8')
  .matchAll(/(?:^|,)\s*([a-z0-9_]+)\s*:/gm)].map((m) => m[1])))
for (const lang of ['ko', 'en']) {
  const have = keys(lang)
  assert.deepEqual([...used].filter((k) => !k.startsWith('rk_') && !have.has(k)), [], `${lang}: keys with no string`)
}
console.log('ok')
