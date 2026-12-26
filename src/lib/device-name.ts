/** "Chrome on Windows" from a browser's user-agent text. Coarse on purpose: no version numbers, no addresses. */
export function describeDevice(ua: string | null | undefined): string {
  const u = ua ?? ''
  const browser = /Edg\//.test(u)
    ? 'Edge'
    : /OPR\/|Opera/.test(u)
      ? 'Opera'
      : /Firefox\//.test(u)
        ? 'Firefox'
        : /Chrome\//.test(u)
          ? 'Chrome'
          : /Safari\//.test(u)
            ? 'Safari'
            : 'a web browser'
  const os = /Windows/.test(u)
    ? 'Windows'
    : /Android/.test(u)
      ? 'Android'
      : /iPhone|iPad|iOS/.test(u)
        ? 'iPhone or iPad'
        : /Mac OS X|Macintosh/.test(u)
          ? 'Mac'
          : /Linux/.test(u)
            ? 'Linux'
            : 'an unknown device'
  return `${browser} on ${os}`
}
