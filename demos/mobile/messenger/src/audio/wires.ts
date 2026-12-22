/* Wires between the nodes of the graph, taken away together: a node that is still wired still runs */

type Wire = [from: AudioNodeLink, to: AudioNodeLink];

/* Returns what takes them away */
export function connect(context: AudioContext, wires: Wire[]): () => void {
    wires.forEach(([from, to]) => context.connect(from, to));
    return () => wires.splice(0).forEach(([from, to]) => context.disconnect(from, to));
}
