/*
    What the video player of nidium reads: it takes files and http addresses, not https ones. A relay is
    a small server on this machine only, for one video, under a path nobody else knows. It asks the real
    server for the parts the player wants, over TLS and with our limits, and never much more than what
    is about to be seen.
*/

import type { VideoFile } from "../sources/types.ts";
import { fileOf, pause, playlistOf, readFile, segmentOf } from "./pieces.ts";
import type { FileReader } from "./pieces.ts";

/* How much of a file is asked at once: few requests, and little lost when the video is left */
const PART = 5e6;
/* Seconds that are read before they're seen */
const AHEAD = 25;

export class Relay {
    readonly address: string;
    private readonly server: HTTPServer;
    private readonly path = "/" + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2) + "/";
    /* What is being read from the real server */
    private readonly readers = new Set<FileReader>();
    private alive = true;

    /* |playhead|: where the player is, in seconds */
    constructor(private readonly video: VideoFile, private readonly playhead: () => number, private readonly onFail: () => void) {
        const { server, port } = Relay.listen();
        this.server = server;
        this.server.onrequest = (request, response) => this.answer(request, response);
        this.address = `http://127.0.0.1:${port}${this.path}${video.type == "hls" ? "video.m3u8" : "video"}`;
    }

    /* A port that is taken throws */
    private static listen(): { server: HTTPServer; port: number } {
        for (let attempt = 0; ; attempt++) {
            const port = 20000 + Math.floor(Math.random() * 28000);
            try {
                return { server: new HTTPServer("127.0.0.1", port, { timeout: 0 }), port };
            } catch (error) {
                if (attempt == 8) throw error;
            }
        }
    }

    /* Before the player is closed: it would wait for what comes no more */
    close(): void {
        this.alive = false;
        this.readers.forEach((reader) => reader.fetch?.stop());
        this.server.stop();
    }

    private answer(request: HTTPRequest, response: HTTPServerResponse): void {
        if (!request.url.startsWith(this.path)) {
            response.writeHead(404);
            return response.end();
        }
        const name = request.url.slice(this.path.length);
        const sent = name == "video" ? this.sendFile(request, response)
            : name == "video.m3u8" ? this.sendPlaylist(response)
            : this.sendSegment(parseInt(name), response);
        sent.catch(() => {
            if (!this.alive) return;
            response.end();
            this.onFail();
        });
    }

    private async sendPlaylist(response: HTTPServerResponse): Promise<void> {
        const { text } = await playlistOf(this.video.url);
        if (!this.alive) return;
        response.writeHead(200, { "Content-Type": "application/vnd.apple.mpegurl" });
        response.end(text);
    }

    private async sendSegment(index: number, response: HTTPServerResponse): Promise<void> {
        const relay = this, { segments } = await playlistOf(this.video.url);
        const body = await segmentOf(segments[index], { get wanted() { return relay.alive; } });
        if (!this.alive) return;
        response.writeHead(200, { "Content-Type": "video/mp2t", "Content-Length": String(body.byteLength) });
        response.end(body);
    }

    /* The file from the byte that is asked, part after part, at the speed it's seen */
    private async sendFile(request: HTTPRequest, response: HTTPServerResponse): Promise<void> {
        const url = fileOf(this.video), start = Number(/bytes=(\d+)-/.exec(request.headers.range || "")?.[1]) || 0;
        const relay = this;
        let left = false, total = 0;
        const reader: FileReader = {
            fetch: null,
            get wanted() { return relay.alive && !left; },
            onSize(size) {
                if (total) return;
                total = size;
                response.writeHead(206, {
                    "Content-Type": "video/mp4", "Accept-Ranges": "bytes",
                    "Content-Range": `bytes ${start}-${total - 1}/${total}`, "Content-Length": String(total - start)
                });
            },
            onData(data) { response.write(data); }
        };
        response.onclose = () => {
            left = true;
            reader.fetch?.stop();
        };

        this.readers.add(reader);
        try {
            for (let at = start; !total || at < total;) {
                at += await readFile(url, at, PART, reader);
                if (!reader.wanted) return;
                if (!total) throw new Error("the video has no size");
                await this.turnOf(at / total, reader);
            }
            response.end();
        } catch (error) {
            /* The player went to another place of the file: nothing is wrong */
            if (!left) throw error;
        } finally {
            this.readers.delete(reader);
        }
    }

    /* Waits until what comes after |part| of the video (0 to 1) is about to be seen */
    private async turnOf(part: number, reader: FileReader): Promise<void> {
        const time = part * (this.video.duration || 60);
        while (reader.wanted && time > this.playhead() + AHEAD) await pause(250);
    }
}
