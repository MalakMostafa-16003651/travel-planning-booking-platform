/** Configured origins stay exact; plain HTTP is limited to local loopback hosts. */
export function browserOrigin(configured: string | undefined, requestOrigin: string): string {
  if (!configured) return requestOrigin;
  const url = new URL(configured);
  const loopback = url.hostname === 'localhost' || url.hostname === '[::1]'
    || /^127(?:\.\d{1,3}){3}$/.test(url.hostname);
  if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback))
    || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('FRONTEND_ORIGIN must be an HTTPS origin (HTTP only on loopback) without credentials, a path, query or fragment');
  }
  return url.origin;
}

/** No host/port aliases or cross-site requests become authorized by the loopback exception. */
export function allowsBrowserWrite(origin: string | null, fetchSite: string | null,
  configured: string | undefined, requestOrigin: string): boolean {
  return origin === browserOrigin(configured, requestOrigin) && fetchSite !== 'cross-site';
}
