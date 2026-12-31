// 核心自测：合成文件端到端覆盖合并/拆分/图片转PDF/ZIP/报错。
// 运行：node tests/core.test.mjs   （加密 PDF 夹具需要 pypdf，见 README 开发说明）
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.dirname(fileURLToPath(import.meta.url)) + '/..';
const PDFLib = require(path.join(root, 'assets/pdf-lib.min.js'));
const core = require(path.join(root, 'core.js'));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'linkgo-pdf-test-'));
let passed = 0, failed = 0;
function ok(cond, label) {
  if (cond) { passed++; console.log('  ✓ ' + label); }
  else { failed++; console.log('  ✗ ' + label); }
}
async function expectErr(fn, needle, label) {
  try { await fn(); ok(false, label + '（应报错却成功了）'); }
  catch (e) { ok(String(e.message).includes(needle), label + '（报错：' + e.message + '）'); }
}

async function makePdf(pages) {
  const doc = await PDFLib.PDFDocument.create();
  const font = await doc.embedFont(PDFLib.StandardFonts.Helvetica);
  for (const p of pages) {
    const page = doc.addPage([p.w, p.h]);
    page.drawRectangle({ x: 0, y: 0, width: p.w, height: p.h, color: PDFLib.rgb(p.r, p.g, p.b) });
    page.drawText(p.text, { x: 20, y: p.h - 40, size: 24, font, color: PDFLib.rgb(1, 1, 1) });
  }
  return doc.save();
}

// 合成图片（Pillow）：横图 JPG 800x400 红、竖图 PNG 400x800 蓝，中文文件名
execFileSync('python3', ['-c', `
from PIL import Image
import sys
d = sys.argv[1]
Image.new('RGB', (800, 400), (200, 30, 30)).save(d + '/横图 照片.jpg', quality=92)
Image.new('RGB', (400, 800), (30, 30, 200)).save(d + '/竖图.png')
`, tmp]);

const pdfA = await makePdf([
  { w: 300, h: 400, r: 0.8, g: 0.1, b: 0.1, text: 'A1' },
  { w: 310, h: 410, r: 0.1, g: 0.8, b: 0.1, text: 'A2' },
]);
const pdfB = await makePdf([{ w: 500, h: 600, r: 0.1, g: 0.1, b: 0.8, text: 'B1' }]);
fs.writeFileSync(path.join(tmp, '甲 文件.pdf'), pdfA);
fs.writeFileSync(path.join(tmp, '乙.pdf'), pdfB);

// 加密 PDF（pypdf，密码 test1234）
execFileSync('python3', ['-c', `
import sys
sys.path.insert(0, '/tmp/pypylibs')
from pypdf import PdfReader, PdfWriter
r = PdfReader(sys.argv[1]); w = PdfWriter()
for p in r.pages: w.add_page(p)
w.encrypt('test1234')
with open(sys.argv[2], 'wb') as f: w.write(f)
`, path.join(tmp, '甲 文件.pdf'), path.join(tmp, '加密.pdf')]);

const encBytes = new Uint8Array(fs.readFileSync(path.join(tmp, '加密.pdf')));
const jpgBytes = new Uint8Array(fs.readFileSync(path.join(tmp, '横图 照片.jpg')));
const pngBytes = new Uint8Array(fs.readFileSync(path.join(tmp, '竖图.png')));

console.log('合并：');
{
  // 故意把乙排前面，验证顺序跟着选择走
  const merged = await core.mergePdfs(PDFLib, [
    { name: '乙.pdf', bytes: pdfB },
    { name: '甲 文件.pdf', bytes: pdfA },
  ]);
  const doc = await PDFLib.PDFDocument.load(merged);
  const sizes = doc.getPages().map(p => [Math.round(p.getWidth()), Math.round(p.getHeight())]);
  ok(doc.getPageCount() === 3, '合并总页数=3');
  ok(JSON.stringify(sizes) === JSON.stringify([[500, 600], [300, 400], [310, 410]]),
    '合并顺序正确（乙,甲1,甲2）：' + JSON.stringify(sizes));
  fs.writeFileSync(path.join(tmp, '合并结果.pdf'), merged);
}

console.log('拆分：');
{
  const each = await core.splitPdf(PDFLib, { name: '甲 文件.pdf', bytes: pdfA }, 'each');
  ok(each.length === 2, '每页一个：拆出 2 个');
  ok(each[0].name === '甲 文件-第1页.pdf' && each[1].name === '甲 文件-第2页.pdf',
    '拆分中文文件名：' + each.map(f => f.name).join(' / '));
  for (const f of each) {
    const d = await PDFLib.PDFDocument.load(f.bytes);
    ok(d.getPageCount() === 1, f.name + ' 只有 1 页');
  }
  const three = await core.mergePdfs(PDFLib, [
    { name: '甲.pdf', bytes: pdfA }, { name: '乙.pdf', bytes: pdfB }]);
  const range = await core.splitPdf(PDFLib, { name: '三页.pdf', bytes: three }, 'range', '2-3,1');
  const rd = await PDFLib.PDFDocument.load(range[0].bytes);
  const rs = rd.getPages().map(p => Math.round(p.getWidth()));
  ok(rd.getPageCount() === 3 && JSON.stringify(rs) === JSON.stringify([310, 500, 300]),
    '范围提取 2-3,1 顺序正确：' + JSON.stringify(rs));
  await expectErr(() => core.splitPdf(PDFLib, { name: '三页.pdf', bytes: three }, 'range', '1-9'),
    '一共只有 3 页', '页码超范围报错');
  await expectErr(() => core.splitPdf(PDFLib, { name: '三页.pdf', bytes: three }, 'range', 'abc'),
    '页码写法不对', '页码乱写报错');
}

console.log('图片转 PDF：');
{
  const a4 = await core.imagesToPdf(PDFLib, [
    { name: '横图 照片.jpg', bytes: jpgBytes },
    { name: '竖图.png', bytes: pngBytes },
  ], 'a4');
  const d = await PDFLib.PDFDocument.load(a4);
  const [p1, p2] = d.getPages();
  ok(d.getPageCount() === 2, 'A4 适配：2 页');
  ok(Math.abs(p1.getWidth() - core.A4_H) < 1 && Math.abs(p1.getHeight() - core.A4_W) < 1,
    '横图页是横版 A4');
  ok(Math.abs(p2.getWidth() - core.A4_W) < 1 && Math.abs(p2.getHeight() - core.A4_H) < 1,
    '竖图页是竖版 A4');
  fs.writeFileSync(path.join(tmp, '图片转A4.pdf'), a4);

  const orig = await core.imagesToPdf(PDFLib, [
    { name: '横图 照片.jpg', bytes: jpgBytes }], 'original');
  const od = await PDFLib.PDFDocument.load(orig);
  const op = od.getPages()[0];
  ok(Math.abs(op.getWidth() / op.getHeight() - 2) < 0.01,
    '原图尺寸保持 2:1 比例：' + op.getWidth() + 'x' + op.getHeight());

  await expectErr(() => core.imagesToPdf(PDFLib, [
    { name: '动图.gif', bytes: new Uint8Array([0x47, 0x49, 0x46, 0x38]) }], 'a4'),
    '不是 JPG 或 PNG', 'GIF 报错');
}

console.log('ZIP 打包：');
{
  const zip = core.makeZip([
    { name: '第1页.png', bytes: pngBytes },
    { name: '说明.txt', bytes: new TextEncoder().encode('你好，链行') },
  ]);
  const zp = path.join(tmp, '打包.zip');
  fs.writeFileSync(zp, zip);
  const out = execFileSync('python3', ['-c', `
import zipfile, sys
z = zipfile.ZipFile(sys.argv[1])
print(z.namelist())
print(z.testzip())
print(z.read('说明.txt').decode())
`, zp]).toString();
  ok(out.includes('第1页.png') && out.includes('None') && out.includes('你好，链行'),
    'ZIP 中文名+内容校验通过');
}

console.log('报错路径：');
{
  await expectErr(() => core.mergePdfs(PDFLib, [
    { name: '加密.pdf', bytes: encBytes }, { name: '乙.pdf', bytes: pdfB }]),
    '加密', '加密 PDF 合并报错');
  const corrupt = new TextEncoder().encode('%PDF-1.4 这是一堆损坏的内容，根本不是真正的 PDF 结构 1234567890');
  await expectErr(() => core.splitPdf(PDFLib, { name: '损坏.pdf', bytes: corrupt }, 'each'),
    '损坏', '损坏 PDF 拆分报错');
  const notPdf = new TextEncoder().encode('hello world, plain text');
  await expectErr(() => core.mergePdfs(PDFLib, [
    { name: '说明.txt', bytes: notPdf }, { name: '乙.pdf', bytes: pdfB }]),
    '不是 PDF', '非 PDF 文件报错');
}

console.log(`\n结果：${passed} 过，${failed} 失败。夹具目录：${tmp}`);
process.exit(failed ? 1 : 0);
