import type { SVGProps } from 'react'

/** One consistent line-icon set (24px grid, 1.8 stroke). Decorative by default: put the meaning in nearby text or an aria-label. */
const PATHS = {
  home: 'm4 11 8-7 8 7v9h-5v-6H9v6H4z',
  users:
    'M16 19v-1.5a3.5 3.5 0 0 0-3.5-3.5h-5A3.5 3.5 0 0 0 4 17.5V19M10 11a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4M20 19v-1.2a3.2 3.2 0 0 0-2.4-3.1M15.5 4.8a3.2 3.2 0 0 1 0 6.1',
  store:
    'M4 9l1.5-5h13L20 9M4 9v10a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1V9M4 9a2.7 2.7 0 0 0 5.3 0 2.7 2.7 0 0 0 5.4 0A2.7 2.7 0 0 0 20 9M10 20v-5h4v5',
  bike: 'M2.8 16.5a3.2 3.2 0 1 0 6.4 0a3.2 3.2 0 1 0 -6.4 0M14.8 16.5a3.2 3.2 0 1 0 6.4 0a3.2 3.2 0 1 0 -6.4 0M9.2 16.5h4.3l2.5-6h-3M16 10.5l2 6M7 10h3.5l3 6.5',
  walk: 'M11.5 4.5a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0 -3 0M12.5 8.5l-1.5 6 3.5 2.5 1 4.5M11 14.5l-1 3-3 4M12.5 8.5l-4 1.5-1 3.5M12.8 9l2 3 3.2 1',
  car: 'M4 16.5v-4l2-5.5h12l2 5.5v4zM4 12.5h16M5.5 16.5v2.5M18.5 16.5v2.5M7.5 14.6h.01M16.5 14.6h.01',
  package: 'M4 8l8-4 8 4v8l-8 4-8-4zM4 8l8 4 8-4M12 12v8',
  card: 'M3 6.5A1.5 1.5 0 0 1 4.5 5h15A1.5 1.5 0 0 1 21 6.5v11a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5zM3 10h18M7 15h3',
  coins:
    'M12 4c4.4 0 8 1.1 8 2.5S16.4 9 12 9 4 7.9 4 6.5 7.6 4 12 4M4 6.5v5C4 12.9 7.6 14 12 14s8-1.1 8-2.5v-5M4 11.5v5C4 17.9 7.6 19 12 19s8-1.1 8-2.5v-5',
  refund: 'M4 12a8 8 0 1 0 2.5-5.8L4 8.5M4 4v4.5h4.5M12 8v4l2.5 2',
  return: 'M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3',
  tag: 'M4 4h8l8 8-8 8-8-8zM7.2 8.5a1.3 1.3 0 1 0 2.6 0a1.3 1.3 0 1 0 -2.6 0',
  chart: 'M4 20V5M4 20h16M8 16v-4M12 16V8M16 16v-6',
  sliders: 'M4 6h10M18 6h2M4 12h2M10 12h10M4 18h12M20 18h0M14 4v4M8 10v4M16 16v4',
  clipboard:
    'M9 4h6a1 1 0 0 1 1 1v1H8V5a1 1 0 0 1 1-1M8 6H6a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V7a1 1 0 0 0-1-1h-2M9 12h6M9 16h4',
  database:
    'M12 4c4.4 0 8 1.1 8 2.5S16.4 9 12 9 4 7.9 4 6.5 7.6 4 12 4M4 6.5v11C4 18.9 7.6 20 12 20s8-1.1 8-2.5v-11M4 12c0 1.4 3.6 2.5 8 2.5s8-1.1 8-2.5',
  cart: 'M3 4h2.2l2 11h10.6l2-8H6.2M9 20h.01M17 20h.01',
  search: 'M4.5 11a6.5 6.5 0 1 0 13 0a6.5 6.5 0 1 0 -13 0M16 16l4.5 4.5',
  bell: 'M6 9a6 6 0 1 1 12 0c0 6 2.5 7.5 2.5 7.5h-17S6 15 6 9M10 20a2 2 0 0 0 4 0',
  user: 'M8 8a4 4 0 1 0 8 0a4 4 0 1 0 -8 0M4.5 20c1-4 4-6 7.5-6s6.5 2 7.5 6',
  logout: 'M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 16l-4-4 4-4M6 12h10',
  heart: 'M12 20s-7.5-4.6-7.5-10A4.3 4.3 0 0 1 12 7.3 4.3 4.3 0 0 1 19.5 10c0 5.4-7.5 10-7.5 10z',
  pin: 'M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.8 12 21 12 21zM9.5 9.5a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0 -5 0',
  help: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 .9-1 1.7M12 17h.01',
  truck: 'M3 6h11v10H3zM14 9h4l3 3v4h-7M7 19h.01M17 19h.01',
  menu: 'M4 6h16M4 12h16M4 18h16',
  close: 'M6 6l12 12M18 6 6 18',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  'check-circle': 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18M8.5 12.5l2.5 2.5 4.5-5',
  alert: 'M12 4 2.5 20h19zM12 10v4M12 17h.01',
  'chevron-down': 'm7 10 5 5 5-5',
  'chevron-right': 'm10 6 6 6-6 6',
  shield: 'M12 3l7 3v5c0 4.5-3 8.3-7 10-4-1.7-7-5.5-7-10V6zM9 12l2 2 4-4',
  mail: 'M4 6h16v12H4zM4 7l8 6 8-6',
  'arrow-left': 'M19 12H5M11 6l-6 6 6 6',
  dots: 'M5 12h.01M12 12h.01M19 12h.01',
  switch: 'M7 4 3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7',
  star: 'm12 3.5 2.6 5.5 6 .8-4.4 4.2 1.1 6-5.3-2.9L6.7 20l1.1-6-4.4-4.2 6-.8z',
  receipt: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18M12 7v5l3 2',
  key: 'M14.5 9.5a3.5 3.5 0 1 0-3.3 3.5L5 19v2h3l1-1v-1.5h1.5L12 17l1-1M15 7.5h.01',
  plus: 'M12 5v14M5 12h14',
  file: 'M7 3h7l5 5v13H7zM14 3v5h5',
  utensils: 'M7 3v8M5 3v5a2 2 0 0 0 4 0V3M7 11v10M17 3c-2 1.5-3 4-3 7 0 1.7 1 3 3 3V3zM17 13v8',
  cup: 'M6 4h12l-1.5 15a2 2 0 0 1-2 1.8h-5a2 2 0 0 1-2-1.8zM6.5 9h11',
  printer:
    'M7 8V3h10v5M7 17H5a1 1 0 0 1-1-1v-6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v6a1 1 0 0 1-1 1h-2M7 14h10v7H7z',
  gift: 'M4 9h16v4H4zM5 13h14v8H5zM12 9v12M12 9c-2.5 0-4-1-4-2.5S10 4 12 9zM12 9c2.5 0 4-1 4-2.5S14 4 12 9z',
  bag: 'M5 8h14l-1 12H6zM9 10V7a3 3 0 0 1 6 0v3',
  grid: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
  filter: 'M4 5h16l-6 7v6l-4 2v-8z',
  sort: 'M7 4v16M7 20l-3-3M7 20l3-3M17 20V4M17 4l-3 3M17 4l3 3',
  trash: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13M10 11v6M14 11v6',
  edit: 'M4 20h4L19 9l-4-4L4 16zM13 7l4 4',
  lock: 'M6 11h12v9H6zM8 11V8a4 4 0 0 1 8 0v3',
  laptop: 'M6 5h12a1 1 0 0 1 1 1v9H5V6a1 1 0 0 1 1-1M3 18.5h18',
  phone: 'M8 3h8a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1M11 18h2',
  info: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18M12 11v5M12 8h.01',
  minus: 'M5 12h14',
  'chevron-left': 'm14 6-6 6 6 6',
  share: 'M12 15V4m0 0L8 8m4-4 4 4M5 13v6h14v-6',
  pen: 'M4 17c3-9 5-11 6-10s-4 9-2 9 4-5 5-5-1 4 1 4 3-3 6-3',
  naira: 'M3.5 12a8.5 8.5 0 1 0 17 0a8.5 8.5 0 1 0 -17 0M9 16V8l6 8V8M7.5 11h9M7.5 13.5h9',
  megaphone: 'M4 10v4h3l9 4V6l-9 4zM19 10v4M7.5 14 9 19h2.5L10.3 15',
  bolt: 'M13 3 5.5 13.5h5.5L10.5 21 18.5 10.5H13z',
  camera: 'M4 8h4l1.5-2.5h5L16 8h4v11H4zM8.5 13a3.5 3.5 0 1 0 7 0a3.5 3.5 0 1 0 -7 0',
  ticket: 'M4 7h16v3.5a1.5 1.5 0 0 0 0 3V17H4v-3.5a1.5 1.5 0 0 0 0-3zM14 7v2M14 11v2M14 15v2',
  copy: 'M9 9h11v11H9zM15 9V4H4v11h5',
  bank: 'M4 10l8-6 8 6zM6 10v7M10 10v7M14 10v7M18 10v7M4 20h16',
  target:
    'M3.5 12a8.5 8.5 0 1 0 17 0a8.5 8.5 0 1 0 -17 0M7.5 12a4.5 4.5 0 1 0 9 0a4.5 4.5 0 1 0 -9 0M11.4 12a0.6 0.6 0 1 0 1.2 0a0.6 0.6 0 1 0 -1.2 0',
  map: 'M9 4 3.5 6.5V20L9 17.5l6 2.5 5.5-2.5V4L15 6.5zM9 4v13.5M15 6.5V20',
  grain:
    'M12 21V8M12 8c1.6-1.6 1.6-3.6 0-5-1.6 1.4-1.6 3.4 0 5M12 13.5c-3 0-4.6-1.6-5-4.5 3 0 4.6 1.6 5 4.5M12 13.5c3 0 4.6-1.6 5-4.5-3 0-4.6 1.6-5 4.5M12 19c-3 0-4.6-1.6-5-4.5 3 0 4.6 1.6 5 4.5M12 19c3 0 4.6-1.6 5-4.5-3 0-4.6 1.6-5 4.5',
  fabric: 'M4 6h13a3 3 0 0 1 0 6H4zM4 12h13a3 3 0 0 1 0 6H4zM8 9h4M8 15h4',
  pram: 'M3 6h2.5L8 14h10.5M9 6.5A7.5 7.5 0 0 1 18.5 14H10.7zM7.5 18.5a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0 -3 0M15.5 18.5a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0 -3 0',
  sofa: 'M6 10.5V8a2.5 2.5 0 0 1 2.5-2.5h7A2.5 2.5 0 0 1 18 8v2.5M3.5 12.5a2 2 0 0 1 4 0V14h9v-1.5a2 2 0 0 1 4 0V18h-17zM6 18v2M18 18v2',
  sun: 'M8 12a4 4 0 1 0 8 0a4 4 0 1 0 -8 0M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4',
  bricks: 'M4 6h16v12H4zM4 10h16M4 14h16M11 6v4M8 10v4M15.5 10v4M11 14v4',
  wheel:
    'M3.5 12a8.5 8.5 0 1 0 17 0a8.5 8.5 0 1 0 -17 0M9.5 12a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0 -5 0M12 3.5v6M12 14.5v6M3.5 12h6M14.5 12h6',
  sprout:
    'M12 21v-9M12 12.5C12 8.6 9.2 6.5 5 6.5c0 3.9 2.8 6 7 6M12 15c0-3.6 2.6-6 7-6 0 3.6-2.6 6-7 6M8 21h8',
} as const

export type IconName = keyof typeof PATHS
/** The drawing of an icon, for places that need plain markup (a pin on the map). */
export const iconPath = (name: IconName) => PATHS[name]

export function Icon({
  name,
  size = 20,
  label,
  ...props
}: { name: IconName; size?: number; label?: string } & Omit<SVGProps<SVGSVGElement>, 'name'>) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      focusable="false"
      {...props}
    >
      <path d={PATHS[name]} />
    </svg>
  )
}
