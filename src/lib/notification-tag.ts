/**
 * The colour tag on a notification: blue for orders, green for money, red for trouble, purple for offers, orange for the rest.
 * A phone paints pop-up text itself, so on the pop-up the colour is a coloured dot at the start of the heading.
 */
export type Tag = 'order' | 'money' | 'problem' | 'offer' | 'other'

export const TAGS: Record<Tag, { dot: string; word: string }> = {
  order: { dot: '🔵', word: 'Order' },
  money: { dot: '🟢', word: 'Payment' },
  problem: { dot: '🔴', word: 'Problem' },
  offer: { dot: '🟣', word: 'Offer' },
  other: { dot: '🟠', word: 'Update' },
}

const TROUBLE =
  /cancel|could not|cannot|did not go through|problem|wrong|looking into|report|locked|guessing|may know|password|no longer work|return|bringing something back|has it back|bring it back|bank account/i
const MONEY = /paid|payment|money|credit|refund|you earned|we put /i
const PEOPLE = /team|join|rated|work with|rider application|creed rider|sponsored/i

export function tagFor(kind: string, title: string): Tag {
  if (kind === 'case' || kind === 'return' || kind === 'safety' || TROUBLE.test(title))
    return 'problem'
  if (kind === 'refund' || MONEY.test(title)) return 'money'
  if (kind === 'offer') return 'offer'
  if (kind === 'review' || kind === 'admin' || PEOPLE.test(title)) return 'other'
  return 'order'
}
