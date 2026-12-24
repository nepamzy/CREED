'use client'
import NextForm from 'next/form'
import NextLink, { useLinkStatus } from 'next/link'
import { useEffect, type ComponentProps } from 'react'

/**
 * Every link inside Creed. Left alone, Next asks the server for a preview of each page the links on the screen lead to, about twenty
 * questions for one page somebody looks at. Every page here is made fresh for its visitor, so such a preview has nothing to show. A page is
 * asked for when somebody taps, and a line at the top of the screen (`data-going` in globals.css) says that it is on its way.
 */
export default function Link({ children, ...rest }: ComponentProps<typeof NextLink>) {
  return (
    <NextLink prefetch={false} {...rest}>
      {children}
      <OnItsWay />
    </NextLink>
  )
}

/** A search or filter box that leads to a page. Like a link it asks for nothing before somebody sends it. */
export function Form(props: Omit<ComponentProps<typeof NextForm>, 'action'> & { action: string }) {
  return <NextForm prefetch={false} {...props} />
}

function OnItsWay() {
  const { pending } = useLinkStatus()
  useEffect(() => {
    if (!pending) return
    const page = document.documentElement
    // a page that is there at once needs no line
    const wait = setTimeout(() => page.setAttribute('data-going', ''), 100)
    return () => {
      clearTimeout(wait)
      page.removeAttribute('data-going')
    }
  }, [pending])
  return null
}
