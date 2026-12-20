import paper from 'paper';
import { InfilledPath, RequestTypes, updateStatusFn } from './types';
import { importSvgPaths, infilledPathsToCommands } from './toCommands';
import { buildInfillLines, getInfillPaths, getOutlinePaths } from './infill';
import { renderCommandsToSvgJson } from './toSvgJson';
import { groupColors, isPaperColor, paperColorToHex } from './color';

export type SvgColorChannelResult = {
    /** The color the layer is drawn in, 6 lowercase hex digits; also the layer's id */
    id: string;
    color: string;
    /** The SVG's colors merged into this layer, heaviest first */
    members: string[];
    commands: string[];
    svgJson: string;
    distance: number;
    drawDistance: number;
    penLiftCount: number;
};

export type SvgMulticolorResult = {
    channels: SvgColorChannelResult[];
    /** Distinct colors the SVG draws with, before merging */
    sourceColorCount: number;
};

/** Roughly how much drawing a fill of this area takes, compared with an outline's length */
const AREA_WEIGHT = 1 / 5;

type ColoredPath = {
    path: paper.PathItem;
    outlines: paper.Path[];
    /** The color the outline is drawn in, null if it isn't drawn */
    outlineColor: string | null;
    /** The color the infill is drawn in, null if there's no infill */
    infillColor: string | null;
};

function hasVisibleStroke(path: paper.PathItem): boolean {
    return !!path.strokeColor && (path.strokeWidth ?? 0) > 0;
}

/**
 * Draws the SVG as one layer per color. The outline of a shape is drawn in its stroke color, or
 * in its fill color when it has no stroke (or a white one); its infill is drawn in its fill color.
 * White is the paper and never drawn. Colors closer than the merge threshold share a layer.
 */
export function renderSvgMulticolor(
    request: RequestTypes.RenderSvgMulticolorRequest,
    updateStatus: updateStatusFn,
): SvgMulticolorResult {
    const threshold = request.mergeColors ? request.mergeThreshold : null;
    const paths = importSvgPaths(request, updateStatus);

    updateStatus('Sorting colors');
    const visible = (hex: string | null) => (hex && !isPaperColor(hex, threshold) ? hex : null);
    const weights = new Map<string, number>();
    const addWeight = (hex: string, weight: number) => weights.set(hex, (weights.get(hex) ?? 0) + weight);

    const colored: ColoredPath[] = [];
    for (const path of paths) {
        const stroke = hasVisibleStroke(path) ? visible(paperColorToHex(path.strokeColor)) : null;
        const fill = visible(paperColorToHex(path.fillColor));
        const outlineColor = stroke ?? fill;
        const infillColor = request.infillDensity > 0 ? fill : null;
        if (!outlineColor && !infillColor) continue;

        const outlines = getOutlinePaths(path);
        if (outlineColor) addWeight(outlineColor, outlines.reduce((sum, o) => sum + o.length, 0));
        if (infillColor) addWeight(infillColor, Math.abs((path as paper.Path).area ?? 0) * AREA_WEIGHT);
        colored.push({ path, outlines, outlineColor, infillColor });
    }

    const groups = groupColors(weights, threshold);
    const groupOf = new Map<string, string>();
    for (const g of groups) for (const m of g.members) groupOf.set(m, g.id);

    const entries = new Map<string, InfilledPath[]>(groups.map((g) => [g.id, []]));
    const infill = request.infillDensity > 0 ? buildInfillLines(request.infillDensity) : null;
    colored.forEach((cp, i) => {
        if (i % 50 === 0) updateStatus(`Splitting colors: ${i + 1} / ${colored.length}`);
        const outlineGroup = cp.outlineColor ? groupOf.get(cp.outlineColor) ?? null : null;
        const infillGroup = cp.infillColor ? groupOf.get(cp.infillColor) ?? null : null;
        const infillPaths = infill && infillGroup ? getInfillPaths(cp.path, infill) : [];

        if (outlineGroup && outlineGroup === infillGroup) {
            entries.get(outlineGroup)!.push({ originalPath: cp.path, outlinePaths: cp.outlines, infillPaths });
            return;
        }
        if (outlineGroup) {
            entries.get(outlineGroup)!.push({ originalPath: cp.path, outlinePaths: cp.outlines, infillPaths: [] });
        }
        if (infillGroup) {
            // Without its outline in this layer, each infill line is a path of its own, so the
            // optimizer can still order them by distance
            const list = entries.get(infillGroup)!;
            for (const line of infillPaths) list.push({ originalPath: cp.path, outlinePaths: [line], infillPaths: [] });
        }
    });

    const channels = groups.map((g, i): SvgColorChannelResult => {
        const prefix = `Color ${i + 1} / ${groups.length}: `;
        const status = (s: string) => updateStatus(prefix + s);
        const result = infilledPathsToCommands(entries.get(g.id)!, request, status);
        const svgJson = renderCommandsToSvgJson(result.commands, result.width, result.height, status);
        return {
            id: g.id,
            color: `#${g.id}`,
            members: g.members,
            commands: result.commands,
            svgJson,
            distance: result.distance,
            drawDistance: result.drawDistance,
            penLiftCount: result.penLiftCount,
        };
    });

    return { channels, sourceColorCount: weights.size };
}
