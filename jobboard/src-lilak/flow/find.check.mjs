// The find box and the short id: npm run check
import assert from 'node:assert/strict'
import { jobHash, hashQuery, jobMatches } from './find.js'

const job = { id: 'r1', name: 'remote', recipe: 'remote', record: { jobId: '20261212-101500-326bbd', title: 'u 대 v 맞춤', run: '124', tags: ['job/326bbd'] } }
const other = { id: 'r2', name: 'pid', record: { jobId: '20261212-101501-ad8801', title: 'pid' } }

assert.equal(jobHash(job), '326bbd')
for (const q of ['326bbd', '::326bbd', '#326bbd', '#job/326bbd', '  ::326BBD ', '6bbd']) {
  assert.ok(jobMatches(job, q), q)                         // every way of writing it finds the job
  assert.ok(!jobMatches(other, q), q)                      // and not another one
}
assert.equal(hashQuery('remote'), null)                    // ordinary words stay words
assert.ok(jobMatches(job, 'remote') && jobMatches(job, '맞춤') && jobMatches(job, '124'))
assert.ok(!jobMatches(other, 'remote'))
assert.ok(jobMatches(other, ''))                           // nothing typed: every job
console.log('find ok')
