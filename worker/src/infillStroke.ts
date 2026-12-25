import paper from 'paper';
import { CoordinateCommand } from './types';
import { InfillLine } from './infill';
import { clipSegment } from './renderer';
import { distanceBetweenPoints } from './utils';

/** A piece of outline or an infill line between two nodes, always drawn in one go */
type Edge = {
    a: number;
    b: number;
    points: CoordinateCommand[];
    /** Moves the pen without drawing, the stroke is cut here */
    lift?: boolean;
};

/** Where an infill line meets an outline, or an outline ends */
type Node = CoordinateCommand;

type OutlinePoint = { point: CoordinateCommand; node: number | null };

type CrossingsByCurve = Map<number, { time: number; node: number }[]>;

/**
 * Joins a shape's infill lines and the outlines they end on into as few strokes as possible,
 * usually one. The pen gets from one infill line to the next along the outline, so it only ever
 * draws infill lines and outline.
 *
 * Every infill line end is a node where three lines meet: the infill line and the outline to both
 * sides. A stroke can only pass through a node an even number of times, so every other piece of
 * outline is drawn twice. No piece is drawn more than that.
 *
 * Infill lines cut off by the canvas edge have no outline to follow there, so the pen is lifted.
 *
 * @returns the strokes, and the outlines no infill line ends on
 */
export function joinInfill(
    outlines: paper.Path[],
    infillLines: InfillLine[],
    canvas: paper.Size,
): { strokes: paper.Path[]; plainOutlines: paper.Path[] } {
    const nodes: Node[] = [];
    const edges: Edge[] = [];
    const addNode = (point: CoordinateCommand) => nodes.push({ x: point.x, y: point.y }) - 1;

    const crossings = new Map<paper.Path, CrossingsByCurve>();
    for (const line of infillLines) {
        const [a, b] = [line.start, line.end].map(({ point, location }) => {
            const node = addNode(point);
            if (location) {
                let byCurve = crossings.get(location.path);
                if (!byCurve) crossings.set(location.path, byCurve = new Map());
                const onCurve = byCurve.get(location.curve.index);
                const crossing = { time: location.time, node };
                if (onCurve) onCurve.push(crossing);
                else byCurve.set(location.curve.index, [crossing]);
            }
            return node;
        });
        edges.push({ a, b, points: [nodes[a], nodes[b]] });
    }

    const plainOutlines: paper.Path[] = [];
    const retraces: Edge[] = [];
    for (const outline of outlines) {
        const byCurve = crossings.get(outline);
        if (!byCurve) {
            plainOutlines.push(outline);
            continue;
        }
        for (const chain of getVisibleChains(outline, byCurve, nodes, canvas)) {
            const { pieces, closed } = splitAtNodes(chain, addNode);
            edges.push(...pieces);
            retraces.push(...chooseRetraces(pieces, closed));
        }
    }

    const strokes: paper.Path[] = [];
    for (const component of getComponents(nodes.length, edges, retraces)) {
        const joined = [...component.edges, ...dropLongestRetrace(component.edges, component.retraces)];
        joined.push(...pairOddNodes(joined, nodes));
        strokes.push(...walkEdges(joined));
    }

    return { strokes, plainOutlines };
}

/** The parts of the outline that are on the canvas, with the nodes on them */
function getVisibleChains(
    outline: paper.Path,
    byCurve: CrossingsByCurve,
    nodes: Node[],
    canvas: paper.Size,
): OutlinePoint[][] {
    const chains: OutlinePoint[][] = [];
    let chain: OutlinePoint[] | null = null;

    outline.curves.forEach((curve, i) => {
        const clipped = clipSegment(curve.point1, curve.point2, canvas.width, canvas.height);
        if (!clipped) {
            chain = null;
            return;
        }
        const [start, end] = clipped;
        if (!chain || !isSamePoint(chain[chain.length - 1].point, start)) {
            chain = [{ point: start, node: null }];
            chains.push(chain);
        }
        const onCurve = [...(byCurve.get(i) ?? [])].sort((a, b) => a.time - b.time);
        for (const { node } of onCurve) chain.push({ point: nodes[node], node });
        chain.push({ point: end, node: null });
    });

    // The outline's first point is an arbitrary place to split it
    if (chains.length > 1) {
        const first = chains[0];
        const last = chains[chains.length - 1];
        if (isSamePoint(last[last.length - 1].point, first[0].point)) {
            chains.pop();
            chains[0] = [...last, ...first];
        }
    }

    return chains;
}

/** The pieces of a chain between its nodes, in order. The ends of an open chain become nodes. */
function splitAtNodes(
    chain: OutlinePoint[],
    addNode: (point: CoordinateCommand) => number,
): { pieces: Edge[]; closed: boolean } {
    const closed = isSamePoint(chain[0].point, chain[chain.length - 1].point);
    let points = chain;
    if (closed) {
        // Start and end at the same node
        const firstNode = Math.max(0, chain.findIndex(p => p.node !== null));
        const start = { ...chain[firstNode], node: chain[firstNode].node ?? addNode(chain[firstNode].point) };
        points = [start, ...chain.slice(firstNode + 1), ...chain.slice(0, firstNode), start];
    } else {
        const withNode = (p: OutlinePoint) => ({ ...p, node: p.node ?? addNode(p.point) });
        points = [withNode(chain[0]), ...chain.slice(1, -1), withNode(chain[chain.length - 1])];
    }

    const pieces: Edge[] = [];
    let from = points[0].node!;
    let current = [points[0].point];
    for (const { point, node } of points.slice(1)) {
        current.push(point);
        if (node !== null) {
            pieces.push({ a: from, b: node, points: current });
            from = node;
            current = [point];
        }
    }
    return { pieces, closed };
}

/** Every other piece of the outline, whichever half is shorter */
function chooseRetraces(pieces: Edge[], closed: boolean): Edge[] {
    const nodeCount = closed ? pieces.length : pieces.length + 1;
    const pairCount = Math.floor(nodeCount / 2);
    const everyOther = (offset: number) => pieces.filter((_, i) => i % 2 === offset).slice(0, pairCount);

    const even = everyOther(0);
    const odd = everyOther(1);
    // On an open chain with an even number of nodes, the odd pieces would leave out both ends
    if (odd.length < pairCount) return even;
    return totalLength(even) <= totalLength(odd) ? even : odd;
}

/** Groups the edges that are connected with each other */
function getComponents(nodeCount: number, edges: Edge[], retraces: Edge[]) {
    const parents = Array.from({ length: nodeCount }, (_, i) => i);
    const find = (node: number) => {
        while (parents[node] !== node) {
            parents[node] = parents[parents[node]];
            node = parents[node];
        }
        return node;
    };
    for (const { a, b } of edges) parents[find(a)] = find(b);

    const components = new Map<number, { edges: Edge[]; retraces: Edge[] }>();
    for (const edge of edges) {
        const root = find(edge.a);
        const component = components.get(root);
        if (component) component.edges.push(edge);
        else components.set(root, { edges: [edge], retraces: [] });
    }
    for (const retrace of retraces) components.get(find(retrace.a))!.retraces.push(retrace);
    return [...components.values()];
}

/** A stroke doesn't have to end where it started, which saves one of the retraces */
function dropLongestRetrace(edges: Edge[], retraces: Edge[]): Edge[] {
    if (retraces.length === 0 || getOddNodes([...edges, ...retraces]).length > 0) return retraces;
    const longest = retraces.reduce((a, b) => (getLength(b) > getLength(a) ? b : a));
    return retraces.filter(r => r !== longest);
}

function getOddNodes(edges: Edge[]): number[] {
    const odd = new Set<number>();
    for (const { a, b } of edges) {
        for (const node of [a, b]) {
            if (!odd.delete(node)) odd.add(node);
        }
    }
    return [...odd];
}

/** Strokes start and end at the odd nodes. Connects each to a close one with a pen lift. */
function pairOddNodes(edges: Edge[], nodes: Node[]): Edge[] {
    const remaining = getOddNodes(edges);
    const lifts: Edge[] = [];
    while (remaining.length > 1) {
        const a = remaining.pop()!;
        let closest = 0;
        for (let i = 1; i < remaining.length; i++) {
            if (distanceBetweenPoints(nodes[a], nodes[remaining[i]]) < distanceBetweenPoints(nodes[a], nodes[remaining[closest]])) {
                closest = i;
            }
        }
        const [b] = remaining.splice(closest, 1);
        lifts.push({ a, b, points: [], lift: true });
    }
    return lifts;
}

/**
 * Walks connected edges, with an even number of them at every node, in a single round trip
 * (Hierholzer's algorithm) and cuts it at the pen lifts.
 */
function walkEdges(edges: Edge[]): paper.Path[] {
    const edgesAt = new Map<number, Edge[]>();
    for (const edge of edges) {
        for (const node of [edge.a, edge.b]) {
            const list = edgesAt.get(node);
            if (list) list.push(edge);
            else edgesAt.set(node, [edge]);
        }
    }

    // The same edge object is in the list twice when it's retraced, so count what's left of it
    const left = new Map<Edge, number>();
    for (const edge of edges) left.set(edge, (left.get(edge) ?? 0) + 1);

    const stack: { node: number; via: Edge | null }[] = [{ node: edges[0].a, via: null }];
    const trip: { edge: Edge; from: number }[] = [];
    while (stack.length > 0) {
        const { node, via } = stack[stack.length - 1];
        const candidates = edgesAt.get(node)!;
        let next: Edge | undefined;
        while (!next && candidates.length > 0) {
            const edge = candidates.pop()!;
            if (left.get(edge)! > 0) next = edge;
        }
        if (next) {
            left.set(next, left.get(next)! - 1);
            stack.push({ node: next.a === node ? next.b : next.a, via: next });
        } else {
            stack.pop();
            if (via) trip.push({ edge: via, from: node });
        }
    }

    // It's a round trip, so start it right after a lift to not cut a stroke in two
    const firstLift = trip.findIndex(({ edge }) => edge.lift);
    const ordered = [...trip.slice(firstLift + 1), ...trip.slice(0, firstLift + 1)];

    const strokes: CoordinateCommand[][] = [[]];
    for (const { edge, from } of ordered) {
        if (edge.lift) {
            strokes.push([]);
            continue;
        }
        const points = edge.a === from ? edge.points : [...edge.points].reverse();
        for (const point of points) appendPoint(strokes[strokes.length - 1], point);
    }

    return strokes
        .filter(points => points.length > 1)
        .map(points => new paper.Path({ segments: points.map(p => [p.x, p.y]), insert: false }));
}

/** Appends the point, extending the last line instead if it goes straight on */
function appendPoint(points: CoordinateCommand[], point: CoordinateCommand) {
    const last = points[points.length - 1];
    if (last && isSamePoint(last, point)) return;
    if (points.length > 1) {
        const previous = points[points.length - 2];
        const [ax, ay] = [last.x - previous.x, last.y - previous.y];
        const [bx, by] = [point.x - last.x, point.y - last.y];
        const lengths = Math.hypot(ax, ay) * Math.hypot(bx, by);
        if (ax * bx + ay * by > 0 && Math.abs(ax * by - ay * bx) < 1e-6 * lengths) points.pop();
    }
    points.push(point);
}

function isSamePoint(a: CoordinateCommand, b: CoordinateCommand): boolean {
    return a.x === b.x && a.y === b.y;
}

function getLength({ points }: Edge): number {
    let length = 0;
    for (let i = 1; i < points.length; i++) length += distanceBetweenPoints(points[i - 1], points[i]);
    return length;
}

function totalLength(edges: Edge[]): number {
    return edges.reduce((sum, edge) => sum + getLength(edge), 0);
}
