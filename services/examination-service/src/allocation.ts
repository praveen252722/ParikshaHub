import { createHash } from 'node:crypto';
import {
  allocate,
  hashPlan,
  reallocateAfterClosure,
  type AllocationAssignment,
  type AllocationCandidate,
  type AllocationCentre,
  type CentreCapacity,
} from '@parikshahub/domain';
import { conflict } from '@parikshahub/service-kit';
import { prisma } from './db.js';
import { eventRow } from './events.js';
import { enqueueBulkAdmitCards, enqueueSingleAdmitCard } from './queues.js';
import { now } from './clock.js';

/**
 * Shift assignment is deterministic: sha256(applicationId) mod shift count.
 * It spreads candidates evenly without depending on arrival order and survives
 * re-runs.
 */
export function assignShiftId(applicationId: string, shiftIds: readonly string[]): string {
  if (shiftIds.length === 0) {
    throw new Error('No examination shifts configured');
  }
  const sorted = [...shiftIds].sort();
  const hash = createHash('sha256').update(applicationId).digest();
  const index = hash.readUInt32BE(0) % sorted.length;
  return sorted[index] as string;
}

async function ensureShiftAssignments(): Promise<number> {
  const shifts = await prisma.shift.findMany({ select: { id: true } });
  if (shifts.length === 0) {
    return 0;
  }
  const shiftIds = shifts.map((shift) => shift.id);
  const unassigned = await prisma.candidateSnapshot.findMany({
    where: { shiftId: null },
    select: { applicationId: true },
  });
  if (unassigned.length === 0) {
    return 0;
  }

  const groups = new Map<string, string[]>();
  for (const row of unassigned) {
    const shiftId = assignShiftId(row.applicationId, shiftIds);
    const list = groups.get(shiftId) ?? [];
    list.push(row.applicationId);
    groups.set(shiftId, list);
  }
  for (const [shiftId, applicationIds] of groups) {
    await prisma.candidateSnapshot.updateMany({
      where: { applicationId: { in: applicationIds } },
      data: { shiftId },
    });
  }
  return unassigned.length;
}

async function refreshCapacityCounters(tx: { $executeRawUnsafe: (sql: string) => Promise<number> }): Promise<void> {
  await tx.$executeRawUnsafe(
    'UPDATE "CentreShiftCapacity" SET "allocated" = 0, "allocatedGroundFloor" = 0, "allocatedScribe" = 0',
  );
  await tx.$executeRawUnsafe(`
    UPDATE "CentreShiftCapacity" c
    SET "allocated" = a.cnt,
        "allocatedGroundFloor" = a.gf,
        "allocatedScribe" = a.s
    FROM (
      SELECT "centreId", "shiftId",
        COUNT(*)::int AS cnt,
        COUNT(*) FILTER (WHERE "needsGroundFloor")::int AS gf,
        COUNT(*) FILTER (WHERE "needsScribe")::int AS s
      FROM "Allocation"
      WHERE "status" = 'ACTIVE'
      GROUP BY "centreId", "shiftId"
    ) a
    WHERE c."centreId" = a."centreId" AND c."shiftId" = a."shiftId"
  `);
}

export interface AllocationRunResult {
  runId: string;
  planHash: string;
  assignments: number;
  unallocated: number;
  reused: boolean;
}

export async function executeAllocationRun(
  runId: string,
  correlationId: string,
): Promise<AllocationRunResult> {
  const run = await prisma.allocationRun.findUnique({ where: { id: runId } });
  if (run === null) {
    throw conflict('Allocation run not found');
  }
  const candidateSelections = await prisma.allocation.count({
    where: { status: 'ACTIVE', selectedByCandidate: true },
  });
  if (candidateSelections > 0 && run.status !== 'COMPLETED') {
    throw conflict(
      'Candidate centre selections already exist; bulk allocation is disabled to prevent double-booking',
    );
  }
  if (run.status === 'COMPLETED' && run.planHash !== null) {
    return {
      runId,
      planHash: run.planHash,
      assignments: run.assignments,
      unallocated: run.unallocated,
      reused: true,
    };
  }

  await prisma.allocationRun.update({
    where: { id: runId },
    data: { status: 'RUNNING', startedAt: run.startedAt ?? now() },
  });

  try {
    await ensureShiftAssignments();

    const [snapshots, centres, shifts] = await Promise.all([
      prisma.candidateSnapshot.findMany({
        where: { shiftId: { not: null } },
        orderBy: [{ applicationTime: 'asc' }, { applicationId: 'asc' }],
      }),
      prisma.centre.findMany({
        where: { active: true },
        include: { capacities: true },
      }),
      prisma.shift.findMany({ select: { id: true } }),
    ]);

    if (shifts.length === 0) {
      throw new Error('No shifts configured; seed the examination calendar first');
    }

    const candidates: AllocationCandidate[] = snapshots.map((snapshot) => ({
      applicationId: snapshot.applicationId,
      applicationTime: snapshot.applicationTime.getTime(),
      shiftId: snapshot.shiftId as string,
      districtPreferences: [
        snapshot.districtPreference1,
        snapshot.districtPreference2,
        snapshot.districtPreference3,
      ],
      needsGroundFloor: snapshot.isPwd || snapshot.groundFloorRequired,
      needsScribe: snapshot.scribeRequired,
    }));

    const domainCentres: AllocationCentre[] = centres.map((centre) => {
      const capacityByShift: Record<string, CentreCapacity> = {};
      for (const capacity of centre.capacities) {
        capacityByShift[capacity.shiftId] = {
          seats: capacity.capacity,
          groundFloorSeats: capacity.groundFloorSeats,
          scribeSeats: capacity.scribeSeats,
        };
      }
      return {
        centreId: centre.id,
        districtId: centre.districtId,
        active: centre.active,
        capacityByShift,
      };
    });

    const plan = allocate(candidates, domainCentres);

    const previous = await prisma.allocationRun.findFirst({
      where: { status: 'COMPLETED', planHash: { not: null }, id: { not: runId } },
      orderBy: { finishedAt: 'desc' },
    });
    const existingAllocations = await prisma.allocation.count();

    if (existingAllocations > 0 && previous !== null && previous.planHash !== plan.planHash) {
      throw conflict(
        'Allocation already exists with a different result; use centre reallocation or an explicit reset',
      );
    }

    if (previous !== null && previous.planHash === plan.planHash) {
      await prisma.allocationRun.update({
        where: { id: runId },
        data: {
          status: 'COMPLETED',
          planHash: plan.planHash,
          assignments: plan.assignments.length,
          unallocated: plan.unallocated.length,
          finishedAt: now(),
        },
      });
      return {
        runId,
        planHash: plan.planHash,
        assignments: plan.assignments.length,
        unallocated: plan.unallocated.length,
        reused: true,
      };
    }

    await prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('parikshahub.allocation'))`;
        if (existingAllocations === 0) {
          for (let index = 0; index < plan.assignments.length; index += 1_000) {
            const chunk = plan.assignments.slice(index, index + 1_000);
            await tx.allocation.createMany({
              data: chunk.map((assignment) => ({
                applicationId: assignment.applicationId,
                centreId: assignment.centreId,
                shiftId: assignment.shiftId,
                runId,
                seatNumber: assignment.seatNumber,
                preferenceIndex: assignment.preferenceIndex,
                needsGroundFloor: assignment.needsGroundFloor,
                needsScribe: assignment.needsScribe,
              })),
            });
          }
        }
        await refreshCapacityCounters(tx);
        await tx.outboxEvent.create({
          data: eventRow({
            type: 'allocation.run.completed',
            aggregateType: 'allocation-run',
            aggregateId: runId,
            correlationId,
            payload: {
              runId,
              planHash: plan.planHash,
              assigned: plan.assignments.length,
              unallocated: plan.unallocated.length,
              startedAt: (run.startedAt ?? now()).toISOString(),
              finishedAt: now().toISOString(),
            },
          }),
        });
        await tx.allocationRun.update({
          where: { id: runId },
          data: {
            status: 'COMPLETED',
            planHash: plan.planHash,
            assignments: plan.assignments.length,
            unallocated: plan.unallocated.length,
            finishedAt: now(),
          },
        });
      },
      { timeout: 180_000, maxWait: 10_000 },
    );

    await enqueueBulkAdmitCards({
      runId,
      reason: 'ALLOCATION_RUN',
      correlationId,
    });

    return {
      runId,
      planHash: plan.planHash,
      assignments: plan.assignments.length,
      unallocated: plan.unallocated.length,
      reused: false,
    };
  } catch (error) {
    await prisma.allocationRun.update({
      where: { id: runId },
      data: {
        status: 'FAILED',
        error: error instanceof Error ? error.message : String(error),
        finishedAt: now(),
      },
    });
    throw error;
  }
}

export interface ReallocationResult {
  centreId: string;
  planHash: string;
  moved: number;
  unallocated: number;
}

export async function reallocateClosedCentre(
  centreId: string,
  reason: string,
  correlationId: string,
): Promise<ReallocationResult> {
  const centre = await prisma.centre.findUnique({ where: { id: centreId } });
  if (centre === null) {
    throw conflict('Centre not found');
  }
  if (!centre.active) {
    throw conflict('Centre is already closed');
  }

  const [closures, allocations, snapshots, centres] = await Promise.all([
    prisma.centreClosure.findFirst({ where: { centreId } }),
    prisma.allocation.findMany({ where: { status: 'ACTIVE' } }),
    prisma.candidateSnapshot.findMany({ where: { shiftId: { not: null } } }),
    prisma.centre.findMany({ include: { capacities: true } }),
  ]);

  if (closures !== null) {
    throw conflict('Centre closure already processed');
  }

  const snapshotById = new Map(snapshots.map((snapshot) => [snapshot.applicationId, snapshot]));
  const candidates: AllocationCandidate[] = snapshots.map((snapshot) => ({
    applicationId: snapshot.applicationId,
    applicationTime: snapshot.applicationTime.getTime(),
    shiftId: snapshot.shiftId as string,
    districtPreferences: [
      snapshot.districtPreference1,
      snapshot.districtPreference2,
      snapshot.districtPreference3,
    ],
    needsGroundFloor: snapshot.isPwd || snapshot.groundFloorRequired,
    needsScribe: snapshot.scribeRequired,
  }));

  const domainCentres: AllocationCentre[] = centres.map((item) => {
    const capacityByShift: Record<string, CentreCapacity> = {};
    for (const capacity of item.capacities) {
      capacityByShift[capacity.shiftId] = {
        seats: capacity.capacity,
        groundFloorSeats: capacity.groundFloorSeats,
        scribeSeats: capacity.scribeSeats,
      };
    }
    return {
      centreId: item.id,
      districtId: item.districtId,
      active: item.active && item.id !== centreId,
      capacityByShift,
    };
  });

  const previousAssignments: AllocationAssignment[] = allocations.map((allocation) => ({
    applicationId: allocation.applicationId,
    centreId: allocation.centreId,
    districtId:
      centres.find((item) => item.id === allocation.centreId)?.districtId ?? '',
    shiftId: allocation.shiftId,
    preferenceIndex: allocation.preferenceIndex as 1 | 2 | 3,
    seatNumber: allocation.seatNumber,
    needsGroundFloor: allocation.needsGroundFloor,
    needsScribe: allocation.needsScribe,
  }));

  const result = reallocateAfterClosure({
    allocations: previousAssignments,
    candidates,
    centres: domainCentres,
    closedCentreIds: [centreId],
  });

  const unallocatedIds = result.unallocated
    .map((item) => item.applicationId)
    .filter((applicationId) => snapshotById.has(applicationId));

  await prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('parikshahub.allocation'))`;
      await tx.centre.update({ where: { id: centreId }, data: { active: false } });
      await tx.centreClosure.create({ data: { centreId, reason } });

      for (const assignment of result.moved) {
        const previous = allocations.find(
          (allocation) => allocation.applicationId === assignment.applicationId,
        );
        if (previous !== undefined) {
          await tx.allocationHistory.create({
            data: {
              applicationId: previous.applicationId,
              centreId: previous.centreId,
              shiftId: previous.shiftId,
              runId: previous.runId,
              seatNumber: previous.seatNumber,
              reason: 'CENTRE_CLOSED',
            },
          });
        }
        await tx.allocation.update({
          where: { applicationId: assignment.applicationId },
          data: {
            centreId: assignment.centreId,
            shiftId: assignment.shiftId,
            seatNumber: assignment.seatNumber,
            preferenceIndex: assignment.preferenceIndex,
          },
        });
      }

      for (const applicationId of unallocatedIds) {
        await tx.allocation.updateMany({
          where: { applicationId },
          data: { status: 'SUPERSEDED' },
        });
        await tx.admitCard.updateMany({
          where: { applicationId, status: { in: ['READY', 'GENERATING', 'QUEUED'] } },
          data: { status: 'SUPERSEDED', supersededAt: now() },
        });
      }

      await refreshCapacityCounters(tx);
      await tx.outboxEvent.create({
        data: eventRow({
          type: 'centre.reallocation.completed',
          aggregateType: 'centre',
          aggregateId: centreId,
          correlationId,
          payload: {
            centreId,
            runId: allocations[0]?.runId ?? 'reallocation',
            moved: result.moved.length,
            planHash: result.planHash,
          },
        }),
      });
    },
    { timeout: 180_000, maxWait: 10_000 },
  );

  for (const assignment of result.moved) {
    await enqueueSingleAdmitCard({
      applicationId: assignment.applicationId,
      reason: 'REALLOCATION',
      priority: true,
      correlationId,
    });
  }

  return {
    centreId,
    planHash: result.planHash,
    moved: result.moved.length,
    unallocated: result.unallocated.length,
  };
}

export { hashPlan };
