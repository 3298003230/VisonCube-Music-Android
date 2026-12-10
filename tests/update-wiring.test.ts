import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

const readSource = (path: string) => readFile(new URL(path, import.meta.url), 'utf8')

void test('APK installation derives the Provider from the running package and exposes recoverable failures', async() => {
  const [nativeModule, nativeUtils, versionUtils, versionModal, manifest] = await Promise.all([
    readSource('../android/app/src/main/java/cn/toside/music/mobile/utils/UtilsModule.java'),
    readSource('../src/utils/nativeModules/utils.ts'),
    readSource('../src/utils/version.js'),
    readSource('../src/navigation/components/VersionModal.tsx'),
    readSource('../android/app/src/main/AndroidManifest.xml'),
  ])

  assert.match(nativeModule, /installApk\(String filePath, Promise promise\)/)
  assert.match(nativeModule, /reactContext\.getPackageName\(\) \+ "\.provider"/)
  assert.match(nativeModule, /canRequestPackageInstalls\(\)/)
  assert.match(nativeModule, /Settings\.ACTION_MANAGE_UNKNOWN_APP_SOURCES/)
  assert.match(nativeModule, /"INSTALL_PERMISSION_REQUIRED"/)
  assert.match(nativeUtils, /installApk = async\(filePath: string\): Promise<void> => UtilsModule\.installApk\(filePath\)/)
  assert.match(versionUtils, /await installApk\(apkSavePath\)/)
  assert.doesNotMatch(versionUtils, /APP_PROVIDER_NAME/)
  assert.match(versionModal, /INSTALL_PERMISSION_REQUIRED/)
  assert.match(manifest, /android:authorities="\$\{applicationId\}\.provider"/)
})

void test('both Music protocols and the per-song URL cache clear entry remain wired', async() => {
  const [deeplink, data, onlineMenu, onlineList, localMenu, localList, launcher] = await Promise.all([
    readSource('../src/core/init/deeplink/index.ts'),
    readSource('../src/utils/data.ts'),
    readSource('../src/components/OnlineList/ListMenu.tsx'),
    readSource('../src/components/OnlineList/index.tsx'),
    readSource('../src/screens/Home/Views/Mylist/MusicList/ListMenu.tsx'),
    readSource('../src/screens/Home/Views/Mylist/MusicList/index.tsx'),
    readSource('../android/app/src/main/res/drawable/ic_launcher_foreground.xml'),
  ])

  assert.match(deeplink, /\^\(\?:lxmusic\|visoncubemusic\)/)
  assert.match(data, /export const clearMusicUrlForMusic\s*=/)
  assert.match(data, /\$\{storageDataPrefix\.musicUrl\}\$\{id\}_/)
  for (const source of [onlineMenu, onlineList, localMenu, localList]) {
    assert.match(source, /clearUrlCache|onClearUrlCache/)
  }
  assert.match(launcher, /android:scaleX="0\.82"/)
  assert.match(launcher, /android:scaleY="0\.82"/)
  assert.doesNotMatch(launcher, /android:translate[XY]=/)
})

const loadKugouSource = async(path: string, context: Record<string, unknown>) => {
  const source = (await readSource(path)).replace(/^import .*?\r?\n/gm, '').replace(/^export default /m, 'const module = ')
  return runInNewContext(source + '\nmodule', context)
}

void test('Kugou keeps grouped tracks and the page number of each playlist fallback', async() => {
  const search = await loadKugouSource('../src/utils/musicSdk/kg/musicSearch.js', {})
  const primary = { Audioid: '1', FileHash: 'a' }
  const child = { Audioid: '2', FileHash: 'b' }
  search.filterData = (item: typeof primary) => item.Audioid
  assert.deepEqual(Array.from(search.handleResult([{ ...primary, Grp: [primary, child, child] }])), ['1', '2'])

  const playlist = await loadKugouSource('../src/utils/musicSdk/kg/songList.js', {
    signatureParams: () => 'offline-fixture',
  })
  playlist.getSongListDetailByGlobalSpecialId = async() => { throw new Error('fixture upstream failure') }
  const requests: Array<[number, number]> = []
  playlist.createHttp = async(input: string) => {
    const params = new URL(input).searchParams
    const page = Number(params.get('page'))
    const limit = Number(params.get('pagesize'))
    requests.push([page, limit])
    return { info: [page] }
  }
  assert.deepEqual(Array.from(await playlist.createGetListDetail2Task('test-list', 650)), [1, 2, 3])
  assert.deepEqual(requests, [[1, 300], [2, 300], [3, 300]])
})

void test('stable upstream playlist, lyric and source fixes remain wired', async() => {
  const [common, publishUtils, kg, tx, lyric, qrc, search, pic, songId, mgLyric] = await Promise.all([
    readSource('../src/utils/common.ts'),
    readSource('../publish/utils/index.js'),
    readSource('../src/utils/musicSdk/kg/songList.js'),
    readSource('../src/utils/musicSdk/tx/songList.js'),
    readSource('../src/utils/musicSdk/tx/lyric.js'),
    readSource('../src/utils/musicSdk/tx/qrcDecode.js'),
    readSource('../src/utils/musicSdk/tx/musicSearch.js'),
    readSource('../src/utils/musicSdk/mg/pic.js'),
    readSource('../src/utils/musicSdk/mg/songId.js'),
    readSource('../src/utils/musicSdk/mg/lyric.js'),
  ])

  for (const source of [common, publishUtils]) {
    assert.match(source, /KiB/)
    assert.match(source, /MiB/)
    assert.match(source, /GiB/)
    assert.match(source, /TiB/)
  }
  assert.match(kg, /getListDetailByGcidChain/)
  assert.match(tx, /name: '推荐'/)
  assert.match(tx, /getRecommendList\(page\)/)
  assert.match(lyric, /decodeQrc/)
  assert.match(qrc, /export const decodeQrc/)
  assert.match(search, /DoSearchForQQMusicDesktop/)
  assert.match(search, /getSearchId\(\)/)
  assert.match(pic, /getMusicInfo\(songInfo\.songmid\)/)
  assert.match(songId, /getMusicInfo\(mInfo\.songmid\)/)
  assert.match(mgLyric, /getMusicInfo\(songInfo\.songmid\)/)
})
