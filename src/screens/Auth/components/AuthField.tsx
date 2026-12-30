import { useState } from 'react'
import { View, TouchableOpacity, StyleSheet, type TextInputProps } from 'react-native'
import Input from '@/components/common/Input'
import Text from '@/components/common/Text'
import { useTheme } from '@/store/theme/hook'
import { styles } from '../styles'

interface AuthFieldProps extends TextInputProps {
  label: string
}

export default ({ label, style, secureTextEntry, onFocus, onBlur, ...props }: AuthFieldProps) => {
  const theme = useTheme()
  const [focused, setFocused] = useState(false)
  const [passwordHidden, setPasswordHidden] = useState(true)

  return (
    <View style={styles.field}>
      <Text size={13} color={theme['c-font-label']} style={styles.fieldLabel}>{label}</Text>
      <View
        style={{
          ...styles.inputShell,
          backgroundColor: focused ? theme['c-content-background'] : theme['c-primary-light-1000-alpha-700'],
          borderColor: focused ? theme['c-primary'] : theme['c-border-background'],
        }}
      >
        <Input
          {...props}
          secureTextEntry={secureTextEntry ? passwordHidden : false}
          style={StyleSheet.compose(styles.input, style)}
          onFocus={(event) => {
            setFocused(true)
            onFocus?.(event)
          }}
          onBlur={(event) => {
            setFocused(false)
            onBlur?.(event)
          }}
        />
        {secureTextEntry
          ? <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel={passwordHidden ? '显示密码' : '隐藏密码'}
              style={styles.passwordToggle}
              onPress={() => { setPasswordHidden(hidden => !hidden) }}
            >
              <Text size={12} color={theme['c-primary-font']}>{passwordHidden ? '显示' : '隐藏'}</Text>
            </TouchableOpacity>
          : null}
      </View>
    </View>
  )
}
