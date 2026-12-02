import type { ByteBuffer } from '../utils/ByteBuffer.js';
import type { Controller } from '../Controller.js';
import type { GComponent } from '../GComponent.js';
import { isKindOf, registerKind } from '../utils/Kind.js';
import { ControllerAction } from './ControllerAction.js';

export class ChangePageAction extends ControllerAction {
    public objectId: string | null = null;
    public controllerName: string | null = null;
    public targetPage: string | null = null;

    protected override enter(controller: Controller): void {
        if (!this.controllerName)
            return;

        let gcom: GComponent;
        if (this.objectId) {
            const obj = controller.parent!.getChildById(this.objectId);
            if (isKindOf(obj, 'GComponent'))
                gcom = obj as unknown as GComponent;
            else
                return;
        }
        else
            gcom = controller.parent!;

        if (gcom) {
            const cc = gcom.getController(this.controllerName);
            if (cc && cc !== controller && !cc.changing) {
                if (this.targetPage === '~1') {
                    if (controller.selectedIndex < cc.pageCount)
                        cc.selectedIndex = controller.selectedIndex;
                }
                else if (this.targetPage === '~2')
                    cc.selectedPage = controller.selectedPage;
                else
                    cc.selectedPageId = this.targetPage;
            }
        }
    }

    public override setup(buffer: ByteBuffer): void {
        super.setup(buffer);

        this.objectId = buffer.readS();
        this.controllerName = buffer.readS();
        this.targetPage = buffer.readS();
    }
}

registerKind('ChangePageAction', ChangePageAction);
