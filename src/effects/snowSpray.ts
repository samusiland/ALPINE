import * as pc from 'playcanvas';
import { app } from '../engine';
import { groundHeight } from '../world/heightfield';
import { player } from '../player';
import { snowParticleMaterial } from '../materials';

// --------------------------------------------------
// SNOW SPRAY PARTICLE SYSTEM
// A fixed pool of small snowballs that are reused.
// --------------------------------------------------

interface SnowParticle {
    entity: pc.Entity;
    position: pc.Vec3;
    velocity: pc.Vec3;
    life: number;
    maxLife: number;
}

const MAX_SNOW_PARTICLES = 55;
const snowParticles: SnowParticle[] = [];
let snowEmissionTimer = 0;

export function createSnowSpray() {
    for (let i = 0; i < MAX_SNOW_PARTICLES; i++) {
        const entity = new pc.Entity('Snow Particle');

        entity.addComponent('render', {
            type: 'sphere',
            material: snowParticleMaterial
        });

        entity.setLocalScale(0.09, 0.09, 0.09);
        entity.enabled = false;

        app.root.addChild(entity);

        snowParticles.push({
            entity,
            position: new pc.Vec3(),
            velocity: new pc.Vec3(),
            life: 0,
            maxLife: 0
        });
    }
}

function spawnSnowParticle(hockeyStopping: boolean, steering: number) {
    const particle = snowParticles.find(p => p.life <= 0);

    if (!particle) return;

    const heading = player.heading * Math.PI / 180;
    const side = Math.random() > 0.5 ? 1 : -1;

    const x = player.x + side * 0.25;
    const z = player.z - 0.35;

    particle.position.set(x, groundHeight(x, z) + 0.15, z);
    particle.entity.setPosition(particle.position);

    // Snow spray intensity
    const turnIntensity = Math.min(Math.abs(steering), 1);
    const speedIntensity = Math.min(player.speed / 14, 1.5);
    const sprayPower = turnIntensity * speedIntensity;

    // Snow sprays away from the turn
    const turnDirection = steering > 0 ? -1 : 1;

    const backwardSpeed = 1.5 + Math.random() * 2.5;

    const sidewaysSpeed =
        turnDirection * (1 + sprayPower * 5) +
        (Math.random() - 0.5) * 1.5;

    const finalSidewaysSpeed = hockeyStopping ? sidewaysSpeed * 2 : sidewaysSpeed;

    particle.velocity.set(
        -Math.sin(heading) * backwardSpeed + Math.cos(heading) * finalSidewaysSpeed,
        1.5 + Math.random() * 2.5 + sprayPower * 2,
        -Math.cos(heading) * backwardSpeed - Math.sin(heading) * finalSidewaysSpeed
    );

    particle.life = hockeyStopping
        ? 1.8 + Math.random() * 1.2
        : 0.7 + Math.random() * 0.5;

    particle.maxLife = particle.life;
    particle.entity.enabled = true;
}

// onSnow = false while in the air: no new spray, but existing snow keeps flying
export function updateSnowSpray(
    dt: number,
    onSnow: boolean,
    steering: number,
    braking: boolean,
    hockeyStopping: boolean
) {
    const turnIntensity = Math.min(Math.abs(steering), 1);
    const speedIntensity = Math.min(player.speed / 14, 1.5);

    // Stronger spray at higher speeds and during sharper turns
    const carvingIntensity = turnIntensity * speedIntensity;

    // Only generate spray when actually turning or braking
    if (onSnow && player.speed > 1.2 && (turnIntensity > 0.08 || braking)) {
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

        const position = particle.position;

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

        // Expand initially, then gradually shrink away
        const lifeProgress = particle.life / particle.maxLife;
        const scale = 0.09 * (0.5 + lifeProgress * 1.8);

        particle.entity.setLocalScale(scale, scale, scale);
    }
}
