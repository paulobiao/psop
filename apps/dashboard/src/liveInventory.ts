import type { FleetDevice } from './types';

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid inventory');
  return value as Record<string, unknown>;
}

function text(value: unknown) {
  return typeof value === 'string' ? value.trim().slice(0, 96) : '';
}

function identity(row: Record<string, unknown>) {
  const maker = text(row.manufacturer);
  const inferred = row.manufacturerSource === 'INFERRED_FROM_MODEL';
  return [maker && maker + (inferred ? ' (inferred)' : ''), text(row.model), text(row.firmware)]
    .filter(Boolean).join(' · ') || 'Model unavailable';
}

function index(value: unknown) {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 65535
    ? value : null;
}

function rows(value: unknown, limit: number) {
  if (value === null) return null;
  if (!Array.isArray(value) || value.length > limit) throw new Error('Invalid inventory');
  return value.map(object);
}

export function readInventory(item: FleetDevice, id: string, site: string) {
  const t = item.telemetry;
  if (item.device.id !== id || item.device.siteId !== site ||
      item.device.deviceType !== 'RECORDER' || item.device.monitoringMode !== 'DIRECT') {
    throw new Error('Wrong recorder');
  }
  if (!t || t.reportedStatus !== 'online' || !t.details?.recorderInventory) return null;
  const data = object(t.details.recorderInventory);
  const epoch = data.observedAtEpoch;
  if (data.schema !== 'psop.recorder.v1' || typeof epoch !== 'number' ||
      !Number.isSafeInteger(epoch) || epoch <= 0 || !t.isoTime ||
      Date.parse(t.isoTime) !== epoch * 1000) throw new Error('Invalid inventory time');
  const seen = new Set<number>();
  const channels = rows(data.channels, 128)?.map(c => {
    const n = index(c.channelNumber);
    if (!n || seen.has(n)) throw new Error('Ambiguous channel');
    seen.add(n);
    return { n, model: identity(c), poe: index(c.poeIndex),
      state: c.online === true ? 'Online' : c.online === false ? 'Offline' : 'Unknown',
      recording: text(c.recordingAvailability) || 'UNKNOWN' };
  });
  const disks = rows(data.disks, 32)?.map(d => {
    const size = d.sizeRaw;
    const free = d.freeSpaceRaw;
    const used = typeof size === 'number' && Number.isFinite(size) && size > 0 &&
      typeof free === 'number' && free >= 0 && free <= size
      ? (100 * (1 - free / size)).toFixed(1) + '% used' : 'Usage unknown';
    return { model: identity(d), slot: index(d.slotIndex), status: text(d.status) || 'Unknown',
      connection: text(d.interfaceType), used };
  });
  const { state, ageSeconds, offlineAfterSeconds } = item.connectivity;
  return { channels, disks, observed: new Date(epoch * 1000).toLocaleString(),
    model: [text(t.model), text(t.firmware)].filter(Boolean).join(' · '),
    stale: !['ONLINE', 'DEGRADED'].includes(state) || ageSeconds == null ||
      ageSeconds < 0 || !(ageSeconds < offlineAfterSeconds) };
}
