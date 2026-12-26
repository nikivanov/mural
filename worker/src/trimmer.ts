import { Command } from "./types";

// Mural slows down for corners, and rounding any coarser than this makes smooth curves look jagged to it.
export function trimCommands<T extends Command>(commands: T[], precision = 2): Command[] {
    return commands.map(cmd => {
        if (typeof cmd === 'string') {
            return cmd;
        } else {
            return {
                x: +cmd.x.toFixed(precision),
                y: +cmd.y.toFixed(precision),
            }
        }
    });
}