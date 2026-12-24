import "./specoDiscovery.css";
import { useState, type FormEvent } from 'react';
import { Radar } from 'lucide-react';
import { discoverSpeco } from './api';
import { recorderDraft, verifiedPreview, type Report } from './recorderReport';
import type { CreateDeviceInput, InventoryDevice, Site } from './types';
import { ReportDetails } from './RecorderReview';

interface Props {
  sites: Site[];
  devices: InventoryDevice[];
  disabled: boolean;
  initialSite: string;
  onFill: (draft: CreateDeviceInput) => void;
}

export default function SpecoDiscovery({ sites, devices, disabled, initialSite, onFill }: Props) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<{ report: Report; existing: boolean; siteId: string } | null>(null);
  const draft = result && !result.existing && recorderDraft(result.report, devices);

  async function check(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || disabled) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const field = (name: string) => String(data.get(name) ?? '');
    const serial = field('speco-recorder-serial').trim();
    const siteId = field('site');
    form.querySelector<HTMLInputElement>('input[type=password]')!.value = '';
    setBusy(true);
    setResult(null);
    setError('');
    try {
      const response = await discoverSpeco({ siteId, serial, username: field('speco-recorder-user').trim(),
        password: field('speco-recorder-secret'), port: Number(field('speco-recorder-port')) });
      setResult({ siteId, report: verifiedPreview(response.report, serial), existing: response.existing });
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
        <Radar size={18} /> {open ? 'Close discovery' : 'Add recorder & discover'}
      </button>
      {open && <form className="speco-fields" onSubmit={check}
        onChange={() => { setResult(null); setError(''); }} autoComplete="off">
        <strong>Speco N8NRL · Local lab</strong>
        <small>Admin access required. Uses the configured recorder address. Credentials are used for one read only.</small>
        <fieldset disabled={busy || disabled} style={{ display: 'grid', gap: 12, border: 0, padding: 0, minWidth: 0 }}>
          <label>Site<select name="site" required defaultValue={initialSite}>
            <option value="">Select a site</option>
            {sites.map(s => <option key={s.id} value={s.id}>{s.name} ({s.code})</option>)}
          </select></label>
          <label>Recorder serial<input name="speco-recorder-serial" autoComplete="off" data-lpignore="true" data-1p-ignore required maxLength={96} spellCheck={false} /></label>
          <label>HTTP port<input name="speco-recorder-port" autoComplete="off" type="number" min={1} max={65535} defaultValue={80} required /></label>
          <label>Read-only user<input name="speco-recorder-user" required maxLength={64} autoCapitalize="none" autoComplete="off" data-lpignore="true" data-1p-ignore placeholder="Read-only recorder user" /></label>
          <label>Recorder password<input name="speco-recorder-secret" type="password" required autoComplete="new-password" data-lpignore="true" data-1p-ignore placeholder="Recorder password (one read only)" /></label>
          <button type="submit">{busy ? 'Reading inventory…' : 'Discover channels & disks'}</button>
        </fieldset>
        {error && <p role="alert">{error}</p>}
        {result && <div aria-live="polite">
          <ReportDetails report={result.report} />
          {draft ? <>
            <small>Review the recorder below before saving. Channels and disks are preview only.</small>
            <button type="button" disabled={disabled} onClick={() => {
              onFill({ ...draft, siteId: result.siteId });
              setOpen(false);
              setResult(null);
            }}>Fill recorder form</button>
          </> : <p role="status">Already mapped or registered — no duplicate will be created. Its collected identity keeps updating through continuous collection; check the existing device in Assets for manufacturer, model and serial with provenance.</p>}
        </div>}
      </form>}
    </section>
  );
}
