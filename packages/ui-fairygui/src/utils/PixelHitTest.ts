import { ByteBuffer } from './ByteBuffer.js';

export class PixelHitTest {
    private _data: PixelHitTestData;

    public offsetX: number;
    public offsetY: number;
    public scaleX: number;
    public scaleY: number;

    public constructor(data: PixelHitTestData, offsetX: number, offsetY: number) {
        this._data = data;
        this.offsetX = offsetX;
        this.offsetY = offsetY;
        this.scaleX = 1;
        this.scaleY = 1;
    }

    public contains(x: number, y: number): boolean {
        x = Math.floor((x / this.scaleX - this.offsetX) * this._data.scale);
        y = Math.floor((y / this.scaleY - this.offsetY) * this._data.scale);
        if (x < 0 || y < 0 || x >= this._data.pixelWidth) return false;

        const pos = y * this._data.pixelWidth + x;
        const pos2 = Math.floor(pos / 8);
        const pos3 = pos % 8;

        if (pos2 >= 0 && pos2 < this._data.pixels.length)
            return ((this._data.pixels[pos2] >> pos3) & 1) === 1;
        return false;
    }
}

export class PixelHitTestData {
    public pixelWidth: number = 0;
    public scale: number = 1;
    public pixels: number[];

    public constructor() {
        this.pixels = [];
    }

    public load(ba: ByteBuffer): void {
        ba.readInt();
        this.pixelWidth = ba.readInt();
        this.scale = 1 / ba.readByte();
        const len = ba.readInt();
        this.pixels = [];
        for (let i = 0; i < len; i++) {
            let j = ba.readByte();
            if (j < 0) j += 256;
            this.pixels[i] = j;
        }
    }
}
