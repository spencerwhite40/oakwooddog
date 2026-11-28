import { useRef, useState } from 'react'
import { Image, StyleSheet, View } from 'react-native'
import { router } from 'expo-router'
import { CameraView, useCameraPermissions } from 'expo-camera'
import { aspectRatios } from '@opc/design-tokens/native'
import type { PhotoSource } from '@/lib/api'
import { compressPhoto } from '@/native/photo'
import { Banner, Body, Button, Stack } from './kit'
import { colors, round, space } from './theme'

/**
 * A photo for the halfway update, the drop-off or a problem report. Camera only, no gallery, so the photo
 * is from this walk. Demo mode uses a sample photo, since there may be no camera (an App Review device).
 */
export function PhotoTaker({ value, onChange, demo, label }: { value: PhotoSource | null; onChange: (p: PhotoSource | null) => void; demo: boolean; label: string }) {
  const [perm, ask] = useCameraPermissions()
  const cam = useRef<CameraView>(null)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)

  if (demo) {
    return value ? (
      <Stack gap={space.sm}>
        <Body>Sample photo added.</Body>
        <Button kind="secondary" label="Remove photo" onPress={() => onChange(null)} />
      </Stack>
    ) : (
      <Button kind="secondary" label={`${label} (sample)`} onPress={() => onChange({ uri: 'demo://photo.jpg' })} />
    )
  }

  if (value) {
    return (
      <Stack gap={space.sm}>
        <Image source={{ uri: value.uri }} style={s.preview} accessibilityLabel="The photo you took" />
        <Button kind="secondary" label="Retake photo" onPress={() => onChange(null)} />
      </Stack>
    )
  }

  if (!perm?.granted) {
    return (
      <Stack gap={space.sm}>
        <Banner tone="info">Photos need the camera. We only use it when you take a walk photo.</Banner>
        {perm?.canAskAgain === false ? (
          <Button kind="secondary" label="Why we need the camera" onPress={() => router.push('/permissions/camera')} />
        ) : (
          <Button label="Allow camera" onPress={() => void ask()} />
        )}
      </Stack>
    )
  }

  if (!open) return <Button kind="secondary" label={label} onPress={() => setOpen(true)} />

  return (
    <Stack gap={space.sm}>
      <View style={s.camWrap}>
        <CameraView ref={cam} style={s.cam} facing="back" accessibilityLabel="Camera view" />
      </View>
      <Button
        label="Take photo"
        busy={busy}
        onPress={async () => {
          setBusy(true)
          try {
            const p = await cam.current?.takePictureAsync({ quality: 0.8, exif: false })
            if (p) onChange(await compressPhoto(p.uri, p.width, p.height))
            setOpen(false)
          } finally {
            setBusy(false)
          }
        }}
      />
      <Button kind="quiet" label="Cancel" onPress={() => setOpen(false)} />
    </Stack>
  )
}

const s = StyleSheet.create({
  camWrap: { overflow: 'hidden', backgroundColor: colors.bgInverse, ...round.card },
  cam: { width: '100%', aspectRatio: 1 / aspectRatios.photo },
  preview: { width: '100%', aspectRatio: aspectRatios.photo, ...round.card },
})
