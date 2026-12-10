// hello-thread.js: counts primes in a Thread while the main thread keeps a timer running.

// The job runs in its own context: it gets its argument, sends progress with this.send(), returns the result
const worker = new Thread(function(limit) {
    // Trial division: a deliberately slow way to count the primes below limit
    let count = 0;
    for (let n = 2; n < limit; n++) {
        let prime = true;
        for (let d = 2; d * d <= n; d++) if (n % d === 0) { prime = false; break; }
        if (prime) count++;
        if (n % 100000 === 0) this.send({ progress: n / limit });
    }
    return count;
});
worker.onmessage = (ev) => console.log("progress: " + Math.round(ev.data.progress * 100) + "%");
worker.oncomplete = (ev) => { console.log("primes below 10000000: " + ev.data); clearInterval(timer); };
worker.start(10000000);

// The main thread is not blocked by the job: this timer keeps ticking meanwhile
let ticks = 0;
const timer = setInterval(() => { if (++ticks % 5 === 0) console.log("main thread tick " + ticks); }, 100);
