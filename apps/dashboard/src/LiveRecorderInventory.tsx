import { useEffect, useState } from 'react';
import { getDeviceTelemetry } from './api';
import { readInventory } from './liveInventory';

type Report = ReturnType<typeof readInventory>;

function Snapshot({ id, site }: { id: string; site: string }) {
  const [value, setValue] = useState<Report | undefined>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const item = await getDeviceTelemetry(id, controller.signal);
        if (controller.signal.aborted) return;
        setValue(readInventory(item, id, site));
        setFailed(false);
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(refresh, 30000);
      }
    }
    void refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [id, site]);

  if (failed) return <p role="alert">Inventory unavailable. Retrying in 30 seconds.</p>;
  if (value === undefined) return <p role="status">Loading inventory…</p>;
  if (value === null) return <p>No inventory in the latest telemetry. Check the Speco collector.</p>;
  return (
    <div style={{ overflowWrap: 'anywhere', marginTop: 12 }}>
      <small>{value.stale ? 'Historical snapshot · ' : 'Last report · '}{value.observed}</small>
      <p>{value.model}</p>
      <strong>Channels · {value.channels?.length ?? 'Unknown'}</strong>
      {value.channels === undefined && <p>Channel list unavailable.</p>}
      {value.channels?.map(c => (
        <p key={c.n}>
          <b>CH {c.n}</b>{c.poe && ' · PoE ' + c.poe} · {c.state} · Recording {c.recording}
          <br /><small>{c.model}</small>
        </p>
      ))}
      <strong>Disks · {value.disks?.length ?? 'Unknown'}</strong>
      {value.disks === undefined && <p>Storage query unavailable.</p>}
      {value.disks?.length === 0 && <p role="status">No disk installed according to recorder.</p>}
      {value.disks?.map((d, i) => (
        <p key={i}>
          <b>{d.slot ? 'Slot ' + d.slot : 'Disk'}</b> · {d.status} · {d.used}
          <br /><small>{d.model} {d.connection}</small>
        </p>
      ))}
      <small>Recorder observations only. Recording status does not verify playback.</small>
    </div>
  );
}

export default function LiveRecorderInventory({ id, site }: { id: string; site: string }) {
  const [open, setOpen] = useState(false);
  return (
    <details style={{ gridColumn: '1 / -1', minWidth: 0 }}
      onToggle={event => setOpen(event.currentTarget.open)}>
      <summary style={{ cursor: 'pointer' }}>Channels &amp; disks</summary>
      {open && <Snapshot key={id + site} id={id} site={site} />}
    </details>
  );
}
