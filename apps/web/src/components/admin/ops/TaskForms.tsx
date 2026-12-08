'use client'

import { useState, useTransition } from 'react'
import { Button, Card, Select, TextArea, TextField, useToast } from '@opc/ui'
import { createTask, updateTask } from '@/server/adminTaskActions'
import { DateTimeLocal } from './DateTimeLocal'

type Admin = { id: string; name: string }

/** D-11 manual task: title, note, due time and who owns it. */
export function NewTaskForm({ admins }: { admins: Admin[] }) {
  const [v, setV] = useState({ title: '', note: '', due: '', assignee: '' })
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [pending, start] = useTransition()
  const toast = useToast()
  return (
    <Card as="section" aria-labelledby="new-task" className="flex flex-col gap-md">
      <h2 id="new-task" className="text-heading">
        Add a task
      </h2>
      <form
        className="flex flex-col gap-md"
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          start(async () => {
            const r = await createTask(v)
            if (r.ok) {
              setV({ title: '', note: '', due: '', assignee: '' })
              setErrors({})
              toast.show('Task added', 'success')
            } else setErrors(r.fields ?? { form: r.message })
          })
        }}
      >
        <TextField
          id="task-title"
          label="Title"
          value={v.title}
          onChange={(e) => setV({ ...v, title: e.target.value })}
          error={errors.title}
        />
        <TextArea
          id="task-note"
          label="Note"
          rows={3}
          value={v.note}
          onChange={(e) => setV({ ...v, note: e.target.value })}
          error={errors.note}
        />
        <div className="grid grid-cols-1 gap-md md:grid-cols-2">
          <DateTimeLocal
            id="task-due"
            label="Due (Oakwood time)"
            help="Blank is due now."
            value={v.due}
            onChange={(x) => setV({ ...v, due: x })}
            error={errors.due}
          />
          {/* With one admin there is nobody else to hand a task to, so the picker would only add a step. */}
          {admins.length > 1 ? (
            <Select
              id="task-assignee"
              label="Assign to"
              value={v.assignee}
              onChange={(e) => setV({ ...v, assignee: e.target.value })}
              error={errors.assignee}
              options={[
                { value: '', label: 'Nobody yet' },
                ...admins.map((a) => ({ value: a.id, label: a.name })),
              ]}
            />
          ) : null}
        </div>
        {errors.form ? <p className="text-small text-danger">{errors.form}</p> : null}
        <div>
          <Button type="submit" loading={pending}>
            Add task
          </Button>
        </div>
      </form>
    </Card>
  )
}

/** Complete, dismiss, snooze, assign or reopen one task. */
export function TaskActions({
  taskId,
  status,
  assignedTo,
  admins,
}: {
  taskId: string
  status: 'open' | 'done' | 'dismissed'
  assignedTo: string | null
  admins: Admin[]
}) {
  const [note, setNote] = useState('')
  const [snooze, setSnooze] = useState('4h')
  const [until, setUntil] = useState('')
  const [assignee, setAssignee] = useState(assignedTo ?? '')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [pending, start] = useTransition()
  const toast = useToast()
  const run = (input: Parameters<typeof updateTask>[0], done: string) =>
    start(async () => {
      const r = await updateTask(input)
      if (r.ok) {
        setErrors({})
        toast.show(done, 'success')
      } else setErrors(r.fields ?? { form: r.message })
    })

  if (status !== 'open') {
    return (
      <div className="flex flex-col gap-sm">
        <p className="text-small text-secondary">
          This task is {status === 'done' ? 'done' : 'dismissed'}.
        </p>
        <div>
          <Button
            variant="secondary"
            loading={pending}
            onClick={() => run({ taskId, action: 'reopen' }, 'Task reopened')}
          >
            Reopen
          </Button>
        </div>
        {errors.form ? <p className="text-small text-danger">{errors.form}</p> : null}
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-lg">
      <section aria-labelledby="close-task" className="flex flex-col gap-sm">
        <h2 id="close-task" className="font-sans text-label uppercase text-secondary">
          Close it
        </h2>
        <TextArea
          id="task-close-note"
          label="What was done"
          help="Optional. Kept in the history."
          rows={2}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          error={errors.note}
        />
        <div className="flex flex-wrap gap-sm">
          <Button
            loading={pending}
            onClick={() => run({ taskId, action: 'complete', note }, 'Task done')}
          >
            Mark done
          </Button>
          <Button
            variant="ghost"
            loading={pending}
            onClick={() => run({ taskId, action: 'dismiss', note }, 'Task dismissed')}
          >
            Dismiss
          </Button>
        </div>
      </section>
      <section aria-labelledby="snooze-task" className="flex flex-col gap-sm">
        <h2 id="snooze-task" className="font-sans text-label uppercase text-secondary">
          Snooze
        </h2>
        <Select
          id="task-snooze"
          label="Bring it back"
          value={snooze}
          onChange={(e) => setSnooze(e.target.value)}
          options={[
            { value: '1h', label: 'In 1 hour' },
            { value: '4h', label: 'In 4 hours' },
            { value: '24h', label: 'Tomorrow' },
            { value: '72h', label: 'In 3 days' },
            { value: 'pick', label: 'Pick a time' },
          ]}
        />
        {snooze === 'pick' ? (
          <DateTimeLocal
            id="task-until"
            label="Back at (Oakwood time)"
            value={until}
            onChange={setUntil}
            error={errors.until}
          />
        ) : errors.until ? (
          <p className="text-small text-danger">{errors.until}</p>
        ) : null}
        <div>
          <Button
            variant="secondary"
            loading={pending}
            onClick={() =>
              run(
                { taskId, action: 'snooze', until: snooze === 'pick' ? until : snooze },
                'Task snoozed',
              )
            }
          >
            Snooze
          </Button>
        </div>
      </section>
      {admins.length > 1 ? (
        <section aria-labelledby="assign-task" className="flex flex-col gap-sm">
          <h2 id="assign-task" className="font-sans text-label uppercase text-secondary">
            Assigned to
          </h2>
          <Select
            id="task-assign"
            label="Assign to"
            value={assignee}
            onChange={(e) => setAssignee(e.target.value)}
            error={errors.assignee}
            options={[
              { value: '', label: 'Nobody' },
              ...admins.map((a) => ({ value: a.id, label: a.name })),
            ]}
          />
          <div>
            <Button
              variant="secondary"
              loading={pending}
              onClick={() => run({ taskId, action: 'assign', assignee }, 'Task assigned')}
            >
              Save
            </Button>
          </div>
        </section>
      ) : null}
      {errors.form ? <p className="text-small text-danger">{errors.form}</p> : null}
    </div>
  )
}
