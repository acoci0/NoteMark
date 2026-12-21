import urllib.request as u, urllib.error, urllib.parse, json, datetime, os, time, secrets, threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import subprocess, tempfile, socket, sys, re, zlib, uuid

def api(path, data=None, token=None, form=None, ok=(200,201,202,204), method=None, headers=None, origin=None):
    h=dict(headers or {})
    if token: h['Authorization']='Bearer '+token
    if data is not None: h['Content-Type']='application/json'; data=json.dumps(data).encode()
    if form is not None:
        h['Content-Type']='multipart/form-data; boundary=NotMarkSmoke'
        data=b''
        for k,v in form.items():
            data+=b'--NotMarkSmoke\r\n'+f'Content-Disposition: form-data; name="{k}"'.encode()
            data+=(b'; filename="qa-synthetic.pdf"\r\nContent-Type: application/pdf\r\n\r\n'+v if isinstance(v,bytes) else b'\r\n\r\n'+str(v).encode())+b'\r\n'
        data+=b'--NotMarkSmoke--\r\n'
    try: r=u.urlopen(u.Request((origin or base)+path,data,h,method=method),timeout=20)
    except urllib.error.HTTPError as e: r=e
    with r: status=r.code; raw=r.read()
    assert status in ok,(path,status,raw[:700])
    if raw and raw[:1] in (b'{',b'['): raw=json.loads(raw)
    return raw
def pdf(label="source", pages=1):
    kids=" ".join(f"{4+2*i} 0 R" for i in range(pages))
    objs=[b'<< /Type /Catalog /Pages 2 0 R >>',
          f'<< /Type /Pages /Kids [{kids}] /Count {pages} >>'.encode(),
          b'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>']
    for i in range(pages):
        stream=f'BT /F1 18 Tf 72 720 Td (NotMark synthetic QA - {label} page {i+1}) Tj ET'.encode()
        objs.extend([f'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents {5+2*i} 0 R >>'.encode(),
            b'<< /Length '+str(len(stream)).encode()+b' >>\nstream\n'+stream+b'\nendstream'])
    b=b'%PDF-1.4\n'; offsets=[]
    for i,o in enumerate(objs,1):
        offsets.append(len(b)); b+=f'{i} 0 obj\n'.encode()+o+b'\nendobj\n'
    n=len(objs)+1
    x=len(b); b+=f'xref\n0 {n}\n0000000000 65535 f \n'.encode()+b''.join(f'{k:010} 00000 n \n'.encode() for k in offsets)+f'trailer\n<< /Size {n} /Root 1 0 R >>\nstartxref\n{x}\n%%EOF\n'.encode()
    return b
review_started = threading.Event()
release_review = threading.Event()
stall_review = threading.Event()
review_calls = []
pdf_obs_mode = None
pdf_obs_calls = []
pdf_obs_secret = "NOTMARK_SYNTHETIC_PRIVATE_OBS_91742"

review_calls_lock = threading.Lock()

def review_call_count():
    with review_calls_lock:
        return len(review_calls)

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
        if kind=='note_review':
            with review_calls_lock: review_calls.append(time.monotonic())
            if stall_review.is_set():
                review_started.set()
                release_review.wait(30)
        if kind == 'note_document' and pdf_obs_mode is not None:
            mode = pdf_obs_mode
            pdf_obs_calls.append(mode)

            if mode == "invalid_json":
                status = 200
                raw = b'{"output":'
            elif mode == "response_error":
                status = 200
                raw = json.dumps({
                    "error": {"message": pdf_obs_secret}
                }).encode()
            elif mode == "refusal":
                status = 200
                raw = json.dumps({
                    "output": [{
                        "type": "message",
                        "content": [{
                            "type": "refusal",
                            "refusal": pdf_obs_secret
                        }]
                    }]
                }).encode()
            elif mode == "incomplete":
                status = 200
                raw = json.dumps({
                    "status": "incomplete",
                    "output": [],
                    "incomplete_details": {
                        "reason": pdf_obs_secret
                    }
                }).encode()
            else:
                status = int(mode)
                raw = json.dumps({
                    "error": {"message": pdf_obs_secret}
                }).encode()

            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            try:
                self.wfile.write(raw)
            except (BrokenPipeError, ConnectionResetError):
                pass
            return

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
    global base, pdf_obs_mode
    root=Path(__file__).resolve().parents[1]
    api_source=root/'backend'/'NotMarket.Api'
    assembly=api_source/'bin'/'Release'/'net10.0'/'NotMarket.Api.dll'
    with socket.socket() as listener:
        listener.bind(('127.0.0.1',0))
        port=listener.getsockname()[1]
    base=f'http://127.0.0.1:{port}'
    db_port=int(os.environ.get('NOTMARK_QA_DB_PORT','55432'))
    def sql(statement, **params):
        args=['psql','-h','127.0.0.1','-p',str(db_port),'-U','postgres','-d','notmark_regression',
              '-X','-At','-v','ON_ERROR_STOP=1']
        for k,v in params.items():
            args.extend(['-v', f'{k}={uuid.UUID(v)}'])
        return subprocess.check_output(args,input=statement, text=True,
            env=dict(os.environ,PGPASSWORD='notmark-ci-local-only'),timeout=10).strip()
    admin_email='admin@example.invalid'
    admin_password=secrets.token_hex(20)
    workers=[]
    with ThreadingHTTPServer(('127.0.0.1',0),Stub) as stub, tempfile.TemporaryDirectory() as work:
        threading.Thread(target=stub.serve_forever,daemon=True).start()
        # Only a disposable local Postgres service is supported. Never read
        # deployment connection strings or API keys for these tests.
        compiler = os.environ.get('NOTMARK_QA_TECTONIC')
        fixture_mode = not compiler
        fail_marker = Path(work)/"fail-pdf"
        single_page_marker = Path(work)/"single-page-pdf"
        pause_marker = Path(work)/"pause-pdf"
        if fixture_mode:
            # CI uses a deterministic fixture; locally the same test can run
            # against an installed Tectonic by setting NOTMARK_QA_TECTONIC.
            fixture = Path(work)/'tectonic-fixture'
            fixture.write_text(f"#!{sys.executable}\nimport pathlib, sys, time\n"
                               f"while pathlib.Path({str(pause_marker)!r}).exists(): time.sleep(0.1)\n"
                              f"if pathlib.Path({str(fail_marker)!r}).exists(): sys.exit(1)\n"
                               f"content = {pdf('compiler-output',1)!r} if pathlib.Path({str(single_page_marker)!r}).exists() else {pdf('compiler-output',3)!r}\n"
                               f"pathlib.Path(sys.argv[-1]).with_suffix('.pdf').write_bytes(content)\n")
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
            LocalStorage__BasePath=work,
            NoteReviewLease__Seconds='6', NoteReviewLease__PollSeconds='1')
        # Unix build output is in a disposable checkout on CI; the runtime files are
        # isolated further by using a separate extracted working directory.
        import shutil
        app=Path(work)/'app'
        shutil.copytree(assembly.parent,app)
        def start(origin=None):
            origin=origin or base
            logfile=Path(work)/f'api-{len(workers)}.log'
            with logfile.open('wb') as log:
                child=subprocess.Popen([os.environ.get('DOTNET_HOST','dotnet'),str(app/assembly.name)],
                                       cwd=app,env=dict(env,ASPNETCORE_URLS=origin),stdout=log,stderr=subprocess.STDOUT)
            workers.append(child)
            try:
                wait_for(lambda: api('/health/note-request-lifecycle',origin=origin)['status']=='ok','API did not start')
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
            def student(name, age=0):
                email=f'qa-{name}-{secrets.token_hex(3)}@example.com'
                pw=secrets.token_hex(16)+'Qa1!'
                api('/api/auth/student/register',dict(firstName='NotMark',lastName=name,email=email,password=pw,
                    confirmPassword=pw,informationConfirmed=True,privacyNoticeAcknowledged=True, isTestAccount=True))
                token=api('/api/auth/student/login',dict(email=email,password=pw))['accessToken']
                # EG01_HTTP_REGRESSION
                from zoneinfo import ZoneInfo

                today = datetime.datetime.now(
                    ZoneInfo("Europe/Istanbul")
                ).date()

                issued = today - datetime.timedelta(days=age)

                path = '/api/student/verifications'

                fields = dict(
                    UniversityId=uni,
                    AcademicUnitId=unit,
                    AcademicProgramId=prog,
                    DocumentIssueDate=issued.isoformat(),
                    Document=pdf(email)
                )

                def reject(label, payload, status, code):
                    before = api(path, token=token)

                    error = api(
                        path,
                        token=token,
                        form=payload,
                        ok=(status,)
                    )

                    assert error.get('code') == code, (
                        label, error
                    )

                    assert error.get('message'), (
                        label, error
                    )

                    assert set(error) == {'code', 'message'}, (
                        label, error
                    )

                    after = api(path, token=token)

                    assert before == after, (
                        label, 'Verification records changed'
                    )

                    print(
                        f'PASS HTTP [{name}]: '
                        f'{label} -> {status} {code}'
                    )

                for invalid_age in (31, -1):
                    reject(
                        f'document age={invalid_age}',
                        dict(
                            fields,
                            DocumentIssueDate=(
                                today - datetime.timedelta(
                                    days=invalid_age
                                )
                            ).isoformat()
                        ),
                        400,
                        'INVALID_DOCUMENT_DATE'
                    )

                reject(
                    'malformed date',
                    dict(fields, DocumentIssueDate='invalid'),
                    400,
                    'INVALID_DOCUMENT_DATE'
                )

                reject(
                    'missing date',
                    {
                        k: v for k, v in fields.items()
                        if k != 'DocumentIssueDate'
                    },
                    400,
                    'INVALID_DOCUMENT_DATE'
                )

                reject(
                    'missing PDF',
                    {
                        k: v for k, v in fields.items()
                        if k != 'Document'
                    },
                    400,
                    'INVALID_DOCUMENT'
                )

                reject(
                    'empty PDF',
                    dict(fields, Document=b''),
                    400,
                    'INVALID_DOCUMENT'
                )

                reject(
                    'truncated PDF',
                    dict(fields, Document=fields['Document'][:61]),
                    400,
                    'INVALID_DOCUMENT'
                )

                before = api(path, token=token)

                ver = api(
                    path,
                    token=token,
                    form=fields,
                    ok=(201,)
                )

                after = api(path, token=token)

                assert len(after) == len(before) + 1
                assert sum(
                    x['id'] == ver['id'] for x in after
                ) == 1

                print(
                    f'PASS HTTP [{name}]: '
                    f'valid document age={age} -> 201'
                )

                reject(
                    'duplicate PDF',
                    fields,
                    409,
                    'DUPLICATE_DOCUMENT'
                )

                reject(
                    'pending verification',
                    dict(
                        fields,
                        Document=pdf('pending-' + email)
                    ),
                    409,
                    'PENDING_VERIFICATION'
                )

                api(
                    '/api/admin/verifications/'
                    + ver['id'] + '/decision',
                    dict(
                        approve=True,
                        reviewNote='Synthetic QA'
                    ),
                    admin
                )

                reject(
                    'active verification',
                    dict(
                        fields,
                        Document=pdf('active-' + email)
                    ),
                    409,
                    'ACTIVE_VERIFICATION'
                )

                return token,ver['id']
            seller,seller_verification=student('Seller')
            buyer,verification=student('Buyer', age=30)

            # ACCOUNT_STATUS_HTTP_REGRESSION
            status_path = '/api/student/verifications/account-status'
            verification_path = '/api/student/verifications'

            def status_pass(number, label):
                print(f'PASS AS-HTTP-{number:02}: {label}', flush=True)

            def account_owner(verification_id):
                return sql(
                    """SELECT "UserId" FROM "StudentVerifications"
                    WHERE "Id"=:'id'::uuid;""",
                    id=verification_id
                )

            seller_id = account_owner(seller_verification)
            buyer_id = account_owner(verification)

            assert seller_id != buyer_id

            def set_account_status(user_id, status):
                assert status in ('Active', 'Suspended', 'Closed')
                sql(
                    f"""UPDATE "Users" SET "Status"='{status}'
                    WHERE "Id"=:'id'::uuid;""",
                    id=user_id
                )

            def database_snapshot():
                tables = sql("""
                    SELECT quote_ident(tablename)
                    FROM pg_tables
                    WHERE schemaname='public'
                    ORDER BY tablename;
                """).splitlines()

                assert tables

                result = {}

                for table in tables:
                    result[table] = sql(
                        f"""SELECT count(*)::text || ':' ||
                        md5(COALESCE(
                            string_agg(
                                row_to_json(t)::text,
                                ',' ORDER BY row_to_json(t)::text
                            ), ''
                        ))
                        FROM public.{table} t;"""
                    )

                return result

            def account_snapshot(user_id):
                return sql(
                    """SELECT row_to_json(u)::text FROM "Users" u
                    WHERE "Id"=:'id'::uuid;""",
                    id=user_id
                )

            assert api(status_path, token=seller) == {
                'accountStatus': 'Active'
            }
            status_pass(1, 'Valid student JWT')

            api(status_path, ok=(401,))
            status_pass(2, 'Anonymous request denied')

            api(status_path, token='invalid.jwt.token', ok=(401,))
            status_pass(3, 'Invalid JWT denied')

            api(status_path, token=admin, ok=(403,))
            status_pass(4, 'Admin role denied')

            assert api(status_path, token=buyer) == {
                'accountStatus': 'Active'
            }
            status_pass(5, 'Active account status')

            try:
                set_account_status(seller_id, 'Suspended')

                assert api(status_path, token=seller) == {
                    'accountStatus': 'Suspended'
                }
                status_pass(6, 'Existing JWT sees suspended status')

                set_account_status(seller_id, 'Closed')

                assert api(status_path, token=seller) == {
                    'accountStatus': 'Closed'
                }
                status_pass(7, 'Existing JWT sees closed status')

                assert api(
                    status_path + '?userId=' + seller_id,
                    token=buyer
                ) == {'accountStatus': 'Active'}

                status_pass(8, 'Foreign user identifier ignored')

                before = account_snapshot(seller_id)
                assert before

                database_before = database_snapshot()

                for _ in range(3):
                    assert api(status_path, token=seller) == {
                        'accountStatus': 'Closed'
                    }

                assert account_snapshot(seller_id) == before

                database_after = database_snapshot()

                assert database_before == database_after, [
                    table for table in database_before
                    if database_before[table] != database_after.get(table)
                ]

                status_pass(9, 'All application table contents remain unchanged')

                request = u.Request(
                    base + status_path,
                    headers={'Authorization': 'Bearer ' + seller}
                )

                with u.urlopen(request, timeout=20) as response:
                    assert response.status == 200
                    cache = response.headers.get(
                        'Cache-Control', ''
                    ).lower()

                    assert 'no-store' in cache, cache

                status_pass(10, 'Cache-Control no-store')

                qa_email = (
                    'qa-account-status-' +
                    secrets.token_hex(8) +
                    '@example.invalid'
                )

                qa_password = secrets.token_hex(16) + 'Qa1!'

                api(
                    '/api/auth/admin/test-student/register',
                    dict(
                        firstName='Account',
                        lastName='Status',
                        email=qa_email,
                        password=qa_password,
                        confirmPassword=qa_password,
                        informationConfirmed=True,
                        privacyNoticeAcknowledged=True
                    ),
                    admin,
                    ok=(201,)
                )

                credentials = dict(
                    email=qa_email,
                    password=qa_password
                )

                login = api(
                    '/api/auth/student/login',
                    credentials
                )

                qa_id = login['student']['id']

                assert login['accessToken']

                try:
                    set_account_status(qa_id, 'Suspended')

                    api(
                        '/api/auth/student/login',
                        credentials,
                        ok=(401,)
                    )

                    set_account_status(qa_id, 'Active')

                    restored = api(
                        '/api/auth/student/login',
                        credentials
                    )

                    assert restored['student']['id'] == qa_id
                    assert restored['accessToken']

                finally:
                    set_account_status(qa_id, 'Active')

                status_pass(
                    11,
                    'Correct password denied while suspended; '
                    'active login restored'
                )

            finally:
                set_account_status(seller_id, 'Active')

            records = api(verification_path, token=seller)

            assert isinstance(records, list)
            assert any(
                item['id'] == seller_verification
                for item in records
            )

            status_pass(12, 'Existing verification array preserved')

            print('ACCOUNT STATUS HTTP: 12/12 PASSED', flush=True)

            # SV02_HTTP_REGRESSION
            from contextlib import contextmanager

            @contextmanager
            def expired_verification(verification_id):
                original = sql(
                    """SELECT COALESCE("ExpiresAt"::text, 'NULL')
                       FROM "StudentVerifications"
                       WHERE "Id"=:'id'::uuid;""",
                    id=verification_id
                )

                assert original

                restored = (
                    "NULL" if original == "NULL"
                    else "'" + datetime.datetime.fromisoformat(
                        original
                    ).isoformat() + "'::timestamptz"
                )

                sql(
                    """UPDATE "StudentVerifications"
                       SET "ExpiresAt"=now()-interval '1 day'
                       WHERE "Id"=:'id'::uuid;""",
                    id=verification_id
                )

                try:
                    yield
                finally:
                    sql(
                        'UPDATE "StudentVerifications" '
                        'SET "ExpiresAt"=' + restored +
                        """ WHERE "Id"=:'id'::uuid;""",
                        id=verification_id
                    )

            authorization_path = '/api/student/note-requests'

            test_request = dict(
                verificationId=verification,
                classLevel=2,
                courseName='Analiz',
                topic='SV02 synthetic authorization',
                contentType='NoteOnly'
            )

            request_count = sql(
                'SELECT count(*) FROM "NoteRequests";'
            )

            api(
                authorization_path,
                dict(test_request,
                     verificationId=seller_verification),
                buyer,
                ok=(403,)
            )

            print(
                'PASS SV02 HTTP 01: foreign verification ID denied'
            )

            with expired_verification(verification):
                api(
                    authorization_path,
                    test_request,
                    buyer,
                    ok=(403,)
                )

                print(
                    'PASS SV02 HTTP 02: expired buyer request denied'
                )

            assert sql(
                'SELECT count(*) FROM "NoteRequests";'
            ) == request_count

            print(
                'PASS SV02 HTTP 03: rejected requests created no rows'
            )

            # SV03_HTTP_CANONICAL_CREATION
            canonical_scope = sql(
                """SELECT "UniversityId"::text || '|' ||
                          "AcademicUnitId"::text || '|' ||
                          "AcademicProgramId"::text
                   FROM "StudentVerifications"
                   WHERE "Id"=:'id'::uuid;""",
                id=verification
            ).split('|')

            assert len(canonical_scope) == 3

            canonical_uni, canonical_unit, canonical_program = (
                canonical_scope
            )

            assert canonical_uni == uni
            assert canonical_unit == unit
            assert canonical_program == prog

            before_canonical = sql(
                'SELECT count(*) FROM "NoteRequests";'
            )

            # A legacy verification with incomplete canonical IDs
            # cannot authorize a new request.
            sql(
                """UPDATE "StudentVerifications"
                   SET "AcademicProgramId"=NULL
                   WHERE "Id"=:'id'::uuid;""",
                id=verification
            )

            try:
                api(
                    authorization_path,
                    test_request,
                    buyer,
                    ok=(403,)
                )

                print(
                    'PASS SV03 HTTP 01: incomplete canonical scope denied'
                )

            finally:
                sql(
                    """UPDATE "StudentVerifications"
                       SET "AcademicProgramId"=:'program'::uuid
                       WHERE "Id"=:'id'::uuid;""",
                    id=verification,
                    program=canonical_program
                )

            # Individual foreign keys may be valid while
            # the combined academic hierarchy is invalid.
            other_unit = sql(
                """SELECT "Id"::text
                   FROM "AcademicUnits"
                   WHERE "Id"<>:'unit'::uuid
                   ORDER BY "Id"
                   LIMIT 1;""",
                unit=canonical_unit
            )

            assert other_unit, "Second academic unit required"

            sql(
                """UPDATE "StudentVerifications"
                   SET "AcademicUnitId"=:'unit'::uuid
                   WHERE "Id"=:'id'::uuid;""",
                id=verification,
                unit=other_unit
            )

            try:
                api(
                    authorization_path,
                    test_request,
                    buyer,
                    ok=(403,)
                )

                print(
                    'PASS SV03 HTTP 02: inconsistent hierarchy denied'
                )

            finally:
                sql(
                    """UPDATE "StudentVerifications"
                       SET "AcademicUnitId"=:'unit'::uuid
                       WHERE "Id"=:'id'::uuid;""",
                    id=verification,
                    unit=canonical_unit
                )

            assert sql(
                'SELECT count(*) FROM "NoteRequests";'
            ) == before_canonical

            print(
                'PASS SV03 HTTP 03: invalid scope created no request'
            )

            rq=api('/api/student/note-requests',dict(verificationId=verification,classLevel=2,courseName='Analiz',
                topic='İşaretler ve Ölçüm',contentType='NoteOnly',priority='Urgent'),buyer)
            assert any(x['id']==rq['id'] for x in api('/api/student/note-requests/marketplace',token=seller))
            request_path='/api/student/note-requests'

            stored_scope = sql(
                """SELECT "UniversityId"::text || '|' ||
                          "AcademicUnitId"::text || '|' ||
                          "AcademicProgramId"::text
                   FROM "NoteRequests"
                   WHERE "Id"=:'id'::uuid;""",
                id=rq['id']
            ).split('|')

            assert stored_scope == canonical_scope

            print(
                'PASS SV03 HTTP 04: canonical scope persisted correctly'
            )

            with expired_verification(seller_verification):
                board = api(
                    request_path+'/marketplace',
                    token=seller
                )

                assert not any(
                    x['id'] == rq['id'] for x in board
                )

                print(
                    'PASS SV02 HTTP 04: expired seller marketplace hidden'
                )

            assert any(
                x['id'] == rq['id']
                for x in api(
                    request_path+'/marketplace',
                    token=seller
                )
            )

            print(
                'PASS SV02 HTTP 05: marketplace restored'
            )

            # SV03_HTTP_CANONICAL_MARKETPLACE

            def marketplace_contains_request():
                return any(
                    item['id'] == rq['id']
                    for item in api(
                        request_path + '/marketplace',
                        token=seller
                    )
                )

            assert marketplace_contains_request()

            @contextmanager
            def temporary_seller_scope(scope_sql, **params):
                sql(
                    'UPDATE "StudentVerifications" SET '
                    + scope_sql
                    + """ WHERE "Id"=:'id'::uuid;""",
                    id=seller_verification,
                    **params
                )
                try:
                    yield
                finally:
                    sql(
                        """UPDATE "StudentVerifications"
                           SET "UniversityId"=:'university'::uuid,
                               "AcademicUnitId"=:'unit'::uuid,
                               "AcademicProgramId"=:'program'::uuid
                           WHERE "Id"=:'id'::uuid;""",
                        id=seller_verification,
                        university=canonical_uni,
                        unit=canonical_unit,
                        program=canonical_program
                    )

            # Display names are not authorization credentials.
            sql(
                """UPDATE "NoteRequests"
                   SET "UniversityName"='Renamed synthetic university',
                       "DepartmentName"='Renamed synthetic program'
                   WHERE "Id"=:'id'::uuid;""",
                id=rq['id']
            )

            try:
                assert marketplace_contains_request()

                print(
                    'PASS SV03 HTTP 05: display name independence'
                )
            finally:
                sql(
                    """UPDATE "NoteRequests" r
                       SET "UniversityName"=v."UniversityName",
                           "DepartmentName"=v."DepartmentName"
                       FROM "StudentVerifications" v
                       WHERE r."Id"=:'id'::uuid
                         AND v."Id"=:'verification'::uuid;""",
                    id=rq['id'],
                    verification=verification
                )

            # A different faculty containing a program
            # with the exact same display name.
            duplicate_unit = str(uuid.uuid4())
            duplicate_program = str(uuid.uuid4())

            sql(
                """INSERT INTO "AcademicUnits"
                   ("Id", "UniversityId", "Name",
                    "NormalizedName", "UnitType",
                    "IsActive", "CreatedAt")
                   VALUES
                   (:'id'::uuid, :'university'::uuid,
                    'Synthetic SV03 Faculty',
                    'SYNTHETIC SV03 FACULTY',
                    'Faculty', true, now());""",
                id=duplicate_unit,
                university=canonical_uni
            )

            sql(
                """INSERT INTO "AcademicPrograms"
                   ("Id", "AcademicUnitId", "Name",
                    "NormalizedName", "IsActive",
                    "IsSelectable", "CreatedAt")
                   SELECT :'id'::uuid, :'unit'::uuid,
                          "Name", "NormalizedName",
                          true, true, now()
                   FROM "AcademicPrograms"
                   WHERE "Id"=:'program'::uuid;""",
                id=duplicate_program,
                unit=duplicate_unit,
                program=canonical_program
            )

            with temporary_seller_scope(
                """"AcademicUnitId"=:'unit'::uuid,
                   "AcademicProgramId"=:'program'::uuid""",
                unit=duplicate_unit,
                program=duplicate_program
            ):
                assert not marketplace_contains_request()

                print(
                    'PASS SV03 HTTP 06: same name different program denied'
                )

            with temporary_seller_scope(
                '"AcademicProgramId"=NULL'
            ):
                assert not marketplace_contains_request()

                print(
                    'PASS SV03 HTTP 07: incomplete seller scope denied'
                )

            with temporary_seller_scope(
                """"AcademicUnitId"=:'unit'::uuid""",
                unit=duplicate_unit
            ):
                assert not marketplace_contains_request()

                print(
                    'PASS SV03 HTTP 08: inconsistent seller hierarchy denied'
                )

            # Unresolved historical requests remain in storage
            # but cannot create new marketplace access.
            sql(
                """UPDATE "NoteRequests"
                   SET "UniversityId"=NULL,
                       "AcademicUnitId"=NULL,
                       "AcademicProgramId"=NULL
                   WHERE "Id"=:'id'::uuid;""",
                id=rq['id']
            )

            try:
                assert not marketplace_contains_request()

                print(
                    'PASS SV03 HTTP 09: unresolved legacy request hidden'
                )

                assert api(
                    request_path + '/' + rq['id'],
                    token=buyer
                )['id'] == rq['id']

            finally:
                sql(
                    """UPDATE "NoteRequests"
                       SET "UniversityId"=:'university'::uuid,
                           "AcademicUnitId"=:'unit'::uuid,
                           "AcademicProgramId"=:'program'::uuid
                       WHERE "Id"=:'id'::uuid;""",
                    id=rq['id'],
                    university=canonical_uni,
                    unit=canonical_unit,
                    program=canonical_program
                )

            assert marketplace_contains_request()

            print(
                'PASS SV03 HTTP 10: canonical marketplace access restored'
            )

            # SV03_HTTP_CANONICAL_SUBMISSIONS

            canonical_submit = '/api/student/note-submissions'

            canonical_fields = dict(
                RequestId=rq['id'],
                Title='SV03 synthetic upload',
                Document=pdf('sv03-canonical-upload')
            )

            before_submissions = sql(
                'SELECT count(*) FROM "NoteSubmissions";'
            )

            before_attempts = sql(
                'SELECT count(*) FROM "NoteSubmissionAttempts";'
            )

            def original_files():
                return {
                    str(path)
                    for directory in (
                        app / 'App_Data' / 'notes' / 'original',
                        Path(work) / 'notes' / 'original'
                    )
                    for path in directory.rglob('*.pdf')
                }

            before_files = original_files()

            def denied_canonical_upload():
                key = str(uuid.uuid4())

                api(
                    canonical_submit,
                    token=seller,
                    form=canonical_fields,
                    headers={'Idempotency-Key': key},
                    ok=(403,)
                )

                attempt = (
                    canonical_submit
                    + '/attempts/' + rq['id']
                    + '/' + key
                )

                assert api(
                    attempt, token=seller
                ) == {'state': 'unknown'}

                return attempt

            with temporary_seller_scope(
                """"AcademicUnitId"=:'unit'::uuid,
                   "AcademicProgramId"=:'program'::uuid""",
                unit=duplicate_unit,
                program=duplicate_program
            ):
                attempt = denied_canonical_upload()

                print(
                    'PASS SV03 HTTP 11: same name different program upload denied'
                )

                assert api(
                    attempt + '/close',
                    token=seller,
                    method='POST'
                ) == {'state': 'unknown'}

                print(
                    'PASS SV03 HTTP 12: unauthorized attempt close denied'
                )

            with temporary_seller_scope(
                '"AcademicProgramId"=NULL'
            ):
                denied_canonical_upload()

                print(
                    'PASS SV03 HTTP 13: incomplete seller scope upload denied'
                )

            with temporary_seller_scope(
                """"AcademicUnitId"=:'unit'::uuid""",
                unit=duplicate_unit
            ):
                denied_canonical_upload()

                print(
                    'PASS SV03 HTTP 14: inconsistent hierarchy upload denied'
                )

            sql(
                """UPDATE "NoteRequests"
                   SET "UniversityId"=NULL,
                       "AcademicUnitId"=NULL,
                       "AcademicProgramId"=NULL
                   WHERE "Id"=:'id'::uuid;""",
                id=rq['id']
            )

            try:
                denied_canonical_upload()

                print(
                    'PASS SV03 HTTP 15: unresolved legacy request upload denied'
                )

            finally:
                sql(
                    """UPDATE "NoteRequests"
                       SET "UniversityId"=:'university'::uuid,
                           "AcademicUnitId"=:'unit'::uuid,
                           "AcademicProgramId"=:'program'::uuid
                       WHERE "Id"=:'id'::uuid;""",
                    id=rq['id'],
                    university=canonical_uni,
                    unit=canonical_unit,
                    program=canonical_program
                )

            assert sql(
                'SELECT count(*) FROM "NoteSubmissions";'
            ) == before_submissions

            assert sql(
                'SELECT count(*) FROM "NoteSubmissionAttempts";'
            ) == before_attempts

            assert original_files() == before_files

            print(
                'PASS SV03 HTTP 16: denied uploads created no rows, attempts or files'
            )

            sql(
                """DELETE FROM "AcademicPrograms"
                   WHERE "Id"=:'id'::uuid;""",
                id=duplicate_program
            )

            sql(
                """DELETE FROM "AcademicUnits"
                   WHERE "Id"=:'id'::uuid;""",
                id=duplicate_unit
            )

            dated=dict(verificationId=verification,classLevel=2,courseName='Analiz',contentType='NoteOnly')
            single=api(request_path,dict(dated,lessonDateFrom='2026-10-05'),buyer)
            date_range=api(request_path,dict(dated,lessonDateFrom='2026-10-05',lessonDateTo='2026-10-09'),buyer)
            assert single['lessonDateFrom']=='2026-10-05' and single['lessonDateTo'] is None
            assert date_range['lessonDateTo']=='2026-10-09' and '05.10.2026' in date_range['topic'] and '09.10.2026' in date_range['topic']
            stored_range=api(request_path+'/'+date_range['id'],token=buyer)
            for key in ('id','courseName','topic','lessonDateFrom','lessonDateTo','contentType','lifecycleStatus'):
                assert stored_range[key]==date_range[key], key
            # The create response uses .NET ticks, while Postgres stores microseconds.
            created=datetime.datetime.fromisoformat(date_range['createdAt'])
            stored=datetime.datetime.fromisoformat(stored_range['createdAt'])
            assert abs((created-stored).total_seconds()) < 0.001
            board=api(request_path+'/marketplace',token=seller)
            assert {single['id'],date_range['id']}.issubset({r['id'] for r in board})
            assert next(r for r in board if r['id']==date_range['id'])['topic']==date_range['topic']
            api(request_path,dict(dated,topic='Analiz',lessonDateFrom='2026-10-05'),buyer,ok=(400,))
            api(request_path,dict(dated,lessonDateTo='2026-10-09'),buyer,ok=(400,))
            api(request_path,dict(dated,lessonDateFrom='2026-10-09',lessonDateTo='2026-10-05'),buyer,ok=(400,))
            api(request_path,dict(dated,lessonDateFrom='2026-10-05',lessonDateTo='2026-10-05'),buyer,ok=(400,))
            api(request_path,dict(dated,lessonDateFrom='2026-02-30'),buyer,ok=(400,))
            api(request_path,dated,buyer,ok=(400,))
            print('PASS: topic, single lesson date and inclusive date range; invalid scopes rejected')
            priority=api(request_path,dict(dated,topic='Öncelik QA',priority='Priority'),buyer)
            normal=api(request_path,dict(dated,topic='Normal QA',priority='Normal'),buyer)
            paused=api(request_path,dict(dated,topic='Bekleyen QA',priority='Urgent'),buyer)
            assert api(request_path+'/'+paused['id']+'/lifecycle',dict(status='Paused'),buyer,method='PUT')['lifecycleStatus']=='Paused'
            board=api(request_path+'/marketplace',token=seller)
            order_ids=[r['id'] for r in board]
            assert order_ids.index(priority['id']) < order_ids.index(rq['id']) < order_ids.index(normal['id'])
            assert priority['spotlightUntil'] and normal['spotlightUntil'] is None and rq['spotlightUntil'] is None
            tiers=[(normal,'Normal',14,90,140),(rq,'Urgent',7,112.5,175),(priority,'Priority',3,135,210)]
            for req,tier,days,minimum,maximum in tiers:
                assert req['priority']==tier
                assert (req['suggestedMinPrice'],req['suggestedMaxPrice'])==(minimum,maximum)
                expires=datetime.datetime.fromisoformat(req['expiresAt'])
                start_date=datetime.datetime.fromisoformat(req['createdAt'])
                assert (expires-start_date).total_seconds()==days*86400
                quote=api(request_path+'/quote?contentType=NoteOnly&priority='+tier,token=buyer)
                assert (quote['min'],quote['max'],quote['durationDays'])==(minimum,maximum,days)
                filtered=api(request_path+'/marketplace?priority='+tier,token=seller)
                assert any(x['id']==req['id'] for x in filtered) and all(x['priority']==tier for x in filtered)
            assert priority['spotlightUntil'] == priority['expiresAt']
            sql("""UPDATE "NoteRequests" SET "CreatedAt"=now()-interval '49 hours',
                        "ExpiresAt"=now()+interval '23 hours' WHERE "Id"=:'id'::uuid;""", id=priority['id'])
            at_49h=api(request_path+'/marketplace',token=seller)[0]
            assert at_49h['id']==priority['id'] and at_49h['spotlightUntil']==at_49h['expiresAt']
            assert datetime.datetime.fromisoformat(at_49h['spotlightUntil']) > datetime.datetime.now(datetime.timezone.utc)
            assert api(request_path+'/quote?contentType=StudyQuestions&questionCount=20&priority=Priority',token=buyer)['min']==162
            api(request_path+'/quote?contentType=NoteOnly',ok=(401,))
            api(request_path+'/marketplace?priority=bad',token=seller,ok=(400,))
            api(request_path,dict(dated,topic='Bozuk QA',priority='bad'),buyer,ok=(400,))
            print('PASS: priority quotes, durations, matching seller filters and board order')
            # C3: real endpoint: every quote must match the persisted request to a cent.
            # decimal.Round in the API uses MidpointRounding.AwayFromZero.
            from decimal import Decimal, ROUND_HALF_UP
            rules={'Normal': Decimal('1'), 'Urgent': Decimal('1.25'), 'Priority': Decimal('1.50')}
            questions={10: Decimal('1'),15: Decimal('1.10'),20: Decimal('1.20'),
                       25: Decimal('1.30'),30: Decimal('1.40')}
            cases=[('NoteOnly',None,Decimal('90'),Decimal('140')),
                   ('DetailedSummary',None,Decimal('100'),Decimal('150'))]
            cases.extend(('StudyQuestions',qty,Decimal('90')*qm,Decimal('140')*qm)
                         for qty,qm in questions.items())
            for tier,tier_factor in rules.items():
                for content,qty,base_min,base_max in cases:
                    params={'contentType':content,'priority':tier}
                    if qty is not None: params['questionCount']=qty
                    quote=api(request_path+'/quote?'+urllib.parse.urlencode(params),token=buyer)
                    fields=dict(dated,topic=f'C3-{tier}-{content}-{qty or 0}',
                                contentType=content,priority=tier)
                    if qty is not None: fields['questionCount']=qty
                    saved=api(request_path,fields,buyer)
                    db_prices=sql("""SELECT "SuggestedMinPrice","SuggestedMaxPrice" FROM "NoteRequests"
                        WHERE "Id"=:'id'::uuid;""",id=saved['id'])
                    saved_db_min,saved_db_max=map(Decimal,db_prices.split('|'))
                    for field,lower,base_amount in (
                        ('min','suggestedMinPrice',base_min),
                        ('max','suggestedMaxPrice',base_max)):
                        expected=(base_amount*tier_factor).quantize(Decimal('0.01'),rounding=ROUND_HALF_UP)
                        actual_quote=Decimal(str(quote[field]))
                        actual_saved=Decimal(str(saved[lower]))
                        actual_db=saved_db_min if field=='min' else saved_db_max
                        assert actual_quote==expected==actual_saved==actual_db, (
                            tier,content,qty,field,expected,actual_quote,actual_saved,actual_db)
            print('PASS: C3 all 21 quote/create cent-rounding combinations')
            progress_path=request_path+'/progress?requestId='+rq['id']
            ready_path=request_path+'/'+rq['id']+'/ready-notes'
            def progress():
                return api(progress_path,token=buyer)[0]
            def updates(user=buyer):
                return [e['kind'] for e in api(request_path+'/progress/updates',token=user) if e['requestId']==rq['id']]
            assert progress()['stage']=='Waiting'
            assert api(ready_path,token=buyer)==[] and updates()==[]
            api(progress_path,token=seller,ok=(404,))
            api(ready_path,token=seller,ok=(404,))
            submit='/api/student/note-submissions'
            fields=dict(RequestId=rq['id'],Title='İşaretler ve Ölçüm',Document=pdf('course-notes'))
            for _ in range(2):
                old=api(submit,token=seller,form=fields,ok=(400,))
                assert old['code']=='idempotency_key_required'
            assert sql('''SELECT count(*) FROM "NoteSubmissions" WHERE "RequestId"=:'id'::uuid''',id=rq['id'])=='0'
            assert not list((app/'App_Data'/'notes'/'original').rglob('*.pdf'))


            with expired_verification(seller_verification):
                api(
                    submit,
                    token=seller,
                    form=fields,
                    headers={
                        'Idempotency-Key': str(uuid.uuid4())
                    },
                    ok=(403,)
                )

                print(
                    'PASS SV02 HTTP 06: expired seller upload denied'
                )

            assert sql(
                """SELECT count(*) FROM "NoteSubmissions"
                   WHERE "RequestId"=:'id'::uuid;""",
                id=rq['id']
            ) == '0'

            assert not list(
                (app/'App_Data'/'notes'/'original').rglob('*.pdf')
            )

            print(
                'PASS SV02 HTTP 07: denied upload created no row or file'
            )

            upload_key=str(uuid.uuid4())
            upload_headers={'Idempotency-Key':upload_key}
            api(submit,token=seller,form=dict(fields,Document=fields['Document'][:61]),ok=(400,),headers=upload_headers)
            print('PASS: legacy keyless POST fails closed before file and row creation')
            stall_review.set()
            sql(
                """UPDATE "StudentVerifications"
                   SET "UniversityName"='Synthetic renamed university',
                       "DepartmentName"='Synthetic renamed department'
                   WHERE "Id"=:'id'::uuid;""",
                id=seller_verification
            )

            try:
                note=api(submit,token=seller,form=fields,ok=(202,),headers=upload_headers)

                print(
                    'PASS SV03 HTTP 17: canonical upload independent of display names'
                )

            finally:
                sql(
                    """UPDATE "StudentVerifications" seller
                       SET "UniversityName"=buyer."UniversityName",
                           "DepartmentName"=buyer."DepartmentName"
                       FROM "StudentVerifications" buyer
                       WHERE seller."Id"=:'seller'::uuid
                         AND buyer."Id"=:'buyer'::uuid;""",
                    seller=seller_verification,
                    buyer=verification
                )
            attempt_path=submit+'/attempts/'+rq['id']+'/'
            result=api(attempt_path+upload_key,token=seller)
            assert result['state']=='saved' and result['submission']['id']==note['id']
            assert api(attempt_path+upload_key,token=buyer)=={'state':'unknown'}
            assert api(submit+'/attempts/'+single['id']+'/'+upload_key,token=seller)=={'state':'unknown'}
            assert api(attempt_path+str(uuid.uuid4()),token=seller)=={'state':'unknown'}
            assert api(submit,token=seller,form=fields,ok=(202,),headers=upload_headers)['id']==note['id']
            assert api('/api/admin/notes/'+note['id']+'/original-document',token=admin)==fields['Document']
            assert sql("""SELECT count(*) FROM "NoteSubmissions" WHERE "RequestId"=:'id'::uuid""",id=rq['id'])=='1'
            print('PASS: regular PDF; exact replay, scope isolation, and byte-identical original')
            assert review_started.wait(15),'Review worker did not start'
            detail=submit+'/'+note['id']
            assert api(detail,token=seller)['status']=='AiReview'
            api(detail,token=buyer,ok=(404,))
            preview_path=ready_path+'/'+note['id']+'/preview-metadata'
            assert progress()['stage']=='Reviewing' and updates()==['Uploaded']
            assert updates(seller)==[]
            api(preview_path,token=buyer,ok=(404,))
            # Two separate deployed processes share only PostgreSQL/storage.
            # This is longer than the lease duration: without renewals the peer
            # would claim the in-flight note and call the AI fixture a second time.
            def lease_state():
                return sql("""SELECT "ReviewLeaseId"::text || ' ' || "ReviewLeaseExpiresAt"::text
                    FROM "NoteSubmissions" WHERE "Id"=:'id'::uuid""",id=note['id']).split(' ',1)
            first_owner, first_expiry=lease_state()
            with socket.socket() as peer_binding:
                peer_binding.bind(('127.0.0.1',0))
                peer_origin=f'http://127.0.0.1:{peer_binding.getsockname()[1]}'
            start(peer_origin)
            until=time.monotonic()+7
            while time.monotonic()<until:
                owner,_=lease_state()
                assert owner==first_owner and review_call_count()==1
                time.sleep(.3)
            assert lease_state()[1]>first_expiry
            assert api(detail,token=seller,origin=peer_origin)['status']=='AiReview'
            print('PASS: PostgreSQL plus two processes; active lease renewed, one AI call')

            # Crash bypasses release/finally. The already-running peer recovers
            # after expiration, without resetting still-owned jobs on startup.
            proc.kill()
            proc.wait(timeout=10)
            stall_review.clear()
            release_review.set()
            base=peer_origin
            wait_for(lambda: api(detail,token=seller)['status']=='ManualReview',
                     'Interrupted review did not resume')
            assert review_call_count()==2
            assert sql("""SELECT count(*) FROM "NoteAiReviews" WHERE "NoteSubmissionId"=:'id'::uuid""",
                       id=note['id'])=='1'
            assert sql("""SELECT ("ReviewLeaseId" IS NULL AND "ReviewLeaseExpiresAt" IS NULL)::text
                FROM "NoteSubmissions" WHERE "Id"=:'id'::uuid""",id=note['id'])=='true'
            print('PASS: abrupt worker loss; surviving peer recovered once and saved one review')
            if fixture_mode: fail_marker.touch()
            decision_route = '/api/admin/notes/'+note['id']+'/decision'
            decision_data = dict(approve=True,reviewNote='QA',salePrice=rq['suggestedMinPrice'])
            decision_test = os.environ.get("NOTMARK_QA_ADMIN_PDF") == "1"
            approval_key = str(uuid.uuid4())
            approval_headers = {'Idempotency-Key': approval_key} if decision_test else None
            first_approval = api(decision_route, decision_data, admin, headers=approval_headers)
            if decision_test:
                assert first_approval['approvalStatus'] == 'approved'
                attempt_path = decision_route.rsplit('/',1)[0]+'/pdf-generation-attempts/'
                seen = api(attempt_path+approval_key, token=admin)
                assert seen['attemptId'] == first_approval['attemptId']
                assert seen['approvalStatus'] == 'approved'
                assert seen['safeReplaySupported'] is True
                unseen = api(attempt_path+str(uuid.uuid4()), token=admin)
                assert unseen['attemptStatus'] == 'unknown' and unseen['safeReplaySupported'] is True
                replay = api(decision_route, decision_data, admin, headers=approval_headers)
                assert replay['attemptId'] == seen['attemptId'] and replay['approvalStatus'] == 'approved'
                mismatch = api(decision_route, dict(decision_data, reviewNote='Different synthetic input'),
                    admin, headers=approval_headers, ok=(409,))
                assert mismatch['errorCode'] == 'idempotency_payload_mismatch'
                wrong_operation = api(decision_route.rsplit('/',1)[0]+'/retry-pdf-generation', {},
                    admin, headers=approval_headers, ok=(409,))
                assert wrong_operation['errorCode'] == 'idempotency_payload_mismatch'
                assert sql('SELECT count(*) FROM "AuditLogs" WHERE "Action"=\'NOTE_PDF_GENERATION_REQUESTED\' '
                    'AND "EntityId"=:\'id\'', id=note['id']) == '1'
                assert sql('SELECT count(*) FROM "NotePdfGenerationAttempts" WHERE '
                    '"SubmissionId"=:\'id\'::uuid AND "IdempotencyKey"=:\'key\'::uuid',
                    id=note['id'], key=approval_key) == '1'
                print('PASS AD-PDF-10: first approval tied to client key with one attempt and one audit event')
            if fixture_mode:
                wait_for(lambda: api(detail,token=seller)['status']=='PdfGenerationFailed','Expected compiler failure')
                assert progress()['stage']=='WaitingForReplacement' and updates()==['Uploaded']
                assert api(ready_path,token=buyer)==[]
                api(preview_path,token=buyer,ok=(404,))
                fail_marker.unlink()
                api('/api/admin/notes/'+note['id']+'/retry-pdf-generation',{},admin)

            wait_for(lambda: api(detail,token=seller).get('generatedPdfAvailable'),
                     'PDF was not produced')
            result=api(detail+'/generated-document',token=seller)
            assert result.startswith(b'%PDF-')
            assert progress()['stage']=='Ready' and updates()==['Ready','Uploaded']
            assert updates(seller)==[]
            ready=api(ready_path,token=buyer)
            assert len(ready)==1 and ready[0]['id']==note['id'] and ready[0]['salePrice']>0
            assert ready[0]['topic']==rq['topic'] and 'generatedPdfBlobPath' not in ready[0]
            api(preview_path,token=seller,ok=(404,))
            api(preview_path,ok=(401,))

            # ADMIN_PDF_ATTEMPT_ACCEPTANCE
            if os.environ.get("NOTMARK_QA_ADMIN_PDF") == "1":
                from concurrent.futures import ThreadPoolExecutor

                admin_path = '/api/admin/notes/' + note['id']
                retry_path = admin_path + '/retry-pdf-generation'
                attempt_path = admin_path + '/pdf-generation-attempts/'

                def attempt_state(key, origin=None):
                    return api(
                        attempt_path + key,
                        token=admin,
                        origin=origin)

                def retry(key, origin=None, ok=(200,202)):
                    return api(
                        retry_path, {}, admin,
                        headers={'Idempotency-Key': key},
                        origin=origin, ok=ok)

                # PDF_OBS_ACCEPTANCE_V1
                obs_enabled = os.environ.get("NOTMARK_QA_PDF_OBS") == "1"

                def obs_lines(attempt_id):
                    return [
                        line
                        for logfile in Path(work).glob("api-*.log")
                        for line in logfile.read_text(errors="replace").splitlines()
                        if str(attempt_id) in line
                    ]

                def obs_expect(attempt_id, *fields):
                    wait_for(
                        lambda: any(
                            all(field in line for field in fields)
                            for line in obs_lines(attempt_id)
                        ),
                        "Missing PDF telemetry: " + ", ".join(fields),
                        seconds=30
                    )

                def obs_success(attempt_id):
                    for stage in (
                        "PDF_COMPILATION",
                        "PUBLICATION_STAGING",
                        "STORAGE_UPLOAD",
                        "PUBLICATION_DATABASE"
                    ):
                        obs_expect(
                            attempt_id,
                            "PDF stage completed.",
                            "Stage: " + stage + ",",
                            "DurationMs:"
                        )

                    obs_expect(
                        attempt_id,
                        "PDF generation ended.",
                        "FinalStage: COMPLETED",
                        "TotalDurationMs:"
                    )

                    obs_expect(
                        attempt_id,
                        "PDF attempt number.",
                        "AttemptNumber:"
                    )

                    for line in obs_lines(attempt_id):
                        for value in re.findall(
                            r"(?:TotalDurationMs|DurationMs):\s*(-?\d+)",
                            line
                        ):
                            assert int(value) >= 0, line

                def execution_count():
                    return int(sql("""
                        SELECT "PdfGenerationAttemptCount"
                        FROM "NoteSubmissions"
                        WHERE "Id"=:'id'::uuid
                    """, id=note['id']))

                def key_count(key):
                    return int(sql("""
                        SELECT count(*)
                        FROM "NotePdfGenerationAttempts"
                        WHERE "SubmissionId"=:'id'::uuid
                          AND "IdempotencyKey"=:'key'::uuid
                    """, id=note['id'], key=key))

                key = str(uuid.uuid4())
                before = execution_count()

                assert attempt_state(key)['attemptStatus'] == 'unknown'
                assert key_count(key) == 0

                assert sql("""SELECT count(*) FROM pg_class
                    WHERE relname IN ('NotePdfGenerationAttempts','NotePdfPublications')
                      AND relrowsecurity AND relnamespace='public'::regnamespace""") == '2'
                print('PASS AD-PDF-01: unknown query creates no job')

                first = retry(key)
                attempt_id = first['attemptId']

                wait_for(
                    lambda: attempt_state(key)['attemptStatus']
                        == 'completed',
                    'Admin PDF attempt did not complete',
                    seconds=60)

                completed = attempt_state(key)

                assert completed['attemptId'] == attempt_id
                assert key_count(key) == 1
                assert execution_count() == before + 1

                print('PASS AD-PDF-02: completion between queries',
                      'attemptId=', attempt_id, 'jobs=1')

                if obs_enabled:
                    obs_success(attempt_id)
                    print("PASS PDF-OBS-01: successful stage telemetry")

                # PDF_OBS_ACCEPTANCE_V2
                if obs_enabled:
                    metadata = sql("""
                        SELECT concat_ws('|',
                            "PdfGenerationModelName",
                            "PdfConversionPromptVersion",
                            "PdfTemplateVersion",
                            "PdfCompilerName")
                        FROM "NoteSubmissions"
                        WHERE "Id"=:'id'::uuid
                    """, id=note["id"]).split("|")

                    assert len(metadata) == 4 and all(metadata)

                    model, prompt, template, compiler_name = metadata

                    obs_expect(
                        attempt_id,
                        "PDF generation metadata.",
                        "Model: " + model + ",",
                        "PromptVersion: " + prompt + ",",
                        "TemplateVersion: " + template
                    )

                    obs_expect(
                        attempt_id,
                        "PDF compiler completed.",
                        "Compiler: " + compiler_name + ",",
                        "Bytes:"
                    )

                    obs_expect(
                        attempt_id,
                        "PDF cache status.",
                        "ConversionCacheHit: True",
                        "LatexCacheHit: True"
                    )

                    print("PASS PDF-OBS-10: persisted metadata and cache telemetry")

                replay = retry(key)

                assert replay['attemptId'] == attempt_id
                assert key_count(key) == 1
                assert execution_count() == before + 1

                print('PASS AD-PDF-03: completed key replay',
                      'attemptId=', attempt_id, 'jobs=1')

                with socket.socket() as binding:
                    binding.bind(('127.0.0.1', 0))
                    second_origin = (
                        f'http://127.0.0.1:{binding.getsockname()[1]}'
                    )

                second_worker = start(second_origin)

                concurrent_key = str(uuid.uuid4())
                before = execution_count()
                barrier = threading.Barrier(2)

                def concurrent_retry(origin):
                    barrier.wait(timeout=10)
                    return retry(concurrent_key, origin)

                try:
                    with ThreadPoolExecutor(max_workers=2) as pool:
                        a = pool.submit(concurrent_retry, base)
                        b = pool.submit(concurrent_retry, second_origin)
                        left = a.result(timeout=30)
                        right = b.result(timeout=30)

                    assert left['attemptId'] == right['attemptId']

                    wait_for(
                        lambda: attempt_state(concurrent_key)
                            ['attemptStatus'] == 'completed',
                        'Concurrent attempt did not complete',
                        seconds=60)

                    assert key_count(concurrent_key) == 1
                    assert execution_count() == before + 1

                    print('PASS AD-PDF-04: two API instances, same key',
                          'attemptId=', left['attemptId'], 'jobs=1')
                finally:
                    second_worker.terminate()
                    second_worker.wait(timeout=15)

                print('ADMIN PDF INITIAL ACCEPTANCE: 4/4 PASSED')
                if fixture_mode:
                    old_path = sql("""
                        SELECT "GeneratedPdfBlobPath"
                        FROM "NoteSubmissions"
                        WHERE "Id"=:'id'::uuid
                    """, id=note['id'])

                    assert old_path
                    old_file = app/"App_Data"/"notes"/old_path
                    assert old_file.is_file()
                    old_bytes = old_file.read_bytes()

                    failed_key = str(uuid.uuid4())
                    before = execution_count()

                    fail_marker.touch()
                    try:
                        failed_attempt = retry(failed_key)

                        wait_for(
                            lambda: attempt_state(failed_key)
                                ['attemptStatus'] == 'failed',
                            'Expected PDF generation failure',
                            seconds=60)

                        failed_state = attempt_state(failed_key)

                        assert failed_state['attemptId'] == (
                            failed_attempt['attemptId'])
                        assert execution_count() == before + 1
                        assert key_count(failed_key) == 1

                        if obs_enabled:
                            obs_expect(
                                failed_attempt["attemptId"],
                                "PDF generation stage failed.",
                                "Stage: PDF_COMPILATION,",
                                "ErrorCode: PDF_COMPILATION_FAILED",
                                "DurationMs:"
                            )

                            obs_expect(
                                failed_attempt["attemptId"],
                                "PDF generation ended.",
                                "FinalStage: PDF_COMPILATION",
                                "TotalDurationMs:"
                            )

                            print("PASS PDF-OBS-05: compiler failure telemetry")

                        current_path = sql("""
                            SELECT "GeneratedPdfBlobPath"
                            FROM "NoteSubmissions"
                            WHERE "Id"=:'id'::uuid
                        """, id=note['id'])

                        assert current_path == old_path
                        assert old_file.is_file()
                        assert old_file.read_bytes() == old_bytes

                        print(
                            'PASS AD-PDF-05: failed generation preserves old PDF',
                            'attemptId=', failed_attempt['attemptId'],
                            'jobs=1')
                    finally:
                        fail_marker.unlink(missing_ok=True)

                    recovery_key = str(uuid.uuid4())
                    retry(recovery_key)

                    wait_for(
                        lambda: attempt_state(recovery_key)
                            ['attemptStatus'] == 'completed',
                        'Recovery generation did not complete',
                        seconds=60)

                    if obs_enabled:
                        recovery_state = attempt_state(recovery_key)
                        obs_success(recovery_state["attemptId"])
                        print("PASS PDF-OBS-07: successful retry telemetry")


                assert fixture_mode
                second_worker = start(second_origin)
                before = execution_count()
                keys = [str(uuid.uuid4()), str(uuid.uuid4())]
                barrier = threading.Barrier(2)

                def distinct_retry(key, origin):
                    barrier.wait(timeout=10)
                    return retry(key, origin, ok=(202,409))

                pause_marker.touch()
                try:
                    with ThreadPoolExecutor(max_workers=2) as pool:
                        a = pool.submit(distinct_retry, keys[0], base)
                        b = pool.submit(distinct_retry, keys[1], second_origin)
                        responses = [a.result(timeout=30),
                                     b.result(timeout=30)]

                    accepted = [r for r in responses
                                if r['attemptStatus'] in ('queued', 'running')]
                    rejected = [r for r in responses
                                if r['attemptStatus'] == 'failed']

                    assert len(accepted) == len(rejected) == 1
                    winner, loser = accepted[0], rejected[0]
                    assert loser['errorCode'] == 'active_attempt_exists'
                    assert loser['activeAttemptId'] == winner['attemptId']
                    assert 'activeIdempotencyKey' not in loser
                    id_route = '/api/admin/notes/'+note['id']+'/pdf-generation-attempts/by-id/'+loser['activeAttemptId']
                    active_by_id = api(id_route, token=admin)
                    assert active_by_id['attemptStatus'] in ('queued','running')
                    assert 'idempotencyKey' not in active_by_id
                    api(id_route, token=buyer, ok=(403,))
                    api(id_route.replace(note['id'], str(uuid.uuid4())), token=admin, ok=(404,))

                    winner_key = winner['idempotencyKey']
                    loser_key = loser['idempotencyKey']

                    wait_for(
                        lambda: attempt_state(winner_key)['attemptStatus']
                            == 'running',
                        'Accepted attempt did not start',
                        seconds=30)

                    assert execution_count() == before + 1
                    assert key_count(winner_key) == 1
                    assert key_count(loser_key) == 1

                    rejected_state = attempt_state(loser_key)
                    assert rejected_state['attemptId'] == loser['attemptId']
                    assert rejected_state['attemptStatus'] == 'failed'

                    pause_marker.unlink()

                    wait_for(
                        lambda: sql("""
                            SELECT "Status"
                            FROM "NotePdfGenerationAttempts"
                            WHERE "Id"=:'id'::uuid
                        """, id=winner['attemptId']) == 'Completed',
                        'Accepted attempt did not finish',
                        seconds=60)

                    final_state = attempt_state(winner_key)
                    assert final_state['attemptStatus'] == 'completed'
                    assert final_state['attemptId'] == winner['attemptId']

                    replay = retry(loser_key, ok=(409,))
                    assert replay['attemptId'] == loser['attemptId']
                    assert replay['activeAttemptId'] == winner['attemptId']
                    assert api(id_route, token=admin)['attemptStatus'] == 'completed'
                    assert execution_count() == before + 1

                    print('PASS AD-PDF-06: distinct concurrent keys',
                          'accepted=', winner['attemptId'],
                          'rejected=', loser['attemptId'],
                          'jobs=1')

                    print('PASS AD-PDF-07: running to completed between GETs',
                          'attemptId=', winner['attemptId'])

                finally:
                    pause_marker.unlink(missing_ok=True)
                    second_worker.terminate()
                    second_worker.wait(timeout=15)


                # AD-PDF-08: discard a real upstream HTTP response.
                from http.server import BaseHTTPRequestHandler
                import http.client

                lost_key = str(uuid.uuid4())
                before = execution_count()
                upstream = {}
                received = threading.Event()

                class DropResponseHandler(BaseHTTPRequestHandler):
                    def do_POST(self):
                        target = urllib.parse.urlsplit(base)
                        conn = http.client.HTTPConnection(
                            target.hostname, target.port, timeout=30)
                        try:
                            body = self.rfile.read(
                                int(self.headers['Content-Length']))
                            conn.request("POST", self.path, body=body,
                                headers={
                                    'Authorization': self.headers['Authorization'],
                                    'Content-Type': 'application/json',
                                    'Idempotency-Key': self.headers['Idempotency-Key']
                                })
                            response = conn.getresponse()
                            upstream['status'] = response.status
                            upstream['body'] = json.loads(response.read())
                            self.close_connection = True
                            received.set()
                        finally:
                            conn.close()

                with ThreadingHTTPServer(
                    ('127.0.0.1', 0), DropResponseHandler
                ) as proxy:
                    thread = threading.Thread(
                        target=proxy.serve_forever, daemon=True)
                    thread.start()
                    client = http.client.HTTPConnection(
                        '127.0.0.1', proxy.server_port, timeout=30)
                    try:
                        client.request("POST", retry_path, body=b'{}',
                            headers={
                                'Authorization': 'Bearer ' + admin,
                                'Content-Type': 'application/json',
                                'Idempotency-Key': lost_key
                            })
                        try:
                            client.getresponse()
                        except http.client.RemoteDisconnected:
                            pass
                        else:
                            raise AssertionError("Response was not lost")
                        assert received.wait(10)
                        assert upstream['status'] == 202
                    finally:
                        client.close()
                        proxy.shutdown()
                        thread.join(timeout=10)

                lost_id = upstream['body']['attemptId']

                wait_for(
                    lambda: attempt_state(lost_key)['attemptStatus']
                        == 'completed',
                    'Lost response attempt did not complete',
                    seconds=60)

                assert attempt_state(lost_key)['attemptId'] == lost_id
                assert retry(lost_key)['attemptId'] == lost_id
                assert key_count(lost_key) == 1
                assert execution_count() == before + 1

                print('PASS AD-PDF-08: HTTP response lost',
                      'attemptId=', lost_id, 'jobs=1')

                # AD-PDF-09: abrupt worker termination and lease recovery.
                alive = [w for w in workers if w.poll() is None]
                assert len(alive) == 1
                owner = alive[0]

                crash_key = str(uuid.uuid4())
                before = execution_count()

                pause_marker.touch()
                try:
                    interrupted = retry(crash_key)

                    wait_for(
                        lambda: attempt_state(crash_key)['attemptStatus']
                            == 'running',
                        'Worker did not claim PDF attempt',
                        seconds=30)

                    assert execution_count() == before + 1

                    owner.kill()
                    owner.wait(timeout=15)

                    pause_marker.unlink()

                    replacement_worker = start(base)

                    wait_for(
                        lambda: attempt_state(crash_key)['attemptStatus']
                            == 'completed',
                        'Interrupted PDF attempt was not recovered',
                        seconds=90)

                    recovered = attempt_state(crash_key)

                    assert recovered['attemptId'] == interrupted['attemptId']
                    assert key_count(crash_key) == 1
                    assert execution_count() == before + 2

                    result_path = sql("""
                        SELECT "ResultBlobPath"
                        FROM "NotePdfGenerationAttempts"
                        WHERE "Id"=:'id'::uuid
                    """, id=recovered['attemptId'])

                    assert result_path
                    assert (app/"App_Data"/"notes"/result_path
                            ).read_bytes().startswith(b'%PDF-')

                    if obs_enabled:
                        recovered_id = recovered["attemptId"]

                        obs_success(recovered_id)

                        starts = [
                            line for line in obs_lines(recovered_id)
                            if "PDF generation started." in line
                        ]

                        assert len(starts) == 2, starts

                        print("PASS PDF-OBS-08: same attempt recovered across two executions")

                    print('PASS AD-PDF-09: abrupt worker recovery',
                          'attemptId=', recovered['attemptId'],
                          'logical_jobs=1', 'executions=2')

                finally:
                    pause_marker.unlink(missing_ok=True)

                # Fail the process after the storage write and before the
                # publication transaction completes, on this disposable database.
                prior_path = sql("""SELECT "GeneratedPdfBlobPath" FROM "NoteSubmissions"
                    WHERE "Id"=:'id'::uuid""", id=note['id'])
                storage_root = app/"App_Data"/"notes"
                prior_bytes = (storage_root/prior_path).read_bytes()
                before_files = set(storage_root.rglob('*.pdf'))
                staged_key = str(uuid.uuid4())
                owner = next(w for w in workers if w.poll() is None)
                sql("""CREATE FUNCTION notmark_qa_hold_publication() RETURNS trigger LANGUAGE plpgsql AS $$
                    BEGIN
                        IF NEW."Status" = 'Completed' AND OLD."Status" = 'Running'
                            THEN PERFORM pg_sleep(45);
                        END IF;
                        RETURN NEW;
                    END; $$;
                    CREATE TRIGGER notmark_qa_hold_publication BEFORE UPDATE ON "NotePdfGenerationAttempts"
                        FOR EACH ROW EXECUTE FUNCTION notmark_qa_hold_publication();""")
                try:
                    staged_attempt = retry(staged_key)['attemptId']
                    staged_path = "generated/"+note['id']+"/"+staged_attempt.replace('-', '')+".pdf"
                    wait_for(lambda: (storage_root/staged_path).is_file() and
                        sql("""SELECT count(*) FROM pg_stat_activity WHERE wait_event='PgSleep'
                            AND query LIKE '%UPDATE "NotePdfGenerationAttempts"%'""")== '1',
                        'Worker did not reach the storage/publication boundary', seconds=35)
                    assert attempt_state(staged_key)['attemptStatus'] == 'running'
                    assert (storage_root/prior_path).read_bytes() == prior_bytes
                    staged_bytes = (storage_root/staged_path).read_bytes()
                    staged_size = sql("""SELECT octet_length("Bytes") FROM "NotePdfPublications"
                        WHERE "AttemptId"=:'id'::uuid""", id=staged_attempt)
                    assert int(staged_size) == len(staged_bytes) and staged_bytes.startswith(b'%PDF-')
                    owner.kill()
                    owner.wait(timeout=15)
                finally:
                    if owner.poll() is None:
                        owner.kill()
                        owner.wait(timeout=15)
                    # PostgreSQL may finish its sleep before handling the closed
                    # client socket. This dedicated QA database owns that session.
                    sql("""SELECT pg_terminate_backend(pid) FROM pg_stat_activity
                           WHERE datname=current_database() AND pid<>pg_backend_pid()
                           AND wait_event='PgSleep'
                           AND query LIKE '%UPDATE "NotePdfGenerationAttempts"%'""")
                    sql("""DROP TRIGGER notmark_qa_hold_publication ON "NotePdfGenerationAttempts";
                          DROP FUNCTION notmark_qa_hold_publication();""")
                replacement_worker = start(base)
                wait_for(lambda: attempt_state(staged_key)['attemptStatus']=='completed',
                         'Stored PDF did not finalize after restart', seconds=90)
                assert attempt_state(staged_key)['attemptId'] == staged_attempt
                assert key_count(staged_key) == 1
                assert (storage_root/staged_path).read_bytes() == staged_bytes
                assert not (storage_root/prior_path).exists()
                assert set(storage_root.rglob('*.pdf')) - before_files == {storage_root/staged_path}
                assert sql("""SELECT count(*) FROM "NotePdfPublications"
                    WHERE "AttemptId"=:'id'::uuid""", id=staged_attempt) == '0'
                if obs_enabled:
                    obs_expect(
                        staged_attempt,
                        "PDF stage started.",
                        "Stage: PUBLICATION_RECOVERY"
                    )

                    obs_expect(
                        staged_attempt,
                        "PDF stage completed.",
                        "Stage: STORAGE_UPLOAD,",
                        "DurationMs:"
                    )

                    obs_expect(
                        staged_attempt,
                        "PDF stage completed.",
                        "Stage: PUBLICATION_DATABASE,",
                        "DurationMs:"
                    )

                    obs_expect(
                        staged_attempt,
                        "PDF generation ended.",
                        "FinalStage: COMPLETED",
                        "TotalDurationMs:"
                    )

                    starts = [
                        line for line in obs_lines(staged_attempt)
                        if "PDF generation started." in line
                    ]

                    assert len(starts) == 2, starts

                    print("PASS PDF-OBS-09: staged publication recovery telemetry")

                print('PASS AD-PDF-11: post-storage interruption recovered with the same PDF and zero extra objects')
                if obs_enabled:
                    assert fixture_mode

                    previous_path = sql("""
                        SELECT "GeneratedPdfBlobPath"
                        FROM "NoteSubmissions"
                        WHERE "Id"=:'id'::uuid
                    """, id=note["id"])

                    previous_file = storage_root / previous_path
                    previous_bytes = previous_file.read_bytes()

                    # Invalidate only this synthetic submission's cache
                    # in the disposable local PostgreSQL database.
                    sql("""
                        UPDATE "NotePdfGenerationArtifacts"
                        SET "SourceDocumentSha256" = repeat('0',64)
                        WHERE "NoteSubmissionId"=:'id'::uuid
                    """, id=note["id"])

                    try:
                        for mode, case, error_code, http_status in (
                            ("429", "02", "OPENAI_HTTP_ERROR", 429),
                            ("503", "03", "OPENAI_HTTP_ERROR", 503),
                            ("invalid_json", "04", "OPENAI_INVALID_JSON", None),
                            ("response_error", None, "OPENAI_CONVERSION_FAILED", None),
                            ("refusal", None, "OPENAI_CONVERSION_FAILED", None),
                            ("incomplete", None, "OPENAI_CONVERSION_FAILED", None),
                        ):
                            pdf_obs_mode = mode
                            calls_before = len(pdf_obs_calls)
                            failure_key = str(uuid.uuid4())
                            failure_id = retry(failure_key)["attemptId"]

                            wait_for(
                                lambda: attempt_state(failure_key)["attemptStatus"] == "failed",
                                "Expected OpenAI failure: " + mode,
                                seconds=90
                            )

                            assert len(pdf_obs_calls) > calls_before
                            assert all(
                                value == mode
                                for value in pdf_obs_calls[calls_before:]
                            )

                            obs_fields = [
                                "PDF generation stage failed.",
                                "Stage: OPENAI_CONVERSION,",
                                "ErrorCode: " + error_code + ",",
                                "DurationMs:"
                            ]

                            if http_status is not None:
                                obs_fields.append("HttpStatus: " + str(http_status) + ",")

                            obs_expect(failure_id, *obs_fields)

                            obs_expect(
                                failure_id,
                                "PDF generation ended.",
                                "FinalStage: OPENAI_CONVERSION",
                                "TotalDurationMs:"
                            )

                            stored_error = sql("""
                                SELECT coalesce("PdfGenerationError",'')
                                FROM "NoteSubmissions"
                                WHERE "Id"=:'id'::uuid
                            """, id=note["id"])

                            assert pdf_obs_secret not in stored_error

                            assert all(
                                pdf_obs_secret not in f.read_text(errors="replace")
                                for f in Path(work).glob("api-*.log")
                            )

                            assert previous_file.read_bytes() == previous_bytes

                            if case:
                                print("PASS PDF-OBS-" + case + ": " + mode)
                            else:
                                print("PASS OpenAI response redaction: " + mode)

                    finally:
                        pdf_obs_mode = None

                    recovery_key = str(uuid.uuid4())
                    recovery_id = retry(recovery_key)["attemptId"]

                    wait_for(
                        lambda: attempt_state(recovery_key)["attemptStatus"] == "completed",
                        "OpenAI failure recovery did not complete",
                        seconds=90
                    )

                    obs_success(recovery_id)

                    obs_expect(
                        recovery_id,
                        "PDF stage completed.",
                        "Stage: OPENAI_CONVERSION,",
                        "DurationMs:"
                    )

                    obs_expect(
                        recovery_id,
                        "PDF cache status.",
                        "ConversionCacheHit: False",
                        "LatexCacheHit: False"
                    )

                    assert all(
                        pdf_obs_secret not in f.read_text(errors="replace")
                        for f in Path(work).glob("api-*.log")
                    )

                    print("PASS PDF-OBS-06: sensitive response redaction and recovery")

                print('ADMIN PDF EXTENDED ACCEPTANCE: COMPLETE')


            # The trigger pauses the first writer after storage while the
            # transaction owns the advisory lock and no row is yet visible.
            from concurrent.futures import ThreadPoolExecutor
            sql("""
                CREATE FUNCTION notmark_qa_delay_upload() RETURNS trigger AS $$
                BEGIN PERFORM pg_sleep(6); RETURN NEW; END; $$ LANGUAGE plpgsql;
                CREATE TRIGGER notmark_qa_delay_upload BEFORE INSERT ON "NoteSubmissions"
                FOR EACH ROW WHEN (NEW."Title" = 'QA delayed first PDF')
                EXECUTE FUNCTION notmark_qa_delay_upload();
            """)
            delayed=dict(fields, RequestId=single['id'], Title='QA delayed first PDF')
            delayed_key=str(uuid.uuid4())
            delayed_headers={'Idempotency-Key':delayed_key}
            delayed_path=submit+'/attempts/'+single['id']+'/'
            try:
                with ThreadPoolExecutor(max_workers=1) as executor:
                    pending=executor.submit(api,submit,token=seller,form=delayed,ok=(202,),headers=delayed_headers)
                    wait_for(lambda: sql("""SELECT count(*) FROM pg_stat_activity
                        WHERE wait_event='PgSleep' AND query LIKE '%INSERT INTO "NoteSubmissions"%'""")=='1',
                        'First upload never reached delayed database insert')
                    assert api(delayed_path+delayed_key,token=seller)=={'state':'unknown'}
                    assert api(delayed_path+delayed_key+'/close',token=seller,method='POST')=={'state':'unknown'}
                    assert api(submit,token=seller,form=delayed,ok=(409,),headers=delayed_headers)['code']=='upload_in_progress'
                    assert api(submit,token=seller,form=delayed,ok=(409,),
                        headers={'Idempotency-Key':str(uuid.uuid4())})['code']=='upload_in_progress'
                    delayed_note=pending.result(timeout=12)
                assert api(delayed_path+delayed_key,token=seller)['submission']['id']==delayed_note['id']
                assert api(submit,token=seller,form=delayed,ok=(202,),headers=delayed_headers)['id']==delayed_note['id']
                assert sql("""SELECT count(*) FROM "NoteSubmissions" WHERE "RequestId"=:'id'::uuid""",id=single['id'])=='1'
                assert len(list((app/'App_Data'/'notes'/'original').rglob('*.pdf')))==2
            finally:
                sql('DROP TRIGGER notmark_qa_delay_upload ON "NoteSubmissions"; DROP FUNCTION notmark_qa_delay_upload();')
            print('PASS: real PostgreSQL delayed INSERT; early checks stayed inconclusive; one row and file per request')

            fenced_key=str(uuid.uuid4())
            fenced_path=submit+'/attempts/'+normal['id']+'/'+fenced_key
            assert api(fenced_path,token=seller)=={'state':'unknown'}
            assert api(fenced_path+'/close',token=seller,method='POST')=={'state':'failed'}
            retry_fields=dict(fields,RequestId=normal['id'])
            replacement=api(submit,token=seller,form=retry_fields,ok=(202,),headers={'Idempotency-Key':str(uuid.uuid4())})
            assert api(submit,token=seller,form=retry_fields,ok=(409,),
                headers={'Idempotency-Key':fenced_key})['code']=='attempt_closed'
            assert api(fenced_path,token=seller)=={'state':'failed'}
            assert sql("""SELECT count(*) FROM "NoteSubmissions" WHERE "RequestId"=:'id'::uuid""",id=normal['id'])=='1'
            assert api('/api/admin/notes/'+replacement['id']+'/original-document',token=admin)==fields['Document']
            print('PASS: fenced late arrival cannot create a record or replace the successful original')
            other=api(request_path,dict(verificationId=verification,classLevel=2,courseName='Analiz',
                topic='Başka Konu',contentType='NoteOnly'),buyer)
            api(request_path+'/'+other['id']+'/ready-notes/'+note['id']+'/preview-metadata',token=buyer,ok=(404,))
            preview=api(preview_path,token=buyer)
            assert isinstance(preview,dict)
            assert set(preview)=={
                'heading','courseName','contentType','pageCount','topics'
            }, preview

            assert preview['heading']==rq['topic']
            assert preview['courseName']==rq['courseName']
            assert isinstance(preview['pageCount'],int)
            assert preview['pageCount']>=2
            assert isinstance(preview['topics'],list)

            assert all(
                isinstance(t,str) and 0<len(t)<=180
                for t in preview['topics']
            )

            assert len(preview['topics'])==len(set(preview['topics']))
            assert 'compiler-output page' not in str(preview)

            if fixture_mode:
                assert preview['pageCount']==3, preview

                print('PASS P73: actual page count and metadata-only response')

                artifact_json=sql(
                    """SELECT "DocumentModelJson"
                       FROM "NotePdfGenerationArtifacts"
                       WHERE "NoteSubmissionId"=:'id'::uuid""",
                    id=note['id']
                )

                import json as preview_json

                artifact=preview_json.loads(artifact_json)
                sections=artifact.get(
                    'sections',artifact.get('Sections',[])
                )

                expected_topics=[]

                for section in sections:
                    heading=section.get(
                        'heading',section.get('Heading','')
                    )
                    heading=(heading or '').strip()

                    if heading and len(heading)<=180 and heading not in expected_topics:
                        expected_topics.append(heading)

                assert expected_topics, 'Fixture must contain headings'

                assert preview['topics']==expected_topics[:100], (
                    preview['topics'],expected_topics
                )

                print('PASS P73: persisted headings match preview')

                # An incompatible artifact must never expose stale topics.
                try:
                    sql(
                        """UPDATE "NotePdfGenerationArtifacts"
                           SET "TemplateVersion"='p73-incompatible-fixture'
                           WHERE "NoteSubmissionId"=:'id'::uuid""",
                        id=note['id']
                    )

                    incompatible=api(preview_path,token=buyer)
                    assert incompatible['topics']==[], incompatible
                    assert incompatible['pageCount']==preview['pageCount']
                    assert incompatible['heading']==preview['heading']

                    print('PASS P73: incompatible artifact hides topics')

                finally:
                    sql(
                        """UPDATE "NotePdfGenerationArtifacts" a
                           SET "TemplateVersion"=n."PdfTemplateVersion"
                           FROM "NoteSubmissions" n
                           WHERE a."NoteSubmissionId"=n."Id"
                           AND n."Id"=:'id'::uuid""",
                        id=note['id']
                    )

                assert api(preview_path,token=buyer)==preview

                legacy_path=preview_path.replace(
                    '/preview-metadata','/preview'
                )

                legacy_pdf=api(legacy_path,token=buyer)

                assert legacy_pdf.startswith(b'%PDF-')

                print('PASS P73: legacy PDF endpoint remains compatible')

                try:
                    sql(
                        """UPDATE "NotePdfGenerationArtifacts"
                           SET "DocumentModelJson"='{}'
                           WHERE "NoteSubmissionId"=:'id'::uuid""",
                        id=note['id']
                    )

                    incomplete=api(preview_path,token=buyer)

                    assert incomplete['topics']==[], incomplete
                    assert incomplete['pageCount']==preview['pageCount']
                    assert incomplete['heading']==preview['heading']

                    print('PASS P73: incomplete document model hides topics')

                finally:
                    sql(
                        """UPDATE "NotePdfGenerationArtifacts"
                           SET "DocumentModelJson"='""" +
                        artifact_json.replace("'", "''") +
                        """'
                           WHERE "NoteSubmissionId"=:'id'::uuid""",
                        id=note['id']
                    )

                assert api(preview_path,token=buyer)==preview

                # Verify invalid document structures and unavailable metadata.
                for invalid_model in ("[]", "null", '{"sections":42}'):
                    try:
                        sql(
                            """UPDATE "NotePdfGenerationArtifacts"
                               SET "DocumentModelJson"='""" +
                            invalid_model +
                            """'
                               WHERE "NoteSubmissionId"=:'id'::uuid""",
                            id=note['id']
                        )
                        fallback=api(preview_path,token=buyer)
                        assert fallback['topics']==[], fallback
                        assert fallback['pageCount']==preview['pageCount']
                        assert fallback['heading']==preview['heading']
                        print(
                            'PASS P73: invalid document structure hides topics'
                        )
                    finally:
                        sql(
                            """UPDATE "NotePdfGenerationArtifacts"
                               SET "DocumentModelJson"='""" +
                            artifact_json.replace("'", "''") +
                            """'
                               WHERE "NoteSubmissionId"=:'id'::uuid""",
                            id=note['id']
                        )
                    assert api(preview_path,token=buyer)==preview

                # Simulate an unavailable matching artifact without
                # deleting persisted data.
                try:
                    sql(
                        """UPDATE "NotePdfGenerationArtifacts"
                           SET "RenderedAt"=(
                               SELECT "PdfGeneratedAt" + interval '1 day'
                               FROM "NoteSubmissions"
                               WHERE "Id"=:'id'::uuid
                           )
                           WHERE "NoteSubmissionId"=:'id'::uuid""",
                        id=note['id']
                    )
                    unavailable=api(preview_path,token=buyer)
                    assert unavailable['topics']==[], unavailable
                    assert unavailable['pageCount']==preview['pageCount']
                    assert unavailable['heading']==preview['heading']
                    print('PASS P73: newer artifact hides topics')
                finally:
                    sql(
                        """UPDATE "NotePdfGenerationArtifacts"
                           SET "RenderedAt"=(
                               SELECT "PdfGeneratedAt"
                               FROM "NoteSubmissions"
                               WHERE "Id"=:'id'::uuid
                           )
                           WHERE "NoteSubmissionId"=:'id'::uuid""",
                        id=note['id']
                    )
                assert api(preview_path,token=buyer)==preview




                single_page_marker.touch()
                dated_note=api(submit,token=seller,form=dict(fields,RequestId=date_range['id']),ok=(202,),headers={'Idempotency-Key':str(uuid.uuid4())})
                dated_detail=submit+'/'+dated_note['id']
                wait_for(lambda: api(dated_detail,token=seller)['status']=='ManualReview','Dated note was not reviewed')
                api('/api/admin/notes/'+dated_note['id']+'/decision',
                    dict(approve=True,reviewNote='QA dated',salePrice=date_range['suggestedMinPrice']),admin)
                wait_for(lambda: api(dated_detail,token=seller).get('generatedPdfAvailable'),'Single-page PDF missing')
                dated_preview=request_path+'/'+date_range['id']+'/ready-notes/'+dated_note['id']+'/preview-metadata'
                assert api(dated_preview,token=buyer,ok=(422,))['pageCount']==1
                dated_events=[e for e in api(request_path+'/progress/updates',token=buyer) if e['requestId']==date_range['id']]
                assert [e['kind'] for e in dated_events]==['Ready','Uploaded']
                assert all(e['topic']==date_range['topic'] for e in dated_events)
            print('PASS: request stages, notification isolation, metadata-only preview and document access')




            order_count = sql(
                'SELECT count(*) FROM "Orders";'
            )

            with expired_verification(verification):
                api(
                    preview_path,
                    token=buyer,
                    ok=(404,)
                )

                print(
                    'PASS SV02 HTTP 08: expired buyer preview denied'
                )

                api(
                    '/api/orders',
                    dict(noteSubmissionId=note['id']),
                    buyer,
                    ok=(403,)
                )

                print(
                    'PASS SV02 HTTP 09: expired buyer order denied'
                )

            assert sql(
                'SELECT count(*) FROM "Orders";'
            ) == order_count

            print(
                'PASS SV02 HTTP 10: denied order created no row'
            )

            # SV03_HTTP_CANONICAL_PREVIEW_ORDERS

            @contextmanager
            def temporary_buyer_scope(scope_sql, **params):
                sql(
                    'UPDATE "StudentVerifications" SET '
                    + scope_sql
                    + """ WHERE "Id"=:'id'::uuid;""",
                    id=verification,
                    **params
                )
                try:
                    yield
                finally:
                    sql(
                        """UPDATE "StudentVerifications"
                           SET "UniversityId"=:'university'::uuid,
                               "AcademicUnitId"=:'unit'::uuid,
                               "AcademicProgramId"=:'program'::uuid
                           WHERE "Id"=:'id'::uuid;""",
                        id=verification,
                        university=canonical_uni,
                        unit=canonical_unit,
                        program=canonical_program
                    )

            def deny_preview_and_order():
                api(
                    preview_path,
                    token=buyer,
                    ok=(404,)
                )

                api(
                    '/api/orders',
                    dict(noteSubmissionId=note['id']),
                    buyer,
                    ok=(403,)
                )

            payment_count = sql(
                'SELECT count(*) FROM "Payments";'
            )

            alternative = sql(
                """SELECT u."UniversityId"::text || '|' ||
                          u."Id"::text || '|' ||
                          p."Id"::text
                   FROM "AcademicPrograms" p
                   JOIN "AcademicUnits" u
                     ON u."Id"=p."AcademicUnitId"
                   WHERE p."Id"<>:'program'::uuid
                   ORDER BY p."Id"
                   LIMIT 1;""",
                program=canonical_program
            ).split('|')

            assert len(alternative) == 3

            # Keep the original display names, change only IDs.
            with temporary_buyer_scope(
                """"UniversityId"=:'university'::uuid,
                    "AcademicUnitId"=:'unit'::uuid,
                    "AcademicProgramId"=:'program'::uuid""",
                university=alternative[0],
                unit=alternative[1],
                program=alternative[2]
            ):
                deny_preview_and_order()

                print(
                    'PASS SV03 HTTP 18: wrong canonical IDs deny preview and order'
                )

            with temporary_buyer_scope(
                '"AcademicProgramId"=NULL'
            ):
                deny_preview_and_order()

                print(
                    'PASS SV03 HTTP 19: incomplete buyer scope denied'
                )

            with temporary_buyer_scope(
                """"AcademicUnitId"=:'unit'::uuid""",
                unit=other_unit
            ):
                deny_preview_and_order()

                print(
                    'PASS SV03 HTTP 20: inconsistent buyer hierarchy denied'
                )

            sql(
                """UPDATE "NoteRequests"
                   SET "UniversityId"=NULL,
                       "AcademicUnitId"=NULL,
                       "AcademicProgramId"=NULL
                   WHERE "Id"=:'id'::uuid;""",
                id=rq['id']
            )

            try:
                deny_preview_and_order()

                print(
                    'PASS SV03 HTTP 21: unresolved legacy request denied'
                )
            finally:
                sql(
                    """UPDATE "NoteRequests"
                       SET "UniversityId"=:'university'::uuid,
                           "AcademicUnitId"=:'unit'::uuid,
                           "AcademicProgramId"=:'program'::uuid
                       WHERE "Id"=:'id'::uuid;""",
                    id=rq['id'],
                    university=canonical_uni,
                    unit=canonical_unit,
                    program=canonical_program
                )

            assert sql(
                'SELECT count(*) FROM "Orders";'
            ) == order_count

            assert sql(
                'SELECT count(*) FROM "Payments";'
            ) == payment_count

            print(
                'PASS SV03 HTTP 22: denied operations created no orders or payments'
            )

            @contextmanager
            def renamed_buyer_verification():
                sql(
                    """UPDATE "StudentVerifications"
                       SET "UniversityName"='Synthetic renamed university',
                           "DepartmentName"='Synthetic renamed program'
                       WHERE "Id"=:'id'::uuid;""",
                    id=verification
                )

                try:
                    yield
                finally:
                    sql(
                        """UPDATE "StudentVerifications" v
                           SET "UniversityName"=r."UniversityName",
                               "DepartmentName"=r."DepartmentName"
                           FROM "NoteRequests" r
                           WHERE v."Id"=:'id'::uuid
                             AND r."Id"=:'request'::uuid;""",
                        id=verification,
                        request=rq['id']
                    )

            with renamed_buyer_verification():
                assert api(
                    preview_path,
                    token=buyer
                ) == preview

                print(
                    'PASS SV03 HTTP 23: preview independent of display names'
                )

            restored_preview = api(
                preview_path,
                token=buyer
            )

            assert restored_preview == preview

            print(
                'PASS SV02 HTTP 11: valid preview access restored'
            )

            with renamed_buyer_verification():
                order=api('/api/orders',dict(noteSubmissionId=note['id']),buyer)

                assert order['id']

                print(
                    'PASS SV03 HTTP 24: order independent of display names'
                )

            assert order['id']

            print(
                'PASS SV02 HTTP 12: valid order creation restored'
            )

            print(
                'SV-02 HTTP AUTHORIZATION: 12/12 PASSED'
            )

            assert order['status']=='PendingPayment'
            order_path='/api/orders/'+order['id']
            api(order_path+'/cancel',data={},token=seller,ok=(404,))
            api(order_path+'/cancel',data={},token=buyer,ok=(204,))
            api(order_path+'/cancel',data={},token=buyer,ok=(204,))
            assert api(order_path,token=buyer)['status']=='Cancelled'
            api(order_path+'/download',token=buyer,ok=(403,))
            second=api('/api/orders',dict(noteSubmissionId=note['id']),buyer)
            assert second['status']=='PendingPayment' and second['id']!=order['id']
            from decimal import Decimal
            amounts=sql("""SELECT "GrossAmount","PlatformCommissionAmount","SellerEarningAmount" FROM "Orders" WHERE "Id" = :'id'::uuid;""",id=second['id'])
            gross,commission,seller_share=map(Decimal,amounts.split('|'))
            assert gross==Decimal('112.50') and commission==Decimal('22.50') and seller_share==Decimal('90.00')
            # A deadline earlier today still accepts activity until Istanbul midnight.
            sql("""UPDATE "NoteRequests" SET "CreatedAt"=now()-interval '20 days',
                    "ExpiresAt"=date_trunc('day', now(), 'Europe/Istanbul')
                    WHERE "Id"=:'id'::uuid;""", id=priority['id'])
            last_day=next(r for r in api(request_path+'/marketplace',token=seller)
                          if r['id']==priority['id'])
            from zoneinfo import ZoneInfo
            istanbul=ZoneInfo('Europe/Istanbul')
            day_start=datetime.datetime.fromisoformat(last_day['expiresAt']).astimezone(istanbul)
            closes=datetime.datetime.fromisoformat(last_day['closesAt']).astimezone(istanbul)
            assert day_start.time()==datetime.time.min and closes==day_start+datetime.timedelta(days=1)
            print('PASS: active on final Istanbul day, closes at next midnight')
            # Move only the four local QA records to the last second of yesterday.
            sql("""UPDATE "NoteRequests" SET "CreatedAt"=now()-interval '20 days',
                    "ExpiresAt"=date_trunc('day', now(), 'Europe/Istanbul')-interval '1 second'
                    WHERE "Id" IN (:'a'::uuid,:'b'::uuid,:'c'::uuid,:'d'::uuid);""",
                a=priority['id'],b=normal['id'],c=paused['id'],d=rq['id'])
            after=[r['id'] for r in api(request_path+'/marketplace',token=seller)]
            assert not any(r['id'] in after for r in (priority,normal,paused,rq))
            api(submit,token=seller,form=dict(fields,RequestId=priority['id']),ok=(409,),headers={'Idempotency-Key':str(uuid.uuid4())})
            # Restart to exercise startup catch-up independently of owner GETs.
            workers[-1].terminate()
            workers[-1].wait(timeout=10)
            start()
            def closed_in_db():
                return sql("""SELECT count(*) FROM "NoteRequests" WHERE "Id" IN (:'a'::uuid,:'b'::uuid,:'c'::uuid,:'d'::uuid)
                    AND "LifecycleStatus"='Closed' AND "ExpiredAt"="ExpiresAt";""",
                    a=priority['id'],b=normal['id'],c=paused['id'],d=rq['id'])=='4'
            wait_for(closed_in_db,'Expiry worker did not close due requests',seconds=12)
            api(request_path+'/'+paused['id']+'/lifecycle',dict(status='Active'),buyer,method='PUT',ok=(409,))
            for _ in range(2):
                events=api(request_path+'/progress/updates',token=buyer)
                for item in (priority,normal,paused,rq):
                    assert sum(e['requestId']==item['id'] and e['kind']=='Expired' for e in events)==1
            assert not any(e['kind']=='Expired' for e in api(request_path+'/progress/updates',token=seller))
            assert api(request_path+'/'+paused['id'],token=buyer)['lifecycleStatus']=='Closed'
            assert api('/api/orders/'+second['id'],token=buyer)['status']=='PendingPayment'
            assert api(ready_path,token=buyer)[0]['id']==note['id']
            print('PASS: 20/80 revenue unchanged, deadlines hide requests and close once, orders survive')
            print('PASS: PDF generation and buyer-only unpaid cancellation; reorder succeeds')
            print('PASS: clean startup, catalog, student verification, valid/truncated PDF, access, interrupted review recovery')

            # SV03_ACCOUNT_PARTITION_HTTP: all fixtures are synthetic and local.
            # Keep this after the existing smoke assertions to avoid changing their counts.
            from zoneinfo import ZoneInfo
            import hashlib
            from decimal import Decimal

            checks = 0
            def partition_pass(label):
                nonlocal checks
                checks += 1
                print(f'PASS SV03 PARTITION {checks:02}: {label}', flush=True)

            def owner_id(verification_id):
                return sql('SELECT "UserId" FROM "StudentVerifications" WHERE "Id"=:\'id\'::uuid;', id=verification_id)

            def classification(user_id):
                return sql('SELECT COALESCE("IsTestAccount"::text, \'null\') FROM "Users" WHERE "Id"=:\'id\'::uuid;', id=user_id)

            def verification_fields(label):
                return dict(UniversityId=uni, AcademicUnitId=unit, AcademicProgramId=prog,
                    DocumentIssueDate=datetime.datetime.now(ZoneInfo('Europe/Istanbul')).date().isoformat(),
                    Document=pdf(label))

            def approve_verification(token, label):
                v=api('/api/student/verifications',token=token,form=verification_fields(label),ok=(201,))
                api('/api/admin/verifications/'+v['id']+'/decision',dict(approve=True,reviewNote='Partition QA'),admin)
                return v['id']

            real_seller_id=owner_id(seller_verification)
            real_buyer_id=owner_id(verification)
            assert classification(real_seller_id)==classification(real_buyer_id)=='false'
            partition_pass('public registration ignores client classification field')
            dashboard_before=api('/api/admin/dashboard',token=admin)
            reports_before=api('/api/admin/reports',token=admin)
            register_path='/api/auth/admin/test-student/register'
            classification_path='/api/admin/users/account-classification'
            def create_test_student(label, check_denied=False, origin=None):
                email=f'qa-partition-{label}-{secrets.token_hex(5)}@example.com'
                pw=secrets.token_hex(16)+'Qa1!'
                payload=dict(firstName='Partition',lastName=label,email=email,password=pw,
                    confirmPassword=pw,informationConfirmed=True,privacyNoticeAcknowledged=True,
                    isTestAccount=False,role='Admin')
                if check_denied:
                    users_before=sql('SELECT count(*) FROM "Users";')
                    api(register_path,payload,ok=(401,))
                    api(register_path,payload,buyer,ok=(403,))
                    assert sql('SELECT count(*) FROM "Users";')==users_before
                    partition_pass('anonymous and student cannot create test accounts')
                api(register_path,payload,admin,ok=(201,),origin=origin)
                login=api('/api/auth/student/login',dict(email=email,password=pw),origin=origin)
                user_id=login['student']['id']
                assert classification(user_id)=='true'
                assert login['student']['role']=='Student'
                assert sql('''SELECT count(*) FROM "AuditLogs" WHERE "Action"='TEST_ACCOUNT_CREATED'
                    AND "EntityId"=:'id';''',id=user_id)=='1'
                return login['accessToken'], user_id

            test_seller,test_seller_id=create_test_student('Seller',True)
            test_buyer,test_buyer_id=create_test_student('Buyer')
            partition_pass('admin creates test students and audit records; client role and classification ignored')
            classifications=api(classification_path,token=admin)
            assert {x['id']:x['isTestAccount'] for x in classifications}[test_buyer_id] is True
            api(classification_path,token=buyer,ok=(403,))
            api(classification_path,ok=(401,))
            classify='/api/admin/users/'+test_buyer_id+'/account-classification'
            api(classify,dict(isTestAccount=False),buyer,method='PATCH',ok=(403,))
            assert api(classify,dict(isTestAccount=False),admin,method='PATCH',ok=(409,))['code']=='ACCOUNT_CLASSIFICATION_IMMUTABLE'
            assert classification(test_buyer_id)=='true'
            partition_pass('classification list and immutable update restricted to admins')

            # Simulate a legacy account only in the disposable QA database.
            sql('UPDATE "Users" SET "IsTestAccount"=NULL WHERE "Id"=:\'id\'::uuid;',id=test_buyer_id)
            try:
                for path in (request_path+'/marketplace',request_path+'/mine',request_path+'/progress',
                             submit,'/api/orders','/api/student/earnings','/api/student/complaints/mine'):
                    api(path,token=test_buyer,ok=(403,))
                partition_pass('unclassified account blocked from seven protected read paths')
                api(classify,dict(isTestAccount=None),admin,method='PATCH',ok=(400,))
                api(classify,dict(isTestAccount=True),admin,method='PATCH',ok=(204,))
                api(classify,dict(isTestAccount=True),admin,method='PATCH',ok=(204,))
                assert classification(test_buyer_id)=='true'
                assert sql('''SELECT count(*) FROM "AuditLogs" WHERE "Action"='ACCOUNT_CLASSIFIED'
                    AND "EntityId"=:'id';''',id=test_buyer_id)=='1'
                partition_pass('legacy classification is audited once; existing JWT sees DB classification')
            finally:
                if classification(test_buyer_id)!='true':
                    sql('UPDATE "Users" SET "IsTestAccount"=true WHERE "Id"=:\'id\'::uuid;',id=test_buyer_id)

            test_seller_ver=approve_verification(test_seller,'partition-test-seller-'+str(uuid.uuid4()))
            test_buyer_ver=approve_verification(test_buyer,'partition-test-buyer-'+str(uuid.uuid4()))
            partition_pass('test accounts can obtain valid canonical approvals')
            # EG-01 currently defines a global document hash uniqueness policy.
            # This is intentionally recorded, not weakened by the partition tests.
            vpath='/api/student/verifications'
            existing_doc=sql('SELECT "DocumentBlobPath" FROM "StudentVerifications" WHERE "Id"=:\'id\'::uuid;',id=verification)
            existing_pdf=(app/'App_Data'/'student-verifications'/existing_doc).read_bytes()
            before_docs=sql('SELECT count(*) FROM "StudentVerifications";')
            duplicate=api(vpath,token=test_buyer,form=dict(verification_fields('duplicate'),Document=existing_pdf),ok=(409,))
            assert duplicate['code']=='DUPLICATE_DOCUMENT'
            assert sql('SELECT count(*) FROM "StudentVerifications";')==before_docs
            partition_pass('EG-01 global duplicate document rule remains enforced across account groups')

            # Hold a pending test verification in a different academic scope only if needed;
            # use an approved note below for dashboard and use explicit pending status in QA.
            sql('UPDATE "StudentVerifications" SET "Status"=\'Pending\' WHERE "Id"=:\'id\'::uuid;',id=test_buyer_ver)
            try:
                notification_id='verification:'+test_buyer_ver
                real_notifications=api('/api/admin/notifications',token=admin)
                test_notifications=api('/api/admin/notifications?isTestAccount=true',token=admin)
                assert notification_id not in {x['id'] for x in real_notifications['items']}
                assert notification_id in {x['id'] for x in test_notifications['items']}
                api('/api/admin/notifications?isTestAccount=true',token=test_buyer,ok=(403,))
                assert api('/api/admin/dashboard',token=admin)['pendingVerifications']==dashboard_before['pendingVerifications']
                partition_pass('pending test verification is visible only in test notification view')
            finally:
                sql('UPDATE "StudentVerifications" SET "Status"=\'Approved\' WHERE "Id"=:\'id\'::uuid;',id=test_buyer_ver)

            for key in ('totalUsers','activeUsers'):
                assert api('/api/admin/dashboard',token=admin)[key]==dashboard_before[key]
            # Admin report fields are defined by the existing DTO, not inferred from display labels.
            reports_after=api('/api/admin/reports',token=admin)
            assert reports_after['summary']['totalUsers']==reports_before['summary']['totalUsers']
            assert reports_after['summary']['verifiedStudents']==reports_before['summary']['verifiedStudents']
            partition_pass('real admin user and verification counts unchanged by test students')

            def make_request(token, ver, label):
                return api(request_path,dict(verificationId=ver,classLevel=2,courseName='Analiz',
                    topic=label,contentType='NoteOnly',priority='Normal'),token,ok=(201,))

            real_request=make_request(buyer,verification,'Partition real request')
            test_request=make_request(test_buyer,test_buyer_ver,'Partition test request')
            for actor, own, foreign in ((seller,real_request,test_request),(test_seller,test_request,real_request)):
                ids={x['id'] for x in api(request_path+'/marketplace',token=actor)}
                assert own['id'] in ids and foreign['id'] not in ids
            partition_pass('same academic scope, marketplace isolated in both directions with positive controls')

            def snapshot_denied():
                counts=tuple(sql(f'SELECT count(*) FROM "{table}";') for table in
                    ('NoteRequests','NoteSubmissions','NoteSubmissionAttempts','Orders','Payments','Complaints'))
                originals=sorted(str(p.relative_to(app)) for p in (app/'App_Data'/'notes'/'original').rglob('*.pdf'))
                return counts,originals

            before_denials=snapshot_denied()
            for actor, foreign in ((buyer,test_request),(test_buyer,real_request)):
                path=request_path+'/'+foreign['id']
                api(path,token=actor,ok=(404,))
                api(path+'/lifecycle',dict(status='Paused'),actor,method='PUT',ok=(404,))
                api(path,token=actor,method='DELETE',ok=(404,))
                api(path+'/ready-notes',token=actor,ok=(404,))
                api(request_path+'/progress?requestId='+foreign['id'],token=actor,ok=(404,))
            partition_pass('cross-partition request detail, lifecycle, delete and progress denied both ways')

            for actor,foreign in ((seller,test_request),(test_seller,real_request)):
                key=str(uuid.uuid4())
                api(submit,token=actor,form=dict(RequestId=foreign['id'],Title='Partition denied',Document=pdf(key)),
                    headers={'Idempotency-Key':key},ok=(404,))
                path=submit+'/attempts/'+foreign['id']+'/'+key
                assert api(path,token=actor)=={'state':'unknown'}
                assert api(path+'/close',data={},token=actor)=={'state':'unknown'}
            assert snapshot_denied()==before_denials
            for actor,item in ((buyer,real_request),(test_buyer,test_request)):
                assert api(request_path+'/'+item['id'],token=actor)['lifecycleStatus']=='Active'
            partition_pass('cross upload and attempt close denied; no new rows or original PDF files')

            # Existing real note is already approved; create a ready test note through normal workflow.
            if fixture_mode and single_page_marker.exists():
                single_page_marker.unlink()
            test_note=api(submit,token=test_seller,form=dict(RequestId=test_request['id'],Title='Partition test PDF',
                Document=pdf('partition-test-note')),headers={'Idempotency-Key':str(uuid.uuid4())},ok=(202,))
            test_detail=submit+'/'+test_note['id']
            wait_for(lambda: api(test_detail,token=test_seller)['status']=='ManualReview','Test note review missing')
            api('/api/admin/notes/'+test_note['id']+'/decision',dict(approve=True,reviewNote='Partition QA',
                salePrice=test_request['suggestedMinPrice']),admin)
            wait_for(lambda: api(test_detail,token=test_seller).get('generatedPdfAvailable'),'Test note PDF missing')
            assert api(test_detail+'/generated-document',token=test_seller).startswith(b'%PDF-')
            test_preview=request_path+'/'+test_request['id']+'/ready-notes/'+test_note['id']+'/preview-metadata'
            test_metadata=api(test_preview,token=test_buyer)
            assert isinstance(test_metadata,dict)
            assert test_metadata['pageCount']>=2
            assert set(test_metadata)==set(preview)
            assert api(preview_path,token=buyer)==preview
            test_order=api('/api/orders',dict(noteSubmissionId=test_note['id']),test_buyer)
            assert test_order['status']=='PendingPayment'
            partition_pass('same-partition PDF upload, approval, preview and order work')

            before_denials=snapshot_denied()
            for actor,foreign_note,foreign_preview in ((buyer,test_note,test_preview),(test_buyer,note,preview_path)):
                api(foreign_preview,token=actor,ok=(404,))
                api('/api/orders',dict(noteSubmissionId=foreign_note['id']),actor,ok=(404,))
            for actor,foreign_note in ((seller,test_note),(test_seller,note)):
                path=submit+'/'+foreign_note['id']
                api(path,token=actor,ok=(404,))
                api(path+'/generated-document',token=actor,ok=(404,))
                api(path+'/retry-review',data={},token=actor,ok=(404,))
            partition_pass('cross-partition PDF detail, download, preview, retry and order creation denied')

            for actor,foreign_order in ((buyer,test_order),(test_buyer,second)):
                oid=foreign_order['id']; path='/api/orders/'+oid
                api(path,token=actor,ok=(404,))
                api(path+'/download',token=actor,ok=(404,))
                api(path+'/cancel',data={},token=actor,ok=(404,))
                api('/api/student/complaints/order-options/'+oid,token=actor,ok=(404,))
                api('/api/student/complaints',dict(category='Order',subject='Partition QA',
                    description='Synthetic cross partition complaint',relatedEntityId=oid,issueCode='QA'),actor,ok=(404,))
                assert oid not in {x['id'] for x in api('/api/orders',token=actor)}
            assert snapshot_denied()==before_denials
            assert api('/api/orders/'+test_order['id'],token=test_buyer)['status']=='PendingPayment'
            assert api('/api/orders/'+second['id'],token=buyer)['status']=='PendingPayment'
            partition_pass('foreign order and complaint paths denied without side effects')

            # Create successful payments only in local QA to exercise paid delivery and earnings.
            for item in (second,test_order):
                sql('''UPDATE "Orders" SET "Status"='Paid', "PaidAt"=now() WHERE "Id"=:'id'::uuid;
                    INSERT INTO "Payments" ("Id","OrderId","Provider","Amount","Currency","Status","CreatedAt","CompletedAt")
                    SELECT :'payment'::uuid,"Id",'qa-synthetic',"GrossAmount","Currency",'Succeeded',now(),now()
                    FROM "Orders" WHERE "Id"=:'id'::uuid;''',id=item['id'],payment=str(uuid.uuid4()))
            for actor,item in ((buyer,second),(test_buyer,test_order)):
                assert api('/api/orders/'+item['id']+'/download',token=actor).startswith(b'%PDF-')
            for actor,item in ((buyer,test_order),(test_buyer,second)):
                api('/api/orders/'+item['id']+'/download',token=actor,ok=(404,))
            real_sales=api('/api/student/earnings',token=seller)
            test_sales=api('/api/student/earnings',token=test_seller)
            assert Decimal(str(real_sales['salesIncome']))==Decimal('90.00')
            assert Decimal(str(test_sales['salesIncome']))==Decimal(str(test_request['suggestedMinPrice']))*Decimal('0.80')
            assert real_sales['totalSales']==test_sales['totalSales']==1
            partition_pass('paid PDF access and 80 percent earnings restricted to matching account group')

            # Model pre-existing mixed-group history without changing the actual API classification contract.
            sql('UPDATE "Users" SET "IsTestAccount"=true WHERE "Id"=:\'id\'::uuid;',id=real_seller_id)
            try:
                api('/api/orders/'+second['id'],token=buyer,ok=(404,))
                api('/api/orders/'+second['id']+'/download',token=buyer,ok=(404,))
                assert api('/api/student/earnings',token=seller)['salesIncome']==0
                assert api('/api/student/earnings',token=buyer)['purchaseExpense']==0
                assert api(ready_path,token=buyer)==[]
                assert api(progress_path,token=buyer)[0]['uploadedAt'] is None
                assert api(progress_path,token=buyer)[0]['readyAt'] is None
                partition_pass('legacy mixed-group paid records excluded from owner delivery, finance and navigation aggregates')
            finally:
                sql('UPDATE "Users" SET "IsTestAccount"=false WHERE "Id"=:\'id\'::uuid;',id=real_seller_id)
            assert api('/api/orders/'+second['id']+'/download',token=buyer).startswith(b'%PDF-')
            assert api('/api/student/earnings',token=seller)['totalSales']==1
            partition_pass('same JWT restores access after local legacy fixture cleanup')

            # Use a unique shared session to prove server classification and partition-aware dedup.
            session=str(uuid.uuid4())+'-'+str(uuid.uuid4())
            path='/student/partition-qa'
            for actor in (test_buyer,None,buyer):
                api('/api/analytics/visits',dict(sessionId=session,path=path,isTestAccount=False),actor,ok=(202,))
                api('/api/analytics/visits',dict(sessionId=session,path=path,isTestAccount=False),actor,ok=(204,))
            digest=hashlib.sha256(session.encode()).hexdigest()
            # Hash is generated locally from UUIDs, checked before SQL interpolation.
            assert re.fullmatch('[0-9a-f]{64}',digest)
            stored=sql(f'''SELECT COALESCE("IsTestAccount"::text,'null') FROM "SiteVisits"
                WHERE "SessionHash"='{digest}' ORDER BY 1;''').splitlines()
            assert stored==['false','null','true'],stored
            assert api('/api/analytics/active-students')['activeCount']==1
            partition_pass('analytics server classifies real, test and anonymous traffic; dedup and active count correct')
            print(f'SV-03 ACCOUNT PARTITION HTTP: {checks}/{checks} PASSED',flush=True)

            # SV03_HARDENING_HTTP: keep the 20 partition groups separately counted.
            # Explicit known real target, test target, test actor, unknown target.
            sql('''INSERT INTO "AuditLogs" ("ActorUserId","Action","EntityType","EntityId","CreatedAt") VALUES
                (NULL,'SV03_QA_REAL_AUDIT','ApplicationUser',:'real',now()),
                (NULL,'SV03_QA_TEST_TARGET','ApplicationUser',:'test',now()),
                (:'test'::uuid,'SV03_QA_TEST_ACTOR','ApplicationUser',:'real',now()),
                (NULL,'SV03_QA_UNKNOWN_TARGET','ApplicationUser',:'unknown',now());''',
                real=real_buyer_id,test=test_buyer_id,unknown=str(uuid.uuid4()))
            activities=api('/api/admin/dashboard',token=admin)['recentActivities']
            actions={x['action'] for x in activities}
            assert 'SV03_QA_REAL_AUDIT' in actions,activities
            assert not actions.intersection({'SV03_QA_TEST_TARGET','SV03_QA_TEST_ACTOR','SV03_QA_UNKNOWN_TARGET'}),activities
            assert not any(x['entityId'] in {test_buyer_id,test_seller_id,test_buyer_ver,test_seller_ver} for x in activities),activities
            print('PASS SV03 HARDENING 01: dashboard audit filters actual target and actor',flush=True)

            # Run simultaneous uploads through different API processes using the
            # same disposable PostgreSQL database and storage directory.
            from concurrent.futures import ThreadPoolExecutor
            with socket.socket() as listener:
                listener.bind(('127.0.0.1',0))
                peer_origin=f'http://127.0.0.1:{listener.getsockname()[1]}'
            peer=start(peer_origin)
            # Fresh QA peer has its own registration rate-limit budget.
            race_a,race_a_id=create_test_student('RaceA',origin=peer_origin)
            race_b,race_b_id=create_test_student('RaceB',origin=peer_origin)
            race_c,race_c_id=create_test_student('RaceC',origin=peer_origin)
            verification_files=app/'App_Data'/'student-verifications'
            def race_uploads(left_token,left_form,right_token,right_form,expected_code,ids):
                before_count=int(sql('SELECT count(*) FROM "StudentVerifications";'))
                before_files=set(verification_files.rglob('*.pdf'))
                gate=threading.Barrier(2)
                def upload(token,form,origin):
                    gate.wait(timeout=5)
                    return api('/api/student/verifications',token=token,form=form,origin=origin,ok=(201,409))
                with ThreadPoolExecutor(max_workers=2) as pool:
                    left=pool.submit(upload,left_token,left_form,base)
                    right=pool.submit(upload,right_token,right_form,peer_origin)
                    results=[left.result(timeout=25),right.result(timeout=25)]
                winners=[x for x in results if 'id' in x]
                errors=[x for x in results if 'code' in x]
                assert len(winners)==len(errors)==1,results
                assert errors[0]['code']==expected_code,results
                assert int(sql('SELECT count(*) FROM "StudentVerifications";'))==before_count+1
                after_files=set(verification_files.rglob('*.pdf'))
                assert before_files.issubset(after_files) and len(after_files-before_files)==1
                stored_path=sql('SELECT "DocumentBlobPath" FROM "StudentVerifications" WHERE "Id"=:\'id\'::uuid;',id=winners[0]['id'])
                assert after_files-before_files=={verification_files/stored_path}
                assert owner_id(winners[0]['id']) in ids
            # Delay inserts to make overlapping requests exercise the DB lock,
            # not merely a naturally sequential request schedule.
            sql('''CREATE FUNCTION notmark_qa_delay_verification() RETURNS trigger LANGUAGE plpgsql AS $$
                BEGIN PERFORM pg_sleep(1); RETURN NEW; END $$;
                CREATE TRIGGER notmark_qa_delay_verification BEFORE INSERT ON "StudentVerifications"
                FOR EACH ROW EXECUTE FUNCTION notmark_qa_delay_verification();''')
            try:
                race_uploads(race_a,verification_fields('race-a-one-'+str(uuid.uuid4())),
                    race_a,verification_fields('race-a-two-'+str(uuid.uuid4())),
                    'PENDING_VERIFICATION',{race_a_id})
                print('PASS SV03 HARDENING 02: concurrent same-student distinct PDFs create one pending row and file',flush=True)
                identical=verification_fields('race-shared-'+str(uuid.uuid4()))
                race_uploads(race_b,identical,race_c,identical,
                    'DUPLICATE_DOCUMENT',{race_b_id,race_c_id})
                print('PASS SV03 HARDENING 03: concurrent same PDF across students creates one row and file',flush=True)
            finally:
                sql('''DROP TRIGGER IF EXISTS notmark_qa_delay_verification ON "StudentVerifications";
                    DROP FUNCTION IF EXISTS notmark_qa_delay_verification();''')
                peer.terminate()
                peer.wait(timeout=10)
            print('SV-03 HARDENING HTTP: 3/3 PASSED',flush=True)
            if os.environ.get('NOTMARK_QA_ACCEPTANCE_D3_G1') == '1':
                from acceptance_d3_g1 import verify_d3_g1
                verify_d3_g1(api, sql, request_path, buyer, seller, verification, canonical_program, real_seller_id)

            if os.environ.get('NOTMARK_QA_REAL_BROWSER') == '1':
                from pdf_upload_browser import run_pdf_browser
                run_pdf_browser(base, api, pdf, wait_for, sql, seller, buyer, verification, admin,
                    app/'App_Data'/'notes'/'original')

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
