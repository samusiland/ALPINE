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

// Which controls are held down this frame
export interface PlayerInput {
    left: boolean;
    right: boolean;
    accelerate: boolean;
    brake: boolean;
    jump: boolean;
    reset: boolean;
}

export function readInput(): PlayerInput {
    return {
        left: !!(keys['a'] || keys['arrowleft']),
        right: !!(keys['d'] || keys['arrowright']),
        accelerate: !!(keys['w'] || keys['arrowup']),
        brake: !!(keys['s'] || keys['arrowdown']),
        jump: !!keys[' '],
        reset: !!keys['r']
    };
}
