import Link from "next/link";

/* The status page opens in a new tab: someone checking whether the site is
   down should not be navigated away from the page they were on. */
import { STATUS_PAGE_URL as STATUS_URL } from "@/lib/status-page";

/** `.foot` — the site footer.
 *
 *  Screen includes it everywhere except the projector, where legal links are
 *  noise on a wall. Every link opens separately to preserve a participant's
 *  draft, scroll position and queue when they read the policy mid-session. */
export function Foot() {
  return (
    <footer className="foot">
      <div className="foot__inner">
        <div className="foot__links">
          <Link href="/pricing" target="_blank" rel="noopener noreferrer">Pricing</Link>
          <Link href="/docs" target="_blank" rel="noopener noreferrer">Docs</Link>
          <Link href="/terms" target="_blank" rel="noopener noreferrer">Terms of Use</Link>
          <Link href="/privacy" target="_blank" rel="noopener noreferrer">Privacy</Link>
          <a href={STATUS_URL} target="_blank" rel="noopener noreferrer">Status</a>
          {/* `/support` (owner, `2026-10-02`) rather than a `mailto:`: it carries
              the mailbox, or the postal address when none is configured, and
              the public issue tracker, which a mail link never showed anyone. */}
          <Link href="/support" target="_blank" rel="noopener noreferrer">Support</Link>
        </div>
        <span className="foot__fine">
          © {new Date().getFullYear()} HURYN Sp. z o.o. · Essential cookies only
        </span>
      </div>
    </footer>
  );
}
