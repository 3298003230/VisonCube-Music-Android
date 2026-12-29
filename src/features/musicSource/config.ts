import { AUTH_SERVER_URL } from '@/features/auth/config'
export { getManagedUserApiId, isManagedUserApiId, MANAGED_USER_API_ID } from '@/config/constant'

export const MUSIC_SOURCE_MANIFEST_URL = `${AUTH_SERVER_URL}/api/music-sources`
export const MUSIC_SOURCE_REQUEST_TIMEOUT_MS = 15000
export const MUSIC_SOURCE_MAX_SIZE = 2 * 1024 * 1024
