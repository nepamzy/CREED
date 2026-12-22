/** The public address of this site, without a slash at the end. Set SITE_URL in the hosting settings. */
export const siteUrl = () => (process.env.SITE_URL ?? 'http://localhost:3000').replace(/\/+$/, '')
