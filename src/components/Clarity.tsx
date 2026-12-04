import Script from "next/script";

/* Microsoft Clarity, with no cookies at all.
 *
 * Two things have to agree for that to be true, and only one of them is code:
 *
 * 1. **The Clarity project has cookie storage switched off** — Settings →
 *    Setup → Cookies, OFF. That puts the project in Consent Mode, where Clarity
 *    sets nothing until it is told consent was granted.
 * 2. **We never tell it consent was granted.** The `consentv2` call below says
 *    the opposite, explicitly, before anything is collected. In that state
 *    Clarity assigns an id per page view, writes no `_clck` or `_clsk`, and
 *    cannot follow anyone between visits or across sites.
 *
 * Saying it out loud rather than relying on the dashboard alone matters: the
 * dashboard is a setting somebody could flip, and `/privacy` makes a promise
 * about this. The call is the half of the promise that lives in the repository
 * and is checked by a test.
 *
 * With no project id configured, nothing loads — no script, no requests. */
export function Clarity({ projectId, nonce }: { projectId: string | undefined; nonce?: string }) {
  if (!projectId) return null;

  return (
    <>
      {/* Denied *before* the tag, so the very first thing Clarity sees when it
          initialises is the refusal. A queued call would race the script's own
          first collection. */}
      <Script nonce={nonce} id="clarity-consent" strategy="beforeInteractive">
        {`window.clarity=window.clarity||function(){(window.clarity.q=window.clarity.q||[]).push(arguments)};
window.clarity('consentv2',{ad_Storage:'denied',analytics_Storage:'denied'});`}
      </Script>
      <Script nonce={nonce} id="clarity" strategy="afterInteractive">
        {`(function(c,l,a,r,i,t,y){c[a]=c[a]||function(){(c[a].q=c[a].q||[]).push(arguments)};
t=l.createElement(r);t.async=1;t.src="https://www.clarity.ms/tag/"+i;
y=l.getElementsByTagName(r)[0];y.parentNode.insertBefore(t,y);})(window,document,'clarity','script','${projectId}');`}
      </Script>
    </>
  );
}
