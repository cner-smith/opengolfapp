import { useEffect } from 'react'
import { Modal, Pressable, Text, View } from 'react-native'
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated'
import { TYPE } from '../../lib/typography'
import { HardShadow, Key, KeyText, PaperSurface } from '../paper/Paper'
import { FONT_CAP, GAP, P, R } from '../paper/tokens'

interface ConfirmDialogProps {
  visible: boolean
  title: string
  message?: string
  confirmLabel?: string
  cancelLabel?: string
  destructive?: boolean
  busy?: boolean
  onConfirm: () => void | Promise<void>
  onCancel: () => void
  /** A third, plain choice beside Cancel; the confirm then gets its own full-width row above them. */
  alt?: { label: string; onPress: () => void }
}

// Paper confirm dialog (#611 §11): raised paper with grain, hard 3/3 shadow,
// two equal keys — the confirm is the only filled control on screen (forest,
// or brick when destructive). A scrim tap or Back cancels.
export function ConfirmDialog({ visible, ...card }: ConfirmDialogProps) {
  return (
    <Modal transparent statusBarTranslucent navigationBarTranslucent animationType="fade" visible={visible} onRequestClose={card.onCancel}>
      <ConfirmCard {...card} />
    </Modal>
  )
}

/** The dialog without its Modal, for a screen that is already a Modal (one at a time, #293). Its host handles Back. */
export function ConfirmCard({
  title,
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  destructive = false,
  busy = false,
  onConfirm,
  onCancel,
  alt,
}: Omit<ConfirmDialogProps, 'visible'>) {
  const tone = destructive ? 'danger' : 'primary'
  // The card rises 8 dp as it fades in (180 ms) over the Modal's own scrim
  // fade; reduce motion: fade only. Keys are live from the first frame.
  const reduceMotion = useReducedMotion()
  const shown = useSharedValue(0)
  useEffect(() => {
    shown.value = withTiming(1, { duration: 180, easing: Easing.out(Easing.cubic) })
  }, [shown])
  const rise = useAnimatedStyle(() => ({
    opacity: shown.value,
    transform: [{ translateY: reduceMotion ? 0 : (1 - shown.value) * 8 }],
  }))
  const confirmKey = (
    <Key
      accessibilityLabel={confirmLabel}
      tone={tone}
      onPress={onConfirm}
      disabled={busy}
      style={alt ? undefined : { flex: 1 }}
      faceStyle={{ minHeight: 48, paddingHorizontal: 8 }}
    >
      <KeyText tone={tone} bold size={15} disabled={busy}>
        {busy ? 'Working…' : confirmLabel}
      </KeyText>
    </Key>
  )
  return (
    <View style={{ flex: 1, backgroundColor: P.scrim, justifyContent: 'center', paddingHorizontal: 24 }}>
      <Pressable
        accessibilityLabel="Dismiss"
        onPress={busy ? undefined : onCancel}
        style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
      />
      <Animated.View style={[{ alignSelf: 'center', width: '100%', maxWidth: 420 }, rise]}>
      <HardShadow dx={3} dy={3} style={{ alignSelf: 'center', width: '100%', maxWidth: 420 }}>
        <PaperSurface
          fill={P.raised}
          style={{ borderWidth: 1, borderColor: P.ink, borderRadius: R, paddingTop: 22, paddingHorizontal: 22, paddingBottom: 25 }}
        >
          <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serif, { color: P.ink, fontSize: 24, lineHeight: 29 }]}>{title}</Text>
          {message ? (
            <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.ink, fontSize: 15, lineHeight: 21, marginTop: 8 }]}>{message}</Text>
          ) : null}
          {alt && <View style={{ marginTop: 22 }}>{confirmKey}</View>}
          <View style={{ flexDirection: 'row', gap: GAP, marginTop: alt ? GAP : 22 }}>
            <Key
              accessibilityLabel={cancelLabel}
              onPress={onCancel}
              disabled={busy}
              style={{ flex: 1 }}
              faceStyle={{ minHeight: 48, paddingHorizontal: 8 }}
            >
              <KeyText size={15} disabled={busy}>
                {cancelLabel}
              </KeyText>
            </Key>
            {alt ? (
              <Key accessibilityLabel={alt.label} onPress={alt.onPress} disabled={busy} style={{ flex: 1 }} faceStyle={{ minHeight: 48, paddingHorizontal: 8 }}>
                <KeyText size={15} disabled={busy}>
                  {alt.label}
                </KeyText>
              </Key>
            ) : (
              confirmKey
            )}
          </View>
        </PaperSurface>
      </HardShadow>
      </Animated.View>
    </View>
  )
}
