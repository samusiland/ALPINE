import type { PlayerInput } from './input';

// --------------------------------------------------
// WHAT EVERY WORLD PROVIDES
// main.ts loads one world (the classic mountain or a real resort) and
// calls these.
// --------------------------------------------------

export interface World {
    // Builds the terrain, trees, lifts... (and registers the ground)
    build(onProgress: (text: string) => void): Promise<void>;
    // Every frame, before the skier moves (lifts carry the skier)
    beforePlayer(dt: number, input: PlayerInput): void;
    // Every frame, after the skier moved
    afterPlayer(dt: number): void;
    // The piste map (M): while open the game is paused
    mapOpen(): boolean;
    updateMap(dt: number): void;
    // Extra things test scripts can reach in `npm run dev`
    devHelpers: Record<string, unknown>;
}
