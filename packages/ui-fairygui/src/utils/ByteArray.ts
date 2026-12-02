/**
 * 平台无关的字节数组（大端），替代 egret.ByteArray。
 * 仅实现 FairyGUI 运行时实际使用的读写方法，自动扩容。
 */
export class ByteArray {
    protected _bytes: Uint8Array;
    protected _view: DataView;
    protected _position: number = 0;
    protected _length: number;

    public constructor(buffer?: ArrayBuffer | Uint8Array, bufferExtSize: number = 0) {
        let bytes: Uint8Array;
        if (buffer) {
            if (buffer instanceof Uint8Array) {
                bytes = new Uint8Array(buffer.length + bufferExtSize);
                bytes.set(buffer);
            } else {
                const src = new Uint8Array(buffer);
                bytes = new Uint8Array(src.length + bufferExtSize);
                bytes.set(src);
            }
            this._length = buffer instanceof Uint8Array ? buffer.length : buffer.byteLength;
        } else {
            bytes = new Uint8Array(bufferExtSize);
            this._length = 0;
        }
        this._bytes = bytes;
        this._view = new DataView(bytes.buffer);
    }

    public get position(): number {
        return this._position;
    }

    public set position(value: number) {
        this._position = value;
        if (value > this._length) this._length = value;
    }

    public get length(): number {
        return this._length;
    }

    public set length(value: number) {
        this._length = value;
        this.validateBuffer(value);
        if (this._position > value) this._position = value;
    }

    public get bytesAvailable(): number {
        return this._length - this._position;
    }

    public get bytes(): Uint8Array {
        return this._bytes;
    }

    public get buffer(): ArrayBufferLike {
        return this._view.buffer;
    }

    protected validate(required: number): boolean {
        if (this._position + required <= this._bytes.length) return true;
        throw new RangeError(`ByteArray: out of range, need ${required} at position ${this._position}`);
    }

    protected validateBuffer(required: number): void {
        if (this._view.byteLength >= required) return;
        let newSize = this._bytes.length * 2;
        if (newSize < required) newSize = required;
        const next = new Uint8Array(newSize);
        next.set(this._bytes);
        this._bytes = next;
        this._view = new DataView(next.buffer);
    }

    public readBoolean(): boolean {
        return this.readByte() !== 0;
    }

    public readByte(): number {
        this.validate(1);
        return this._view.getInt8(this._position++);
    }

    public readUnsignedByte(): number {
        this.validate(1);
        return this._view.getUint8(this._position++);
    }

    public readShort(): number {
        this.validate(2);
        const v = this._view.getInt16(this._position);
        this._position += 2;
        return v;
    }

    public readUnsignedShort(): number {
        this.validate(2);
        const v = this._view.getUint16(this._position);
        this._position += 2;
        return v;
    }

    public readInt(): number {
        this.validate(4);
        const v = this._view.getInt32(this._position);
        this._position += 4;
        return v;
    }

    public readUnsignedInt(): number {
        this.validate(4);
        const v = this._view.getUint32(this._position);
        this._position += 4;
        return v;
    }

    public readFloat(): number {
        this.validate(4);
        const v = this._view.getFloat32(this._position);
        this._position += 4;
        return v;
    }

    public readDouble(): number {
        this.validate(8);
        const v = this._view.getFloat64(this._position);
        this._position += 8;
        return v;
    }

    public readUTF(): string {
        const len = this.readUnsignedShort();
        return this.readUTFBytes(len);
    }

    public readUTFBytes(length: number): string {
        this.validate(length);
        const slice = this._bytes.subarray(this._position, this._position + length);
        this._position += length;
        return new TextDecoder('utf-8').decode(slice);
    }

    public writeByte(value: number): void {
        this.validateBuffer(this._position + 1);
        this._view.setInt8(this._position++, value);
        if (this._position > this._length) this._length = this._position;
    }

    public writeUnsignedShort(value: number): void {
        this.validateBuffer(this._position + 2);
        this._view.setUint16(this._position, value);
        this._position += 2;
        if (this._position > this._length) this._length = this._position;
    }

    public writeInt(value: number): void {
        this.validateBuffer(this._position + 4);
        this._view.setInt32(this._position, value);
        this._position += 4;
        if (this._position > this._length) this._length = this._position;
    }

    public writeFloat(value: number): void {
        this.validateBuffer(this._position + 4);
        this._view.setFloat32(this._position, value);
        this._position += 4;
        if (this._position > this._length) this._length = this._position;
    }

    public writeUTF(value: string): void {
        const encoded = new TextEncoder().encode(value);
        this.writeUnsignedShort(encoded.length);
        this._writeUint8Array(encoded);
    }

    public writeBytes(bytes: ByteArray, offset: number = 0, length: number = 0): void {
        const writeLength = length > 0 ? length : bytes.length - offset;
        if (writeLength <= 0) return;
        this.validateBuffer(this._position + writeLength);
        this._bytes.set(bytes._bytes.subarray(offset, offset + writeLength), this._position);
        this._position += writeLength;
        if (this._position > this._length) this._length = this._position;
    }

    protected _writeUint8Array(src: Uint8Array): void {
        this.validateBuffer(this._position + src.length);
        this._bytes.set(src, this._position);
        this._position += src.length;
        if (this._position > this._length) this._length = this._position;
    }
}
