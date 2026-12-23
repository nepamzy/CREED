'use client'
import { useState, useSyncExternalStore } from 'react'

const nothing = () => () => undefined

/**
 * True for a part of the page that appeared after something was tapped, false for one that was there when the page opened. Only the
 * first may scroll itself into view. The page is seen a second or two before it is awake, and by then a finger may be on a button.
 */
export function useCameLater() {
  const awake = useSyncExternalStore(
    nothing,
    () => true,
    () => false,
  )
  return useState(awake)[0]
}
