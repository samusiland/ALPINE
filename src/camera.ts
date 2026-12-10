import * as pc from 'playcanvas';
import { cameraEntity } from './engine';
import { skier } from './skier';

// --------------------------------------------------
// THIRD-PERSON FOLLOW CAMERA
// --------------------------------------------------

const cameraPosition = new pc.Vec3(0, 8, -53);
const desiredPosition = new pc.Vec3();

export function initCamera() {
    cameraEntity.setPosition(cameraPosition);
    cameraEntity.lookAt(0, 10, -38);
}

export function updateCamera(dt: number) {
    const playerPosition = skier.getPosition();

    desiredPosition.set(
        playerPosition.x,
        playerPosition.y + 6,
        playerPosition.z - 12
    );

    // Smoothly move camera towards the skier
    const followAmount = Math.min(1, dt * 5);
    cameraPosition.lerp(cameraPosition, desiredPosition, followAmount);

    cameraEntity.setPosition(cameraPosition);
    cameraEntity.lookAt(
        playerPosition.x,
        playerPosition.y + 0.6,
        playerPosition.z + 2
    );
}
