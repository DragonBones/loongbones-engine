import type { ByteBuffer } from '../utils/ByteBuffer.js';
import type { Controller } from '../Controller.js';
import type { Transition } from '../Transition.js';
import { registerKind } from '../utils/Kind.js';
import { ControllerAction } from './ControllerAction.js';

export class PlayTransitionAction extends ControllerAction {
    public transitionName: string | null = null;
    public playTimes: number = 1;
    public delay: number = 0;
    public stopOnExit: boolean = false;

    private _currentTransition: Transition | null = null;

    protected override enter(controller: Controller): void {
        const trans = controller.parent!.getTransition(this.transitionName!);
        if (trans) {
            if (this._currentTransition && this._currentTransition.playing)
                trans.changePlayTimes(this.playTimes);
            else
                trans.play(null, this.playTimes, this.delay);
            this._currentTransition = trans;
        }
    }

    protected override leave(_controller: Controller): void {
        if (this.stopOnExit && this._currentTransition) {
            this._currentTransition.stop();
            this._currentTransition = null;
        }
    }

    public override setup(buffer: ByteBuffer): void {
        super.setup(buffer);

        this.transitionName = buffer.readS();
        this.playTimes = buffer.readInt();
        this.delay = buffer.readFloat();
        this.stopOnExit = buffer.readBool();
    }
}

registerKind('PlayTransitionAction', PlayTransitionAction);
