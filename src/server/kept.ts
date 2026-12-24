import 'server-only'
import { unstable_cache, updateTag } from 'next/cache'

/** On a developer's machine and in the tests an answer is old after a second, so that a change shows at once. */
const local = () => process.env.APP_ENV === 'local'
const seconds = (n: number) => (local() ? 1 : n)

type Held = { until: number; tags: string[]; answer: Promise<unknown> }
/** Kept answers outlive a new version of Creed. Count up when their shape changes, so that no page meets an answer it cannot read. */
const SHAPE = '2'

/** The answers this server gave in the last few seconds. The oldest go first when there are too many. */
const held = new Map<string, Held>()
const MOST = 800

/**
 * Keeps an answer for everybody. After `fresh` seconds the next visitor still gets the old answer while a new one is fetched. In a quiet
 * hour that old answer could be yesterday's prices, so nothing is handed out that is older than `longest` seconds.
 *
 * In front of that, each server remembers for a few seconds what it has just answered. A thousand visitors who ask the same thing in the
 * same moment then cost one question.
 */
export function kept<A extends unknown[], T>(
  name: string,
  { fresh, longest, tags }: { fresh: number; longest: number; tags: (args: A) => string[] },
  read: (...args: A) => Promise<T>,
) {
  return (...args: A): Promise<T> => {
    const now = Date.now()
    const drawer = Math.floor(now / (seconds(longest) * 1000))
    const key = JSON.stringify([name, drawer, args])
    const same = held.get(key)
    if (same && same.until > now) return same.answer as Promise<T>
    const under = tags(args)
    const answer = unstable_cache((_drawer: number, ...a: A) => read(...a), [name, SHAPE], {
      tags: under,
      revalidate: seconds(fresh),
    })(drawer, ...args)
    held.delete(key)
    held.set(key, {
      until: now + Math.min(10, seconds(fresh) / 3) * 1000,
      tags: under,
      answer,
    })
    if (held.size > MOST) held.delete(held.keys().next().value!)
    // a failure is not remembered: the next visitor asks again
    answer.catch(() => {
      if (held.get(key)?.answer === answer) held.delete(key)
    })
    return answer
  }
}

/** After a change: throws away everything kept under these tags, so that the person who made the change sees it at once. */
export function forget(...tags: string[]) {
  for (const [key, h] of held) if (h.tags.some((t) => tags.includes(t))) held.delete(key)
  for (const tag of tags) updateTag(tag)
}

const last = new Map<string, number>()
/**
 * The same for the lists of the whole town, but at most every twenty seconds. With hundreds of shops somebody changes something every few
 * seconds, and lists that are thrown away all the time are not worth keeping. In between, a change shows as soon as the list is old.
 */
export function forgetNowAndThen(tag: string) {
  const now = Date.now()
  if (!local() && now - (last.get(tag) ?? 0) < 20_000) return
  last.set(tag, now)
  forget(tag)
}
