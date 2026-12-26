import { z } from 'zod'

/** A customer's bank asks for the money back ("dispute" or "chargeback"). */
export type Dispute = {
  id: string
  reference: string
  amountKobo: number
  status: string
  /** Set once it is over: `declined` means Creed kept the money. */
  resolution: string | null
  answerBy: string | null
}

const id = z.union([z.string().min(1).max(60), z.number()]).transform(String)
const word = z.string().max(100).nullish()
const amount = z.number().int().nonnegative().nullish()
const event = z.object({
  event: z.enum(['charge.dispute.create', 'charge.dispute.remind', 'charge.dispute.resolve']),
  data: z
    .object({
      id,
      status: word,
      resolution: word,
      refund_amount: amount,
      dueAt: word,
      due_at: word,
      transaction_reference: word,
      transaction: z.object({ reference: word, amount }).loose().nullish(),
    })
    .loose(),
})

/** Reads a `charge.dispute.*` message. `null`: something else, or nothing in it to work with. */
export function readDispute(body: unknown): Dispute | null {
  const p = event.safeParse(body)
  if (!p.success) return null
  const d = p.data.data
  const reference = d.transaction?.reference || d.transaction_reference
  if (!reference) return null
  const waits = /awaiting|pending/.test(d.status ?? '')
  const over = !waits && (p.data.event === 'charge.dispute.resolve' || d.status === 'resolved')
  const due = d.dueAt ?? d.due_at
  return {
    id: d.id,
    reference,
    amountKobo: d.refund_amount || d.transaction?.amount || 0,
    status: d.status || (over ? 'resolved' : 'open'),
    resolution: over ? d.resolution || 'unknown' : null,
    answerBy: due && !Number.isNaN(Date.parse(due)) ? new Date(due).toISOString() : null,
  }
}

/** Every payment Creed starts has a number that begins like this. Another app may share the Paystack account; its payments are not ours. */
export const isOurs = (reference: string) => /^CR[A-Z]-/.test(reference)
