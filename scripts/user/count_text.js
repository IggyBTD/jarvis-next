// Words, characters, sentences and lines of a short text, and how often a letter, a word or a phrase is in it. Pure: no imports, no files.
const arg = (k) => process.env[`JARVIS_ARG_${k.toUpperCase()}`];
const plain = (s) => s.normalize('NFC').toLowerCase();

function main() {
  const text = arg('text');
  if (!text?.trim()) throw new Error('text is needed');
  // a word is what stands between spaces and holds a letter or a digit, as word processors count: "well-known" and "don't" are one, a lone dash none
  const words = text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w));
  const chars = [...new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(text.normalize('NFC'))].map((s) => s.segment);
  const out = {
    words: words.length, characters: chars.length, characters_without_spaces: chars.filter((c) => !/^\s+$/.test(c)).length,
    sentences: [...new Intl.Segmenter('en', { granularity: 'sentence' }).segment(text)].filter((s) => /[\p{L}\p{N}]/u.test(s.segment)).length, lines: text.trim().split(/\r?\n/).length,
  };
  const find = arg('find');
  if (find) {
    const [t, f] = [plain(text), plain(find)];
    out.find = find; out.times = t.split(f).length - 1; // capitals do not matter; matches do not overlap
    const letters = f.replace(/[^\p{L}\p{N}]/gu, '');
    if (letters.length > 1) out.times_as_whole_word = [...t.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${f.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'gu'))].length;
  }
  return out;
}

try { console.log(JSON.stringify(main())); } catch (e) { console.log(JSON.stringify({ error: e.message })); process.exitCode = 1; }
