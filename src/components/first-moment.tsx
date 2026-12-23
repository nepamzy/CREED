import { headers } from 'next/headers'
import { canStill } from '@/lib/this-phone'
import { DoEarlyTap } from './do-early-tap'

/**
 * What cannot wait until the page is awake. On a cheap phone it is seen a second or two before its buttons work.
 * 1. The last tap on a button that does not work yet is noted, and `DoEarlyTap` does it once it does. Links and forms work by themselves.
 * 2. What can be offered to this phone is written on the page before anything is drawn, so the card for it does not push the page down
 *    later, under somebody's finger (see `AppOffer`).
 */
const SCRIPT = `(()=>{const e=window.creedEarly={tap:null,at:0,stop(){removeEventListener('click',note,true)}};
function note(v){const b=v.target.closest&&v.target.closest('button');e.tap=b&&!(b.form&&b.type==='submit')?b:null;e.at=Date.now()}
addEventListener('click',note,true);
try{document.documentElement.dataset.can=(${canStill.toString()})()}catch{}})()`

export async function FirstMoment() {
  const nonce = (await headers()).get('x-nonce') ?? undefined
  return (
    <>
      <script
        nonce={nonce}
        suppressHydrationWarning // browsers hide the nonce from scripts, so React finds it empty
        dangerouslySetInnerHTML={{ __html: SCRIPT }}
      />
      <DoEarlyTap />
    </>
  )
}
