import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { sessionController, type State } from './session'

type Session = ReturnType<typeof sessionController>
const Context = createContext<{ state: State; actions: Session } | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>({ status: 'checking' })
  const [actions, setActions] = useState<Session>()
  useEffect(() => {
    const controller = sessionController(setState)
    setActions(controller)
    controller.start()
    return controller.stop
  }, [])
  return actions ? <Context.Provider value={{ state, actions }}>{children}</Context.Provider> : null
}

export function useAuth() {
  const context = useContext(Context)
  if (!context) throw new Error('Требуется AuthProvider')
  return context
}
