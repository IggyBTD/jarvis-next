// A one-page scan for tests: lines of text drawn as a picture, put into the smallest PDF there is.
export async function scanPdf(createCanvas, lines) {
  const w = 1240, h = 620, canvas = createCanvas(w, h), g = canvas.getContext('2d');
  g.fillStyle = 'white'; g.fillRect(0, 0, w, h); g.fillStyle = '#111'; g.font = '40px serif';
  lines.forEach((t, i) => g.fillText(t, 70, 110 + i * 80));
  const jpg = await canvas.encode('jpeg'), draw = 'q 595 0 0 297 0 400 cm /Im Do Q';
  const parts = ['%PDF-1.5\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Count 1/Kids[3 0 R]>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</XObject<</Im 4 0 R>>>>/Contents 5 0 R>>endobj\n',
    `4 0 obj<</Type/XObject/Subtype/Image/Width ${w}/Height ${h}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${jpg.length}>>stream\n`, jpg,
    `\nendstream endobj\n5 0 obj<</Length ${draw.length}>>stream\n${draw}\nendstream endobj\ntrailer<</Root 1 0 R>>\n%%EOF`];
  return Buffer.concat(parts.map((p) => Buffer.from(p)));
}
