import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dropTargetAt, groupData, sectionGroups, sectionKeyOf, type TeamEntry } from './sections.ts'

const entry = (id: string, sectionId?: string): TeamEntry => ({ kind: 'bot', item: { id, name: id, sectionId } })

test('mobile drawer groups rows by section, with the ungrouped rows first', () => {
  const entries = [entry('loose-a'), entry('b1', 's1'), entry('r2', 's2'), entry('b2', 's1')]
  const groups = sectionGroups(entries, [{ id: 's1', name: 'Work' }, { id: 's2', name: 'Study' }])
  assert.deepEqual(groups.map(group => group.section?.id ?? null), [null, 's1', 's2'])
  assert.deepEqual(groups[0].entries.map(row => row.item.id), ['loose-a'])
  assert.deepEqual(groups[1].entries.map(row => row.item.id), ['b1', 'b2'])
})

test('mobile drawer keeps a row whose section is gone in the ungrouped rows', () => {
  const groups = sectionGroups([entry('orphan', 'deleted')], [{ id: 's1', name: 'Work' }])
  assert.deepEqual(groups[0].entries.map(row => row.item.id), ['orphan'])
  assert.equal(sectionKeyOf(entry('orphan', 'deleted')), 'deleted')
  assert.equal(sectionKeyOf(entry('loose')), '')
})

test('mobile drawer hides empty sections only when it is not searching', () => {
  const groups = sectionGroups([entry('loose')], [{ id: 's1', name: 'Work' }], false)
  assert.deepEqual(groups.map(group => group.section?.id ?? null), [null, 's1'])
  assert.deepEqual(groups[1].entries, [])
})

test('a folded section shows no rows unless a search is showing them', () => {
  const folded = { section: { id: 's1', name: 'Work', collapsed: true }, entries: [entry('b1', 's1')] }
  assert.deepEqual(groupData(folded, false), [])
  assert.equal(groupData(folded, true).length, 1)
})

test('a drop lands in the target under the finger, later overlapping targets winning', () => {
  const targets = [
    { key: 's1', top: 100, bottom: 140 },
    { key: 's2', top: 141, bottom: 180 },
    { key: '', top: 181, bottom: 220 },
  ]
  assert.equal(dropTargetAt(targets, 120), 's1')
  assert.equal(dropTargetAt(targets, 181), '')
  assert.equal(dropTargetAt(targets, 60), null)
  assert.equal(dropTargetAt(targets, 179), 's2')
})
