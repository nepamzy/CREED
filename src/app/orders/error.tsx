'use client'
import { ErrorState } from '@/components/ui/states'

/** Shown inside this part of the app, so that the menu stays. */
export default function PartError({ reset }: { error: Error; reset: () => void }) {
  return <ErrorState onRetry={reset} />
}
