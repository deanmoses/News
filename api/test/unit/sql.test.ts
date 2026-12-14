import { describe, expect, it } from 'vitest';
import { insert, literal } from '../../src/seed/sql';

describe(literal, () => {
    it.each([
        { value: null, sql: 'NULL' },
        { value: true, sql: '1' },
        { value: false, sql: '0' },
        { value: 42, sql: '42' },
        { value: 'plain', sql: "'plain'" },
        { value: "the reader's", sql: "'the reader''s'" },
        { value: "'; DROP TABLE item; --", sql: "'''; DROP TABLE item; --'" },
        { value: { raw: '(SELECT 1)' }, sql: '(SELECT 1)' },
    ])('writes $value as $sql', ({ value, sql }) => {
        expect(literal(value)).toBe(sql);
    });

    it('refuses a number SQL cannot hold', () => {
        expect(() => literal(NaN)).toThrow(TypeError);
    });
});

describe(insert, () => {
    it('lists the columns and values in the row order', () => {
        expect(insert('story', { label: 'A launch', id: 7 })).toBe(
            "INSERT INTO story (label, id) VALUES ('A launch', 7)",
        );
    });

    it('puts the ending after the values', () => {
        expect(insert('story', { id: 7 }, 'ON CONFLICT DO NOTHING')).toBe(
            'INSERT INTO story (id) VALUES (7) ON CONFLICT DO NOTHING',
        );
    });
});
