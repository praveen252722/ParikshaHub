/**
 * Idempotent demo seed. Runs inside the db-init container after migrations.
 *
 * Direct database writes are deliberate: the seed must work before any HTTP
 * service is accepting traffic. Everything here is lookup-then-write, so
 * `docker compose up` can restart without duplicating rows.
 */
import bcrypt from 'bcryptjs';

const DEMO_PASSWORD = {
  admin: 'Admin@12345',
  scanner: 'Scanner@123',
  department: 'Department@123',
  candidate: 'Candidate@123',
};

// Demo populates defaults for the compose network. Externally run seeds can
// point these at 127.0.0.1:5432 instead.
process.env.APPLICATION_DATABASE_URL ??=
  'postgresql://pariksha:pariksha_dev_password@127.0.0.1:5432/pariksha_application?schema=public';
process.env.EXAMINATION_DATABASE_URL ??=
  'postgresql://pariksha:pariksha_dev_password@127.0.0.1:5432/pariksha_examination?schema=public';
process.env.EVALUATION_DATABASE_URL ??=
  'postgresql://pariksha:pariksha_dev_password@127.0.0.1:5432/pariksha_evaluation?schema=public';
process.env.NOTIFICATION_DATABASE_URL ??=
  'postgresql://pariksha:pariksha_dev_password@127.0.0.1:5432/pariksha_notification?schema=public';

async function main(): Promise<void> {
  const { PrismaClient: ApplicationClient } = await import(
    '../services/application-service/src/generated/prisma/index.js'
  );
  const { PrismaClient: ExaminationClient } = await import(
    '../services/examination-service/src/generated/prisma/index.js'
  );
  const { PrismaClient: EvaluationClient } = await import(
    '../services/evaluation-service/src/generated/prisma/index.js'
  );
  const { PrismaClient: NotificationClient } = await import(
    '../services/notification-service/src/generated/prisma/index.js'
  );

  const applicationDb = new ApplicationClient();
  const examinationDb = new ExaminationClient();
  const evaluationDb = new EvaluationClient();
  const notificationDb = new NotificationClient();

  try {
    const [adminHash, shortAdminHash, scannerHash, departmentHash, candidateHash] =
      await Promise.all([
        bcrypt.hash(DEMO_PASSWORD.admin, 10),
        bcrypt.hash('admin', 10),
        bcrypt.hash(DEMO_PASSWORD.scanner, 10),
        bcrypt.hash(DEMO_PASSWORD.department, 10),
        bcrypt.hash(DEMO_PASSWORD.candidate, 10),
      ]);

    await applicationDb.user.upsert({
      where: { email: 'admin@pariksha.gov.in' },
      create: {
        email: 'admin@pariksha.gov.in',
        passwordHash: adminHash,
        fullName: 'Board Administrator',
        role: 'ADMIN',
      },
      update: { passwordHash: adminHash, role: 'ADMIN', fullName: 'Board Administrator' },
    });

    // Short demo login requested for the admin console: admin / admin.
    await applicationDb.user.upsert({
      where: { email: 'admin@pariksha.local' },
      create: {
        email: 'admin@pariksha.local',
        username: 'admin',
        passwordHash: shortAdminHash,
        fullName: 'Board Administrator',
        role: 'ADMIN',
      },
      update: {
        username: 'admin',
        passwordHash: shortAdminHash,
        role: 'ADMIN',
        fullName: 'Board Administrator',
      },
    });

    await applicationDb.user.upsert({
      where: { email: 'scanner@pariksha.gov.in' },
      create: {
        email: 'scanner@pariksha.gov.in',
        passwordHash: scannerHash,
        fullName: 'Centre Invigilator',
        role: 'SCANNER',
      },
      update: { passwordHash: scannerHash, role: 'SCANNER', fullName: 'Centre Invigilator' },
    });

    await applicationDb.user.upsert({
      where: { email: 'department@pariksha.gov.in' },
      create: {
        email: 'department@pariksha.gov.in',
        passwordHash: departmentHash,
        fullName: 'Revenue Department Officer',
        role: 'DEPARTMENT',
        departmentId: 'DEPT-REVENUE',
      },
      update: {
        passwordHash: departmentHash,
        role: 'DEPARTMENT',
        fullName: 'Revenue Department Officer',
        departmentId: 'DEPT-REVENUE',
      },
    });

    const candidate = await applicationDb.candidate.upsert({
      where: { email: 'candidate@example.com' },
      create: {
        email: 'candidate@example.com',
        mobile: '9876543210',
        passwordHash: candidateHash,
        fullName: 'Ananya Sharma',
        fatherName: 'Rajesh Sharma',
        address: '12 MG Road, Saptagiri Central',
        district: 'Saptagiri Central',
        dob: new Date('1999-04-12T00:00:00.000Z'),
        gender: 'FEMALE',
        category: 'OBC',
      },
      update: {
        passwordHash: candidateHash,
        fullName: 'Ananya Sharma',
        fatherName: 'Rajesh Sharma',
        address: '12 MG Road, Saptagiri Central',
        district: 'Saptagiri Central',
      },
    });

    const districts = [
      { code: 'SAT-N', name: 'Saptagiri North' },
      { code: 'SAT-C', name: 'Saptagiri Central' },
      { code: 'SAT-S', name: 'Saptagiri South' },
    ];

    const districtRows = [];
    for (const district of districts) {
      districtRows.push(
        await examinationDb.district.upsert({
          where: { code: district.code },
          create: district,
          update: { name: district.name },
        }),
      );
    }

    const shiftRows = [];
    for (const day of [1, 2]) {
      for (const number of [1, 2, 3]) {
        const code = `D${day}-S${number}`;
        const examDate = day === 1 ? '2027-03-15' : '2027-03-16';
        // 09:30, 13:30 and 17:30 IST.
        const startHour = number === 1 ? 4 : number === 2 ? 8 : 12;
        const startsAt = new Date(`${examDate}T${String(startHour).padStart(2, '0')}:00:00.000Z`);
        const endsAt = new Date(startsAt.getTime() + 2.5 * 60 * 60 * 1000);
        shiftRows.push(
          await examinationDb.shift.upsert({
            where: { code },
            create: { code, examDay: day, number, startsAt, endsAt },
            update: { examDay: day, number, startsAt, endsAt },
          }),
        );
      }
    }

    for (const [index, district] of districtRows.entries()) {
      const centre = await examinationDb.centre.upsert({
        where: { code: `CTR-${district.code}` },
        create: {
          districtId: district.id,
          code: `CTR-${district.code}`,
          name: `${district.name} Model Centre`,
          address: `${district.name} Model Centre, Station Road, ${district.name}`,
          capacity: 600,
          groundFloorSeats: 30,
          scribeSeats: 20,
        },
        update: {
          districtId: district.id,
          name: `${district.name} Model Centre`,
          address: `${district.name} Model Centre, Station Road, ${district.name}`,
          capacity: 600,
        },
      });

      for (const shift of shiftRows) {
        await examinationDb.centreShiftCapacity.upsert({
          where: { centreId_shiftId: { centreId: centre.id, shiftId: shift.id } },
          create: {
            centreId: centre.id,
            shiftId: shift.id,
            capacity: 600,
            groundFloorSeats: 30,
            scribeSeats: 20,
          },
          update: {},
        });
      }
      void index;
    }

    const application = await applicationDb.application.upsert({
      where: {
        candidateId_postId: {
          candidateId: candidate.id,
          postId: 'PSB-CLERK-2026',
        },
      },
      create: {
        candidateId: candidate.id,
        applicationNumber: 'PSB-2026-DEMO0001',
        postId: 'PSB-CLERK-2026',
        fatherName: candidate.fatherName,
        address: candidate.address,
        district: candidate.district,
        educationalQualification: 'Bachelor of Arts',
        groundFloorRequired: false,
        photoKey: candidate.photoKey,
        districtPreference1: districtRows[0]!.id,
        districtPreference2: districtRows[1]!.id,
        districtPreference3: districtRows[2]!.id,
        status: 'FEE_PAID',
        feePaise: 50000,
        submittedAt: new Date('2026-11-01T10:00:00.000Z'),
      },
      update: {
        fatherName: candidate.fatherName,
        address: candidate.address,
        district: candidate.district,
        educationalQualification: 'Bachelor of Arts',
        groundFloorRequired: false,
        photoKey: candidate.photoKey,
      },
    });

    await examinationDb.candidateSnapshot.upsert({
      where: { applicationId: application.id },
      create: {
        applicationId: application.id,
        candidateId: candidate.id,
        applicationNumber: application.applicationNumber,
        fullName: candidate.fullName,
        fatherName: candidate.fatherName,
        address: candidate.address,
        residentialDistrict: candidate.district,
        educationalQualification: 'Bachelor of Arts',
        groundFloorRequired: false,
        dob: candidate.dob,
        mobile: candidate.mobile,
        photoKey: candidate.photoKey,
        category: candidate.category,
        isPwd: candidate.isPwd,
        scribeRequired: candidate.scribeRequired,
        districtPreference1: application.districtPreference1,
        districtPreference2: application.districtPreference2,
        districtPreference3: application.districtPreference3,
        applicationTime: application.submittedAt ?? application.createdAt,
      },
      update: {
        fullName: candidate.fullName,
        fatherName: candidate.fatherName,
        address: candidate.address,
        residentialDistrict: candidate.district,
        educationalQualification: 'Bachelor of Arts',
        groundFloorRequired: false,
        mobile: candidate.mobile,
        photoKey: candidate.photoKey,
        category: candidate.category,
      },
    });

    // Keep the read projections in step with the seeded application so the
    // demo candidate can be scanned, evaluated and notified without waiting
    // for an event that was never emitted by a direct database write.
    await evaluationDb.candidateRef.upsert({
      where: { applicationId: application.id },
      create: {
        applicationId: application.id,
        applicationNumber: application.applicationNumber,
        fullName: candidate.fullName,
        dob: candidate.dob,
        mobile: candidate.mobile,
        category: candidate.category,
        isPwd: candidate.isPwd,
      },
      update: {
        applicationNumber: application.applicationNumber,
        fullName: candidate.fullName,
        dob: candidate.dob,
        mobile: candidate.mobile,
        category: candidate.category,
        isPwd: candidate.isPwd,
      },
    });

    await notificationDb.contact.upsert({
      where: { applicationId: application.id },
      create: {
        applicationId: application.id,
        applicationNumber: application.applicationNumber,
        fullName: candidate.fullName,
        mobile: candidate.mobile,
      },
      update: {
        applicationNumber: application.applicationNumber,
        fullName: candidate.fullName,
        mobile: candidate.mobile,
      },
    });

    // Demo notification/department rows make stages 14 and 15 of the admin
    // workflow useful immediately. Dedupe keys keep the seed idempotent.
    await notificationDb.notification.upsert({
      where: { dedupeKey: 'demo-seed:result:sms' },
      create: {
        channel: 'SMS',
        recipient: candidate.mobile,
        template: 'RESULT_PUBLISHED',
        body: 'Your ParikshaHub result is available on the candidate portal.',
        status: 'SENT',
        dedupeKey: 'demo-seed:result:sms',
        applicationId: application.id,
        attempts: 1,
        sentAt: new Date('2026-12-05T18:00:00.000Z'),
        providerRef: 'SMS-DEMO-001',
      },
      update: {
        status: 'SENT',
        attempts: 1,
        sentAt: new Date('2026-12-05T18:00:00.000Z'),
        providerRef: 'SMS-DEMO-001',
        lastError: null,
      },
    });

    await notificationDb.notification.upsert({
      where: { dedupeKey: 'demo-seed:result:whatsapp-failed' },
      create: {
        channel: 'WHATSAPP',
        recipient: candidate.mobile,
        template: 'RESULT_PUBLISHED',
        body: 'Your ParikshaHub result is available on the candidate portal.',
        status: 'FAILED',
        dedupeKey: 'demo-seed:result:whatsapp-failed',
        applicationId: application.id,
        attempts: 3,
        lastError: 'Simulated WhatsApp vendor timeout',
      },
      update: {
        status: 'FAILED',
        attempts: 3,
        lastError: 'Simulated WhatsApp vendor timeout',
      },
    });

    await notificationDb.departmentDelivery.upsert({
      where: { dedupeKey: 'demo-seed:dept-revenue:revision-1' },
      create: {
        departmentId: 'dept-revenue',
        kind: 'RESULT',
        resultRevision: 1,
        payloadRef: 'demo://result/revision/1/dept-revenue',
        dedupeKey: 'demo-seed:dept-revenue:revision-1',
        status: 'DELIVERED',
        attempts: 1,
        deliveredAt: new Date('2026-12-05T18:01:00.000Z'),
      },
      update: {
        status: 'DELIVERED',
        attempts: 1,
        deliveredAt: new Date('2026-12-05T18:01:00.000Z'),
        lastError: null,
      },
    });

    await notificationDb.departmentDelivery.upsert({
      where: { dedupeKey: 'demo-seed:dept-education:revision-1' },
      create: {
        departmentId: 'dept-education',
        kind: 'RESULT',
        resultRevision: 1,
        payloadRef: 'demo://result/revision/1/dept-education',
        dedupeKey: 'demo-seed:dept-education:revision-1',
        status: 'FAILED',
        attempts: 3,
        lastError: 'Simulated department endpoint unavailable',
        nextAttemptAt: new Date(Date.now() + 60 * 60 * 1000),
      },
      update: {
        status: 'FAILED',
        attempts: 3,
        lastError: 'Simulated department endpoint unavailable',
        nextAttemptAt: new Date(Date.now() + 60 * 60 * 1000),
      },
    });

    await notificationDb.resultFanout.upsert({
      where: { key: 'demo-seed:result:revision-1' },
      create: {
        key: 'demo-seed:result:revision-1',
        publicationId: 'demo-publication-0001',
        revision: 1,
        kind: 'RESULT',
        status: 'COMPLETED',
        total: 5,
        created: 5,
        attempts: 1,
        finishedAt: new Date('2026-12-05T18:02:00.000Z'),
      },
      update: {
        status: 'COMPLETED',
        total: 5,
        created: 5,
        attempts: 1,
        finishedAt: new Date('2026-12-05T18:02:00.000Z'),
      },
    });

    // Demo recruitment notifications. These are ordinary database rows, not
    // hardcoded homepage cards: the public API filters to PUBLISHED and derives
    // open/upcoming/closed from the dates at request time.
    const recruitmentRows = [
      {
        title: 'Group C Recruitment 2026',
        notificationNumber: 'SSB/2026/001',
        department: 'Staff Selection Board',
        totalVacancies: 3200,
        applicationStartAt: new Date('2026-12-01T00:00:00.000Z'),
        applicationEndAt: new Date('2027-01-10T00:00:00.000Z'),
        examDate: new Date('2027-03-15T00:00:00.000Z'),
        description:
          'Group C clerical and assistant posts across state departments. Read the official notification for eligibility, age relaxation and district preferences.',
        postId: 'PSB-CLERK-2026',
        feePaise: 50000,
        waiverCategories: ['SC', 'ST', 'PWD', 'ESM'],
        waiverForPwd: true,
        acceptingApplications: true,
        status: 'PUBLISHED' as const,
        publishedAt: new Date('2026-11-25T09:00:00.000Z'),
      },
      {
        title: 'Public Health Officer Recruitment 2026',
        notificationNumber: 'PHB/2026/014',
        department: 'Health & Family Welfare',
        totalVacancies: 850,
        applicationStartAt: new Date('2026-12-05T00:00:00.000Z'),
        applicationEndAt: new Date('2027-01-05T00:00:00.000Z'),
        examDate: new Date('2027-02-22T00:00:00.000Z'),
        description:
          'Public health officer vacancies in district health units. Candidates should verify the prescribed qualification and registration requirements before applying.',
        postId: 'PSB-PHO-2026',
        feePaise: 50000,
        waiverCategories: ['SC', 'ST', 'PWD', 'ESM'],
        waiverForPwd: true,
        acceptingApplications: true,
        status: 'PUBLISHED' as const,
        publishedAt: new Date('2026-11-28T09:00:00.000Z'),
      },
      {
        title: 'Forest Guard Recruitment 2026',
        notificationNumber: 'FDB/2026/003',
        department: 'Forest Department',
        totalVacancies: 420,
        applicationStartAt: new Date('2026-12-01T00:00:00.000Z'),
        applicationEndAt: new Date('2026-12-12T00:00:00.000Z'),
        examDate: new Date('2027-02-10T00:00:00.000Z'),
        description:
          'Forest guard posts with physical eligibility requirements. The closing date is close; complete the application and fee payment well before the deadline.',
        postId: 'PSB-FG-2026',
        feePaise: 50000,
        waiverCategories: ['SC', 'ST', 'PWD', 'ESM'],
        waiverForPwd: true,
        acceptingApplications: true,
        status: 'PUBLISHED' as const,
        publishedAt: new Date('2026-12-04T09:00:00.000Z'),
      },
      {
        title: 'Revenue Inspector Recruitment 2027',
        notificationNumber: 'REV/2027/006',
        department: 'Revenue Department',
        totalVacancies: 260,
        applicationStartAt: new Date('2027-01-05T00:00:00.000Z'),
        applicationEndAt: new Date('2027-02-05T00:00:00.000Z'),
        examDate: new Date('2027-04-10T00:00:00.000Z'),
        description:
          'Revenue inspector vacancies in the state revenue department. Online applications open in January 2027.',
        postId: 'PSB-RI-2027',
        feePaise: 50000,
        waiverCategories: ['SC', 'ST', 'PWD', 'ESM'],
        waiverForPwd: true,
        acceptingApplications: true,
        status: 'PUBLISHED' as const,
        publishedAt: new Date('2026-12-02T09:00:00.000Z'),
      },
      {
        title: 'Junior Assistant Recruitment 2026',
        notificationNumber: 'SSB/2026/0007',
        department: 'Staff Selection Board',
        totalVacancies: 500,
        applicationStartAt: new Date('2026-10-01T00:00:00.000Z'),
        applicationEndAt: new Date('2026-10-31T00:00:00.000Z'),
        examDate: new Date('2026-12-20T00:00:00.000Z'),
        description:
          'Junior assistant recruitment for which the application window has closed. Published results and admit cards remain available through the candidate portal.',
        postId: 'PSB-JA-2026',
        feePaise: 50000,
        waiverCategories: ['SC', 'ST', 'PWD', 'ESM'],
        waiverForPwd: true,
        acceptingApplications: true,
        status: 'PUBLISHED' as const,
        publishedAt: new Date('2026-09-20T09:00:00.000Z'),
      },
      {
        title: 'Assistant Engineer Recruitment 2027',
        notificationNumber: 'PWD/2027/021',
        department: 'Public Works Department',
        totalVacancies: 310,
        applicationStartAt: new Date('2027-01-15T00:00:00.000Z'),
        applicationEndAt: new Date('2027-02-15T00:00:00.000Z'),
        examDate: new Date('2027-04-20T00:00:00.000Z'),
        description:
          'Assistant engineer vacancies in the public works department. This notification is being prepared and is not yet visible to candidates.',
        postId: 'PSB-AE-2027',
        feePaise: 50000,
        waiverCategories: ['SC', 'ST', 'PWD', 'ESM'],
        waiverForPwd: true,
        acceptingApplications: true,
        status: 'DRAFT' as const,
        publishedAt: null,
      },
    ];

    for (const recruitment of recruitmentRows) {
      await applicationDb.recruitmentNotification.upsert({
        where: { notificationNumber: recruitment.notificationNumber },
        create: recruitment,
        update: recruitment,
      });
    }

    const groupCRecruitment = await applicationDb.recruitmentNotification.findUnique({
      where: { notificationNumber: 'SSB/2026/001' },
    });
    if (groupCRecruitment !== null) {
      await applicationDb.application.update({
        where: { id: application.id },
        data: { recruitmentId: groupCRecruitment.id },
      });
      await examinationDb.candidateSnapshot.update({
        where: { applicationId: application.id },
        data: {
          fatherName: candidate.fatherName,
          address: candidate.address,
          residentialDistrict: candidate.district,
          educationalQualification: 'Bachelor of Arts',
          groundFloorRequired: false,
          recruitmentId: groupCRecruitment.id,
          recruitmentTitle: groupCRecruitment.title,
          notificationNumber: groupCRecruitment.notificationNumber,
          department: groupCRecruitment.department,
        },
      });
    }

    const summary = {
      staff: [
        'admin@pariksha.gov.in',
        'admin@pariksha.local (username: admin)',
        'scanner@pariksha.gov.in',
        'department@pariksha.gov.in',
      ],
      candidate: 'candidate@example.com',
      applicationNumber: application.applicationNumber,
      districts: districtRows.length,
      shifts: shiftRows.length,
      centres: districtRows.length,
      recruitments: recruitmentRows.length,
    };
    console.log('seed complete', summary);
  } finally {
    await applicationDb.$disconnect();
    await examinationDb.$disconnect();
    await evaluationDb.$disconnect();
    await notificationDb.$disconnect();
  }
}

main().catch((error) => {
  console.error('seed failed', error);
  process.exitCode = 1;
});
