/* The browser of the system: only for an http(s) address, and only after a tap */

let testing: string[] | null = null;

/* The self test looks at what would be opened */
export function recordInstead(list: string[] | null): void {
    testing = list;
}

export function openPage(address: string): boolean {
    let url: URL;
    try {
        url = new URL(address);
    } catch (_error) {
        return false;
    }
    if (url.protocol != "https:" && url.protocol != "http:") return false;

    if (testing) testing.push(url.href);
    else window.openURL(url.href);
    return true;
}
