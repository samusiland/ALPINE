import * as pc from 'playcanvas';
import { groundHeight } from '../world/heightfield';
import { player } from '../player';
import { skier } from '../skier';
import { createPrimitive } from '../primitives';
import { trackMaterial } from '../materials';

// --------------------------------------------------
// DYNAMIC SKI TRACKS
// --------------------------------------------------

type TrackPair = [pc.Vec3, pc.Vec3];

const TRACK_SAMPLE_DISTANCE = 0.4;
const MAX_TRACK_SEGMENTS = 300;

const trackSegments: pc.Entity[] = [];
let previousTrackPoints: TrackPair | null = null;

// Calculate the world positions of both skis
function getCurrentTrackPoints(): TrackPair {
    const heading = skier.getEulerAngles().y * Math.PI / 180;

    const sin = Math.sin(heading);
    const cos = Math.cos(heading);

    function getSkiPoint(offset: number): pc.Vec3 {
        const x = player.x + offset * cos + 0.2 * sin;
        const z = player.z - offset * sin + 0.2 * cos;
        const y = groundHeight(x, z) + 0.03;

        return new pc.Vec3(x, y, z);
    }

    return [getSkiPoint(-0.22), getSkiPoint(0.22)];
}

// Create one short section of ski track
function createTrackSegment(start: pc.Vec3, end: pc.Vec3) {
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
        trackSegments.shift()?.destroy();
    }
}

export function updateSkiTracks() {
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
                const segmentStart = new pc.Vec3().lerp(previous, current, (j - 1) / segments);
                const segmentEnd = new pc.Vec3().lerp(previous, current, j / segments);

                createTrackSegment(segmentStart, segmentEnd);
            }

            previousTrackPoints[i] = current.clone();
        }
    }
}

// Start a fresh track (e.g. after landing a jump)
export function resetSkiTracks() {
    previousTrackPoints = null;
}
