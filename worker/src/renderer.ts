import { Command, CoordinateCommand, Placement } from './types';
import paper from 'paper';

const EDGE_EPSILON = 1e-6;

export function renderPathsToCommands(paths: paper.Path[], width: number, height: number): Command[] {
    const commands: Command[] = [];
    for (const p of paths) {
        if (p.segments.length < 2) {
            continue;
        }

        const points = p.segments.map(s => s.point);
        if (p.closed) {
            points.push(p.firstSegment.point);
        }

        let penDownAt: CoordinateCommand | null = null;
        for (let i = 0; i < points.length - 1; i++) {
            const clipped = clipSegment(points[i], points[i + 1], width, height);
            if (!clipped) {
                penDownAt = null;
                continue;
            }

            const [start, end] = clipped;
            if (!penDownAt || penDownAt.x !== start.x || penDownAt.y !== start.y) {
                commands.push('p0', start, 'p1');
            }
            commands.push(end);
            penDownAt = end;
        }
    }

    return commands;
}

/**
 * Liang–Barsky clip of segment a→b against [0, width] × [0, height].
 * Returns the visible portion, or null if none of it is on the canvas.
 */
export function clipSegment(
    a: CoordinateCommand,
    b: CoordinateCommand,
    width: number,
    height: number,
): [CoordinateCommand, CoordinateCommand] | null {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    let t0 = 0;
    let t1 = 1;

    const edges: [number, number][] = [
        [-dx, a.x + EDGE_EPSILON],
        [dx, width + EDGE_EPSILON - a.x],
        [-dy, a.y + EDGE_EPSILON],
        [dy, height + EDGE_EPSILON - a.y],
    ];

    for (const [p, q] of edges) {
        if (p === 0) {
            if (q < 0) return null;
        } else {
            const t = q / p;
            if (p < 0) {
                if (t > t1) return null;
                if (t > t0) t0 = t;
            } else {
                if (t < t0) return null;
                if (t < t1) t1 = t;
            }
        }
    }

    const at = (t: number): CoordinateCommand => {
        // use the exact endpoints when unclipped so consecutive segments join without a pen lift
        const pt = t === 0 ? a : t === 1 ? b : { x: a.x + t * dx, y: a.y + t * dy };
        return { x: clamp(pt.x, 0, width), y: clamp(pt.y, 0, height) };
    };

    return [at(t0), at(t1)];
}

function clamp(v: number, min: number, max: number): number {
    return Math.min(max, Math.max(min, v));
}

/**
 * Shifts commands from drawing coordinates into drawing-area coordinates and keeps them
 * inside the area: pen-down segments are clipped to [0, areaWidth] × [0, height] (lifting
 * the pen where they leave the area) and pen-up travel targets are clamped into it.
 * Without a placement the commands are returned unchanged.
 */
export function placeCommands(
    commands: Command[],
    placement: Placement | undefined,
    width: number,
    height: number,
): { commands: Command[]; width: number; height: number } {
    if (!placement) {
        return { commands, width, height };
    }

    const areaWidth = placement.areaWidth;
    const areaHeight = placement.maxHeight != null ? Math.min(height, placement.maxHeight) : height;
    const clampPoint = (p: CoordinateCommand): CoordinateCommand => ({
        x: clamp(p.x, 0, areaWidth),
        y: clamp(p.y, 0, areaHeight),
    });
    const isInside = (p: CoordinateCommand) => p.x >= 0 && p.x <= areaWidth && p.y >= 0 && p.y <= areaHeight;
    const samePoint = (a: CoordinateCommand | null, b: CoordinateCommand) => !!a && a.x === b.x && a.y === b.y;

    const out: Command[] = [];
    let penDown = false;            // pen state requested by the input
    let emittedPenDown = true;      // pen state in the output; unknown at the start, so the first lift is always emitted
    let position: CoordinateCommand | null = null;  // unclipped position, area coordinates
    let lastEmitted: CoordinateCommand | null = null;

    const liftPen = () => {
        if (emittedPenDown) {
            out.push('p0');
            emittedPenDown = false;
        }
    };

    for (const cmd of commands) {
        if (cmd === 'p0') {
            penDown = false;
            liftPen();
        } else if (cmd === 'p1') {
            penDown = true;
            // lower right away when we're inside the area so single dots survive
            if (position && isInside(position) && samePoint(lastEmitted, position)) {
                out.push('p1');
                emittedPenDown = true;
            }
        } else if (typeof cmd === 'string') {
            out.push(cmd);
        } else {
            const target = { x: cmd.x + placement.offsetX, y: cmd.y };
            if (!penDown || !position) {
                liftPen();
                const clamped = clampPoint(target);
                out.push(clamped);
                lastEmitted = clamped;
            } else {
                const clipped = clipSegment(position, target, areaWidth, areaHeight);
                if (clipped) {
                    const [start, end] = clipped;
                    if (!samePoint(lastEmitted, start)) {
                        liftPen();
                        out.push(start);
                    }
                    if (!emittedPenDown) {
                        out.push('p1');
                        emittedPenDown = true;
                    }
                    out.push(end);
                    lastEmitted = end;
                } else {
                    liftPen();
                }
            }
            position = target;
        }
    }

    return { commands: out, width: areaWidth, height: areaHeight };
}
