import { Event } from './Event.js';

export class StateChangeEvent extends Event {
    public static readonly CHANGED: string = '___stateChanged';

    public constructor(type: string) {
        super(type, false);
    }
}
