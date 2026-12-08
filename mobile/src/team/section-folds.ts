// A section's folded state is a view choice of this phone, kept here and never sent to
// the host: the other windows keep their own, and folding costs no round trip.
export interface FoldsStorage {
  getItem(key: string): Promise<string | null>
  setItem(key: string, value: string): Promise<void>
}

const KEY = 'dsbot.sectionFolds'

const defaultStorage: FoldsStorage = {
  async getItem(key) {
    const SecureStore = await import('../storage')
    return SecureStore.getItemAsync(key)
  },
  async setItem(key, value) {
    const SecureStore = await import('../storage')
    await SecureStore.setItemAsync(key, value)
  },
}

// hostDeviceId -> section id -> folded. Absent means expanded.
export function createFoldsStore(storage: FoldsStorage = defaultStorage) {
  const hosts = new Map<string, Map<string, boolean>>()
  const listeners = new Set<() => void>()
  const loaded = new Set<string>()
  let writing: ReturnType<typeof setTimeout> | undefined

  const persist = () => {
    if (writing !== undefined) clearTimeout(writing)
    writing = setTimeout(() => {
      writing = undefined
      const out: Record<string, Record<string, boolean>> = {}
      for (const [host, entries] of hosts) if (entries.size > 0) out[host] = Object.fromEntries(entries)
      void storage.setItem(KEY, JSON.stringify(out)).catch(() => {})
    }, 150)
  }

  return {
    async load(hostId: string): Promise<void> {
      if (loaded.has(hostId)) return
      loaded.add(hostId)
      try {
        const raw = await storage.getItem(KEY)
        if (raw === null) return
        const all = JSON.parse(raw) as Record<string, Record<string, boolean>>
        const entries = all[hostId]
        if (entries === undefined) return
        hosts.set(hostId, new Map(Object.entries(entries).filter(([, value]) => value === true)))
        for (const listener of listeners) listener()
      } catch {
        // A broken record just means every section starts expanded.
      }
    },
    folded(hostId: string, sectionId: string): boolean {
      return hosts.get(hostId)?.get(sectionId) === true
    },
    set(hostId: string, sectionId: string, folded: boolean): void {
      const entries = hosts.get(hostId) ?? new Map<string, boolean>()
      if (folded) entries.set(sectionId, true)
      else entries.delete(sectionId)
      hosts.set(hostId, entries)
      persist()
      for (const listener of listeners) listener()
    },
    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
}

export const sectionFolds = createFoldsStore()
