/* One loop for every meter on screen: it stops when the sound has and the needles are down */
type Feed = () => void;

const feeds = new Set<Feed>();
let running = false;
let until = 0;

function loop(): void {
    for (const feed of feeds) feed();
    if (feeds.size && performance.now() < until) requestAnimationFrame(loop);
    else running = false;
}

/* Keeps the meters moving for a while: they fall for a second after the last sound */
export function wakeMeters(duration = 1500): void {
    until = Math.max(until, performance.now() + duration);
    if (running || !feeds.size) return;
    running = true;
    requestAnimationFrame(loop);
}

export function addMeter(feed: Feed): () => void {
    feeds.add(feed);
    wakeMeters();
    return () => { feeds.delete(feed); };
}
