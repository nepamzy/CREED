/** The words for reports and returns. The database keeps short codes; people only ever read these. */
export const CASE_TYPES: [string, string][] = [
  ['missing_item', 'Something is missing'],
  ['wrong_item', 'I got the wrong item'],
  ['damaged', 'Something is damaged'],
  ['not_received', 'My order never came'],
  ['quality', 'It is not as described'],
  ['delivery_problem', 'A problem with the delivery'],
  ['other', 'Something else'],
]
const TYPE = Object.fromEntries(CASE_TYPES)
const STATUS: Record<string, string> = {
  open: 'Sent',
  under_review: 'Being checked',
  decided: 'Answered',
  closed: 'Closed',
}
const DECISION: Record<string, string> = {
  full_refund: 'All of the money goes back',
  partial_refund: 'Part of the money goes back',
  replacement: 'The shop replaces it',
  return: 'Send it back to the shop',
  reject: 'We do not agree with the report',
  no_action: 'Nothing more is needed',
}
const RETURN: Record<string, string> = {
  requested: 'Waiting for an answer',
  approved: 'Yes, you can take it back',
  rejected: 'Not agreed',
  received_by_vendor: 'The shop has it',
  closed: 'Closed',
}
const plain = (code: string) => {
  const s = code.replaceAll('_', ' ').toLowerCase()
  return s.charAt(0).toUpperCase() + s.slice(1)
}
export const caseType = (c: string) => TYPE[c] ?? plain(c)
export const caseStatus = (c: string) => STATUS[c] ?? plain(c)
export const caseDecision = (c: string) => DECISION[c] ?? plain(c)
export const returnStatus = (c: string) => RETURN[c] ?? plain(c)
export const caseStep = (c: string) => plain(c)
export const caseTone = (c: string) =>
  c === 'closed' ? 'neutral' : c === 'decided' ? 'success' : ('info' as const)
