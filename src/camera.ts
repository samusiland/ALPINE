import * as pc from 'playcanvas';
import { cameraEntity } from './engine';
import { player } from './player';
import { skier } from './skier';
import { surfaceHeight, liftUpSide } from './world/ground';
import { settings } from './settings';

// --------------------------------------------------
// THIRD-PERSON CHASE CAMERA
//
// - Sits behind the skier and turns with the direction they ski
// - Pulls back and widens the view at speed, for a sense of speed
// - Never goes into the snow
// - Doesn't spin with aerial tricks (it follows the travel direction)
// - When the menu is open, swings round to show the skier from the front
// - On the chairlift, watches from beside the chair
// --------------------------------------------------

const BASE_DISTANCE = 7.5;      // metres behind the skier
const SPEED_DISTANCE = 2.5;     // extra distance at top speed
const BASE_HEIGHT = 2.8;        // metres above the skier
const LOOK_AHEAD = 6;           // look at a point this far in front of the skier
const MIN_CLEARANCE = 1.6;      // never closer than this to the snow
const BASE_FOV = 62;            // field of view (degrees)
const SPEED_FOV = 10;           // extra field of view at top speed
const FULL_SPEED = 100 / 3.6;   // speed (m/s) where the speed effects are strongest
const BODY_HEIGHT = 1.0;        // the skier's position is at the feet; aim at the body

const TURN_SMOOTHING = 3;       // how quickly the camera swings round
const HEIGHT_SMOOTHING = 10;    // how quickly it follows up and down
const SHOWCASE_SMOOTHING = 3;   // how quickly it moves to/from the menu view

let yaw = 0;                    // camera direction in degrees (0 = downhill)
// Indoors: where the camera goes instead (fills in position and target)
let indoorView: ((position: pc.Vec3, target: pc.Vec3) => boolean) | null = null;
export function setIndoorView(view: ((position: pc.Vec3, target: pc.Vec3) => boolean) | null) {
    indoorView = view;
}

// Behind a start screen (the career hub): a camera of its own, away from
// the skier. Called every frame (menuOpen says whether the menu is up);
// fills in position and target and gives the field of view, or null
// when it isn't showing.
type SceneryView = (dt: number, menuOpen: boolean, position: pc.Vec3, target: pc.Vec3) => number | null;
let menuScenery: SceneryView | null = null;
let sceneryShowing = false;
export function setMenuScenery(view: SceneryView | null) {
    menuScenery = view;
}

let focusY = 0;                 // smoothed skier height
let cameraY = 0;                // smoothed camera height
let lastBodyY = 0;              // (flying: the heights last frame)
let lastWantedY = 0;
let speedAmount = 0;            // 0 = stopped, 1 = full speed
let showcaseAmount = 0;         // 0 = chase view, 1 = menu view
let rideAmount = 0;             // 0 = chase view, 1 = chairlift view
let flyAmount = 0;              // 0 = chase view, 1 = pulled back to show the wing
let suitAmount = 0;             // 0 = chase view, 1 = pulled back behind the wingsuit
let footAmount = 0;             // 0 = chase view, 1 = closer, at walking height
let heliAmount = 0;             // 0 = chase view, 1 = well back, to see the whole helicopter
let climbAmount = 0;            // 0 = chase view, 1 = low behind you, looking up the ridge at you and your guide
let snapNextFrame = true;

const chasePosition = new pc.Vec3();
const chaseTarget = new pc.Vec3();
const showcasePosition = new pc.Vec3();
const showcaseTarget = new pc.Vec3();
const ridePosition = new pc.Vec3();
const rideTarget = new pc.Vec3();
const finalPosition = new pc.Vec3();
const finalTarget = new pc.Vec3();

// Smoothly move `current` towards `target`; `rate` is how fast (per second)
function approach(current: number, target: number, rate: number, dt: number): number {
    return current + (target - current) * Math.min(1, rate * dt);
}

// Difference between two angles, always the short way round (-180..180)
function angleDifference(from: number, to: number): number {
    return ((to - from + 540) % 360) - 180;
}

function easeInOut(t: number): number {
    return t * t * (3 - 2 * t);
}

// Jump straight to the right place next frame (after a restart)
export function snapCamera() {
    snapNextFrame = true;
}

export function initCamera() {
    snapCamera();
    updateCamera(0, false);
}

export function updateCamera(dt: number, menuOpen: boolean) {
    const feet = skier.getPosition();
    const bodyY = feet.y + BODY_HEIGHT;

    if (snapNextFrame) {
        yaw = player.heading;
        focusY = bodyY;
        cameraY = bodyY + BASE_HEIGHT;
        lastBodyY = bodyY;
        lastWantedY = cameraY;
        speedAmount = Math.min(1, player.speed / FULL_SPEED);
        rideAmount = player.riding && !player.inTaxi ? 1 : 0;
        snapNextFrame = false;
    }

    // ---------- CHASE VIEW ----------
    yaw += angleDifference(yaw, player.heading) * Math.min(1, TURN_SMOOTHING * dt);
    // Flying (wingsuit, wing) the skier falls fast and steadily: chasing
    // the height would leave a lag that wobbles with the frame rate (the
    // skier shakes on screen). So follow it exactly, and only smooth out
    // sudden changes (the gap to it fades away).
    // (and the helicopter: on the autopilot it climbs and drops fast)
    const flying = player.wingsuit || player.gliding || player.rocketFlight || player.inHeli;
    if (flying && dt > 0) focusY = bodyY + (focusY - lastBodyY) * Math.exp(-HEIGHT_SMOOTHING * dt);
    else focusY = approach(focusY, bodyY, HEIGHT_SMOOTHING, dt);
    lastBodyY = bodyY;
    speedAmount = approach(speedAmount, Math.min(1, player.speed / FULL_SPEED), 2, dt);

    const yawRadians = yaw * Math.PI / 180;
    const forwardX = Math.sin(yawRadians);
    const forwardZ = Math.cos(yawRadians);

    // Under the speed-flying wing: further back and higher, so the wing
    // (4.5 m above the skier) is in the picture too
    flyAmount = approach(flyAmount, player.gliding ? player.wingOpen : 0, 1.5, dt === 0 ? 1 : dt);
    const fly = easeInOut(flyAmount);
    // On foot: closer and lower, like walking behind someone
    footAmount = approach(footAmount, player.onFoot || player.skinning ? 1 : 0, 2, dt === 0 ? 1 : dt);
    const foot = easeInOut(footAmount);
    // In the helicopter: well back and above, the whole machine in view
    heliAmount = approach(heliAmount, player.inHeli ? 1 : 0, 2, dt === 0 ? 1 : dt);
    const heli = easeInOut(heliAmount);
    // In the wingsuit: further back, to see the flight and the ground coming
    suitAmount = approach(suitAmount, player.wingsuit ? 1 : 0, 1.5, dt === 0 ? 1 : dt);
    const suit = easeInOut(suitAmount);
    // Climbing a ridge (the Matterhorn): back and above, looking down the
    // ridge past you to your guide (and the drop on both sides)
    climbAmount = approach(climbAmount, player.climbing ? 1 : 0, 1.5, dt === 0 ? 1 : dt);
    const climb = easeInOut(climbAmount);
    const distance = (BASE_DISTANCE + SPEED_DISTANCE * speedAmount + 6 * fly + 4 * suit - 3.3 * foot + 15 * heli + 3.5 * climb) * settings.cameraDistance;
    const height = (BASE_HEIGHT + 0.5 * speedAmount + 1.2 * fly + 1.0 * suit - 1.1 * foot + 3.5 * heli + 1.3 * climb) * settings.cameraDistance;

    const x = player.x - forwardX * distance;
    const z = player.z - forwardZ * distance;

    // Stay above the snow behind the skier (it's uphill, so it can be high)
    const wantedY = Math.max(focusY + height, surfaceHeight(x, z) + MIN_CLEARANCE);
    if (dt === 0) cameraY = wantedY;
    else if (flying) cameraY = wantedY + (cameraY - lastWantedY) * Math.exp(-HEIGHT_SMOOTHING * dt);
    else cameraY = approach(cameraY, wantedY, HEIGHT_SMOOTHING, dt);
    lastWantedY = wantedY;
    cameraY = Math.max(cameraY, surfaceHeight(x, z) + MIN_CLEARANCE);

    chasePosition.set(x, cameraY, z);
    chaseTarget.set(
        player.x + forwardX * LOOK_AHEAD * (1 - 0.5 * foot),
        focusY + 0.3 + 2.2 * fly + 0.4 * foot + 1.2 * heli + 0.7 * climb,
        player.z + forwardZ * LOOK_AHEAD * (1 - 0.5 * foot)
    );

    // ---------- CHAIRLIFT VIEW ----------
    // Beside and a little behind the chair, on the outside of the lift
    const travel = player.heading * Math.PI / 180;
    const travelX = Math.sin(travel);
    const travelZ = Math.cos(travel);
    const outsideX = Math.cos(travel) * -liftUpSide;
    const outsideZ = -Math.sin(travel) * -liftUpSide;

    ridePosition.set(
        feet.x + outsideX * 4.5 - travelX * 4,
        feet.y + 2.4,
        feet.z + outsideZ * 4.5 - travelZ * 4
    );
    rideTarget.set(feet.x + travelX * 5, feet.y + 0.9, feet.z + travelZ * 5);

    // (in a taxi: the chase view, behind it)
    rideAmount = approach(rideAmount, player.riding && !player.inTaxi ? 1 : 0, 2.5, dt === 0 ? 1 : dt);
    const rideBlend = easeInOut(rideAmount);
    chasePosition.lerp(chasePosition, ridePosition, rideBlend);
    chaseTarget.lerp(chaseTarget, rideTarget, rideBlend);

    // ---------- MENU (SHOWCASE) VIEW ----------
    // In front of the skier, slightly to one side, looking at them
    const facing = (player.heading + player.landedRotation + player.airRotation) * Math.PI / 180;
    const frontX = Math.sin(facing);
    const frontZ = Math.cos(facing);
    const sideX = Math.cos(facing);
    const sideZ = -Math.sin(facing);

    // (flying: further back and aimed higher, so the wing above is in the picture too)
    const showcaseDistance = 5.2 + 6 * fly;
    const showcaseX = feet.x + frontX * showcaseDistance + sideX * (1.2 + 1.5 * fly);
    const showcaseZ = feet.z + frontZ * showcaseDistance + sideZ * (1.2 + 1.5 * fly);

    showcasePosition.set(
        showcaseX,
        Math.max(bodyY + 0.4 + 1.5 * fly, surfaceHeight(showcaseX, showcaseZ) + 0.8),
        showcaseZ
    );
    // Aim a little to the side so the skier appears to the right of the menu
    showcaseTarget.set(
        feet.x - sideX * (1.8 + 2.2 * fly),
        bodyY + 2.4 * fly,
        feet.z - sideZ * (1.8 + 2.2 * fly)
    );

    showcaseAmount = approach(showcaseAmount, menuOpen ? 1 : 0, SHOWCASE_SMOOTHING, dt === 0 ? 1 : dt);
    const blend = easeInOut(showcaseAmount);

    // ---------- INDOORS ----------
    // In your home (resort/homeInterior.ts): close behind you, kept
    // inside the walls (and no swinging round to the front for the menu)
    let mix = blend;
    if (indoorView && indoorView(chasePosition, chaseTarget)) mix = 0;

    // ---------- THE START SCREEN'S OWN VIEW ----------
    const sceneryFov = menuScenery ? menuScenery(dt, menuOpen, finalPosition, finalTarget) : null;
    if (sceneryFov !== null) {
        sceneryShowing = true;
        cameraEntity.setPosition(finalPosition);
        cameraEntity.lookAt(finalTarget);
        cameraEntity.camera!.fov = sceneryFov;
        return;
    }
    if (sceneryShowing) {
        // (cut straight back to the skier: no long glide across the mountains)
        sceneryShowing = false;
        showcaseAmount = menuOpen ? 1 : 0;
        if (!menuOpen) mix = 0;
        else if (mix > 0) mix = 1;
    }

    // ---------- COMBINE ----------
    finalPosition.lerp(chasePosition, showcasePosition, mix);
    finalTarget.lerp(chaseTarget, showcaseTarget, mix);

    cameraEntity.setPosition(finalPosition);
    cameraEntity.lookAt(finalTarget);

    // Wider view at speed makes it feel faster
    cameraEntity.camera!.fov = BASE_FOV + SPEED_FOV * speedAmount * (1 - mix) - 12 * mix;
}
