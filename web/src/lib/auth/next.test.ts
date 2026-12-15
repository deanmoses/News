import { describe, expect, it } from 'vitest';
import { approvalAfterLogin } from './next.ts';

function loginPage(next: string): URL {
    const url = new URL('https://news.example.com/login');
    url.searchParams.set('next', next);
    return url;
}

describe('where logging in leads', () => {
    it('is back to the page that connects an app, with all it was asked', () => {
        const asked = '/oauth/authorize?client_id=https%3A%2F%2Fapp.example.com%2Fid&state=a%2Bb';

        expect(approvalAfterLogin(loginPage(asked))).toBe(asked);
    });

    it('is nowhere in particular when nothing is asked', () => {
        expect(approvalAfterLogin(new URL('https://news.example.com/login'))).toBeNull();
    });

    it.for([
        'https://evil.example.com/oauth/authorize?',
        '//evil.example.com/oauth/authorize?',
        'data:text/html,hello',
        '/status',
        '/oauth/authorize.evil?',
    ])('is never %s', (next) => {
        expect(approvalAfterLogin(loginPage(next))).toBeNull();
    });
});
