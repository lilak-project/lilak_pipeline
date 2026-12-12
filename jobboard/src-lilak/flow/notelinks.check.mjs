// jobboard ↔ note links and shared pictures: npm run check
import assert from 'node:assert/strict'
import { splitRefs, jobFigures, jobFileMarkdown } from './notelinks.js'

const jobs = { '326bbd': 'jobrun-20261212-124750-326bbd', d11e19: 'jobrun-x-d11e19' }
const titles = new Map([['SpiRIT PID u 대 v 슬라이스 맞춤 그림 모음', 'n1']])
const parts = splitRefs('판 3(::d11e19)과 같다. 그림: #job/326bbd/01. 노트 "SpiRIT PID u 대 v 슬라이스 맞춤 그림 모음"의 판 4. ::ffffff', (h) => jobs[h], titles)
assert.deepEqual(parts.filter((p) => p.t !== 'text').map((p) => [p.t, p.id]), [['job', 'jobrun-x-d11e19'], ['note', 'n1']])
assert.equal(parts.map((p) => p.v).join(''), '판 3(::d11e19)과 같다. 그림: #job/326bbd/01. 노트 "SpiRIT PID u 대 v 슬라이스 맞춤 그림 모음"의 판 4. ::ffffff')   // nothing lost
assert.deepEqual(splitRefs('[[SpiRIT PID u 대 v 슬라이스 맞춤 그림 모음]] and "no such note"', () => null, titles).filter((p) => p.t === 'note').length, 1)

const body = `## 판 4 (::326bbd)

슬라이스별 u 히스토그램(#job/326bbd/03).
![[uv_326bbd_03_u_slices.png]]

mean 대 v(#job/326bbd/02)
![[uv_326bbd_02_mean_sigma_vs_v.png]]

![[other_job.png]]
#job/d11e19/01 ![[d11.png]]`
assert.deepEqual(jobFigures(body, '326bbd').map((f) => [f.n, f.name]), [[2, 'uv_326bbd_02_mean_sigma_vs_v.png'], [3, 'uv_326bbd_03_u_slices.png']])
assert.deepEqual(jobFigures(body, 'd11e19').map((f) => f.name), ['d11.png'])                  // the tag on the embed's own line
assert.equal(jobFigures(body, 'abcdef').length, 0)
assert.equal(jobFileMarkdown('/pp/jobboard/spirit', '20261212-1-ab', 'a b.png'), '![a b.png](/pp/jobboard/spirit/api/jobrun/20261212-1-ab/file/a%20b.png)')
assert.equal(jobFileMarkdown('', 'j', 'a](x).png'), '![a\\]\\(x\\).png](/api/jobrun/j/file/a%5D%28x%29.png)')   // the name cannot end the alt
console.log('note links ok')
