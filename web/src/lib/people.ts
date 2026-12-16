/** A user's name as the others are shown it: `ada` is Ada. */
export function displayName(username: string): string {
    return username.charAt(0).toUpperCase() + username.slice(1);
}

const LIST = new Intl.ListFormat('en', { type: 'conjunction' });

/** What an item says of those the user follows who have read it: "Ada and Grace read this". */
export function readThis(usernames: readonly string[]): string {
    return `${LIST.format(usernames.map((username) => displayName(username)))} read this`;
}
