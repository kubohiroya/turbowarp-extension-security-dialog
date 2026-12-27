const {test} = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('node:events');
const {JSDOM} = require('jsdom');
const dom = new JSDOM('<div></div>');
Object.assign(globalThis, {window: dom.window, document: dom.window.document});
// React's scheduler would hold a MessageChannel open, and with it the test process.
delete (globalThis as any).MessageChannel;
const React = require('react');
const ReactDOM = require('react-dom');
const {extendSecurityManager} = require('../dist/gui-security-manager.cjs');

const settle = () => new Promise(resolve => setImmediate(resolve));

/** The least a security manager needs to be extended: a queue of prompts that can be answered with yes or no. */
class Manager extends React.Component<any, any> {
    [key: string]: any;
    constructor(props) {
        super(props);
        this.state = {type: null, callback: null};
        this.generation = 0;
        this.waiting = Promise.resolve();
        this.handleRuntimeDisposed = this.handleRuntimeDisposed.bind(this);
        this.getSandboxMode = this.getSandboxMode.bind(this);
        this.ask = this.ask.bind(this);
    }
    componentDidMount() {
        const {vm} = this.props;
        Object.assign(vm.extensionManager.securityManager, {getSandboxMode: this.getSandboxMode, ask: this.ask});
        vm.runtime.on('RUNTIME_DISPOSED', this.handleRuntimeDisposed);
    }
    componentWillUnmount() {
        this.props.vm.runtime.off('RUNTIME_DISPOSED', this.handleRuntimeDisposed);
    }
    handleRuntimeDisposed() {
        this.generation++;
        if (this.state.type) this.state.callback(false);
    }
    async acquireModalLock() {
        const {generation} = this;
        let release;
        const before = this.waiting;
        this.waiting = new Promise<void>(resolve => {release = resolve;});
        await before;
        const releaseLock = () => {
            this.setState({type: null});
            release();
        };
        return {releaseLock, showModal: async type => {
            if (generation !== this.generation) {
                releaseLock();
                return false;
            }
            const result = await new Promise(callback => this.setState({type, callback}));
            releaseLock();
            return result && generation === this.generation;
        }};
    }
    async ask(name) {
        return (await this.acquireModalLock()).showModal(name);
    }
    getSandboxMode() {
        return 'iframe';
    }
    render() {
        return this.state.type;
    }
}

function fixture({reviewed = {}} = {}) {
    const newVM = () => ({runtime: new EventEmitter(), extensionManager: {securityManager: {} as any}});
    const vm = newVM();
    const installed = [];
    const released = [];
    const errors = [];
    const parts = {isTrustedExtension: () => false, extensionLibrary: [{extensionId: 'music'}], Modal: () => null};
    const projectState = {getTitle: () => 'title'};
    let failure;
    const Extended = extendSecurityManager(Manager, parts, {
        installSecurityHost(target, options) {
            installed.push({vm: target, options, listeners: target.runtime.listenerCount('RUNTIME_DISPOSED')});
            return async () => {
                released.push(target);
                if (failure) throw failure;
            };
        },
        getReviewedMode: (security, url) => security === vm.extensionManager.securityManager ? reviewed[url] : undefined,
        projectState, onDisposeError: error => errors.push(error)
    });
    const container = document.createElement('div');
    const policy = {};
    const draw = (props = {}) => ReactDOM.render(
        React.createElement(Extended, {vm, securityManager: policy, locale: 'ja', ...props}), container);
    draw();
    return {vm, newVM, installed, released, errors, parts, projectState, policy, container, draw,
        security: vm.extensionManager.securityManager, request: installed[0].options.requestModal,
        fail: error => {failure = error;}, unmount: () => ReactDOM.unmountComponentAtNode(container)};
}

test('the host is installed once on the mounted VM with what the GUI handed over', () => {
    const app = fixture();
    const {vm, options, listeners} = app.installed[0];
    assert.equal(vm, app.vm);
    assert.equal(options.securityManager, app.policy);
    assert.equal(options.locale, 'ja');
    assert.equal(options.isTrusted, app.parts.isTrustedExtension);
    assert.equal(options.extensionLibrary, app.parts.extensionLibrary);
    assert.equal(options.DialogFrame, app.parts.Modal);
    assert.equal(options.projectState, app.projectState);
    // What the host listens for comes before the prompt is closed.
    assert.equal(listeners, 0);
    assert.equal(app.vm.runtime.listenerCount('RUNTIME_DISPOSED'), 1);
    app.draw({locale: 'en'});
    assert.equal(app.installed.length, 1);
    app.unmount();
});

test('a host dialog takes its turn in the queue, keeps its callback, and gives back the exact answer', async () => {
    const app = fixture();
    const first = app.security.ask('Allow?');
    const answer = new Map([['a', 'deny']]);
    const callbacks = new Set<any>();
    const review = app.request((onComplete, locale) => {
        callbacks.add(onComplete);
        return `review ${locale}`;
    }, null);
    await settle();
    assert.equal(app.container.textContent, 'Allow?');
    app.draw().state.callback(true);
    assert.equal(await first, true);
    await settle();
    assert.equal(app.container.textContent, 'review ja');
    app.draw({locale: 'en'});
    assert.equal(app.container.textContent, 'review en');
    assert.equal(callbacks.size, 1, 'drawing again does not change the callback');
    const [onComplete] = callbacks;
    onComplete(answer);
    onComplete(null);
    assert.equal(await review, answer);
    assert.equal(app.container.textContent, '');
    // An answer that is no is an answer, whatever refusing it would give.
    const refused = app.request<any>(complete => {
        complete(false);
        return null;
    }, 'cancelled');
    assert.equal(await refused, false);
    app.unmount();
});

test('closing the project cancels the shown and the queued dialogs with their own value', async () => {
    const app = fixture();
    let complete;
    const shown = app.request<any>(onComplete => {
        complete = onComplete;
        return 'review';
    }, null);
    const queued = app.request<any>(() => assert.fail('A dialog of the closed project was shown'), 'none');
    const builtin = app.security.ask('Allow?');
    await settle();
    app.vm.runtime.emit('RUNTIME_DISPOSED');
    complete('too late');
    assert.equal(await shown, null);
    assert.equal(await queued, 'none');
    assert.equal(await builtin, false);
    const next = app.security.ask('Allow?');
    await settle();
    app.draw().state.callback(true);
    assert.equal(await next, true);
    app.unmount();
});

test('unmounting refuses everything asked, detaches the host, and shows nothing more', async t => {
    const app = fixture();
    const warnings = t.mock.method(console, 'error', () => {});
    const shown = app.request<any>(() => 'review', null);
    const queued = app.security.ask('Allow?');
    await settle();
    app.unmount();
    assert.equal(await shown, null);
    assert.equal(await queued, false);
    assert.equal(await app.request<any>(() => assert.fail('Shown after unmounting'), 'none'), 'none');
    assert.equal(await app.security.ask('Allow?'), false);
    assert.equal(app.vm.runtime.listenerCount('RUNTIME_DISPOSED'), 0);
    assert.deepEqual(app.released, [app.vm]);
    assert.equal(warnings.mock.callCount(), 0, 'React is not asked to update what is gone');
});

test('a VM that was replaced gets no answer meant for it and is the one that is detached', async () => {
    const app = fixture();
    const shown = app.request<any>(onComplete => React.createElement('button', {onClick: () => onComplete('yes')}), null);
    const queued = app.security.ask('Allow?');
    await settle();
    const component = app.draw({vm: app.newVM()});
    component.state.callback(true);
    assert.equal(await shown, null);
    assert.equal(await queued, false);
    assert.equal(await app.request<any>(() => assert.fail('Shown for the VM before'), null), null);
    app.unmount();
    assert.equal(app.vm.runtime.listenerCount('RUNTIME_DISPOSED'), 0);
    assert.deepEqual(app.released, [app.vm]);
});

test('a reviewed mode comes first, and the GUI decides about the rest', async () => {
    const official = Promise.resolve('unsandboxed');
    const app = fixture({reviewed: {'https://a.test/x.js': 'unsandboxed', 'https://a.test/y.js': official}});
    assert.equal(app.security.getSandboxMode('https://a.test/x.js'), 'unsandboxed');
    assert.equal(app.security.getSandboxMode('https://a.test/y.js'), official);
    assert.equal(app.security.getSandboxMode('https://a.test/z.js'), 'iframe');
    app.unmount();
});

test('a host that cannot be detached is reported', async () => {
    const app = fixture();
    const error = new Error('busy');
    app.fail(error);
    app.unmount();
    await settle();
    assert.deepEqual(app.errors, [error]);
});
