"use client"

import * as React from "react"
import { toast } from "sonner"

/**
 * A button that can't be used right now but says why: it looks disabled
 * (aria-disabled), shows the reason on hover, and a click or Enter shows it as
 * a toast instead of acting. A real `disabled` button can do neither.
 * Rendered by <Button disabledReason="…">; the caller's onClick never runs.
 */
export function ReasonButton({ reason, ...props }: React.ComponentProps<"button"> & { reason: string }) {
  return (
    <button
      {...props}
      aria-disabled
      title={reason}
      onClick={(e) => {
        e.preventDefault() // also stops a submit button from submitting
        toast.info(reason)
      }}
    />
  )
}
