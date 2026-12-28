// --------------------------------------------------
// THINGS YOU CAN CRASH INTO
// Tree trunks, lift towers, huts... stored in a grid of 10 m cells,
// so only the few things close to the skier need checking.
// --------------------------------------------------
export interface TreeTrunk {
    x: number;
    z: number;
    radius: number;
    name?: string;      // what it is, for the crash message (trees have none)
    // (one piece of something long and straight, like a railway track:
    // the way it runs. Pushed out, you go straight away from it, not
    // round the piece into the next one)
    along?: [number, number];
    // (a house's wall: the way out, whichever side of it you are)
    out?: [number, number];
}

const COLLISION_CELL = 10;
const collisionGrid = new Map<string, TreeTrunk[]>();

function cellKey(cellX: number, cellZ: number): string {
    return `${cellX},${cellZ}`;
}

// Something solid that isn't a tree: `name` is shown when you crash into it
// (e.g. "THE LIFT HUT" gives "HIT THE LIFT HUT!")
export function addObstacle(x: number, z: number, radius: number, name: string, along?: [number, number]): TreeTrunk {
    const tree: TreeTrunk = { x, z, radius, name, along };
    addCollisionTree(tree);
    return tree;
}

// Takes away something added with addObstacle (e.g. a race's banner
// posts, only up while you race)
export function removeObstacle(tree: TreeTrunk) {
    const key = cellKey(Math.floor(tree.x / COLLISION_CELL), Math.floor(tree.z / COLLISION_CELL));
    const list = collisionGrid.get(key);
    const i = list ? list.indexOf(tree) : -1;
    if (list && i >= 0) list.splice(i, 1);
}

// Where to put something of radius `r` at (x, z) so it's just outside the
// obstacle, and the way out (unit)
export function pushOut(tree: TreeTrunk, x: number, z: number, r: number): { x: number; z: number; nx: number; nz: number } {
    const dx = x - tree.x, dz = z - tree.z;
    const clear = tree.radius + r + 0.02;
    if (tree.out) {
        const [nx, nz] = tree.out;
        return { x: tree.x + nx * clear, z: tree.z + nz * clear, nx, nz };
    }
    if (tree.along) {
        // straight out sideways, keeping how far along it you are
        const [ax, az] = tree.along;
        const t = dx * ax + dz * az;
        let nx = -az, nz = ax;
        if (dx * nx + dz * nz < 0) { nx = -nx; nz = -nz; }
        return { x: tree.x + ax * t + nx * clear, z: tree.z + az * t + nz * clear, nx, nz };
    }
    const d = Math.hypot(dx, dz) || 0.001;
    return { x: tree.x + dx / d * clear, z: tree.z + dz / d * clear, nx: dx / d, nz: dz / d };
}

export function addTreeTrunk(x: number, z: number, radius: number) {
    addCollisionTree({ x, z, radius });
}

function addCollisionTree(tree: TreeTrunk) {
    const key = cellKey(Math.floor(tree.x / COLLISION_CELL), Math.floor(tree.z / COLLISION_CELL));
    const list = collisionGrid.get(key);

    if (list) list.push(tree);
    else collisionGrid.set(key, [tree]);
}

// Worlds that make trees on the fly (a real resort's forests) can answer
// "which trunk is here?" themselves
type TrunkFinder = (x: number, z: number, skierRadius: number) => TreeTrunk | null;
let extraTrunks: TrunkFinder | null = null;
export function setTrunkFinder(finder: TrunkFinder) {
    extraTrunks = finder;
}

// Returns the tree the skier is touching, or null
// (`skip`: things to walk through, e.g. a platform you climb instead)
export function findTreeCollision(x: number, z: number, skierRadius: number, skip?: (t: TreeTrunk) => boolean): TreeTrunk | null {
    if (extraTrunks) {
        const trunk = extraTrunks(x, z, skierRadius);
        if (trunk) return trunk;
    }
    const cellX = Math.floor(x / COLLISION_CELL);
    const cellZ = Math.floor(z / COLLISION_CELL);

    for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
            const trees = collisionGrid.get(cellKey(cellX + dx, cellZ + dz));
            if (!trees) continue;

            for (const tree of trees) {
                if (Math.hypot(x - tree.x, z - tree.z) < tree.radius + skierRadius && !skip?.(tree)) {
                    return tree;
                }
            }
        }
    }

    return null;
}

// Real walls, along a house's whole outline (resort/houseWalls.ts). Only
// for what moves into them: things that are placed round the houses keep
// clear of their circles (findTreeCollision), as they always have
type WallFinder = (x: number, z: number, radius: number) => TreeTrunk | null;
let walls: WallFinder | null = null;
export function setWallFinder(finder: WallFinder) {
    walls = finder;
}

// What you've just walked or skied into: a wall, or anything above
export function findCollision(x: number, z: number, radius: number, skip?: (t: TreeTrunk) => boolean): TreeTrunk | null {
    return walls?.(x, z, radius) ?? findTreeCollision(x, z, radius, skip);
}
