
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
D / → &nbsp; TURN RIGHT<br>
SPACE &nbsp; JUMP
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

window.addEventListener('resize', () => app.resizeCanvas());

// --------------------------------------------------
// SCENE LIGHTING
// --------------------------------------------------

app.scene.ambientLight = new pc.Color(0.48, 0.55, 0.68);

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
    castShadows: true,
    shadowResolution: 2048,
    shadowDistance: 500,
    normalOffsetBias: 0.05
});

sun.setEulerAngles(45, 25, 0);
app.root.addChild(sun);

// --------------------------------------------------
// MATERIALS
// --------------------------------------------------

// --------------------------------------------------
// MATERIAL CREATION
// --------------------------------------------------

function makeMaterial(
    color: pc.Color,
    shininess: number = 30
): pc.StandardMaterial {

    const material = new pc.StandardMaterial();

    material.diffuse = color;
    material.specular = new pc.Color(0.2, 0.2, 0.2);
    material.shininess = shininess;

    material.update();

    return material;
}

const liftMetalMaterial = makeMaterial(
    new pc.Color(0.18, 0.20, 0.23),
    35
);

const liftCableMaterial = makeMaterial(
    new pc.Color(0.08, 0.08, 0.08),
    15
);

const chairMaterial = makeMaterial(
    new pc.Color(0.85, 0.12, 0.08),
    30
);

function createSnowTexture(): pc.Texture {
    const size = 512;

    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;

    const ctx = canvas.getContext('2d')!;

    // Base snow colour
    ctx.fillStyle = '#eaf2fa';
    ctx.fillRect(0, 0, size, size);

    // Subtle parallel groomer lines
    // Vertical lines in texture space = downhill direction
    for (let x = 0; x < size; x += 8) {

        // Soft shadow on one side of each ridge
        ctx.fillStyle = 'rgba(115, 145, 175, 0.09)';
        ctx.fillRect(x, 0, 2, size);

        // Small highlight on the opposite side
        ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
        ctx.fillRect(x + 2, 0, 2, size);
    }

    // Create PlayCanvas texture
    const texture = new pc.Texture(app.graphicsDevice, {
        width: size,
        height: size,
        format: pc.PIXELFORMAT_R8_G8_B8_A8,
        mipmaps: true,
        addressU: pc.ADDRESS_REPEAT,
        addressV: pc.ADDRESS_REPEAT
    });

    texture.setSource(canvas);

    texture.minFilter = pc.FILTER_LINEAR_MIPMAP_LINEAR;
    texture.magFilter = pc.FILTER_LINEAR;
    texture.anisotropy = 8;

    texture.upload();

    return texture;
}


const snowMaterial = makeMaterial(new pc.Color(0.88, 0.93, 0.98));
snowMaterial.diffuseMap = createSnowTexture();
snowMaterial.diffuseMapTiling.set(1, 1);
snowMaterial.useLighting = true;
snowMaterial.update();
const darkSnowMaterial = makeMaterial(new pc.Color(0.65, 0.76, 0.87));
const treeMaterial = makeMaterial(new pc.Color(0.035, 0.19, 0.13));
const trunkMaterial = makeMaterial(new pc.Color(0.28, 0.17, 0.10));
const jacketMaterial = makeMaterial(new pc.Color(0.85, 0.12, 0.06));
const pantsMaterial = makeMaterial(new pc.Color(0.08, 0.12, 0.19));
const helmetMaterial = makeMaterial(new pc.Color(0.08, 0.12, 0.16), 0.1);

const redMarkerMaterial = makeMaterial(
    new pc.Color(0.85, 0.08, 0.08),
    20
);

const blueMarkerMaterial = makeMaterial(
    new pc.Color(0.05, 0.25, 0.85),
    20
);

const poleMaterial = makeMaterial(
    new pc.Color(0.85, 0.85, 0.85),
    15
);

const goggleMaterial = makeMaterial(
    new pc.Color(0.05, 0.35, 0.55),
    80
);

const detailMaterial = makeMaterial(
    new pc.Color(0.08, 0.09, 0.12),
    25
);

// Subtle compressed snow left by skis
const trackMaterial = makeMaterial(
    new pc.Color(0.73, 0.82, 0.91),
    8
);

const skiMaterial = makeMaterial(
    new pc.Color(0.95, 0.72, 0.08),
    0.1
);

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

// Calculate the height of the mountain at any position
const jumpRamps = [
    { x: -25, start: 10, lip: 26, end: 38, height: 3.8, width: 7 },
    { x: 22, start: 75, lip: 91, end: 105, height: 4.5, width: 7 },
    { x: -18, start: 145, lip: 162, end: 178, height: 5.2, width: 8 },
    { x: 27, start: 220, lip: 238, end: 255, height: 6.0, width: 9 }
];


function groundHeight(x: number, z: number) {
    const baseSlope = -Math.tan(slopeRadians) * (z - 60);

    // Gentle natural variations in the snow
    const rollingTerrain =
        1.2 * Math.sin(z * 0.045 + x * 0.025) +
        0.65 * Math.sin(z * 0.095 - x * 0.045) +
        0.35 * Math.sin(x * 0.12 + z * 0.025);

    // Slightly raised edges
    const sideBank = 0.0009 * x * x;

    // Fine parallel groomer ridges
    const groomerRidges = 0.025 * Math.sin(x * 7.85);

    // BIG AIR JUMPS
    let jumpRampHeight = 0;

    for (const ramp of jumpRamps) {
        const rampProgress = Math.max(
            0,
            Math.min(1, (z - ramp.start) / (ramp.lip - ramp.start))
        );

        const rampRise = ramp.height * rampProgress * rampProgress;

        const landingProgress = Math.max(
            0,
            Math.min(1, (z - ramp.lip) / (ramp.end - ramp.lip))
        );

        const landingShape =
            landingProgress * landingProgress * (3 - 2 * landingProgress);

        const rampProfile = z < ramp.lip
            ? rampRise
            : ramp.height * (1 - landingShape);

       const widthProgress = Math.max(
    0,
    Math.min(1, (ramp.width - Math.abs(x - ramp.x)) / 2)
);

        const rampWidth =
            widthProgress * widthProgress * (3 - 2 * widthProgress);

        jumpRampHeight += rampProfile * rampWidth;
    }

    return baseSlope + rollingTerrain + sideBank + groomerRidges + jumpRampHeight;
}

// Generate a large open-world snowpark
const terrainWidth = 140;
const terrainLength = 1200;
const terrainSegmentsX = 700;
const terrainSegmentsZ = 240;

const terrainPositions: number[] = [];
const terrainUvs: number[] = [];
const terrainIndices: number[] = [];

    


for (let zIndex = 0; zIndex <= terrainSegmentsZ; zIndex++) {
    for (let xIndex = 0; xIndex <= terrainSegmentsX; xIndex++) {

        const x = -terrainWidth / 2 +
            (xIndex / terrainSegmentsX) * terrainWidth;

        const z = -60 +
            (zIndex / terrainSegmentsZ) * terrainLength;

        const y = groundHeight(x, z);

        terrainPositions.push(x, y, z);

        terrainUvs.push(
    (xIndex / terrainSegmentsX) * (terrainWidth / 12),
    (zIndex / terrainSegmentsZ) * (terrainLength / 12)
);
    }
}

// Connect the vertices into triangles
for (let zIndex = 0; zIndex < terrainSegmentsZ; zIndex++) {
    for (let xIndex = 0; xIndex < terrainSegmentsX; xIndex++) {

        const a = zIndex * (terrainSegmentsX + 1) + xIndex;
        const b = a + 1;
        const c = a + terrainSegmentsX + 1;
        const d = c + 1;

        terrainIndices.push(a, c, b);
        terrainIndices.push(b, c, d);
    }
}

// Create the actual PlayCanvas mesh
const terrainMesh = new pc.Mesh(app.graphicsDevice);

const positionArray = new Float32Array(terrainPositions);
const indexArray = terrainIndices;

terrainMesh.setPositions(positionArray);
terrainMesh.setNormals(
    pc.calculateNormals(positionArray, indexArray)
);
terrainMesh.setUvs(0, new Float32Array(terrainUvs));
terrainMesh.setIndices(indexArray);
terrainMesh.update();

// Add the mountain to the scene
const terrainEntity = new pc.Entity('Procedural Alpine Mountain');

terrainEntity.addComponent('render', {
    meshInstances: [
        new pc.MeshInstance(terrainMesh, snowMaterial)
    ]
});

app.root.addChild(terrainEntity);


// --------------------------------------------------
// TREES ALONG THE SKI SLOPE
// --------------------------------------------------

for (let i = 0; i < 69; i++) {
    const z = -45 + i * 5;

    for (const side of [-1, 1]) {
        const x = side * (62 + (i % 4) * 1.5);
        const ground = groundHeight(x, z);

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
// SNOW SPRAY PARTICLE SYSTEM
// --------------------------------------------------

const snowParticleMaterial = makeMaterial(
    new pc.Color(0.92, 0.97, 1.0),
    5
);

interface SnowParticle {
    entity: pc.Entity;
    velocity: pc.Vec3;
    life: number;
    maxLife: number;
}

const snowParticles: SnowParticle[] = [];

const MAX_SNOW_PARTICLES = 55;

// Create reusable particles
for (let i = 0; i < MAX_SNOW_PARTICLES; i++) {
    const particle = new pc.Entity('Snow Particle');

    particle.addComponent('render', {
        type: 'sphere',
        material: snowParticleMaterial
    });

    particle.setLocalScale(0.09, 0.09, 0.09);
    particle.enabled = false;

    app.root.addChild(particle);

    snowParticles.push({
        entity: particle,
        velocity: new pc.Vec3(),
        life: 0,
        maxLife: 0
    });
}

let snowEmissionTimer = 0;

function spawnSnowParticle(hockeyStopping: boolean, steering: number) {
    const particle = snowParticles.find(p => p.life <= 0);

    if (!particle) return;

    const heading = skierHeading * Math.PI / 180;

    const side = Math.random() > 0.5 ? 1 : -1;

    const x = skierX + side * 0.25;
    const z = skierZ - 0.35;

    particle.entity.setPosition(
        x,
        groundHeight(x, z) + 0.15,
        z
    );

    // Snow spray intensity
    const turnIntensity = Math.min(Math.abs(steering), 1);
    const speedIntensity = Math.min(speed / 35, 1.5);

    const sprayPower = turnIntensity * speedIntensity;

    // Determine which way snow sprays
    const turnDirection = steering > 0 ? -1 : 1;

    const backwardSpeed = 1.5 + Math.random() * 2.5;

    const sidewaysSpeed =
        turnDirection * (1 + sprayPower * 5) +
        (Math.random() - 0.5) * 1.5;

    const finalSidewaysSpeed = hockeyStopping
        ? sidewaysSpeed * 2
        : sidewaysSpeed;

    particle.velocity.set(
        -Math.sin(heading) * backwardSpeed +
        Math.cos(heading) * finalSidewaysSpeed,

        1.5 + Math.random() * 2.5 + sprayPower * 2,

        -Math.cos(heading) * backwardSpeed -
        Math.sin(heading) * finalSidewaysSpeed
    );

    particle.life = hockeyStopping
        ? 1.8 + Math.random() * 1.2
        : 0.7 + Math.random() * 0.5;

    particle.maxLife = particle.life;

    particle.entity.enabled = true;
}

function updateSnowSpray(
    dt: number,
    steering: number,
    braking: boolean,
    hockeyStopping: boolean
){
    // DYNAMIC SNOW SPRAY

const turnIntensity = Math.min(Math.abs(steering), 1);
const speedIntensity = Math.min(speed / 35, 1.5);

// Stronger spray at higher speeds and during sharper turns
const carvingIntensity = turnIntensity * speedIntensity;

// Only generate spray when actually turning or braking
if (speed > 3 && (turnIntensity > 0.08 || braking)) {

    snowEmissionTimer += dt;

    let interval = 0.07 - carvingIntensity * 0.045;

    if (braking) {
        interval *= 0.45;
    }

    interval = Math.max(0.012, interval);

    while (snowEmissionTimer >= interval) {
        spawnSnowParticle(hockeyStopping, steering);
        snowEmissionTimer -= interval;
    }

} else {
    snowEmissionTimer = 0;
}

    // Move existing particles
    for (const particle of snowParticles) {

        if (particle.life <= 0) continue;

        particle.life -= dt;

        if (particle.life <= 0) {
            particle.entity.enabled = false;
            continue;
        }

        const position = particle.entity.getPosition();

        particle.velocity.y -= 7 * dt;

        position.x += particle.velocity.x * dt;
        position.y += particle.velocity.y * dt;
        position.z += particle.velocity.z * dt;

        // Stop particles when they reach the snow
        if (position.y <= groundHeight(position.x, position.z) + 0.04) {
            particle.life = 0;
            particle.entity.enabled = false;
            continue;
        }

        particle.entity.setPosition(position);

        // Persistent snow cloud effect
const lifeProgress = particle.life / particle.maxLife;

// Expand initially, then gradually fade
const scale = 0.09 * (0.5 + lifeProgress * 1.8);

particle.entity.setLocalScale(
    scale,
    scale,
    scale
);
    }
}

// --------------------------------------------------
// PISTE BOUNDARY MARKERS
// --------------------------------------------------

for (const side of [-1, 1]) {
    for (let z = -55; z <= 295; z += 12) {

    const x = side * 60;
        const y = groundHeight(x, z);

        // Thin marker pole
        createPrimitive(
            'Piste Marker Pole',
            'cylinder',
            new pc.Vec3(x, y + 0.75, z),
            new pc.Vec3(0.035, 0.75, 0.035),
            poleMaterial
        );

        // Small coloured flag
        const markerMaterial =
            Math.floor((z + 110) / 12) % 2 === 0
                ? redMarkerMaterial
                : blueMarkerMaterial;

        createPrimitive(
            'Piste Marker Flag',
            'box',
            new pc.Vec3(x + side * 0.13, y + 1.25, z),
            new pc.Vec3(0.22, 0.25, 0.035),
            markerMaterial
        );
    }
}

// --------------------------------------------------
// CHAIRLIFT TOWERS AND CONNECTED CABLE
// --------------------------------------------------

const liftX = 20;
const towerPositions = [-75, 65];

const cablePoints: pc.Vec3[] = [];

for (const z of towerPositions) {
    const groundY = groundHeight(liftX, z);
    const towerHeight = 8;

    // Save the exact cable connection point
    cablePoints.push(
        new pc.Vec3(liftX, groundY + towerHeight + 0.7, z)
    );

    // Two tower legs
    for (const side of [-1, 1]) {
        createPrimitive(
            'Lift Tower Leg',
            'box',
            new pc.Vec3(
                liftX + side * 0.8,
                groundY + towerHeight / 2,
                z
            ),
            new pc.Vec3(0.3, towerHeight, 0.3),
            liftMetalMaterial
        );
    }

    // Crossbar
    createPrimitive(
        'Lift Tower Crossbar',
        'box',
        new pc.Vec3(liftX, groundY + 8, z),
        new pc.Vec3(4, 0.35, 0.4),
        liftMetalMaterial
    );

    // Cable support head
    createPrimitive(
        'Lift Tower Head',
        'box',
        new pc.Vec3(liftX, groundY + 8.7, z),
        new pc.Vec3(2.5, 0.8, 0.7),
        liftMetalMaterial
    );
}

// Connect cable directly between tower tops
const start = cablePoints[0];
const end = cablePoints[1];

const cable = new pc.Entity('Chairlift Cable');

cable.addComponent('render', {
    type: 'cylinder',
    material: liftCableMaterial
});

const cableLength = start.distance(end);

cable.setLocalPosition(
    (start.x + end.x) / 2,
    (start.y + end.y) / 2,
    (start.z + end.z) / 2
);

const cableAngle =
    Math.atan2(end.z - start.z, end.y - start.y) * 180 / Math.PI;

cable.setLocalEulerAngles(cableAngle, 0, 0);
cable.setLocalScale(0.045, cableLength / 2, 0.045);

app.root.addChild(cable);

// Return cable
const returnCable = new pc.Entity('Chairlift Return Cable');

returnCable.addComponent('render', {
    type: 'cylinder',
    material: liftCableMaterial
});

returnCable.setLocalPosition(
    (start.x + end.x) / 2 + 5,
    (start.y + end.y) / 2,
    (start.z + end.z) / 2
);

returnCable.setLocalScale(0.045, cableLength / 2, 0.045);
returnCable.setLocalEulerAngles(cableAngle, 0, 0);

app.root.addChild(returnCable);
// --------------------------------------------------
// CHAIRLIFT SEATS
// --------------------------------------------------

interface LiftChair {
    entity: pc.Entity;
    startProgress: number;
}

const liftChairs: LiftChair[] = [];
const returnChairs: LiftChair[] = [];
let chairliftTime = 0;

for (let i = 0; i < 4; i++) {
    const chair = new pc.Entity('Chairlift Seat');

    // Hanger
    const hanger = new pc.Entity('Chair Hanger');
    hanger.addComponent('render', {
        type: 'cylinder',
        material: liftMetalMaterial
    });
    hanger.setLocalPosition(0, -0.8, 0);
    hanger.setLocalScale(0.07, 0.8, 0.07);
    chair.addChild(hanger);

    // Seat base
    const seat = new pc.Entity('Chair Seat');
    seat.addComponent('render', {
        type: 'box',
        material: chairMaterial
    });
    seat.setLocalPosition(0, -1.65, 0);
    seat.setLocalScale(1.5, 0.15, 0.65);
    chair.addChild(seat);

    // Seat back
    const back = new pc.Entity('Chair Back');
    back.addComponent('render', {
        type: 'box',
        material: chairMaterial
    });
    back.setLocalPosition(0, -1.25, -0.28);
    back.setLocalScale(1.5, 0.75, 0.12);
    chair.addChild(back);

    app.root.addChild(chair);

    liftChairs.push({
        entity: chair,
        startProgress: i / 4
    });
}

// Create return chairs ONCE
for (let i = 0; i < 4; i++) {
    const chair = new pc.Entity('Return Chair');

    const hanger = new pc.Entity('Chair Hanger');
    hanger.addComponent('render', {
        type: 'cylinder',
        material: liftMetalMaterial
    });
    hanger.setLocalPosition(0, -0.8, 0);
    hanger.setLocalScale(0.07, 0.8, 0.07);
    chair.addChild(hanger);

    const seat = new pc.Entity('Chair Seat');
    seat.addComponent('render', {
        type: 'box',
        material: chairMaterial
    });
    seat.setLocalPosition(0, -1.65, 0);
    seat.setLocalScale(1.5, 0.15, 0.65);
    chair.addChild(seat);

    const back = new pc.Entity('Chair Back');
    back.addComponent('render', {
        type: 'box',
        material: chairMaterial
    });
    back.setLocalPosition(0, -1.25, -0.28);
    back.setLocalScale(1.5, 0.75, 0.12);
    chair.addChild(back);

    chair.setLocalEulerAngles(0, 180, 0);
    app.root.addChild(chair);

    returnChairs.push({
        entity: chair,
        startProgress: i / 4
    });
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

// Ski goggles
const goggles = new pc.Entity('Ski Goggles');

goggles.addComponent('render', {
    type: 'box',
    material: goggleMaterial
});

goggles.setLocalPosition(0, 1.08, 0.19);
goggles.setLocalScale(0.34, 0.12, 0.08);

skier.addChild(goggles);

// Helmet side details
for (const side of [-1, 1]) {
    const helmetDetail = new pc.Entity('Helmet Detail');

    helmetDetail.addComponent('render', {
        type: 'box',
        material: detailMaterial
    });

    helmetDetail.setLocalPosition(side * 0.19, 1.08, 0);
    helmetDetail.setLocalScale(0.035, 0.16, 0.18);

    skier.addChild(helmetDetail);
}

// Jacket zipper
const zipper = new pc.Entity('Jacket Zipper');

zipper.addComponent('render', {
    type: 'box',
    material: detailMaterial
});

zipper.setLocalPosition(0, 0.42, 0.205);
zipper.setLocalScale(0.025, 0.55, 0.015);

skier.addChild(zipper);

// Legs
const legs = new pc.Entity('Ski Pants');
legs.addComponent('render', {
    type: 'box',
    material: pantsMaterial
});
legs.setLocalPosition(0, -0.35, 0);
legs.setLocalScale(0.48, 0.55, 0.35);
skier.addChild(legs);

// --------------------------------------------------
// SKI BOOTS
// --------------------------------------------------

const boots: pc.Entity[] = [];

for (const x of [-0.22, 0.22]) {
    const boot = new pc.Entity('Ski Boot');

    boot.addComponent('render', {
        type: 'box',
        material: skiMaterial
    });

    boot.setLocalPosition(x, -0.68, 0.15);
    boot.setLocalScale(0.22, 0.3, 0.4);

    skier.addChild(boot);
    boots.push(boot);
}

// --------------------------------------------------
// SKI BINDINGS
// --------------------------------------------------

const bindings: pc.Entity[] = [];

for (const x of [-0.22, 0.22]) {
    const binding = new pc.Entity('Ski Binding');

    binding.addComponent('render', {
        type: 'box',
        material: trunkMaterial
    });

    binding.setLocalPosition(x, -0.79, 0.2);
    binding.setLocalScale(0.16, 0.12, 0.3);

    skier.addChild(binding);
    bindings.push(binding);
}

// --------------------------------------------------
// SKIER ARMS, GLOVES AND POLES
// --------------------------------------------------

function createArm(side: number, name: string): pc.Entity {
    const arm = new pc.Entity(name);
    skier.addChild(arm);

    arm.setLocalPosition(side * 0.42, 0.55, 0);

    // Jacket sleeve
    const sleeve = new pc.Entity('Jacket Sleeve');
    sleeve.addComponent('render', {
        type: 'box',
        material: jacketMaterial
    });
    sleeve.setLocalPosition(0, -0.25, 0.12);
    sleeve.setLocalScale(0.19, 0.55, 0.2);
    arm.addChild(sleeve);

    // Glove
    const glove = new pc.Entity('Glove');
    glove.addComponent('render', {
        type: 'sphere',
        material: skiMaterial
    });
    glove.setLocalPosition(0, -0.55, 0.2);
    glove.setLocalScale(0.16, 0.16, 0.16);
    arm.addChild(glove);

    // Ski pole
    const pole = new pc.Entity('Ski Pole');
    pole.addComponent('render', {
        type: 'cylinder',
        material: skiMaterial
    });
    pole.setLocalPosition(0, -0.85, 0.35);
    pole.setLocalScale(0.035, 0.85, 0.035);
    pole.setLocalEulerAngles(12, 0, side * 12);
    arm.addChild(pole);

    return arm;
}

const leftArm = createArm(-1, 'Left Arm');
const rightArm = createArm(1, 'Right Arm');

// Two skis
const skis: pc.Entity[] = [];

for (const x of [-0.22, 0.22]) {
    const ski = new pc.Entity('Ski');
    ski.addComponent('render', {
        type: 'box',
        material: skiMaterial
    });
    ski.setLocalPosition(x, -0.85, 0.2);
    ski.setLocalScale(0.13, 0.09, 2.1);
    skier.addChild(ski);
    skis.push(ski);
}

// Starting position
let skierX = 0;
let skierZ = -40;
let speed = 0;
// JUMP PHYSICS
let jumpHeight = 0;
let verticalVelocity = 0;
let isJumping = false;
let airRotation = 0;
let landedRotation = 0;
let totalScore = 0;
let lastTrickScore = 0;
let lastTrickName = "";
let carvingLean = 0;
let wasBeforeRamp = true;
let rampTriggered = false;
let landingCompression = 0;
const jumpStrength = 9;
const gravity = 20;
// Skiing physics
let skierHeading = 0;

function updateSkierPosition() {
    const smoothGround = groundHeight(skierX, skierZ)
        - 0.025 * Math.sin(skierX * 7.85);

    const y = smoothGround + 0.9 - landingCompression;

    skier.setPosition(skierX, y, skierZ);
}
// --------------------------------------------------
// DYNAMIC SKI TRACKS
// --------------------------------------------------

type TrackPair = [pc.Vec3, pc.Vec3];

const trackSegments: pc.Entity[] = [];

const TRACK_SAMPLE_DISTANCE = 0.4;
const MAX_TRACK_SEGMENTS = 300;

let previousTrackPoints: TrackPair | null = null;

// Calculate the world positions of both skis
function getCurrentTrackPoints(): TrackPair {

    const heading = skier.getEulerAngles().y * Math.PI / 180;

    const sin = Math.sin(heading);
    const cos = Math.cos(heading);

    function getSkiPoint(offset: number): pc.Vec3 {

        const x = skierX + offset * cos + 0.2 * sin;
        const z = skierZ - offset * sin + 0.2 * cos;

        const y = groundHeight(x, z) + 0.008;

        return new pc.Vec3(x, y, z);
    }

    return [
        getSkiPoint(-0.22),
        getSkiPoint(0.22)
    ];
}

// Create one short section of ski track
function createTrackSegment(
    start: pc.Vec3,
    end: pc.Vec3
) {

    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const dz = end.z - start.z;

    const length = Math.hypot(dx, dy, dz);
    const horizontalLength = Math.hypot(dx, dz);

    if (length < 0.025) return;

    const midpoint = new pc.Vec3(
        (start.x + end.x) / 2,
        (start.y + end.y) / 2,
        (start.z + end.z) / 2
    );

    const track = createPrimitive(
        'Ski Track',
        'box',
        midpoint,
        new pc.Vec3(0.055, 0.012, length),
        trackMaterial
    );

    const yaw = Math.atan2(dx, dz) * 180 / Math.PI;
    const pitch = -Math.atan2(dy, horizontalLength) * 180 / Math.PI;

    track.setEulerAngles(pitch, yaw, 0);

    trackSegments.push(track);

    // Remove the oldest tracks when the limit is reached
    while (trackSegments.length > MAX_TRACK_SEGMENTS) {
        const oldestTrack = trackSegments.shift();

        oldestTrack?.destroy();
    }
}

function updateSkiTracks() {
    const currentPoints = getCurrentTrackPoints();

    if (!previousTrackPoints) {
        previousTrackPoints = currentPoints.map(p => p.clone()) as TrackPair;
        return;
    }

    for (let i = 0; i < 2; i++) {
    const previous = previousTrackPoints[i];
    const current = currentPoints[i];

    const distance = previous.distance(current);

        if (distance >= TRACK_SAMPLE_DISTANCE) {

            const segments = Math.ceil(distance / TRACK_SAMPLE_DISTANCE);

            for (let j = 1; j <= segments; j++) {

                const t = j / segments;

                const point = new pc.Vec3().lerp(previous, current, t);

                const segmentStart = new pc.Vec3().lerp(
                    previous,
                    current,
                    (j - 1) / segments
                );

                createTrackSegment(segmentStart, point);
            }

            previousTrackPoints[i] = current.clone();
        }
    }
}

function resetSkiTracks() {
    previousTrackPoints = null;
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
const trickDisplay = document.createElement('div');
trickDisplay.style.position = 'absolute';
trickDisplay.style.top = '80px';
trickDisplay.style.left = '50%';
trickDisplay.style.transform = 'translateX(-50%)';
trickDisplay.style.color = 'white';
trickDisplay.style.fontSize = '28px';
trickDisplay.style.fontWeight = 'bold';
trickDisplay.style.textAlign = 'center';
trickDisplay.style.textShadow = '2px 2px 5px black';
trickDisplay.style.zIndex = '100';
document.body.appendChild(trickDisplay);

const scoreDisplay = document.createElement('div');
scoreDisplay.style.position = 'absolute';
scoreDisplay.style.top = '120px';
scoreDisplay.style.left = '50%';
scoreDisplay.style.transform = 'translateX(-50%)';
scoreDisplay.style.color = 'white';
scoreDisplay.style.fontSize = '20px';
scoreDisplay.style.textShadow = '2px 2px 5px black';
scoreDisplay.style.zIndex = '100';
document.body.appendChild(scoreDisplay);

app.on('update', (dt: number) => {
    // Move chairlift seats along the cable
chairliftTime += dt;

const start = cablePoints[0];
const end = cablePoints[1];

// --------------------------------------------------
// CHAIRLIFT ANIMATION
// --------------------------------------------------


for (const chair of liftChairs) {
    const progress = (
        chair.startProgress + chairliftTime * 0.035
    ) % 1;

    const x = start.x + (end.x - start.x) * progress;
    const y = start.y + (end.y - start.y) * progress;
    const z = start.z + (end.z - start.z) * progress;

    chair.entity.setPosition(x, y, z);
}

for (const chair of returnChairs) {
    const progress = (
        chair.startProgress - chairliftTime * 0.035 + 1
    ) % 1;

    const x = start.x + (end.x - start.x) * progress + 5;
    const y = start.y + (end.y - start.y) * progress;
    const z = start.z + (end.z - start.z) * progress;

    chair.entity.setPosition(x, y, z);
}


    const left = keys['a'] || keys['arrowleft'];
    const right = keys['d'] || keys['arrowright'];
    const accelerate = keys['w'] || keys['arrowup'];
    const brake = keys['s'] || keys['arrowdown'];
    const jumpPressed = keys[' '];

// --------------------------------------------------
// SPEED PHYSICS
// --------------------------------------------------

// Acceleration (4x original)
if (accelerate) {
    if (speed < 55.56) {
        speed += 56.0 * dt;
    } else {
        speed += 12.0 * dt;
    }
} else {
    speed -= 0.35 * dt;
}

// Maximum speed (4x original)
speed = Math.max(0, Math.min(speed, 520));
// JUMP
const rampLaunchPoints = [
    { x: -25, z: 26 },
    { x: 22, z: 91 },
    { x: -18, z: 162 },
    { x: 27, z: 238 }
];

const reachedRamp = rampLaunchPoints.some(
    ramp =>
        skierZ >= ramp.z - 1 &&
        skierZ <= ramp.z + 1 &&
        Math.abs(skierX - ramp.x) < 7
);

if (
    !isJumping &&
    speed > 5 &&
    (jumpPressed || reachedRamp)
) {
    isJumping = true;

    if (reachedRamp) {
        const rampBoost = 3 + Math.min(speed * 0.12, 7);
        verticalVelocity = jumpStrength + rampBoost;
    } else {
        verticalVelocity = jumpStrength * 0.65 + speed * 0.06;
    }
}
let landedThisFrame = false;
// AIRBORNE PHYSICS
if (isJumping) {
    const previousJumpHeight = jumpHeight;

    verticalVelocity -= gravity * dt;
    jumpHeight += verticalVelocity * dt;

    // Aerial spins
    if (keys['a'] || keys['arrowleft']) {
        airRotation += 360 * dt;
    }

    if (keys['d'] || keys['arrowright']) {
        airRotation -= 360 * dt;
    }

// NORMAL SNOW LANDING
if (isJumping && jumpHeight <= 0) {
    jumpHeight = 0;
    verticalVelocity = 0;
    isJumping = false;
    landedThisFrame = true;
    rampTriggered = false;
    landingCompression = 0.12;
}
// TRICK SCORING — ONLY WHEN LANDING
if (landedThisFrame) {
    const trickDegrees =
        Math.round(Math.abs(airRotation) / 180) * 180;

    if (trickDegrees >= 180) {
        const rotations = trickDegrees / 180;

        if (rotations === 1) lastTrickScore = 100;
        else if (rotations === 2) lastTrickScore = 250;
        else if (rotations === 3) lastTrickScore = 450;
        else if (rotations === 4) lastTrickScore = 700;
        else lastTrickScore = 700 + (rotations - 4) * 200;

        lastTrickName = `${trickDegrees}° SPIN`;
        totalScore += lastTrickScore;

        trickDisplay.textContent =
            `${lastTrickName}  +${lastTrickScore}`;
    } else {
        lastTrickScore = 0;
        lastTrickName = "";
        trickDisplay.textContent = "";
    }

    scoreDisplay.textContent = `TOTAL SCORE: ${totalScore}`;

    landedRotation += airRotation;
    landedRotation = Math.round(landedRotation / 180) * 180;

    airRotation = 0;

    resetSkiTracks();
}

// CLOSE AIRBORNE PHYSICS
}

// Braking
if (brake) {
    speed -= 10 * dt;
}


// Maximum speed: 160 km/h
speed = Math.max(0, Math.min(speed, 65));

    
    // --------------------------------------------------
    // REALISTIC CARVING PHYSICS
    // --------------------------------------------------

    let steering = 0;

    if (left) steering += 1;
    if (right) steering -= 1;
const hockeyStopping = brake && speed > 5 && steering !== 0;

// ADVANCED CARVING PHYSICS

// Turning radius increases with speed
const speedFactor = Math.max(0.35, speed / 27.78);

// Tighter turns at low speed, wider turns at high speed
const normalTurnRate = 75 / speedFactor;
const brakingTurnRate = 115 / speedFactor;

const turnRate = brake
    ? brakingTurnRate
    : normalTurnRate;

// Smooth acceleration into the turn
skierHeading += steering * turnRate * dt;

// Limit maximum heading
skierHeading = Math.max(-85, Math.min(85, skierHeading));
   // Convert actual ski direction to radians
const headingRadians = skierHeading * Math.PI / 180;

    // Move in the direction the skis are pointing
const movementSpeed = speed * 0.40;

// FORWARD MOVEMENT
const nextX =
    skierX + Math.sin(headingRadians) * movementSpeed * dt;

const nextZ =
    skierZ + Math.cos(headingRadians) * movementSpeed * dt;

skierX = nextX;
skierZ = nextZ;

// Sideways slide when braking and turning
if (brake && steering !== 0) {
    const slideAmount = steering * speed * 0.035;

    skierX += Math.cos(headingRadians) * slideAmount * dt;
    skierZ -= Math.sin(headingRadians) * slideAmount * dt;
}

    // Keep skier inside the mountain
skierX = Math.max(-55, Math.min(55, skierX));

    // Smooth landing recovery
landingCompression = Math.max(
    0,
    landingCompression - dt * 0.8
);
    // Update skier position on the terrain
    updateSkierPosition();

if (isJumping || jumpHeight > 0 || landingCompression > 0) {
    skier.setPosition(
        skierX,
        groundHeight(skierX, skierZ) + 0.9 + jumpHeight - landingCompression,
        skierZ
    );
}

    // DYNAMIC CARVING LEAN
const leanSpeedFactor = Math.min(speed / 35, 1.5);

const targetLean = -steering * 22 * leanSpeedFactor;

// Smooth lean transitions
const leanSmoothness = Math.min(1, dt * 5);

carvingLean += (targetLean - carvingLean) * leanSmoothness;

skier.setEulerAngles(
    0,
    skierHeading + landedRotation + airRotation,
    isJumping ? 0 : carvingLean
);

// SKIER BODY ANIMATION

// Upper body leans into turns
torso.setLocalEulerAngles(0, 0, carvingLean * 0.8);

// Head stays relatively upright
head.setLocalEulerAngles(0, 0, carvingLean * 0.15);

// Legs bend slightly with speed
const kneeBend = Math.min(speed * 0.35, 15);
legs.setLocalEulerAngles(kneeBend, 0, 0);

// Skis angle during carving
const skiAngle = -steering * Math.min(speed * 0.4, 12);

// Hockey stop ski rotation
const hockeyStopAngle = brake && speed > 5 && steering !== 0
    ? steering * 55
    : 0;

const finalSkiAngle = skiAngle + hockeyStopAngle;

// Slightly lift ski tips while braking
const skiTipLift = brake ? -8 : 0;

skis[0].setLocalEulerAngles(skiTipLift, finalSkiAngle, 0);
skis[1].setLocalEulerAngles(skiTipLift, finalSkiAngle, 0);
// Arm movement while skiing
const armSwing = steering * 12;
const armMovement = Math.min(speed * 0.25, 12);

leftArm.setLocalEulerAngles(
    armMovement,
    0,
    -15 - armSwing
);

rightArm.setLocalEulerAngles(
    armMovement,
    0,
    15 - armSwing
);

// Small boot movement during carving
const bootTilt = steering * Math.min(speed * 0.12, 5);

for (const boot of boots) {
    boot.setLocalEulerAngles(bootTilt, 0, 0);
}

// Dynamic ski lift while braking
const skiLift = hockeyStopping
    ? 0.20
    : brake
        ? 0.10
        : 0;

skis[0].setLocalPosition(-0.22, -0.85 + skiLift, 0.2);
skis[1].setLocalPosition(0.22, -0.85 + skiLift, 0.2);

    // Update ski tracks
   if (!isJumping && jumpHeight <= 0.05) {
    updateSkiTracks();
    updateSnowSpray(dt, steering, brake, hockeyStopping);
}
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
    speedDisplay.textContent = Math.round(speed * 3.6 * (0.20 / 0.12) * 0.25).toString();
});

// Initial placement
updateSkierPosition();

// Start the game after everything is initialized
app.start();