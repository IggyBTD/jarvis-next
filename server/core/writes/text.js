// The text of a file that is about to be added to. It goes back whole, so it has to be UTF-8 byte for byte: a Windows-1252 CSV or a UTF-16
// file written back as read would lose its letters.
export function utf8(bytes) {
  const text = bytes.toString('utf8');
  if (bytes.includes(0) || !Buffer.from(text).equals(bytes)) throw new Error('This file is not UTF-8 text (an Excel CSV often is not), so adding to it would damage it. Nothing was changed.');
  return text;
}
