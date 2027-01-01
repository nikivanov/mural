export type XY = { x: number; y: number };

/** A stroke to order. Closed strokes don't repeat their first point, and can start at any of their points. */
export type Stroke = { points: XY[]; closed: boolean };

/** Where a stroke goes in the drawing: `start` is the first point of a closed stroke, `reversed` flips an open one. */
export type Placement = { index: number; start: number; reversed: boolean };

const MIN_GAIN = 1e-6;
const MAX_MOVED_RUN = 3;

/**
 * Shortens the pen-up travel of strokes that are already in a reasonable order.
 * Only accepts changes that make it shorter, so the result is never worse than the given order.
 * Stops when it can't find more than 1 mm of savings, or when the time is up.
 */
export function shortenTravel(strokes: Stroke[], home: XY, maxMs = 3000): Placement[] {
    const order: Placement[] = strokes.map((_, index) => ({ index, start: 0, reversed: false }));
    const deadline = Date.now() + maxMs;

    const first = (p: Placement) => {
        const { points, closed } = strokes[p.index];
        return points[closed ? p.start : p.reversed ? points.length - 1 : 0];
    };
    const last = (p: Placement) => {
        const { points, closed } = strokes[p.index];
        return points[closed ? p.start : p.reversed ? 0 : points.length - 1];
    };
    // The pen's position before stroke i, and where it has to go after stroke i - 1
    const before = (i: number) => i === 0 ? home : last(order[i - 1]);
    const next = (i: number) => i < order.length ? first(order[i]) : null;
    // Nothing follows the last stroke, so leaving it costs nothing
    const distance = (a: XY, b: XY | null) => b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
    const flip = (run: Placement[]) => run.reverse().forEach(p => { p.reversed = !p.reversed; });

    let gained = Infinity;
    while (gained > 1) {
        gained = 0;

        // Draw a run of strokes in the opposite order
        for (let i = 0; i < order.length; i++) {
            if (Date.now() > deadline) return order;
            for (let j = i; j < order.length; j++) {
                const from = before(i), to = next(j + 1), a = first(order[i]), b = last(order[j]);
                const gain = distance(from, a) + distance(b, to) - distance(from, b) - distance(a, to);
                if (gain > MIN_GAIN) {
                    const run = order.slice(i, j + 1);
                    flip(run);
                    for (let k = 0; k < run.length; k++) order[i + k] = run[k];
                    gained += gain;
                }
            }
        }

        // Move a few consecutive strokes somewhere else, either way round
        for (let size = 1; size <= MAX_MOVED_RUN; size++) {
            for (let i = 0; i + size <= order.length; i++) {
                if (Date.now() > deadline) return order;
                const a = first(order[i]), b = last(order[i + size - 1]);
                const removed = distance(before(i), a) + distance(b, next(i + size)) - distance(before(i), next(i + size));
                let bestGain = MIN_GAIN, bestAt = -1, bestFlipped = false;
                for (let at = 0; at <= order.length; at++) {
                    if (at >= i && at <= i + size) continue;
                    const from = before(at), to = next(at), direct = distance(from, to);
                    const gain = removed + direct - distance(from, a) - distance(b, to);
                    const gainFlipped = removed + direct - distance(from, b) - distance(a, to);
                    if (gain > bestGain) { bestGain = gain; bestAt = at; bestFlipped = false; }
                    if (gainFlipped > bestGain) { bestGain = gainFlipped; bestAt = at; bestFlipped = true; }
                }
                if (bestAt >= 0) {
                    const run = order.splice(i, size);
                    if (bestFlipped) flip(run);
                    order.splice(bestAt < i ? bestAt : bestAt - size, 0, ...run);
                    gained += bestGain;
                }
            }
        }

        // Start each closed stroke at the point that is best on the way
        for (let i = 0; i < order.length; i++) {
            if (Date.now() > deadline) return order;
            const { points, closed } = strokes[order[i].index];
            if (!closed) continue;
            const from = before(i), to = next(i + 1);
            const cost = (p: XY) => distance(from, p) + distance(p, to);
            const current = cost(points[order[i].start]);
            let best = current;
            points.forEach((p, start) => {
                if (cost(p) < best - MIN_GAIN) { best = cost(p); order[i].start = start; }
            });
            gained += current - best;
        }
    }
    return order;
}
