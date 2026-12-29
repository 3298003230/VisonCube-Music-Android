import { Platform } from 'react-native'
import { createStyle } from '@/utils/tools'

const serifFont = Platform.select({
  ios: 'Georgia',
  default: 'serif',
})

export const styles = createStyle({
  root: { flex: 1 },
  scroll: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: 24,
    paddingVertical: 32,
  },
  content: {
    width: '100%',
    maxWidth: 440,
    alignSelf: 'center',
  },
  brand: { alignItems: 'center', marginBottom: 28 },
  wordmark: {
    fontFamily: serifFont,
    letterSpacing: 1.2,
  },
  wordmarkMain: {
    fontFamily: serifFont,
    fontWeight: '400',
  },
  wordmarkAccent: {
    fontFamily: serifFont,
    fontWeight: '600',
    fontStyle: 'italic',
  },
  wordmarkSub: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    marginTop: 6,
  },
  wordmarkRule: {
    width: 22,
    height: 1,
  },
  wordmarkMusic: {
    fontFamily: serifFont,
    letterSpacing: 4.5,
    paddingLeft: 4.5,
  },
  title: { fontWeight: '700', letterSpacing: 0.2 },
  subtitle: { marginTop: 10, textAlign: 'center', lineHeight: 20 },
  form: { gap: 14 },
  field: { gap: 7 },
  fieldLabel: { fontWeight: '600', paddingLeft: 2 },
  inputShell: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
  },
  input: { height: 42, paddingHorizontal: 0 },
  passwordToggle: {
    paddingLeft: 10,
    paddingVertical: 6,
    justifyContent: 'center',
    alignItems: 'center',
  },
  primaryButton: {
    minHeight: 48,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  secondaryButton: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  codeRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 10 },
  codeField: { flex: 1 },
  codeButton: {
    minHeight: 48,
    paddingHorizontal: 15,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  error: { borderRadius: 12, paddingHorizontal: 13, paddingVertical: 10, lineHeight: 19 },
  linkRow: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', marginTop: 8 },
  link: { fontWeight: '600' },
  bindingNotice: { borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, lineHeight: 20 },
})
