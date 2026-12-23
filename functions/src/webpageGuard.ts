/**
 * Which addresses the webpage fetcher refuses to reach.
 *
 * The fetcher runs inside Google's network and is reachable by anyone, so
 * without this it is a way to make requests from there to anywhere: a private
 * range, the instance metadata service, the function's own loopback. No
 * imports, so the test can run it without the functions runtime.
 */

/** Whether an IPv4 or IPv6 address is one nothing public is served from. */
export function isPrivateAddress(address: string): boolean {
    const lower = address.toLowerCase();
    // IPv4-mapped IPv6 (`::ffff:10.0.0.1`) is judged as the IPv4 it carries.
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
    if (mapped !== null && mapped[1] !== undefined)
        return isPrivateAddress(mapped[1]);

    const quad = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(lower);
    if (quad !== null) {
        const a = Number(quad[1]);
        const b = Number(quad[2]);
        return (
            a === 0 ||
            a === 10 ||
            a === 127 ||
            (a === 100 && b >= 64 && b <= 127) ||
            (a === 169 && b === 254) ||
            (a === 172 && b >= 16 && b <= 31) ||
            (a === 192 && b === 168) ||
            (a === 198 && (b === 18 || b === 19)) ||
            a >= 224
        );
    }

    // IPv6: unspecified, loopback, unique local (fc00::/7), link local
    // (fe80::/10). Anything unrecognized is refused.
    if (!lower.includes(':')) return true;
    return (
        lower === '::' ||
        lower === '::1' ||
        lower.startsWith('fc') ||
        lower.startsWith('fd') ||
        /^fe[89ab]/.test(lower)
    );
}

/** The URL to fetch, or `undefined` when it is not a plain http(s) URL on a
 *  default port. A port is refused because it names a service, not a site. */
export function fetchableURL(raw: string | undefined): URL | undefined {
    if (raw === undefined) return undefined;
    try {
        const url = new URL(raw);
        if (url.protocol !== 'http:' && url.protocol !== 'https:')
            return undefined;
        if (url.port !== '' || url.username !== '' || url.password !== '')
            return undefined;
        return url;
    } catch {
        return undefined;
    }
}
