import assert from 'node:assert/strict'
import { test } from 'node:test'
import { applySuggestion, commandQuery, matchSuggestions, mentionQuery } from './suggest.ts'

test('a mention is read from the token the caret sits in', () => {
  assert.deepEqual(mentionQuery('@', 1), { start: 0, query: '' })
  assert.deepEqual(mentionQuery('hi @ma', 6), { start: 3, query: 'ma' })
  assert.deepEqual(mentionQuery('@妈妈-架构师', 7), { start: 0, query: '妈妈-架构师' })
  assert.equal(mentionQuery('mail@host', 9), null)
  assert.equal(mentionQuery('hi @ma ok', 9), null)
})

test('a command only suggests at the start of the field', () => {
  assert.deepEqual(commandQuery('/', 1), { start: 0, query: '' })
  assert.deepEqual(commandQuery('/sto', 4), { start: 0, query: 'sto' })
  assert.equal(commandQuery('hi /sto', 8), null)
  assert.equal(commandQuery('/stop now', 9), null)
})

test('suggestions match on any part of a name, case-insensitively, up to the limit', () => {
  const names = ['妈妈-架构师', '妈妈-内容', 'Writer', 'writer two']
  assert.deepEqual(matchSuggestions(names, '妈妈'), ['妈妈-架构师', '妈妈-内容'])
  assert.deepEqual(matchSuggestions(names, 'WRIT'), ['Writer', 'writer two'])
  assert.deepEqual(matchSuggestions(names, '', 2), ['妈妈-架构师', '妈妈-内容'])
  assert.deepEqual(matchSuggestions(names, 'zzz'), [])
})

test('applying a suggestion replaces the typed token and moves the caret', () => {
  assert.deepEqual(applySuggestion('hi @ma', 6, 3, '@妈妈-架构师 '), { text: 'hi @妈妈-架构师 ', caret: 11 })
  assert.deepEqual(applySuggestion('/sto', 4, 0, ''), { text: '', caret: 0 })
  assert.deepEqual(applySuggestion('@a tail', 2, 0, '@Writer '), { text: '@Writer  tail', caret: 8 })
})
