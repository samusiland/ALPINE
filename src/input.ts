// --------------------------------------------------
// KEYBOARD CONTROLS
// --------------------------------------------------

const keys: Record<string, boolean> = {};

window.addEventListener('keydown', (event) => {
    keys[event.key.toLowerCase()] = true;

    // Stop arrow keys and space from scrolling the page
    if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(event.key.toLowerCase())) {
        event.preventDefault();
    }
});

window.addEventListener('keyup', (event) => {
    keys[event.key.toLowerCase()] = false;
});

// Forget all held keys (used when the menu opens or closes)
export function clearKeys() {
    for (const key of Object.keys(keys)) {
        keys[key] = false;
    }
}

// Which controls are held down this frame
export interface PlayerInput {
    left: boolean;
    right: boolean;
    accelerate: boolean;
    brake: boolean;
    jump: boolean;
    reset: boolean;
    board: boolean;         // get on the chairlift
    grab: boolean;          // grab the skis in the air
    glide: boolean;         // open (or let go of) the speed-flying wing in the air
    feet: boolean;          // take the skis off (walk) or put them back on
    wingsuit: boolean;      // spread the wingsuit (high in the air) or jump out of the helicopter
    skins: boolean;         // climbing skins on (to walk uphill on the skis) or off
    rocket: boolean;        // light the rocket on your back (B)
    slideLeft: boolean;     // the helicopter sideways (Q, E)
    slideRight: boolean;
}

export function readInput(): PlayerInput {
    return {
        left: !!(keys['a'] || keys['arrowleft']),
        right: !!(keys['d'] || keys['arrowright']),
        accelerate: !!(keys['w'] || keys['arrowup']),
        brake: !!(keys['s'] || keys['arrowdown']),
        jump: !!keys[' '],
        reset: !!keys['r'],
        board: !!keys['e'],
        grab: !!keys['shift'],
        glide: !!keys['g'],
        feet: !!keys['f'],
        wingsuit: !!keys['v'],
        skins: !!keys['k'],
        rocket: !!keys['b'],
        slideLeft: !!keys['q'],
        slideRight: !!keys['e']
    };
}
