import { randomUUID } from 'node:crypto';
import { conflict, forbidden, notFound } from '@parikshahub/service-kit';
import type { AuthUser } from '@parikshahub/shared-types';
import { prisma } from './db.js';
import { enqueueSingleAdmitCard } from './queues.js';

export interface SelectionSnapshot {
  applicationId: string;
  candidateId: string;
  applicationNumber: string;
  fullName: string;
  recruitmentId: string | null;
  recruitmentTitle: string | null;
  notificationNumber: string | null;
  department: string | null;
  districtPreference1: string;
  districtPreference2: string;
  districtPreference3: string;
  isPwd: boolean;
  groundFloorRequired: boolean;
  scribeRequired: boolean;
  applicationTime: Date;
  shiftId: string | null;
}

function preferenceList(snapshot: SelectionSnapshot): [string, string, string] {
  return [
    snapshot.districtPreference1,
    snapshot.districtPreference2,
    snapshot.districtPreference3,
  ];
}

export async function selectionSnapshot(
  applicationId: string,
  user: AuthUser,
): Promise<SelectionSnapshot> {
  const snapshot = await prisma.candidateSnapshot.findUnique({ where: { applicationId } });
  if (snapshot === null) {
    throw conflict(
      'Your application is being prepared for examination selection. Please try again in a moment.',
    );
  }
  if (user.role === 'CANDIDATE' && snapshot.candidateId !== user.sub) {
    throw forbidden('Candidates may only access their own examination selection');
  }
  return snapshot;
}

async function earlierUnallocatedCount(
  districtId: string,
  snapshot: SelectionSnapshot,
): Promise<number> {
  const rows = await prisma.$queryRaw<Array<{ count: number }>>`
    SELECT COUNT(*)::int AS count
    FROM "CandidateSnapshot" s
    WHERE s."applicationTime" < ${snapshot.applicationTime}
      AND s."applicationId" <> ${snapshot.applicationId}
      AND (
        s."districtPreference1" = ${districtId}
        OR s."districtPreference2" = ${districtId}
        OR s."districtPreference3" = ${districtId}
      )
      AND NOT EXISTS (
        SELECT 1 FROM "Allocation" a
        WHERE a."applicationId" = s."applicationId" AND a."status" = 'ACTIVE'
      )
  `;
  return rows[0]?.count ?? 0;
}

function slotView(
  capacity: {
    capacity: number;
    allocated: number;
    groundFloorSeats: number;
    allocatedGroundFloor: number;
    scribeSeats: number;
    allocatedScribe: number;
  },
  snapshot: SelectionSnapshot | null,
  earlier: number,
  shift: {
    id: string;
    code: string;
    examDay: number;
    number: number;
    startsAt: Date;
    endsAt: Date;
  },
) {
  const availableSeats = Math.max(0, capacity.capacity - capacity.allocated);
  const groundFloorAvailable = Math.max(
    0,
    capacity.groundFloorSeats - capacity.allocatedGroundFloor,
  );
  const scribeAvailable = Math.max(0, capacity.scribeSeats - capacity.allocatedScribe);
  const needsGroundFloor =
    snapshot !== null && (snapshot.isPwd || snapshot.groundFloorRequired);
  const needsScribe = snapshot !== null && snapshot.scribeRequired;
  const accessibilityEligible =
    (!needsGroundFloor || groundFloorAvailable > 0) &&
    (!needsScribe || scribeAvailable > 0);
  const priorityEligible = snapshot === null ? true : availableSeats > earlier;
  const selectable = availableSeats > 0 && accessibilityEligible && priorityEligible;

  let reason: string | undefined;
  if (availableSeats === 0) reason = 'No seats left';
  else if (!accessibilityEligible) reason = 'Accessible seats are full';
  else if (!priorityEligible) reason = 'Earlier applicants have priority';

  return {
    shiftId: shift.id,
    code: shift.code,
    examDay: shift.examDay,
    number: shift.number,
    startsAt: shift.startsAt,
    endsAt: shift.endsAt,
    capacity: capacity.capacity,
    allocated: capacity.allocated,
    availableSeats,
    groundFloorAvailable,
    scribeAvailable,
    priorityEligible,
    accessibilityEligible,
    selectable,
    reason: reason ?? null,
  };
}

export async function selectionOptions(applicationId: string, user: AuthUser) {
  const snapshot = await selectionSnapshot(applicationId, user);
  const preferences = preferenceList(snapshot);
  const allocation = await prisma.allocation.findFirst({
    where: { applicationId, status: 'ACTIVE' },
    include: { centre: true, shift: true },
  });

  const centres = await prisma.centre.findMany({
    where: {
      active: true,
      districtId: { in: preferences },
    },
    orderBy: [{ districtId: 'asc' }, { code: 'asc' }],
    include: {
      district: true,
      capacities: { include: { shift: true } },
    },
  });

  const earlierByDistrict = new Map<string, number>();
  for (const districtId of new Set(preferences)) {
    earlierByDistrict.set(districtId, await earlierUnallocatedCount(districtId, snapshot));
  }

  const centreViews = centres.map((centre) => ({
    centre: {
      id: centre.id,
      code: centre.code,
      name: centre.name,
      address: centre.address,
      districtId: centre.districtId,
      districtName: centre.district.name,
    },
    slots: centre.capacities
      .sort((a, b) =>
        a.shift.examDay === b.shift.examDay
          ? a.shift.number - b.shift.number
          : a.shift.examDay - b.shift.examDay,
      )
      .map((capacity) =>
        slotView(
          capacity,
          snapshot,
          earlierByDistrict.get(centre.districtId) ?? 0,
          capacity.shift,
        ),
      ),
  }));

  return {
    ready: true,
    applicationId,
    snapshot: {
      applicationId: snapshot.applicationId,
      fullName: snapshot.fullName,
      applicationNumber: snapshot.applicationNumber,
      recruitmentId: snapshot.recruitmentId,
      recruitmentTitle: snapshot.recruitmentTitle,
      notificationNumber: snapshot.notificationNumber,
      department: snapshot.department,
      districtPreferences: preferences,
      isPwd: snapshot.isPwd,
      groundFloorRequired: snapshot.groundFloorRequired,
      scribeRequired: snapshot.scribeRequired,
      applicationTime: snapshot.applicationTime,
    },
    currentAllocation:
      allocation === null
        ? null
        : {
            id: allocation.id,
            centre: {
              id: allocation.centre.id,
              code: allocation.centre.code,
              name: allocation.centre.name,
              address: allocation.centre.address,
            },
            shift: {
              id: allocation.shift.id,
              code: allocation.shift.code,
              examDay: allocation.shift.examDay,
              number: allocation.shift.number,
              startsAt: allocation.shift.startsAt,
              endsAt: allocation.shift.endsAt,
            },
            seatNumber: allocation.seatNumber,
            preferenceIndex: allocation.preferenceIndex,
            selectedByCandidate: allocation.selectedByCandidate,
          },
    centres: centreViews,
  };
}

export async function availableCentres(districtIds: string[]) {
  const centres = await prisma.centre.findMany({
    where: {
      active: true,
      ...(districtIds.length === 0 ? {} : { districtId: { in: districtIds } }),
    },
    orderBy: [{ districtId: 'asc' }, { code: 'asc' }],
    include: {
      district: true,
      capacities: { include: { shift: true } },
    },
  });

  return centres.map((centre) => ({
    centre: {
      id: centre.id,
      code: centre.code,
      name: centre.name,
      address: centre.address,
      districtId: centre.districtId,
      districtName: centre.district.name,
    },
    slots: centre.capacities
      .sort((a, b) =>
        a.shift.examDay === b.shift.examDay
          ? a.shift.number - b.shift.number
          : a.shift.examDay - b.shift.examDay,
      )
      .map((capacity) => ({
        shiftId: capacity.shift.id,
        code: capacity.shift.code,
        examDay: capacity.shift.examDay,
        number: capacity.shift.number,
        startsAt: capacity.shift.startsAt,
        endsAt: capacity.shift.endsAt,
        capacity: capacity.capacity,
        allocated: capacity.allocated,
        availableSeats: Math.max(0, capacity.capacity - capacity.allocated),
        groundFloorAvailable: Math.max(
          0,
          capacity.groundFloorSeats - capacity.allocatedGroundFloor,
        ),
        scribeAvailable: Math.max(0, capacity.scribeSeats - capacity.allocatedScribe),
      })),
  }));
}

export interface ReservationResult {
  allocationId: string;
  applicationId: string;
  centre: {
    id: string;
    code: string;
    name: string;
    address: string | null;
  };
  shift: {
    id: string;
    code: string;
    examDay: number;
    number: number;
    startsAt: Date;
    endsAt: Date;
  };
  seatNumber: number;
  alreadyReserved: boolean;
}

export async function reserveSelection(
  applicationId: string,
  centreId: string,
  shiftId: string,
  user: AuthUser,
  correlationId: string,
): Promise<ReservationResult> {
  const snapshot = await selectionSnapshot(applicationId, user);
  if (user.role !== 'CANDIDATE') {
    throw forbidden('Only the candidate may reserve their examination seat');
  }
  const preferences = preferenceList(snapshot);
  const centre = await prisma.centre.findUnique({
    where: { id: centreId },
    include: { district: true },
  });
  if (centre === null || !centre.active) {
    throw notFound('Examination centre not found or inactive');
  }
  if (!preferences.includes(centre.districtId)) {
    throw conflict('This centre is not in your three district preferences');
  }
  const preferenceIndex = preferences.indexOf(centre.districtId) + 1;

  const capacity = await prisma.centreShiftCapacity.findUnique({
    where: { centreId_shiftId: { centreId, shiftId } },
    include: { shift: true },
  });
  if (capacity === null) {
    throw conflict('This centre does not run the selected shift');
  }

  const existing = await prisma.allocation.findFirst({
    where: { applicationId, status: 'ACTIVE' },
    include: { centre: true, shift: true },
  });
  if (existing !== null) {
    return {
      allocationId: existing.id,
      applicationId,
      centre: {
        id: existing.centre.id,
        code: existing.centre.code,
        name: existing.centre.name,
        address: existing.centre.address,
      },
      shift: {
        id: existing.shift.id,
        code: existing.shift.code,
        examDay: existing.shift.examDay,
        number: existing.shift.number,
        startsAt: existing.shift.startsAt,
        endsAt: existing.shift.endsAt,
      },
      seatNumber: existing.seatNumber,
      alreadyReserved: true,
    };
  }

  const needsGroundFloor = snapshot.isPwd || snapshot.groundFloorRequired;
  const needsScribe = snapshot.scribeRequired;

  const allocation = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`
      SELECT id FROM "CentreShiftCapacity"
      WHERE "centreId" = ${centreId} AND "shiftId" = ${shiftId}
      FOR UPDATE
    `;

    const raced = await tx.allocation.findFirst({
      where: { applicationId, status: 'ACTIVE' },
      include: { centre: true, shift: true },
    });
    if (raced !== null) {
      return { allocation: raced, alreadyReserved: true };
    }

    const counts = await tx.$queryRaw<
      Array<{ total: number; ground: number; scribe: number }>
    >`
      SELECT COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE "needsGroundFloor")::int AS ground,
        COUNT(*) FILTER (WHERE "needsScribe")::int AS scribe
      FROM "Allocation"
      WHERE "centreId" = ${centreId}
        AND "shiftId" = ${shiftId}
        AND "status" = 'ACTIVE'
    `;
    const used = counts[0] ?? { total: 0, ground: 0, scribe: 0 };
    const availableSeats = capacity.capacity - used.total;
    if (availableSeats <= 0) {
      throw conflict('This examination slot is now full. Please choose another slot.');
    }
    if (needsGroundFloor && used.ground >= capacity.groundFloorSeats) {
      throw conflict('No ground-floor seats are available in this slot');
    }
    if (needsScribe && used.scribe >= capacity.scribeSeats) {
      throw conflict('No scribe seats are available in this slot');
    }

    const earlierRows = await tx.$queryRaw<Array<{ count: number }>>`
      SELECT COUNT(*)::int AS count
      FROM "CandidateSnapshot" s
      WHERE s."applicationTime" < ${snapshot.applicationTime}
        AND s."applicationId" <> ${applicationId}
        AND (
          s."districtPreference1" = ${centre.districtId}
          OR s."districtPreference2" = ${centre.districtId}
          OR s."districtPreference3" = ${centre.districtId}
        )
        AND NOT EXISTS (
          SELECT 1 FROM "Allocation" a
          WHERE a."applicationId" = s."applicationId" AND a."status" = 'ACTIVE'
        )
    `;
    const earlier = earlierRows[0]?.count ?? 0;
    if (availableSeats <= earlier) {
      throw conflict(
        'Earlier applicants have priority for this centre. Please choose another centre or wait for the board allocation.',
      );
    }

    const maxSeat = await tx.allocation.aggregate({
      where: { centreId, shiftId },
      _max: { seatNumber: true },
    });
    const seatNumber = (maxSeat._max.seatNumber ?? 0) + 1;
    const runId = `candidate:${applicationId}:${randomUUID().slice(0, 8)}`;

    const created = await tx.allocation.create({
      data: {
        applicationId,
        centreId,
        shiftId,
        runId,
        seatNumber,
        preferenceIndex,
        needsGroundFloor,
        needsScribe,
        selectedByCandidate: true,
        status: 'ACTIVE',
      },
      include: { centre: true, shift: true },
    });

    await tx.centreShiftCapacity.update({
      where: { centreId_shiftId: { centreId, shiftId } },
      data: {
        allocated: { increment: 1 },
        ...(needsGroundFloor ? { allocatedGroundFloor: { increment: 1 } } : {}),
        ...(needsScribe ? { allocatedScribe: { increment: 1 } } : {}),
      },
    });
    await tx.candidateSnapshot.update({
      where: { applicationId },
      data: { shiftId },
    });
    await tx.allocationHistory.create({
      data: {
        applicationId,
        centreId,
        shiftId,
        runId,
        seatNumber,
        reason: 'CANDIDATE_SELECTION',
      },
    });

    return { allocation: created, alreadyReserved: false };
  });

  if (!allocation.alreadyReserved) {
    await enqueueSingleAdmitCard({
      applicationId,
      reason: 'CANDIDATE_SELECTION',
      priority: true,
      correlationId,
    });
  }

  return {
    allocationId: allocation.allocation.id,
    applicationId,
    centre: {
      id: allocation.allocation.centre.id,
      code: allocation.allocation.centre.code,
      name: allocation.allocation.centre.name,
      address: allocation.allocation.centre.address,
    },
    shift: {
      id: allocation.allocation.shift.id,
      code: allocation.allocation.shift.code,
      examDay: allocation.allocation.shift.examDay,
      number: allocation.allocation.shift.number,
      startsAt: allocation.allocation.shift.startsAt,
      endsAt: allocation.allocation.shift.endsAt,
    },
    seatNumber: allocation.allocation.seatNumber,
    alreadyReserved: allocation.alreadyReserved,
  };
}

export async function examState(applicationId: string, user: AuthUser) {
  const snapshot = await selectionSnapshot(applicationId, user);
  const [allocation, card] = await Promise.all([
    prisma.allocation.findFirst({
      where: { applicationId, status: 'ACTIVE' },
      include: { centre: true, shift: true },
    }),
    prisma.admitCard.findFirst({
      where: { applicationId },
      orderBy: { version: 'desc' },
    }),
  ]);

  return {
    ready: true,
    applicationId,
    snapshot: {
      applicationId: snapshot.applicationId,
      candidateId: snapshot.candidateId,
      applicationNumber: snapshot.applicationNumber,
      fullName: snapshot.fullName,
      recruitmentId: snapshot.recruitmentId,
      recruitmentTitle: snapshot.recruitmentTitle,
      notificationNumber: snapshot.notificationNumber,
      department: snapshot.department,
      districtPreferences: preferenceList(snapshot),
      isPwd: snapshot.isPwd,
      groundFloorRequired: snapshot.groundFloorRequired,
      scribeRequired: snapshot.scribeRequired,
      applicationTime: snapshot.applicationTime,
    },
    allocation:
      allocation === null
        ? null
        : {
            id: allocation.id,
            centre: {
              id: allocation.centre.id,
              code: allocation.centre.code,
              name: allocation.centre.name,
              address: allocation.centre.address,
            },
            shift: {
              id: allocation.shift.id,
              code: allocation.shift.code,
              examDay: allocation.shift.examDay,
              number: allocation.shift.number,
              startsAt: allocation.shift.startsAt,
              endsAt: allocation.shift.endsAt,
            },
            seatNumber: allocation.seatNumber,
            preferenceIndex: allocation.preferenceIndex,
            selectedByCandidate: allocation.selectedByCandidate,
            status: allocation.status,
          },
    admitCard:
      card === null
        ? { status: 'NOT_GENERATED' as const }
        : {
            status: card.status,
            version: card.version,
            issuedAt: card.issuedAt,
            downloadPath:
              card.status === 'READY' ? `/admit-cards/${applicationId}/download` : null,
          },
  };
}

