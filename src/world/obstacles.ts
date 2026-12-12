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
}

const COLLISION_CELL = 10;
const collisionGrid = new Map<string, TreeTrunk[]>();

function cellKey(cellX: number, cellZ: number): string {
    return `${cellX},${cellZ}`;
}

// Something solid that isn't a tree: `name` is shown when you crash into it
// (e.g. "THE LIFT HUT" gives "HIT THE LIFT HUT!")
export function addObstacle(x: number, z: number, radius: number, name: string) {
    addCollisionTree({ x, z, radius, name });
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
export function findTreeCollision(x: number, z: number, skierRadius: number): TreeTrunk | null {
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
                if (Math.hypot(x - tree.x, z - tree.z) < tree.radius + skierRadius) {
                    return tree;
                }
            }
        }
    }

    return null;
}

