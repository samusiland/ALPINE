import * as pc from 'playcanvas';
import { app } from './engine';
import { groundHeight } from './world/heightfield';
import { createPrimitive, createChildPrimitive } from './primitives';
import { liftMetalMaterial, liftCableMaterial, chairMaterial } from './materials';

// --------------------------------------------------
// CHAIRLIFT: TOWERS, CABLES AND MOVING CHAIRS
// --------------------------------------------------

const LIFT_X = 20;
const TOWER_POSITIONS = [-75, 65];
const TOWER_HEIGHT = 8;
const RETURN_CABLE_OFFSET = 5;
const CHAIRS_PER_SIDE = 4;
const CHAIR_SPEED = 0.035; // fraction of the cable travelled per second

interface LiftChair {
    entity: pc.Entity;
    startProgress: number;
}

const cablePoints: pc.Vec3[] = [];
const upChairs: LiftChair[] = [];
const returnChairs: LiftChair[] = [];
let chairliftTime = 0;

function createTowers() {
    for (const z of TOWER_POSITIONS) {
        const groundY = groundHeight(LIFT_X, z);

        // Save the exact cable connection point
        cablePoints.push(new pc.Vec3(LIFT_X, groundY + TOWER_HEIGHT + 0.7, z));

        // Two tower legs
        for (const side of [-1, 1]) {
            createPrimitive(
                'Lift Tower Leg',
                'box',
                new pc.Vec3(LIFT_X + side * 0.8, groundY + TOWER_HEIGHT / 2, z),
                new pc.Vec3(0.3, TOWER_HEIGHT, 0.3),
                liftMetalMaterial
            );
        }

        // Crossbar
        createPrimitive(
            'Lift Tower Crossbar',
            'box',
            new pc.Vec3(LIFT_X, groundY + 8, z),
            new pc.Vec3(4, 0.35, 0.4),
            liftMetalMaterial
        );

        // Cable support head
        createPrimitive(
            'Lift Tower Head',
            'box',
            new pc.Vec3(LIFT_X, groundY + 8.7, z),
            new pc.Vec3(2.5, 0.8, 0.7),
            liftMetalMaterial
        );
    }
}

// A straight cable between the two tower tops, shifted sideways by xOffset
function createCable(name: string, xOffset: number) {
    const [start, end] = cablePoints;

    const cable = new pc.Entity(name);
    cable.addComponent('render', {
        type: 'cylinder',
        material: liftCableMaterial
    });

    const cableLength = start.distance(end);
    const cableAngle = Math.atan2(end.z - start.z, end.y - start.y) * 180 / Math.PI;

    cable.setLocalPosition(
        (start.x + end.x) / 2 + xOffset,
        (start.y + end.y) / 2,
        (start.z + end.z) / 2
    );
    cable.setLocalEulerAngles(cableAngle, 0, 0);
    cable.setLocalScale(0.045, cableLength / 2, 0.045);

    app.root.addChild(cable);
}

function createChair(name: string): pc.Entity {
    const chair = new pc.Entity(name);

    // Hanger
    createChildPrimitive(chair, 'Chair Hanger', 'cylinder',
        new pc.Vec3(0, -0.8, 0), new pc.Vec3(0.07, 0.8, 0.07), liftMetalMaterial);

    // Seat base
    createChildPrimitive(chair, 'Chair Seat', 'box',
        new pc.Vec3(0, -1.65, 0), new pc.Vec3(1.5, 0.15, 0.65), chairMaterial);

    // Seat back
    createChildPrimitive(chair, 'Chair Back', 'box',
        new pc.Vec3(0, -1.25, -0.28), new pc.Vec3(1.5, 0.75, 0.12), chairMaterial);

    app.root.addChild(chair);

    return chair;
}

export function createChairlift() {
    createTowers();
    createCable('Chairlift Cable', 0);
    createCable('Chairlift Return Cable', RETURN_CABLE_OFFSET);

    for (let i = 0; i < CHAIRS_PER_SIDE; i++) {
        upChairs.push({
            entity: createChair('Chairlift Seat'),
            startProgress: i / CHAIRS_PER_SIDE
        });

        const returnChair = createChair('Return Chair');
        returnChair.setLocalEulerAngles(0, 180, 0);

        returnChairs.push({
            entity: returnChair,
            startProgress: i / CHAIRS_PER_SIDE
        });
    }
}

// Moves the chairs along the cables (called every frame)
export function updateChairlift(dt: number) {
    chairliftTime += dt;

    const [start, end] = cablePoints;

    for (const chair of upChairs) {
        const progress = (chair.startProgress + chairliftTime * CHAIR_SPEED) % 1;

        chair.entity.setPosition(
            start.x + (end.x - start.x) * progress,
            start.y + (end.y - start.y) * progress,
            start.z + (end.z - start.z) * progress
        );
    }

    for (const chair of returnChairs) {
        const progress = (chair.startProgress - chairliftTime * CHAIR_SPEED + 1) % 1;

        chair.entity.setPosition(
            start.x + (end.x - start.x) * progress + RETURN_CABLE_OFFSET,
            start.y + (end.y - start.y) * progress,
            start.z + (end.z - start.z) * progress
        );
    }
}
