'use client'

import { Button } from '@opc/ui'

/** M-15: prints the rate sheet. The browser's print dialog also saves it as a PDF. */
export function PrintButton() {
  return (
    <Button variant="primary" className="no-print" onClick={() => window.print()}>
      Print
    </Button>
  )
}
