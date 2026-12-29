import * as authApi from './api'
import { type AuthGateState, type AuthSession, type AuthUser, type PasswordCredentials, type RegisterCredentials } from './models'
import { clearSession, loadSession, saveSession } from './storage'
import { stopMusicCloudSync, updateMusicCloudSyncSession } from '@/features/musicSync'

let currentSession: AuthSession | null = null
let sessionGeneration = 0
let pendingStorageWrite = Promise.resolve()

const hasVerifiedEmail = (user: AuthUser) => Boolean(user.email?.trim() && user.email_verified_at?.trim())

const getGateState = (session: AuthSession | null): AuthGateState => {
  if (!session) return 'signed_out'
  return hasVerifiedEmail(session.user) ? 'authenticated' : 'email_binding'
}

const isSessionUsable = (session: AuthSession) => {
  if (!session.token || !session.user?.username) return false
  if (!session.expires_at_ms || session.expires_at_ms <= 0) return true
  return Date.now() + 60000 < session.expires_at_ms
}

const assertCurrentSession = (generation: number) => {
  if (generation !== sessionGeneration) throw new authApi.AuthApiError(409, '登录会话已变化，请重试')
}

const writeSession = async(session: AuthSession | null, generation: number) => {
  const write = pendingStorageWrite.then(async() => {
    if (session) {
      assertCurrentSession(generation)
      await saveSession(session)
    } else {
      await clearSession()
    }
  })
  pendingStorageWrite = write.catch(() => {})
  return write
}

const persistSession = async(session: AuthSession, generation: number) => {
  assertCurrentSession(generation)
  const persistedGeneration = ++sessionGeneration
  await writeSession(session, persistedGeneration)
  assertCurrentSession(persistedGeneration)
  currentSession = session
  updateMusicCloudSyncSession(session)
  return getGateState(session)
}

export const restoreSession = async() => {
  const generation = sessionGeneration
  let session: Awaited<ReturnType<typeof loadSession>>
  try {
    session = await loadSession()
  } catch {
    if (generation === sessionGeneration) await writeSession(null, generation)
    return getGateState(currentSession)
  }
  if (generation !== sessionGeneration) return getGateState(currentSession)
  if (!session || !isSessionUsable(session)) {
    currentSession = null
    if (session) await writeSession(null, generation)
    return getGateState(currentSession)
  }
  currentSession = session
  return getGateState(session)
}

const authenticate = async(request: Promise<AuthSession>) => {
  const generation = ++sessionGeneration
  return persistSession(await request, generation)
}

export const login = async(credentials: PasswordCredentials) => authenticate(authApi.login(credentials))

export const register = async(credentials: RegisterCredentials) => authenticate(authApi.register(credentials))

export const requestEmailLoginCode = async(email: string) =>
  await authApi.requestEmailLoginCode(email)

export const emailLogin = async(email: string, code: string) =>
  authenticate(authApi.confirmEmailLogin(email, code))

export const requestPasswordResetCode = async(email: string) =>
  await authApi.requestPasswordResetCode(email)

export const resetPassword = async(email: string, code: string, newPassword: string) =>
  authenticate(authApi.confirmPasswordReset(email, code, newPassword))

const requireSession = () => {
  if (!currentSession || !isSessionUsable(currentSession)) throw new authApi.AuthApiError(401, '登录状态已失效，请重新登录')
  return currentSession
}

export const requestEmailBindingCode = async(email: string) => {
  const session = requireSession()
  return await authApi.requestEmailBindingCode(session.token, email)
}

export const refreshUser = async() => {
  const session = requireSession()
  const generation = sessionGeneration
  const user = await authApi.me(session.token)
  const updatedSession = { ...session, user }
  await writeSession(updatedSession, generation)
  assertCurrentSession(generation)
  currentSession = updatedSession
  return user
}

export const changePassword = async(oldPassword: string, newPassword: string) => {
  const session = requireSession()
  const generation = sessionGeneration
  return persistSession(await authApi.changePassword(session.token, oldPassword, newPassword), generation)
}

export const confirmEmailBinding = async(email: string, code: string) => {
  const session = requireSession()
  const generation = sessionGeneration
  const user = await authApi.updateEmail(session.token, email, code)
  const updatedSession = { ...session, user }
  await writeSession(updatedSession, generation)
  assertCurrentSession(generation)
  currentSession = updatedSession
  return getGateState(updatedSession)
}

export const getCurrentUser = () => currentSession?.user ?? null
export const getCurrentSession = () => currentSession

export const signOut = async() => {
  const generation = ++sessionGeneration
  const session = currentSession
  currentSession = null
  stopMusicCloudSync()
  await writeSession(null, generation)
  if (!session || !isSessionUsable(session)) return
  try {
    await authApi.logout(session.token)
  } catch {
    // 本地会话已经清除，服务端撤销失败不应阻止用户更换账号。
  }
}
