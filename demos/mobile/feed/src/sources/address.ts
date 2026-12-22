/* Addresses found in what the network gives: http(s) ones of public hosts, nothing else */

/* An address of the local network: nothing there is asked because a feed says so */
function isLocal(host: string): boolean {
    if (host == "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host[0] == "[") return true;

    const [a, b, ...rest] = host.split(".").map(Number);
    if (rest.length != 2 || !(a >= 0 && a < 256)) return false;
    return a == 0 || a == 10 || a == 127 || (a == 192 && b == 168) || (a == 169 && b == 254) || (a == 172 && b >= 16 && b < 32);
}

export function link(value: unknown, base?: string): string | undefined {
    if (typeof value != "string" || !value || value.length > 2000) return undefined;

    let url: URL;
    try {
        url = new URL(value.trim(), base || undefined);
    } catch (_error) {
        return undefined;
    }
    const web = url.protocol == "https:" || url.protocol == "http:";
    return web && url.hostname && !url.username && !url.password && !isLocal(url.hostname.toLowerCase()) ? url.href : undefined;
}

/* A picture is always asked over TLS */
export function picture(value: unknown, base?: string): string | undefined {
    const url = link(value, base);
    return url?.startsWith("http://") ? "https://" + url.slice(7) : url;
}
