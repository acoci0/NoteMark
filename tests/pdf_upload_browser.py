"""Opt-in real browser/HTTP disconnect test. Called by the disposable PG pilot."""
from email import policy
from email.parser import BytesParser
from hashlib import sha256
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import json
import os
import socket
import subprocess
import tempfile
import threading
import time
from urllib.parse import urlsplit
from urllib.request import urlopen


def run_pdf_browser(base, api, pdf, wait_for, sql, seller, buyer, verification, admin, original_files):
    submit = '/api/student/note-submissions'
    document = pdf('browser-disconnect', 3)
    digest = sha256(document).hexdigest()
    title = 'PDF bağlantı kabul testi'
    topics = {'DURING': 'Yüklerken bağlantı kesintisi', 'AFTER': 'Kayıttan sonra bağlantı kesintisi'}
    request_ids = {}
    for mode, topic in topics.items():
        item = api('/api/student/note-requests', dict(verificationId=verification, classLevel=2,
            courseName='Analiz', topic=topic, contentType='NoteOnly'), buyer)
        request_ids[item['id']] = mode
    captured = {mode: [] for mode in topics}

    def notes(request_id):
        return sql("""SELECT "Id" FROM "NoteSubmissions" WHERE "RequestId"=:'id'::uuid""", id=request_id).splitlines()

    baseline_files = original_files()
    snapshots = {}

    class Proxy(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def drop(self):
            self.close_connection = True
            self.connection.shutdown(socket.SHUT_RDWR)
            self.connection.close()

        def forward(self):
            n = int(self.headers.get('Content-Length', '0'))
            payload = self.rfile.read(n) if n else None
            upload = self.command == 'POST' and self.path == submit
            request_id = mode = None
            if upload:
                header = self.headers['Content-Type']
                packet = BytesParser(policy=policy.default).parsebytes(
                    ('Content-Type: '+header+'\r\n\r\n').encode()+payload)
                parts = {part.get_param('name',header='Content-Disposition'):part.get_payload(decode=True)
                         for part in packet.iter_parts()}
                request_id = parts['RequestId'].decode()
                mode = request_ids[request_id]
                assert parts['Title'].decode() == title and sha256(parts['Document']).hexdigest() == digest
                key = self.headers['Idempotency-Key']
                assert len(key) == 36
                captured[mode].append([key, None])
            upstream = HTTPConnection('127.0.0.1', urlsplit(base).port, timeout=20)
            headers = {k:v for k,v in self.headers.items() if k.lower() not in
                       ('host','connection','content-length','accept-encoding')}
            try:
                if mode == 'DURING' and len(captured[mode]) == 1:
                    # Announce the full multipart length, send only part of it,
                    # then close both sockets. The actual API sees a truncated upload.
                    upstream.request('POST', self.path, payload[:len(payload)//2],
                                     headers=dict(headers, **{'Content-Length':str(len(payload))}))
                    upstream.close()
                    assert not notes(request_id)
                    for _ in range(10):
                        time.sleep(0.2)
                        assert not notes(request_id)
                        assert original_files() == baseline_files
                    snapshots['DURING'] = original_files()
                    assert snapshots['DURING'] == baseline_files
                    print(
                        'J1 INTERRUPTED: rows=0, new_files=0',
                        flush=True
                    )
                    return self.drop()
                upstream.request(self.command, self.path, payload, headers=headers)
                response = upstream.getresponse()
                data = response.read()
                if upload:
                    captured[mode][-1][1] = response.status
                if mode == 'AFTER':
                    assert response.status == 202 and len(notes(request_id)) == 1
                    snapshots['AFTER'] = original_files()
                    assert baseline_files.issubset(snapshots['AFTER'])
                    assert len(snapshots['AFTER'] - baseline_files) == 2
                    return self.drop()
                self.send_response(response.status)
                for k,v in response.getheaders():
                    if k.lower() not in ('transfer-encoding','connection','content-length','date','server'):
                        self.send_header(k,v)
                self.send_header('Content-Length',str(len(data)))
                self.end_headers()
                self.wfile.write(data)
            finally:
                upstream.close()

        do_GET = do_OPTIONS = do_POST = forward

    front = Path(__file__).resolve().parents[1] / 'frontend'
    with ThreadingHTTPServer(('127.0.0.1',0), Proxy) as proxy, tempfile.TemporaryDirectory() as work:
        threading.Thread(target=proxy.serve_forever, daemon=True).start()
        sample = Path(work) / 'test-upload.pdf'
        sample.write_bytes(document)
        address = 'http://127.0.0.1:5173'  # Development CORS origin
        env = dict(os.environ, VITE_API_BASE_URL=f'http://127.0.0.1:{proxy.server_port}/api')
        process = subprocess.Popen(
            ['node','node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','5173','--strictPort'],
            cwd=front, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT)
        try:
            def ready():
                assert process.poll() is None, 'Vite exited (port 5173 must be free)'
                with urlopen(address, timeout=2) as response:
                    return response.status == 200
            wait_for(ready, 'Vite not ready')
            subprocess.run(['node','scripts/acceptance_pdf_disconnect.mjs'], cwd=front, check=True,
                env=dict(os.environ, QA_URL=address, QA_TOKEN=seller, QA_PDF=str(sample),
                         QA_TITLE=title, QA_TOPICS=json.dumps(topics)), timeout=80)
            assert [entry[1] for entry in captured['DURING']] == [None, 202]
            assert captured['DURING'][0][0] != captured['DURING'][1][0]
            assert [entry[1] for entry in captured['AFTER']] == [202]
            assert 'DURING' in snapshots
            assert 'AFTER' in snapshots

            final_files = original_files()
            assert baseline_files.issubset(final_files)
            assert len(final_files - baseline_files) == 2
            assert final_files == snapshots['AFTER']
            matched_files = set()

            for request_id, mode in request_ids.items():
                if mode == 'AFTER':
                    key = captured[mode][0][0]
                    result = api(
                        submit + '/attempts/' + request_id + '/' + key,
                        token=seller
                    )
                    assert result['state'] == 'saved'
                    assert result['submission']['id'] == notes(request_id)[0]
                    print(
                        'J2 RECOVERY: original key matches persisted ID',
                        flush=True
                    )

            for request_id in request_ids:
                ids = notes(request_id)
                assert len(ids) == 1
                blob = sql(
                    '''SELECT "OriginalBlobPath"
                       FROM "NoteSubmissions"
                       WHERE "Id"=:'id'::uuid''',
                    id=ids[0]
                )
                matches = {
                    path for path in final_files - baseline_files
                    if str(path).endswith('/' + blob.lstrip('/'))
                }
                assert len(matches) == 1, (blob, matches)
                assert not matches.intersection(matched_files)
                matched_files.update(matches)
                assert api('/api/admin/notes/'+ids[0]+'/original-document',token=admin) == document
            assert matched_files == final_files - baseline_files
            print('J1 FINAL: rows=1, files=1, POST=2, orphan=0')
            print('J2 FINAL: rows=1, files=1, POST=1, orphan=0')
            print(
                f'PDF COUNTS: before={len(baseline_files)}, '
                f'after={len(final_files)}, '
                f'new={len(final_files-baseline_files)}'
            )
            print('PASS: real browser + PostgreSQL, TCP cuts during transfer and after persistence; one original per request')
        finally:
            process.terminate()
            process.wait(timeout=10)
