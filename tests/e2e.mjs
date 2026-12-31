// 面板端到端自测（无头 Chromium + Linux 版服务，验证的就是打包进 exe 的同一套页面）。
// 运行：NODE_PATH=/tmp/pwtest/node_modules node tests/e2e.mjs
// 需要：playwright-core、Chromium、Pillow、pypdf（加密夹具）、先构建 /tmp/linkgo-pdf-linux
import { createRequire } from 'node:module';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright-core');
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const PDFLib = require(path.join(root, 'assets/pdf-lib.min.js'));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'linkgo-pdf-e2e-'));
let passed = 0, failed = 0;
function ok(cond, label) {
  if (cond) { passed++; console.log('  ✓ ' + label); }
  else { failed++; console.log('  ✗ ' + label); }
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
const pdfA = await makePdf([
  { w: 300, h: 400, r: 0.8, g: 0.1, b: 0.1, text: 'A1' },
  { w: 310, h: 410, r: 0.1, g: 0.8, b: 0.1, text: 'A2' }]);
const pdfB = await makePdf([{ w: 500, h: 600, r: 0.1, g: 0.1, b: 0.8, text: 'B1' }]);
fs.writeFileSync(path.join(tmp, '甲 文件.pdf'), pdfA);
fs.writeFileSync(path.join(tmp, '乙.pdf'), pdfB);
fs.writeFileSync(path.join(tmp, '损坏.pdf'), '%PDF-1.4 损坏内容不是真PDF结构 1234567890');
execFileSync('python3', ['-c', `
from PIL import Image
import sys
d = sys.argv[1]
Image.new('RGB', (800, 400), (200, 30, 30)).save(d + '/横图 照片.jpg', quality=92)
Image.new('RGB', (400, 800), (30, 30, 200)).save(d + '/竖图.png')
sys.path.insert(0, '/tmp/pypylibs')
from pypdf import PdfReader, PdfWriter
r = PdfReader(d + '/甲 文件.pdf'); w = PdfWriter()
for p in r.pages: w.add_page(p)
w.encrypt('test1234')
with open(d + '/加密.pdf', 'wb') as f: w.write(f)
`, tmp]);

const server = spawn('/tmp/linkgo-pdf-linux', ['--no-open', '--port', '18771'], { stdio: 'ignore' });
const exited = new Promise(res => server.on('exit', res));
try {
  for (let i = 0; i < 50; i++) {
    try { const r = await fetch('http://127.0.0.1:18771/api/ping'); if (r.ok) break; } catch {}
    await new Promise(r => setTimeout(r, 200));
  }
  const browser = await chromium.launch({
    executablePath: process.env.HOME + '/.cache/ms-playwright/chromium-1259/chrome-linux64/chrome',
    args: ['--no-sandbox'] });
  const page = await browser.newPage({ viewport: { width: 1000, height: 900 }, acceptDownloads: true });
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto('http://127.0.0.1:18771/');
  ok((await page.textContent('header')).includes('版本 0.1.0'), '面板显示版本号 0.1.0');
  ok((await page.textContent('#exitBtn')).trim() === '退出软件', '有「退出软件」按钮');
  await page.screenshot({ path: '/tmp/linkgo-pdf-panel.png' });

  async function downloadOnClick(selector) {
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.click(selector)]);
    const p = path.join(tmp, 'dl-' + dl.suggestedFilename());
    await dl.saveAs(p);
    return { name: dl.suggestedFilename(), path: p };
  }

  console.log('合并：');
  await page.setInputFiles('#file-merge', [path.join(tmp, '乙.pdf'), path.join(tmp, '甲 文件.pdf')]);
  const merged = await downloadOnClick('#go-merge');
  ok(merged.name === '合并后的PDF.pdf', '下载文件名：' + merged.name);
  const md = await PDFLib.PDFDocument.load(fs.readFileSync(merged.path));
  ok(md.getPageCount() === 3 && Math.round(md.getPages()[0].getWidth()) === 500,
    '合并结果 3 页且乙在前');
  ok((await page.textContent('#status-merge')).includes('合并好了'), '状态提示合并好了');
  fs.copyFileSync(merged.path, path.join(tmp, '三页.pdf'));

  console.log('拆分：');
  await page.click('button[data-tab="split"]');
  await page.setInputFiles('#file-split', path.join(tmp, '甲 文件.pdf'));
  await page.waitForFunction(() => document.querySelector('#status-split').textContent.includes('一共 2 页'));
  ok(true, '选文件后显示共 2 页');
  const zipDl = await downloadOnClick('#go-split');
  ok(zipDl.name.endsWith('-拆分结果.zip'), '每页拆分打包 ZIP：' + zipDl.name);
  const names = execFileSync('python3', ['-c',
    'import zipfile,sys; print(zipfile.ZipFile(sys.argv[1]).namelist())', zipDl.path]).toString();
  ok(names.includes('甲 文件-第1页.pdf') && names.includes('甲 文件-第2页.pdf'), 'ZIP 内中文名正确');
  await page.check('input[name="split-mode"][value="range"]');
  await page.fill('#split-range', '2');
  const rangeDl = await downloadOnClick('#go-split');
  const rd = await PDFLib.PDFDocument.load(fs.readFileSync(rangeDl.path));
  ok(rd.getPageCount() === 1 && Math.round(rd.getPages()[0].getWidth()) === 310,
    '范围提取第 2 页正确：' + rangeDl.name);

  console.log('图片转 PDF：');
  await page.click('button[data-tab="img2pdf"]');
  await page.setInputFiles('#file-img2pdf', [path.join(tmp, '横图 照片.jpg'), path.join(tmp, '竖图.png')]);
  const imgDl = await downloadOnClick('#go-img2pdf');
  const id = await PDFLib.PDFDocument.load(fs.readFileSync(imgDl.path));
  ok(id.getPageCount() === 2, '图片转 PDF 共 2 页');
  await page.screenshot({ path: '/tmp/linkgo-pdf-panel-img.png' });

  console.log('PDF 转图片：');
  await page.click('button[data-tab="pdf2img"]');
  await page.setInputFiles('#file-pdf2img', path.join(tmp, '三页.pdf'));
  await page.waitForFunction(() => document.querySelector('#status-pdf2img').textContent.includes('一共 3 页'));
  const pngZip = await downloadOnClick('#go-pdf2img');
  ok(pngZip.name === '三页-图片.zip', '打包 ZIP：' + pngZip.name);
  const check = execFileSync('python3', ['-c', `
import zipfile, sys, io
from PIL import Image
z = zipfile.ZipFile(sys.argv[1])
names = z.namelist()
print(names)
for n in names:
    im = Image.open(io.BytesIO(z.read(n)))
    print(n, im.size, im.convert('RGB').getpixel((im.width//2, im.height//2)))
`, pngZip.path]).toString();
  console.log(check.trim().split('\n').map(s => '    ' + s).join('\n'));
  ok(check.includes('三页-第1页.png') && check.includes('三页-第3页.png'), 'ZIP 内 3 张中文名 PNG');
  ok(check.includes('(1042, 1250)'), '150dpi 尺寸正确（500x600pt -> 1042x1250）');
  ok(/\(25, 25, 20[0-9]\)|\(26, 26, 20[0-9]\)/.test(check), '第 1 页内容是蓝色页（非空图）');

  // 300dpi JPG
  await page.check('input[name="img-fmt"][value="jpg"]');
  await page.check('input[name="img-dpi"][value="300"]');
  await page.setInputFiles('#file-pdf2img', path.join(tmp, '乙.pdf'));
  const jpgZip = await downloadOnClick('#go-pdf2img');
  const check2 = execFileSync('python3', ['-c', `
import zipfile, sys, io
from PIL import Image
z = zipfile.ZipFile(sys.argv[1])
n = z.namelist()[0]
im = Image.open(io.BytesIO(z.read(n)))
print(n, im.format, im.size)
`, jpgZip.path]).toString();
  ok(check2.includes('JPEG') && check2.includes('(2083, 2500)'),
    '300dpi JPG 尺寸正确：' + check2.trim());

  console.log('报错路径：');
  await page.setInputFiles('#file-pdf2img', path.join(tmp, '加密.pdf'));
  await page.waitForFunction(() => document.querySelector('#status-pdf2img').textContent.includes('加密'));
  ok(true, '加密 PDF 选入即提示加密');
  await page.click('#go-pdf2img');
  await page.waitForFunction(() =>
    document.querySelector('#status-pdf2img').textContent.includes('处理不了加密'));
  ok(true, '加密 PDF 转图片明确报错、无假下载');
  await page.click('button[data-tab="split"]');
  await page.setInputFiles('#file-split', path.join(tmp, '损坏.pdf'));
  await page.waitForFunction(() => document.querySelector('#status-split').textContent.includes('损坏'));
  ok(true, '损坏 PDF 明确报错');

  ok(errors.length === 0, '页面无 JS 报错' + (errors.length ? '：' + errors.join('; ') : ''));

  console.log('退出：');
  await page.click('#exitBtn');
  await page.waitForFunction(() => document.body.textContent.includes('已退出'));
  const code = await Promise.race([exited, new Promise(r => setTimeout(() => r('timeout'), 5000))]);
  ok(code === 0, '点「退出软件」后进程退出（code=' + code + '）');
  await browser.close();
} finally {
  if (server.exitCode === null) server.kill();
}
console.log(`\n结果：${passed} 过，${failed} 失败。夹具目录：${tmp}`);
process.exit(failed ? 1 : 0);
