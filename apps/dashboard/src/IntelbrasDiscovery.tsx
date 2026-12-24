import "./specoDiscovery.css";
import { useState, type FormEvent } from 'react';
import { Radar } from 'lucide-react';
import { discoverIntelbras } from './api';
import { discoveredPreview, recorderDraft, type Report } from './recorderReport';
import type { CreateDeviceInput, InventoryDevice, Site } from './types';
import { ReportDetails } from './RecorderReview';

interface Props {
  sites: Site[];
  devices: InventoryDevice[];
  disabled: boolean;
  initialSite: string;
  onFill: (draft: CreateDeviceInput) => void;
}

/**
 * Connection basics only. Manufacturer, model, firmware, serial, channels
 * and disks are discovered from the equipment — never typed here.
 */
export default function IntelbrasDiscovery({ sites, devices, disabled, initialSite, onFill }: Props) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<{ report: Report; siteId: string } | null>(null);
  const draft = result && recorderDraft(result.report, devices);

  async function check(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || disabled) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const field = (name: string) => String(data.get(name) ?? '');
    const siteId = field('site');
    form.querySelector<HTMLInputElement>('input[type=password]')!.value = '';
    setBusy(true);
    setResult(null);
    setError('');
    try {
      const response = await discoverIntelbras({ siteId, host: field('host').trim(),
        username: field('user').trim(), password: field('password'),
        port: Number(field('port')) });
      setResult({ siteId, report: discoveredPreview(response.report) });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to read inventory.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="inventory-form speco-discovery" style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
      <button type="button" aria-expanded={open} disabled={busy || disabled}
        onClick={() => { setOpen(!open); setError(''); setResult(null); }}>
        <Radar size={18} /> {open ? 'Close discovery' : 'Add Intelbras recorder & discover'}
      </button>
      {open && <form className="speco-fields" onSubmit={check}
        onChange={() => { setResult(null); setError(''); }} autoComplete="off">
        <strong>Intelbras DVR/NVR · Local lab</strong>
        <small>Admin access required. Connection basics only — the system discovers
          manufacturer, model, firmware, serial, channels and disks from the equipment.
          Credentials are used for one read only.</small>
        <fieldset disabled={busy || disabled} style={{ display: 'grid', gap: 12, border: 0, padding: 0, minWidth: 0 }}>
          <label>Site<select name="site" required defaultValue={initialSite}>
            <option value="">Select a site</option>
            {sites.map(s => <option key={s.id} value={s.id}>{s.name} ({s.code})</option>)}
          </select></label>
          <label>Recorder address (local network)<input name="host" required
            pattern="(?:\d{1,3}\.){3}\d{1,3}" placeholder="192.168.0.20" spellCheck={false} /></label>
          <label>HTTP port<input name="port" type="number" min={1} max={65535} defaultValue={80} required /></label>
          <label>Read-only user<input name="user" required maxLength={64} autoCapitalize="none" /></label>
          <label>Recorder password<input name="password" type="password" required autoComplete="off" /></label>
          <button type="submit">{busy ? 'Reading inventory…' : 'Discover identity, channels & disks'}</button>
        </fieldset>
        {error && <p role="alert">{error}</p>}
        {result && <div aria-live="polite">
          <ReportDetails report={result.report} />
          {draft ? <>
            <small>Identity collected from the equipment. Review the recorder below before
              saving. Channels and disks are preview only.</small>
            <button type="button" disabled={disabled} onClick={() => {
              onFill({ ...draft, siteId: result.siteId });
              setOpen(false);
              setResult(null);
            }}>Fill recorder form</button>
          </> : <p role="status">Already registered — no duplicate will be created. Its collected identity keeps updating through continuous collection; check the existing device in Assets for manufacturer, model and serial with provenance.</p>}
        </div>}
      </form>}
    </section>
  );
}
