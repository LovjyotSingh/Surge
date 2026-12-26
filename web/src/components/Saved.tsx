import { useState } from 'react'
import type { ReactNode } from 'react'
import { useAuth } from '../auth/context'
import Icon from './Icons'
import { Saved, useSaved } from '../saved'

function readSaved(key: string): number[] {
  try {
    const list = JSON.parse(localStorage.getItem(key) ?? '[]')
    return Array.isArray(list) ? list.filter(Number.isSafeInteger) : []
  } catch {
    return []
  }
}

export function SavedProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth()
  const key = 'surge.saved.' + (user?.id ?? 'guest')
  const [groups, setGroups] = useState<Record<string, number[]>>({})
  const ids = groups[key] ?? readSaved(key)
  const toggle = (id: number) => {
    const next = ids.includes(id) ? ids.filter((n) => n !== id) : [...ids, id]
    setGroups({ ...groups, [key]: next })
    try {
      localStorage.setItem(key, JSON.stringify(next))
    } catch {
      // In private storage modes saves still work for the current visit.
    }
  }
  return <Saved.Provider value={{ ids, toggle }}>{children}</Saved.Provider>
}

export function SaveButton({ id, title }: { id: number; title: string }) {
  const { ids, toggle } = useSaved()
  const saved = ids.includes(id)
  return (
    <button className="save-btn circle" type="button" aria-pressed={saved} aria-label={'Save ' + title}
      title={saved ? 'Remove from saved' : 'Save on this device'} onClick={() => toggle(id)}>
      <Icon name="heart" size={19} fill={saved} />
    </button>
  )
}
