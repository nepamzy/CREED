import { cn } from '@/components/ui/cn'

const VIDEOS = {
  shop: {
    title: 'How to sell on Creed',
    text: 'Watch from adding your items to getting your money. About 4 minutes, with sound.',
    file: '/videos/creed-for-shops',
  },
  rider: {
    title: 'How to ride with Creed',
    text: 'Watch from taking a delivery to handing it over. About 3 minutes, with sound.',
    file: '/videos/creed-for-riders',
  },
}

/** The short guide for shops or riders. Nothing but the picture is fetched until somebody presses play. */
export function HowToVideo({ who, className }: { who: keyof typeof VIDEOS; className?: string }) {
  const v = VIDEOS[who]
  return (
    <section
      aria-label={v.title}
      className={cn('rounded-[1.4rem] bg-surface px-5 py-5', className)}
    >
      <h2 className="text-lg font-bold">{v.title}</h2>
      <p className="mt-1 text-muted">{v.text}</p>
      {/* The words that are spoken are written on the picture itself. */}
      <video
        controls
        playsInline
        preload="none"
        poster={`${v.file}.jpg`}
        width={720}
        height={1280}
        className="mx-auto mt-4 h-auto w-full max-w-72 rounded-2xl"
      >
        <source src={`${v.file}.mp4`} type="video/mp4" />
      </video>
    </section>
  )
}
