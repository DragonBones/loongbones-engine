import { ByteArray } from './ByteArray.js';

export class ByteBuffer extends ByteArray {
    public stringTable?: Array<string>;
    public version: number = 0;

    public constructor(buffer?: ArrayBuffer | Uint8Array, bufferExtSize?: number) {
        super(buffer, bufferExtSize);
    }

    public skip(count: number): void {
        this.position += count;
    }

    public readBool(): boolean {
        return this.readByte() === 1;
    }

    public readS(): string | null {
        const index = this.readUnsignedShort();
        if (index === 65534) // null
            return null;
        else if (index === 65533)
            return '';
        return this.stringTable![index];
    }

    public readSArray(cnt: number): Array<string> {
        const ret = new Array<string>(cnt);
        for (let i = 0; i < cnt; i++)
            ret[i] = this.readS()!;
        return ret;
    }

    /** 读一个 int 数组（长度前缀）。GGraph 的顶点/距离数组用这个。 */
    public readArray(): Array<number> {
        const cnt = this.readInt();
        const ret = new Array<number>(cnt);
        for (let i = 0; i < cnt; i++)
            ret[i] = this.readInt();
        return ret;
    }

    public writeS(value: string): void {
        const index = this.readUnsignedShort();
        if (index !== 65534 && index !== 65533)
            this.stringTable![index] = value;
    }

    public readColor(hasAlpha?: boolean): number {
        const r = this.readUnsignedByte();
        const g = this.readUnsignedByte();
        const b = this.readUnsignedByte();
        const a = this.readUnsignedByte();

        return (hasAlpha ? (a << 24) : 0) + (r << 16) + (g << 8) + b;
    }

    public readChar(): string {
        const i = this.readUnsignedShort();
        return String.fromCharCode(i);
    }

    public readBuffer(): ByteBuffer {
        const count = this.readUnsignedInt();
        const ba = new ByteBuffer(new Uint8Array(this.buffer, this.position, count));
        ba.stringTable = this.stringTable;
        ba.version = this.version;
        this.position += count;
        return ba;
    }

    public seek(indexTablePos: number, blockIndex: number): boolean {
        const tmp = this.position;
        this.position = indexTablePos;
        const segCount = this.readByte();
        if (blockIndex < segCount) {
            const useShort = this.readByte() === 1;
            let newPos: number;
            if (useShort) {
                this.position += 2 * blockIndex;
                newPos = this.readUnsignedShort();
            } else {
                this.position += 4 * blockIndex;
                newPos = this.readUnsignedInt();
            }

            if (newPos > 0) {
                this.position = indexTablePos + newPos;
                return true;
            } else {
                this.position = tmp;
                return false;
            }
        }
        this.position = tmp;
        return false;
    }
}
