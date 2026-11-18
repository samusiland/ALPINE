
import './style.css';
import * as pc from 'playcanvas';

// --------------------------------------------------
// ALPINE - First playable prototype
// --------------------------------------------------

const appElement = document.querySelector<HTMLDivElement>('#app');

if (!appElement) {
    throw new Error('Could not find the app element.');
}

appElement.innerHTML = `
    <canvas id="gameCanvas"></canvas>
    <div id="hud">
        <div class="logo">ALPINE<span>.</span></div>
        <div class="speed-panel">
            <div class="speed-number" id="speed">0</div>
            <div class="speed-unit">KM/H</div>
        </div>
        <div class="instructions">
            W / ↑ &nbsp; ACCELERATE<br>
            S / ↓ &nbsp; BRAKE<br>
            A / ← &nbsp; TURN LEFT<br>
            D / → &nbsp; TURN RIGHT
        </div>
        <div class="status">MOUNTAIN RUN &nbsp; • &nbsp; PROTOTYPE 01</div>
    </div>
`;

const canvas = document.querySelector<HTMLCanvasElement>('#gameCanvas')!;

// Create the PlayCanvas application
const app = new pc.Application(canvas, {
    graphicsDeviceOptions: {
        antialias: true,
        alpha: false
    }
});

app.setCanvasFillMode(pc.FILLMODE_FILL_WINDOW);
app.setCanvasResolution(pc.RESOLUTION_AUTO);
app.start();

window.addEventListener('resize', () => app.resizeCanvas());

// --------------------------------------------------
// SCENE SETTINGS
// --------------------------------------------------

app.scene.ambientLight = new pc.Color(0.65, 0.70, 0.80);

const cameraEntity = new pc.Entity('Main Camera');
cameraEntity.addComponent('camera', {
    clearColor: new pc.Color(0.48, 0.68, 0.86),
    fov: 65,
    farClip: 1200
});
app.root.addChild(cameraEntity);

// Sunlight
const sun = new pc.Entity('Sun');
sun.addComponent('light', {
    type: 'directional',
    color: new pc.Color(1, 0.95, 0.85),
    intensity: 1.5,
    castShadows: true
});
sun.setEulerAngles(45, 25, 0);
app.root.addChild(sun);

// --------------------------------------------------
// MATERIALS
// --------------------------------------------------

function makeMaterial(color: pc.Color, metalness = 0, gloss = 0.3) {
    const material = new pc.StandardMaterial();
    material.diffuse = color;
    material.metalness = metalness;
    material.gloss = gloss;
    material.update();
    return material;
}

const snowMaterial = makeMaterial(new pc.Color(0.88, 0.93, 0.98));
const darkSnowMaterial = makeMaterial(new pc.Color(0.65, 0.76, 0.87));
const treeMaterial = makeMaterial(new pc.Color(0.035, 0.19, 0.13));
const trunkMaterial = makeMaterial(new pc.Color(0.28, 0.17, 0.10));
const jacketMaterial = makeMaterial(new pc.Color(0.85, 0.12, 0.06));
const pantsMaterial = makeMaterial(new pc.Color(0.08, 0.12, 0.19));
const helmetMaterial = makeMaterial(new pc.Color(0.08, 0.12, 0.16), 0.1);
const skiMaterial = makeMaterial(new pc.Color(0.95, 0.72, 0.08), 0.1);

// --------------------------------------------------
// HELPER: CREATE 3D OBJECTS
// --------------------------------------------------

function createPrimitive(
    name: string,
    type: string,
    position: pc.Vec3,
    scale: pc.Vec3,
    material: pc.StandardMaterial
) {
    const entity = new pc.Entity(name);

    entity.addComponent('render', {
        type,
        material
    });

    entity.setPosition(position);
    entity.setLocalScale(scale);
    app.root.addChild(entity);

    return entity;
}

// --------------------------------------------------
// MOUNTAIN AND SKI SLOPE
// --------------------------------------------------

const slopeAngle = 10;
const slopeRadians = slopeAngle * Math.PI / 180;

const slope = createPrimitive(
    'Snowy Ski Slope',
    'plane',
    new pc.Vec3(0, 0, 60),
    new pc.Vec3(90, 1, 240),
    snowMaterial
);

slope.setEulerAngles(slopeAngle, 0, 0);

function groundHeight(z: number) {
    return -Math.tan(slopeRadians) * (z - 60);
}

// Additional distant mountain peaks
for (let i = 0; i < 9; i++) {
    const x = (i - 4) * 65;
    const height = 45 + (i % 3) * 15;

    createPrimitive(
        `Distant Mountain ${i}`,
        'cone',
        new pc.Vec3(x, 12, 160),
        new pc.Vec3(35, height, 35),
        darkSnowMaterial
    );
}

// --------------------------------------------------
// TREES ALONG THE SKI SLOPE
// --------------------------------------------------

for (let i = 0; i < 45; i++) {
    const z = -45 + i * 5;

    for (const side of [-1, 1]) {
        const x = side * (35 + (i % 4) * 2);
        const ground = groundHeight(z);

        createPrimitive(
            `Tree Trunk ${i}-${side}`,
            'cylinder',
            new pc.Vec3(x, ground + 2, z),
            new pc.Vec3(0.45, 4, 0.45),
            trunkMaterial
        );

        createPrimitive(
            `Tree Crown ${i}-${side}`,
            'cone',
            new pc.Vec3(x, ground + 6, z),
            new pc.Vec3(2.5, 7, 2.5),
            treeMaterial
        );
    }
}

// --------------------------------------------------
// SKIER
// --------------------------------------------------

const skier = new pc.Entity('Player Skier');
app.root.addChild(skier);

// Body
createPrimitive(
    'Temporary Body',
    'box',
    new pc.Vec3(0, 0, 0),
    new pc.Vec3(1, 1, 1),
    jacketMaterial
).reparent(skier);

// Torso
const torso = skier.children[0] as pc.Entity;
torso.setLocalPosition(0, 0.35, 0);
torso.setLocalScale(0.65, 1.0, 0.4);

// Head
const head = new pc.Entity('Helmet and Head');
head.addComponent('render', {
    type: 'sphere',
    material: helmetMaterial
});
head.setLocalPosition(0, 1.05, 0);
head.setLocalScale(0.4, 0.4, 0.4);
skier.addChild(head);

// Legs
const legs = new pc.Entity('Ski Pants');
legs.addComponent('render', {
    type: 'box',
    material: pantsMaterial
});
legs.setLocalPosition(0, -0.35, 0);
legs.setLocalScale(0.48, 0.55, 0.35);
skier.addChild(legs);

// Two skis
for (const x of [-0.22, 0.22]) {
    const ski = new pc.Entity('Ski');
    ski.addComponent('render', {
        type: 'box',
        material: skiMaterial
    });
    ski.setLocalPosition(x, -0.85, 0.2);
    ski.setLocalScale(0.13, 0.09, 2.1);
    skier.addChild(ski);
}

// Starting position
let skierX = 0;
let skierZ = -40;
let speed = 0;

function updateSkierPosition() {
    const y = groundHeight(skierZ) + 1.2;
    skier.setPosition(skierX, y, skierZ);
}

// --------------------------------------------------
// KEYBOARD CONTROLS
// --------------------------------------------------

const keys: Record<string, boolean> = {};

window.addEventListener('keydown', (event) => {
    keys[event.key.toLowerCase()] = true;

    if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(event.key.toLowerCase())) {
        event.preventDefault();
    }
});

window.addEventListener('keyup', (event) => {
    keys[event.key.toLowerCase()] = false;
});

// --------------------------------------------------
// CAMERA
// --------------------------------------------------

// --------------------------------------------------
// CAMERA
// --------------------------------------------------

const cameraPosition = new pc.Vec3(0, 8, -53);

cameraEntity.setPosition(cameraPosition);
cameraEntity.lookAt(0, 10, -38);

cameraEntity.setPosition(0, 8, -53);
cameraEntity.lookAt(0, 10, -38);

// --------------------------------------------------
// GAME LOOP
// --------------------------------------------------

const speedDisplay = document.querySelector<HTMLDivElement>('#speed')!;

app.on('update', (dt: number) => {
    const left = keys['a'] || keys['arrowleft'];
    const right = keys['d'] || keys['arrowright'];
    const accelerate = keys['w'] || keys['arrowup'];
    const brake = keys['s'] || keys['arrowdown'];

    // Acceleration and braking
    if (accelerate) {
        speed += 14 * dt;
    } else {
        speed -= 2.5 * dt;
    }

    if (brake) {
        speed -= 24 * dt;
    }

    speed = Math.max(0, Math.min(speed, 45));

    // Steering
    let steering = 0;
    if (left) steering += 1;
    if (right) steering -= 1;

    skierX += steering * (3 + speed * 0.13) * dt;
    skierX = Math.max(-28, Math.min(28, skierX));

    skierZ += speed * dt * 0.12;

    // Keep skier on the slope
    updateSkierPosition();

    // Turn the skier in the direction of steering
skier.setEulerAngles(0, steering * 22, 0);

    // Smooth third-person follow camera
const playerPosition = skier.getPosition();

const desiredCameraPosition = new pc.Vec3(
    playerPosition.x,
    playerPosition.y + 6,
    playerPosition.z - 12
);

// Smoothly move camera towards skier
const followAmount = Math.min(1, dt * 5);

cameraPosition.x += (desiredCameraPosition.x - cameraPosition.x) * followAmount;
cameraPosition.y += (desiredCameraPosition.y - cameraPosition.y) * followAmount;
cameraPosition.z += (desiredCameraPosition.z - cameraPosition.z) * followAmount;

cameraEntity.setPosition(cameraPosition);

cameraEntity.lookAt(
    playerPosition.x,
    playerPosition.y + 0.6,
    playerPosition.z + 2
);

    // Speed display
    speedDisplay.textContent = Math.round(speed * 3.6).toString();
});

// Initial placement
updateSkierPosition();
