// 生成一份测试用的"课本"PDF：单栏练习页 + 双栏练习页（含图、跨页、小问、共享材料）
import { writeFileSync } from 'node:fs';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

const doc = await PDFDocument.create();
const f = await doc.embedFont(StandardFonts.TimesRoman);
const b = await doc.embedFont(StandardFonts.TimesRomanBold);
const H = 792;
const t = (p, s, x, y, size = 11, font = f) => p.drawText(s, { x, y: H - y, size, font });

// 第 1 页：单栏
let p = doc.addPage([612, H]);
t(p, 'Chapter 2  Linear Relations', 72, 40, 9);
t(p, '2.3 Exercises', 72, 80, 18, b);
const qs = [
  ['1.', ['Solve for x: 3x + 2 = 11.']],
  ['2.', ['Simplify the expression 4(x - 2) + 3x and state the', 'coefficient of x.']],
  ['3.', ['The graph below shows the distance travelled by a cyclist.', 'Find the speed of the cyclist in km/h.']],
];
let y = 120;
for (const [n, lines] of qs) {
  t(p, n, 72, y, 11, b);
  lines.forEach((l, i) => t(p, l, 92, y + i * 15));
  y += lines.length * 15 + 14;
}
// 图
p.drawRectangle({ x: 110, y: H - (y + 150), width: 220, height: 140, borderColor: rgb(0, 0, 0), borderWidth: 1 });
p.drawLine({ start: { x: 110, y: H - (y + 150) }, end: { x: 330, y: H - (y + 10) }, thickness: 2, color: rgb(0.1, 0.3, 0.8) });
t(p, 'Figure 2.1', 180, y + 168, 9);
y += 190;
t(p, '4.', 72, y, 11, b); t(p, 'Factor completely.', 92, y);
t(p, '(a) x^2 - 9', 100, y + 18); t(p, '(b) x^2 + 5x + 6', 100, y + 34); t(p, '(c) 2x^2 - 8', 100, y + 50);
y += 80;
t(p, 'Use the table below for questions 5-6.', 72, y);
p.drawRectangle({ x: 92, y: H - (y + 70), width: 200, height: 56, borderColor: rgb(0, 0, 0), borderWidth: 0.8 });
t(p, 'x    1    2    3    4', 100, y + 30); t(p, 'y    3    5    7    9', 100, y + 50);
y += 90;
t(p, '5.', 72, y, 11, b); t(p, 'Find the rate of change from the table.', 92, y);
t(p, '6.', 72, y + 30, 11, b); t(p, 'Write an equation for y in terms of x. The value 3.5 is not a', 92, y + 30);
t(p, 'question number.', 92, y + 45);
t(p, '7.', 72, y + 75, 11, b); t(p, 'Explain why the line in question 3 passes through the origin,', 92, y + 75);
for (let i = 0; i < 6; i++) t(p, 'and describe what the slope represents in this context. More text here.', 92, y + 90 + i * 15);
t(p, '47', 300, 760, 9);

// 第 2 页：第 7 题续 + 双栏
p = doc.addPage([612, H]);
t(p, 'Chapter 2  Linear Relations', 72, 40, 9);
t(p, 'continued text of question 7 on the next page.', 92, 80);
const col = (x, n0, y0) => {
  let yy = y0;
  for (let n = n0; n < n0 + 4; n++) {
    t(p, `${n}.`, x, yy, 11, b);
    const lines = 2 + (n % 3);
    for (let i = 0; i < lines; i++) t(p, 'Lorem ipsum dolor sit amet consect.', x + 16, yy + i * 15);
    yy += lines * 15 + 18;
  }
};
col(54, 8, 130);
col(320, 12, 130);
t(p, '48', 300, 760, 9);

writeFileSync(new URL('../samples/sample-textbook.pdf', import.meta.url), await doc.save());
console.log('ok');
