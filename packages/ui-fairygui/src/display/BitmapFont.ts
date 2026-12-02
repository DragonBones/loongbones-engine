import { Texture } from 'pixi.js';

export class BitmapFont {
    public id!: string;
    public size: number = 0;
    public ttf: boolean = false;
    public glyphs: { [index: string]: BMGlyph };
    public resizable: boolean = false;
    public tint: boolean = false;

    public constructor() {
        this.glyphs = {};
    }
}

export interface BMGlyph {
    x?: number;
    y?: number;
    width?: number;
    height?: number;
    advance?: number;
    lineHeight?: number;
    channel?: number;
    texture?: Texture;
}
