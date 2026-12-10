import { setUserApiList } from '@/core/userApi'
import { getUserApiList, removeManagedUserApis } from '@/utils/data'
import { existsFile, privateStorageDirectoryPath, readDir, unlink } from '@/utils/fs'

const sourceDir = `${privateStorageDirectoryPath}/visoncube-music-source`

export const managedSourcePaths = {
  sourceDir,
  bundlePath: `${sourceDir}/bundle.json`,
  sourcesDir: `${sourceDir}/sources`,
  manifestPath: `${sourceDir}/manifest.json`,
  sourcePath: `${sourceDir}/source.js`,
  sourceTempPath: `${sourceDir}/source.tmp`,
}

export const getManagedSourcePaths = (id: string) => ({
  sourceDir: `${managedSourcePaths.sourcesDir}/${id}`,
  manifestPath: `${managedSourcePaths.sourcesDir}/${id}/manifest.json`,
  sourcePath: `${managedSourcePaths.sourcesDir}/${id}/source.js`,
})

const removeCacheFile = async(path: string) => {
  if (!await existsFile(path)) return
  try {
    const children = await readDir(path)
    for (const child of children) await removeCacheFile(child.path)
  } catch {
    // The path is a file and can be removed directly.
  }
  await unlink(path)
}

export const clearManagedSourceCache = async() => {
  await removeCacheFile(managedSourcePaths.sourceDir)
}

export const removeManagedSource = async() => {
  await clearManagedSourceCache()
  await removeManagedUserApis()
  setUserApiList(await getUserApiList())
}
