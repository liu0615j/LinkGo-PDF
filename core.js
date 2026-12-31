// 链行离线 PDF 工具箱核心逻辑：合并 / 拆分 / 图片转 PDF / 打包 ZIP。
// 浏览器面板和 Node 自测共用同一份代码，保证测的就是发的。
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PdfCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var A4_W = 595.28, A4_H = 841.89; // pt

  function baseName(name) {
    var n = String(name || '文件').replace(/\.[^.]+$/, '');
    n = n.replace(/[\\/:*?"<>|]/g, '_').trim();
    return n || '文件';
  }

  function isPdfBytes(bytes) {
    if (!bytes || bytes.length < 5) return false;
    // 允许头部前有少量垃圾字节（部分生成器会写 BOM/空行），在前 1024 字节里找 %PDF-
    var limit = Math.min(bytes.length - 5, 1024);
    for (var i = 0; i <= limit; i++) {
      if (bytes[i] === 0x25 && bytes[i + 1] === 0x50 && bytes[i + 2] === 0x44 &&
          bytes[i + 3] === 0x46 && bytes[i + 4] === 0x2d) return true;
    }
    return false;
  }

  // 把 pdf-lib 的英文报错翻成用户能懂的中文。
  function friendlyPdfError(err, name) {
    var msg = String((err && err.message) || err || '');
    var label = name ? '「' + name + '」' : '这个 PDF';
    if (/encrypt/i.test(msg) || (err && err.name === 'EncryptedPDFError')) {
      return new Error(label + '是加密的（有打开密码），本工具处理不了加密 PDF。请先用知道密码的软件去掉密码，再回来处理。');
    }
    return new Error(label + '打不开，文件可能损坏或不是真正的 PDF。请换一个文件再试。');
  }

  async function loadPdf(PDFLib, bytes, name) {
    if (!isPdfBytes(bytes)) {
      throw new Error('「' + name + '」不是 PDF 文件（文件头不对），请选 PDF 文件。');
    }
    try {
      var doc = await PDFLib.PDFDocument.load(bytes, { updateMetadata: false });
      // pdf-lib 是懒解析：损坏文件 load 能过、取页数才炸，这里提前验掉。
      if (!doc.getPageCount()) throw new Error('no pages');
      return doc;
    } catch (err) {
      throw friendlyPdfError(err, name);
    }
  }

  async function pdfPageCount(PDFLib, bytes, name) {
    var doc = await loadPdf(PDFLib, bytes, name);
    return doc.getPageCount();
  }

  // 解析 "1-3,5" 这类页码，返回 0 起的下标数组（保持用户写的顺序，去重）。
  function parsePageRange(text, total) {
    var s = String(text || '').replace(/\s+/g, '').replace(/，/g, ',').replace(/～|~|—|–/g, '-');
    if (!s) throw new Error('请先填写要提取的页码，例如：1-3,5');
    var out = [], seen = {};
    var parts = s.split(',');
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i];
      if (!p) continue;
      var m = p.match(/^(\d+)(?:-(\d+))?$/);
      if (!m) throw new Error('页码写法不对：「' + p + '」。请这样写：1-3,5（用英文逗号分开）。');
      var a = parseInt(m[1], 10), b = m[2] ? parseInt(m[2], 10) : a;
      if (a < 1 || b < 1) throw new Error('页码要从 1 开始：「' + p + '」不对。');
      if (a > total || b > total) {
        throw new Error('这个 PDF 一共只有 ' + total + ' 页，「' + p + '」超出了。');
      }
      var step = a <= b ? 1 : -1;
      for (var pg = a; ; pg += step) {
        if (!seen[pg]) { seen[pg] = true; out.push(pg - 1); }
        if (pg === b) break;
      }
    }
    if (!out.length) throw new Error('请先填写要提取的页码，例如：1-3,5');
    return out;
  }

  // files: [{name, bytes:Uint8Array}]，按数组顺序合并。
  async function mergePdfs(PDFLib, files, onProgress) {
    if (!files || files.length < 2) throw new Error('合并至少要选 2 个 PDF 文件。');
    var out = await PDFLib.PDFDocument.create();
    for (var i = 0; i < files.length; i++) {
      var src = await loadPdf(PDFLib, files[i].bytes, files[i].name);
      var pages = await out.copyPages(src, src.getPageIndices());
      pages.forEach(function (pg) { out.addPage(pg); });
      if (onProgress) onProgress(i + 1, files.length);
    }
    return out.save();
  }

  // mode: 'each' 每页一个；'range' 按页码提取成一个。
  // 返回 [{name, bytes}]
  async function splitPdf(PDFLib, file, mode, rangeText, onProgress) {
    var src = await loadPdf(PDFLib, file.bytes, file.name);
    var total = src.getPageCount();
    var base = baseName(file.name);
    var results = [];
    if (mode === 'range') {
      var idx = parsePageRange(rangeText, total);
      var out = await PDFLib.PDFDocument.create();
      var pages = await out.copyPages(src, idx);
      pages.forEach(function (pg) { out.addPage(pg); });
      var label = String(rangeText).replace(/\s+/g, '').replace(/，/g, ',');
      results.push({ name: base + '-第' + label + '页.pdf', bytes: await out.save() });
      if (onProgress) onProgress(1, 1);
      return results;
    }
    // each
    var width = String(total).length;
    for (var i = 0; i < total; i++) {
      var one = await PDFLib.PDFDocument.create();
      var copied = await one.copyPages(src, [i]);
      one.addPage(copied[0]);
      var num = String(i + 1);
      while (num.length < width) num = '0' + num;
      results.push({ name: base + '-第' + num + '页.pdf', bytes: await one.save() });
      if (onProgress) onProgress(i + 1, total);
    }
    return results;
  }

  function imageKind(bytes, name) {
    if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg';
    if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'png';
    throw new Error('「' + name + '」不是 JPG 或 PNG 图片，本工具只支持这两种。请先把图片转成 JPG 或 PNG 再试。');
  }

  // files: [{name, bytes}]；fit: 'a4' 放进 A4 页；'original' 按原图尺寸建页。
  // 每张一页、保持比例不拉伸。
  async function imagesToPdf(PDFLib, files, fit, onProgress) {
    if (!files || !files.length) throw new Error('请先选至少 1 张 JPG 或 PNG 图片。');
    var out = await PDFLib.PDFDocument.create();
    for (var i = 0; i < files.length; i++) {
      var f = files[i];
      var kind = imageKind(f.bytes, f.name);
      var img;
      try {
        img = kind === 'jpg' ? await out.embedJpg(f.bytes) : await out.embedPng(f.bytes);
      } catch (err) {
        throw new Error('「' + f.name + '」读不出来，图片可能损坏。请换一张再试。');
      }
      if (fit === 'original') {
        // 按 96dpi 把像素换成 pt；超大图等比缩到长边不超过 2000pt，免得页大得打不开。
        var w = img.width * 72 / 96, h = img.height * 72 / 96;
        var scale = Math.min(1, 2000 / Math.max(w, h));
        w *= scale; h *= scale;
        var page = out.addPage([w, h]);
        page.drawImage(img, { x: 0, y: 0, width: w, height: h });
      } else {
        var landscape = img.width > img.height;
        var pw = landscape ? A4_H : A4_W, ph = landscape ? A4_W : A4_H;
        var margin = 36;
        var s = Math.min((pw - margin * 2) / img.width, (ph - margin * 2) / img.height);
        var dw = img.width * s, dh = img.height * s;
        var p2 = out.addPage([pw, ph]);
        p2.drawImage(img, { x: (pw - dw) / 2, y: (ph - dh) / 2, width: dw, height: dh });
      }
      if (onProgress) onProgress(i + 1, files.length);
    }
    return out.save();
  }

  // ---- ZIP（只存不压缩）：PNG/JPG/PDF 本身已压缩，存法最稳、中文名用 UTF-8 标记 ----
  var crcTable = null;
  function crc32(bytes) {
    if (!crcTable) {
      crcTable = [];
      for (var n = 0; n < 256; n++) {
        var c = n;
        for (var k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
        crcTable[n] = c >>> 0;
      }
    }
    var crc = 0xffffffff;
    for (var i = 0; i < bytes.length; i++) {
      crc = crcTable[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  function makeZip(files) {
    var enc = new TextEncoder();
    var chunks = [], central = [], offset = 0;
    files.forEach(function (f) {
      var nameBytes = enc.encode(f.name);
      var crc = crc32(f.bytes);
      var local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true);
      local.setUint16(4, 20, true);          // version needed
      local.setUint16(6, 0x0800, true);      // UTF-8 文件名
      local.setUint16(8, 0, true);           // store
      local.setUint16(10, 0, true);          // time
      local.setUint16(12, 0x21, true);       // date 1980-01-01
      local.setUint32(14, crc, true);
      local.setUint32(18, f.bytes.length, true);
      local.setUint32(22, f.bytes.length, true);
      local.setUint16(26, nameBytes.length, true);
      local.setUint16(28, 0, true);
      chunks.push(new Uint8Array(local.buffer), nameBytes, f.bytes);

      var cen = new DataView(new ArrayBuffer(46));
      cen.setUint32(0, 0x02014b50, true);
      cen.setUint16(4, 20, true);
      cen.setUint16(6, 20, true);
      cen.setUint16(8, 0x0800, true);
      cen.setUint16(10, 0, true);
      cen.setUint16(12, 0, true);
      cen.setUint16(14, 0x21, true);
      cen.setUint32(16, crc, true);
      cen.setUint32(20, f.bytes.length, true);
      cen.setUint32(24, f.bytes.length, true);
      cen.setUint16(28, nameBytes.length, true);
      cen.setUint32(42, offset, true);
      central.push(new Uint8Array(cen.buffer), nameBytes);

      offset += 30 + nameBytes.length + f.bytes.length;
    });
    var centralSize = central.reduce(function (a, c) { return a + c.length; }, 0);
    var end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, files.length, true);
    end.setUint16(10, files.length, true);
    end.setUint32(12, centralSize, true);
    end.setUint32(16, offset, true);
    var all = chunks.concat(central, [new Uint8Array(end.buffer)]);
    var total = all.reduce(function (a, c) { return a + c.length; }, 0);
    var out = new Uint8Array(total), pos = 0;
    all.forEach(function (c) { out.set(c, pos); pos += c.length; });
    return out;
  }

  return {
    A4_W: A4_W, A4_H: A4_H,
    baseName: baseName,
    isPdfBytes: isPdfBytes,
    loadPdf: loadPdf,
    pdfPageCount: pdfPageCount,
    parsePageRange: parsePageRange,
    mergePdfs: mergePdfs,
    splitPdf: splitPdf,
    imagesToPdf: imagesToPdf,
    imageKind: imageKind,
    makeZip: makeZip,
    crc32: crc32,
    friendlyPdfError: friendlyPdfError
  };
});
