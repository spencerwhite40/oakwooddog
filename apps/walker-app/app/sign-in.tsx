import { useState } from 'react'
import { Linking } from 'react-native'
import { router } from 'expo-router'
import { signInBody } from '@opc/core'
import { baseUrl, useApp } from '@/state/app'
import { Banner, Body, Button, Field, Screen, Small, Stack, Title } from '@/ui/kit'

/** W-01 sign in. Walkers use the account they applied with on the website. */
export default function SignIn() {
  const { signIn } = useApp()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [errors, setErrors] = useState<{ email?: string; password?: string }>({})
  const [message, setMessage] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit() {
    const p = signInBody.safeParse({ email, password })
    if (!p.success) {
      const e: { email?: string; password?: string } = {}
      for (const i of p.error.issues) {
        if (i.path[0] === 'email') e.email = 'Enter the email you applied with.'
        if (i.path[0] === 'password') e.password = 'Enter your password.'
      }
      setErrors(e)
      return
    }
    setErrors({})
    setBusy(true)
    const r = await signIn(p.data.email, p.data.password)
    setBusy(false)
    if (!r.ok) setMessage(r.message)
    else router.replace('/')
  }

  return (
    <Screen>
      <Stack>
        <Title>Oakwood Pet Care Walkers</Title>
        <Body muted>Sign in with the email and password you used to apply.</Body>
        {message ? <Banner tone="danger">{message}</Banner> : null}
        <Field label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" autoComplete="email" keyboardType="email-address" textContentType="username" error={errors.email} />
        <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="password" textContentType="password" error={errors.password} onSubmitEditing={submit} />
        <Button big label="Sign in" busy={busy} onPress={submit} />
        <Button kind="quiet" label="Forgot your password?" onPress={() => void Linking.openURL(`${baseUrl()}/forgot`)} hint="Opens the website to set a new one" />
        <Small>New here? Apply on the Oakwood Pet Care website first. We review every walker before the first walk.</Small>
        <Button kind="secondary" label="Look around in demo mode" onPress={() => router.push('/demo')} hint="Sample walks only. No real money." />
        <Small>{`Signs in to ${baseUrl().replace(/^https?:\/\//, '')}`}</Small>
      </Stack>
    </Screen>
  )
}
