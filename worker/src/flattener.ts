import paper from 'paper';
import { updateStatusFn } from './types';
import { paperColorToHex } from './color';

/**
 * Cuts away the parts of paths that are hidden under others.
 * @param unfilledIsSolid whether shapes without a fill hide what's under them too, because they
 *  get infill anyway. Otherwise they're only lines: they hide nothing and stay open.
 */
export function flattenPaths(paths: paper.PathItem[], unfilledIsSolid: boolean, updateStatusFn: updateStatusFn) {
    updateStatusFn("Sorting paths");
    paths.sort((a, b) => a.isAbove(b) ? -1 : 1);

    // Cutting a path up doesn't always keep its style
    const isLine = paths.map(p => !unfilledIsSolid && paperColorToHex(p.fillColor) === null);

    const count = paths.length;
    for (let currentPathIx = 0; currentPathIx < paths.length - 1; currentPathIx++) {
        updateStatusFn(`Flattening paths: ${currentPathIx + 1} / ${count}`)
        if (isLine[currentPathIx]) continue;
        const currentPath = paths[currentPathIx];
        for (let modifiedPathIx = currentPathIx + 1; modifiedPathIx < paths.length; modifiedPathIx++) {
            const pathToModify = paths[modifiedPathIx];
            const modifiedPath = isLine[modifiedPathIx]
                ? subtractFromLine(pathToModify, currentPath)
                : pathToModify.subtract(currentPath, { insert: false });
            paths[modifiedPathIx] = modifiedPath;
        }
    }
}

/** Unlike a plain subtract(), doesn't close open paths or follow the outline of what's cut away */
function subtractFromLine(line: paper.PathItem, cutter: paper.PathItem): paper.PathItem {
    if (!line.bounds.intersects(cutter.bounds, 1e-3)) return line;

    // Paper.js can't do this for compound paths, or for paths that are part of one
    const pieces: paper.Path[] = [];
    for (const subpath of getSubpaths(line)) {
        const rest = subpath.clone({ insert: false }).subtract(cutter, { insert: false, trace: false });
        pieces.push(...getSubpaths(rest).filter(p => p.segments.length > 1));
    }
    const result = new paper.CompoundPath({ children: pieces.map(p => p.clone({ insert: false })), insert: false });
    result.style = line.style;
    return result;
}

function getSubpaths(path: paper.PathItem): paper.Path[] {
    if (path instanceof paper.Path) return [path];
    return (path.children as paper.PathItem[]).flatMap(getSubpaths);
}
