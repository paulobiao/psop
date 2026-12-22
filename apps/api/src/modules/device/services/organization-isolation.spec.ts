/**
 * Tenancy decision (2026-12-22): client = organization, stores = sites.
 * There is no per-site ACL, so the organization boundary is the only
 * isolation boundary between clients. These tests pin that boundary:
 * organization A must not read or mutate organization B's devices, sites
 * or overview, and cross-organization attempts must look like "not found"
 * (404), never like "exists but forbidden".
 *
 * Runs without a database: real services over in-memory fakes, plus the
 * real repositories over a fake Prisma client to pin the org-scoped
 * `where` clauses the queries are built with.
 */
jest.mock('../../../database/prisma.service.js', () => ({
  PrismaService: class {},
}));
jest.mock('../../alert/services/alert.service.js', () => ({
  AlertService: class {},
}));
jest.mock('./device-telemetry.service.js', () => ({
  DeviceTelemetryService: class {},
}));
jest.mock('./device-connectivity-events.service.js', () => ({
  DeviceConnectivityEventsService: class {},
}));
jest.mock('./edge-agent-runtime.service.js', () => ({
  EdgeAgentRuntimeService: class {},
}));

import { NotFoundException } from '@nestjs/common';
import { OperationsOverviewService } from '../../operations/services/operations-overview.service.js';
import { SiteRepository } from '../../site/repositories/site.repository.js';
import { SiteService } from '../../site/services/site.service.js';
import { DeviceRepository } from '../repositories/device.repository.js';
import { DeviceService } from './device.service.js';

const ORG_A = 'org-a';
const ORG_B = 'org-b';

interface FakeDevice {
  id: string;
  siteId: string;
  organizationId: string;
  name: string;
  deviceType: string;
  monitoringMode: string;
  gatewayDeviceId: string | null;
  status: string;
  deletedAt: Date | null;
}

const deviceB: FakeDevice = {
  id: 'device-b',
  siteId: 'site-b',
  organizationId: ORG_B,
  name: 'Client B camera',
  deviceType: 'CAMERA',
  monitoringMode: 'DIRECT',
  gatewayDeviceId: null,
  status: 'ACTIVE',
  deletedAt: null,
};

function makeDeviceService() {
  const devices = [deviceB];
  const repository = {
    findAll: jest.fn(async (organizationId: string) =>
      devices.filter((d) => d.organizationId === organizationId),
    ),
    findById: jest.fn(async (id: string, organizationId?: string) =>
      devices.find(
        (d) =>
          d.id === id &&
          (organizationId === undefined ||
            d.organizationId === organizationId),
      ) ?? null,
    ),
    siteBelongsToOrganization: jest.fn(
      async (siteId: string, organizationId: string) =>
        siteId === 'site-b' && organizationId === ORG_B,
    ),
    countManagedDevices: jest.fn(async () => 0),
    create: jest.fn(async (data: unknown) => data),
    update: jest.fn(async (id: string, data: unknown) => ({
      id,
      ...(data as object),
    })),
    softDelete: jest.fn(async (id: string) => ({ id })),
  };
  const alertService = {
    resolveConnectivityAlert: jest.fn(async () => undefined),
  };
  const service = new DeviceService(
    repository as never,
    alertService as never,
  );
  return { service, repository };
}

function makeSiteService() {
  const sites = [
    { id: 'site-b', organizationId: ORG_B, name: 'Client B store' },
  ];
  const repository = {
    findAll: jest.fn(async (organizationId: string) =>
      sites.filter((s) => s.organizationId === organizationId),
    ),
    findById: jest.fn(
      async (id: string, organizationId: string) =>
        sites.find(
          (s) => s.id === id && s.organizationId === organizationId,
        ) ?? null,
    ),
    create: jest.fn(async (data: unknown) => data),
    update: jest.fn(async (id: string, data: unknown) => ({
      id,
      ...(data as object),
    })),
    softDelete: jest.fn(async (id: string) => ({ id })),
  };
  const service = new SiteService(repository as never);
  return { service, repository };
}

describe('organization isolation (client = organization)', () => {
  it('device of org B is not found for org A, and list is empty', async () => {
    const { service, repository } = makeDeviceService();

    await expect(service.findOne(ORG_A, deviceB.id)).rejects.toThrow(
      NotFoundException,
    );
    expect(repository.findById).toHaveBeenCalledWith(deviceB.id, ORG_A);
    await expect(service.findAll(ORG_A)).resolves.toEqual([]);
    // Sanity: the owner organization still sees it.
    await expect(service.findOne(ORG_B, deviceB.id)).resolves.toMatchObject(
      { id: deviceB.id },
    );
  });

  it('org A cannot update or delete a device of org B', async () => {
    const { service, repository } = makeDeviceService();

    await expect(
      service.update(ORG_A, deviceB.id, { name: 'hijacked' } as never),
    ).rejects.toThrow(NotFoundException);
    await expect(service.remove(ORG_A, deviceB.id)).rejects.toThrow(
      NotFoundException,
    );
    expect(repository.update).not.toHaveBeenCalled();
    expect(repository.softDelete).not.toHaveBeenCalled();
  });

  it('org A cannot create a device inside a site of org B', async () => {
    const { service, repository } = makeDeviceService();

    await expect(
      service.create(ORG_A, {
        siteId: 'site-b',
        name: 'planted',
        externalId: 'PLANTED-1',
        deviceType: 'CAMERA',
      } as never),
    ).rejects.toThrow(NotFoundException);
    expect(repository.create).not.toHaveBeenCalled();
  });

  it('site of org B is not found, updatable or deletable for org A', async () => {
    const { service, repository } = makeSiteService();

    await expect(service.findOne(ORG_A, 'site-b')).rejects.toThrow(
      NotFoundException,
    );
    await expect(service.findAll(ORG_A)).resolves.toEqual([]);
    await expect(
      service.update(ORG_A, 'site-b', { name: 'hijacked' } as never),
    ).rejects.toThrow(NotFoundException);
    await expect(service.remove(ORG_A, 'site-b')).rejects.toThrow(
      NotFoundException,
    );
    expect(repository.update).not.toHaveBeenCalled();
    expect(repository.softDelete).not.toHaveBeenCalled();
  });

  it('overview for org A is built only from org A queries', async () => {
    const seen: string[] = [];
    const record =
      (label: string, value: unknown) =>
      async (organizationId: string) => {
        seen.push(`${label}:${organizationId}`);
        return value;
      };
    const overview = new OperationsOverviewService(
      {
        findFleet: record('fleet', {
          devices: [],
          summary: {
            total: 0,
            online: 0,
            degraded: 0,
            offline: 0,
            neverSeen: 0,
            unknown: 0,
            collectionIssues: 0,
            partialCollection: 0,
          },
        }),
      } as never,
      { findAll: record('inventory', []) } as never,
      {
        findActive: record('alerts', []),
        findRecentConnectivityIncidents: async (
          organizationId: string,
          _limit: number,
        ) => {
          seen.push(`incidents:${organizationId}`);
          return [];
        },
        getConnectivityIncidentAnalytics: async (
          organizationId: string,
        ) => {
          seen.push(`analytics:${organizationId}`);
          return {};
        },
      } as never,
      {
        findRecent: async (_limit: number, organizationId: string) => {
          seen.push(`events:${organizationId}`);
          return [];
        },
      } as never,
      { findByOrganization: record('agents', []) } as never,
    );

    const result = await overview.getOverview(ORG_A);

    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((entry) => entry.endsWith(`:${ORG_A}`))).toBe(true);
    expect(result.fleet).toEqual([]);
    expect(result.gatewayManaged).toEqual([]);
    expect(result.summary.cameras).toBe(0);
  });

  it('real repositories scope device/site queries by organization', async () => {
    const deviceFindFirst = jest.fn(async () => null);
    const deviceFindMany = jest.fn(async () => []);
    const siteFindFirst = jest.fn(async () => null);
    const prisma = {
      device: { findFirst: deviceFindFirst, findMany: deviceFindMany },
      site: { findFirst: siteFindFirst },
    };
    const devices = new DeviceRepository(prisma as never);
    const sites = new SiteRepository(prisma as never);

    await devices.findById(deviceB.id, ORG_A);
    expect(deviceFindFirst).toHaveBeenCalledWith({
      where: {
        id: deviceB.id,
        deletedAt: null,
        site: { organizationId: ORG_A, deletedAt: null },
      },
    });

    await devices.findAll(ORG_A);
    expect(deviceFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          deletedAt: null,
          site: { organizationId: ORG_A, deletedAt: null },
        },
      }),
    );

    await sites.findById('site-b', ORG_A);
    expect(siteFindFirst).toHaveBeenCalledWith({
      where: { id: 'site-b', organizationId: ORG_A, deletedAt: null },
    });
  });
});
