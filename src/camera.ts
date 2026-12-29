import * as pc from 'playcanvas';
import { app, cameraEntity } from './engine';
import { player } from './player';
import { skier, eyePoint, hideBody, readTrickTurn } from './skier';
import { updateHelmetView } from './helmetView';
import { surfaceHeight, liftUpSide } from './world/ground';
import { settings, saveSettings } from './settings';
import { lookStick } from './input';
import { isReplay } from './replay';
import { showTrick } from './hud';
import { fall } from './falls';

// --------------------------------------------------
// THIRD-PERSON CHASE CAMERA
//
// - Sits behind the skier and turns with the direction they ski
// - Pulls back and widens the view at speed, for a sense of speed
// - Never goes into the snow, or into a house: it comes in closer when
//   there's a wall behind you, and up over your head right against one
// - Doesn't spin with aerial tricks (it follows the travel direction);
//   the helmet cam does: it's on your head, so it spins and flips with you
// - When the menu is open, swings round to show the skier from the front
// - On the chairlift, watches from beside the chair
// - C: the HELMET CAM, the view from your own eyes (skiing, walking, on
//   a sled, under the wing or the parachute, in the wingsuit; the chase
//   camera comes back on lifts, in a crash). Your gloves and poles show
//   in the corners (helmetView.ts)
// - Drag the mouse (or the controller's right stick) to look around:
//   the camera swings round you (or your head turns, in the helmet cam),
//   and eases back behind you a moment after you let go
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

// Houses the camera must stay out of (resort/houseWalls.ts): how much of
// the way from a to b, 0 to 1, is clear of them, and whether a spot is
// right beside one
type CameraWalls = (ax: number, ay: number, az: number, bx: number, by: number, bz: number) => number;
let cameraWalls: CameraWalls | null = null;
let besideHouse: (x: number, z: number) => boolean = () => false;
export function setCameraWalls(walls: CameraWalls, beside: (x: number, z: number) => boolean) {
    cameraWalls = walls;
    besideHouse = beside;
}
const HEAD_UP_FROM_BODY = 0.5;  // your head, above the middle of your body (m)
const OVERHEAD = 1.9;           // less room than this behind you: the camera rises over your head
const INDOOR_BODY = 0.8;        // indoors, closer to you than this it looks out of your own eyes
let room = Infinity;            // metres the chase camera has behind you (its full distance when nothing's in the way)
let showTurn = 0;               // the menu's view: degrees round from straight in front of you, where there's room
let showFrom: { x: number; z: number } | null = null;   // (worked out for you standing here)

// Behind a start screen (the career hub): a camera of its own, away from
// the skier. Called every frame (menuOpen says whether the menu is up);
// fills in position and target and gives the field of view, or null
// when it isn't showing.
// (more than one: the career hub's tour, the ski room; each is asked every
// frame, and the first that's showing gives the view)
type SceneryView = (dt: number, menuOpen: boolean, position: pc.Vec3, target: pc.Vec3) => number | null;
const menuSceneries: SceneryView[] = [];
let sceneryShowing = false;
export function setMenuScenery(view: SceneryView) {
    menuSceneries.push(view);
}
const sceneryPosition = new pc.Vec3(), sceneryTarget = new pc.Vec3();
function askSceneries(dt: number, menuOpen: boolean): number | null {
    let fov: number | null = null;
    for (const view of menuSceneries) {
        const asked = view(dt, menuOpen, sceneryPosition, sceneryTarget);
        if (asked !== null && fov === null) {
            fov = asked;
            finalPosition.copy(sceneryPosition);
            finalTarget.copy(sceneryTarget);
        }
    }
    return fov;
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

// ---------- LOOKING AROUND ----------
const LOOK_DRAG = 0.3;          // degrees per pixel the mouse is dragged
const LOOK_STICK = 150;         // degrees a second, the right stick pushed all the way
const LOOK_WAIT = 1.0;          // let go this long, and the view swings back behind you...
const LOOK_RETURN = 2.2;        // ...this quickly
const ORBIT_LOW = -14, ORBIT_HIGH = 55;     // degrees the chase camera can go down or up from its usual height
const HEAD_TURN = 85, HEAD_DOWN = 50, HEAD_UP = 45;     // how far your head turns in the helmet cam (not right round: it's a neck)
let lookYaw = 0;                // + to the left (degrees)
let lookPitch = 0;              // + looking down (degrees)
let lookIdle = 99;              // seconds since you last looked around
let dragging = false;
let dragX = 0, dragY = 0;

{
    const canvas = app.graphicsDevice.canvas as HTMLCanvasElement;
    canvas.addEventListener('pointerdown', event => {
        if (event.button !== 0 && event.button !== 2) return;
        dragging = true;
        dragX = event.clientX; dragY = event.clientY;
    });
    window.addEventListener('pointermove', event => {
        if (!dragging) return;
        lookYaw -= (event.clientX - dragX) * LOOK_DRAG;
        lookPitch += (event.clientY - dragY) * LOOK_DRAG * 0.7;
        dragX = event.clientX; dragY = event.clientY;
        lookIdle = 0;
    });
    window.addEventListener('pointerup', () => { dragging = false; });
    window.addEventListener('blur', () => { dragging = false; });
    // (dragging with the right button: no menu popping up)
    canvas.addEventListener('contextmenu', event => event.preventDefault());
}

// ---------- THE HELMET CAM ----------
const HELMET_TILT = 10;         // degrees below the slope ahead it looks (the snow in front of your skis in view)
const HELMET_FOV = 80;
const HELMET_SPEED_FOV = 8;
const HELMET_LEAN = 0.3;        // how much of your lean into a turn tips the view
const HELMET_EYE = 1.64;        // eye height standing up (m)
const HELMET_CROUCH = 0.35;     // how much of the skier's crouch the view sinks with (all of it
                                // put your eyes at about knee height of a standing person)
const HELMET_BACK = 0.5;        // how far behind your boots the camera sits (m): on top of the
                                // helmet of a skier standing over their skis, so the ski tips
                                // show at the bottom of the view (the body leans further forward)
const HELMET_SLED_TILT = 11;    // ...that much more on the sled: your legs and its front in view
const HELMET_FLY_TILT = 13;     // flying: degrees below the horizon it looks (the ground you're coming to)
const HELMET_FLY_LEAN = 0.62;   // ...how much of the bank tips the view
const HELMET_AHEAD = 6;         // degrees your head turns into a turn, looking where you're going
const HELMET_SHAKE = 0.22;      // degrees the view shakes at full speed on the snow
const HELMET_LEVEL = 12;        // degrees: how the skis lie in the picture on a slope this steep is how
                                // they lie on any (you lean with the slope, square to your skis)
const HELMET_SKI_SHOW = 4;      // degrees the view may look further down than your skis point: any
                                // more and the boots' end of the skis would come into the picture
const HELMET_LOOK_ROUND = 9;    // degrees your head leads a spin, looking for the landing
const HELMET_LOOK_BACK = 10;    // ...and tips back in a backflip
const HELMET_NEAR = 0.14;       // metres: the nearest it draws
let farNear = 0;                // ...and, meanwhile, what the other cameras use (0: they're on)
let helmetPeek = 0;             // 0 = looking ahead, 1 = down at your legs or off to the side
let helmetFly = 0;              // 0 = on the snow, 1 = flying (wing, parachute, wingsuit)
let helmetTurn = 0;             // the head turned into the turn (degrees)
let helmetDip = 0;              // the knees giving on a landing (m)
let helmetBob = 0;              // the bumps your knees don't take up (m)
let helmetClock = 0;
let helmetSpun = 0;             // the jump's spin and flip last frame (degrees)
let helmetFlipped = 0;
let helmetPitch = 0;            // your body leaning with the slope (degrees)
let helmetBack = 0;             // the head tipped back in a backflip (degrees)
let helmetFeet = 0;
let helmetAmount = 0;           // 0 = chase camera, 1 = helmet cam
let helmetYaw = 0;
let helmetSlope = 0;            // the slope ahead, smoothed (degrees)
let helmetRoll = 0;
let menuWasOpen = false;
const eye = new pc.Vec3();
const helmetTarget = new pc.Vec3();
const upVector = new pc.Vec3();
const bodyTurn = new pc.Quat();
const flipTurn = new pc.Quat(), flipBack = new pc.Quat(), flipYaw = new pc.Quat();     // (the flip, in the world; undone; the way you face)

// Turn the helmet cam on or off (C; the right stick pressed)
export function toggleHelmetCam() {
    settings.helmetCam = !settings.helmetCam;
    saveSettings();
    showTrick(settings.helmetCam ? 'HELMET CAM' : 'CHASE CAM', 1.2);
}

window.addEventListener('keydown', event => {
    if (event.repeat || event.key.toLowerCase() !== 'c' || menuWasOpen || isReplay()) return;
    // (the ski jump asks "C: COMPETITION" at the bottom of the hill: that C is its, R3: with a controller)
    for (const hint of document.querySelectorAll<HTMLElement>('.race-hint')) {
        if (hint.offsetParent && (hint.textContent?.includes('C:') || hint.textContent?.includes('R3:'))) return;
    }
    toggleHelmetCam();
});

// The helmet cam is for skiing, walking, sledding and flying: on a lift,
// in a crash, sat fishing, the chase camera
function helmetAllowed(): boolean {
    return !player.riding && !player.inHeli && !player.inTaxi && !player.fishing
        && !player.climbing && !player.indoors && !player.rocketFlight && player.crashTimer <= 0
        && player.towed < 0 && !player.onCarpet;
}

const chasePosition = new pc.Vec3();
const chaseTarget = new pc.Vec3();
const showcasePosition = new pc.Vec3();
const showcaseTarget = new pc.Vec3();
const ridePosition = new pc.Vec3();
const rideTarget = new pc.Vec3();
let fallAmount = 0;          // 0..1: you're down, the camera comes closer
let rocky = 0;               // 0..1: falling down rocks, it looks down on you over their edge
let jolt = 0;                // ...and is shaken as you hit the snow
let joltClock = 0;
const finalPosition = new pc.Vec3();
const finalTarget = new pc.Vec3();

// Smoothly move `current` towards `target`; `rate` is how fast (per second)
function approach(current: number, target: number, rate: number, dt: number): number {
    return current + (target - current) * Math.min(1, rate * dt);
}

// Difference between two angles, always the short way round (-180..180)
function angleDifference(from: number, to: number): number {
    return (((to - from + 180) % 360) + 360) % 360 - 180;
}

function easeInOut(t: number): number {
    return t * t * (3 - 2 * t);
}

// Jump straight to the right place next frame (after a restart)
export function snapCamera() {
    snapNextFrame = true;
}

// Another camera is showing (photo mode, a replay, the start screen):
// all of you is drawn again, and the helmet cam's arms are put away
export function helmetOff() {
    hideBody(false);
    updateHelmetView(0, 0, eye, bodyTurn, 0);
    if (farNear) { cameraEntity.camera!.nearClip = farNear; farNear = 0; }
}

export function initCamera() {
    snapCamera();
    updateCamera(0, false);
}

export function updateCamera(dt: number, menuOpen: boolean) {
    const feet = skier.getPosition();
    const bodyY = feet.y + BODY_HEIGHT;
    menuWasOpen = menuOpen;

    // ---------- LOOKING AROUND ----------
    const stick = lookStick();
    if ((stick.x || stick.y) && !menuOpen) {
        lookYaw -= stick.x * LOOK_STICK * dt;
        lookPitch += stick.y * LOOK_STICK * 0.6 * dt;
        lookIdle = 0;
    } else if (!dragging) lookIdle += dt;
    if (lookIdle > LOOK_WAIT || menuOpen) {
        lookYaw = approach(lookYaw, 0, LOOK_RETURN, dt);
        lookPitch = approach(lookPitch, 0, LOOK_RETURN, dt);
    }
    const inHelmet = settings.helmetCam && helmetAllowed();
    lookYaw = inHelmet ? Math.max(-HEAD_TURN, Math.min(HEAD_TURN, lookYaw)) : ((lookYaw + 540) % 360) - 180;
    lookPitch = inHelmet ? Math.max(-HEAD_UP, Math.min(HEAD_DOWN, lookPitch)) : Math.max(ORBIT_LOW, Math.min(ORBIT_HIGH, lookPitch));

    if (snapNextFrame) {
        yaw = player.heading;
        focusY = bodyY;
        cameraY = bodyY + BASE_HEIGHT;
        lastBodyY = bodyY;
        lastWantedY = cameraY;
        speedAmount = Math.min(1, player.speed / FULL_SPEED);
        rideAmount = player.riding && !player.inTaxi ? 1 : 0;
        room = Infinity;
        showFrom = null;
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
    // A fall: down closer to you, and a jolt as you hit the snow
    fallAmount = approach(fallAmount, fall.active && player.crashTimer > 0.6 && !player.tumbling ? 1 : 0, fall.active ? 3 : 2, dt === 0 ? 1 : dt);
    const down = easeInOut(fallAmount);
    rocky = approach(rocky, player.tumbling && player.crashTimer > 0 ? 1 : 0, player.tumbling ? 3.5 : 1.5, dt === 0 ? 1 : dt);
    if (fall.impact > 0) jolt = Math.max(jolt, fall.impact);
    jolt *= Math.exp(-6 * dt);
    joltClock += dt;
    const distance = (BASE_DISTANCE + SPEED_DISTANCE * speedAmount + 6 * fly + 4 * suit - 3.3 * foot + 15 * heli + 3.5 * climb) * settings.cameraDistance * (1 - 0.3 * down);
    const height = (BASE_HEIGHT + 0.5 * speedAmount + 1.2 * fly + 1.0 * suit - 1.1 * foot + 3.5 * heli + 1.3 * climb) * settings.cameraDistance * (1 - 0.34 * down) + 3.6 * rocky;

    // (looking around: the camera swings round the skier, and up or down)
    const viewRadians = (yaw + lookYaw) * Math.PI / 180;
    const reach = Math.hypot(distance, height);
    const elevation = Math.max(3, Math.min(75, Math.atan2(height, distance) * 180 / Math.PI + lookPitch)) * Math.PI / 180;
    const across = reach * Math.cos(elevation), up = reach * Math.sin(elevation);
    const x = player.x - Math.sin(viewRadians) * across;
    const z = player.z - Math.cos(viewRadians) * across;

    // Stay above the snow behind the skier (it's uphill, so it can be high)
    let wantedY = Math.max(focusY + up, surfaceHeight(x, z) + MIN_CLEARANCE);
    // (falling down rocks: high enough to see you over the edges between)
    if (rocky > 0.01) {
        let clear = wantedY;
        for (const t of [0.25, 0.5, 0.75]) {
            const over = surfaceHeight(x + (player.x - x) * t, z + (player.z - z) * t) + 0.5;
            clear = Math.max(clear, (over - (feet.y + 0.6) * t) / (1 - t));
        }
        wantedY += Math.min(14, clear - wantedY) * rocky;
    }
    if (dt === 0) cameraY = wantedY;
    else if (flying) cameraY = wantedY + (cameraY - lastWantedY) * Math.exp(-HEIGHT_SMOOTHING * dt);
    else cameraY = approach(cameraY, wantedY, HEIGHT_SMOOTHING, dt);
    lastWantedY = wantedY;
    cameraY = Math.max(cameraY, surfaceHeight(x, z) + MIN_CLEARANCE);

    chasePosition.set(x, cameraY, z);

    // ---------- HOUSES IN THE WAY ----------
    // Straight in front of the wall between you and the camera (gliding in
    // when you ski past a corner), and slowly back out again
    const headY = focusY + HEAD_UP_FROM_BODY;
    const wide = Math.hypot(x - player.x, cameraY - headY, z - player.z);
    let nearWall = false;
    if (cameraWalls && !flying && !(player.riding && !player.inTaxi)) {
        const free = cameraWalls(player.x, headY, player.z, x, cameraY, z) * wide;
        if (free >= wide && room >= wide - 0.02) room = wide;
        else if (free < room) room = dt === 0 || (player.speed < 6 && !player.inTaxi) ? free : approach(Math.min(room, wide), free, 16, dt);
        else room = Math.min(free, approach(room, wide, 2.5, dt));
        nearWall = room < wide - 0.02;
        if (nearWall) {
            const t = room / wide;
            const px = player.x + (x - player.x) * t, pz = player.z + (z - player.z) * t;
            let py = headY + (cameraY - headY) * t;
            if (room < OVERHEAD) {
                // (up along a ball round your head: as far away as OVERHEAD, just higher)
                const over = Math.max(py, headY + Math.sqrt(Math.max(0, OVERHEAD * OVERHEAD - (across * t) ** 2)));
                py += (over - py) * cameraWalls(px, py, pz, px, over, pz);
            }
            chasePosition.set(px, Math.max(py, surfaceHeight(px, pz) + 0.7), pz);
        }
    } else room = wide;

    // (looking around, it looks at the skier, not ahead down the slope;
    // from over your head nearly straight down at you)
    // (fallen: at you too, not down the slope)
    const ahead = LOOK_AHEAD * (1 - 0.5 * foot) * (1 - 0.6 * Math.max(down, rocky)) * (1 - Math.min(1, (Math.abs(lookYaw) + Math.abs(lookPitch)) / 35))
        * (nearWall ? Math.max(0.3, Math.min(1, room / 3)) : 1);
    chaseTarget.set(
        player.x + forwardX * ahead,
        focusY + 0.3 + 2.2 * fly + 0.4 * foot + 1.2 * heli + 0.7 * climb,
        player.z + forwardZ * ahead
    );

    // ---------- CHAIRLIFT VIEW ----------
    // Beside and a little behind the chair, on the outside of the lift
    const travel = player.heading * Math.PI / 180;
    const travelX = Math.sin(travel);
    const travelZ = Math.cos(travel);
    const outsideX = Math.cos(travel) * -liftUpSide;
    const outsideZ = -Math.sin(travel) * -liftUpSide;

    // (in a station's hall: between its walls, behind you)
    const hall = player.riding ? player.hall : 0;
    const aside = 4.5 + (player.hallAside - 4.5) * hall, behind = 4 + 0.6 * hall;
    ridePosition.set(
        feet.x + outsideX * aside - travelX * behind,
        feet.y + 2.4 - 0.3 * hall,
        feet.z + outsideZ * aside - travelZ * behind
    );
    rideTarget.set(feet.x + travelX * 5, feet.y + 0.9, feet.z + travelZ * 5);
    // (looking around on the chair: the camera swings round you)
    if (lookYaw !== 0) {
        const c = Math.cos(lookYaw * Math.PI / 180), s = Math.sin(lookYaw * Math.PI / 180);
        const ox = ridePosition.x - feet.x, oz = ridePosition.z - feet.z;
        ridePosition.x = feet.x + ox * c + oz * s;
        ridePosition.z = feet.z - ox * s + oz * c;
        const tx = rideTarget.x - feet.x, tz = rideTarget.z - feet.z;
        rideTarget.x = feet.x + (tx * c + tz * s) * (1 - Math.min(1, Math.abs(lookYaw) / 40));
        rideTarget.z = feet.z + (-tx * s + tz * c) * (1 - Math.min(1, Math.abs(lookYaw) / 40));
    }

    // (in a taxi: the chase view, behind it)
    rideAmount = approach(rideAmount, player.riding && !player.inTaxi ? 1 : 0, 2.5, dt === 0 ? 1 : dt);
    const rideBlend = easeInOut(rideAmount);
    chasePosition.lerp(chasePosition, ridePosition, rideBlend);
    chaseTarget.lerp(chaseTarget, rideTarget, rideBlend);

    // ---------- HELMET CAM ----------
    // From your eyes, behind the goggles (your own head is too close to
    // the camera to be drawn): it bobs with your body over the bumps and
    // tips a little as you lean into a turn. It looks the way your skis
    // point (riding switch: back up the hill), a little down the slope
    // ahead. In a trick it goes round with you: the skis stay where they
    // are in the picture, and the mountain turns
    helmetAmount = approach(helmetAmount, inHelmet ? 1 : 0, 6, dt === 0 ? 1 : dt);
    const helmet = easeInOut(helmetAmount);
    if (helmet > 0.001) {
        const fresh = helmetAmount < 0.02 || dt === 0;
        const inFlight = player.gliding || player.wingsuit;
        const facingYaw = player.heading + player.landedRotation + player.airRotation;
        // (a spin turns the head exactly with the body: no lagging behind)
        const spun = player.airborne && !fresh ? player.airRotation - helmetSpun : 0;
        const flipped = player.airborne && !fresh ? player.flipRotation - helmetFlipped : 0;
        helmetSpun = player.airRotation;
        helmetFlipped = player.flipRotation;
        helmetYaw += spun;
        if (fresh) helmetYaw = facingYaw;
        else helmetYaw += angleDifference(helmetYaw, facingYaw) * Math.min(1, 9 * dt);
        const hy = helmetYaw * Math.PI / 180;
        const hx = Math.sin(hy), hz = Math.cos(hy);
        helmetFly = fresh ? (inFlight ? 1 : 0) : approach(helmetFly, inFlight ? 1 : 0, 3, dt);
        const flown = easeInOut(Math.min(1, helmetFly));
        // Over your boots, at head height: the head sways to the side with
        // you and bobs up and down over the bumps, but the body crouches
        // deep when skiing and the eyes go only part of the way down with it
        eyePoint(eye);
        // (in a flip: worked out as if you were upright, then the whole
        // view is turned over with your body, below)
        const trick = readTrickTurn();
        const feet = trick.feet;
        flipYaw.setFromEulerAngles(0, facingYaw, 0);
        flipBack.copy(flipYaw).invert();
        flipTurn.setFromEulerAngles(trick.flip, 0, 0);
        flipTurn.mul2(flipYaw, flipTurn).mul(flipBack);
        flipBack.copy(flipTurn).invert();
        eye.sub(trick.middle);
        flipBack.transformVector(eye, eye);
        eye.add(trick.middle);
        // (your own eyes, just clear of the collar: they go round with your head)
        const headTurn = hy + lookYaw * Math.PI / 180;
        const ownX = eye.x - hx * 0.085 + Math.sin(headTurn) * 0.2, ownY = eye.y + 0.09, ownZ = eye.z - hz * 0.085 + Math.cos(headTurn) * 0.2;
        const flyX = eye.x + hx * 0.08, flyY = eye.y, flyZ = eye.z + hz * 0.08;
        const crouch = Math.max(0, Math.min(0.9, feet.y + HELMET_EYE - eye.y));
        eye.y += crouch * (1 - HELMET_CROUCH);
        const along = (eye.x - feet.x) * hx + (eye.z - feet.z) * hz;
        const sideX = eye.x - feet.x - hx * along, sideZ = eye.z - feet.z - hz * along;
        const sideLength = Math.hypot(sideX, sideZ), side = sideLength > 0.5 ? 0.5 / sideLength : 1;
        eye.x = feet.x + sideX * side - hx * HELMET_BACK;
        eye.z = feet.z + sideZ * side - hz * HELMET_BACK;
        // (square to the skis: forward on a steep slope, back facing uphill)
        const onSkis = !inFlight && !player.onFoot && !player.sledding && !player.skiJumper;
        const leanTo = onSkis ? Math.max(-45, Math.min(45, trick.skisDown - HELMET_LEVEL)) : 0;
        helmetPitch = fresh ? leanTo : approach(helmetPitch, leanTo, 7, dt);
        const lp = helmetPitch * Math.PI / 180, high = eye.y - feet.y;
        const forward = high * Math.sin(lp) + HELMET_BACK * (1 - Math.cos(lp));
        eye.x += hx * forward;
        eye.z += hz * forward;
        eye.y = feet.y + high * Math.cos(lp) + HELMET_BACK * Math.sin(lp);
        // The small bumps: your knees take most of them, the head glides on
        const onGround = !player.airborne && !inFlight;
        const step = feet.y - helmetFeet;
        helmetFeet = feet.y;
        const steady = onGround && !fresh && Math.abs(step) < 2 ? step - player.speed * dt * Math.tan(helmetSlope * Math.PI / 180) : 0;
        helmetBob = fresh ? 0 : Math.max(-0.12, Math.min(0.12, (helmetBob + steady * 0.6) * Math.exp(-7 * dt)));
        eye.y -= helmetBob;
        // (a landing: down into the knees, and up again)
        helmetDip = fresh ? 0 : approach(helmetDip, onGround ? Math.min(0.32, player.landingCompression * 0.95) : 0, 14, dt);
        eye.y -= helmetDip;
        // (flying, it's your real eyes: hanging under the wing, lying in the wingsuit)
        eye.x += (flyX - eye.x) * flown;
        eye.y += (flyY - eye.y) * flown;
        eye.z += (flyZ - eye.z) * flown;
        // (looking down at yourself or off to the side: from your own eyes,
        // and you see your jacket, legs and boots on the skis; see hideBody.
        // On the sled always: your legs are out in front of you)
        const peekTo = player.sledding ? 1 : Math.max((lookPitch - 4) / 16, (Math.abs(lookYaw) - 20) / 25);
        helmetPeek = approach(helmetPeek, Math.max(0, Math.min(1, peekTo)), 12, dt === 0 ? 1 : dt);
        const peek = easeInOut(helmetPeek);
        eye.x += (ownX - eye.x) * peek;
        eye.y += (ownY - eye.y) * peek;
        eye.z += (ownZ - eye.z) * peek;

        const here = surfaceHeight(eye.x, eye.z);
        const slope = Math.atan2(surfaceHeight(eye.x + hx * 8, eye.z + hz * 8) - here, 8) * 180 / Math.PI;
        // (flying: part of the way down with the flight, as you look where you're going)
        const path = Math.atan2(player.verticalVelocity, Math.max(3, player.speed)) * 180 / Math.PI;
        // (in the air your body goes with your skis; on the snow you look
        // where the slope goes, but never so far down past your ski tips
        // that you'd see the rest of them)
        const skis = -trick.skisDown;
        const jumping = player.airborne && !inFlight;
        const pitchTo = inFlight ? Math.max(-45, Math.min(12, path * 0.55)) : jumping && onSkis ? skis : onSkis ? Math.max(slope, skis - HELMET_SKI_SHOW) : slope;
        helmetSlope = fresh ? pitchTo : approach(helmetSlope, pitchTo, inFlight ? 2.5 : jumping ? 8 : 4, dt);
        if (onSkis) helmetSlope = Math.max(helmetSlope, skis - HELMET_SKI_SHOW * 2);
        // it tips with your lean, further with the wing's bank
        const switched = Math.cos(player.landedRotation * Math.PI / 180) < 0 ? -1 : 1;
        const bank = player.gliding ? -player.glideBank : player.wingsuit ? -player.suitBank : 0;
        const rollTo = inFlight ? bank * HELMET_FLY_LEAN : player.airborne ? 0 : switched * player.carvingLean * HELMET_LEAN;
        helmetRoll = approach(helmetRoll, rollTo, 6, dt === 0 ? 1 : dt);
        // your head turns into the turn first
        const turnTo = inFlight ? -bank / 40 * HELMET_AHEAD * 1.5 : player.airborne ? (dt > 0 ? Math.max(-1, Math.min(1, spun / dt / 300)) * HELMET_LOOK_ROUND : 0) : player.onFoot ? 0 : -switched * player.carvingLean / 30 * HELMET_AHEAD;
        helmetTurn = approach(helmetTurn, Math.max(-14, Math.min(14, turnTo)), 4, dt === 0 ? 1 : dt);
        const backTo = dt > 0 ? Math.max(0, Math.min(1, -flipped / dt / 300)) * HELMET_LOOK_BACK : 0;
        helmetBack = approach(helmetBack, backTo, 5, dt === 0 ? 1 : dt);
        // the camera on the helmet shakes a little, more the faster you go
        helmetClock += dt;
        const rush = Math.min(1.3, player.speed / FULL_SPEED);
        const shake = HELMET_SHAKE * rush * rush * (onGround ? 1 : inFlight ? 0.45 : 0.2);
        const shakeUp = shake * (Math.sin(helmetClock * 41) + 0.7 * Math.sin(helmetClock * 67 + 1));
        const shakeSide = shake * 0.6 * Math.sin(helmetClock * 53 + 2);

        const look = (helmetYaw + helmetTurn + lookYaw + shakeSide) * Math.PI / 180;
        const tilt = (HELMET_TILT * (player.onFoot ? 0.5 : 1) + (player.sledding ? HELMET_SLED_TILT : 0)) * (1 - flown) + HELMET_FLY_TILT * flown;
        const pitch = Math.max(-85, Math.min(80, helmetSlope - tilt - lookPitch + shakeUp + helmetBack)) * Math.PI / 180;
        helmetTarget.set(
            eye.x + Math.sin(look) * Math.cos(pitch) * 10,
            eye.y + Math.sin(pitch) * 10,
            eye.z + Math.cos(look) * Math.cos(pitch) * 10);
        // your gloves, sleeves and poles, where your body faces (not your head)
        bodyTurn.setFromEulerAngles(-(helmetSlope - tilt), helmetYaw, helmetRoll * 0.8);
        // the whole view turned over with a flip, round the middle of your body
        if (trick.flip) {
            for (const point of [eye, helmetTarget]) {
                point.sub(trick.middle);
                flipTurn.transformVector(point, point);
                point.add(trick.middle);
            }
            bodyTurn.mul2(flipTurn, bodyTurn);
            const low = surfaceHeight(eye.x, eye.z) + 0.25 - eye.y;
            if (low > 0) { eye.y += low; helmetTarget.y += low; }
        }
        updateHelmetView(dt, menuOpen || !inHelmet || helmetPeek > 0.5 || (indoorView !== null) ? 0 : helmet, eye, bodyTurn, player.carvingLean / -12);
        chasePosition.lerp(chasePosition, eye, helmet);
        chaseTarget.lerp(chaseTarget, helmetTarget, helmet);
    } else updateHelmetView(dt, 0, eye, bodyTurn, 0);

    // ---------- MENU (SHOWCASE) VIEW ----------
    // In front of the skier, slightly to one side, looking at them
    // (a house in front of you: from the first side that has room)
    const ahead0 = player.heading + player.landedRotation + player.airRotation;
    if (!menuOpen && showcaseAmount < 0.01) showFrom = null;
    else if (cameraWalls && (!showFrom || Math.hypot(feet.x - showFrom.x, feet.z - showFrom.z) > 0.5)) {
        showFrom = { x: feet.x, z: feet.z };
        let best = -1;
        for (const turn of [0, 40, -40, 80, -80, 120, -120, 160]) {
            const a = (ahead0 + turn) * Math.PI / 180;
            const sx = feet.x + Math.sin(a) * 5.2 + Math.cos(a) * 1.2, sz = feet.z + Math.cos(a) * 5.2 - Math.sin(a) * 1.2;
            const free = cameraWalls(feet.x, bodyY + HEAD_UP_FROM_BODY, feet.z, sx, Math.max(bodyY + 0.4, surfaceHeight(sx, sz) + 0.8), sz);
            if (free > best + 0.05) { best = free; showTurn = turn; }
            if (free === 1) break;
        }
    }
    const facing = (ahead0 + (showFrom ? showTurn : 0)) * Math.PI / 180;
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
    if (cameraWalls && showFrom) {
        const free = cameraWalls(feet.x, bodyY + HEAD_UP_FROM_BODY, feet.z, showcasePosition.x, showcasePosition.y, showcasePosition.z);
        if (free < 1) showcasePosition.set(
            feet.x + (showcasePosition.x - feet.x) * free,
            bodyY + HEAD_UP_FROM_BODY + (showcasePosition.y - bodyY - HEAD_UP_FROM_BODY) * free,
            feet.z + (showcasePosition.z - feet.z) * free);
    }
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
    const inside = !!indoorView && indoorView(chasePosition, chaseTarget);
    if (inside) mix = 0;
    // (your back against a wall: the camera is where your head is)
    const ownEyes = inside && Math.hypot(chasePosition.x - feet.x, chasePosition.z - feet.z) < INDOOR_BODY && chasePosition.y - feet.y < 2.1;

    // ---------- THE START SCREEN'S OWN VIEW ----------
    const sceneryFov = askSceneries(dt, menuOpen);
    if (sceneryFov !== null) {
        sceneryShowing = true;
        helmetOff();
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
    hideBody(ownEyes || (helmet > 0.6 && mix < 0.4), !ownEyes && helmetPeek > 0.5);
    finalPosition.lerp(chasePosition, showcasePosition, mix);
    finalTarget.lerp(chaseTarget, showcaseTarget, mix);
    if (jolt > 0.01) {
        const s = jolt * 0.16 * (1 - mix);
        finalPosition.x += Math.sin(joltClock * 47) * s * 0.6;
        finalPosition.y += Math.sin(joltClock * 61 + 1) * s;
        finalTarget.x += Math.sin(joltClock * 53 + 2) * s * 0.7;
        finalTarget.y -= Math.sin(joltClock * 39) * s * 0.8;
    }

    cameraEntity.setPosition(finalPosition);
    // (your own arms, and walls right beside the camera: drawn from nearer
    // by. From further off, a strip of a wall it stands next to goes missing)
    const close = (helmet > 0.5 && mix < 0.4) || inside || besideHouse(finalPosition.x, finalPosition.z);
    if (close && !farNear) { farNear = cameraEntity.camera!.nearClip; cameraEntity.camera!.nearClip = HELMET_NEAR; }
    else if (!close && farNear) { cameraEntity.camera!.nearClip = farNear; farNear = 0; }
    // (the helmet cam tips with your lean: the up direction leans the same way)
    const tip = helmet * (1 - mix) * helmetRoll * Math.PI / 180;
    const hy = helmetYaw * Math.PI / 180;
    upVector.set(-Math.cos(hy) * Math.sin(tip), Math.cos(tip), Math.sin(hy) * Math.sin(tip));
    if (helmet * (1 - mix) > 0.5) flipTurn.transformVector(upVector, upVector);
    cameraEntity.lookAt(finalTarget, upVector);

    // Wider view at speed makes it feel faster
    const chaseFov = BASE_FOV + SPEED_FOV * speedAmount;
    const helmetFov = HELMET_FOV + HELMET_SPEED_FOV * speedAmount;
    cameraEntity.camera!.fov = (chaseFov + (helmetFov - chaseFov) * helmet) * (1 - mix) + (BASE_FOV - 12) * mix;
}
