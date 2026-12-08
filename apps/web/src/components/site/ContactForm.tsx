'use client'

import { Button, Select, TextArea, TextField } from '@opc/ui'
import { CONTACT_TOPICS } from '@/content/contact'
import { contactAction } from '@/server/actions'
import { FormProblem, FormResult, Honeypot, usePublicForm } from './FormKit'

/** M-11: contact form. Creates a support ticket. Signed-in people get their name and email filled in. */
export function ContactForm({ name = '', email = '' }: { name?: string; email?: string }) {
  const f = usePublicForm(contactAction)
  if (f.state.status === 'done') return <FormResult state={f.state} />
  return (
    <form ref={f.formRef} action={f.formAction} onSubmit={f.onSubmit} onInput={f.onInput} onChange={f.onInput} noValidate className="flex flex-col gap-md" aria-label="Contact us">
      <FormProblem state={f.state} />
      <div className="grid gap-md md:grid-cols-2">
        <TextField label="Your name" name="name" autoComplete="name" required defaultValue={f.value('name', name)} error={f.error('name')} />
        <TextField label="Email" name="email" type="email" autoComplete="email" required defaultValue={f.value('email', email)} error={f.error('email')} />
      </div>
      <Select
        label="Topic"
        name="topic"
        required
        placeholder="Choose a topic"
        defaultValue={f.value('topic')}
        error={f.error('topic')}
        options={CONTACT_TOPICS.map((t) => ({ value: t.value, label: t.label }))}
      />
      <TextArea label="Message" name="message" required rows={6} defaultValue={f.value('message')} error={f.error('message')} />
      <Honeypot />
      <div>
        <Button type="submit" variant="primary" loading={f.pending}>
          Send message
        </Button>
      </div>
    </form>
  )
}
