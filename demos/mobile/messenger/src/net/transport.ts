/* What carries the frames: a WebSocket, or a hub in this process (local.ts) */

export interface TransportEvents {
    open(): void;
    message(data: string | ArrayBuffer): void;
    close(): void;
}

export interface Transport {
    send(data: string | ArrayBuffer): void;
    close(): void;
}

export type Connect = (url: string, events: TransportEvents) => Transport;

export const connectSocket: Connect = (url, events) => {
    const socket = new WebSocket(url);
    socket.onopen = () => events.open();
    socket.onmessage = (event) => events.message(event.data);
    socket.onclose = () => events.close();
    return { send: (data) => void socket.send(data), close: () => socket.close() };
};
