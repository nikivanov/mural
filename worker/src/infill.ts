import paper from 'paper';
import { InfilledPath } from './types';
import { joinInfill } from './infillStroke';

const infillAngle = Math.PI / 4;

/** Crosshatch lines covering the whole view, to be cut down to each shape */
export type InfillLines = {
    lines: paper.Path.Line[];
    /** Shorter pieces aren't worth lowering the pen for */
    minLength: number;
    boundsPath: paper.Path;
};

/** One end of an infill line */
export type InfillLineEnd = {
    point: paper.Point;
    /** Where on the shape's outline it is, null if the line is cut off by the canvas edge */
    location: paper.CurveLocation | null;
};

export type InfillLine = { start: InfillLineEnd; end: InfillLineEnd };

/** Outlines this close to the canvas edge [mm] still count as the end of an infill line */
const OUTLINE_TOLERANCE = 1e-3;

/** @param infillSpacing distance between neighboring lines in mm, null for no lines */
export function buildInfillLines(infillSpacing: number | null): InfillLines {
    const view = paper.project.view;
    const xOffset = view.size.height * Math.tan(infillAngle);
    const lines: paper.Path.Line[] = [];

    let minLength = 1000;
    if (infillSpacing !== null) {
        minLength = Math.floor(infillSpacing);
        const infillXSpacing = infillSpacing * Math.sqrt(2);
        for (let currentX = -xOffset; currentX < view.size.width; currentX = currentX + infillXSpacing) {
            lines.push(new paper.Path.Line({x: currentX, y: 0}, {x: currentX + xOffset, y: view.size.height}));
            lines.push(new paper.Path.Line({x: currentX, y: view.size.height}, {x: currentX + xOffset, y: 0}));
        }
    }

    return { lines, minLength, boundsPath: new paper.Path.Rectangle(view.bounds) };
}

/** The closed and open subpaths that make up the shape's outline */
export function getOutlinePaths(path: paper.PathItem): paper.Path[] {
    if (path instanceof paper.Path) {
        return path.firstSegment && path.lastSegment ? [path] : [];
    } else if (path instanceof paper.CompoundPath) {
        return unwrapCompoundPath(path).filter(p => p.firstSegment && p.lastSegment);
    }
    throw new Error("Path item is neither a Path or CompoundPath");
}

/**
 * The crosshatch lines cut down to the inside of the shape
 * @param onProgress called with whole percents as they change; a large shape with many holes takes a while
 */
export function getInfillLines(
    path: paper.PathItem,
    infill: InfillLines,
    onProgress?: (percent: number) => void,
): InfillLine[] {
    const { lines, minLength, boundsPath } = infill;
    const infillLines: InfillLine[] = [];

    const touching = lines.filter(line => canTouch(line, path.bounds));
    let lastPercent = 0;
    for (const [i, line] of touching.entries()) {
        const percent = Math.floor((i / touching.length) * 100);
        if (percent !== lastPercent) {
            lastPercent = percent;
            onProgress?.(percent);
        }

        const outlineIntersections = path.getIntersections(line);
        const intersections = [...outlineIntersections, ...boundsPath.getIntersections(line)].filter(i => i.point.isInside(boundsPath.bounds));

        intersections.sort((a, b) => a.point.x - b.point.x);

        const toLineEnd = (point: paper.Point): InfillLineEnd => {
            const location = outlineIntersections.find(i => i.point.getDistance(point) < OUTLINE_TOLERANCE);
            return { point, location: location ?? null };
        };

        let currentLineGroup: paper.Point[] = [];
        function saveCurrentLineAsPath() {
            if (currentLineGroup.length > 1) {
                const start = currentLineGroup[0];
                const end = currentLineGroup[currentLineGroup.length - 1];
                if (start.getDistance(end) > minLength) {
                    infillLines.push({ start: toLineEnd(start), end: toLineEnd(end) });
                }
            }
        }

        for (const intersection of intersections) {
            if (currentLineGroup.length === 0) {
                currentLineGroup.push(intersection.point);
            } else {
                const previousPoint = currentLineGroup[currentLineGroup.length - 1];
                const thisPoint = intersection.point;
                const midPoint = getMidPoint(previousPoint, thisPoint);
                if (path.contains(midPoint)) {
                    currentLineGroup.push(thisPoint);
                } else {
                    saveCurrentLineAsPath();
                    currentLineGroup = [thisPoint];
                }
            }
        }
        saveCurrentLineAsPath();
    }

    return infillLines;
}

/** Whether the line comes near the rectangle, extended beyond its ends. Finding the actual intersections is much slower. */
function canTouch(line: paper.Path.Line, { left, top, right, bottom }: paper.Rectangle): boolean {
    const { x, y } = line.firstSegment.point;
    const dx = line.lastSegment.point.x - x;
    const dy = line.lastSegment.point.y - y;
    const sides = [[left, top], [right, top], [right, bottom], [left, bottom]]
        .map(([cornerX, cornerY]) => (dx * (cornerY - y) - dy * (cornerX - x)) / line.length);
    return Math.min(...sides) <= OUTLINE_TOLERANCE && Math.max(...sides) >= -OUTLINE_TOLERANCE;
}

export function generateInfills(pathsToInfill: paper.PathItem[], infillSpacing: number | null): InfilledPath[] {
    const infill = buildInfillLines(infillSpacing);

    const infilledPaths = pathsToInfill.map(path => {
        if (path.fillColor && path.fillColor.toCSS(true) === '#ffffff' && !path.strokeColor) {
            return null;
        }

        const outlinePaths = getOutlinePaths(path);
        const infillLines = !path.fillColor || path.fillColor.toCSS(true) !== '#ffffff'
            ? getInfillLines(path, infill)
            : [];
        const { strokes, plainOutlines } = joinInfill(outlinePaths, infillLines, paper.project.view.size);

        const infilledPath: InfilledPath = {
            originalPath: path,
            strokes: [...strokes, ...plainOutlines],
        };

        return infilledPath;
    }).filter((ip) => !!ip) as InfilledPath[];

    return infilledPaths;
}

function getMidPoint(point1: paper.Point, point2: paper.Point): paper.Point {
    return new paper.Point(
        point1.x + (point2.x - point1.x) / 2,
        point1.y + (point2.y - point1.y) / 2,
    );
}

function unwrapCompoundPath(path: paper.CompoundPath) {
    const paths: paper.Path[] = [];
    for (const child of path.children) {
        if (child instanceof paper.Path) {
            paths.push(child);
        } else if (child instanceof paper.CompoundPath) {
            paths.push(...unwrapCompoundPath(child));
        }
    }

    return paths;
}
