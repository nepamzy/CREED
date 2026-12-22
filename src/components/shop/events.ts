/** Tells the bag in the header how many pieces are in the cart now, without loading the page again. */
export const CART_EVENT = 'creed:cart'
export const announceCart = (count: number) =>
  window.dispatchEvent(new CustomEvent<number>(CART_EVENT, { detail: count }))
