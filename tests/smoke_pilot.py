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
        if fixture_mode:
            # CI uses a deterministic fixture; locally the same test can run
            # against an installed Tectonic by setting NOTMARK_QA_TECTONIC.
            fixture = Path(work)/'tectonic-fixture'
            fixture.write_text(f"#!{sys.executable}\nimport pathlib, sys\n"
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
                    confirmPassword=pw,informationConfirmed=True,privacyNoticeAcknowledged=True))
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

            rq=api('/api/student/note-requests',dict(verificationId=verification,classLevel=2,courseName='Analiz',
                topic='İşaretler ve Ölçüm',contentType='NoteOnly',priority='Urgent'),buyer)
            assert any(x['id']==rq['id'] for x in api('/api/student/note-requests/marketplace',token=seller))
            request_path='/api/student/note-requests'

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
            note=api(submit,token=seller,form=fields,ok=(202,),headers=upload_headers)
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
            preview_path=ready_path+'/'+note['id']+'/preview'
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
            api('/api/admin/notes/'+note['id']+'/decision',
                dict(approve=True,reviewNote='QA',salePrice=rq['suggestedMinPrice']),admin)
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
            api(request_path+'/'+other['id']+'/ready-notes/'+note['id']+'/preview',token=buyer,ok=(404,))
            preview=api(preview_path,token=buyer)
            assert preview!=result and preview.startswith(b'%PDF-')
            assert len(re.findall(rb'/Type\s*/Page\b',preview))==1
            if fixture_mode:
                decoded=preview
                for stream in re.findall(rb'stream\r?\n(.*?)\r?\nendstream',preview,re.S):
                    if stream.startswith(b'x'): decoded+=zlib.decompress(stream)
                assert b'compiler-output page 3' in decoded
                assert b'compiler-output page 1' not in decoded and b'compiler-output page 2' not in decoded
                single_page_marker.touch()
                dated_note=api(submit,token=seller,form=dict(fields,RequestId=date_range['id']),ok=(202,),headers={'Idempotency-Key':str(uuid.uuid4())})
                dated_detail=submit+'/'+dated_note['id']
                wait_for(lambda: api(dated_detail,token=seller)['status']=='ManualReview','Dated note was not reviewed')
                api('/api/admin/notes/'+dated_note['id']+'/decision',
                    dict(approve=True,reviewNote='QA dated',salePrice=date_range['suggestedMinPrice']),admin)
                wait_for(lambda: api(dated_detail,token=seller).get('generatedPdfAvailable'),'Single-page PDF missing')
                dated_preview=request_path+'/'+date_range['id']+'/ready-notes/'+dated_note['id']+'/preview'
                assert api(dated_preview,token=buyer,ok=(422,))['pageCount']==1
                dated_events=[e for e in api(request_path+'/progress/updates',token=buyer) if e['requestId']==date_range['id']]
                assert [e['kind'] for e in dated_events]==['Ready','Uploaded']
                assert all(e['topic']==date_range['topic'] for e in dated_events)
            print('PASS: request stages, notification isolation, one-page preview and document access')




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

            restored_preview = api(
                preview_path,
                token=buyer
            )

            assert restored_preview.startswith(b'%PDF-')

            print(
                'PASS SV02 HTTP 11: valid preview access restored'
            )

            order=api('/api/orders',dict(noteSubmissionId=note['id']),buyer)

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
            # Move only fresh QA rows behind the clock. This test never touches a non-local database.
            sql("""UPDATE "NoteRequests" SET "CreatedAt"=now()-interval '20 days',
                    "ExpiresAt"=now()-interval '2 seconds' WHERE "Id" IN (:'a'::uuid,:'b'::uuid,:'c'::uuid,:'d'::uuid);""",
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
            if os.environ.get('NOTMARK_QA_REAL_BROWSER') == '1':
                from pdf_upload_browser import run_pdf_browser
                run_pdf_browser(base, api, pdf, wait_for, sql, seller, buyer, verification, admin)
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
