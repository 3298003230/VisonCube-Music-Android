import { memo, useEffect, useState } from 'react'

import { View } from 'react-native'

import Button from '../../../components/Button'
import Text from '@/components/common/Text'
import { createStyle } from '@/utils/tools'
import { useI18n } from '@/lang'
import { setApiSource } from '@/core/apiSource'
import { getManagedSourceStatus, subscribeManagedSourceStatus, updateManagedSource } from '@/features/musicSource/managedSource'
import { getManagedUserApiId, isManagedUserApiId } from '@/config/constant'
import settingState from '@/store/setting/state'
import { state as userApiState } from '@/store/userApi'

export default memo(() => {
  const t = useI18n()
  const [managedStatus, setManagedStatus] = useState(getManagedSourceStatus())
  const [actionError, setActionError] = useState('')
  useEffect(() => subscribeManagedSourceStatus(setManagedStatus), [])

  const handleUpdate = async() => {
    setActionError('')
    try {
      const manifest = await updateManagedSource()
      const { list } = userApiState
      const selectedId = settingState.setting['common.apiSource']
      const activeId = isManagedUserApiId(selectedId) && list.some(api => api.id == selectedId)
        ? selectedId
        : list.find(api => isManagedUserApiId(api.id))?.id ?? getManagedUserApiId(manifest.source_id, manifest.order)
      const initialized = await setApiSource(activeId)
      if (!initialized) throw new Error(t('setting_basic_source_update_failed'))
    } catch (error) {
      // The source module keeps the last known-good source when an update fails.
      setActionError(error instanceof Error ? error.message : t('setting_basic_source_update_failed'))
    }
  }

  const statusLabel = actionError || (managedStatus.phase == 'updating'
    ? t('setting_basic_source_update_loading')
    : managedStatus.phase == 'error'
      ? managedStatus.message ?? t('setting_basic_source_update_failed')
      : managedStatus.manifest
        ? `${t('setting_basic_source_update_version')} v${managedStatus.manifest.version}`
        : t('setting_basic_source_update_idle'))

  return (
    <View style={styles.container}>
      <Button disabled={managedStatus.phase == 'updating'} onPress={() => { void handleUpdate() }}>
        {t('setting_basic_source_update_btn')}
      </Button>
      <Text style={styles.status} size={13}>{statusLabel}</Text>
    </View>
  )
})

const styles = createStyle({
  container: {
    marginTop: 15,
    paddingHorizontal: 7,
    flexDirection: 'row',
    alignItems: 'center',
  },
  status: {
    marginLeft: 8,
    flexShrink: 1,
  },
})
