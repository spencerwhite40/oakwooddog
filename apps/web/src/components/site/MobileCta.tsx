'use client'

import { usePathname } from 'next/navigation'
import { buttonClasses, cx } from '@opc/ui'

/** Phones only: the meet-and-greet button stays in reach while a guest reads. Hidden on the form itself. */
export function MobileCta({ show }: { show: boolean }) {
  const path = usePathname()
  if (!show || path === '/meet') return null
  return (
    <>
      <div aria-hidden="true" className="h-2xl md:hidden" />
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-accent bg-inverse px-md py-sm md:hidden">
        <a href="/meet" className={cx(buttonClasses('secondary', 'md', true))} data-cta="mobile-bar">
          Book your free meet and greet
        </a>
      </div>
    </>
  )
}
