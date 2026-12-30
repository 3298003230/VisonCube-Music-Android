import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { stripTypeScriptTypes } from 'node:module'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

const readSource = (path: string) => readFile(new URL(path, import.meta.url), 'utf8')

const loadTsSource = async(relativePath: string, context: Record<string, unknown>, entry: string) => {
  const source = stripTypeScriptTypes(await readSource(relativePath))
    .replace(/^import [\s\S]*? from '[^']+'\r?\n/gm, '')
    .replace(/^export \{[\s\S]*?\} from '[^']+'\r?\n/gm, '')
    .replace(/^export \*[\s\S]*? from '[^']+'\r?\n/gm, '')
    .replace(/^export default /gm, 'const setup = ')
    .replace(/^export /gm, '')
  return runInNewContext(source + '\n' + entry, context)
}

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

void test('Android auth screen uses the serif VisonCube wordmark, 12px radius, and password toggle', async() => {
  const [authIndex, authStyles, authField] = await Promise.all([
    readSource('../src/screens/Auth/index.tsx'),
    readSource('../src/screens/Auth/styles.ts'),
    readSource('../src/screens/Auth/components/AuthField.tsx'),
  ])

  assert.doesNotMatch(authIndex, /brandMark/)
  assert.doesNotMatch(authIndex, /连接你的 VisonCube 设备/)
  assert.match(authIndex, /登录 VisonCube Music/)
  assert.match(authIndex, /wordmarkMain/)
  assert.match(authIndex, /wordmarkAccent/)
  assert.match(authStyles, /borderRadius: 12/)
  assert.match(authStyles, /fontStyle: 'italic'/)
  assert.match(authField, /passwordHidden/)
  assert.match(authField, /passwordToggle/)

  const [lyricView, setting, logUtil, logView, backupActions, listAction, configIndex, sdkOptions, versionJson] = await Promise.all([
    readSource('../android/app/src/main/java/cn/toside/music/mobile/lyric/LyricView.java'),
    readSource('../src/config/setting.ts'),
    readSource('../src/utils/log.ts'),
    readSource('../src/screens/Home/Views/Setting/settings/Other/Log.tsx'),
    readSource('../src/screens/Home/Views/Setting/settings/Backup/actions.ts'),
    readSource('../src/screens/Home/Views/Mylist/MyList/listAction.ts'),
    readSource('../src/config/index.js'),
    readSource('../src/utils/musicSdk/options.js'),
    readSource('../publish/version.json'),
  ])
  assert.match(lyricView, /currentLyric = "VisonCube Music \^-\^"/)
  assert.doesNotMatch(lyricView, /LX Music/)
  assert.doesNotMatch(setting, /GitHub/)
  assert.match(setting, /联系管理员反馈/)
  assert.match(logUtil, /----visoncube log----/)
  assert.match(logView, /----\(\?:visoncube\|lx\) log----/)
  assert.match(backupActions, /visoncube_music_list\.lxmc/)
  assert.match(listAction, /visoncube_music_list_part_/)
  assert.doesNotMatch(configIndex, /notificationIcon/)
  assert.match(sdkOptions, /VisonCube-Music mobile request/)
  assert.doesNotMatch(versionJson, /落雪|洛雪|lx-music-desktop|lx-music-mobile/)
  assert.equal(existsSync(new URL('../.github/workflows/publish-version-info.yml', import.meta.url)), false)
  assert.equal(existsSync(new URL('../android/app/src/main/res/drawable-xhdpi/launch_screen.png', import.meta.url)), false)
  assert.equal(existsSync(new URL('../src/resources/images/notification.xhdpi.png', import.meta.url)), false)
  assert.equal(existsSync(new URL('../ios', import.meta.url)), false)
  const selectionJson = await readSource('../src/resources/fonts/selection.json')
  assert.doesNotMatch(selectionJson, /"name":"logo"/)
})

void test('core playback, playlist, lyric, search, versionChars, and audio offload fixes remain wired', async() => {
  const [
    common, publishUtils, kg, tx, lyric, qrc, search, pic, songId, mgLyric,
    wySearchSrc, defaultSettingSrc, settingSrc, musicUtilsSrc,
  ] = await Promise.all([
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
    readSource('../src/utils/musicSdk/wy/musicSearch.js'),
    readSource('../src/config/defaultSetting.ts'),
    readSource('../src/config/setting.ts'),
    readSource('../src/core/music/utils.ts'),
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
  assert.match(wySearchSrc, /\/api\/search\/song\/page/)
  assert.doesNotMatch(wySearchSrc, /simpleSongData/)
  assert.match(defaultSettingSrc, /version:\s*'2\.2'/)
  assert.match(defaultSettingSrc, /'player\.isEnableAudioOffload':\s*false/)
  assert.match(settingSrc, /migrateSetting\(setting\)/)
  assert.doesNotMatch(musicUtilsSrc, /PLAY_QUALITY_FALLBACK_ORDER/)

  const wySearch = await loadTsSource('../src/utils/musicSdk/wy/musicSearch.js', {
    sizeFormate: (size: number) => `${size}B`,
    formatPlayTime: (sec: number) => `00:${Math.trunc(sec)}`,
    eapiRequest: () => ({ promise: Promise.resolve({ body: {} }) }),
  }, 'setup')
  const wyList = wySearch.handleResult([{
    baseInfo: {
      id: 1002,
      name: '测试歌曲',
      dt: 180000,
      ar: [{ name: '测试歌手' }],
      al: { id: 2002, name: '测试专辑', picUrl: 'https://example.test/wy.jpg' },
      privilege: { maxBrLevel: 'standard', maxbr: 128000 },
      l: { size: 1024 },
    },
  }])
  assert.equal(wyList.length, 1)
  assert.equal(wyList[0].songmid, 1002)

  const kgSearch = await loadTsSource('../src/utils/musicSdk/kg/musicSearch.js', {
    httpFetch: () => ({ promise: Promise.resolve({ body: {} }) }),
    decodeName: (s: string) => s,
    formatPlayTime: () => '03:00',
    sizeFormate: () => '3MB',
    formatSingerName: () => '歌手',
  }, 'setup')
  const primary = { Audioid: '1', FileHash: 'a' }
  const child = { Audioid: '2', FileHash: 'b' }
  const origFilter = kgSearch.filterData
  kgSearch.filterData = (item: typeof primary) => item.Audioid
  assert.deepEqual(Array.from(kgSearch.handleResult([{ ...primary, Grp: [primary, child, child] }])), ['1', '2'])
  kgSearch.filterData = origFilter

  const migrateMod = await loadTsSource('../src/config/migrateSetting.ts', {
    compareVer: () => 0,
  }, '({ migrateSetting })')
  assert.equal(migrateMod.migrateSetting({ version: '2.1', 'player.isEnableAudioOffload': true })['player.isEnableAudioOffload'], false)
  assert.equal(migrateMod.migrateSetting({ version: '2.2', 'player.isEnableAudioOffload': true })['player.isEnableAudioOffload'], true)

  const versionCharsMod = await loadTsSource('../src/utils/musicSdk/versionChars.ts', {}, 'versionChars')
  const makeCandidate = (id: string, name: string, interval: string) => ({
    source: 'kw',
    songmid: id,
    name,
    singer: '毛不易',
    albumName: '平凡的一天',
    interval,
  })
  const sdk = await loadTsSource('../src/utils/musicSdk/index.js', {
    versionChars: versionCharsMod,
    supportQuality: {},
    kw: { musicSearch: { search: async() => ({ list: [
      makeCandidate('live', '东北民谣 (Live)', '03:01'),
      makeCandidate('inst', '东北民谣 (伴奏)', '03:00'),
      makeCandidate('ok5', '东北民谣', '03:05'),
      makeCandidate('bad6', '东北民谣', '03:06'),
    ] }) } },
    kg: { musicSearch: { search: async() => ({ list: [] }) } },
    tx: { musicSearch: { search: async() => ({ list: [] }) } },
    wy: { musicSearch: { search: async() => ({ list: [] }) } },
    mg: { musicSearch: { search: async() => ({ list: [] }) } },
    xm: {},
  }, '({ findMusic })')
  const matched = await sdk.findMusic({
    name: '东北民谣',
    singer: '毛不易',
    albumName: '平凡的一天',
    interval: '03:00',
    source: 'tx',
  })
  assert.deepEqual(Array.from(matched.map((item: { songmid: string }) => item.songmid)), ['ok5'])
})
