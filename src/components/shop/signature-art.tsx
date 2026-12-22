/** A hand-written signature that writes itself once. Decoration: what it means is always said in words next to it. */
export function SignatureArt({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 210 60"
      fill="none"
      stroke="currentColor"
      strokeWidth="3.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      <path
        className="sign-line"
        pathLength={1}
        d="M40 12C22 4 6 22 10 38s26 10 34 0c2 6-2 12-1 12s5-14 13-15c4 0 2 6 2 6 6-2 12-6 11-10s-9-1-9 7 9 9 15 4 9-14 5-15-9 4-8 11 9 8 15 3 13-10 16-9c-9-2-14 6-12 11s10 1 14-8L112 6c-2 12-8 32-4 36s12-3 19-6 20-2 34-4 26-5 40-10"
      />
    </svg>
  )
}
