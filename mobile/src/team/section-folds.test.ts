import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createFoldsStore, type FoldsStorage } from './section-folds.ts'

function memory(): FoldsStorage & { map: Map<string, string> } {
  const map = new Map<string, string>()
  return {
    map,
    async getItem(key) { return map.get(key) ?? null },
    async setItem(key, value) { map.set(key, value) },
  }
}

test('a folded section is remembered per host and a missing one reads expanded', () => {
  const store = createFoldsStore(memory())
  store.set('host-a', 'sec-1', true)
  assert.equal(store.folded('host-a', 'sec-1'), true)
  assert.equal(store.folded('host-a', 'sec-2'), false)
  assert.equal(store.folded('host-b', 'sec-1'), false)
  store.set('host-a', 'sec-1', false)
  assert.equal(store.folded('host-a', 'sec-1'), false)
})

test('folds come back after a restart', async () => {
  const storage = memory()
  const first = createFoldsStore(storage)
  first.set('host-a', 'sec-1', true)
  await new Promise(resolve => setTimeout(resolve, 250))
  const second = createFoldsStore(storage)
  await second.load('host-a')
  assert.equal(second.folded('host-a', 'sec-1'), true)
  assert.equal(second.folded('host-a', 'sec-2'), false)
})
