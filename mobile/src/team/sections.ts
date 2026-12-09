import type { Bot, Room, Section } from '../connection.ts'

// A row of the drawer's team list: a Bot's own chat or a group chat.
export type TeamEntry = { kind: 'bot'; item: Bot } | { kind: 'room'; item: Room }

// One block of the list: a sidebar section and the rows inside it. `section: null`
// is the rows no section holds, drawn first so the phone keeps its ungrouped chats
// within thumb reach without scrolling past every section.
export interface SectionGroup { section: Section | null; entries: TeamEntry[] }

export interface DropTarget { key: string; top: number; bottom: number }

// Where a row sits: its section's id, or '' while it belongs to no section.
export const sectionKeyOf = (entry: TeamEntry): string => entry.item.sectionId ?? ''

// Rows grouped the way the desktop sidebar groups them (sidebar.js): the ungrouped
// rows first, then the sections in their saved order. `includeEmpty` keeps the
// sections that now hold no row, so a search does not hide the way back to them.
export function sectionGroups(entries: readonly TeamEntry[], sections: readonly Section[] | undefined, includeEmpty = true): SectionGroup[] {
  const groups: SectionGroup[] = []
  const byId = new Map<string, SectionGroup>()
  for (const section of sections ?? []) {
    if (section === null || typeof section.id !== 'string' || section.id === '') continue
    const group: SectionGroup = { section, entries: [] }
    groups.push(group)
    byId.set(section.id, group)
  }
  const ungrouped: SectionGroup = { section: null, entries: [] }
  for (const entry of entries) {
    const group = byId.get(sectionKeyOf(entry))
    ;(group ?? ungrouped).entries.push(entry)
  }
  if (includeEmpty || ungrouped.entries.length > 0) groups.unshift(ungrouped)
  return groups
}

// The section a drop at `y` (window coordinates) lands in, or null when it lands
// outside every target. Later targets win, so a nested/overlapping block is exact.
export function dropTargetAt(targets: readonly DropTarget[], y: number): string | null {
  let hit: string | null = null
  for (const target of targets) {
    if (y >= target.top && y <= target.bottom) hit = target.key
  }
  return hit
}

// A section's rows as the list draws them: folded sections hide their rows unless
// a search is showing them.
export function groupData(group: SectionGroup, searching: boolean): TeamEntry[] {
  if (!searching && group.section?.collapsed === true) return []
  return group.entries
}
