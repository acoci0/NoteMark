#!/usr/bin/env python3
"""Read-only smoke test for NotMark's deployed React SPA and hashed assets.
This checks delivery, not authenticated DOM; Playwright E2E covers rendering.
"""
from html.parser import HTMLParser
from urllib.parse import urljoin
from urllib.request import Request, urlopen
import sys, time

class Assets(HTMLParser):
    def __init__(self):
        super().__init__()
        self.js=[]; self.css=[]; self.app=False
    def handle_starttag(self,tag,attrs):
        a=dict(attrs)
        if tag=='script' and a.get('src','').endswith('.js'):self.js.append(a['src'])
        if tag=='link' and a.get('href','').endswith('.css'):self.css.append(a['href'])
        if a.get('id')=='root':self.app=True

def get(url):
    with urlopen(Request(url,headers={'User-Agent':'NotMark-postdeploy-smoke/1.0','Accept-Encoding':'identity'}),timeout=18) as response:
        if response.status != 200: raise RuntimeError(f'{url} HTTP {response.status}')
        return response.read()

def check(base):
    joined=[]
    for path in ['/student/note-requests/new','/student/marketplace']:
        page=get(urljoin(base,path))
        if b'id="root"' not in page and b"id='root'" not in page:
            raise RuntimeError(f'{path}: React kök öğesi yok, muhtemel yanlış sayfa.')
        parser=Assets();parser.feed(page.decode('utf-8'))
        if not parser.js or not parser.css:raise RuntimeError(f'{path}: JS/CSS asset referansı eksik.')
        if not parser.app:raise RuntimeError(f'{path}: beklenen React uygulaması bulunamadı.')
        for resource in parser.js+parser.css:
            body=get(urljoin(base,resource))
            if not body:raise RuntimeError(f'{path}: boş asset: {resource}')
            if resource.endswith('.js'):joined.append(body)
        print(f'PASS {path}: HTTP 200, React root, {len(parser.js)} JS + {len(parser.css)} CSS asset')
    scripts=b'\n'.join(joined)
    for title in ('Talep Panosu','Not İste'):
        if title.encode('utf-8') not in scripts:
            raise RuntimeError(f'Görünen route için metin bundle içinde bulunamadı: {title}')
    print('PASS: Talep Panosu ve Not İste route metinleri indirilmiş JS içerisinde var.')

if __name__=='__main__':
    if len(sys.argv)!=2:sys.exit('Usage: python3 postdeploy_frontend_smoke.py https://your-static-app')
    base=sys.argv[1].rstrip('/')+'/'
    error=None
    for trial in range(1,7):
        try:check(base);sys.exit(0)
        except Exception as exc:
            error=exc
            print(f'Denemede başarısız ({trial}/6): {exc}',file=sys.stderr)
            if trial < 6:time.sleep(8)
    sys.exit(f'FAIL: {error}')
