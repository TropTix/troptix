import { describe, expect, it } from 'vitest';
import { diffFields } from './organizer-activity';

describe('diffFields', () => {
  it('skips fields the write left out', () => {
    expect(diffFields({ isPrivate: true }, { isPrivate: undefined })).toEqual(
      {}
    );
  });

  it('treats a missing stored value and null as the same', () => {
    expect(diffFields({}, { accessCode: null })).toEqual({});
  });

  it('compares dates by instant', () => {
    const at = '2026-08-01T00:00:00.000Z';
    expect(
      diffFields({ startsAt: new Date(at) }, { startsAt: new Date(at) })
    ).toEqual({});
  });

  it('ignores key order inside a stored json value', () => {
    expect(
      diffFields(
        { flyerPalette: { accent: '#fff', base: '#000' } },
        { flyerPalette: { base: '#000', accent: '#fff' } }
      )
    ).toEqual({});
  });

  it('replaces long text with its length, and still sees the change', () => {
    const before = 'a'.repeat(300);
    const after = `${'a'.repeat(299)}b`;
    expect(diffFields({ description: before }, { description: after })).toEqual(
      {
        description: {
          from: '[text, 300 characters]',
          to: '[text, 300 characters]',
        },
      }
    );
  });

  it('reports a cleared value as null', () => {
    expect(diffFields({ imageUrl: 'a.png' }, { imageUrl: null })).toEqual({
      imageUrl: { from: 'a.png', to: null },
    });
  });
});
