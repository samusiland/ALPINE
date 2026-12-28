import type { Challenge } from './challengeLink';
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
    // Every frame while the game is paused (the menu open): what the
    // camera shows is kept detailed wherever it goes (optional)
    whilePaused?(): void;
    // The name of the street at a spot ('' if none; optional)
    placeAt?(x: number, z: number): string;
    // The piste map (M): while open the game is paused
    mapOpen(): boolean;
    updateMap(dt: number): void;
    // Metres to add to a height in the game to get the altitude above sea
    // level shown on screen (0 for real resorts: their heights already are)
    altitudeOffset: number;
    // A friend's challenge link (challengeLink.ts): go to its start; false
    // if this world hasn't got that course (optional)
    startChallenge?(c: Challenge): boolean;
    // The Run of the Day (runOfTheDay.ts; optional)
    startRunOfTheDay?(): boolean;
    // Extra things test scripts can reach in `npm run dev`
    devHelpers: Record<string, unknown>;
}
