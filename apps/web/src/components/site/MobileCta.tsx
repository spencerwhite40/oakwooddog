'use client'

import { useEffect, useState } from 'react'
import { usePathname } from 'next/navigation'
import { buttonClasses, cx } from '@opc/ui'

/**
 * Phones only: the meet-and-greet button stays in reach while a guest reads. It slides in once the
 * guest has scrolled past the first screen (where the page's own button already sits) and stays
 * hidden on the form itself.
 */
export function MobileCta({ show }: { show: boolean }) {
  const path = usePathname()
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    const onScroll = () => setVisible(window.scrollY > window.innerHeight * 0.8)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])
  // Hidden on the form itself, and on the walker page, where the reader is not booking care.
  if (!show || path === '/meet' || path === '/work-with-us') return null
  return (
    <>
      {/* Room for the bar, in the footer navy so the page ends cleanly. */}
      <div aria-hidden="true" className="h-2xl bg-inverse md:hidden" />
      <div
        className={cx(
          'fixed inset-x-0 bottom-0 z-30 border-t border-accent bg-inverse px-md py-sm transition-transform duration-300 motion-reduce:transition-none md:hidden',
          visible ? 'translate-y-0' : 'translate-y-full',
        )}
        aria-hidden={!visible}
      >
        <a href="/meet" className={cx(buttonClasses('secondary', 'md', true))} data-cta="mobile-bar" tabIndex={visible ? 0 : -1}>
          Request your introduction
        </a>
      </div>
    </>
  )
}
