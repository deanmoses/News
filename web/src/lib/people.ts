import { DID } from './wording.ts';

/** A user's name as the others are shown it: `ada` is Ada. */
export function displayName(username: string): string {
    return username.charAt(0).toUpperCase() + username.slice(1);
}

const LIST = new Intl.ListFormat('en', { type: 'conjunction' });

/** What the user is told on marking as read what `usernames`, whom they follow, have too: "You and Ada both liked this". */
export function bothRead(usernames: readonly string[]): string {
    const names = ['You', ...usernames.map((username) => displayName(username))];
    return `${LIST.format(names)} ${names.length === 2 ? 'both' : 'all'} ${DID} this`;
}

/** What an item says of those who marked it read: "Ada and Grace liked this", or "You and Ada" when `you` have too. */
export function readThis(usernames: readonly string[], you = false): string {
    return `${LIST.format([...(you ? ['You'] : []), ...usernames.map((username) => displayName(username))])} ${DID} this`;
}
