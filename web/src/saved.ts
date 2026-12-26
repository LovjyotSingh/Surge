import { createContext, useContext } from 'react'

export const Saved = createContext<{ ids: number[]; toggle: (id: number) => void }>({ ids: [], toggle: () => {} })
export const useSaved = () => useContext(Saved)
