import * as pc from 'playcanvas';
import { app } from './engine';

// The built-in shapes PlayCanvas can draw
export type PrimitiveType =
    'box' | 'capsule' | 'cone' | 'cylinder' | 'plane' | 'sphere' | 'torus';

// Creates a simple 3D shape and adds it to the world
export function createPrimitive(
    name: string,
    type: PrimitiveType,
    position: pc.Vec3,
    scale: pc.Vec3,
    material: pc.StandardMaterial
): pc.Entity {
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

// Creates a shape attached to a parent entity (it moves with the parent)
export function createChildPrimitive(
    parent: pc.Entity,
    name: string,
    type: PrimitiveType,
    localPosition: pc.Vec3,
    localScale: pc.Vec3,
    material: pc.StandardMaterial
): pc.Entity {
    const entity = new pc.Entity(name);

    entity.addComponent('render', {
        type,
        material
    });

    entity.setLocalPosition(localPosition);
    entity.setLocalScale(localScale);
    parent.addChild(entity);

    return entity;
}
