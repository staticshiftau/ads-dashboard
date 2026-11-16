/**
 * fetch() for the dashboard's own /api routes, in the browser.
 *
 * When the session has expired the proxy answers 401. Send the person to sign in
 * (and back to this page afterwards) instead of letting the page read the 401 as
 * "Meta unavailable" or "no leads" (Slice 1, AC5a).
 */
export async function apiFetch(url, options) {
  const res = await fetch(url, options);
  if (res.status === 401 && typeof window !== 'undefined') {
    const here = `${window.location.pathname}${window.location.search}`;
    window.location.href = `/login?next=${encodeURIComponent(here)}`;
    // Never settle, so the page shows no error while the browser moves to /login.
    return new Promise(() => {});
  }
  return res;
}
