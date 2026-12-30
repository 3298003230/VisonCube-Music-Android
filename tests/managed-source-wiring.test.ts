import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { stripTypeScriptTypes } from 'node:module'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

const readSource = (path: string) => readFile(new URL(path, import.meta.url), 'utf8')

void test('updating from the multisource endpoint downloads and installs all four sources', async() => {
  const source = await readSource('../src/features/musicSource/managedSource.ts')
  const config = await readSource('../src/features/musicSource/config.ts')
  const constants = await readSource('../src/config/constant.ts')
  const entries = Array.from({ length: 4 }, (_, index) => ({
    schema_version: 1, source_id: `source-${index + 1}`, name: `Source ${index + 1}`, version: '1.0', revision: 1,
    content_url: `https://example.test/api/music-sources/source-${index + 1}/content`, sha256: 'a'.repeat(64), max_size: 2097152, updated_at: '', order: index + 1,
  }))
  Object.assign(entries[1], { source_mode: 'link', content_url: 'https://upstream.test/import?key=fixture', sha256: '' })
  const manifest = { ...entries[0], sources: entries }
  const requests: string[] = []
  let installed: Array<{ id: string }> = []
  let cached = 0
  const ids = constants.slice(constants.indexOf('export const MANAGED_USER_API_ID'), constants.indexOf('export const isUserApiSource'))
  const configValues = config.replace(/^import .*\r?\n/gm, '').replace(/^export \{.*\}.*\r?$/gm, '')
  const prefix = source.slice(0, source.indexOf('const writeBundleCache ='))
  const update = source.slice(source.indexOf('export const updateManagedSource ='), source.indexOf('export const hydrateManagedSource ='))
  const script = stripTypeScriptTypes(ids + '\n' + configValues + '\n' + prefix + '\n' + update)
    .replace(/^import .*\r?\n/gm, '').replace(/^export /gm, '')
  const api = runInNewContext(script + '\n({ updateManagedSource, getManagedSourceStatus })', {
    AUTH_SERVER_URL: 'https://example.test', getCurrentSession: () => ({ token: 'fixture-token', user: { id: 7 } }),
    AbortController, setTimeout, clearTimeout,
    fetch: async(url: string, options: { headers: { Authorization?: string }, credentials?: string, redirect?: string }) => {
      assert.equal(options.headers.Authorization, url.startsWith('https://upstream.test/') ? undefined : 'Bearer fixture-token')
      assert.equal(options.credentials, 'omit')
      assert.equal(options.redirect, url.startsWith('https://upstream.test/') ? 'follow' : 'error')
      requests.push(url)
      if (url === 'https://example.test/api/v2/music-sources') return { ok: true, text: async() => JSON.stringify(manifest) }
      assert.ok(entries.some(entry => entry.content_url === url), `unexpected endpoint ${url}`)
      return { ok: true, text: async() => '/* Source fixture */\nconst fixture=true;' }
    },
    writeBundleCache: async(_user: number, _manifest: unknown, scripts: unknown[]) => { cached = scripts.length },
    upsertManagedUserApis: async(value: typeof installed) => { installed = value },
    getUserApiList: async() => installed, setUserApiList: () => {},
  })
  await api.updateManagedSource()
  assert.deepEqual(requests, ['https://example.test/api/v2/music-sources', ...entries.map(entry => entry.content_url)])
  assert.equal(cached, 4)
  assert.equal(installed.length, 4)
  assert.equal(new Set(installed.map(entry => entry.id)).size, 4)
  assert.equal(api.getManagedSourceStatus().phase, 'ready')
})

void test('managed source storage exports remain connected to the update flow', async() => {
  const [dataSource, managedSource, managedSourceStorage] = await Promise.all([
    readSource('../src/utils/data.ts'),
    readSource('../src/features/musicSource/managedSource.ts'),
    readSource('../src/features/musicSource/storage.ts'),
  ])

  assert.match(dataSource, /export const upsertManagedUserApi\s*=/)
  assert.match(dataSource, /export const upsertManagedUserApis\s*=/)
  assert.match(dataSource, /export const removeManagedUserApi\s*=/)
  assert.match(dataSource, /await ensureUserApiListLoaded\(\)/)
  assert.match(managedSource, /import \{ getUserApiList, removeManagedUserApis, upsertManagedUserApis \} from '@\/utils\/data'/)
  assert.match(managedSource, /await upsertManagedUserApis\(/)
  assert.match(managedSource, /await removeManagedUserApis\(\)/)
  assert.match(managedSourceStorage, /export const removeManagedSource\s*=/)
  assert.match(managedSource, /await removeManagedUserApis\(\)/)
})

void test('cached managed source remains connected to user API initialization', async() => {
  const initSource = await readSource('../src/core/init/userApi/index.ts')

  assert.match(initSource, /import \{ hydrateManagedSource \} from '@\/features\/musicSource\/managedSource'/)
  assert.match(initSource, /await hydrateManagedSource\(\)/)
  assert.ok(
    initSource.indexOf('await hydrateManagedSource()') < initSource.indexOf('setUserApiList(await getUserApiList())'),
    'managed source must hydrate before publishing the user API list',
  )
})

void test('managed source is routed through the user API playback adapter', async() => {
  const apiSource = await readSource('../src/utils/musicSdk/api-source.js')

  assert.match(apiSource, /import \{ isUserApiSource \} from '@\/config\/constant'/)
  assert.match(apiSource, /isUserApiSource\(settingState\.setting\['common\.apiSource'\]\)/)
})

void test('the managed source list supports more than five entries and preserves remaining ids', async() => {
  const [source, constants] = await Promise.all([
    readSource('../src/features/musicSource/managedSource.ts'),
    readSource('../src/config/constant.ts'),
  ])
  const idSource = constants.slice(constants.indexOf('export const MANAGED_USER_API_ID'), constants.indexOf('export const isUserApiSource'))
  const fixture = stripTypeScriptTypes(idSource + '\n' + source.replace(/^import .*\r?\n/gm, ''))
    .replace(/^export \{[^\n]*\r?\n/gm, '')
    .replace(/^export /gm, '')
  const { getEntries, getManagedUserApiId } = runInNewContext(fixture + '\n({ getEntries, getManagedUserApiId })', {
    MUSIC_SOURCE_MAX_SIZE: 2 * 1024 * 1024,
  })
  const primary = {
    schema_version: 1, source_id: 'primary', name: 'Test', version: '1', revision: 1,
    content_url: 'https://example.test/source.js', sha256: 'a'.repeat(64), max_size: 1024,
  }
  const sources = Array.from({ length: 7 }, (_, index) => ({ ...primary, source_id: `test-${index + 1}`, order: index + 1 }))
  assert.equal(getEntries({ ...primary, sources }).length, 7)
  assert.equal(getManagedUserApiId(primary.source_id, getEntries(primary)[0].order), 'managed_user_api')
  const remaining = getEntries({ ...primary, sources: [sources[5], sources[2]] })
  assert.deepEqual(Array.from(remaining, (entry: { order: number }) => entry.order), [3, 6])
  assert.equal(getManagedUserApiId(remaining[0].source_id, remaining[0].order), 'managed_user_api_test-3')
  assert.throws(() => getEntries({ ...primary, sources: [] }), /至少需要一个/)
  assert.throws(() => getEntries({ ...primary, sources: [
    { ...sources[1], source_id: 'alias.test' }, { ...sources[2], source_id: 'alias_test' },
  ] }), /重复的源 ID/)
})

void test('a removed Android source is no longer used when refreshing the active source', async() => {
  const update = await readSource('../src/screens/Home/Views/Setting/settings/Basic/UserApiEditModal/ManagedSourceUpdate.tsx')
  assert.match(update, /await updateManagedSource\(\)\s+const \{ list \} = userApiState/)
  assert.match(update, /list\.some\(api => api\.id == selectedId\)/)
  assert.match(update, /list\.find\(api => isManagedUserApiId\(api\.id\)\)/)
})

void test('removing the managed source clears its persistent cache', async() => {
  const [sourceList, managedSource, managedSourceStorage] = await Promise.all([
    readSource('../src/screens/Home/Views/Setting/settings/Basic/UserApiEditModal/List.tsx'),
    readSource('../src/features/musicSource/managedSource.ts'),
    readSource('../src/features/musicSource/storage.ts'),
  ])

  assert.match(managedSource, /export \{ clearManagedSourceCache \} from '\.\/storage'/)
  assert.match(managedSourceStorage, /export const clearManagedSourceCache\s*=/)
  assert.match(managedSourceStorage, /managedSourcePaths\.sourceDir/)
  assert.match(managedSourceStorage, /await clearManagedSourceCache\(\)/)
  assert.match(managedSourceStorage, /await removeManagedUserApis\(\)/)
  assert.match(sourceList, /isManagedUserApiId\(id\) \? removeManagedSource\(\[id\]\) : removeUserApi\(\[id\]\)/)
})

void test('signing out clears authentication and stops sync without deleting or switching sources', async() => {
  const source = stripTypeScriptTypes(await readSource('../src/features/auth/authState.ts'))
    .replace(/^import .*\r?\n/gm, '').replace(/^export /gm, '')
  const validSession = { token: 'test-token', user: { username: 'test-user' } }
  for (const session of [null, validSession, { ...validSession, expires_at_ms: 1 }]) {
    for (const logoutFails of [false, true]) {
      const calls: string[] = []
      const api = runInNewContext(source + '\n({ restoreSession, signOut, getCurrentSession })', {
        loadSession: async() => session,
        clearSession: async() => { calls.push('session-clear') }, stopMusicCloudSync: () => calls.push('sync-stop'),
        authApi: { logout: async() => { calls.push('logout'); if (logoutFails) throw new Error('fixture logout failure') } },
        MANAGED_USER_API_ID: 'managed-test', settingState: { setting: { 'common.apiSource': 'managed-test' } },
        apiSourceInfo: [{ id: 'fallback' }],
        removeManagedSource: async() => { calls.push('source-remove') },
        setApiSource: async() => { calls.push('source-switch') },
      })
      await api.restoreSession()
      calls.length = 0
      await api.signOut()
      assert.equal(api.getCurrentSession(), null)
      assert.deepEqual(calls, ['sync-stop', 'session-clear', ...(session && !('expires_at_ms' in session) ? ['logout'] : [])])
      calls.length = 0
      await api.signOut()
      assert.deepEqual(calls, ['sync-stop', 'session-clear'])
    }
  }
})

const loadAndroidAuth = async(context: Record<string, unknown>) => {
  const source = stripTypeScriptTypes(await readSource('../src/features/auth/authState.ts'))
    .replace(/^import .*\r?\n/gm, '').replace(/^export /gm, '')
  return runInNewContext(source + '\n({ login, restoreSession, signOut, refreshUser, changePassword, confirmEmailBinding, getCurrentSession })', context)
}

const accountA = { token: 'session-a', user: { username: 'account-a', email: 'a@example.test', email_verified_at: 'verified' } }
const accountB = { token: 'session-b', user: { username: 'account-b', email: 'b@example.test', email_verified_at: 'verified' } }
class AuthApiError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

void test('late account responses cannot change the active Android session or restart its sync', async() => {
  const userResponse = Promise.withResolvers<typeof accountA.user>()
  const passwordResponse = Promise.withResolvers<typeof accountA>()
  const emailResponse = Promise.withResolvers<typeof accountA.user>()
  const cachedSession = Promise.withResolvers<typeof accountA>()
  const saved: Array<string | null> = []
  const synced: string[] = []
  const api = await loadAndroidAuth({
    loadSession: () => cachedSession.promise,
    saveSession: async(session: typeof accountA) => saved.push(session.token),
    clearSession: async() => saved.push(null),
    stopMusicCloudSync: () => {},
    updateMusicCloudSyncSession: (session: typeof accountA) => synced.push(session.token),
    authApi: {
      AuthApiError,
      login: async(name: string) => name === 'a' ? accountA : accountB,
      logout: async() => {},
      me: () => userResponse.promise,
      changePassword: () => passwordResponse.promise,
      updateEmail: () => emailResponse.promise,
    },
  })

  const restoring = api.restoreSession()
  await api.login('a')
  const refreshing = assert.rejects(api.refreshUser(), { status: 409 })
  const changingPassword = assert.rejects(api.changePassword(), { status: 409 })
  const binding = assert.rejects(api.confirmEmailBinding(), { status: 409 })
  await api.signOut()
  await api.login('b')
  cachedSession.resolve(accountA)
  userResponse.resolve(accountA.user)
  passwordResponse.resolve(accountA)
  emailResponse.resolve(accountA.user)
  await Promise.all([restoring, refreshing, changingPassword, binding])
  assert.equal(api.getCurrentSession(), accountB)
  assert.deepEqual(saved, ['session-a', null, 'session-b'])
  assert.deepEqual(synced, ['session-a', 'session-b'])
})

void test('Android session writes finish in order and only the latest login starts syncing', async() => {
  const started = Promise.withResolvers<void>()
  const finishFirst = Promise.withResolvers<void>()
  const saved: Array<string | null> = []
  const synced: string[] = []
  const api = await loadAndroidAuth({
    saveSession: async(session: typeof accountA) => {
      if (session === accountA) {
        started.resolve()
        await finishFirst.promise
      }
      saved.push(session.token)
    },
    clearSession: async() => saved.push(null),
    stopMusicCloudSync: () => {},
    updateMusicCloudSyncSession: (session: typeof accountA) => synced.push(session.token),
    authApi: { AuthApiError, login: async(name: string) => name === 'a' ? accountA : accountB, logout: async() => {} },
  })

  const first = assert.rejects(api.login('a'), { status: 409 })
  await started.promise
  const signingOut = api.signOut()
  const latest = api.login('b')
  finishFirst.resolve()
  await Promise.all([first, signingOut, latest])
  assert.equal(api.getCurrentSession(), accountB)
  assert.deepEqual(saved, ['session-a', null, 'session-b'])
  assert.deepEqual(synced, ['session-b'])
})
