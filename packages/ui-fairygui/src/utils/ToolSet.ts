import { ColorMatrixFilter, Container, Graphics } from 'pixi.js';
import { GObject } from '../GObject.js';
import { ColorMatrix } from './ColorMatrix.js';
import { getOwner } from './Owner.js';

const grayScaleMatrix = [
    0.3, 0.6, 0, 0, 0,
    0.3, 0.6, 0, 0, 0,
    0.3, 0.6, 0, 0, 0,
    0, 0, 0, 1, 0
];

const filterCache = new WeakMap<Container, ColorMatrixFilter>();
const colorState = new WeakMap<ColorMatrixFilter, number | number[]>();
const grayState = new WeakMap<ColorMatrixFilter, boolean>();

export class ToolSet {
    public static startsWith(source: string, str: string, ignoreCase?: boolean): boolean {
        if (!source)
            return false;
        if (source.length < str.length)
            return false;
        source = source.substring(0, str.length);
        if (!ignoreCase)
            return source === str;
        return source.toLowerCase() === str.toLowerCase();
    }

    public static trimRight(targetString: string): string {
        let tempChar = '';
        let i: number;
        for (i = targetString.length - 1; i >= 0; i--) {
            tempChar = targetString.charAt(i);
            if (tempChar !== ' ' && tempChar !== '\n' && tempChar !== '\r')
                break;
        }
        return targetString.substring(0, i + 1);
    }

    public static convertToHtmlColor(argb: number, hasAlpha?: boolean): string {
        let alpha: string;
        if (hasAlpha)
            alpha = (argb >> 24 & 0xFF).toString(16);
        else
            alpha = '';
        let red = (argb >> 16 & 0xFF).toString(16);
        let green = (argb >> 8 & 0xFF).toString(16);
        let blue = (argb & 0xFF).toString(16);
        if (alpha.length === 1) alpha = '0' + alpha;
        if (red.length === 1) red = '0' + red;
        if (green.length === 1) green = '0' + green;
        if (blue.length === 1) blue = '0' + blue;
        return '#' + alpha + red + green + blue;
    }

    public static convertFromHtmlColor(str: string, hasAlpha?: boolean): number {
        if (str.length < 1)
            return 0;

        if (str.charAt(0) === '#')
            str = str.substr(1);

        if (str.length === 8)
            return (parseInt(str.substr(0, 2), 16) << 24) + parseInt(str.substr(2), 16);
        else if (hasAlpha)
            return 0xFF000000 + parseInt(str, 16);
        return parseInt(str, 16);
    }

    public static displayObjectToGObject(obj: Container): GObject | null {
        let o: Container | null = obj;
        while (o) {
            const owner = getOwner(o);
            if (owner)
                return owner;
            o = o.parent;
        }
        return null;
    }

    public static encodeHTML(str: string): string {
        if (!str)
            return '';
        return str.replace(/&/g, '&amp;').replace(/</g, '&lt;')
            .replace(/>/g, '&gt;').replace(/'/g, '&apos;').replace(/"/g, '&quot;');
    }

    public static clamp(value: number, min: number, max: number): number {
        if (value < min) value = min;
        else if (value > max) value = max;
        return value;
    }

    public static clamp01(value: number): number {
        if (value > 1) value = 1;
        else if (value < 0) value = 0;
        return value;
    }

    public static lerp(start: number, end: number, percent: number): number {
        return start + percent * (end - start);
    }

    public static repeat(t: number, length: number): number {
        return t - Math.floor(t / length) * length;
    }

    public static distance(x1: number, y1: number, x2: number, y2: number): number {
        return Math.sqrt((x1 - x2) ** 2 + (y1 - y2) ** 2);
    }

    public static fillPath(ctx: Graphics, points: number[], px: number, py: number): void {
        const cnt = points.length;
        ctx.moveTo(points[0] + px, points[1] + py);
        for (let i = 2; i < cnt; i += 2)
            ctx.lineTo(points[i] + px, points[i + 1] + py);
        ctx.lineTo(points[0] + px, points[1] + py);
    }

    public static setColorFilter(obj: Container, color?: number | number[] | boolean): void {
        let filter = filterCache.get(obj);
        const filters = obj.filters;

        let toApplyColor: number | number[] | null;
        let toApplyGray: boolean;

        if (typeof color === 'boolean') {
            toApplyColor = filter ? colorState.get(filter) ?? null : null;
            toApplyGray = color;
        } else {
            toApplyColor = (color === undefined || color === 0xffffff) ? null : color;
            toApplyGray = filter ? grayState.get(filter) ?? false : false;
        }

        if ((!toApplyColor && toApplyColor !== 0) && !toApplyGray) {
            if (filters && filter) {
                const rest = filters.filter(f => f !== filter);
                obj.filters = rest.length > 0 ? rest : null;
            }
            return;
        }

        if (!filter) {
            filter = new ColorMatrixFilter();
            filterCache.set(obj, filter);
        }
        if (!filters)
            obj.filters = [filter];
        else if (!filters.includes(filter))
            obj.filters = [...filters, filter];

        colorState.set(filter, toApplyColor ?? 0);
        grayState.set(filter, toApplyGray);

        const mat = filter.matrix;
        if (toApplyGray) {
            for (let i = 0; i < 20; i++) mat[i] = grayScaleMatrix[i];
        } else if (Array.isArray(toApplyColor)) {
            const cm = new ColorMatrix();
            cm.adjustColor(toApplyColor[0], toApplyColor[1], toApplyColor[2], toApplyColor[3]);
            for (let i = 0; i < 20; i++) mat[i] = cm.matrix[i];
        } else {
            for (let i = 0; i < 20; i++)
                mat[i] = (i === 0 || i === 6 || i === 12 || i === 18) ? 1 : 0;

            const c = toApplyColor as number;
            mat[0] = ((c >> 16) & 0xFF) / 255;
            mat[6] = ((c >> 8) & 0xFF) / 255;
            mat[12] = (c & 0xFF) / 255;
        }
    }
}
