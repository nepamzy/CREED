'use client'
import { startTransition, useActionState, useEffect, useRef, type FormEvent } from 'react'
import { useCodeAgain } from './code-again'

type Answer = { ok?: boolean; field?: string; again?: 'code' }

let waiting = 0
/**
 * Whether a form of this page still waits for its answer. That answer may change the page or open Paystack, so whatever reads the page
 * again by itself leaves it alone until then: Next would ask for Paystack's address as if it were a page of ours.
 */
export const formWaits = () => waiting > 0

/** Puts the reader on the box named `field`, or on the first choice of a group marked with `data-field`. */
export function focusField(form: HTMLFormElement | null, field: string) {
  const named = form?.elements.namedItem(field)
  const box = named instanceof RadioNodeList ? named[0] : named
  const usable = box instanceof HTMLElement && box.getAttribute('type') !== 'hidden'
  const el = usable
    ? box
    : form?.querySelector<HTMLElement>(`[data-field="${field}"] :is(input, select, button)`)
  el?.focus()
}

/**
 * A form bound to a server action that keeps what was typed when something is wrong, and puts the reader on the box to correct.
 * React empties a form after every action, so the form is sent by hand; without scripts it still works as an ordinary form.
 */
export function useForm<S extends Answer>(
  action: (prev: S, fd: FormData) => Promise<S>,
  start: S,
  /** Empty the boxes once it worked, for a form that is used again and again. */
  { clear = false }: { clear?: boolean } = {},
) {
  const [state, run, pending] = useActionState<S, FormData>(
    action as (prev: Awaited<S>, fd: FormData) => Promise<S>,
    start as Awaited<S>,
  )
  useEffect(() => {
    if (!pending) return
    waiting += 1
    return () => {
      waiting -= 1
    }
  }, [pending])
  const ref = useRef<HTMLFormElement>(null)
  useEffect(() => {
    const form = ref.current
    if (!form) return
    if (state.ok && clear) form.reset()
    if (!state.ok && state.field) focusField(form, state.field)
  }, [state, clear])
  const sent = useRef<FormData | null>(null)
  const send = (fd: FormData) => {
    sent.current = fd
    startTransition(() => run(fd))
  }
  useCodeAgain(state, () => sent.current && send(sent.current))
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    send(new FormData(e.currentTarget, (e.nativeEvent as SubmitEvent).submitter))
  }
  return { state, pending, form: { ref, action: run, onSubmit } }
}
