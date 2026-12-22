export { createFsm, FsmError } from './fsm.js';
export { validateFsm, type ValidateFsmOptions } from './validate.js';
export { fsmSpecSchema } from './schema.js';
export type {
    FsmAction,
    FsmActionApi,
    FsmGuard,
    FsmHandle,
    FsmIssue,
    FsmOptions,
    FsmRejection,
    FsmSpec,
    FsmStateSpec,
    FsmTransitionRecord,
    FsmTransitionSpec,
} from './types.js';
