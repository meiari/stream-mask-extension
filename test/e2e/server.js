'use strict';

/* フィクスチャ配信用の最小静的サーバ。file:// だと content script の挙動が
   実際のページと変わるため、http で出す。 */

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, 'fixtures');
const PORT = Number(process.env.PORT || 8899);

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8'
};

// 実際のフレームワークの本体（node_modules から配信する）
const NM = path.join(__dirname, '../../node_modules');
const VENDOR = {
  '/vendor/react.js': 'react/umd/react.production.min.js',
  '/vendor/react-dom.js': 'react-dom/umd/react-dom.production.min.js',
  '/vendor/vue.js': 'vue/dist/vue.global.prod.js'
};

const FW = path.join(ROOT, 'frameworks');

function page(title, body) {
  return '<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8"><title>' + title + '</title></head><body>' + body + '</body></html>';
}

/**
 * フレームワークのページ。?ssr=1 ならサーバーで描いた HTML を返し、ブラウザでハイドレーションする
 * （Next.js / Nuxt などの実サイトと同じ流れ）。
 */
async function frameworkPage(name, ssr) {
  if (name === 'react') {
    let html = '';
    if (ssr) {
      const React = require(path.join(NM, 'react'));
      const { renderToString } = require(path.join(NM, 'react-dom/server'));
      html = renderToString(React.createElement(require(path.join(FW, 'react-app.js'))));
    }
    return page('React ' + (ssr ? 'SSR' : 'CSR'),
      '<div id="root">' + html + '</div>' +
      '<script src="/vendor/react.js"></script><script src="/vendor/react-dom.js"></script>' +
      '<script src="/frameworks/react-app.js"></script>' +
      '<script>window.__errors=[];window.addEventListener("error",e=>__errors.push(String(e.message)));' +
      'const el=React.createElement(ReactApp);const opts={onRecoverableError:e=>__errors.push("recoverable: "+e.message)};' +
      (ssr ? 'ReactDOM.hydrateRoot(document.getElementById("root"),el,opts);' : 'ReactDOM.createRoot(document.getElementById("root"),opts).render(el);') +
      'document.body.dataset.ready="1";</script>');
  }
  if (name === 'vue') {
    let html = '';
    if (ssr) {
      const { createSSRApp } = require(path.join(NM, 'vue'));
      const { renderToString } = require(path.join(NM, 'vue/server-renderer'));
      html = await renderToString(createSSRApp(require(path.join(FW, 'vue-app.js'))));
    }
    return page('Vue ' + (ssr ? 'SSR' : 'CSR'),
      '<div id="root">' + html + '</div>' +
      '<script src="/vendor/vue.js"></script><script src="/frameworks/vue-app.js"></script>' +
      '<script>window.__errors=[];window.addEventListener("error",e=>__errors.push(String(e.message)));' +
      'const app=Vue.' + (ssr ? 'createSSRApp' : 'createApp') + '(VueAppDef);app.config.errorHandler=e=>__errors.push(String(e));' +
      'app.config.warnHandler=m=>__errors.push("warn: "+m);app.mount("#root");document.body.dataset.ready="1";</script>');
  }
  return null;
}

const server = http.createServer(async (req, res) => {
  let url;
  let rel;
  try {
    url = new URL(req.url, 'http://localhost');
    rel = decodeURIComponent(url.pathname).replace(/^\/+/, '') || 'index.html';
  } catch (e) {
    res.writeHead(400).end('bad request');
    return;
  }
  if (Object.prototype.hasOwnProperty.call(VENDOR, url.pathname)) {
    res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' });
    fs.createReadStream(path.join(NM, VENDOR[url.pathname])).pipe(res);
    return;
  }
  const fwm = url.pathname.match(/^\/fw\/(react|vue)\.html$/);
  if (fwm) {
    try {
      const html = await frameworkPage(fwm[1], url.searchParams.get('ssr') === '1');
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(html);
    } catch (e) {
      res.writeHead(500).end(String(e.stack));
    }
    return;
  }
  // 遅延を挟めるようにしておく（fetch 経由の描画を試すため）
  const delay = Number(url.searchParams.get('delay') || 0);
  const file = path.resolve(ROOT, rel);
  const relative = path.relative(ROOT, file);

  if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
    res.writeHead(403).end('forbidden');
    return;
  }

  fs.readFile(file, (err, buf) => {
    setTimeout(() => {
      if (err) {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('not found: ' + rel);
        return;
      }
      res.writeHead(200, {
        'content-type': TYPES[path.extname(file)] || 'application/octet-stream',
        'cache-control': 'no-store'
      });
      res.end(buf);
    }, delay);
  });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log('fixtures on http://localhost:' + PORT);
});
