/** The name under which "Use my location" keeps the place. The database knows it too. */
export const HERE = 'Where I am now'

/** The button that pins the spot the phone is at, in the words of the place being saved. */
export const imThere = (kind: string) =>
  kind === 'Home'
    ? 'I am at home now, use this location'
    : kind === 'Office'
      ? 'I am in the office now, use this location'
      : 'I am there now, use this location'
