import { createHash } from 'node:crypto';

/**
 * Deterministic centre allocation.
 *
 * Rules derived from the brief:
 *  - Candidates are processed in application-time order (earlier first).
 *  - Each candidate is placed at the earliest of their three district
 *    preferences that still has capacity; within a district centres are tried
 *    in stable `centreId` order.
 *  - A seat is a (centre, shift) seat. Capacity, ground-floor seats and scribe
 *    seats are tracked independently.
 *  - The function is pure: identical input produces an identical plan and hash,
 *    which is how "run it again and get the same result" is proven.
 */

export interface AllocationCandidate {
  applicationId: string;
  /** ISO timestamp or epoch milliseconds. */
  applicationTime: string | number | Date;
  shiftId: string;
  districtPreferences: readonly [string, string, string];
  needsGroundFloor: boolean;
  needsScribe: boolean;
}

export interface CentreCapacity {
  seats: number;
  groundFloorSeats: number;
  scribeSeats: number;
}

export interface AllocationCentre {
  centreId: string;
  districtId: string;
  active: boolean;
  /** Capacity for each shift; a centre may not run every shift. */
  capacityByShift: Readonly<Record<string, CentreCapacity>>;
}

export interface AllocationAssignment {
  applicationId: string;
  centreId: string;
  districtId: string;
  shiftId: string;
  preferenceIndex: 1 | 2 | 3;
  seatNumber: number;
  needsGroundFloor: boolean;
  needsScribe: boolean;
}

export interface UnallocatedCandidate {
  applicationId: string;
  reason: 'NO_CAPACITY' | 'NO_PREFERENCE';
}

export interface AllocationResult {
  assignments: AllocationAssignment[];
  unallocated: UnallocatedCandidate[];
  stats: {
    candidates: number;
    assigned: number;
    unallocated: number;
    preferenceCounts: [number, number, number];
  };
  planHash: string;
}

export interface ClosureReallocationInput {
  allocations: readonly AllocationAssignment[];
  candidates: readonly AllocationCandidate[];
  centres: readonly AllocationCentre[];
  closedCentreIds: readonly string[];
}

export interface ClosureReallocationResult {
  assignments: AllocationAssignment[];
  moved: AllocationAssignment[];
  unallocated: UnallocatedCandidate[];
  planHash: string;
}

interface MutableCentreState {
  centre: AllocationCentre;
  used: number;
  groundFloorUsed: number;
  scribeUsed: number;
  capacity: CentreCapacity;
}

function toEpoch(value: string | number | Date): number {
  if (value instanceof Date) {
    return value.getTime();
  }
  if (typeof value === 'number') {
    return value;
  }
  return Date.parse(value);
}

function compareCandidates(a: AllocationCandidate, b: AllocationCandidate): number {
  const timeA = toEpoch(a.applicationTime);
  const timeB = toEpoch(b.applicationTime);
  if (timeA !== timeB) {
    return timeA - timeB;
  }
  return a.applicationId.localeCompare(b.applicationId);
}

function buildDistrictIndex(
  centres: readonly AllocationCentre[],
): Map<string, AllocationCentre[]> {
  const byDistrict = new Map<string, AllocationCentre[]>();
  for (const centre of centres) {
    if (!centre.active) {
      continue;
    }
    const list = byDistrict.get(centre.districtId) ?? [];
    list.push(centre);
    byDistrict.set(centre.districtId, list);
  }
  for (const list of byDistrict.values()) {
    list.sort((a, b) => a.centreId.localeCompare(b.centreId));
  }
  return byDistrict;
}

function createCentreState(
  centre: AllocationCentre,
  shiftId: string,
): MutableCentreState | null {
  const capacity = centre.capacityByShift[shiftId];
  if (capacity === undefined) {
    return null;
  }
  return {
    centre,
    used: 0,
    groundFloorUsed: 0,
    scribeUsed: 0,
    capacity,
  };
}

function hasAccessibleCapacity(
  state: MutableCentreState,
  candidate: AllocationCandidate,
): boolean {
  const seatsLeft = state.capacity.seats - state.used;
  if (seatsLeft <= 0) {
    return false;
  }
  if (
    candidate.needsGroundFloor &&
    state.capacity.groundFloorSeats - state.groundFloorUsed <= 0
  ) {
    return false;
  }
  if (candidate.needsScribe && state.capacity.scribeSeats - state.scribeUsed <= 0) {
    return false;
  }
  return true;
}

function takeSeat(
  state: MutableCentreState,
  candidate: AllocationCandidate,
  preferenceIndex: 1 | 2 | 3,
): AllocationAssignment {
  state.used += 1;
  if (candidate.needsGroundFloor) {
    state.groundFloorUsed += 1;
  }
  if (candidate.needsScribe) {
    state.scribeUsed += 1;
  }
  return {
    applicationId: candidate.applicationId,
    centreId: state.centre.centreId,
    districtId: state.centre.districtId,
    shiftId: candidate.shiftId,
    preferenceIndex,
    seatNumber: state.used,
    needsGroundFloor: candidate.needsGroundFloor,
    needsScribe: candidate.needsScribe,
  };
}

/** Stable hash of a plan, used to prove re-runs are identical. */
export function hashPlan(
  assignments: readonly AllocationAssignment[],
  unallocated: readonly UnallocatedCandidate[],
): string {
  const rows = assignments
    .map(
      (a) =>
        `${a.applicationId}|${a.centreId}|${a.shiftId}|${a.preferenceIndex}|${a.seatNumber}|${a.needsGroundFloor ? 1 : 0}|${a.needsScribe ? 1 : 0}`,
    )
    .sort();
  const misses = unallocated
    .map((u) => `${u.applicationId}|${u.reason}`)
    .sort();
  return createHash('sha256')
    .update(JSON.stringify({ rows, misses }))
    .digest('hex');
}

export function allocate(
  candidates: readonly AllocationCandidate[],
  centres: readonly AllocationCentre[],
): AllocationResult {
  const ordered = [...candidates].sort(compareCandidates);
  const byDistrict = buildDistrictIndex(centres);
  const assignments: AllocationAssignment[] = [];
  const unallocated: UnallocatedCandidate[] = [];
  const preferenceCounts: [number, number, number] = [0, 0, 0];
  const stateCache = new Map<string, MutableCentreState | null>();

  const stateFor = (centre: AllocationCentre, shiftId: string): MutableCentreState | null => {
    const key = `${centre.centreId}|${shiftId}`;
    if (!stateCache.has(key)) {
      stateCache.set(key, createCentreState(centre, shiftId));
    }
    return stateCache.get(key) ?? null;
  };

  for (const candidate of ordered) {
    let placed: AllocationAssignment | null = null;

    for (let index = 0; index < candidate.districtPreferences.length; index += 1) {
      const districtId = candidate.districtPreferences[index];
      if (districtId === undefined) {
        continue;
      }
      const districtCentres = byDistrict.get(districtId);
      if (districtCentres === undefined) {
        continue;
      }
      for (const centre of districtCentres) {
        const state = stateFor(centre, candidate.shiftId);
        if (state === null || !hasAccessibleCapacity(state, candidate)) {
          continue;
        }
        placed = takeSeat(state, candidate, (index + 1) as 1 | 2 | 3);
        break;
      }
      if (placed !== null) {
        preferenceCounts[index] = (preferenceCounts[index] ?? 0) + 1;
        break;
      }
    }

    if (placed === null) {
      unallocated.push({ applicationId: candidate.applicationId, reason: 'NO_CAPACITY' });
    } else {
      assignments.push(placed);
    }
  }

  return {
    assignments,
    unallocated,
    stats: {
      candidates: ordered.length,
      assigned: assignments.length,
      unallocated: unallocated.length,
      preferenceCounts,
    },
    planHash: hashPlan(assignments, unallocated),
  };
}

/**
 * Reallocates only the candidates of closed centres. Everyone else keeps their
 * exact seat; moved candidates are processed in application-time order against
 * the remaining capacity. Closed centres are excluded from every preference.
 */
export function reallocateAfterClosure(
  input: ClosureReallocationInput,
): ClosureReallocationResult {
  const closed = new Set(input.closedCentreIds);
  const candidateByApplication = new Map(
    input.candidates.map((candidate) => [candidate.applicationId, candidate]),
  );
  const centreById = new Map(input.centres.map((centre) => [centre.centreId, centre]));
  const byDistrict = buildDistrictIndex(input.centres);
  const stateCache = new Map<string, MutableCentreState | null>();

  const stateFor = (centre: AllocationCentre, shiftId: string): MutableCentreState | null => {
    const key = `${centre.centreId}|${shiftId}`;
    if (!stateCache.has(key)) {
      stateCache.set(key, createCentreState(centre, shiftId));
    }
    return stateCache.get(key) ?? null;
  };

  const movedApplications = new Set<string>();
  const assignments: AllocationAssignment[] = [];

  // Keep unaffected candidates first so their seats are reserved.
  for (const allocation of [...input.allocations].sort((a, b) =>
    a.applicationId.localeCompare(b.applicationId),
  )) {
    const centre = centreById.get(allocation.centreId);
    if (closed.has(allocation.centreId) || centre === undefined) {
      movedApplications.add(allocation.applicationId);
      continue;
    }
    const state = stateFor(centre, allocation.shiftId);
    if (state === null) {
      movedApplications.add(allocation.applicationId);
      continue;
    }
    // Reserve the exact seat and accessibility counters.
    state.used = Math.max(state.used, allocation.seatNumber);
    if (allocation.needsGroundFloor) {
      state.groundFloorUsed += 1;
    }
    if (allocation.needsScribe) {
      state.scribeUsed += 1;
    }
    assignments.push(allocation);
  }

  const affected = [...movedApplications]
    .map((applicationId) => candidateByApplication.get(applicationId))
    .filter((candidate): candidate is AllocationCandidate => candidate !== undefined)
    .sort(compareCandidates);

  const moved: AllocationAssignment[] = [];
  const unallocated: UnallocatedCandidate[] = [];

  for (const candidate of affected) {
    let placed: AllocationAssignment | null = null;
    for (let index = 0; index < candidate.districtPreferences.length; index += 1) {
      const districtId = candidate.districtPreferences[index];
      if (districtId === undefined) {
        continue;
      }
      for (const centre of byDistrict.get(districtId) ?? []) {
        if (closed.has(centre.centreId)) {
          continue;
        }
        const state = stateFor(centre, candidate.shiftId);
        if (state === null || !hasAccessibleCapacity(state, candidate)) {
          continue;
        }
        placed = takeSeat(state, candidate, (index + 1) as 1 | 2 | 3);
        break;
      }
      if (placed !== null) {
        break;
      }
    }
    if (placed === null) {
      unallocated.push({ applicationId: candidate.applicationId, reason: 'NO_CAPACITY' });
    } else {
      assignments.push(placed);
      moved.push(placed);
    }
  }

  return {
    assignments,
    moved,
    unallocated,
    planHash: hashPlan(assignments, unallocated),
  };
}
