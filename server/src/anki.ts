import path from 'node:path';
import { writeVaultFile } from './vault.js';

export interface FlashcardItem {
  front: string;
  back: string;
  tag?: string;
}

/**
 * Exports flashcards to an Anki-ready TSV (.txt/.csv) AND structured Markdown deck inside StudyVault/02-Flashcards/.
 * Anki Desktop & AnkiDroid import UTF-8 tab-separated decks with HTML/LaTeX in 1 tap (zero heavy native deps).
 */
export function exportFlashcardsToVault(
  title: string,
  cards: FlashcardItem[]
): { mdPath: string; ankiTsvPath: string; count: number } {
  const safeName = title
    .replace(/[\\/:*?"<>|]+/g, '_')
    .replace(/\s+/g, '_')
    .slice(0, 48) || 'flashcards';
  const stamp = new Date().toISOString().slice(0, 10);

  // 1. Anki importable UTF-8 TSV with headers (#separator:tab, #html:true)
  const tsvLines = [
    '#separator:tab',
    '#html:true',
    '#tags column:3',
  ];
  for (const c of cards) {
    const cleanField = (s: string) =>
      s
        .replace(/\t/g, ' ')
        .replace(/\r?\n/g, '<br>')
        .trim();
    const tag = (c.tag || safeName).replace(/\s+/g, '_');
    tsvLines.push(`${cleanField(c.front)}\t${cleanField(c.back)}\t${tag}`);
  }
  const ankiRel = path.posix.join('02-Flashcards', `${safeName}_${stamp}_anki.txt`);
  writeVaultFile(ankiRel, tsvLines.join('\n'), { allowOverwrite: true });

  // 2. Obsidian-friendly Markdown notes copy
  const mdLines = [
    `---`,
    `title: ${title}`,
    `created: ${stamp}`,
    `tags: [flashcards]`,
    `---`,
    ``,
    `# ${title}`,
    ``,
    ...cards.flatMap((c, idx) => [
      `## ${idx + 1}. ${c.front}`,
      ``,
      c.back,
      ``,
    ]),
  ];
  const mdRel = path.posix.join('02-Flashcards', `${safeName}_${stamp}.md`);
  writeVaultFile(mdRel, mdLines.join('\n'), { allowOverwrite: true });

  return { mdPath: mdRel, ankiTsvPath: ankiRel, count: cards.length };
}
