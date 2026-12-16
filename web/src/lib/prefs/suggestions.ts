/** A like or a dislike that a user can take as a start and put in their own words. */
export interface Suggestion {
    name: string;
    description: string;
}

/**
 * Ready-made likes and dislikes, for a user who does not know what to write. Each would do for many people: none is of a
 * particular person, place or trip. The dislikes that most people share come first.
 */
export const SUGGESTIONS: Record<'like' | 'dislike', readonly Suggestion[]> = {
    like: [
        {
            name: 'Real progress that most people haven’t heard about',
            description:
                'Ecological recovery, medical advances, falling poverty, a country on the mend, a problem that quietly got solved. This is the single most valued kind of piece, and a well-told example belongs at the very top. Extra credit when it is something a person could act on or build a company around. Local beats distant.',
        },
        {
            name: 'In-depth explanation for a general reader',
            description:
                'How something works, why it matters, where it’s going. Science and technology for laypeople; infrastructure-scale technology (robotaxis, space, materials), not gadgets. Big, important, good-news science counts double: a new space telescope’s first images, for example.',
        },
        {
            name: 'Urban design',
            description:
                'Walkable and bike-friendly cities, what makes places lovable, how streets, transit and housing get built.',
        },
        {
            name: 'A place or institution turning out differently from its reputation',
            description:
                'For example, reforms making China’s courts more just. On-the-ground reporting that complicates a pundit’s story.',
        },
        {
            name: 'Company stories',
            description: 'The history and strategy of one business, told at length (the Acquired style).',
        },
        { name: 'World affairs outside the US', description: 'Ukraine and Europe, China.' },
        {
            name: 'The AI world',
            description:
                'Written for a non-specialist: what the technology can now do and what that changes. Not life inside the labs.',
        },
    ],
    dislike: [
        {
            name: 'US national politics and government',
            description:
                'The president and administration, Congress, parties, culture-war disputes. Also other countries’ reactions to US government actions (tariffs, sanctions, summits).',
        },
        {
            name: 'Upcoming elections',
            description:
                'Candidates and campaigns for any office, anywhere. Not a ballot measure in my own city or state, judged by what it would change.',
        },
        {
            name: 'Routine party politics in other countries',
            description: 'Who is up or down, coalition talks, populist surges.',
        },
        {
            name: 'Overly politicized subjects',
            description:
                'Dire predictions on global warming as well as climate denial, racial justice in the US, the state of US law enforcement, the US economy writ large (talking about the health of specific industries is fine).',
        },
        {
            name: 'Alarmist or catastrophising',
            description:
                'Written to frighten, or treats the worst case as the likely one. Sober reporting on a serious problem is fine.',
        },
        { name: 'AI doom', description: 'AI wiping out humanity, catastrophe forecasts, AI weapons.' },
        {
            name: 'Ads in disguise',
            description: 'Promotions, fundraising appeals, product promotion disguised as journalism.',
        },
        {
            name: 'Clickbait',
            description: 'Clickbait, alarmist or sensational framing; rewrites of a single press release.',
        },
        { name: 'Protests and campaigning', description: 'Who is demonstrating or demanding what.' },
        { name: 'Opinion', description: 'Editorials and opinion columns.' },
        {
            name: 'Teasers',
            description:
                'Articles that mainly point to a podcast episode, video or newsletter, rather than telling the story themselves. Actual newsletters are fine; when in doubt whether the article contains the actual newsletter content, leave it in.',
        },
        {
            name: 'First-person',
            description:
                'The author’s own life, illness or impressions are the subject, or a heavy “I” voice carries the piece.',
        },
        {
            name: 'Fast news',
            description: 'Daily briefings, breaking news, and reactions written within days of an event.',
        },
        { name: 'Crime', description: 'Even local.' },
        { name: 'Weather', description: 'Even local.' },
        { name: 'Sports', description: 'Scores, teams, leagues, athletes.' },
        { name: 'Food', description: 'Recipes, cooking podcasts.' },
        {
            name: 'Entertainment',
            description:
                'Music, fashion, movies, TV, books, theater, pop culture, celebrities. Analysis of those industries is fine, but reviews of specific books / movies / albums / shows is not.',
        },
        {
            name: 'Gadgets and personal tech consumer journalism',
            description: 'Product reviews, upcoming products. Analysis of those industries is fine, reviews are not.',
        },
        {
            name: 'Automotive consumer journalism',
            description: 'Reviews and news of upcoming models. Analysis of the industry is fine, reviews are not.',
        },
        {
            name: 'Round-ups and anthologies',
            description: '“Top stories of the year”, weekly digests listing many items, year-in-review pieces.',
        },
        {
            name: 'Markets and finance',
            description:
                'Share prices, banking, funding rounds, macro commentary. But I do like industry analysis and the strategy or fate of a major company.',
        },
        { name: 'Human interest', description: 'Good samaritans, cats on Roombas, surfing dogs.' },
        {
            name: 'Specialist material',
            description: 'Research papers, developer release notes, insider debates.',
        },
    ],
};

/** The suggestions whose names are not among `names` yet, whatever their capitals and apostrophes. */
export function unused(suggestions: readonly Suggestion[], names: readonly string[]): Suggestion[] {
    const plain = (name: string): string => name.toLowerCase().replaceAll('’', "'");
    const taken = new Set(names.map(plain));
    return suggestions.filter(({ name }) => !taken.has(plain(name)));
}
