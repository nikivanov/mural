import paper from 'paper';
import { InfilledPath, RequestTypes, updateStatusFn } from './types';
import { importSvgPaths, infilledPathsToCommands } from './toCommands';
import { buildInfillLines, getInfillLines, getOutlinePaths } from './infill';
import { joinInfill } from './infillStroke';
import { renderCommandsToSvgJson } from './toSvgJson';
import { addColorGaps, GapShape } from './colorGap';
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
 * in its fill color when it has no stroke (or a white one); its infill is drawn in its fill color,
 * along with the outline that joins the infill lines.
 * White is the paper and never drawn. Colors closer than the merge threshold share a layer.
 * With a color gap, lines of different layers are kept that far apart.
 */
export function renderSvgMulticolor(
    request: RequestTypes.RenderSvgMulticolorRequest,
    updateStatus: updateStatusFn,
): SvgMulticolorResult {
    const threshold = request.mergeColors ? request.mergeThreshold : null;
    const paths = importSvgPaths(request, false, updateStatus);

    updateStatus('Sorting colors');
    const visible = (hex: string | null) => (hex && !isPaperColor(hex, threshold) ? hex : null);
    const weights = new Map<string, number>();
    const addWeight = (hex: string, weight: number) => weights.set(hex, (weights.get(hex) ?? 0) + weight);

    const colored: ColoredPath[] = [];
    for (const path of paths) {
        const stroke = hasVisibleStroke(path) ? visible(paperColorToHex(path.strokeColor)) : null;
        const fill = visible(paperColorToHex(path.fillColor));
        const outlineColor = stroke ?? fill;
        const infillColor = request.infillSpacing !== null ? fill : null;
        if (!outlineColor && !infillColor) continue;

        const outlines = getOutlinePaths(path);
        if (outlineColor) addWeight(outlineColor, outlines.reduce((sum, o) => sum + o.length, 0));
        if (infillColor) addWeight(infillColor, Math.abs((path as paper.Path).area ?? 0) * AREA_WEIGHT);
        colored.push({ path, outlines, outlineColor, infillColor });
    }

    const groups = groupColors(weights, threshold);
    const layerOf = new Map<string, number>();
    groups.forEach((g, i) => g.members.forEach((m) => layerOf.set(m, i)));

    const shapes = colored.map(({ path, outlines, outlineColor, infillColor }): GapShape => ({
        path,
        outlines,
        infillPath: path,
        infillOutlines: outlines,
        filled: paperColorToHex(path.fillColor) !== null,
        outlineLayer: outlineColor ? layerOf.get(outlineColor)! : null,
        infillLayer: infillColor ? layerOf.get(infillColor)! : null,
    }));
    // Shapes that overlap can't be kept apart
    if (request.flattenPaths && request.colorGap > 0) addColorGaps([...shapes], request.colorGap, updateStatus);

    const entries: InfilledPath[][] = groups.map(() => []);
    const infill = request.infillSpacing !== null ? buildInfillLines(request.infillSpacing) : null;
    shapes.forEach(({ path, outlines, infillPath, infillOutlines, outlineLayer, infillLayer }, i) => {
        const status = `Splitting colors: ${i + 1} / ${shapes.length}`;
        updateStatus(status);
        const infillLines = infill && infillLayer !== null
            ? getInfillLines(infillPath, infill, (percent) => updateStatus(`${status} (${percent}%)`))
            : [];
        const { strokes, plainOutlines } = joinInfill(infillOutlines, infillLines, paper.project.view.size);

        if (outlineLayer !== null && outlineLayer === infillLayer) {
            entries[outlineLayer].push({ originalPath: infillPath, strokes: [...strokes, ...plainOutlines] });
            return;
        }
        if (outlineLayer !== null) {
            entries[outlineLayer].push({ originalPath: path, strokes: outlines });
        }
        if (infillLayer !== null && strokes.length > 0) {
            entries[infillLayer].push({ originalPath: infillPath, strokes });
        }
    });

    const channels = groups.map((g, i): SvgColorChannelResult => {
        const prefix = `Color ${i + 1} / ${groups.length}: `;
        const status = (s: string) => updateStatus(prefix + s);
        const result = infilledPathsToCommands(entries[i], request, status);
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
