import { Command, Placement, RequestTypes, updateStatusFn } from './types';
import { trimCommands } from './trimmer';
import { placeCommands } from './renderer';
import { dedupeCommands } from './deduplicator';
import { measureDistance } from './measurer';
import { renderCommandsToSvgJson } from './toSvgJson';
import { createRasterField, RasterField } from './rasterField';

/**
 * Clip parametric line P(t) = (ox + t*dx, oy + t*dy) to the rectangle
 * [0, w] × [0, h]. Returns the [tMin, tMax] interval, or null if no intersection.
 */
function clipLine(
    ox: number, oy: number, dx: number, dy: number,
    w: number, h: number,
): { tMin: number; tMax: number } | null {
    let tMin = -Infinity, tMax = Infinity;

    if (Math.abs(dx) < 1e-9) {
        if (ox < 0 || ox > w) return null;
    } else {
        const t1 = (0 - ox) / dx;
        const t2 = (w - ox) / dx;
        tMin = Math.max(tMin, Math.min(t1, t2));
        tMax = Math.min(tMax, Math.max(t1, t2));
    }

    if (Math.abs(dy) < 1e-9) {
        if (oy < 0 || oy > h) return null;
    } else {
        const t1 = (0 - oy) / dy;
        const t2 = (h - oy) / dy;
        tMin = Math.max(tMin, Math.min(t1, t2));
        tMax = Math.min(tMax, Math.max(t1, t2));
    }

    if (tMin >= tMax - 1e-9) return null;
    return { tMin, tMax };
}

export type ZigZagOpts = {
    widthMm: number;
    heightMm: number;
    homeX: number;
    homeY: number;
    lineSpacing: number;
    amplitude: number;
    /** Scan line angle in degrees */
    angle: number;
    continuousPath: boolean;
    liftOnTransparent: boolean;
    /** Lift the pen wherever darkness is below this (0..1). Undefined = never. */
    liftBelow?: number;
    imageLeft: number;
    imageTop: number;
    imageRight: number;
    imageBottom: number;
    /** Prefix for status messages */
    statusPrefix?: string;
};

export type FinalizedCommands = {
    commands: string[];
    svgJson: string;
    distance: number;
    drawDistance: number;
    penLiftCount: number;
};

/**
 * Generates zig-zag scan lines over the field in drawing coordinates, starting from home.
 * Placement, trimming and measuring are left to finalizeCommands.
 */
export function generateZigZagRaw(field: RasterField, opts: ZigZagOpts, updateStatus: updateStatusFn): Command[] {
    const { widthMm, heightMm, homeX, homeY, lineSpacing, amplitude, angle, continuousPath, liftOnTransparent, liftBelow, imageLeft, imageTop, imageRight, imageBottom } = opts;
    const statusPrefix = opts.statusPrefix ?? '';
    const liftOnLight = liftBelow !== undefined;
    // A lone sample would only make a dot; skip those when lifting on light areas.
    const minSegmentPoints = liftOnLight ? 2 : 1;

    const angleRad = (angle * Math.PI) / 180;
    // lineDir: direction along the scan line
    // perpDir: direction between scan lines (zig-zag displacement direction)
    const lineDx = Math.cos(angleRad);
    const lineDy = Math.sin(angleRad);
    const perpDx = -Math.sin(angleRad);
    const perpDy = Math.cos(angleRad);

    // Project canvas corners onto perpDir to find the full perpendicular coverage
    const corners = [[0, 0], [widthMm, 0], [widthMm, heightMm], [0, heightMm]];
    const projections = corners.map(([cx, cy]) => cx * perpDx + cy * perpDy);
    const dMin = Math.min(...projections);
    const dMax = Math.max(...projections);

    const numLines = Math.ceil((dMax - dMin) / lineSpacing) + 1;
    const rawCommands: Command[] = [];
    let penDown = false;
    let lastPenPos: { x: number; y: number } | null = null;
    let drawnLineCount = 0; // counts only lines that survive all skips

    rawCommands.push('p0');
    rawCommands.push({ x: homeX, y: homeY });

    for (let lineIdx = 0; lineIdx < numLines; lineIdx++) {
        updateStatus(`${statusPrefix}Generating line ${lineIdx + 1} of ${numLines}`);

        const d = dMin + lineIdx * lineSpacing;

        // Origin of this scan line: d * perpDir
        const ox = d * perpDx;
        const oy = d * perpDy;

        const clip = clipLine(ox, oy, lineDx, lineDy, widthMm, heightMm);
        if (!clip) continue;

        const { tMin, tMax } = clip;

        const points: { x: number; y: number }[] = [];
        const rawPoints: { x: number; y: number }[] = []; // unclamped, used for boundary trimming

        // 1 mm footprint = the sample step, so each sample averages the ink area it covers.
        const samplePixel = (x_mm: number, y_mm: number): { darkness: number; alpha: number } => ({
            darkness: field.darknessAt(x_mm, y_mm, 1),
            alpha: field.alphaAt(x_mm, y_mm),
        });

        const lifts: boolean[] = []; // true where the pen must be up

        // AM-only: fixed 1 mm steps, triangle wave.
        const numSamples = Math.ceil(tMax - tMin) + 1;
        for (let j = 0; j < numSamples; j++) {
            const t = Math.min(tMin + j, tMax);
            const x_mm = ox + t * lineDx;
            const y_mm = oy + t * lineDy;
            const { darkness, alpha } = samplePixel(x_mm, y_mm);
            lifts.push((liftOnTransparent && alpha === 0) || (liftOnLight && darkness < liftBelow!));
            const sign = j % 2 === 0 ? 1 : -1;
            const rawX = x_mm + sign * darkness * amplitude * perpDx;
            const rawY = y_mm + sign * darkness * amplitude * perpDy;
            rawPoints.push({ x: rawX, y: rawY });
            points.push({
                x: Math.max(imageLeft, Math.min(imageRight, rawX)),
                y: Math.max(imageTop, Math.min(imageBottom, rawY)),
            });
        }

        // Trim leading/trailing points where the unclamped displacement exits the image
        // bounds. Using rawPoints (not points) is essential: clamped points always satisfy
        // the bounds check, so trimming against them is a no-op — which causes clamped
        // endpoint clusters to form a visible perimeter line at non-0/90° angles.
        let bFirst = 0;
        let bLast = points.length - 1;
        while (bFirst <= bLast && (rawPoints[bFirst].x < imageLeft || rawPoints[bFirst].x > imageRight || rawPoints[bFirst].y < imageTop || rawPoints[bFirst].y > imageBottom)) bFirst++;
        while (bLast >= bFirst && (rawPoints[bLast].x < imageLeft || rawPoints[bLast].x > imageRight || rawPoints[bLast].y < imageTop || rawPoints[bLast].y > imageBottom)) bLast--;
        if (bFirst > bLast) continue; // entire line outside image — skip

        let activePoints = points.slice(bFirst, bLast + 1);
        let activeLifts = lifts.slice(bFirst, bLast + 1);

        // Boustrophedon: reverse every other *drawn* line to minimise pen travel.
        // Must use drawnLineCount, not lineIdx — skipped lines still increment lineIdx
        // and would corrupt the even/odd pattern (especially visible at non-zero angles).
        if (drawnLineCount % 2 !== 0) {
            activePoints.reverse();
            activeLifts.reverse();
        }
        drawnLineCount++;

        // Split the line into sub-segments wherever the pen has to lift
        // (fully transparent pixels, or light areas when liftBelow is set).
        const segments: { x: number; y: number }[][] = [];
        if (liftOnTransparent || liftOnLight) {
            let current: { x: number; y: number }[] = [];
            for (let i = 0; i < activePoints.length; i++) {
                if (activeLifts[i]) {
                    if (current.length >= minSegmentPoints) segments.push(current);
                    current = [];
                } else {
                    current.push(activePoints[i]);
                }
            }
            if (current.length >= minSegmentPoints) segments.push(current);
        } else {
            segments.push(activePoints);
        }
        if (segments.length === 0) continue;

        for (let si = 0; si < segments.length; si++) {
            const seg = segments[si];
            const gapTooBig = lastPenPos !== null
                && Math.hypot(seg[0].x - lastPenPos.x, seg[0].y - lastPenPos.y) > 2 * lineSpacing;

            if (continuousPath && si === 0 && penDown && !gapTooBig) {
                for (const pt of seg) rawCommands.push({ x: pt.x, y: pt.y });
            } else if (continuousPath && si === 0 && !penDown) {
                rawCommands.push({ x: seg[0].x, y: seg[0].y });
                rawCommands.push('p1');
                penDown = true;
                for (let k = 1; k < seg.length; k++) rawCommands.push({ x: seg[k].x, y: seg[k].y });
            } else {
                // Non-continuous, gap too large, or segment after a lift.
                if (penDown) { rawCommands.push('p0'); penDown = false; }
                rawCommands.push({ x: seg[0].x, y: seg[0].y });
                rawCommands.push('p1');
                penDown = true;
                for (let k = 1; k < seg.length; k++) rawCommands.push({ x: seg[k].x, y: seg[k].y });
            }
            lastPenPos = seg[seg.length - 1];
        }
    }

    rawCommands.push('p0');
    return rawCommands;
}

/** Places raw commands in the drawing area, cleans them up, adds the header and renders the preview. */
export function finalizeCommands(
    rawCommands: Command[],
    placement: Placement | undefined,
    widthMm: number,
    heightMm: number,
    updateStatus: updateStatusFn,
): FinalizedCommands {
    const placed = placeCommands(rawCommands, placement, widthMm, heightMm);
    const trimmed = trimCommands(placed.commands);
    const deduped = dedupeCommands(trimmed);

    deduped.unshift(`h${+placed.height.toFixed(1)}`);
    const distances = measureDistance(deduped);
    const totalDistance = +distances.totalDistance.toFixed(1);
    deduped.unshift(`d${totalDistance}`);

    const commandStrings = deduped.map((c) =>
        typeof c === 'string' ? c : `${c.x} ${c.y}`,
    );

    const svgJson = renderCommandsToSvgJson(commandStrings, placed.width, placed.height, updateStatus);

    return {
        commands: commandStrings,
        svgJson,
        distance: totalDistance,
        drawDistance: +distances.drawDistance.toFixed(1),
        penLiftCount: distances.penLiftCount,
    };
}

export function renderRasterZigZag(
    request: RequestTypes.RenderRasterZigZagRequest,
    updateStatus: updateStatusFn,
): FinalizedCommands {
    const { imageData, widthMm, heightMm, brightness, contrast, blackPoint, whitePoint, gamma } = request;

    updateStatus('Sampling image');
    const field = createRasterField(imageData, widthMm, heightMm, { brightness, contrast, blackPoint, whitePoint, gamma });
    const raw = generateZigZagRaw(field, request, updateStatus);
    return finalizeCommands(raw, request.placement, widthMm, heightMm, updateStatus);
}
