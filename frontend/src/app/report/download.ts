import { jsPDF } from 'jspdf';
import type { ClientReport } from './client-report';

async function font(name: string) {
  const response = await fetch(new URL('fonts/' + name + '.ttf', document.baseURI));
  if (!response.ok) throw Error('Missing report typeface');
  const bytes = new Uint8Array(await response.arrayBuffer());
  let raw = '';
  for (let i = 0; i < bytes.length; i += 16384)
    raw += String.fromCharCode(...bytes.subarray(i, i + 16384));
  return btoa(raw);
}

export async function download(r: ClientReport) {
  const pdf = new jsPDF({ unit: 'pt', format: 'a4', compress: true, putOnlyUsedFonts: true });
  const fonts = await Promise.all([font('Lato-Regular'), font('Lato-Bold')]);
  fonts.forEach((data, i) => {
    const file = 'Lato' + i + '.ttf';
    pdf.addFileToVFS(file, data);
    pdf.addFont(file, 'Lato', i ? 'bold' : 'normal');
  });
  pdf.setProperties({ title: r.name + ' — ' + r.title });
  const ink = '#153339',
    grey = '#495F65',
    green = '#006D65',
    clay = '#AE4A2A',
    pale = '#E7F3EE',
    rule = '#CFDCD9';
  const { labels: l } = r;
  const style = (size: number, bold = false) =>
    pdf.setFont('Lato', bold ? 'bold' : 'normal').setFontSize(size);
  function text(
    s: string,
    x: number,
    y: number,
    size = 10,
    color = ink,
    bold = false,
    width = 515,
    align: 'left' | 'center' | 'right' = 'left',
  ) {
    style(size, bold);
    const minimum = size >= 18 ? 14 : 8;
    while (size > minimum && pdf.getTextWidth(s) > width) style((size -= 0.5), bold);
    if (pdf.getTextWidth(s) > width) {
      const chars = Array.from(s).slice(0, 200);
      while (chars.length && pdf.getTextWidth(chars.join('') + '…') > width) chars.pop();
      s = chars.join('') + '…';
    }
    pdf.setTextColor(color).text(s, x, y, { align });
  }
  function line(x: number, y: number, x2: number, y2: number, color = rule, w = 0.6) {
    pdf.setDrawColor(color).setLineWidth(w).line(x, y, x2, y2);
  }
  function rect(x: number, y: number, w: number, h: number, c: string) {
    pdf.setFillColor(c).rect(x, y, w, h, 'F');
  }
  // Header and a small outline of the actual floor plan.
  [7, 14, 22, 12, 17, 7].forEach((h, i) => rect(40 + 4 * i, 39 - h / 2, 2, h, green));
  text(r.title, 71, 43, 12, ink, true);
  text(r.date, 555, 43, 10, grey, false, 150, 'right');
  line(40, 57, 555, 57);
  text(r.type.toUpperCase(), 40, 78, 9, green, true);
  text(r.name, 40, 107, 24, ink, true, 395);
  text(r.dimensions, 40, 127, 10, grey, false, 395);
  const pts = r.outline[0],
    xs = pts.map((p) => p.x),
    zs = pts.map((p) => p.z);
  const x0 = Math.min(...xs),
    z0 = Math.min(...zs),
    w = Math.max(...xs) - x0,
    h = Math.max(...zs) - z0;
  const scale = Math.min(92 / w, 57 / h);
  const px = (x: number) => 505 + (x - x0 - w / 2) * scale;
  const py = (z: number) => 101 + (z - z0 - h / 2) * scale;
  for (const loop of r.outline)
    loop.forEach((a, i) => {
      const b = loop[(i + 1) % loop.length];
      line(px(a.x), py(a.z), px(b.x), py(b.z), green, 1.8);
    });
  for (const loop of r.furniture)
    loop.forEach((a, i) => {
      const b = loop[(i + 1) % loop.length];
      line(px(a.x), py(a.z), px(b.x), py(b.z), grey, 0.7);
    });
  for (const { start: a, end: b, kind } of r.openings) {
    line(px(a.x), py(a.z), px(b.x), py(b.z), '#FFFFFF', 3);
    if (kind === 'window') line(px(a.x), py(a.z), px(b.x), py(b.z), '#429898', 0.6);
  }
  rect(40, 148, 515, 145, pale);
  text(l.scope.toUpperCase(), 56, 168, 9, green, true);
  text(r.headline, 56, 192, 18, ink, true, 483);
  text(r.summary, 56, 210, 11, ink, false, 483);
  const stats = [
    [l.current, r.current],
    ...(r.proposal ? [[l.proposal, r.proposal]] : []),
    [l.goal, r.goal],
  ];
  stats.forEach(([label, value], i) => {
    const x = 56 + i * 164;
    text(label, x, 233, 10, grey, true);
    text(value, x, 257, 19, i === 0 ? clay : green, true, 154);
  });
  text(l.mid, 56, 280, 9.5, grey);
  text(l.chart, 40, 324, 15, ink, true);
  const col = (i: number) => 160 + i * 71;
  const ceiling =
    Math.ceil(Math.max(...r.bands.flatMap((b) => [b.current, b.proposal ?? 0, b.max])) * 2.08) / 2;
  const y = (n: number) => 442 - (n * 96) / ceiling;
  // Each shaded strip spans that octave's own target tolerance.
  r.bands.forEach((b, i) => {
    const x = col(i);
    rect(x - 33, y(b.max), 66, y(b.min) - y(b.max), '#D6E6E0');
    if (i) {
      const prev = r.bands[i - 1];
      line(col(i - 1), y(prev.current), x, y(b.current), clay, 1.6);
      if (b.proposal != null && prev.proposal != null)
        line(col(i - 1), y(prev.proposal), x, y(b.proposal), green, 1.8);
    }
    pdf.setFillColor(clay).circle(x, y(b.current), 3, 'F');
    if (b.proposal != null) rect(x - 3, y(b.proposal) - 3, 6, 6, green);
    text(String(b.hz), x, 460, 10, grey, true, 64, 'center');
    text(r.seconds(b.current), x, 480, 10, clay, true, 65, 'center');
    if (b.proposal != null) text(r.seconds(b.proposal), x, 498, 10, green, true, 65, 'center');
    text(b.label, x, 516, 9, grey, false, 68, 'center');
  });
  for (const n of [0, 1, 2]) {
    const v = (ceiling * n) / 2;
    text(r.seconds(v), 114, y(v) + 3, 9, grey, false, 70, 'right');
  }
  line(127, 442, 548, 442);
  text(l.frequency, 40, 460, 10, grey, true);
  line(40, 466, 555, 466);
  pdf.setFillColor(clay).circle(44, 477, 3, 'F');
  text(l.current, 54, 480, 10, clay, true, 70);
  if (r.proposal) {
    rect(41, 492, 6, 6, green);
    text(l.proposal, 54, 498, 10, green, true, 70);
  }
  rect(40, 509, 9, 8, '#D6E6E0');
  text(l.goal, 54, 516, 10, grey, true, 70);
  line(40, 528, 555, 528);
  text(l.action, 40, 551, 14, ink, true);
  // Fit all caution text, including both sets of warnings, into the remaining page.
  const paragraphs = [
    [r.instructions[0], r.instructions.slice(1).join(' ')].filter(Boolean).join('\n'),
    r.basis,
    ...r.notes,
  ];
  let size = 11;
  const wrap = () => paragraphs.map((p) => style(size).splitTextToSize(p, 515) as string[]);
  let rows = wrap();
  const height = () => rows.reduce((n, row) => n + row.length * size * 1.28 + 3, 0);
  while (height() > 188 && size > 8) {
    size -= 0.25;
    rows = wrap();
  }
  // A room with many simultaneous warnings can use the space between paragraphs.
  if (height() > 188) {
    rows = [rows[0], style(size).splitTextToSize(paragraphs.slice(1).join(' '), 515)];
  }
  if (height() > 188) throw Error('Report needs more than one page');
  let cursor = 570;
  rows.forEach((row, i) => {
    if (i === 1) {
      cursor += 15;
      text(l.limits, 40, cursor, 13, ink, true);
      cursor += 18;
    }
    for (const s of row) {
      text(s, 40, cursor, size, i === 0 ? green : grey);
      cursor += size * 1.28;
    }
    cursor += 3;
  });
  line(40, 788, 555, 788);
  text(l.disclaimer, 40, 806, 10, ink, true);
  pdf.save((r.name.replace(/[^\p{L}\p{N}]+/gu, '-').slice(0, 70) || 'room') + '-acoustics.pdf');
}
