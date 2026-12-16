import { test, expect } from '@playwright/test';
import { createServer } from 'node:http';
import { verifyRoute } from '../scripts/postdeploy_ui_smoke.mjs';

// Real HTTP redirects and real browser requests, confined to disposable loopback servers.
const routes = [
  { path: '/student/note-requests/new', heading: 'Not İste' },
  { path: '/student/marketplace', heading: 'Talep Panosu' },
];
const modes = ['correct', 'student-login', 'wrong-route', 'wrong-login', 'wrong-origin', 'transient-404', 'missing-asset'];
const html = content => `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/fixture.css"></head><body><div id="root">${content}</div><script src="/fixture.js"></script></body></html>`;
function reply(res, status, type, content) { res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' }); res.end(content); }
function redirect(res, location) { res.writeHead(302, { location, 'cache-control': 'no-store' }); res.end(); }
async function listen(handler) {
  const server = createServer(handler);
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  return { origin: `http://127.0.0.1:${server.address().port}`, close: () => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }) };
}
for (const target of routes) {
  for (const mode of modes) {
    test(`N2 ${target.path} ${mode}`, async ({ browser }) => {
      let visits = 0;
      const servePage = (req,res,missingAsset=false) => {
        const url=new URL(req.url,'http://127.0.0.1');
        if (url.pathname === '/fixture.js') return reply(res,missingAsset?404:200,'application/javascript','window.fixture = true;');
        if (url.pathname === '/fixture.css') return reply(res,200,'text/css','body { color: black; }');
        if (url.pathname === '/login') return reply(res,200,'text/html; charset=utf-8',html('<input type="email"><button>Giriş Yap</button>'));
        if (url.pathname === target.path || url.pathname === '/wrong') return reply(res,200,'text/html; charset=utf-8',html(`<h1>${target.heading}</h1>`));
        return reply(res,404,'text/plain','unknown synthetic request');
      };
      const other = await listen((req,res)=>servePage(req,res));
      let server;
      try {
        server = await listen((req,res)=>{
          const url = new URL(req.url, 'http://127.0.0.1');
          if (url.pathname === target.path) {
            visits++;
            if (mode === 'transient-404' && visits === 1) return reply(res,404,'text/plain','temporary');
            if (mode === 'student-login' || mode === 'wrong-login') return redirect(res, `/login?role=${mode === 'student-login' ? 'student' : 'admin'}`);
            if (mode === 'wrong-route') return redirect(res,'/wrong');
            if (mode === 'wrong-origin') return redirect(res,`${other.origin}${target.path}`);
          }
          return servePage(req,res,mode === 'missing-asset');
        });
        const result = verifyRoute(browser, server.origin, target,
          { attempts: 2, retryDelayMs: 5, headingTimeoutMs: 500 });
        if (['wrong-route', 'wrong-login', 'wrong-origin'].includes(mode)) {
          await expect(result).rejects.toThrow(/unexpected final URL/);
        } else if (mode === 'missing-asset') {
          await expect(result).rejects.toThrow(/fixture\.js|Asset HTTP errors/);
        } else {
          await result;
        }
        if (mode === 'transient-404' || mode === 'missing-asset') expect(visits).toBe(2);
      } finally { if (server) await server.close(); await other.close(); }
    });
  }
}
