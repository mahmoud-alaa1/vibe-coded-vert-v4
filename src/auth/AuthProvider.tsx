import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase } from '../lib/supabase'
import { startLive, stopLive } from '../lib/live'
import { api } from '../lib/api'
import type { Profile } from '../lib/types'

interface AuthState {
  loading: boolean
  session: Session | null
  profile: Profile | null
  signOut: () => Promise<void>
  reloadProfile: () => Promise<void>
}
const Ctx = createContext<AuthState>(null as never)
export const useAuth = () => useContext(Ctx)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [loading, setLoading] = useState(true)

  const load = async (s: Session | null) => {
    setSession(s)
    setProfile(s ? await api.myProfile(s.user.id) : null)
    setLoading(false)
  }
  useEffect(() => {
    if (session) {
      startLive()
      return () => stopLive()
    }
  }, [session?.user.id]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => load(data.session))
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => {
      setTimeout(() => load(s), 0)
    })
    return () => sub.subscription.unsubscribe()
  }, [])

  return (
    <Ctx.Provider
      value={{
        loading,
        session,
        profile,
        signOut: async () => {
          await supabase.auth.signOut()
        },
        reloadProfile: async () => setProfile(session ? await api.myProfile(session.user.id) : null),
      }}
    >
      {children}
    </Ctx.Provider>
  )
}
