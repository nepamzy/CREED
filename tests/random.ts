import { randomInt } from 'node:crypto'

/** A random name of letters only. A row of digits could be taken for a phone number or a code by the thing that is tested. */
export const letters = (n: number) =>
  Array.from({ length: n }, () => 'bcdfghjklmnpqrstvwxz'[randomInt(20)]).join('')
