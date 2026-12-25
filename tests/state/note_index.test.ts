import { describe, it, expect, beforeEach, vi } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const readState = vi.hoisted(() => ({ active: false, paths: [] as string[] }));
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return {
    ...actual,
    readFileSync: (...args: Parameters<typeof import('node:fs').readFileSync>) => {
      if (readState.active) readState.paths.push(String(args[0]));
      return actual.readFileSync(...args);
    },
  };
});

import { listIntegratedNotes, listNotes, nextNoteNumber } from '../../src/state/note_index.js';

const noteBody = (zone: string) =>
  `---\nzone: ${zone}\ntags: []\npin: false\nscore: 0\ndwell: 0\n---\n# note`;

describe('note_index', () => {
  let proj: string;
  beforeEach(() => {
    readState.active = false;
    readState.paths = [];
    proj = mkdtempSync(join(tmpdir(), 'r-idx-'));
    mkdirSync(join(proj, 'notes/active'), { recursive: true });
    mkdirSync(join(proj, 'notes/history'), { recursive: true });
    mkdirSync(join(proj, 'notes/pending'), { recursive: true });
    writeFileSync(join(proj, 'notes/00_research_landscape.md'), '# landscape');
    writeFileSync(join(proj, 'notes/active/07_foo.md'), '---\nzone: active\npin: false\nscore: 0\ndwell: 0\n---\n# foo');
    writeFileSync(join(proj, 'notes/history/01_baz.md'), '---\nzone: history\npin: true\nscore: 0\ndwell: 5\n---\n# baz');
    writeFileSync(join(proj, 'notes/pending/09_pending.md'), '---\nzone: pending\ntags: []\npin: false\nscore: 0\ndwell: 0\n---\n# pending');
    writeFileSync(join(proj, 'notes/03_legacy.md'), '# legacy no fm');
  });

  it('enumerates all readable notes, excluding 00_', () => {
    const got = listNotes(proj).sort((a, b) => a.num - b.num);
    expect(got.map((n) => [n.num, n.zone, n.relPath])).toEqual([
      [1, 'history', 'notes/history/01_baz.md'],
      [3, 'active', 'notes/03_legacy.md'],
      [7, 'active', 'notes/active/07_foo.md'],
      [9, 'pending', 'notes/pending/09_pending.md'],
    ]);
    expect(got.find((n) => n.num === 1)!.fm.pin).toBe(true);
  });

  it('can enumerate only integrated notes for synthesis/rebalance', () => {
    const got = listIntegratedNotes(proj).sort((a, b) => a.num - b.num);
    expect(got.map((n) => [n.num, n.zone, n.relPath])).toEqual([
      [1, 'history', 'notes/history/01_baz.md'],
      [7, 'active', 'notes/active/07_foo.md'],
    ]);
  });

  it('nextNoteNumber is max+1', () => {
    expect(nextNoteNumber(proj)).toBe(10);
  });

  it('matches max from listNotes on mixed layout and each source can determine the result', () => {
    const maxFromListNotes = listNotes(proj).reduce((m, n) => Math.max(m, n.num), 0);
    expect(nextNoteNumber(proj)).toBe(maxFromListNotes + 1);

    const locations: Array<{ relPath: string | null; zone: string }> = [
      { relPath: 'notes/active', zone: 'active' },
      { relPath: 'notes/buffer', zone: 'buffer' },
      { relPath: 'notes/history', zone: 'history' },
      { relPath: 'notes/pending', zone: 'pending' },
      { relPath: null, zone: 'active' },
    ];

    for (const [i, loc] of locations.entries()) {
      const root = mkdtempSync(join(tmpdir(), `r-idx-${loc.zone}-`));
      mkdirSync(join(root, 'notes'), { recursive: true });
      const num = 40 + i;
      if (loc.relPath) {
        mkdirSync(join(root, loc.relPath), { recursive: true });
        writeFileSync(join(root, loc.relPath, `${String(num).padStart(2, '0')}_note.md`), noteBody(loc.zone));
      } else {
        writeFileSync(join(root, 'notes', `${String(num).padStart(2, '0')}_note.md`), noteBody(loc.zone));
      }
      expect(listNotes(root).reduce((m, n) => Math.max(m, n.num), 0)).toBe(num);
      expect(nextNoteNumber(root)).toBe(num + 1);
    }
  });

  it('does not read note file contents when computing the next number', () => {
    const expected = listNotes(proj).reduce((m, n) => Math.max(m, n.num), 0) + 1;
    readState.paths = [];
    readState.active = true;
    let actual: number;
    try {
      actual = nextNoteNumber(proj);
    } finally {
      readState.active = false;
    }
    expect(actual).toBe(expected);
    expect(readState.paths.filter((p) => p.includes('notes'))).toEqual([]);
    expect(readState.paths).toEqual([]);
  });

  it('enumerates leftover unquoted paper: Title: … notes without throwing (#166)', () => {
    writeFileSync(
      join(proj, 'notes/14_autodata.md'),
      '---\n' +
        'paper: Autodata: an automatic data scientist to create high-quality data\n' +
        'year: 2026\n' +
        '---\n' +
        '# Autodata\n',
    );
    mkdirSync(join(proj, 'notes/active'), { recursive: true });
    writeFileSync(
      join(proj, 'notes/active/14_autodata.md'),
      '---\nzone: active\ntags: []\npin: false\nscore: 0\ndwell: 0\n---\n# Autodata\n',
    );
    expect(() => listNotes(proj)).not.toThrow();
    expect(nextNoteNumber(proj)).toBe(15);
    const leftover = listNotes(proj).find((n) => n.relPath === 'notes/14_autodata.md');
    expect(leftover).toBeDefined();
    expect(leftover!.fm).toMatchObject({ zone: 'active', pin: false });
  });

  it('nextNoteNumber is 1 on an empty/missing notes dir', () => {
    const empty = mkdtempSync(join(tmpdir(), 'r-idx-empty-'));
    expect(nextNoteNumber(empty)).toBe(1);

    mkdirSync(join(empty, 'notes'));
    expect(nextNoteNumber(empty)).toBe(1);

    mkdirSync(join(empty, 'notes/active'), { recursive: true });
    writeFileSync(join(empty, 'notes/00_landscape.md'), '# ignore');
    writeFileSync(join(empty, 'notes/active/00_zero.md'), '# ignore');
    writeFileSync(join(empty, 'notes/active/not-a-note.md'), '# ignore');
    writeFileSync(join(empty, 'notes/active/12_missing_suffix.txt'), '# ignore');
    expect(nextNoteNumber(empty)).toBe(1);
  });

  it('nextNoteNumber reads valid prefixes from legacy flat notes only', () => {
    const flat = mkdtempSync(join(tmpdir(), 'r-idx-flat-'));
    mkdirSync(join(flat, 'notes'));
    writeFileSync(join(flat, 'notes/00_landscape.md'), '# ignore');
    writeFileSync(join(flat, 'notes/05_legacy.md'), '# legacy');
    expect(nextNoteNumber(flat)).toBe(6);
  });
});
