/*
    What the self test asks instead of the real servers: a server on this machine that gives a feed, a
    video, and the answers the API of X documents. None of it is shown as news anywhere else.
*/

export const TOKEN = "a-token-made-for-this-test";

const minutesAgo = (n: number): Date => new Date(Date.now() - n * 60000);

export function feedOf(name: string, items: number): string {
    const item = (n: number): string => `<item><title>${name} story ${n}: a &lt;b&gt;tag&lt;/b&gt; &amp; more</title>
        <link>https://example.com/${name}/${n}</link><guid>${name}-${n}</guid>
        <description><![CDATA[<p>Summary ${n}</p><script>alert(1)</script>]]></description>
        <pubDate>${minutesAgo(n * 7 + 3).toUTCString()}</pubDate></item>`;
    return `<?xml version="1.0"?><rss version="2.0"><channel><title>${name}</title>${Array.from({ length: items }, (_, i) => item(i + 1)).join("")}</channel></rss>`;
}

/* What a hostile feed tries */
export const HOSTILE = `<rss version="2.0"><channel>
    <item><title>Script link</title><link>javascript:alert(1)</link><guid>1</guid></item>
    <item><title>File link</title><link>file:///etc/passwd</link><guid>2</guid></item>
    <item><title>Local link</title><link>http://192.168.1.1/admin</link><guid>3</guid></item>
    <item><title>Good &#x1F600; &unknown; <![CDATA[<img src=x onerror=alert(1)>]]></title><link>https://example.com/good</link><guid>4</guid>
    <pubDate>not a date</pubDate></item></channel></rss>`;

export const ATOM = `<?xml version="1.0"?><feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/" xmlns="http://www.w3.org/2005/Atom">
    <entry><id>yt:video:abcdefghijk</id><yt:videoId>abcdefghijk</yt:videoId><title>A launch, seen from the coast</title>
    <link rel="alternate" href="https://www.youtube.com/watch?v=abcdefghijk"/><author><name>Test channel</name></author>
    <published>${minutesAgo(30).toISOString()}</published>
    <media:group><media:title>A launch</media:title><media:thumbnail url="https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg" width="480" height="360"/>
    <media:description>Words about it</media:description><media:community><media:statistics views="12345"/></media:community></media:group></entry></feed>`;

const X_ANSWER = {
    data: [
        { id: "1001", text: "A post with a picture &amp; more", author_id: "7", created_at: minutesAgo(12).toISOString(),
            public_metrics: { like_count: 42, reply_count: 3, impression_count: 9000 }, attachments: { media_keys: ["m1"] } },
        { id: "1002", text: "A post alone", author_id: "7", created_at: minutesAgo(20).toISOString() },
        { id: "not a number", text: "Refused", author_id: "7" }
    ],
    includes: {
        users: [{ id: "7", name: "A test account", username: "test_account" }],
        media: [{ media_key: "m1", type: "photo", url: "https://pbs.twimg.com/media/none.jpg", width: 1200, height: 800 }]
    }
};

export interface Asked { url: string; headers: Record<string, string> }

export class FakeServer {
    readonly port: number;
    /* Every request it got */
    readonly asked: Asked[] = [];
    /* What X answers */
    x: 200 | 401 | 429 = 200;
    private readonly server: HTTPServer;

    constructor(private readonly clip: ArrayBuffer) {
        this.port = 21000 + Math.floor(Math.random() * 20000);
        this.server = new HTTPServer("127.0.0.1", this.port, { timeout: 0 });
        this.server.onrequest = (request, response) => {
            this.asked.push({ url: request.url, headers: request.headers });
            this.answer(request, response);
        };
    }

    urlOf(path: string): string {
        return `http://127.0.0.1:${this.port}/${path}`;
    }

    count(path: string): number {
        return this.asked.filter(({ url }) => url.startsWith("/" + path)).length;
    }

    stop(): void {
        this.server.stop();
    }

    private answer(request: HTTPRequest, response: HTTPServerResponse): void {
        const [path] = request.url.slice(1).split("?");
        const send = (status: number, body: string | ArrayBuffer, headers: Record<string, string> = {}): void => {
            response.writeHead(status, headers);
            response.end(body);
        };
        if (path == "2/tweets/search/recent") {
            if (this.x == 429) return send(429, "{}", { "Retry-After": "2" });
            const known = this.x == 200 && request.headers.authorization == "Bearer " + TOKEN;
            return known ? send(200, JSON.stringify(X_ANSWER)) : send(401, '{"title":"Unauthorized"}');
        }
        if (path.startsWith("feed-")) {
            if (request.headers["if-none-match"] == '"1"') return send(304, "");
            return send(200, feedOf(path.slice(5), 9), { ETag: '"1"' });
        }
        if (path == "stuck.mp4") {
            /* Its first half, then nothing more: a network that goes in the middle of a video */
            const half = this.clip.slice(0, this.clip.byteLength / 2);
            response.writeHead(206, { "Content-Range": `bytes 0-${this.clip.byteLength - 1}/${this.clip.byteLength}`, "Content-Length": String(this.clip.byteLength) });
            response.write(half);
            return;
        }
        if (path == "clip.mp4" || path == "again.mp4") {
            const size = this.clip.byteLength, [, from = "0", to = ""] = /bytes=(\d+)-(\d*)/.exec(request.headers.range || "") || [];
            const start = Number(from), end = Math.min(size - 1, Number(to) || size - 1);
            return send(206, this.clip.slice(start, end + 1), { "Content-Range": `bytes ${start}-${end}/${size}` });
        }
        send(404, "");
    }
}
