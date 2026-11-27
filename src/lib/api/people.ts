// Profiles, users, avatars.
import { supabase, BUCKET } from '../supabase'
import type { Profile, Role } from '../types'
import { ok, errMsg } from './util'

export const peopleApi = {
  async myProfile(uid: string): Promise<Profile | null> {
    const { data } = await supabase.from('profiles').select('*').eq('id', uid).maybeSingle()
    return data as Profile | null
  },
  async people(roles: Role[]): Promise<Profile[]> {
    return ok(await supabase.from('profiles').select('*').in('role', roles).order('full_name'))
  },
  async updateOwn(uid: string, full_name: string, phone: string | null) {
    ok(await supabase.from('profiles').update({ full_name, phone }).eq('id', uid))
  },
  async managerUpdateProfile(p: Profile) {
    ok(
      await supabase.rpc('manager_update_profile', {
        p_id: p.id,
        p_full_name: p.full_name,
        p_phone: p.phone,
        p_role: p.role,
        p_active: p.active,
      }),
    )
  },
  async createUser(input: { email: string; password: string; full_name: string; phone?: string; role: Role }) {
    const { data, error } = await supabase.functions.invoke('admin-users', { body: { action: 'create', ...input } })
    if (error) throw new Error((await errMsg(error)) || error.message)
    return data
  },
  async resetUserPassword(id: string, password: string) {
    const { error } = await supabase.functions.invoke('admin-users', {
      body: { action: 'reset_password', id, password },
    })
    if (error) throw new Error((await errMsg(error)) || error.message)
  },
  async deleteUser(id: string) {
    ok(await supabase.rpc('manager_delete_user', { p_id: id }))
  },
  async updateUserEmail(id: string, email: string) {
    const { error } = await supabase.functions.invoke('admin-users', { body: { action: 'update_email', id, email } })
    if (error) throw new Error((await errMsg(error)) || error.message)
  },
  async changeMyPassword(password: string) {
    const { error } = await supabase.auth.updateUser({ password })
    if (error) throw new Error(error.message)
  },
  async profileAvatars(): Promise<{ id: string; avatar_path: string | null }[]> {
    return ok(await supabase.rpc('profile_avatars'))
  },
  /** Upload a new avatar for `userId` (yourself, or anyone if you are the manager), then remove the old file. */
  async setAvatar(userId: string, blob: Blob | null, old: string | null): Promise<void> {
    let path: string | null = null
    if (blob) {
      path = `avatars/${userId}/${crypto.randomUUID()}.jpg`
      const up = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: 'image/jpeg' })
      if (up.error) throw new Error(up.error.message)
    }
    ok(await supabase.rpc('set_avatar', { p_user: userId, p_path: path }))
    if (old) await supabase.storage.from(BUCKET).remove([old])
  },
}
