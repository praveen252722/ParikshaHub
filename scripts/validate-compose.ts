import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse } from 'yaml';

/**
 * Static validation of docker-compose.yml.
 *
 * This deliberately does not require a Docker daemon: CI and developer
 * machines can catch structural mistakes (missing healthcheck, unbound volume,
 * port collision) before attempting to pull images.
 */

interface ComposeService {
  image?: unknown;
  restart?: unknown;
  healthcheck?: { test?: unknown };
  volumes?: unknown;
  ports?: unknown;
  mem_limit?: unknown;
  depends_on?: unknown;
}

interface ComposeFile {
  name?: unknown;
  services?: Record<string, ComposeService>;
  volumes?: Record<string, unknown>;
}

const COMPOSE_FILE = 'docker-compose.yml';
const REQUIRED_SERVICES = ['postgres', 'redis', 'rabbitmq', 'minio', 'minio-init'];
const LONG_RUNNING = ['postgres', 'redis', 'rabbitmq', 'minio'];
const REQUIRED_VOLUMES = ['postgres-data', 'redis-data', 'rabbitmq-data', 'minio-data'];

const errors: string[] = [];

function expect(condition: boolean, message: string): void {
  if (!condition) {
    errors.push(message);
  }
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.map((entry) => String(entry));
}

function hostPort(entry: string): number | null {
  const defaultMatch = entry.match(/:-(\d+)\}/);
  if (defaultMatch?.[1] !== undefined) {
    return Number(defaultMatch[1]);
  }
  const parts = entry.split(':');
  const candidate = parts.length > 1 ? parts[parts.length - 2] : parts[0];
  if (candidate === undefined) {
    return null;
  }
  const port = Number(candidate);
  return Number.isInteger(port) ? port : null;
}

const filePath = resolve(process.cwd(), COMPOSE_FILE);
const doc = parse(readFileSync(filePath, 'utf8')) as ComposeFile;
const services = doc.services ?? {};
const declaredVolumes = doc.volumes ?? {};

expect(doc.name === 'parikshahub', 'compose project name must be "parikshahub"');

for (const name of REQUIRED_SERVICES) {
  expect(name in services, `missing required service "${name}"`);
}

for (const [name, service] of Object.entries(services)) {
  expect(
    typeof service.image === 'string' && service.image.length > 0,
    `service "${name}" must declare an image`,
  );
}

for (const name of LONG_RUNNING) {
  const service = services[name];
  if (service === undefined) {
    continue;
  }
  const test = service.healthcheck?.test;
  const hasTest = Array.isArray(test)
    ? test.length > 0
    : typeof test === 'string' && test.length > 0;
  expect(hasTest, `service "${name}" must declare a healthcheck`);
  expect(typeof service.mem_limit === 'string', `service "${name}" must declare mem_limit`);
  expect(
    service.restart === 'unless-stopped',
    `service "${name}" must use restart: unless-stopped`,
  );
}

const expectedMounts: Record<string, string> = {
  postgres: 'postgres-data:/var/lib/postgresql/data',
  redis: 'redis-data:/data',
  rabbitmq: 'rabbitmq-data:/var/lib/rabbitmq',
  minio: 'minio-data:/data',
};

for (const [name, mount] of Object.entries(expectedMounts)) {
  const mounts = asStringArray(services[name]?.volumes);
  expect(mounts.includes(mount), `service "${name}" must mount ${mount}`);
  const volumeName = mount.split(':')[0];
  if (volumeName !== undefined) {
    expect(volumeName in declaredVolumes, `volume "${volumeName}" must be declared`);
  }
}

for (const volume of REQUIRED_VOLUMES) {
  expect(volume in declaredVolumes, `missing declared volume "${volume}"`);
}

const postgresMounts = asStringArray(services.postgres?.volumes);
expect(
  postgresMounts.some((mount) => mount.includes('./infra/postgres/init')),
  'postgres must mount ./infra/postgres/init for per-service database creation',
);

const minioInitDepends = services['minio-init']?.depends_on;
const minioInitReady =
  typeof minioInitDepends === 'object' &&
  minioInitDepends !== null &&
  !Array.isArray(minioInitDepends) &&
  (minioInitDepends as Record<string, { condition?: string }>).minio?.condition ===
    'service_healthy';
expect(minioInitReady, 'minio-init must wait for minio with condition: service_healthy');

const seenPorts = new Map<number, string>();
for (const [name, service] of Object.entries(services)) {
  for (const entry of asStringArray(service.ports)) {
    const port = hostPort(entry);
    if (port === null) {
      continue;
    }
    const owner = seenPorts.get(port);
    expect(owner === undefined, `host port ${port} is mapped twice: ${owner} and ${name}`);
    seenPorts.set(port, name);
  }
}

if (errors.length > 0) {
  console.error(`Compose validation failed (${errors.length}):`);
  for (const error of errors) {
    console.error(`  - ${error}`);
  }
  process.exitCode = 1;
} else {
  const portList = [...seenPorts.keys()].sort((a, b) => a - b).join(', ');
  console.log(
    `Compose validation passed: ${REQUIRED_SERVICES.length} services, ` +
      `${REQUIRED_VOLUMES.length} volumes, host ports ${portList}`,
  );
}
