import { useState } from 'react'
import { Modal, Pressable, Text, View } from 'react-native'
import { useRouter } from 'expo-router'
import { getHelpTopic, type HelpTopicId } from '@oga/core'
import { TYPE } from '../../lib/typography'
import { HardShadow, Key, KeyText, PaperSurface } from '../paper/Paper'
import { FONT_CAP, P, R } from '../paper/tokens'

// Pull-only contextual help. A "?" key opens a centered fade Modal with the
// topic body + optional Learn link. Never auto-opens; dismiss via backdrop or
// Close. topicId is the HelpTopicId union (compile-checked, not a bare string).
// `from` names the screen, so the article's back returns to it.
export function HelpButton({ topicId, from }: { topicId: HelpTopicId; from: 'insights' }) {
  const [open, setOpen] = useState(false)
  const router = useRouter()
  const topic = getHelpTopic(topicId)
  if (!topic) return null

  return (
    <>
      {/* A 28 dp paper key on its ledge, so it reads as pressable, not as an
          empty field (#1641); the slop takes the target to 44. */}
      <Key
        accessibilityLabel={`Help: ${topic.title}`}
        onPress={() => setOpen(true)}
        hitSlop={8}
        faceStyle={{ width: 28, height: 28 }}
      >
        <KeyText size={15} bold>?</KeyText>
      </Key>

      <Modal transparent animationType="fade" visible={open} onRequestClose={() => setOpen(false)}>
        <Pressable
          onPress={() => setOpen(false)}
          style={{ flex: 1, backgroundColor: P.scrim, justifyContent: 'center', padding: 24 }}
        >
          <Pressable onPress={(e) => e.stopPropagation()}>
            <HardShadow>
              <PaperSurface
                fill={P.raised}
                style={{ borderWidth: 1, borderColor: P.ink, borderRadius: R, padding: 22, overflow: 'hidden' }}
              >
                <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serif, { fontSize: 20, lineHeight: 26, color: P.ink, marginBottom: 10 }]}>
                  {topic.title}
                </Text>
                <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { fontSize: 14, lineHeight: 21, color: P.ink }]}>
                  {topic.body}
                </Text>
                {/* Wraps at a large font on a narrow phone rather than pushing a key off the card. */}
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 10, marginTop: 20 }}>
                  {topic.articleId && (
                    <Key
                      accessibilityLabel={`Read more: ${topic.title}`}
                      onPress={() => {
                        setOpen(false)
                        router.push({
                          pathname: '/(app)/learn/[article]',
                          params: { article: topic.articleId!, from },
                        })
                      }}
                      faceStyle={{ minHeight: 42, paddingHorizontal: 14 }}
                    >
                      <KeyText size={14} bold style={{ color: P.forest }}>Learn more →</KeyText>
                    </Key>
                  )}
                  <Key accessibilityLabel="Close" onPress={() => setOpen(false)} faceStyle={{ minHeight: 42, paddingHorizontal: 16 }}>
                    <KeyText size={14}>Close</KeyText>
                  </Key>
                </View>
              </PaperSurface>
            </HardShadow>
          </Pressable>
        </Pressable>
      </Modal>
    </>
  )
}
