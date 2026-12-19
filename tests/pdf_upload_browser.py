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
from uuid import uuid4
from urllib.parse import urlsplit
from urllib.request import urlopen


def run_pdf_browser(base, api, pdf, wait_for, sql, seller, buyer, verification, admin, originals):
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
    old_topic = 'Eski gönderi QA'
    request_path = '/api/student/note-requests'
    old_request = api(request_path, dict(verificationId=verification, classLevel=2,
        courseName='Analiz', topic=old_topic, contentType='NoteOnly'), buyer)
    old_id = old_request['id']
    old_key, pending_key = str(uuid4()), str(uuid4())
    old_note = api(submit, token=seller, form=dict(RequestId=old_id,
        Title='Önceki QA PDF', Document=document), ok=(202,),
        headers={'Idempotency-Key':old_key})
    assert any(row['id'] == old_id and row['hasActiveSubmission']
               for row in api(request_path+'/marketplace', token=seller))
    assert api(f'{submit}/attempts/{old_id}/{pending_key}', token=seller)['state'] == 'unknown'
    old_uploads = []
    old_checks = []

    def notes(request_id):
        return sql("""SELECT "Id" FROM "NoteSubmissions" WHERE "RequestId"=:'id'::uuid""", id=request_id).splitlines()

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
                if request_id == old_id:
                    old_uploads.append(request_id)
                    self.send_error(500, 'Unexpected old request upload')
                    return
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
                    return self.drop()
                upstream.request(self.command, self.path, payload, headers=headers)
                response = upstream.getresponse()
                data = response.read()
                if self.command == 'GET' and self.path == f'{submit}/attempts/{old_id}/{pending_key}':
                    old_checks.append((response.status, json.loads(data)['state']))
                if upload:
                    captured[mode][-1][1] = response.status
                if mode == 'AFTER':
                    assert response.status == 202 and len(notes(request_id)) == 1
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
            before = set(originals.rglob('*.pdf'))
            env_browser = dict(os.environ, QA_URL=address, QA_TOKEN=seller, QA_PDF=str(sample),
                QA_TITLE=title, QA_TOPICS=json.dumps(topics))
            subprocess.run(['node','scripts/acceptance_pdf_disconnect.mjs'], cwd=front, check=True,
                env=env_browser, timeout=100)
            assert [entry[1] for entry in captured['DURING']] == [None, 202]
            assert captured['DURING'][0][0] != captured['DURING'][1][0]
            assert [entry[1] for entry in captured['AFTER']] == [202]
            for request_id in request_ids:
                ids = notes(request_id)
                assert len(ids) == 1
                assert api('/api/admin/notes/'+ids[0]+'/original-document',token=admin) == document
            after = set(originals.rglob('*.pdf'))
            assert before <= after and len(after - before) == 2
            assert all(sha256(path.read_bytes()).hexdigest() == digest for path in after - before)
            assert notes(old_id) == [old_note['id']]
            subprocess.run(['node','scripts/acceptance_pdf_old_and_preview.mjs'], cwd=front, check=True,
                env=dict(env_browser, QA_MODE='old', QA_OLD_ID=old_id, QA_OLD_TOPIC=old_topic,
                         QA_PENDING_KEY=pending_key), timeout=70)
            assert not old_uploads and old_checks and all(item == (200,'unknown') for item in old_checks)
            assert notes(old_id) == [old_note['id']] and set(originals.rglob('*.pdf')) == after
            print('PASS: old saved submission stays distinct from the unresolved key; no new upload, row or PDF')
            detail = f"{submit}/{old_note['id']}"
            wait_for(lambda: api(detail, token=seller)['status'] == 'ManualReview', 'Normal upload did not enter manual review')
            api(f"/api/admin/notes/{old_note['id']}/decision",
                dict(approve=True, reviewNote='Synthetic QA', salePrice=old_request['suggestedMinPrice']), admin)
            wait_for(lambda: api(detail, token=seller).get('generatedPdfAvailable'), 'QA preview was not produced')
            subprocess.run(['node','scripts/acceptance_pdf_old_and_preview.mjs'], cwd=front, check=True,
                env=dict(env_browser, QA_MODE='preview', QA_TOKEN=buyer, QA_OLD_ID=old_id,
                         QA_NOTE_ID=old_note['id']), timeout=70)
            print('PASS: real browser + PostgreSQL; J1/J2, old submission and PDF preview')
        finally:
            process.terminate()
            process.wait(timeout=10)
