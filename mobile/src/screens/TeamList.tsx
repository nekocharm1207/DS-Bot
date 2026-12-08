import { useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Modal, Pressable, StyleSheet, Text, TextInput, View, SectionList, type HostInstance, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import { runOnJS } from 'react-native-reanimated'
import { orderConversations } from '../../../ds-bot/src/shared/conversation-order.js'
import type { Agent, Bot, Room, Section } from '../connection.ts'
import { useTeam } from '../team/context.tsx'
import { roomHasPending } from '../nav/pending.ts'
import { confirmDanger } from '../nav/confirm-danger'
import { botMarkState, botPreviewKind, hasUnreadBotReply } from '../team/mark-state.ts'
import { dropTargetAt, groupData, sectionGroups, sectionKeyOf, type DropTarget, type TeamEntry } from '../team/sections.ts'
import { isUnread, seenVersion, subscribeSeen } from '../team/seen.ts'
import { getLang, t } from '../ui/i18n.ts'
import { radius, type as typeScale, useTheme } from '../ui/tokens.ts'
import { Avatar, RoomAvatar } from '../ui/marks.tsx'
import { MarksShown } from '../ui/avatar/LiveMark.tsx'
import { ChevronRightIcon, FishLogo, PinMarkIcon, PlusIcon } from '../ui/icons.tsx'
import { roomTitle, workPhrase, type WorkDetail } from '../ui/phrases.ts'
import { teamListEmptyMessage } from '../nav/team-list-empty.ts'
import { cleanPreview } from './chat/settled.ts'

export interface ChatTarget { kind: 'bot' | 'room' | 'agent'; id: string; focus?: string }

// Section colors come from the host (SECTION_COLORS in roster.js); the phone draws
// its own dots for them, as the desktop draws ink for the same names.
const SECTION_INK: Record<string, string> = { blue: '#3b82f6', orange: '#f59e0b', green: '#22c55e', violet: '#8b5cf6', rose: '#f43f5e' }

// Where a measured view sits in the window. Native views measure themselves; on the
// web the ref is the DOM node, which has no measureInWindow, so its rect is read.
type Measured = { measureInWindow?: (cb: (x: number, y: number, width: number, height: number) => void) => void; getBoundingClientRect?: () => { top: number; height: number } }
function measureBox(view: HostInstance, done: (top: number, height: number) => void) {
  const node = view as unknown as Measured
  if (typeof node.measureInWindow === 'function') {
    node.measureInWindow((_x, y, _width, height) => done(y, height))
    return
  }
  const rect = node.getBoundingClientRect?.()
  if (rect !== undefined) done(rect.top, rect.height)
}

// The drawer's team list, laid out like the desktop sidebar (sidebar.js): every Main
// Bot as a tile on top, then the sidebar sections with their Bots and groups, then the
// rows no section holds, pinned first and by their latest message inside each block.
export function TeamList({ onOpen, query = '', current }: { onOpen: (target: ChatTarget) => void; query?: string; current?: string }) {
  const { team, error, call, computer } = useTeam()
  const { p, dark } = useTheme()
  const hostId = computer?.hostDeviceId ?? ''
  useSyncExternalStore(subscribeSeen, seenVersion)
  // Marks move only in the rows in view, as the desktop's do (avatar/live.js); until the
  // list says which rows those are, all are.
  const shown = useContext(MarksShown)
  const [inView, setInView] = useState<ReadonlySet<string> | null>(null)
  const onViewable = useRef(({ viewableItems }: { viewableItems: { key: string }[] }) => setInView(new Set(viewableItems.map(token => token.key)))).current
  const viewability = useRef({ itemVisiblePercentThreshold: 1 }).current
  const headerHeight = useRef(0)
  const scrollY = useRef(0)
  const [headerInView, setHeaderInView] = useState(true)
  const syncHeaderInView = () => setHeaderInView(headerHeight.current <= 0 || scrollY.current < headerHeight.current)
  const onScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    scrollY.current = event.nativeEvent.contentOffset.y
    syncHeaderInView()
  }

  const [failure, setFailure] = useState<string | null>(null)
  const [menu, setMenu] = useState<Section | null>(null)
  const [edit, setEdit] = useState<{ mode: 'create' } | { mode: 'rename'; section: Section } | null>(null)
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [drag, setDrag] = useState<{ id: string; name: string; sectionKey: string; y: number } | null>(null)
  const [hover, setHover] = useState<string | null>(null)
  // The team state comes back over the relay, so a fold or a move shows at once here and
  // is dropped again when the host's answer carries it (or the call failed).
  const [folds, setFolds] = useState<Record<string, boolean>>({})
  const [placed, setPlaced] = useState<Record<string, string | null>>({})
  const dragRef = useRef<typeof drag>(null)
  const rootRef = useRef<HostInstance>(null)
  const rootY = useRef(0)
  const targets = useRef<DropTarget[]>([])
  const targetViews = useRef(new Map<string, HostInstance>())
  // A drag ends with a release the row would read as a tap; that must not open the chat.
  const ignorePressUntil = useRef(0)
  const callRef = useRef(call)
  callRef.current = call
  const teamRef = useRef(team)
  teamRef.current = team

  const bots = Array.isArray(team?.bots) ? team.bots : []
  const mains = new Set(team?.mainBotIds ?? [])
  const needle = query.trim().toLowerCase()
  const searching = needle !== ''
  useEffect(() => {
    scrollY.current = 0
    setHeaderInView(true)
  }, [needle])
  const lang = getLang()
  const mainList = bots.filter(bot => mains.has(bot.id) && bot.hidden !== true && (needle === '' || (bot.name ?? '').toLowerCase().includes(needle)))
  const agentList = (Array.isArray(team?.agents) ? team.agents : []).filter(agent => needle === '' || agentName(agent).toLowerCase().includes(needle))
  const workRooms = team?.work?.rooms ?? {}
  const approvals = (Array.isArray(team?.work?.approvals) ? team.work.approvals : []).filter(a => a?.answerable !== false)

  const entries = useMemo(() => {
    const rooms = Array.isArray(team?.rooms) ? team.rooms : []
    const list: TeamEntry[] = [
      ...bots.filter(bot => !mains.has(bot.id) && bot.hidden !== true).map(bot => ({ kind: 'bot' as const, item: bot })),
      ...rooms.filter(room => room.hidden !== true).map(room => ({ kind: 'room' as const, item: room })),
    ]
    const matches = list.filter(entry => needle === '' || (entry.item.name ?? '').toLowerCase().includes(needle) ||
      (entry.kind === 'room' && roomTitle(entry.item).toLowerCase().includes(needle)))
    return orderConversations(matches, entry => entry.item.lastAt)
  }, [bots, team?.rooms, needle, lang])

  const sections = useMemo(() => (team?.sections ?? []).map(section => {
    const folded = folds[section.id]
    return folded === undefined ? section : { ...section, collapsed: folded }
  }), [team?.sections, folds])
  const placedEntries = useMemo(() => Object.keys(placed).length === 0 ? entries : entries.map(entry => placed[entry.item.id] === undefined
    ? entry
    : { ...entry, item: { ...entry.item, sectionId: placed[entry.item.id] ?? undefined } }), [entries, placed])
  // A search shows what it matched: an empty section would only get in the way.
  const groups = useMemo(() => {
    const all = sectionGroups(placedEntries, sections, true)
    return searching ? all.filter(group => group.entries.length > 0) : all
  }, [placedEntries, sections, searching])
  const listSections = useMemo(() => groups.map(group => ({
    key: group.section?.id ?? '\u0000ungrouped',
    group,
    data: groupData(group, searching),
  })), [groups, searching])

  const setTarget = useCallback((key: string) => (view: HostInstance | null) => {
    if (view === null) targetViews.current.delete(key)
    else targetViews.current.set(key, view)
  }, [])

  const beginDrag = useCallback((id: string, name: string, sectionKey: string, absoluteY: number) => {
    dragRef.current = { id, name, sectionKey, y: absoluteY }
    setDrag(dragRef.current)
    setHover(null)
    targets.current = []
    if (rootRef.current !== null) measureBox(rootRef.current, top => { rootY.current = top })
    for (const [key, view] of targetViews.current) {
      measureBox(view, (top, height) => {
        targets.current = targets.current.filter(target => target.key !== key)
        targets.current.push({ key, top, bottom: top + height })
      })
    }
  }, [])

  const moveDrag = useCallback((absoluteY: number) => {
    const current = dragRef.current
    if (current === null) return
    current.y = absoluteY
    setDrag({ ...current })
    const next = dropTargetAt(targets.current, absoluteY)
    setHover(previous => previous === next ? previous : next)
  }, [])

  const endDrag = useCallback(() => {
    const current = dragRef.current
    dragRef.current = null
    ignorePressUntil.current = Date.now() + 500
    setDrag(null)
    setHover(null)
    if (current === null) return
    const target = dropTargetAt(targets.current, current.y)
    if (target === null || target === current.sectionKey) return
    const sectionId = target === '' ? null : target
    const settle = () => setPlaced(previous => {
      const next = { ...previous }
      delete next[current.id]
      return next
    })
    // The row lands where it was dropped at once; the host's answer keeps it, a refusal takes it back.
    setPlaced(previous => ({ ...previous, [current.id]: sectionId }))
    void callRef.current('set-flags', { id: current.id, sectionId }).then(settle).catch((error: unknown) => {
      settle()
      setFailure(error instanceof Error ? error.message : String(error))
    })
    // A folded section opens, or the row would seem to vanish as it lands (the desktop does the same).
    const folded = target === '' ? undefined : (teamRef.current?.sections ?? []).find(entry => entry.id === target)
    if (folded?.collapsed === true) {
      void callRef.current('section-save', { id: folded.id, collapsed: false }).catch(() => {})
    }
  }, [])

  const cancelDrag = useCallback(() => {
    if (dragRef.current === null) return
    dragRef.current = null
    ignorePressUntil.current = Date.now() + 500
    setDrag(null)
    setHover(null)
  }, [])

  const openEntry = useCallback((target: ChatTarget) => {
    if (Date.now() < ignorePressUntil.current) return
    onOpen(target)
  }, [onOpen])

  const saveSection = async () => {
    if (edit === null || busy) return
    const name = draft.trim()
    if (name === '') return
    setBusy(true)
    try {
      await call('section-save', edit.mode === 'create' ? { name } : { id: edit.section.id, name })
      setEdit(null)
    } catch (error) {
      setFailure(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  const toggleSection = (section: Section) => {
    const collapsed = section.collapsed !== true
    const clear = () => setFolds(previous => {
      const next = { ...previous }
      delete next[section.id]
      return next
    })
    // Show the fold now; the host's answer keeps it, a refusal takes it back.
    setFolds(previous => ({ ...previous, [section.id]: collapsed }))
    void call('section-save', { id: section.id, collapsed }).then(clear).catch((error: unknown) => {
      clear()
      setFailure(error instanceof Error ? error.message : String(error))
    })
  }

  const moveSection = (section: Section, delta: number) => {
    const ids = sections.map(entry => entry.id)
    const index = ids.indexOf(section.id)
    const target = index + delta
    if (index < 0 || target < 0 || target >= ids.length) return
    ids.splice(index, 1)
    ids.splice(target, 0, section.id)
    setMenu(null)
    void call('section-order', { ids }).catch((error: unknown) => {
      setFailure(error instanceof Error ? error.message : String(error))
    })
  }

  const deleteSection = (section: Section) => {
    setMenu(null)
    confirmDanger(t('Ungroup section'), t('Ungroup section'), () => {
      void call('section-delete', { id: section.id }).catch((error: unknown) => {
        setFailure(error instanceof Error ? error.message : String(error))
      })
    }, t('Its rows go back to the ungrouped list. Bots and group chats are not deleted.'))
  }

  const emptyMessage = teamListEmptyMessage(team !== null, needle, mainList.length + agentList.length + entries.length)
  const sectionName = (key: string) => sections.find(section => section.id === key)?.name ?? ''

  const preview = (bot: Bot): string | undefined => {
    const line = botPreviewKind(team, bot)
    if (line.kind === 'answer') return t('Waiting for your answer')
    if (line.kind === 'approval') return t('Waiting for your approval')
    if (line.kind === 'doing') return `${workPhrase(line.doing as WorkDetail | string | undefined)}…`
    if (line.kind === 'group' && line.groupEntry !== undefined) {
      const room = team?.rooms?.find(r => r.id === line.roomId)
      return `${room !== undefined ? roomTitle(room) : t('a group chat')} · ${workPhrase(line.groupEntry)}…`
    }
    if (line.kind === 'waiting') return t('Waiting for your answer')
    return cleanPreview(bot.preview) ?? bot.role
  }
  const roomPreview = (room: Room): string | undefined => {
    if (approvals.some(a => a?.roomId === room.id)) return t('Waiting for your approval')
    const members = Array.isArray(workRooms[room.id]) ? workRooms[room.id] : []
    if (members.length > 0) {
      const name = bots.find(b => b.id === members[0]?.botId)?.name ?? ''
      return `${name} · ${workPhrase(members[0])}…${members.length > 1 ? ` +${members.length - 1}` : ''}`
    }
    return room.preview
  }

  const sectionHeader = (section: Section | null, rows: number) => {
    if (section === null) {
      if (sections.length === 0) return null
      return (
        <View ref={setTarget('')} style={[styles.secHead, styles.looseHead, hover === '' && { backgroundColor: p.hover }]}>
          <Text style={[typeScale.small, { color: p.ink3 }]}>{t('Ungrouped')}</Text>
        </View>
      )
    }
    const ink = section.color !== undefined ? SECTION_INK[section.color] : undefined
    return (
      <View ref={setTarget(section.id)} style={[styles.secHead, hover === section.id && { backgroundColor: p.hover }]}>
        <Pressable accessibilityRole="button" accessibilityLabel={section.name} accessibilityState={{ expanded: section.collapsed !== true }}
          onPress={() => toggleSection(section)} onLongPress={() => setMenu(section)} delayLongPress={350}
          style={({ pressed }) => [styles.secHeadButton, pressed && { opacity: 0.7 }]}>
          <View style={{ transform: [{ rotate: section.collapsed === true ? '0deg' : '90deg' }] }}>
            <ChevronRightIcon size={13} color={p.ink3} />
          </View>
          {ink !== undefined ? <View style={[styles.secDot, { backgroundColor: ink }]} /> : null}
          <Text style={[typeScale.small, { color: p.ink, flex: 1, fontWeight: '600' }]} numberOfLines={1}>{section.name}</Text>
          <Text style={[typeScale.caption, { color: p.ink3 }]}>{rows}</Text>
        </Pressable>
      </View>
    )
  }

  return (
    <View ref={rootRef} style={styles.root}>
      {error ? <Text style={[typeScale.small, { color: p.danger, paddingHorizontal: 20, paddingBottom: 4 }]} accessibilityRole="alert">{error}</Text> : null}
      {failure !== null ? <Text style={[typeScale.small, { color: p.danger, paddingHorizontal: 20, paddingBottom: 4 }]} accessibilityRole="alert">{failure}</Text> : null}
      <SectionList
        sections={listSections}
        // SectionList asks for a key for its header and footer cells too, where the item is
        // undefined (VirtualizedSectionList#_convertViewable); those get an index key.
        keyExtractor={(entry, index) => entry === undefined || entry === null || entry.item === undefined
          ? `cell-${index}`
          : `${entry.kind}-${entry.item.id}`}
        stickySectionHeadersEnabled={false}
        scrollEnabled={drag === null}
        onViewableItemsChanged={onViewable}
        viewabilityConfig={viewability}
        onScroll={onScroll}
        scrollEventThrottle={100}
        renderSectionHeader={({ section }) => sectionHeader(section.group.section, section.group.entries.length)}
        ListHeaderComponent={mainList.length > 0 || agentList.length > 0 ? (
          <View onLayout={event => { headerHeight.current = event.nativeEvent.layout.height; syncHeaderInView() }}>
          {mainList.length > 0 ? <MarksShown.Provider value={shown && headerInView}><View style={styles.tiles}>
            {mainList.map(main => {
              const replied = hasUnreadBotReply(main, isUnread(hostId, main.id, main.lastBotAt, current === main.id))
              return (
                <Pressable key={main.id} accessibilityRole="button" accessibilityLabel={`${main.name}, ${t('Main Bot')}`} onPress={() => onOpen({ kind: 'bot', id: main.id })}
                  style={({ pressed }) => [styles.tile, { backgroundColor: pressed || current === main.id ? p.active : p.hover }]}>
                  <Avatar bot={main} dark={dark} size={52} ring={p.sidebar} main state={botMarkState(team, main, { replied })} live />
                  <Text style={[typeScale.small, { color: p.ink, fontWeight: '600', marginTop: 6 }]} numberOfLines={1}>{main.name}</Text>
                  {main.role ? <View style={[styles.tag, { backgroundColor: p.active }]}><Text style={{ fontSize: 11, lineHeight: 15, color: p.ink2 }} numberOfLines={1}>{main.role}</Text></View> : null}
                </Pressable>
              )
            })}
          </View></MarksShown.Provider> : null}
          {agentList.map(agent => <AgentRow key={agent.id} agent={agent} p={p} selected={current === agent.id} onPress={() => onOpen({ kind: 'agent', id: agent.id })} />)}
          </View>
        ) : undefined}
        renderItem={({ item: entry }) => (
          <DragRow id={entry.item.id} name={entry.item.name ?? ''} sectionKey={sectionKeyOf(entry)} begin={beginDrag} move={moveDrag} end={endDrag} cancel={cancelDrag}>
            {entry.kind === 'bot'
              ? <BotRow bot={entry.item} p={p} dark={dark} mains={mains} state={botMarkState(team, entry.item, { replied: hasUnreadBotReply(entry.item, isUnread(hostId, entry.item.id, entry.item.lastBotAt, current === entry.item.id)) })} shown={shown && (inView === null || inView.has(`bot-${entry.item.id}`))} preview={preview(entry.item)} selected={current === entry.item.id} unread={isUnread(hostId, entry.item.id, entry.item.lastAt, current === entry.item.id)} onPress={() => openEntry({ kind: 'bot', id: entry.item.id })} />
              : <RoomRow room={entry.item} bots={bots} p={p} dark={dark} waiting={roomHasPending(team, entry.item)} preview={roomPreview(entry.item)} selected={current === entry.item.id} unread={isUnread(hostId, entry.item.id, entry.item.lastAt, current === entry.item.id)} working={(workRooms[entry.item.id] ?? []).length > 0} onPress={() => openEntry({ kind: 'room', id: entry.item.id })} />}
          </DragRow>
        )}
        ListFooterComponent={searching ? undefined : (
          <Pressable accessibilityRole="button" onPress={() => { setDraft(''); setEdit({ mode: 'create' }) }}
            style={({ pressed }) => [styles.footer, pressed && { backgroundColor: p.hover }]}>
            <PlusIcon size={14} color={p.ink3} />
            <Text style={[typeScale.small, { color: p.ink3 }]}>{t('New section')}</Text>
          </Pressable>
        )}
        ListEmptyComponent={emptyMessage === null ? undefined : (
          <Text style={[typeScale.small, { color: p.ink3, textAlign: 'center', marginTop: 40 }]} accessibilityLiveRegion="polite">{emptyMessage}</Text>
        )}
      />

      {drag !== null ? (
        <View pointerEvents="none" style={[styles.ghost, { top: Math.max(0, drag.y - rootY.current - 22), backgroundColor: p.card, borderColor: p.line2 }]}>
          <Text style={[typeScale.small, { color: p.ink }]} numberOfLines={1}>{drag.name}</Text>
          <Text style={[typeScale.caption, { color: p.ink3 }]} numberOfLines={1}>
            {hover === null ? t('Drag to a section') : hover === '' ? t('Drop to remove from section') : t('Drop to add to {name}', { name: sectionName(hover) })}
          </Text>
        </View>
      ) : null}

      <Modal visible={menu !== null} transparent animationType="fade" onRequestClose={() => setMenu(null)}>
        <Pressable style={styles.scrim} onPress={() => setMenu(null)} accessibilityLabel={t('Close')}>
          <View style={[styles.sheet, { backgroundColor: p.card, borderColor: p.line }]}>
            <Pressable accessibilityRole="button" onPress={() => { if (menu !== null) { setMenu(null); setDraft(menu.name); setEdit({ mode: 'rename', section: menu }) } }}
              style={({ pressed }) => [styles.sheetRow, pressed && { backgroundColor: p.hover }]}>
              <Text style={[typeScale.settingsRow, { color: p.ink }]}>{t('Rename section')}</Text>
            </Pressable>
            {menu !== null && sections.findIndex(section => section.id === menu.id) > 0 ? (
              <Pressable accessibilityRole="button" onPress={() => { if (menu !== null) moveSection(menu, -1) }}
                style={({ pressed }) => [styles.sheetRow, pressed && { backgroundColor: p.hover }]}>
                <Text style={[typeScale.settingsRow, { color: p.ink }]}>{t('Move section up')}</Text>
              </Pressable>
            ) : null}
            {menu !== null && sections.findIndex(section => section.id === menu.id) < sections.length - 1 ? (
              <Pressable accessibilityRole="button" onPress={() => { if (menu !== null) moveSection(menu, 1) }}
                style={({ pressed }) => [styles.sheetRow, pressed && { backgroundColor: p.hover }]}>
                <Text style={[typeScale.settingsRow, { color: p.ink }]}>{t('Move section down')}</Text>
              </Pressable>
            ) : null}
            <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: p.line }} />
            <Pressable accessibilityRole="button" onPress={() => { if (menu !== null) deleteSection(menu) }}
              style={({ pressed }) => [styles.sheetRow, pressed && { backgroundColor: p.hover }]}>
              <Text style={[typeScale.settingsRow, { color: p.danger }]}>{t('Ungroup section')}</Text>
            </Pressable>
          </View>
        </Pressable>
      </Modal>

      <Modal visible={edit !== null} transparent animationType="fade" onRequestClose={() => setEdit(null)}>
        <Pressable style={[styles.scrim, styles.centered]} onPress={() => setEdit(null)} accessibilityLabel={t('Close')}>
          <View style={[styles.editSheet, { backgroundColor: p.card, borderColor: p.line }]}>
            <Text style={[typeScale.rowName, { color: p.ink, fontWeight: '600' }]}>{edit?.mode === 'create' ? t('New section') : t('Rename section')}</Text>
            <TextInput value={draft} onChangeText={setDraft} autoFocus maxLength={32} placeholder={t('Name')} placeholderTextColor={p.ink3}
              onSubmitEditing={() => void saveSection()} style={[styles.input, { color: p.ink, borderColor: p.line, backgroundColor: p.main }]} />
            <View style={styles.editActions}>
              <Pressable accessibilityRole="button" onPress={() => setEdit(null)} style={({ pressed }) => [styles.editAction, pressed && { opacity: 0.6 }]}>
                <Text style={[typeScale.settingsRow, { color: p.ink2 }]}>{t('Cancel')}</Text>
              </Pressable>
              <Pressable accessibilityRole="button" disabled={busy || draft.trim() === ''} onPress={() => void saveSection()} style={({ pressed }) => [styles.editAction, pressed && { opacity: 0.6 }]}>
                <Text style={[typeScale.settingsRow, { color: draft.trim() === '' ? p.ink3 : p.accent, fontWeight: '600' }]}>{t('Save')}</Text>
              </Pressable>
            </View>
          </View>
        </Pressable>
      </Modal>
    </View>
  )
}

// A row the user can drag into a section: a long press starts the drag, the finger's
// window Y picks the section under it (the headers measure themselves), and the drop
// moves the row with `set-flags`, as the desktop sidebar does.
function DragRow({ id, name, sectionKey, begin, move, end, cancel, children }: {
  id: string; name: string; sectionKey: string
  begin: (id: string, name: string, sectionKey: string, y: number) => void
  move: (y: number) => void
  end: () => void
  cancel: () => void
  children: React.ReactNode
}) {
  const gesture = useMemo(() => Gesture.Pan()
    .activateAfterLongPress(320)
    .onStart(event => runOnJS(begin)(id, name, sectionKey, event.absoluteY))
    .onUpdate(event => runOnJS(move)(event.absoluteY))
    .onEnd(() => runOnJS(end)())
    .onFinalize(() => runOnJS(cancel)()),
  [id, name, sectionKey, begin, move, end, cancel])
  return <GestureDetector gesture={gesture}><View collapsable={false}>{children}</View></GestureDetector>
}

function BotRow({ bot, p, dark, mains, state, shown, preview, unread, selected, onPress }: {
  bot: Bot; p: ReturnType<typeof useTheme>['p']; dark: boolean; mains: Set<string>
  state: string; shown: boolean; preview?: string; unread?: boolean; selected?: boolean; onPress: () => void
}) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.row, (pressed || selected) && { backgroundColor: p.hover }]}>
      <MarksShown.Provider value={shown}>
        <Avatar bot={bot} dark={dark} size={36} ring={p.sidebar} main={mains.has(bot.id)} state={state} live />
      </MarksShown.Provider>
      <View style={styles.rowBody}>
        <View style={styles.nameRow}>
          <Text style={[typeScale.rowName, { color: p.ink, flexShrink: 1 }]} numberOfLines={1}>{bot.name}</Text>
          {bot.pinned === true ? <PinMarkIcon size={12} /> : null}
          {unread === true ? <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: p.accent, marginLeft: 'auto' }} /> : null}
        </View>
        {preview ? <Text style={[typeScale.rowPreview, { color: p.ink2 }]} numberOfLines={1}>{preview}</Text> : null}
      </View>
    </Pressable>
  )
}

export const agentName = (agent: Agent) => agent.name ?? 'DSH Agent'

// The DSH Agent's row: DSH's own mark, as the desktop sidebar shows it.
function AgentRow({ agent, p, selected, onPress }: { agent: Agent; p: ReturnType<typeof useTheme>['p']; selected?: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.row, (pressed || selected) && { backgroundColor: p.hover }]}>
      <View style={[styles.agentMark, { backgroundColor: p.hover }]}><FishLogo size={22} /></View>
      <View style={styles.rowBody}>
        <Text style={[typeScale.rowName, { color: p.ink }]} numberOfLines={1}>{agentName(agent)}</Text>
      </View>
    </Pressable>
  )
}

function RoomRow({ room, bots, p, dark, waiting, preview, unread, working, selected, onPress }: {
  room: Room; bots: Bot[]; p: ReturnType<typeof useTheme>['p']; dark: boolean
  waiting: boolean; preview?: string; unread?: boolean; working: boolean; selected?: boolean; onPress: () => void
}) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.row, (pressed || selected) && { backgroundColor: p.hover }]}>
      <View>
        <RoomAvatar room={room} bots={bots} dark={dark} size={36} ring={p.sidebar} />
        {waiting ? <View style={[styles.waitDot, { borderColor: p.main }]}>
          <View style={[styles.waitIn, { backgroundColor: p.accent }]}><Text style={{ color: '#fff', fontSize: 9, fontWeight: '600', textAlign: 'center', lineHeight: 11 }}>?</Text></View>
        </View> : working ? <View style={[styles.waitDot, { borderColor: p.main }]}><View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: p.green }} /></View> : null}
      </View>
      <View style={styles.rowBody}>
        <View style={styles.nameRow}>
          <Text style={[typeScale.rowName, { color: p.ink, flexShrink: 1 }]} numberOfLines={1}>{roomTitle(room)}</Text>
          {room.pinned === true ? <PinMarkIcon size={12} /> : null}
          {unread === true ? <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: p.accent, marginLeft: 'auto' }} /> : null}
        </View>
        {preview ? <Text style={[typeScale.rowPreview, { color: p.ink2 }]} numberOfLines={1}>{preview}</Text> : null}
      </View>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8, paddingHorizontal: 12, paddingTop: 4, paddingBottom: 10 },
  tile: { width: 104, alignItems: 'center', borderRadius: radius.card, paddingTop: 10, paddingBottom: 8, paddingHorizontal: 6 },
  tag: { marginTop: 3, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2, maxWidth: '100%' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 52, paddingVertical: 6, paddingHorizontal: 10, marginHorizontal: 8, borderRadius: 10 },
  rowBody: { flex: 1, minWidth: 0 },
  agentMark: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  waitDot: { position: 'absolute', bottom: -2, right: -2, width: 18, height: 18, borderRadius: 9, borderWidth: 3, alignItems: 'center', justifyContent: 'center' },
  waitIn: { width: 12, height: 12, borderRadius: 6, alignItems: 'center', justifyContent: 'center' },
  secHead: { minHeight: 34, justifyContent: 'center', marginTop: 6, marginHorizontal: 8, borderRadius: 8, paddingHorizontal: 8 },
  secHeadButton: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 34 },
  secDot: { width: 7, height: 7, borderRadius: 4 },
  looseHead: { minHeight: 28, justifyContent: 'center' },
  footer: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 40, marginHorizontal: 8, marginTop: 4, paddingHorizontal: 10, borderRadius: 8 },
  ghost: { position: 'absolute', left: 24, right: 24, borderRadius: 10, borderWidth: StyleSheet.hairlineWidth, paddingVertical: 8, paddingHorizontal: 12, gap: 2 },
  scrim: { flex: 1, backgroundColor: 'rgba(0,0,0,0.32)', justifyContent: 'flex-end' },
  centered: { justifyContent: 'center', alignItems: 'stretch' },
  sheet: { marginHorizontal: 12, marginBottom: 24, borderRadius: radius.card, borderWidth: StyleSheet.hairlineWidth, paddingVertical: 6 },
  sheetRow: { minHeight: 46, justifyContent: 'center', paddingHorizontal: 18 },
  editSheet: { marginHorizontal: 24, borderRadius: radius.card, borderWidth: StyleSheet.hairlineWidth, padding: 16, gap: 12 },
  input: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, fontSize: 15 },
  editActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 16 },
  editAction: { minHeight: 40, justifyContent: 'center', paddingHorizontal: 8 },
})
