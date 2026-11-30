import LaundryStatus from './LaundryStatus.jsx';
import AdminLaundrySchedule, { scheduleEndpoint } from './AdminLaundrySchedule.jsx';
import { useEffect, useState } from 'react';

const dateTime = new Intl.DateTimeFormat('ro-RO', {
  timeZone: 'Europe/Bucharest', dateStyle: 'short', timeStyle: 'short',
});
const formatDate = value => value ? dateTime.format(new Date(value)) : '—';
const control = 'min-w-0 rounded-lg border border-slate-400 bg-white px-3 py-2 focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50';
const tables = [
  ['equipment', 'Echipamente', 'laundry_machines'],
  ['reservations', 'Rezervări', 'laundry_reservations'],
  ['migrations', 'Migrări', 'schema_migrations'],
  ['accounts', 'Utilizatori', 'users'],
];

export function AdminNav({ current, role }) {
  const links = [
    ['/admin/stare-servicii', 'Starea serviciilor'],
    ['/admin/rezervari', 'Rezervări'],
    ['/admin/statistici', 'Statistici'],
    ['/admin/baza-de-date', 'Baza de date'],
    ['/admin/cereri-acces', 'Cereri de acces'],
  ];
  return (
    <nav lang="ro" aria-label="Administrare" className="flex flex-wrap gap-x-5 gap-y-2">
      <a href="/cont" className="rounded py-1 underline focus-visible:outline-2 focus-visible:outline-offset-2">Contul meu</a>
      {links.filter(([href]) => role === 'admin' || ['/admin/rezervari', '/admin/statistici'].includes(href)).map(([href, label]) => (
        <a key={href} href={href} aria-current={href === current ? 'page' : undefined}
          className="rounded py-1 underline focus-visible:outline-2 focus-visible:outline-offset-2 aria-[current=page]:font-bold">
          {label}
        </a>
      ))}
    </nav>
  );
}

function useData(path) {
  const [result, setResult] = useState(null);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(path, { signal: controller.signal, cache: 'no-store' });
        if (controller.signal.aborted) return;
        if (response.status === 401) {
          window.location.replace('/autentificare');
          return;
        }
        if (response.status === 403) {
          setResult({ path, retry, denied: true });
          return;
        }
        if (!response.ok) throw new Error();
        const data = response.status === 204 ? true : await response.json();
        if (!controller.signal.aborted) setResult({ path, retry, data });
      } catch {
        if (!controller.signal.aborted) setResult({ path, retry, error: true });
      }
    }
    load();
    return () => controller.abort();
  }, [path, retry]);

  const current = result?.path === path && result.retry === retry ? result : {};
  return { ...current, reload: () => setRetry(value => value + 1) };
}

function DataPage({ title, path, result, authorized, controls, children }) {
  useEffect(() => {
    document.title = title + ' · Căminul Meu';
  }, [title]);

  if (result.denied || authorized.denied) {
    return (
      <main lang="ro" className="mx-auto grid max-w-lg gap-5 px-5 py-12">
        <h1 className="text-3xl font-bold">Acces interzis</h1>
        <a className="w-fit underline" href="/">Pagina principală</a>
      </main>
    );
  }

  return (
    <main lang="ro" className="mx-auto grid max-w-5xl gap-5 px-5 py-12">
      {authorized.allowed && <AdminNav current={path} role={authorized.data.role} />}
      <h1 className="text-3xl font-bold">{title}</h1>
      {authorized.allowed && controls}
      {result.data ? children : result.error || authorized.error ? (
        <div className="grid justify-items-start gap-2">
          <p role="alert">Datele sunt indisponibile momentan.</p>
          <button type="button" className={control}
            onClick={authorized.error ? authorized.reload : result.reload}>Încearcă din nou</button>
        </div>
      ) : <p role="status">Se încarcă…</p>}
    </main>
  );
}

function Pager({ page, hasNext, onPage }) {
  return (
    <nav aria-label="Paginare" className="flex flex-wrap items-center gap-3">
      <button type="button" className={control} disabled={page === 1} onClick={() => onPage(page - 1)}>Pagina anterioară</button>
      <span>Pagina {page}</span>
      <button type="button" className={control} disabled={!hasNext} onClick={() => onPage(page + 1)}>Pagina următoare</button>
    </nav>
  );
}

function cellValue({ name, type, render }, row) {
  return render ? render(row) : type === 'timestamptz' ? formatDate(row[name]) : row[name] ?? '—';
}

function DataTable({ label, columns, rows, compact = false }) {
  const padding = compact ? 'px-2 py-3' : 'px-4 py-3';
  return (
    <div tabIndex={0} role="region" aria-label={label}
      className="overflow-x-auto rounded-lg border border-slate-300 focus-visible:outline-2 focus-visible:outline-offset-2">
      <table className="w-full text-left text-sm">
        <thead className="bg-slate-100">
          <tr>{columns.map(({ name, label, type }) => (
            <th key={name} scope="col" className={padding}>
              {label ?? name}
              {type && <span className="block font-normal text-slate-600">{type}</span>}
            </th>
          ))}</tr>
        </thead>
        <tbody>{rows.map(row => (
          <tr key={row.id ?? row.version} className="border-t border-slate-200">
            {columns.map(column => (
              <td key={column.name} className={padding + (compact ? ' align-top' : ' min-w-24 align-top')}>
                {cellValue(column, row)}
              </td>
            ))}
          </tr>
        ))}</tbody>
      </table>
      {!rows.length && <p className="border-t border-slate-200 px-4 py-3">Nu sunt rezultate.</p>}
    </div>
  );
}

const reservationColumns = [
  { name: 'id', label: 'ID' },
  { name: 'equipment', label: 'Echipament', render: row => <>{row.equipment}<br />{row.location}</> },
  { name: 'usage', label: 'Utilizare', render: row => <>{formatDate(row.starts_at)}<br />{formatDate(row.use_ends_at)}</> },
  { name: 'handover', label: 'Predare', render: row => row.use_ends_at === row.ends_at ? '—'
    : <>{formatDate(row.use_ends_at)}<br />{formatDate(row.ends_at)}</> },
  { name: 'status', label: 'Stare', render: row => row.cancelled_at
    ? <LaundryStatus status="cancelled">Anulată</LaundryStatus> : <LaundryStatus status="reserved">Activă</LaundryStatus> },
  { name: 'cancellation_reason', label: 'Motiv' },
  { name: 'cancelled_at', label: 'Anulată la', type: 'timestamptz' },
];

const dailyLimitEndpoint = '/api/admin/reservation-daily-limit';
const usageQuotaEndpoint = '/api/admin/reservation-usage-quotas';
const timingPolicyEndpoint = '/api/admin/reservation-timing-policy';

function TimingPolicy({ policy, onSave }) {
  const groups = [
    ['Prezență și suspendare', [
      ['confirmationMinutes', 'Timp pentru confirmarea începerii (minute)', 1, 60, 1,
        'Termenul se calculează de la ora de început a rezervării.'],
      ['strikeThreshold', 'Prag pentru suspendare (strike-uri)', 1, 20, 1,
        'Pragul se verifică atunci când se acordă următorul strike.'],
    ]],
    ['Predare și Live-queue', [
      ['handoverMinutes', 'Pauză pentru predare (minute)', 0, 60, 5,
        'Alege un multiplu de 5. Pauza ocupă timp în calendar, fără să consume din cotă.'],
      ['queueOfferMinutes', 'Valabilitate ofertă Live-queue (minute)', 1, 30, 1,
        'Oferta poate expira mai devreme dacă intervalul disponibil o cere.'],
    ]],
  ];
  return <form className="grid gap-4" onSubmit={event => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const values = Object.fromEntries([...fields].map(([name, value]) => [name, Number(value)]));
    onSave(timingPolicyEndpoint, 'PUT', values, 'Regulile de rezervare au fost salvate.');
  }}>
    {groups.map(([title, fields]) => <fieldset key={title} className="grid gap-3 rounded-lg border border-slate-300 p-4 sm:grid-cols-2">
      <legend className="px-1 font-semibold">{title}</legend>
      {fields.map(([name, label, min, max, step, hint]) => <label key={name} className="grid content-start gap-1">
        {label}
        <input name={name} type="number" min={min} max={max} step={step} required className={control}
          aria-describedby={name + '-hint'} defaultValue={policy[name]} />
        <span id={name + '-hint'} className="text-sm text-slate-600">{hint}</span>
      </label>)}
    </fieldset>)}
    <button className={control + ' w-fit'}>Salvează regulile de rezervare</button>
  </form>;
}

function AttendancePolicy({ policy, onSave }) {
  return <form className="flex flex-wrap items-end gap-3" onSubmit={event => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    onSave('/api/admin/reservation-attendance-policy', 'PUT', {
      strikeWindowDays: Number(fields.get('window')),
      suspensionHours: Number(fields.get('hours')),
    }, 'Regula a fost salvată.');
  }}>
    <label className="grid gap-1">
      Fereastra strike-urilor (zile)
      <input name="window" type="number" required min="1" className={control} defaultValue={policy.strikeWindowDays} />
    </label>
    <label className="grid gap-1">
      Suspendare (ore)
      <input name="hours" type="number" required min="1" className={control} defaultValue={policy.suspensionHours} />
    </label>
    <button className={control}>Salvează regula</button>
  </form>;
}

function DailyLimit({ policy, onSave }) {
  return <form className="flex flex-wrap items-end gap-3" onSubmit={event => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    onSave(dailyLimitEndpoint, 'PUT', { dailyLimit: Number(fields.get('dailyLimit')) }, 'Limita zilnică a fost salvată.');
  }}>
    <label className="grid gap-1">
      Rezervări pe rezident pe zi (spălare și uscare)
      <input name="dailyLimit" type="number" required min="1" max="2147483647" className={control}
        defaultValue={policy.dailyLimit} />
    </label>
    <button className={control}>Salvează limita</button>
  </form>;
}

function UsageQuotas({ policy, onSave }) {
  return <form className="flex flex-wrap items-end gap-3" onSubmit={event => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    onSave(usageQuotaEndpoint, 'PUT', {
      washerMinutes: Number(fields.get('washerMinutes')),
      dryerMinutes: Number(fields.get('dryerMinutes')),
    }, 'Cotele de utilizare au fost salvate.');
  }}>
    <label className="grid gap-1">
      Spălare (minute)
      <input name="washerMinutes" type="number" required min="1" max="2147483647" className={control}
        defaultValue={policy.washerMinutes} />
    </label>
    <label className="grid gap-1">
      Uscare (minute)
      <input name="dryerMinutes" type="number" required min="1" max="2147483647" className={control}
        defaultValue={policy.dryerMinutes} />
    </label>
    <button className={control}>Salvează cotele</button>
  </form>;
}

function AdminReservations({ path, authorized }) {
  const [filters, setFilters] = useState({ machineId: '', day: '', status: '' });
  const [page, setPage] = useState(1);
  const reservationId = new URLSearchParams(window.location.search).get('rezervare');
  const params = new URLSearchParams({ page });
  if (reservationId) params.set('reservationId', reservationId);
  else for (const [key, value] of Object.entries(filters)) {
    if (value) params.set(key, value);
  }
  const result = useData(authorized.allowed ? '/api/admin/reservations?' + params : null);
  const equipment = useData(authorized.allowed && !reservationId ? '/api/laundry-machines' : null);
  const policy = useData(authorized.allowed && !reservationId ? '/api/admin/reservation-attendance-policy' : null);
  const dailyLimit = useData(authorized.allowed && !reservationId ? dailyLimitEndpoint : null);
  const usageQuotas = useData(authorized.allowed && !reservationId ? usageQuotaEndpoint : null);
  const timings = useData(authorized.allowed && !reservationId ? timingPolicyEndpoint : null);
  const schedule = useData(authorized.allowed && !reservationId ? scheduleEndpoint : null);
  const [feedback, setFeedback] = useState(null);
  const [editing, setEditing] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (authorized.allowed && window.location.hash === '#reguli-de-rezervare') {
      document.getElementById('reguli-de-rezervare')?.focus();
    }
  }, [authorized.allowed]);

  async function saveAttendance(url, method, body, message) {
    if (saving) return;
    setSaving(true);
    setFeedback(null);
    try {
      const response = await fetch(url, {
        method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      if (response.status === 401) {
        window.location.replace('/autentificare');
        return;
      }
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new Error(error.message ?? 'Modificarea nu a putut fi salvată.');
      }
      setEditing(null);
      setFeedback({ message, timing: url === timingPolicyEndpoint });
      if (url === dailyLimitEndpoint) dailyLimit.reload();
      else if (url === usageQuotaEndpoint) usageQuotas.reload();
      else if (url === timingPolicyEndpoint) timings.reload();
      else if (url.startsWith(scheduleEndpoint)) schedule.reload();
      else if (method === 'PUT') policy.reload();
      else result.reload();
    } catch (error) {
      setFeedback({ message: error.message, error: true, timing: url === timingPolicyEndpoint });
    } finally {
      setSaving(false);
    }
  }

  const columns = [...reservationColumns, {
    name: 'strike_resident_email', label: 'Rezident', render: row =>
      <span className="[overflow-wrap:anywhere]">{row.strike_resident_email ?? '—'}</span>,
  }, {
    name: 'strike', label: 'Strike', render: row => {
      if (!row.strike_at) return '—';
      if (row.corrected_at) return <>Corectat · {row.correction_reason}</>;
      if (editing !== row.id) {
        return <button className={control} onClick={() => setEditing(row.id)}>Corectează strike-ul</button>;
      }
      return <form className="grid gap-2" onSubmit={event => {
        event.preventDefault();
        const reason = new FormData(event.currentTarget).get('reason');
        saveAttendance('/api/admin/reservations/' + row.id + '/strike-correction', 'POST', { reason }, 'Strike-ul a fost corectat.');
      }}>
        <label className="grid gap-1">
          Motivul corecției
          <input name="reason" required maxLength={500} className={control} />
        </label>
        <button className={control} disabled={saving}>Confirmă corecția</button>
        <button type="button" className={control} disabled={saving} onClick={() => setEditing(null)}>Renunță</button>
      </form>;
    },
  }];


  function filter(event) {
    const { name, value } = event.target;
    setFilters(previous => ({ ...previous, [name]: value }));
    setPage(1);
  }

  return (
    <DataPage title={reservationId ? 'Rezervare' : 'Rezervări'} path={path} result={result} authorized={authorized} controls={
      <>
        {feedback && !feedback.timing && <p role={feedback.error ? 'alert' : 'status'}>{feedback.message}</p>}
        {reservationId ? <a className="w-fit underline" href="/admin/rezervari">Toate rezervările</a> : <>
          <nav aria-label="Pe această pagină" className="flex flex-wrap gap-x-5 gap-y-2">
            <a className="w-fit underline" href="#reguli-de-rezervare">Reguli de rezervare</a>
            <a className="w-fit underline" href="#filtre-rezervari">Filtrează rezervările</a>
          </nav>
          <section id="reguli-de-rezervare" tabIndex={-1} aria-labelledby="titlu-reguli-rezervare" className="grid gap-3">
            <h2 id="titlu-reguli-rezervare" className="text-lg font-semibold">Reguli de rezervare</h2>
            {authorized.data?.role === 'administrator' && <a className="w-fit underline"
              href="/ghid-de-utilizare?inapoi=%2Fadmin%2Frezervari%23reguli-de-rezervare#reguli-de-rezervare-configurabile">
              Cum configurezi aceste reguli
            </a>}
            <p className="text-sm text-slate-600">Rezervările și ofertele deja emise își păstrează timpii.</p>
            {feedback?.timing && <p role={feedback.error ? 'alert' : 'status'}>{feedback.message}</p>}
            {timings.data ? <fieldset disabled={saving}>
              <TimingPolicy key={JSON.stringify(timings.data)} policy={timings.data} onSave={saveAttendance} />
            </fieldset> : timings.error ? <button type="button" className={control + ' w-fit'} onClick={timings.reload}>
              Reîncarcă regulile de rezervare
            </button> : <p role="status">Se încarcă regulile de rezervare…</p>}
          </section>
          {schedule.data && <AdminLaundrySchedule policy={schedule.data} onSave={saveAttendance} saving={saving} />}
          {schedule.error && <button type="button" className={control + ' w-fit'} onClick={schedule.reload}>
            Reîncarcă programul
          </button>}
          {policy.data && <fieldset disabled={saving} className="grid gap-2">
            <legend className="font-semibold">Regulă de neprezentare</legend>
            <AttendancePolicy policy={policy.data} onSave={saveAttendance} />
          </fieldset>}
          {policy.error && <button type="button" className={control + ' w-fit'} onClick={policy.reload}>
            Reîncarcă regula de neprezentare
          </button>}
          {dailyLimit.data && <fieldset disabled={saving} className="grid gap-2">
            <legend className="font-semibold">Limită zilnică</legend>
            <DailyLimit key={dailyLimit.data.dailyLimit} policy={dailyLimit.data} onSave={saveAttendance} />
          </fieldset>}
          {dailyLimit.error && <button type="button" className={control + ' w-fit'} onClick={dailyLimit.reload}>
            Reîncarcă limita zilnică
          </button>}
          {usageQuotas.data && <fieldset disabled={saving} className="grid gap-2">
            <legend className="font-semibold">Cote pe 7 zile, per rezident</legend>
            <UsageQuotas key={`${usageQuotas.data.washerMinutes}-${usageQuotas.data.dryerMinutes}`}
              policy={usageQuotas.data} onSave={saveAttendance} />
          </fieldset>}
          {usageQuotas.error && <button type="button" className={control + ' w-fit'} onClick={usageQuotas.reload}>
            Reîncarcă cotele de utilizare
          </button>}
          <div id="filtre-rezervari" className="grid items-end gap-3 sm:grid-cols-3">
            <div className="grid gap-1">
              <label htmlFor="admin-equipment">Echipament</label>
              <select id="admin-equipment" className={control} name="machineId" value={filters.machineId} onChange={filter}>
                <option value="">Toate echipamentele</option>
                {equipment.data?.map(machine => (
                  <option key={machine.id} value={machine.id}>{machine.name} · {machine.location}</option>
                ))}
              </select>
            </div>
            <label className="grid gap-1">
              Zi
              <input className={control} name="day" type="date" value={filters.day} onChange={filter} />
            </label>
            <div className="grid gap-1">
              <label htmlFor="admin-reservation-status">Stare</label>
              <select id="admin-reservation-status" className={control} name="status" value={filters.status} onChange={filter}>
                <option value="">Toate stările</option>
                <option value="active">Active</option>
                <option value="cancelled">Anulate</option>
              </select>
            </div>
          </div>
          {equipment.error && <button type="button" className={control + ' w-fit'} onClick={equipment.reload}>
            Reîncarcă echipamentele
          </button>}
        </>}
      </>
    }>
      {result.data && (reservationId
        ? result.data.items[0] ? <dl className="grid gap-4 rounded-lg border border-slate-300 p-4 sm:grid-cols-2">
          {columns.map(column => <div key={column.name}>
            <dt className="font-semibold">{column.label}</dt>
            <dd>{cellValue(column, result.data.items[0])}</dd>
          </div>)}
        </dl> : <p>Rezervarea nu a fost găsită.</p>
        : <>
          <DataTable label="Rezervări" columns={columns} rows={result.data.items} />
          <Pager page={page} hasNext={result.data.hasNext} onPage={setPage} />
        </>)}
    </DataPage>
  );
}

function AdminDatabase({ path, authorized }) {
  const [table, setTable] = useState(tables[0][0]);
  const [page, setPage] = useState(1);
  const result = useData(authorized.allowed ? '/api/admin/database/' + table + '?page=' + page : null);
  const [, label, sqlName] = tables.find(([key]) => key === table);

  return (
    <DataPage title="Baza de date" path={path} result={result} authorized={authorized} controls={
      <div className="grid w-fit gap-1">
        <label htmlFor="admin-database-table">Tabel</label>
        <select id="admin-database-table" className={control} value={table} onChange={event => {
          setTable(event.target.value);
          setPage(1);
        }}>
          {tables.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
      </div>
    }>
      {result.data && <>
        <h2 className="text-lg font-semibold">{label} <code className="text-sm font-normal">{sqlName}</code></h2>
        <DataTable label={label} columns={result.data.columns} rows={result.data.rows} />
        <Pager page={page} hasNext={result.data.hasNext} onPage={setPage} />
      </>}
    </DataPage>
  );
}

const statisticsRooms = [
  ['', 'Toate încăperile'],
  ['1', 'Spălătoria 1'],
  ['2', 'Spălătoria 2'],
  ['uscatorie', 'Uscătoria'],
];
const minuteFormat = new Intl.NumberFormat('ro-RO', { maximumFractionDigits: 1 });
const formatMinutes = minutes => minutes > 0 && minutes < 0.05 ? '< 0,1' : minuteFormat.format(minutes);
const rankingColumns = [
  { name: 'email', label: 'E-mail', render: row => <span className="break-all">{row.email}</span> },
  { name: 'washerMinutes', label: 'Spălare (min)', render: row => formatMinutes(row.washerMinutes) },
  { name: 'dryerMinutes', label: 'Uscare (min)', render: row => formatMinutes(row.dryerMinutes) },
  { name: 'totalMinutes', label: 'Total (min)', render: row => <strong>{formatMinutes(row.totalMinutes)}</strong> },
];

function HourlyUsage({ rows, room, onRoomChange }) {
  const minutesByHour = Array(24).fill(0);
  for (const row of rows) {
    if (!room || row.room === room) minutesByHour[row.hour] += row.minutes;
  }
  const maxMinutes = Math.max(...minutesByHour);

  return (
    <section className="grid gap-3" aria-labelledby="usage-heading">
      <h2 id="usage-heading" className="text-xl font-semibold">Utilizare pe ore</h2>
      <label className="grid w-full max-w-xs gap-1">
        Încăpere
        <select className={control} value={room} onChange={event => onRoomChange(event.target.value)}>
          {statisticsRooms.map(([id, name]) => <option value={id} key={id}>{name}</option>)}
        </select>
      </label>
      {maxMinutes ? (
        <ul aria-label="Minute de utilizare confirmată pe ore" className="grid gap-2 text-sm">
          {minutesByHour.map((minutes, hour) => (
              <li key={hour} className="grid grid-cols-[3rem_minmax(0,1fr)_auto] items-center gap-2 tabular-nums">
                <span>{String(hour).padStart(2, '0')}:00</span>
                <span aria-hidden="true" className="h-3 overflow-hidden rounded bg-slate-100">
                  <span className="block h-full rounded bg-[#426C59]" style={{ width: 100 * minutes / maxMinutes + '%' }} />
                </span>
                <span className="min-w-16 text-right">{formatMinutes(minutes)} min</span>
              </li>
          ))}
        </ul>
      ) : <p role="status">Nu există utilizare confirmată pentru selecția curentă.</p>}
    </section>
  );
}

function AdminStatistics({ path, authorized }) {
  const [period, setPeriod] = useState(null);
  const [draft, setDraft] = useState(null);
  const [room, setRoom] = useState('');
  const query = period ? '?' + new URLSearchParams(period) : '';
  const result = useData(authorized.allowed ? '/api/admin/statistics' + query : null);
  const selected = draft ?? result.data?.period;
  const applyPeriod = event => {
    event.preventDefault();
    if (selected.from === period?.from && selected.to === period.to) {
      result.reload();
    } else {
      setPeriod(selected);
    }
  };
  const dateFilters = (
    <form className="flex flex-wrap items-end gap-3" onSubmit={applyPeriod}>
      <label className="grid gap-1">
        De la
        <input className={control} type="date" value={selected?.from ?? ''} max={selected?.to}
          required disabled={!selected}
          onChange={event => setDraft({ ...selected, from: event.target.value })} />
      </label>
      <label className="grid gap-1">
        Până la
        <input className={control} type="date" value={selected?.to ?? ''} min={selected?.from}
          required disabled={!selected}
          onChange={event => setDraft({ ...selected, to: event.target.value })} />
      </label>
      <button className={control} disabled={!selected?.from || !selected.to}>Aplică perioada</button>
    </form>
  );
  const data = result.data;

  return (
    <DataPage title="Statistici" path={path} result={result} authorized={authorized} controls={dateFilters}>
      {data && <>
        <HourlyUsage rows={data.hourlyUsage} room={room} onRoomChange={setRoom} />
        <section className="grid gap-3" aria-labelledby="ranking-heading">
          <h2 id="ranking-heading" className="text-xl font-semibold">Clasamentul rezidenților</h2>
          {data.ranking.length ? (
            <DataTable label="Clasamentul rezidenților după utilizarea confirmată" columns={rankingColumns} compact
              rows={data.ranking.map(row => ({ ...row, id: row.email }))} />
          ) : <p>Nu există utilizare confirmată în perioada selectată.</p>}
        </section>
        <section className="grid gap-2" aria-labelledby="maintenance-heading">
          <h2 id="maintenance-heading" className="text-xl font-semibold">Timp mediu de rezolvare</h2>
          {data.maintenance.resolvedCount ? (
            <p><strong>{formatMinutes(data.maintenance.averageMinutes)} min</strong> · Sesizări rezolvate: {data.maintenance.resolvedCount}</p>
          ) : <p>Nicio sesizare rezolvată în perioada selectată.</p>}
        </section>
      </>}
    </DataPage>
  );
}

export default function AdminData({ path }) {
  const access = useData('/api/auth/session');
  const statistics = path === '/admin/statistici';
  const reservations = path === '/admin/rezervari';
  const role = access.data?.role;
  const allowed = role === 'admin' || ((reservations || statistics) && role === 'administrator');
  const authorized = { ...access, allowed, denied: access.denied || (Boolean(role) && !allowed) };
  if (statistics) return <AdminStatistics path={path} authorized={authorized} />;
  return reservations ? <AdminReservations path={path} authorized={authorized} />
    : <AdminDatabase path={path} authorized={authorized} />;
}
