/** What this package adds to the GUI's own security manager. The GUI hands its component over and uses the result. */
import type React from 'react';

type Render = (onComplete: (value: any) => void, locale: string) => React.ReactNode;
type SandboxMode = string | Promise<string> | undefined;
/** Shows a dialog in the GUI's own queue of permission prompts, and gives `cancelValue` when it could not be answered. */
export type RequestModal = <Value>(render: (onComplete: (value: Value) => void, locale: string) => React.ReactNode,
    cancelValue: Value) => Promise<Value>;

interface Lock {
    showModal(type: unknown, data?: unknown): Promise<boolean>;
    releaseLock(): void;
}

interface SecurityManagerParts {
    componentDidMount(): void;
    componentWillUnmount(): void;
    handleRuntimeDisposed(): void;
    acquireModalLock(): Promise<Lock>;
    getSandboxMode(url: string): SandboxMode;
}

/** What the GUI hands over with its component. */
export interface GUISecurityParts {
    isTrustedExtension(url: string): boolean;
    extensionLibrary: readonly any[];
    Modal: React.ComponentType<any>;
}

export interface SecurityHostPorts<ProjectState> {
    /** Attaches what loads and reviews extensions to a VM. Gives the function that detaches it. */
    installSecurityHost(vm: any, options: {
        securityManager: any;
        locale: string;
        extensionLibrary: readonly any[];
        isTrusted(url: string): boolean;
        DialogFrame: React.ComponentType<any>;
        requestModal: RequestModal;
        projectState: ProjectState;
    }): (() => Promise<unknown>) | undefined;
    /** How to run an extension that has been answered for. Without an answer, the GUI decides. */
    getReviewedMode(securityManager: any, url: string): SandboxMode;
    projectState: ProjectState;
    onDisposeError(error: unknown): void;
}

/**
 * Let the GUI's security manager show the host's dialogs in its queue, and let go of the VM when it is unmounted: what
 * is still asked then is refused. The component takes `locale` as a prop besides its own.
 */
export function extendSecurityManager<ProjectState>(
    SecurityManager: new (props: any) => React.Component<any, any>,
    {isTrustedExtension, extensionLibrary, Modal}: GUISecurityParts,
    {installSecurityHost, getReviewedMode, projectState, onDisposeError}: SecurityHostPorts<ProjectState>
) {
    const Base = SecurityManager as new (props: any) => React.Component<any, any> & SecurityManagerParts;
    return class extends Base {
        mountedVM: any;
        unmounted = false;
        disposeHost: (() => Promise<unknown>) | undefined;

        componentDidMount() {
            super.componentDidMount();
            const {vm, securityManager, locale} = this.props;
            this.mountedVM = vm;
            // The host's own listeners come before the one that closes the open prompt.
            vm.runtime.off('RUNTIME_DISPOSED', this.handleRuntimeDisposed);
            this.disposeHost = installSecurityHost(vm, {
                securityManager, locale, extensionLibrary, isTrusted: isTrustedExtension, DialogFrame: Modal,
                requestModal: (render, cancelValue) => this.requestModal(vm, render, cancelValue), projectState
            });
            vm.runtime.on('RUNTIME_DISPOSED', this.handleRuntimeDisposed);
        }

        componentWillUnmount() {
            this.unmounted = true;
            super.componentWillUnmount();
            // The VM in the props may be another one by now.
            this.mountedVM.runtime.off('RUNTIME_DISPOSED', this.handleRuntimeDisposed);
            this.handleRuntimeDisposed();
            this.disposeHost?.().catch(onDisposeError);
        }

        setState(...args: [any, any?]) {
            // The queue still goes on to the prompts that waited, only to refuse them.
            if (!this.unmounted) super.setState(...args);
        }

        async acquireModalLock(): Promise<Lock> {
            const {vm} = this.props;
            const stale = () => this.unmounted || this.props.vm !== vm;
            const {showModal, releaseLock} = await super.acquireModalLock();
            return {
                releaseLock,
                async showModal(type, data) {
                    if (stale()) {
                        releaseLock();
                        return false;
                    }
                    return await showModal(type, data) && !stale();
                }
            };
        }

        async requestModal(vm: any, render: Render, cancelValue: any) {
            if (this.unmounted || this.props.vm !== vm) return cancelValue;
            const {showModal} = await this.acquireModalLock();
            let close: ((answered: boolean) => void) | undefined;
            let answer: {value: unknown} | undefined;
            const onComplete = (value: unknown) => {
                answer ??= {value};
                close?.(true);
            };
            const dialog = (callback: (answered: boolean) => void, locale: string) => {
                close = callback;
                return render(onComplete, locale);
            };
            return await showModal(dialog, null) && answer ? answer.value : cancelValue;
        }

        getSandboxMode(url: string) {
            return getReviewedMode(this.props.vm.extensionManager.securityManager, url) || super.getSandboxMode(url);
        }

        render() {
            const {type, callback} = this.state;
            return typeof type === 'function' ? type(callback, this.props.locale) : super.render();
        }
    };
}
