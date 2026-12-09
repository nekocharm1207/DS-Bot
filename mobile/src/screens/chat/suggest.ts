// What the composer suggests while typing: `@` names a Bot, `/` names a command.
// Both read the token the caret sits in, so the popup follows the text as it is edited.
export interface SuggestionQuery { start: number; query: string }

// A mention starts at the beginning or after a space, and holds no space of its own.
export function mentionQuery(text: string, caret: number): SuggestionQuery | null {
  const before = text.slice(0, Math.max(0, Math.min(caret, text.length)))
  const match = /(^|[\s(])@([^\s@]*)$/.exec(before)
  if (match === null) return null
  return { start: caret - match[2].length - 1, query: match[2] }
}

// A command is the whole of a one-line start: `/stop` suggests, `hi /stop` does not.
export function commandQuery(text: string, caret: number): SuggestionQuery | null {
  const before = text.slice(0, Math.max(0, Math.min(caret, text.length)))
  const match = /^\/([^\s/]*)$/.exec(before)
  return match === null ? null : { start: 0, query: match[1] }
}

// Case-insensitive containment, so a Chinese name matches on any part of it.
export function matchSuggestions(names: readonly string[], query: string, limit = 6): string[] {
  const needle = query.trim().toLowerCase()
  const found = needle === '' ? [...names] : names.filter(name => name.toLowerCase().includes(needle))
  return found.slice(0, limit)
}

// Replaces `[start, caret)` with the suggestion and puts the caret after it.
export function applySuggestion(text: string, caret: number, start: number, insert: string): { text: string; caret: number } {
  const head = text.slice(0, start)
  const tail = text.slice(caret)
  return { text: head + insert + tail, caret: head.length + insert.length }
}
