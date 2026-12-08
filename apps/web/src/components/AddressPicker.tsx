'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { MapPin } from 'lucide-react'
import { Icon, TextField, cx } from '@opc/ui'
import { suggestAddresses, type AddressSuggestion } from '@/server/areaCheck'

/**
 * A street-address box that suggests real City of Oakwood homes as you type (a WAI-ARIA combobox). Typing
 * stays free, so the browser's own autofill still works; the server checks the address either way.
 */
export function AddressPicker({
  label = 'Street address',
  name,
  value,
  onChange,
  onPick,
  error,
  help,
  required,
  className,
}: {
  label?: string
  name?: string
  value: string
  onChange: (v: string) => void
  onPick?: (a: AddressSuggestion) => void
  error?: string
  help?: string
  required?: boolean
  className?: string
}) {
  const [items, setItems] = useState<AddressSuggestion[]>([])
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  // A value already there when the form opens (a saved address) counts as picked, so the list only opens once someone types.
  const [picked, setPicked] = useState<string | null>(value || null)
  const list = useId()
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (picked === value || value.trim().length < 2) {
      setItems([])
      return
    }
    let live = true
    const t = setTimeout(() => {
      suggestAddresses(value).then((r) => {
        if (!live) return
        // Nothing to offer when the only match is exactly what is already typed.
        if (r.length === 1 && (r[0]!.line === value || r[0]!.label === value)) r = []
        setItems(r)
        setActive(-1)
        setOpen(true)
      })
    }, 120)
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [value, picked])

  useEffect(() => {
    const close = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [])

  function pick(a: AddressSuggestion) {
    const text = onPick ? a.line : a.label
    setPicked(text)
    onChange(text)
    onPick?.(a)
    setOpen(false)
    setItems([])
  }

  const showing = open && items.length > 0
  return (
    <div ref={box} className={cx('relative', className)}>
      <TextField
        label={label}
        name={name}
        value={value}
        required={required}
        error={error}
        help={help}
        autoComplete="address-line1"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={showing}
        aria-controls={list}
        aria-activedescendant={showing && active >= 0 ? `${list}-${active}` : undefined}
        onChange={(e) => {
          setPicked(null)
          onChange(e.target.value)
        }}
        onFocus={() => items.length && setOpen(true)}
        onKeyDown={(e) => {
          if (!showing) return
          if (e.key === 'ArrowDown') {
            e.preventDefault()
            setActive((i) => (i + 1) % items.length)
          } else if (e.key === 'ArrowUp') {
            e.preventDefault()
            setActive((i) => (i <= 0 ? items.length - 1 : i - 1))
          } else if (e.key === 'Enter' && active >= 0) {
            e.preventDefault()
            pick(items[active]!)
          } else if (e.key === 'Escape') {
            setOpen(false)
          }
        }}
      />
      {showing ? (
        <ul
          id={list}
          role="listbox"
          aria-label="Oakwood addresses"
          className="absolute inset-x-0 top-full z-30 mt-xs flex flex-col overflow-hidden rounded-card border border-default bg-surface py-xs shadow-float"
        >
          {items.map((a, i) => (
            <li
              key={a.id}
              id={`${list}-${i}`}
              role="option"
              aria-selected={i === active}
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => pick(a)}
              className={cx('flex min-h-tap cursor-pointer items-center gap-sm px-md text-body', i === active ? 'bg-accent-tint' : 'hover:bg-accent-tint')}
            >
              <Icon icon={MapPin} className="shrink-0 text-secondary" />
              <span>
                {a.label}
                <span className="text-small text-secondary"> · Oakwood {a.zip}</span>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
