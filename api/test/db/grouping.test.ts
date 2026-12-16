import type { Day } from '@news/shared';
import type Anthropic from '@anthropic-ai/sdk';
import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { orm, schema } from '../../src/db';
import { NOT_GROUPED, groupItems, isGroupingDue } from '../../src/pipeline/grouping';
import { addUser } from '../helpers';

const NOW = new Date();
/** The id of the item whose headline ends in `letter`. */
const id = (letter: string): string => (letter.codePointAt(0) ?? 0).toString(16).padStart(10, '0');
/** The letter of the item with `itemId`. */
const letterOf = (itemId: string): string => String.fromCodePoint(Number.parseInt(itemId, 16));

/** A model that says the items in each of `groups`, given by letter, repeat one another, and records each request. */
function model(groups: readonly string[], stopReason = 'end_turn') {
    const answer = { groups: groups.map((letters) => ({ story: `Story ${letters}`, ids: letters.split('').map(id) })) };
    const create = vi.fn<(body: Anthropic.MessageCreateParamsNonStreaming) => Promise<unknown>>(async () => ({
        stop_reason: stopReason,
        content: [{ type: 'text', text: JSON.stringify(answer) }],
        usage: { input_tokens: 300, output_tokens: 10 },
    }));
    return { create, client: { messages: { create } } as unknown as Pick<Anthropic, 'messages'> };
}

/** Stores an item for each letter, scored `score`. */
async function items(letters: string, score = 70, link = (letter: string) => `https://paper.example/${letter}`) {
    const database = orm(env.DB);
    for (const letter of letters) {
        await database.insert(schema.item).values({
            id: id(letter),
            sourceId: 1,
            title: `Piece ${letter}`,
            link: link(letter),
            publishedOn: '2001-06-15' as Day,
        });
        await database.insert(schema.score).values({
            username: 'ada',
            itemId: id(letter),
            score,
            category: 'keep',
            topic: 'Science',
            reason: '',
            model: 'test',
            preferencesVersionId: 1,
        });
    }
}

/** The clusters as the database holds them: each one's label and the letters of its items. */
async function clusters(): Promise<Record<string, string>> {
    const database = orm(env.DB);
    const [all, members] = [
        await database.select().from(schema.cluster).all(),
        await database.select().from(schema.clusterItem).all(),
    ];
    return Object.fromEntries(
        all.map((cluster) => [
            cluster.label,
            members
                .filter((member) => member.clusterId === cluster.id)
                .map((member) => letterOf(member.itemId))
                .toSorted()
                .join(''),
        ]),
    );
}

beforeEach(async () => {
    const database = orm(env.DB);
    await database
        .insert(schema.source)
        .values({ id: 1, name: 'Paper', feedUrl: 'https://paper.example/feed', kind: 'read' });
    await addUser();
    await database.insert(schema.preferencesVersion).values({ username: 'ada', id: 1, note: 'test', snapshot: '{}' });
});

describe(groupItems, () => {
    it('asks about everything that made the cut, read or not, and stores the groups as clusters', async () => {
        await items('abcd');
        await items('e', 40);
        await items('f', 70, () => 'https://www.youtube.com/shorts/f');
        await orm(env.DB)
            .insert(schema.itemState)
            .values({ username: 'ada', itemId: id('a'), state: 'read' });
        const { create, client } = model(['ab']);

        const outcome = await groupItems(orm(env.DB), client, NOW);

        expect(outcome).toStrictEqual({
            groupingAsked: 4,
            clustersAdded: 1,
            itemsGrouped: 2,
            groupingStopped: null,
            groupingInputTokens: 300,
            groupingOutputTokens: 10,
        });
        expect(create.mock.calls[0]?.[0].messages[0]?.content).toMatch(/^Here are 4 items\./v);
        await expect(clusters()).resolves.toStrictEqual({ 'Story ab': 'ab' });
    });

    it('asks nothing when there are not two items to compare', async () => {
        await items('a');
        const { create, client } = model([]);

        await expect(groupItems(orm(env.DB), client, NOW)).resolves.toStrictEqual(NOT_GROUPED);
        expect(create).not.toHaveBeenCalled();
    });

    it('adds a new item to the cluster the rest of its group is in, and changes no cluster it already has', async () => {
        await items('abcde');
        await groupItems(orm(env.DB), model(['ab', 'cd']).client, NOW);
        await items('f');

        // Now the model puts e with the first cluster, moves b to the second and leaves a out.
        const outcome = await groupItems(orm(env.DB), model(['be', 'cdb']).client, NOW);

        expect(outcome).toMatchObject({ clustersAdded: 0, itemsGrouped: 1 });
        await expect(clusters()).resolves.toStrictEqual({ 'Story ab': 'abe', 'Story cd': 'cd' });
    });

    it('never joins two clusters, and leaves where it is an item the model puts with both', async () => {
        await items('abcde');
        await groupItems(orm(env.DB), model(['ab', 'cd']).client, NOW);
        await items('f');

        const outcome = await groupItems(orm(env.DB), model(['abcde']).client, NOW);

        expect(outcome).toMatchObject({ clustersAdded: 0, itemsGrouped: 0, groupingStopped: null });
        await expect(clusters()).resolves.toStrictEqual({ 'Story ab': 'ab', 'Story cd': 'cd' });
    });

    it('applies none of an answer that starts more clusters than a run is trusted with', async () => {
        const letters = 'abcdefghijklmnopqrstuvwxyz';
        await items(letters);
        const pairs = Array.from({ length: 13 }, (_unused, index) => letters.slice(index * 2, index * 2 + 2));

        const outcome = await groupItems(orm(env.DB), model(pairs).client, NOW);

        expect(outcome).toMatchObject({
            clustersAdded: 0,
            itemsGrouped: 0,
            groupingStopped: 'an answer that starts 13 groups at once',
        });
        await expect(clusters()).resolves.toStrictEqual({});

        // As many are likely when there is as much to look at as a new user's first items.
        await items('ABCDEFGHIJKLMN');
        await expect(groupItems(orm(env.DB), model(pairs).client, NOW)).resolves.toMatchObject({
            clustersAdded: 13,
            groupingStopped: null,
        });
    });

    it('asks again only once there is something it has not asked about, or when it is told to', async () => {
        await items('ab');
        // An answer that could not be used leaves them to be asked about.
        await groupItems(orm(env.DB), model(['ab'], 'max_tokens').client, NOW);
        await expect(isGroupingDue(orm(env.DB), NOW, false)).resolves.toBe(true);
        await groupItems(orm(env.DB), model([]).client, NOW);
        const { create, client } = model(['ab']);

        await expect(groupItems(orm(env.DB), client, NOW)).resolves.toStrictEqual(NOT_GROUPED);
        await expect(isGroupingDue(orm(env.DB), NOW, false)).resolves.toBe(false);
        expect(create).not.toHaveBeenCalled();

        // One that did not make the cut is nothing to group.
        await items('c', 10);
        await expect(groupItems(orm(env.DB), client, NOW)).resolves.toStrictEqual(NOT_GROUPED);

        await expect(groupItems(orm(env.DB), client, NOW, true)).resolves.toMatchObject({ clustersAdded: 1 });
        await items('d');
        await expect(groupItems(orm(env.DB), client, NOW)).resolves.toMatchObject({ groupingAsked: 3 });
    });

    it('says why and stores nothing when the model stops early or the request fails', async () => {
        await items('ab');
        const failing = {
            messages: { create: vi.fn<() => Promise<never>>().mockRejectedValue(new Error('overloaded')) },
        };

        const cut = await groupItems(orm(env.DB), model(['ab'], 'max_tokens').client, NOW);
        const failed = await groupItems(orm(env.DB), failing as unknown as Pick<Anthropic, 'messages'>, NOW);

        expect(cut).toMatchObject({ groupingAsked: 2, groupingStopped: 'max_tokens', groupingInputTokens: 300 });
        expect(failed).toMatchObject({ groupingAsked: 2, groupingStopped: 'overloaded' });
        await expect(clusters()).resolves.toStrictEqual({});
    });
});
