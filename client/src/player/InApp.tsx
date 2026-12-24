// Links shared in Messenger (and Instagram, WhatsApp on Android, etc.) open in
// that app's own browser, which forgets who you are when it closes and can't
// do notifications. This card offers a way out to the phone's real browser,
// carrying the guest's key along so they stay signed in.

import { useState } from "react";
import { inAppBrowser, isIos } from "../push";
import { eventName } from "../event";

/** This page's address, with the guest's key so the real browser knows them. */
function linkFor(token: string | null): string {
  const url = new URL(location.pathname, location.origin);
  if (token) url.searchParams.set("k", token);
  return url.toString();
}

/** A link that asks the phone to open the address in its real browser. */
function escapeHref(url: string): string {
  if (isIos()) return `x-safari-${url}`; // iOS 17 and later
  const u = new URL(url);
  return `intent://${u.host}${u.pathname}${u.search}#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(url)};end`;
}

export function InAppNotice({ getToken }: { getToken: () => string | null }) {
  const [copied, setCopied] = useState(false);
  if (!inAppBrowser()) return null;
  const ios = isIos();
  const browser = ios ? "Safari" : "Chrome";
  // Read the key when tapped: it can arrive just after this card first shows.
  const url = () => linkFor(getToken());

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url());
      setCopied(true);
    } catch {
      window.prompt("Copy this link, then paste it into " + browser, url());
    }
  };

  return (
    <section className="phone__card inapp">
      <h1 className="phone__title">Open {eventName()} in {browser}</h1>
      <p>You're in Messenger's browser, which forgets you when you close it. {eventName()} needs to be open in {browser} to work properly on the night.</p>
      <a
        className="btn btn--primary btn--block"
        href={escapeHref(linkFor(null))}
        onClick={(e) => {
          e.preventDefault();
          location.href = escapeHref(url());
        }}
      >
        Open in {browser}
      </a>
      <p className="phone__muted">If that button doesn't work:</p>
      <ol>
        {ios ? (
          <li>
            Tap <strong>•••</strong> at the top right (or the compass at the bottom), then <strong>Open in browser</strong> or <strong>Open in Safari</strong>.
          </li>
        ) : (
          <li>
            Tap <strong>⋮</strong> at the top right, then <strong>Open in browser</strong> or <strong>Open in Chrome</strong>.
          </li>
        )}
        <li>
          Or copy your link and paste it into {browser}.{" "}
          <button type="button" className="btn btn--ghost" onClick={copy}>
            {copied ? "Copied" : "Copy my link"}
          </button>
        </li>
      </ol>
    </section>
  );
}
