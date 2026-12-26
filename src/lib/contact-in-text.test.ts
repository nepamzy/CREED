import { describe, expect, it } from 'vitest'
import { contactIn, soundsLikeCreed } from './contact-in-text'
import samples from '../../tests/words.json'

describe('texts that send people away from Creed', () => {
  it.each(samples.away)('finds it: %s', (t) => expect(contactIn(t)).toBe(true))
  it.each(samples.fine)('lets it through: %s', (t) => expect(contactIn(t)).toBe(false))
})

describe('names that pretend to be Creed', () => {
  it.each(samples.creed)('refuses %s', (t) => expect(soundsLikeCreed(t)).toBe(true))
  it.each(samples.shops)('allows %s', (t) => expect(soundsLikeCreed(t)).toBe(false))
})
