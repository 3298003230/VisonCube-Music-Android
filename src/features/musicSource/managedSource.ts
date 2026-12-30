import { getCurrentSession } from '@/features/auth/authState'
import { getUserApiList, removeManagedUserApis, upsertManagedUserApis } from '@/utils/data'
import { existsFile, hash, mkdir, moveFile, readDir, readFile, unlink, writeFile } from '@/utils/fs'
import { getManagedUserApiId, isManagedUserApiId, MANAGED_USER_API_ID, MUSIC_SOURCE_MAX_SIZE, MUSIC_SOURCE_MANIFEST_URL, MUSIC_SOURCE_REQUEST_TIMEOUT_MS } from './config'
import type { ManagedSourceScript, ManagedSourceStatus, MusicSourceManifest } from './models'
import { managedSourcePaths, getManagedSourcePaths } from './storage'
import { setUserApiList } from '@/core/userApi'

type MusicSourceBundleManifest = MusicSourceManifest & { sources?: MusicSourceManifest[], user_id?: number }
type CachedManifest = MusicSourceManifest & { user_id?: number }

let updateGeneration = 0
let status: ManagedSourceStatus = { phase: 'idle' }
const listeners = new Set<(status: ManagedSourceStatus) => void>()

const setStatus = (next: ManagedSourceStatus) => {
  status = next
  listeners.forEach(listener => { listener(status) })
}

export const getManagedSourceStatus = () => status
export const subscribeManagedSourceStatus = (listener: (status: ManagedSourceStatus) => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

const requireSession = () => {
  const session = getCurrentSession()
  if (!session) throw new Error('请先登录账号')
  return session
}

const ensureSourceDir = async() => {
  if (!await existsFile(managedSourcePaths.sourceDir)) await mkdir(managedSourcePaths.sourceDir)
  if (!await existsFile(managedSourcePaths.sourcesDir)) await mkdir(managedSourcePaths.sourcesDir)
}

const removePath = async(path: string) => {
  if (!await existsFile(path)) return
  try {
    const children = await readDir(path)
    for (const child of children) await removePath(child.path)
  } catch {
    // The path is a file and can be removed directly.
  }
  await unlink(path)
}

const request = async<T>(url: string, token: string, accept: string, direct = false) => {
  if (!direct && !url.startsWith(MUSIC_SOURCE_MANIFEST_URL.slice(0, MUSIC_SOURCE_MANIFEST_URL.indexOf('/api/')) + '/api/')) throw new Error('音源认证地址无效')
  const controller = new AbortController()
  const timeout = setTimeout(() => { controller.abort() }, MUSIC_SOURCE_REQUEST_TIMEOUT_MS)
  try {
    const response = await fetch(url, {
      headers: direct ? { Accept: accept } : { Accept: accept, Authorization: `Bearer ${token}` },
      credentials: 'omit',
      redirect: direct ? 'follow' : 'error',
      signal: controller.signal,
    })
    if (!response.ok) {
      let message = `音源请求失败（${response.status}）`
      try {
        const body = await response.json() as { detail?: string }
        if (!direct && body.detail) message = body.detail
      } catch {
        // Keep the HTTP status when the server does not return JSON.
      }
      throw Object.assign(new Error(message), { status: response.status })
    }
    return await response.text() as unknown as T
  } catch (error) {
    if (error instanceof Error && error.name == 'AbortError') throw new Error('音源请求超时')
    throw error
  } finally {
    clearTimeout(timeout)
  }
}

const validateEntry = (manifest: MusicSourceManifest) => {
  if (manifest.schema_version !== 1 || !manifest.source_id || !manifest.name || !manifest.version || (manifest.source_mode !== 'link' && !manifest.sha256)) throw new Error('服务器返回的音源清单无效')
  if (!Number.isSafeInteger(manifest.revision) || manifest.revision < 0) throw new Error('音源版本号无效')
  if (!Number.isSafeInteger(manifest.order) || (manifest.order ?? 0) < 1) throw new Error('音源排序无效')
  if (!Number.isInteger(manifest.max_size) || manifest.max_size <= 0 || manifest.max_size > MUSIC_SOURCE_MAX_SIZE) throw new Error('音源大小限制无效')
  if (manifest.source_mode !== 'link' && !/^[a-f\d]{64}$/i.test(manifest.sha256)) throw new Error('音源校验值无效')
  if (!(manifest.source_mode === 'link' ? /^https?:\/\//i : /^https:\/\//i).test(manifest.content_url)) throw new Error('音源地址必须使用 HTTPS')
}

const getEntries = (manifest: MusicSourceBundleManifest) => {
  if (manifest.schema_version !== 1) throw new Error('服务器返回的音源清单无效')
  const sources = manifest.sources ?? [manifest]
  if (!Array.isArray(sources) || !sources.length) throw new Error('音源清单至少需要一个源')
  const entries = sources.map((entry: MusicSourceManifest, index) => ({ ...entry, order: entry.order ?? index + 1 }))
  const ids = new Set<string>()
  const apiIds = new Set<string>()
  const orders = new Set<number>()
  for (const entry of entries) {
    validateEntry(entry)
    const id = entry.source_id.toLowerCase()
    const apiId = getManagedUserApiId(entry.source_id, entry.order).toLowerCase()
    if (ids.has(id) || apiIds.has(apiId)) throw new Error('音源清单包含重复的源 ID')
    if (orders.has(entry.order)) throw new Error('音源清单包含重复的排序')
    ids.add(id)
    apiIds.add(apiId)
    orders.add(entry.order)
  }
  return entries.sort((a, b) => a.order - b.order)
}

const isScript = (script: string) => /^\/\*[\S|\s]+?\*\//.test(script)

const requestManifest = async(token: string): Promise<MusicSourceBundleManifest> => {
  const raw = await request<string>(MUSIC_SOURCE_MANIFEST_URL.replace('/api/music-sources', '/api/v2/music-sources'), token, 'application/json').catch(async(error) => {
    if ((error as { status?: number }).status === 404) return request<string>(MUSIC_SOURCE_MANIFEST_URL, token, 'application/json')
    throw error
  })
  return JSON.parse(raw) as MusicSourceBundleManifest
}

const writeBundleCache = async(userId: number, manifest: MusicSourceBundleManifest, scripts: Array<{ entry: MusicSourceManifest, script: string }>, assertCurrent: () => void = () => {}) => {
  await ensureSourceDir()
  const stagingDir = `${managedSourcePaths.sourceDir}/staging-${Date.now()}`
  const stagingSourcesDir = `${stagingDir}/sources`
  const previousSourcesDir = `${managedSourcePaths.sourcesDir}.previous`
  const previousBundlePath = `${managedSourcePaths.bundlePath}.previous`
  let previousSourcesMoved = false
  let previousBundleMoved = false
  await mkdir(stagingDir)
  await mkdir(stagingSourcesDir)
  try {
    for (const { entry, script } of scripts) {
      if (!isScript(script)) throw new Error(`音源「${entry.name}」文件格式无效`)
      if (script.length > entry.max_size) throw new Error(`音源「${entry.name}」超过大小限制`)
      const sourceId = getManagedUserApiId(entry.source_id, entry.order)
      const entryDir = `${stagingSourcesDir}/${sourceId}`
      await mkdir(entryDir)
      const scriptPath = `${entryDir}/source.js`
      await writeFile(scriptPath, script, 'utf8')
      const actualHash = (await hash(scriptPath, 'sha256')).toUpperCase()
      if (entry.source_mode === 'link') entry.sha256 = actualHash
      if (actualHash != entry.sha256.toUpperCase()) throw new Error(`音源「${entry.name}」校验失败`)
      await writeFile(`${entryDir}/manifest.json`, JSON.stringify({ ...entry, user_id: userId }), 'utf8')
    }
    await writeFile(`${stagingDir}/bundle.json`, JSON.stringify({ ...manifest, sources: scripts.map(item => item.entry), user_id: userId }), 'utf8')
    assertCurrent()
    await removePath(previousSourcesDir)
    if (await existsFile(managedSourcePaths.sourcesDir)) {
      await moveFile(managedSourcePaths.sourcesDir, previousSourcesDir)
      previousSourcesMoved = true
    }
    await moveFile(stagingSourcesDir, managedSourcePaths.sourcesDir)
    await removePath(previousBundlePath)
    if (await existsFile(managedSourcePaths.bundlePath)) {
      await moveFile(managedSourcePaths.bundlePath, previousBundlePath)
      previousBundleMoved = true
    }
    await moveFile(`${stagingDir}/bundle.json`, managedSourcePaths.bundlePath)
    await removePath(previousBundlePath)
    await removePath(previousSourcesDir)
    await Promise.all([
      removePath(managedSourcePaths.manifestPath),
      removePath(managedSourcePaths.sourcePath),
      removePath(managedSourcePaths.sourceTempPath),
    ])
  } catch (error) {
    await removePath(stagingDir)
    if (previousSourcesMoved && !await existsFile(managedSourcePaths.sourcesDir)) await moveFile(previousSourcesDir, managedSourcePaths.sourcesDir).catch(() => {})
    if (previousBundleMoved && !await existsFile(managedSourcePaths.bundlePath)) await moveFile(previousBundlePath, managedSourcePaths.bundlePath).catch(() => {})
    throw error
  }
  await removePath(stagingDir)
}

const readBundleCache = async(userId: number) => {
  const manifest = JSON.parse(await readFile(managedSourcePaths.bundlePath, 'utf8')) as MusicSourceBundleManifest & { user_id?: number }
  if (manifest.user_id !== userId) throw new Error('managed source belongs to another user')
  const entries = getEntries(manifest)
  const scripts: Array<{ entry: MusicSourceManifest, script: string }> = []
  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index]
    const sourceId = getManagedUserApiId(entry.source_id, entry.order ?? index + 1)
    const paths = getManagedSourcePaths(sourceId)
    const cachedManifest = JSON.parse(await readFile(paths.manifestPath, 'utf8')) as CachedManifest
    const script = await readFile(paths.sourcePath, 'utf8')
    if (cachedManifest.user_id !== userId || cachedManifest.sha256.toUpperCase() !== entry.sha256.toUpperCase() || !isScript(script) || (await hash(paths.sourcePath, 'sha256')).toUpperCase() !== entry.sha256.toUpperCase()) throw new Error('cached source checksum mismatch')
    scripts.push({ entry, script })
  }
  return scripts
}

const readLegacyCache = async(userId: number) => {
  const manifest = JSON.parse(await readFile(managedSourcePaths.manifestPath, 'utf8')) as CachedManifest
  if (manifest.user_id !== userId) throw new Error('managed source belongs to another user')
  const script = await readFile(managedSourcePaths.sourcePath, 'utf8')
  validateEntry({ ...manifest, order: 1 })
  if (!isScript(script) || (await hash(managedSourcePaths.sourcePath, 'sha256')).toUpperCase() !== manifest.sha256.toUpperCase()) throw new Error('cached source checksum mismatch')
  return [{ entry: { ...manifest, order: 1 }, script }]
}

export const updateManagedSource = async() => {
  const session = requireSession()
  const current = ++updateGeneration
  const isCurrentSession = () => current === updateGeneration && getCurrentSession()?.user.id === session.user.id && getCurrentSession()?.token === session.token
  setStatus({ phase: 'updating' })
  try {
    const manifest = await requestManifest(session.token)
    const entries = getEntries(manifest)
    const scripts: ManagedSourceScript[] = []
    for (const entry of entries) scripts.push({ source_id: entry.source_id, script: await request<string>(entry.content_url, session.token, 'application/javascript', entry.source_mode === 'link') })
    const scriptMap = new Map(scripts.map(item => [item.source_id, item.script]))
    const cachedScripts = entries.map(entry => {
      const script = scriptMap.get(entry.source_id)
      if (script == null) throw new Error(`音源「${entry.name}」下载内容缺失`)
      return { entry, script }
    })
    if (!isCurrentSession()) throw new Error('登录状态已变化，请重新更新音源')
    await writeBundleCache(session.user.id, manifest, cachedScripts, () => { if (!isCurrentSession()) throw new Error('登录状态已变化，请重新更新音源') })
    if (!isCurrentSession()) throw new Error('登录状态已变化，请重新更新音源')
    await upsertManagedUserApis(cachedScripts.map(({ entry, script }) => ({ id: getManagedUserApiId(entry.source_id, entry.order), script, manifest: entry })))
    setUserApiList(await getUserApiList())
    setStatus({ phase: 'ready', manifest })
    return manifest
  } catch (error) {
    const message = error instanceof Error ? error.message : '音源更新失败'
    if (isCurrentSession()) setStatus({ phase: 'error', message })
    throw error
  }
}

export const hydrateManagedSource = async() => {
  const session = getCurrentSession()
  if (!session) return false
  try {
    const scripts = await (await existsFile(managedSourcePaths.bundlePath) ? readBundleCache(session.user.id) : readLegacyCache(session.user.id))
    await upsertManagedUserApis(scripts.map(({ entry, script }) => ({ id: getManagedUserApiId(entry.source_id, entry.order), script, manifest: entry })))
    return true
  } catch {
    await removeManagedUserApis()
    return false
  }
}

export const removeManagedSource = async(ids?: string[]) => {
  if (!ids?.length) {
    await removePath(managedSourcePaths.sourceDir)
    await removeManagedUserApis()
    setUserApiList(await getUserApiList())
    return
  }
  try {
    const manifest = JSON.parse(await readFile(managedSourcePaths.bundlePath, 'utf8')) as MusicSourceBundleManifest & { user_id?: number }
    const entries = getEntries(manifest)
    const removed = new Set(ids.filter(isManagedUserApiId))
    const remaining = entries.filter((entry, index) => !removed.has(getManagedUserApiId(entry.source_id, entry.order ?? index + 1)))
    if (!remaining.length) {
      await removeManagedSource()
      return
    }
    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index]
      const entryId = getManagedUserApiId(entry.source_id, entry.order ?? index + 1)
      if (removed.has(entryId)) await removePath(getManagedSourcePaths(entryId).sourceDir)
    }
    const first = remaining[0]
    await writeFile(`${managedSourcePaths.sourceDir}/bundle.tmp`, JSON.stringify({ ...first, sources: remaining, user_id: manifest.user_id }), 'utf8')
    await removePath(managedSourcePaths.bundlePath)
    await moveFile(`${managedSourcePaths.sourceDir}/bundle.tmp`, managedSourcePaths.bundlePath)
    await removeManagedUserApis([...removed])
    setUserApiList(await getUserApiList())
  } catch {
    await removeManagedSource()
  }
}

export { MANAGED_USER_API_ID }
export { clearManagedSourceCache } from './storage'
