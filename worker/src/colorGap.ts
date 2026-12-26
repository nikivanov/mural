import paper from 'paper';
import {
    ClipType, Clipper, ClipperOffset, EndType, JoinType, PolyFillType, PolyTree, PolyType,
    type Path as ClipperPath, type Paths as ClipperPaths,
} from 'clipper-lib';
import { getOutlinePaths } from './infill';
import { updateStatusFn } from './types';

/** Clipper works with integers: 1000 per mm */
const SCALE = 1000;
/** How far rounded corners may be from a perfect arc [mm] */
const ARC_TOLERANCE = 0.05;
/** Pieces left over from cutting that are smaller than this aren't worth drawing [mm², mm] */
const MIN_PIECE_AREA = 1;
const MIN_PIECE_LENGTH = 1;
/** A shape that loses less than this wasn't really cut [mm², mm] */
const UNCHANGED = 0.01;
/** Lines are trimmed this much less than the gap, so ones exactly a gap apart stay whole [mm] */
const TRIM_SLACK = 0.05;
/** A line this many gaps long next to an outline follows it; a shorter one only crosses it */
const FOLLOWING_LENGTH = 4;

export type GapShape = {
    path: paper.PathItem;
    outlines: paper.Path[];
    /** What the infill is drawn in and which outlines it's joined to. The same as path and outlines
     *  unless the infill has to keep away from the shape's own outline or from lines over it. */
    infillPath: paper.PathItem;
    infillOutlines: paper.Path[];
    /** Has a fill, even a white one. Anything else is just a line. */
    filled: boolean;
    /** Layers are numbered lightest first; null if not drawn */
    outlineLayer: number | null;
    infillLayer: number | null;
};

/** An area lines and shapes of other layers have to stay out of */
type KeepOut = { layer: number; paths: ClipperPaths; bounds: Bounds };
type Bounds = { left: number; top: number; right: number; bottom: number };

/**
 * Moves the lines of different layers at least gap mm apart, so that their inks don't mix.
 * Expects flattened paths: shapes that don't overlap. Changes the shapes in place.
 *
 * - Where two shapes meet the lighter one is cut back: thin dark details have no width to spare.
 * - Infill stays clear of every line over it and of its own shape's outline.
 * - Where two lines cross the lighter one is interrupted.
 *
 * Shapes and lines nothing would be left of are kept as they are, overlapping.
 */
export function addColorGaps(shapes: GapShape[], gap: number, updateStatus: updateStatusFn) {
    const darkestFirst = shapes
        .filter((s) => s.outlineLayer !== null)
        .sort((a, b) => b.outlineLayer! - a.outlineLayer!);
    const areas = darkestFirst.filter((s) => s.filled);
    const lines = darkestFirst.filter((s) => !s.filled);

    const originalLines = lines.map((s) => ({ layer: s.outlineLayer!, paths: toLines(s.outlines) }));
    const originalLineBands = originalLines.map(({ layer, paths }) => keepOut(layer, expandLines(paths, gap)));

    const areaKeepOuts: KeepOut[] = [];
    areas.forEach((shape, i) => {
        updateStatus(`Separating colors: ${i + 1} / ${areas.length}`);
        const layer = shape.outlineLayer!;
        const region = toRegion(shape.path);
        const cutters = overlapping(areaKeepOuts, region).filter((k) => k.layer !== layer).map((k) => k.paths);
        if (!isInfilledToOutline(shape)) {
            const near = expandLines(toLines(shape.outlines), gap);
            const nearBounds = getBounds(near);
            originalLines.forEach((line, l) => {
                if (line.layer === layer || !intersects(originalLineBands[l].bounds, nearBounds)) return;
                const following = clipLines(line.paths, near, ClipType.ctIntersection)
                    .filter((piece) => getLength(piece) > FOLLOWING_LENGTH * gap);
                if (following.length > 0) cutters.push(expandLines(following, gap));
            });
        }
        const cut = cutRegion(region, cutters);
        if (cut) {
            shape.path = shape.infillPath = toPaperPath(cut);
            shape.outlines = shape.infillOutlines = getOutlinePaths(shape.path);
        }
        areaKeepOuts.push(keepOut(layer, expandRegion(cut ?? region, gap)));
    });

    updateStatus('Separating lines');
    const lineKeepOuts: KeepOut[] = [];
    for (const shape of darkestFirst) {
        if (isInfilledToOutline(shape)) continue;
        const layer = shape.outlineLayer!;
        const paths = toLines(shape.outlines);
        const cutters = overlapping(lineKeepOuts, paths).filter((k) => k.layer !== layer).map((k) => k.paths);
        const trimmed = trimLines(paths, cutters);
        if (trimmed) shape.outlines = trimmed.map(toPaperLine);
        lineKeepOuts.push(keepOut(layer, expandLines(trimmed ?? paths, gap - TRIM_SLACK)));
    }

    const lineBands = lines.map((s) => keepOut(s.outlineLayer!, expandLines(toLines(s.outlines), gap)));
    areas.forEach((shape, i) => {
        if (shape.infillLayer === null) return;
        updateStatus(`Separating infill: ${i + 1} / ${areas.length}`);
        const region = toRegion(shape.path);
        const cutters = overlapping(lineBands, region).filter((k) => k.layer !== shape.infillLayer).map((k) => k.paths);
        if (!isInfilledToOutline(shape)) cutters.push(expandLines(toLines(getOutlinePaths(shape.path)), gap));
        const cut = cutRegion(region, cutters);
        if (cut) {
            shape.infillPath = toPaperPath(cut);
            shape.infillOutlines = getOutlinePaths(shape.infillPath);
        }
    });
}

/** The outline is drawn along with the infill, in the same color */
function isInfilledToOutline(shape: GapShape): boolean {
    return shape.infillLayer !== null && shape.infillLayer === shape.outlineLayer;
}

/** The region without the cutters; null if it's not affected or nothing worth drawing would be left */
function cutRegion(region: ClipperPaths, cutters: ClipperPaths[]): ClipperPaths | null {
    if (cutters.length === 0) return null;
    const clipper = new Clipper();
    clipper.AddPaths(region, PolyType.ptSubject, true);
    for (const cutter of cutters) clipper.AddPaths(cutter, PolyType.ptClip, true);
    const result: ClipperPaths = [];
    clipper.Execute(ClipType.ctDifference, result, PolyFillType.pftNonZero, PolyFillType.pftNonZero);

    if (getArea(region) - getArea(result) < UNCHANGED) return null;
    const pieces = result.filter((p) => Math.abs(Clipper.Area(p)) / SCALE ** 2 >= MIN_PIECE_AREA);
    return pieces.length > 0 ? pieces : null;
}

/** The lines outside the cutters; null if they're not affected or nothing worth drawing would be left */
function trimLines(lines: ClipperPaths, cutters: ClipperPaths[]): ClipperPaths | null {
    if (cutters.length === 0) return null;
    const result = clipLines(lines, cutters.flat(), ClipType.ctDifference);
    const totalLength = (paths: ClipperPaths) => paths.reduce((sum, p) => sum + getLength(p), 0);
    if (totalLength(lines) - totalLength(result) < UNCHANGED) return null;
    const pieces = joinEnds(result).filter((p) => getLength(p) >= MIN_PIECE_LENGTH);
    return pieces.length > 0 ? pieces : null;
}

function clipLines(lines: ClipperPaths, clip: ClipperPaths, type: ClipType): ClipperPaths {
    const clipper = new Clipper();
    clipper.AddPaths(lines, PolyType.ptSubject, false);
    clipper.AddPaths(clip, PolyType.ptClip, true);
    const tree = new PolyTree();
    clipper.Execute(type, tree, PolyFillType.pftNonZero, PolyFillType.pftNonZero);
    return Clipper.OpenPathsFromPolyTree(tree);
}

/** Joins lines that continue each other, e.g. where a closed outline starts and ends */
function joinEnds(lines: ClipperPaths): ClipperPaths {
    const same = (a: ClipperPath[0], b: ClipperPath[0]) => a.X === b.X && a.Y === b.Y;
    const joined: ClipperPaths = [];
    for (const line of lines) {
        let current = line;
        for (let i = 0; i < joined.length; i++) {
            const other = joined[i];
            const [start, end] = [current[0], current[current.length - 1]];
            const [otherStart, otherEnd] = [other[0], other[other.length - 1]];
            if (same(otherEnd, start)) current = [...other, ...current.slice(1)];
            else if (same(end, otherStart)) current = [...current, ...other.slice(1)];
            else if (same(otherEnd, end)) current = [...other, ...[...current].reverse().slice(1)];
            else if (same(otherStart, start)) current = [...[...other].reverse(), ...current.slice(1)];
            else continue;
            joined.splice(i, 1);
            i = -1;
        }
        joined.push(current);
    }
    return joined;
}

function expandRegion(region: ClipperPaths, distance: number): ClipperPaths {
    return offset(region, distance, EndType.etClosedPolygon);
}

/** The area within the distance of the lines */
function expandLines(lines: ClipperPaths, distance: number): ClipperPaths {
    return offset(lines, distance, EndType.etOpenRound);
}

function offset(paths: ClipperPaths, distance: number, endType: EndType): ClipperPaths {
    const clipperOffset = new ClipperOffset(2, ARC_TOLERANCE * SCALE);
    clipperOffset.AddPaths(paths, JoinType.jtRound, endType);
    const result: ClipperPaths = [];
    clipperOffset.Execute(result, distance * SCALE);
    return result;
}

function toClipperPath(path: paper.Path): ClipperPath {
    return path.segments.map(({ point }) => ({ X: Math.round(point.x * SCALE), Y: Math.round(point.y * SCALE) }));
}

/** Closed outlines become lines that end where they start */
function toLines(outlines: paper.Path[]): ClipperPaths {
    return outlines.map((outline) => {
        const line = toClipperPath(outline);
        return outline.closed ? [...line, { ...line[0] }] : line;
    });
}

/** The inside of the shape, with holes wound the other way around */
function toRegion(path: paper.PathItem): ClipperPaths {
    const fillType = path.fillRule === 'evenodd' ? PolyFillType.pftEvenOdd : PolyFillType.pftNonZero;
    return Clipper.SimplifyPolygons(getOutlinePaths(path).map(toClipperPath), fillType);
}

function toPaperPath(region: ClipperPaths): paper.CompoundPath {
    const children = region.map((p) => new paper.Path({ segments: toSegments(p), closed: true, insert: false }));
    return new paper.CompoundPath({ children, insert: false });
}

function toPaperLine(line: ClipperPath): paper.Path {
    return new paper.Path({ segments: toSegments(line), insert: false });
}

function toSegments(path: ClipperPath): number[][] {
    return path.map(({ X, Y }) => [X / SCALE, Y / SCALE]);
}

function keepOut(layer: number, paths: ClipperPaths): KeepOut {
    return { layer, paths, bounds: getBounds(paths) };
}

function overlapping(keepOuts: KeepOut[], paths: ClipperPaths): KeepOut[] {
    const bounds = getBounds(paths);
    return keepOuts.filter((k) => intersects(k.bounds, bounds));
}

function getBounds(paths: ClipperPaths): Bounds {
    const bounds = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
    for (const path of paths) {
        for (const { X, Y } of path) {
            bounds.left = Math.min(bounds.left, X);
            bounds.top = Math.min(bounds.top, Y);
            bounds.right = Math.max(bounds.right, X);
            bounds.bottom = Math.max(bounds.bottom, Y);
        }
    }
    return bounds;
}

function intersects(a: Bounds, b: Bounds): boolean {
    return a.left <= b.right && b.left <= a.right && a.top <= b.bottom && b.top <= a.bottom;
}

/** In mm², holes subtracted */
function getArea(region: ClipperPaths): number {
    return Math.abs(region.reduce((sum, p) => sum + Clipper.Area(p), 0)) / SCALE ** 2;
}

/** In mm */
function getLength(line: ClipperPath): number {
    let length = 0;
    for (let i = 1; i < line.length; i++) length += Math.hypot(line[i].X - line[i - 1].X, line[i].Y - line[i - 1].Y);
    return length / SCALE;
}
