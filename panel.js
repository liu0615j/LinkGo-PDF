'use strict';
var PDFLib = window.PDFLib;
var core = window.PdfCore;
pdfjsLib.GlobalWorkerOptions.workerSrc = '/assets/pdf.worker.min.js';

var busy = false;
var state = { merge: [], split: [], img2pdf: [], pdf2img: [] }; // File 对象数组

function $(id) { return document.getElementById(id); }
function fmtSize(n) {
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  return (n / 1024 / 1024).toFixed(1) + ' MB';
}
function setStatus(tab, text, kind) {
  var el = $('status-' + tab);
  el.textContent = text || '';
  el.className = 'status' + (kind ? ' ' + kind : '');
}
function setProgress(tab, done, total) {
  var bar = $('bar-' + tab);
  if (!total) { bar.style.display = 'none'; return; }
  bar.style.display = 'block';
  bar.firstElementChild.style.width = Math.round(done / total * 100) + '%';
}
function setBusy(tab, on) {
  busy = on;
  ['merge', 'split', 'img2pdf', 'pdf2img'].forEach(function (t) {
    $('go-' + t).disabled = on;
  });
  if (!on) setProgress(tab, 0, 0);
}
function download(bytes, name, mime) {
  var blob = new Blob([bytes], { type: mime || 'application/octet-stream' });
  var a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
}
async function readFile(f) {
  return { name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) };
}

// ---------- 文件列表 ----------
function renderList(tab) {
  var ul = $('list-' + tab);
  ul.innerHTML = '';
  var reorder = (tab === 'merge' || tab === 'img2pdf');
  state[tab].forEach(function (f, i) {
    var li = document.createElement('li');
    var name = document.createElement('span');
    name.className = 'name'; name.textContent = (i + 1) + '. ' + f.name; name.title = f.name;
    var size = document.createElement('span');
    size.className = 'size'; size.textContent = fmtSize(f.size);
    li.appendChild(name); li.appendChild(size);
    if (reorder) {
      [['上移', -1], ['下移', 1]].forEach(function (pair) {
        var b = document.createElement('button');
        b.type = 'button'; b.textContent = pair[0];
        b.onclick = function () {
          var j = i + pair[1];
          if (j < 0 || j >= state[tab].length) return;
          var t = state[tab][i]; state[tab][i] = state[tab][j]; state[tab][j] = t;
          renderList(tab);
        };
        li.appendChild(b);
      });
    }
    var del = document.createElement('button');
    del.type = 'button'; del.textContent = '删除'; del.className = 'del';
    del.onclick = function () { state[tab].splice(i, 1); renderList(tab); setStatus(tab, ''); };
    li.appendChild(del);
    ul.appendChild(li);
  });
}

function addFiles(tab, fileList) {
  var files = Array.prototype.slice.call(fileList || []);
  if (!files.length) return;
  if (tab === 'split' || tab === 'pdf2img') {
    state[tab] = [files[0]];
  } else {
    state[tab] = state[tab].concat(files);
  }
  renderList(tab);
  setStatus(tab, '');
  if (tab === 'split') showPageCount(tab);
  if (tab === 'pdf2img') showPageCount(tab);
}

async function showPageCount(tab) {
  var f = state[tab][0];
  if (!f) return;
  try {
    var data = await readFile(f);
    var n = await core.pdfPageCount(PDFLib, data.bytes, data.name);
    setStatus(tab, '已选「' + f.name + '」，一共 ' + n + ' 页。');
  } catch (err) {
    setStatus(tab, err.message, 'err');
  }
}

['merge', 'split', 'img2pdf', 'pdf2img'].forEach(function (tab) {
  var drop = $('drop-' + tab), input = $('file-' + tab);
  drop.onclick = function () { input.click(); };
  input.onchange = function () { addFiles(tab, input.files); input.value = ''; };
  ['dragenter', 'dragover'].forEach(function (ev) {
    drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.add('over'); });
  });
  ['dragleave', 'drop'].forEach(function (ev) {
    drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.remove('over'); });
  });
  drop.addEventListener('drop', function (e) { addFiles(tab, e.dataTransfer.files); });
});

// ---------- 页签 ----------
document.querySelectorAll('nav.tabs button').forEach(function (btn) {
  btn.onclick = function () {
    document.querySelectorAll('nav.tabs button').forEach(function (b) { b.classList.remove('active'); });
    document.querySelectorAll('section.card').forEach(function (s) { s.classList.remove('active'); });
    btn.classList.add('active');
    $('card-' + btn.dataset.tab).classList.add('active');
  };
});

function radioValue(name) {
  var el = document.querySelector('input[name="' + name + '"]:checked');
  return el ? el.value : '';
}

async function run(tab, fn) {
  if (busy) return;
  setBusy(tab, true);
  setStatus(tab, '处理中，请稍等，不要重复点……');
  try {
    await fn();
  } catch (err) {
    setStatus(tab, err && err.message ? err.message : '处理失败，请换个文件再试。', 'err');
  } finally {
    setBusy(tab, false);
  }
}

// ---------- 四个功能 ----------
$('go-merge').onclick = function () {
  run('merge', async function () {
    if (state.merge.length < 2) throw new Error('合并至少要选 2 个 PDF 文件，请先选文件。');
    var files = [];
    for (var i = 0; i < state.merge.length; i++) files.push(await readFile(state.merge[i]));
    var out = await core.mergePdfs(PDFLib, files, function (d, t) {
      setProgress('merge', d, t);
      setStatus('merge', '处理中：第 ' + d + ' / ' + t + ' 个文件……');
    });
    download(out, '合并后的PDF.pdf', 'application/pdf');
    setStatus('merge', '合并好了！已下载「合并后的PDF.pdf」，在浏览器下载文件夹里找。', 'ok');
  });
};

$('go-split').onclick = function () {
  run('split', async function () {
    if (!state.split.length) throw new Error('请先选一个 PDF 文件。');
    var mode = radioValue('split-mode');
    var range = $('split-range').value;
    var file = await readFile(state.split[0]);
    var results = await core.splitPdf(PDFLib, file, mode, range, function (d, t) {
      setProgress('split', d, t);
      setStatus('split', '处理中：第 ' + d + ' / ' + t + ' 页……');
    });
    if (results.length === 1) {
      download(results[0].bytes, results[0].name, 'application/pdf');
      setStatus('split', '拆好了！已下载「' + results[0].name + '」，在浏览器下载文件夹里找。', 'ok');
    } else {
      var zipName = core.baseName(file.name) + '-拆分结果.zip';
      download(core.makeZip(results), zipName, 'application/zip');
      setStatus('split', '拆好了！一共 ' + results.length + ' 页，已打包下载「' + zipName +
        '」，解压后每页是一个 PDF。', 'ok');
    }
  });
};

$('go-img2pdf').onclick = function () {
  run('img2pdf', async function () {
    if (!state.img2pdf.length) throw new Error('请先选至少 1 张 JPG 或 PNG 图片。');
    var files = [];
    for (var i = 0; i < state.img2pdf.length; i++) files.push(await readFile(state.img2pdf[i]));
    var out = await core.imagesToPdf(PDFLib, files, radioValue('img-fit'), function (d, t) {
      setProgress('img2pdf', d, t);
      setStatus('img2pdf', '处理中：第 ' + d + ' / ' + t + ' 张图片……');
    });
    download(out, '图片生成的PDF.pdf', 'application/pdf');
    setStatus('img2pdf', '生成好了！已下载「图片生成的PDF.pdf」，在浏览器下载文件夹里找。', 'ok');
  });
};

$('go-pdf2img').onclick = function () {
  run('pdf2img', async function () {
    if (!state.pdf2img.length) throw new Error('请先选一个 PDF 文件。');
    var f = state.pdf2img[0];
    var fmt = radioValue('img-fmt');           // png / jpg
    var dpi = parseInt(radioValue('img-dpi'), 10);
    var data = new Uint8Array(await f.arrayBuffer());
    if (!core.isPdfBytes(data)) {
      throw new Error('「' + f.name + '」不是 PDF 文件（文件头不对），请选 PDF 文件。');
    }
    var pdf;
    try {
      pdf = await pdfjsLib.getDocument({
        data: data,
        cMapUrl: '/assets/cmaps/', cMapPacked: true,
        standardFontDataUrl: '/assets/standard_fonts/'
      }).promise;
    } catch (err) {
      if (err && err.name === 'PasswordException') {
        throw new Error('「' + f.name + '」是加密的（有打开密码），本工具处理不了加密 PDF。请先用知道密码的软件去掉密码，再回来处理。');
      }
      throw new Error('「' + f.name + '」打不开，文件可能损坏或不是真正的 PDF。请换一个文件再试。');
    }
    var total = pdf.numPages;
    var base = core.baseName(f.name);
    var width = String(total).length;
    var images = [];
    for (var i = 1; i <= total; i++) {
      setProgress('pdf2img', i - 1, total);
      setStatus('pdf2img', '处理中：第 ' + i + ' / ' + total + ' 页……');
      var page = await pdf.getPage(i);
      var viewport = page.getViewport({ scale: dpi / 72 });
      var canvas = document.createElement('canvas');
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      var ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: viewport }).promise;
      var blob = await new Promise(function (resolve) {
        canvas.toBlob(resolve, fmt === 'png' ? 'image/png' : 'image/jpeg', 0.92);
      });
      if (!blob) throw new Error('第 ' + i + ' 页转图片失败，页面可能太大了。试试选普通清晰度。');
      var num = String(i);
      while (num.length < width) num = '0' + num;
      images.push({
        name: base + '-第' + num + '页.' + fmt,
        bytes: new Uint8Array(await blob.arrayBuffer())
      });
      page.cleanup();
    }
    setProgress('pdf2img', total, total);
    var zipName = base + '-图片.zip';
    download(core.makeZip(images), zipName, 'application/zip');
    setStatus('pdf2img', '转好了！一共 ' + total + ' 张图，已打包下载「' + zipName +
      '」，解压后每页是一张图。', 'ok');
    await pdf.destroy();
  });
};

// ---------- 退出 ----------
$('exitBtn').onclick = async function () {
  if (busy) { alert('正在处理文件，等处理完再退出。'); return; }
  try {
    await fetch('/api/exit', { method: 'POST', headers: { 'X-Token': window.__TOKEN__ } });
  } catch (e) { /* 软件已退出时请求会断，属正常 */ }
  document.body.innerHTML = '<div style="text-align:center;padding:80px 20px;font-family:sans-serif">' +
    '<h2>链行离线 PDF 工具箱已退出</h2><p>这个页面可以关掉了。下次用再双击软件图标打开。</p></div>';
};
