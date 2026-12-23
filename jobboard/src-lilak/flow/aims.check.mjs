// Aims: npm run check
import assert from 'node:assert/strict'
import { aimsOf, groupByAim, tryName } from './aims.js'

const t = (id, inputs, record = {}) => ({ id, inputs, at: id, recipe: 'remote', name: 'remote host=x', record })
const aims = [{ id: 'A' }, { id: 'B' }, { id: 'E' }]
const jobs = [t('6', ['5'], { aim: 'none' }), t('5', ['4', '1']), t('4', ['3'], { aim: 'B' }), t('3', ['2']), t('2', ['1'], { aim: 'A' }), t('1', [])]
const of = aimsOf(jobs, aims)
assert.deepEqual([...of].sort().map(([, a]) => a), [null, 'A', 'A', 'B', 'B', null])   // inherited, replaced, stopped
const { groups, rest } = groupByAim(jobs, aims, of)
assert.deepEqual(groups.map((g) => [g.aim.id, g.items.map((x) => x.id).join('')]), [['B', '54'], ['A', '32'], ['E', '']])
assert.deepEqual(rest.map((x) => x.id), ['6', '1'])
assert.deepEqual([...aimsOf([t('x', ['y']), t('y', ['x'])], aims).values()], [null, null])      // a loop ends
assert.equal(aimsOf([t('x', [], { aim: 'gone' })], aims).get('x'), null)
assert.equal(tryName(t('x', [], { goal: 'LG 띠\n둘째 줄', change: '' })), 'LG 띠')
assert.equal(tryName(t('x', [], { goal: 'g', change: '2σ로' })), '2σ로')
assert.equal(tryName({ ...t('x', [], { goal: 'g' }), recipe: 'skim', name: 'skim run 1' }), 'skim run 1')
console.log('aims ok')
