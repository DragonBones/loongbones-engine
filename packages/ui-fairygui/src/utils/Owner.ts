import type { Container } from 'pixi.js';
import type { GObject } from '../GObject.js';

const ownerMap = new WeakMap<Container, GObject>();

export function setOwner(obj: Container, owner: GObject): void {
    ownerMap.set(obj, owner);
}

export function getOwner(obj: Container): GObject | undefined {
    return ownerMap.get(obj);
}

export function clearOwner(obj: Container): void {
    ownerMap.delete(obj);
}
