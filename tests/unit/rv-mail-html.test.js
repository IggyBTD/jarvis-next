// From the review of 2026-12-29 (docs/decisions.md, RV).
// A mail anyone can send must not hold the server: its HTML is turned into text in one pass, and reads as it did before.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stripHtml, cleanBody } from '../../server/core/google-tools.js';

// the version before the review, kept here to compare: right on normal mail, quadratic on a crafted one
const old = (h) => h.replace(/<(style|script)[\s\S]*?<\/\1>/gi, ' ').replace(/<br\s*\/?>|<\/p>|<\/div>/gi, '\n').replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
  .replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n\n').trim();

const MAILS = [
  '<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN"><html xmlns="http://www.w3.org/1999/xhtml"><head><meta charset="utf-8"><style type="text/css">\n  body { margin: 0 } a[href] > span { color: red }\n</style><title>Weekly offers</title></head><body><!--[if mso]><table><tr><td><![endif]--><table width="600" cellpadding="0"><tr><td style="font-family:Arial"><h1>Hello&nbsp;Ana</h1><p>Your order <b>#1234</b> has shipped &amp; arrives Tuesday.</p><p><a href="https://x.example/t?a=1&amp;b=2">Track it</a></p></td></tr></table></body></html>',
  '<div dir="ltr">Hi,<div><br></div><div>Can we move the meeting to 3 &lt; 4? "Sure" he said.</div><br/><br /><BR\n/>Thanks<div class="gmail_quote">On Mon, 3 Nov 2026, Prof &lt;p@uni.edu&gt; wrote:<br><blockquote>old text</blockquote></div></div>',
  '<HTML><HEAD><STYLE>p{}</STYLE><SCRIPT language="x">if (a < b) alert("</p>");</SCRIPT></HEAD><BODY><P>Upper case</P><DIV>tags</DIV></BODY></HTML>',
  '<html><body><o:p></o:p><span lang=ES>Factura   adjunta.\t\tTotal: 45&#39;00 &quot;EUR&quot;</span>\r\n\r\n\r\n<hr><img src="x.gif" alt="a > b"></body></html>',
  'plain words with a < b and an empty <> pair, then <b>bold</b> and an unfinished <span',
  '<style>a{}</style><p>one</p><style>never closed <p>two</p><script src=x></script><p>three</p>',
  '<stylesheet>x</style>y<script></style>z</script>w<style><script></script></style>v',
];

test('stripHtml gives the same text as before on normal and broken mail', () => {
  for (const m of MAILS) assert.equal(stripHtml(m), old(m), m.slice(0, 60));
  // and on many random mixes of the pieces that matter
  const bits = ['<', '>', '<>', '<p>', '</p>', '<br/>', '<br ', '</div>', '<style>', '</style>', '<STYLE ', '</Style>', '<script', '</script>', 'a', ' ', '\n', '&amp;', '&lt;', '/', '"'];
  let seed = 7;
  const next = (n) => (seed = (seed * 48271) % 2147483647) % n;
  for (let i = 0; i < 3000; i++) {
    const m = Array.from({ length: next(25) }, () => bits[next(bits.length)]).join('');
    assert.equal(stripHtml(m), old(m), JSON.stringify(m));
  }
});

test('a crafted mail is read in well under a second', () => {
  for (const evil of ['<'.repeat(400_000), '<style '.repeat(60_000), '<script>'.repeat(60_000), `<style></script>`.repeat(30_000), '<br '.repeat(100_000), ' \n'.repeat(200_000)]) {
    const t = performance.now();
    cleanBody(stripHtml(evil));
    assert.ok(performance.now() - t < 1000, `${evil.slice(0, 16)} took ${Math.round(performance.now() - t)} ms`);
  }
});
