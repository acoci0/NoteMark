import urllib.request as u, urllib.error, urllib.parse, json, datetime, os, time, secrets, threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import subprocess, tempfile, socket, sys

def api(path, data=None, token=None, form=None, ok=(200,201,202,204), method=None):
    h={}
    if token: h['Authorization']='Bearer '+token
    if data is not None: h['Content-Type']='application/json'; data=json.dumps(data).encode()
    if form is not None:
        h['Content-Type']='multipart/form-data; boundary=NotMarkSmoke'
        data=b''
        for k,v in form.items():
            data+=b'--NotMarkSmoke\r\n'+f'Content-Disposition: form-data; name="{k}"'.encode()
            data+=(b'; filename="qa-synthetic.pdf"\r\nContent-Type: application/pdf\r\n\r\n'+v if isinstance(v,bytes) else b'\r\n\r\n'+str(v).encode())+b'\r\n'
        data+=b'--NotMarkSmoke--\r\n'
    try: r=u.urlopen(u.Request(base+path,data,h,method=method),timeout=20)
    except urllib.error.HTTPError as e: r=e
    with r: status=r.code; raw=r.read()
    assert status in ok,(path,status,raw[:700])
    if raw and raw[:1] in (b'{',b'['): raw=json.loads(raw)
    return raw
def pdf(label="source"):
    stream=f'BT /F1 18 Tf 72 720 Td (NotMark synthetic QA - {label}) Tj ET'.encode()
    objs=[b'<< /Type /Catalog /Pages 2 0 R >>',b'<< /Type /Pages /Kids [3 0 R] /Count 1 >>',b'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',b'<< /Length '+str(len(stream)).encode()+b' >>\nstream\n'+stream+b'\nendstream',b'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>']
    b=b'%PDF-1.4\n'; offsets=[]
    for i,o in enumerate(objs,1):
        offsets.append(len(b)); b+=f'{i} 0 obj\n'.encode()+o+b'\nendobj\n'
    x=len(b); b+=b'xref\n0 6\n0000000000 65535 f \n'+b''.join(f'{n:010} 00000 n \n'.encode() for n in offsets)+f'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n{x}\n%%EOF\n'.encode()
    return b
review_started = threading.Event()
release_review = threading.Event()
stall_review = threading.Event()

class Stub(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_POST(self):
        if self.headers.get('Transfer-Encoding','').lower()=='chunked':
            data=b''
            while True:
                size=int(self.rfile.readline().strip().split(b';')[0],16)
                if not size: self.rfile.readline(); break
                data+=self.rfile.read(size); self.rfile.read(2)
        else: data=self.rfile.read(int(self.headers['Content-Length']))
        req=json.loads(data)
        kind=req.get('text',{}).get('format',{}).get('name')
        if kind=='note_review' and stall_review.is_set():
            review_started.set()
            release_review.wait(30)
        if kind == 'note_document':
            blocks = [
                dict(type='paragraph', heading=None, text='Işık, çığ, öğüt, Şule, ıslak ve ölçüm.', latex=None, items=[]),
                dict(type='equation', heading=None, text=None, latex='x^2 + 2x + 1 = 0', items=[]),
            ]
            obj = dict(title='İşaretler ve Ölçüm', subtitle=None, introduction=None,
                       sections=[dict(heading='İkinci Dereceden Denklem', blocks=blocks)])
        else:
            assert kind == 'note_review', kind
            obj=dict(isTechnicallyValid=True,readability=70,courseMatch=70,departmentMatch=70,
                     contentCompleteness=70,originalityAndReliability=70,confidenceScore=95,
                     summary='Isolated QA manual review',findings=[],detectedCourse='Analiz',
                     detectedDepartment='Matematik')
        raw=json.dumps(dict(output=[dict(type='message',content=[dict(type='output_text',text=json.dumps(obj,ensure_ascii=False))])])).encode()
        self.send_response(200); self.send_header('Content-Type','application/json'); self.send_header('Content-Length',str(len(raw))); self.end_headers()
        try: self.wfile.write(raw)
        except (BrokenPipeError, ConnectionResetError): pass

def wait_for(action, description, seconds=25):
    deadline=time.monotonic()+seconds
    while time.monotonic()<deadline:
        try:
            value=action()
            if value: return value
        except (OSError, urllib.error.URLError):
            pass
        time.sleep(.2)
    raise AssertionError(description)

def lookup(kind, search, **kwargs):
    records=api('/api/academic/'+kind+'?'+urllib.parse.urlencode(dict(search=search,**kwargs)))
    assert records, (kind, search)
    return records[0]['id']

def run():
    global base
    root=Path(__file__).resolve().parents[1]
    api_source=root/'backend'/'NotMarket.Api'
    assembly=api_source/'bin'/'Release'/'net10.0'/'NotMarket.Api.dll'
    with socket.socket() as listener:
        listener.bind(('127.0.0.1',0))
        port=listener.getsockname()[1]
    base=f'http://127.0.0.1:{port}'
    db_port=int(os.environ.get('NOTMARK_QA_DB_PORT','55432'))
    admin_email='admin@example.invalid'
    admin_password=secrets.token_hex(20)
    workers=[]
    with ThreadingHTTPServer(('127.0.0.1',0),Stub) as stub, tempfile.TemporaryDirectory() as work:
        threading.Thread(target=stub.serve_forever,daemon=True).start()
        # Only a disposable local Postgres service is supported. Never read
        # deployment connection strings or API keys for these tests.
        compiler = os.environ.get('NOTMARK_QA_TECTONIC')
        if not compiler:
            # CI uses a deterministic fixture; locally the same test can run
            # against an installed Tectonic by setting NOTMARK_QA_TECTONIC.
            fixture = Path(work)/'tectonic-fixture'
            fixture.write_text(f"#!{sys.executable}\nimport pathlib, sys\n"
                               f"pathlib.Path(sys.argv[-1]).with_suffix('.pdf').write_bytes({pdf('compiler-output')!r})\n")
            fixture.chmod(0o700)
            compiler = str(fixture)
        env=dict(os.environ,
            ASPNETCORE_ENVIRONMENT='Development', DOTNET_ENVIRONMENT='Development',
            ASPNETCORE_URLS=base, OpenAI__ApiKey='local-stub-not-a-secret',
            OpenAI__BaseUrl=f'http://127.0.0.1:{stub.server_port}/',
            ConnectionStrings__DefaultConnection=f'Host=127.0.0.1;Port={db_port};Database=notmark_regression;Username=postgres;Password=notmark-ci-local-only',
            Jwt__Key=secrets.token_hex(40), SeedAdmin__Email=admin_email,
            SeedAdmin__Password=admin_password, SeedAdmin__DisplayName='NotMark QA',
            DatabaseInitialization__SeedDemoDataOnStartup='false',
            NotePdfGeneration__Enabled='true', NotePdfGeneration__CompilerPath=compiler,
            LocalStorage__BasePath=work)
        # Unix build output is in a disposable checkout on CI; the runtime files are
        # isolated further by using a separate extracted working directory.
        import shutil
        app=Path(work)/'app'
        shutil.copytree(assembly.parent,app)
        def start():
            logfile=Path(work)/f'api-{len(workers)}.log'
            with logfile.open('wb') as log:
                child=subprocess.Popen([os.environ.get('DOTNET_HOST','dotnet'),str(app/assembly.name)],
                                       cwd=app,env=env,stdout=log,stderr=subprocess.STDOUT)
            workers.append(child)
            try:
                wait_for(lambda: api('/health/note-request-lifecycle')['status']=='ok','API did not start')
            except Exception:
                print(logfile.read_text()[-8000:],file=sys.stderr)
                raise
            return child
        try:
            proc=start()
            uni=lookup('universities','marmara')
            unit=lookup('units','fen fakültesi',universityId=uni)
            prog=lookup('programs','matematik',academicUnitId=unit)
            admin=api('/api/auth/admin/login',dict(email=admin_email,password=admin_password))['accessToken']
            def student(name):
                email=f'qa-{name}-{secrets.token_hex(3)}@example.com'
                pw=secrets.token_hex(16)+'Qa1!'
                api('/api/auth/student/register',dict(firstName='NotMark',lastName=name,email=email,password=pw,
                    confirmPassword=pw,informationConfirmed=True,privacyNoticeAcknowledged=True))
                token=api('/api/auth/student/login',dict(email=email,password=pw))['accessToken']
                fields=dict(UniversityId=uni,AcademicUnitId=unit,AcademicProgramId=prog,
                            DocumentIssueDate=datetime.datetime.now(datetime.timezone.utc).date().isoformat(),Document=pdf(email))
                err=api('/api/student/verifications',token=token,form=dict(fields,Document=fields['Document'][:61]),ok=(400,))
                assert 'PDF açılamadı' in err['message']
                ver=api('/api/student/verifications',token=token,form=fields)
                api('/api/admin/verifications/'+ver['id']+'/decision',dict(approve=True,reviewNote='Synthetic QA'),admin)
                return token,ver['id']
            seller,_=student('Seller')
            buyer,verification=student('Buyer')
            rq=api('/api/student/note-requests',dict(verificationId=verification,classLevel=2,courseName='Analiz',
                topic='İşaretler ve Ölçüm',contentType='NoteOnly'),buyer)
            assert any(x['id']==rq['id'] for x in api('/api/student/note-requests/marketplace',token=seller))
            submit='/api/student/note-submissions'
            fields=dict(RequestId=rq['id'],Title='İşaretler ve Ölçüm',Document=pdf('course-notes'))
            api(submit,token=seller,form=dict(fields,Document=fields['Document'][:61]),ok=(400,))
            stall_review.set()
            note=api(submit,token=seller,form=fields,ok=(202,))
            assert review_started.wait(15),'Review worker did not start'
            detail=submit+'/'+note['id']
            assert api(detail,token=seller)['status']=='AiReview'
            api(detail,token=buyer,ok=(404,))
            # Abrupt process loss bypasses normal graceful cancellation.
            proc.kill()
            proc.wait(timeout=10)
            stall_review.clear()
            release_review.set()
            start()
            wait_for(lambda: api(detail,token=seller)['status']=='ManualReview',
                     'Interrupted review did not resume')
            api('/api/admin/notes/'+note['id']+'/decision',
                dict(approve=True,reviewNote='QA',salePrice=rq['suggestedMinPrice']),admin)
            wait_for(lambda: api(detail,token=seller).get('generatedPdfAvailable'),
                     'PDF was not produced')
            result=api(detail+'/generated-document',token=seller)
            assert result.startswith(b'%PDF-')

            order=api('/api/orders',dict(noteSubmissionId=note['id']),buyer)
            assert order['status']=='PendingPayment'
            order_path='/api/orders/'+order['id']
            api(order_path+'/cancel',data={},token=seller,ok=(404,))
            api(order_path+'/cancel',data={},token=buyer,ok=(204,))
            api(order_path+'/cancel',data={},token=buyer,ok=(204,))
            assert api(order_path,token=buyer)['status']=='Cancelled'
            api(order_path+'/download',token=buyer,ok=(403,))
            second=api('/api/orders',dict(noteSubmissionId=note['id']),buyer)
            assert second['status']=='PendingPayment' and second['id']!=order['id']
            print('PASS: PDF generation and buyer-only unpaid cancellation; reorder succeeds')
            print('PASS: clean startup, catalog, student verification, valid/truncated PDF, access, interrupted review recovery')
        finally:
            for proc in workers:
                if proc.poll() is None:
                    proc.terminate()
                    try: proc.wait(timeout=10)
                    except subprocess.TimeoutExpired:
                        proc.kill()
                        proc.wait()

if __name__=='__main__':
    run()
