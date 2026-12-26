import { Command, InfilledPath, Placement, RequestTypes, updateStatusFn } from './types';
import { generatePaths } from './generator';
import { generateInfills } from './infill';
import { optimizePaths } from './optimizer';
import { placeCommands, renderPathsToCommands } from './renderer';
import { trimCommands } from './trimmer';
import { dedupeCommands } from './deduplicator';
import { measureDistance } from './measurer';
import paper from 'paper';
import { flattenPaths } from './flattener';

export type SvgCommandsResult = {
    commands: string[],
    distance: number,
    drawDistance: number,
    penLiftCount: number,
    width: number,
    height: number,
};

/** What turning paths into commands needs from a request */
export type CommandsRequest = {
    width: number,
    height: number,
    homeX: number,
    homeY: number,
    placement?: Placement,
};

/**
 * Imports the request's Paper.js JSON scaled to mm and returns its paths, curves flattened, and
 * with hidden parts cut away when flattenPaths is set.
 * @param unfilledIsSolid whether shapes without a fill hide what's under them, see flattenPaths()
 */
export function importSvgPaths(
    request: { svgJson: string, width: number, height: number, svgWidth: number, flattenPaths: boolean },
    unfilledIsSolid: boolean,
    updateStatusFn: updateStatusFn,
): paper.PathItem[] {
    paper.setup({width: request.width, height: request.height});

    updateStatusFn("Importing");
    const svg = paper.project.importJSON(request.svgJson);

    // scale the document so its coordinates match the world 1:1, in mm
    const projectToViewRatio = request.width / request.svgWidth;

    console.log(`Scaling by ${projectToViewRatio}`);
    svg.scale(projectToViewRatio, {x: 0, y: 0});
    svg.applyMatrix = true;

    updateStatusFn("Generating paths");
    const paths = generatePaths(svg);

    paths.forEach(p => p.flatten(0.5));

    if (request.flattenPaths) {
        flattenPaths(paths, unfilledIsSolid, updateStatusFn);
    }

    return paths;
}

/** Orders the paths for drawing and turns them into commands placed in the drawing area */
export function infilledPathsToCommands(
    pathsWithInfills: InfilledPath[],
    request: CommandsRequest,
    updateStatusFn: updateStatusFn,
): SvgCommandsResult {
    updateStatusFn("Optimizing paths");
    const optimizedPaths = optimizePaths(pathsWithInfills, request.homeX, request.homeY);

    updateStatusFn("Generating commands");
    const commands = renderPathsToCommands(optimizedPaths, request.width, request.height);
    commands.push('p0');

    const placed = placeCommands(commands, request.placement, request.width, request.height);

    const trimmedCommands = trimCommands(placed.commands);

    updateStatusFn("Simplifying commands");

    const dedupedCommands = dedupeCommands(trimmedCommands);

    updateStatusFn("Measuring total distance");
    dedupedCommands.unshift(`h${+placed.height.toFixed(1)}`);
    const distances = measureDistance(dedupedCommands);
    const totalDistance = +distances.totalDistance.toFixed(1);
    dedupedCommands.unshift(`d${totalDistance}`);

    const commandStrings = dedupedCommands.map(stringifyCommand);
    return {
        commands: commandStrings,
        distance: totalDistance,
        drawDistance: +distances.drawDistance.toFixed(1),
        penLiftCount: distances.penLiftCount,
        width: placed.width,
        height: placed.height,
    };
}

export async function renderSvgJsonToCommands(
    request: RequestTypes.RenderSVGRequest,
    updateStatusFn: updateStatusFn,
): Promise<SvgCommandsResult> {
    // Infill is drawn in shapes without a fill too
    const paths = importSvgPaths(request, request.infillSpacing !== null, updateStatusFn);

    updateStatusFn("Generating infill");
    const pathsWithInfills = generateInfills(paths, request.infillSpacing);

    return infilledPathsToCommands(pathsWithInfills, request, updateStatusFn);
}

function stringifyCommand(cmd: Command): string {
    if (typeof cmd === 'string') {
        return cmd;
    } else {
        return `${cmd.x} ${cmd.y}`;
    }
}
