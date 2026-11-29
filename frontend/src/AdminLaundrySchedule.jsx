import { useState } from 'react';

export const scheduleEndpoint = '/api/admin/laundry-schedule';
const weekdays = ['Luni', 'Marți', 'Miercuri', 'Joi', 'Vineri', 'Sâmbătă', 'Duminică'];
const control = 'min-w-0 rounded-lg border border-slate-400 bg-white px-3 py-2';
const emptyHours = { opens: '', closes: '' };

function HoursFields({ hours, onChange, label }) {
  return <div className="flex flex-wrap items-end gap-2">
    <label className="flex items-center gap-2">
      <input type="checkbox" checked={hours === null}
        onChange={event => onChange(event.target.checked ? null : emptyHours)} />
      Închis
    </label>
    {hours && <>
      <label className="grid gap-1">
        Deschidere
        <input type="time" step="300" className={control} required aria-label={label + ' deschidere'}
          value={hours.opens} onChange={event => onChange({ ...hours, opens: event.target.value })} />
      </label>
      <label className="grid gap-1">
        Închidere
        <input type="time" step="300" className={control} required aria-label={label + ' închidere'}
          value={hours.closes} onChange={event => onChange({ ...hours, closes: event.target.value })} />
      </label>
    </>}
  </div>;
}

export default function AdminLaundrySchedule({ policy, onSave, saving }) {
  const [weekly, setWeekly] = useState(policy.weekly);
  const [exception, setException] = useState({ day: '', hours: emptyHours });

  return <section className="grid gap-3" aria-labelledby="laundry-schedule-heading">
    <h2 id="laundry-schedule-heading" className="text-lg font-semibold">Reguli de utilizare</h2>
    <form onSubmit={event => {
      event.preventDefault();
      const fields = new FormData(event.currentTarget);
      onSave(scheduleEndpoint, 'PUT', {
        weekly, washerMinutes: Number(fields.get('washerMinutes')), dryerMinutes: Number(fields.get('dryerMinutes')),
      }, 'Programul obișnuit a fost salvat.');
    }}>
      <fieldset className="grid gap-3" disabled={saving}>
        <legend className="font-semibold">Program săptămânal comun</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {weekly.map((hours, index) => (
            <fieldset className="rounded border border-slate-300 p-2" key={weekdays[index]}>
              <legend>{weekdays[index]}</legend>
              <HoursFields hours={hours} label={weekdays[index]}
                onChange={next => setWeekly(weekly.map((row, i) => i === index ? next : row))} />
            </fieldset>
          ))}
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <label className="grid gap-1">
            Durată maximă spălare (minute)
            <input className={control} name="washerMinutes" type="number" min="1" max="1440"
              required defaultValue={policy.washerMinutes} />
          </label>
          <label className="grid gap-1">
            Durată maximă uscare (minute)
            <input className={control} name="dryerMinutes" type="number" min="1" max="1440"
              required defaultValue={policy.dryerMinutes} />
          </label>
          <button className={control}>Salvează programul</button>
        </div>
      </fieldset>
    </form>
    <form onSubmit={event => {
      event.preventDefault();
      onSave(scheduleEndpoint + '/exceptions/' + exception.day, 'PUT', exception.hours ?? { closed: true },
        'Excepția de program a fost salvată.');
    }}>
      <fieldset className="flex flex-wrap items-end gap-3" disabled={saving}>
        <legend className="font-semibold">Excepție pentru o dată</legend>
        <label className="grid gap-1">
          Data
          <input className={control} type="date" required value={exception.day}
            onChange={event => setException({ ...exception, day: event.target.value })} />
        </label>
        <HoursFields hours={exception.hours} label="Excepție"
          onChange={hours => setException({ ...exception, hours })} />
        <button className={control}>Salvează excepția</button>
      </fieldset>
    </form>
    {policy.exceptions.length > 0 && <ul className="grid gap-2" aria-label="Excepții de program">
      {policy.exceptions.map(item => <li key={item.day} className="flex flex-wrap items-center gap-2">
        <span>{item.day.split('-').reverse().join('.')} · {item.hours ? item.hours.opens + '–' + item.hours.closes : 'Închis'}</span>
        <button type="button" className={control} disabled={saving} onClick={() => setException(item)}>Editează</button>
        <button type="button" className={control} disabled={saving}
          onClick={() => onSave(scheduleEndpoint + '/exceptions/' + item.day, 'DELETE', undefined,
            'Programul obișnuit se aplică din nou.')}>Elimină excepția</button>
      </li>)}
    </ul>}
  </section>;
}
