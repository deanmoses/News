import * as valibot from 'valibot';

/** Where login, passkey creation and logout live. The Worker admits a POST there only from the site's own origin. */
export const AUTH_PREFIX = '/api/auth';

/** The Worker's endpoints, by path. Everything under /api/ but `health` and the login endpoints needs a session. */
export const API = {
    health: '/api/health',
    /** GET: who is logged in. */
    authStatus: `${AUTH_PREFIX}/status`,
    /** POST: whose passkey an invite would create. */
    checkInvite: `${AUTH_PREFIX}/invite`,
    registerOptions: `${AUTH_PREFIX}/register/options`,
    registerVerify: `${AUTH_PREFIX}/register/verify`,
    loginOptions: `${AUTH_PREFIX}/login/options`,
    loginVerify: `${AUTH_PREFIX}/login/verify`,
    logout: `${AUTH_PREFIX}/logout`,
    /** GET: the reading view: what made the cut, and what was left out. */
    readingView: '/api/reading-view',
    /** POST: how long the reading view took to show when its page was loaded, which the Worker writes to its log. */
    loadTime: '/api/load-time',
    /** PUT marks items read or skipped; DELETE undoes it. */
    itemState: '/api/item-state',
    /** POST: the user opened an item. It answers nothing, and nothing is ranked by it. */
    itemOpens: '/api/item-opens',
    /**
     * GET, with `state`: what the user read, or would not, latest first, a hundred at a time; `before` asks for the
     * next hundred.
     */
    closed: '/api/closed',
    /** GET, with `q`: every scored item whose title, summary or source holds each word of it. */
    search: '/api/search',
    /**
     * GET: everyone else who reads here, with whom the user follows and who follows them. Under a name, PUT and DELETE
     * `following` follow that user and stop.
     */
    people: '/api/people',
    /** GET: what everyone here has read and who read it, the latest first, in parts; `from` asks for a later one. */
    whatWeRead: '/api/what-we-read',
    /** GET: every source that anyone here follows, with who does and the user's own priority for it. */
    sources: '/api/sources',
    /** POST: the feeds to follow at a URL. It changes nothing, and is a POST so that no log has the URL. */
    findSources: '/api/sources/find',
    /** GET, with a host after it: that site's icon. */
    icon: '/api/icon',
    /** GET: the pipeline's latest runs. POST: start one now, which may be told what to score again. */
    runs: '/api/runs',
    /**
     * GET, with `scope=readingView` or `sources` as ids between commas: how many items that rescore would score again.
     */
    rescore: '/api/runs/rescore',
    /**
     * A change to the preferences tried before it is made. POST starts one from the lists as they would be and scores
     * it in the background; GET answers how it stands and what it would change of the reading view; DELETE rejects it,
     * and `trialAccept` accepts it.
     */
    trial: '/api/trial',
    /** POST: makes the trial's proposal the preferences and its scores the live ones, and removes the trial. */
    trialAccept: '/api/trial/accept',
    /** GET: what `readingView` answers, under the trial's scores. */
    trialReadingView: '/api/trial/reading-view',
    /** GET: the apps the user has connected through MCP. DELETE, with one's id after it, disconnects it. */
    connections: '/api/connections',
    /** GET: every source and preference the user has set. */
    settings: '/api/settings',
    /**
     * GET: the record of changes to the settings, latest first, a hundred at a time; `before` asks for the next
     * hundred.
     */
    settingsChanges: '/api/settings/changes',
    /**
     * POST adds a source, and POST `import` those found for the feeds of a file. Under a source's id: PUT `name`, `kind`, `cadence`, `description` or `address` changes that one thing for everyone, as
     * PUT and DELETE `apple-podcasts-id` set and clear it. PUT and DELETE `following` and `priority` are the user's own, as is PUT
     * `inactive`, which stops following it, or turns it down, with a reason.
     */
    settingsSources: '/api/settings/sources',
    /** PUT sets the text about the user that the scorer is told; DELETE takes it away. */
    settingsAbout: '/api/settings/about',
    /**
     * The two lists of preferences, each with the same operations: POST adds a row at the end, PATCH under a row's id
     * edits it, DELETE under it removes it, and PUT `order` puts the list in a new order.
     */
    settingsLikes: '/api/settings/likes',
    settingsDislikes: '/api/settings/dislikes',
} as const;

/** Who is logged in: the user's name, or null for anyone else. */
export const AUTH_STATUS = valibot.object({ username: valibot.nullable(valibot.string()) });
export type AuthStatus = valibot.InferOutput<typeof AUTH_STATUS>;

/** The secret an invite link carries. */
export const INVITE_BODY = valibot.object({ token: valibot.pipe(valibot.string(), valibot.minLength(1)) });

/** Who a live invite would create a passkey for. */
export const INVITE_STATUS = valibot.object({ username: valibot.string() });

/** The body of every failed request. */
export const FAILURE = valibot.object({ errorMessage: valibot.string() });
export type Failure = valibot.InferOutput<typeof FAILURE>;
