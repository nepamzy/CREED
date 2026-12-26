/**
 * Addresses that only programs ask for that look for holes in other people's software: WordPress, PHP, saved copies, hidden files. Nothing
 * of that exists here, so they get a short no before anything is woken up for them.
 */
const TRIES = [
  // hidden files, but not /.well-known/, where security.txt and the certificates' proofs live
  /\/\.(?!well-known\/)/,
  /\.(php\d?|phtml|aspx?|jspx?|cgi|env|git|sql|sqlite|bak|old|orig|save|swp|zip|tar|gz|rar|7z|ini|log|conf|ya?ml|pem|key|exe|dll)$/i,
  /^\/(wp-|xmlrpc)/i,
  /^\/(wordpress|phpmyadmin|pma|cgi-bin|actuator|server-status|solr|boaform|hnap1|geoserver|owa|telescope)(\/|$)/i,
]
export const looksLikeBurglar = (path: string) => TRIES.some((t) => t.test(path))
