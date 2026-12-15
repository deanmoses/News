import { describe, expect, it, vi } from 'vitest';
import { onReturn, type Visible } from './return.ts';

const AWAY = 1000;

class Page extends EventTarget implements Visible {
    visibilityState: DocumentVisibilityState = 'visible';

    set(state: DocumentVisibilityState): void {
        this.visibilityState = state;
        this.dispatchEvent(new Event('visibilitychange'));
    }
}

function pageshow(persisted: boolean): Event {
    const event = new Event('pageshow');
    Object.defineProperty(event, 'persisted', { value: persisted });
    return event;
}

function setup(onreturn: () => void) {
    const page = new Page();
    const view = new EventTarget();
    let time = 0;
    const stop = onReturn(onreturn, { page, view, awayMs: AWAY, now: () => time });
    return {
        page,
        view,
        stop,
        wait: (ms: number) => {
            time += ms;
        },
    };
}

describe('onReturn', () => {
    it('fetches again after the reading view was out of sight long enough', () => {
        const onreturn = vi.fn<() => void>();
        const { page, wait } = setup(onreturn);
        page.set('hidden');
        wait(AWAY);
        page.set('visible');
        expect(onreturn).toHaveBeenCalledExactlyOnceWith();
    });

    it('leaves the reading view alone after a short look away', () => {
        const onreturn = vi.fn<() => void>();
        const { page, wait } = setup(onreturn);
        page.set('hidden');
        wait(AWAY - 1);
        page.set('visible');
        expect(onreturn).not.toHaveBeenCalled();
    });

    it('fetches when the browser restores the reading view from its cache, once', () => {
        const onreturn = vi.fn<() => void>();
        const { page, view, wait } = setup(onreturn);
        page.set('hidden');
        view.dispatchEvent(new Event('pagehide'));
        wait(AWAY);
        view.dispatchEvent(pageshow(true));
        page.set('visible');
        expect(onreturn).toHaveBeenCalledExactlyOnceWith();
    });

    it('ignores the first load of the reading view', () => {
        const onreturn = vi.fn<() => void>();
        const { view } = setup(onreturn);
        view.dispatchEvent(pageshow(false));
        expect(onreturn).not.toHaveBeenCalled();
    });

    it('stops listening when told to', () => {
        const onreturn = vi.fn<() => void>();
        const { page, stop, wait } = setup(onreturn);
        stop();
        page.set('hidden');
        wait(AWAY);
        page.set('visible');
        expect(onreturn).not.toHaveBeenCalled();
    });
});
