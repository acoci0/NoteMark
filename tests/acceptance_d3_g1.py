"""Optional additional checks, ONLY called inside the disposable smoke_pilot DB harness."""
from datetime import datetime
import uuid


def verify_d3_g1(api, sql, request_path, buyer, seller, verification, canonical_program, real_seller_id):
    def create(topic, priority='Normal'):
        return api(request_path, dict(verificationId=verification, classLevel=2,
            courseName='QA D3 G1', topic=f'{topic}-{uuid.uuid4()}',
            contentType='NoteOnly', priority=priority), buyer)

    def board():
        return api(request_path+'/marketplace', token=seller)

    def detail(row):
        return api(request_path+'/'+row['id'], token=buyer)

    # G1: compare persisted timestamps, not JSON precision from the creation response.
    req = create('G1')
    before = detail(req)['expiresAt']
    assert before is not None
    for status in ('Paused','Active'):
        assert api(request_path+'/'+req['id']+'/lifecycle', dict(status=status), buyer,
                   method='PUT')['lifecycleStatus'] == status
        record = detail(req)
        assert record['lifecycleStatus'] == status and record['expiresAt'] == before, record
    print('PASS G1 API: persisted expiry identical across pause/resume', flush=True)
    # Only this newly created local fixture is changed. Never run outside the fresh test database.
    sql('UPDATE "NoteRequests" SET "ExpiresAt"=NULL WHERE "Id"=:\'id\'::uuid;',id=req['id'])
    for status in ('Paused','Active'):
        assert api(request_path+'/'+req['id']+'/lifecycle',dict(status=status),buyer,
                   method='PUT')['lifecycleStatus'] == status
        assert detail(req)['expiresAt'] is None
    print('PASS G1 API: null expiry remains null across pause/resume', flush=True)

    # The existing baseline is composed exclusively of disposable synthetic records.
    baseline = board()
    assert len(baseline) < 99, 'Baseline must be below the limit in a fresh QA DB'
    expected = {r['id'] for r in baseline}
    foreign = create('D3-foreign','Priority')
    # Change all canonical keys to a valid different catalog program, using only this QA record.
    alternate = sql('''SELECT p."Id"::text || '|' || p."AcademicUnitId"::text || '|' || u."UniversityId"::text
        FROM "AcademicPrograms" p JOIN "AcademicUnits" u ON u."Id"=p."AcademicUnitId"
        WHERE p."Id"<>:'program'::uuid AND NOT EXISTS (SELECT 1 FROM "StudentVerifications" v
            WHERE v."UserId"=:'seller'::uuid AND v."AcademicProgramId"=p."Id")
        ORDER BY p."Id" LIMIT 1;''', program=canonical_program,seller=real_seller_id).split('|')
    assert len(alternate)==3 and alternate[0]!=canonical_program
    sql('''UPDATE "NoteRequests" SET "AcademicProgramId"=:'program'::uuid,
           "AcademicUnitId"=:'unit'::uuid,"UniversityId"=:'uni'::uuid WHERE "Id"=:'id'::uuid;''',
        id=foreign['id'],program=alternate[0],unit=alternate[1],uni=alternate[2])
    expired = create('D3-expired','Priority')
    sql('''UPDATE "NoteRequests"
    SET "CreatedAt" = "CreatedAt" -
        ("ExpiresAt" - (now() - interval '1 minute')),
        "ExpiresAt" = now() - interval '1 minute'
    WHERE "Id" = :'id'::uuid;''',id=expired['id'])
    assert {r['id'] for r in board()} == expected, 'Foreign or expired request leaked'
    rank={'Priority':2,'Urgent':1,'Normal':0}
    def sort_key(row):
        return (-rank[row['priority']], -datetime.fromisoformat(row['createdAt']).timestamp(), uuid.UUID(row['id']).int)
    all_rows = {r['id']:r for r in baseline}
    for eligible in (99,100,101):
        while len(expected)<eligible:
            tier=('Normal','Urgent','Priority')[len(expected)%3]
            created=create('D3',tier)
            expected.add(created['id'])
            # Use GET because PostgreSQL timestamp precision can differ from create response.
            all_rows[created['id']]=detail(created)
        rows=board()
        ids=[r['id'] for r in rows]
        expected_order=[r['id'] for r in sorted(all_rows.values(),key=sort_key)[:100]]
        assert len(ids)==min(eligible,100) and ids==expected_order, (eligible,len(ids),ids,expected_order)
        assert foreign['id'] not in ids and expired['id'] not in ids
        print(f'PASS D3 API: {eligible} eligible -> {len(ids)} displayed, scope/expiry/order preserved',flush=True)
