import type { CreateDeviceInput, InventoryDevice } from './types';

function invalid(): never {
  throw new Error('Invalid or incomplete PSOP recorder report.');
}

function row(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid();
  return value as Record<string, unknown>;
}

function label(value: unknown): string {
  if (value == null) return '';
  if (typeof value !== 'string' || value.length > 256 || /[\x00-\x1f]/.test(value)) invalid();
  return value.trim();
}

function assets(value: unknown) {
  if (!Array.isArray(value) || value.length > 1024) invalid();
  return value.map(row);
}

function identity(item: Record<string, unknown>) {
  return {
    model: label(item.model),
    serial: label(item.serial),
    manufacturer: label(item.manufacturer),
    inferred: item.manufacturerSource === 'INFERRED_FROM_MODEL',
    firmware: label(item.firmware),
  };
}

export function parseReport(raw: string) {
  const report = row(JSON.parse(raw));
  if (report.schema !== 'psop.inventory.v1' ||
      !['SPECO_NVR_REPORT', 'INTELBRAS_CGI_REPORT'].includes(String(report.source)) ||
      report.reachable !== true) invalid();
  const epoch = report.observedAtEpoch;
  if (typeof epoch !== 'number' || !Number.isSafeInteger(epoch) ||
      epoch <= 0 || epoch > 253402300799) invalid();
  const source = row(report.recorder);
  const recorder = identity(source);
  if (!/^[a-z0-9._-]{1,96}$/i.test(recorder.serial) ||
      /^(unknown|null|none|0+|-+)$/i.test(recorder.serial)) invalid();
  const host = label(source.host);
  const ipAddress = host.split('.').length === 4 &&
    host.split('.').every(x => /^(0|[1-9]\d{0,2})$/.test(x) && Number(x) <= 255)
    ? host : '';
  const seen = new Set<number>();
  const channels = assets(report.channels).map(c => {
    const number = c.channelNumber;
    if (typeof number !== 'number' || !Number.isSafeInteger(number) ||
        number < 1 || seen.has(number)) invalid();
    seen.add(number);
    return { ...identity(c), number, name: label(c.name),
      state: c.online === true ? 'Online' : c.online === false ? 'Offline' : 'Unknown',
      recording: label(c.recordingAvailability) };
  });
  const disks = assets(report.disks).map(d => {
    const numeric = (v: unknown) => typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : v;
    const size = numeric(d.sizeRaw);
    const free = numeric(d.freeSpaceRaw);
    const used = typeof size === 'number' && Number.isFinite(size) && size > 0 &&
      typeof free === 'number' && free >= 0 && free <= size
      ? (100 * (1 - free / size)).toFixed(1) + '%' : 'Unknown';
    return { ...identity(d), status: label(d.status), used };
  });
  return { recorder, ipAddress, name: label(source.name), channels, disks,
    storage: label(report.storageState) || 'UNKNOWN', observed: new Date(epoch * 1000) };
}

export type Report = ReturnType<typeof parseReport>;

export function recorderDraft(report: Report, devices: InventoryDevice[]) {
  const r = report.recorder;
  const serial = r.serial.toUpperCase();
  const externalId = 'NVR-' + serial;
  if (devices.some(d => d.externalId.trim().toUpperCase() === externalId ||
    d.serialNumber?.trim().toUpperCase() === serial)) return null;
  const draft: Omit<CreateDeviceInput, 'siteId'> = {
    name: report.name && report.name !== 'Device Name' ? report.name : r.model || externalId,
    externalId, deviceType: 'RECORDER', monitoringMode: 'DIRECT', gatewayDeviceId: null,
    manufacturer: r.inferred ? '' : r.manufacturer, model: r.model,
    firmwareVersion: r.firmware, ipAddress: report.ipAddress, serialNumber: r.serial,
    expectedHeartbeatInterval: 60, status: 'ACTIVE',
  };
  return draft;
}

export function verifiedPreview(raw: unknown, expected: string) {
  const report = parseReport(JSON.stringify(raw));
  if (report.recorder.serial.toUpperCase() !== expected.trim().toUpperCase()) invalid();
  return report;
}

/** Intelbras discovery: identity comes from the equipment, never typed. */
export function discoveredPreview(raw: unknown) {
  return parseReport(JSON.stringify(raw));
}
