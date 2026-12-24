import { useRef, useState } from 'react';
import type { CreateDeviceInput, InventoryDevice } from './types';
import { parseReport, recorderDraft, type Report } from './recorderReport';

interface Props {
  devices: InventoryDevice[];
  disabled: boolean;
  onFill: (draft: Omit<CreateDeviceInput, 'siteId'>) => void;
}

function description(item: Report['recorder']) {
  return [item.manufacturer && item.manufacturer + (item.inferred ? ' (inferred)' : ''),
    item.model, item.firmware, item.serial && 'SN ' + item.serial].filter(Boolean).join(' · ');
}

export default function RecorderReview({ devices, disabled, onFill }: Props) {
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState('');
  const request = useRef(0);
  const draft = report && recorderDraft(report, devices);

  async function load(file?: File) {
    const id = ++request.current;
    setReport(null);
    setError('');
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) return setError('Maximum file size is 2 MB.');
    try {
      const result = parseReport(await file.text());
      if (id === request.current) setReport(result);
    } catch {
      if (id === request.current) setError('Select a valid PSOP v1 Speco report with a recorder serial.');
    }
  }

  return (
    <details style={{ overflowWrap: 'anywhere', minWidth: 0 }}>
      <summary style={{ cursor: 'pointer' }}>Review a recorder inventory</summary>
      <p>Local snapshot only. Check the site and date before using these values.</p>
      <label>
        PSOP inventory JSON
        <input type="file" accept=".json,application/json" disabled={disabled}
          style={{ maxWidth: '100%' }}
          onChange={e => { void load(e.currentTarget.files?.[0]); e.currentTarget.value = ''; }} />
      </label>
      {error && <p role="alert">{error}</p>}
      {report && (
        <div aria-live="polite">
          <ReportDetails report={report} />
          {draft ? (
            <>
              <p>Replaces the form below. Channels, disks and inferred brands stay in this preview.</p>
              <button type="button" disabled={disabled} onClick={() => onFill(draft)}>
                Fill recorder form
              </button>
            </>
          ) : <p role="status">Serial or external ID already in inventory — no duplicate will be created. Collected identity updates through continuous collection; check the existing device in Assets.</p>}
        </div>
      )}
    </details>
  );
}

export function ReportDetails({ report }: { report: Report }) {
  return <>
          <p><strong>{report.name || 'Recorder'}</strong> · {report.observed.toLocaleString()}</p>
          <p>{description(report.recorder)}</p>
          <strong>Channels ({report.channels.length})</strong>
          {report.channels.map(c => (
            <p key={c.number}>CH {c.number} · {c.name} · {c.state} · {c.recording || 'Unknown'}
              <br />{description(c)}</p>
          ))}
          <strong>{report.storage === 'UNKNOWN' ? 'Disk status unavailable' :
            'Disks (' + report.disks.length + ') · ' + report.storage}</strong>
          {report.disks.map((d, i) => (
            <p key={i}>{description(d)}<br />{d.status || 'Unknown'} · Used {d.used}</p>
          ))}
  </>;
}
