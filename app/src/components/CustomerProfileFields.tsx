import { LANGS, LANG_NAMES } from '@invoice/shared';
import { useState } from 'react';
import type { Customer } from '../lib/db';
import { dayText, isMinor, makeDay, newConsent, parseDay, parseTags } from '../lib/customerProfile';
import { t } from '../lib/i18n';
import { FormSection, NumberField, SelectField, TextArea, TextField, ToggleRow } from './Fields';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Day + month, with an optional year (many customers share the day but not the year). */
function DayField({ label, value, onChange }: { label: string; value: string | null | undefined; onChange: (v: string | null) => void }) {
  const p = parseDay(value);
  const [day, setDay] = useState<number>(p?.day ?? 0);
  const [month, setMonth] = useState<number>(p?.month ?? 0);
  const [year, setYear] = useState<number | null>(p?.year ?? null);
  const set = (d: number, m: number, y: number | null) => {
    setDay(d);
    setMonth(m);
    setYear(y);
    onChange(makeDay(d, m, y && y > 1900 ? y : null));
  };
  return (
    <div className="day-field">
      <span className="day-field-label">{label}</span>
      <div className="field-row three">
        <SelectField label={t('Day')} value={day || undefined} options={Array.from({ length: 31 }, (_, i) => ({ value: i + 1, label: String(i + 1) }))} onChange={(d) => set(d, month, year)} />
        <SelectField label={t('Month')} value={month || undefined} options={MONTHS.map((m, i) => ({ value: i + 1, label: t(m) }))} onChange={(m) => set(day, m, year)} />
        <NumberField label={t('Year (optional)')} value={year} min={1900} max={2100} onChange={(y) => set(day, month, y)} />
      </div>
      {value ? (
        <button type="button" className="link-btn" onClick={() => set(0, 0, null)}>
          {t('Clear')} ({dayText(value)})
        </button>
      ) : day && month ? (
        <small className="text-danger">{t('That day is not in that month.')}</small>
      ) : null}
    </div>
  );
}

/** R19: birthday, anniversary, gender, tags, notes and message permission (Edit customer). */
export default function CustomerProfileFields({ c, patch, byName }: { c: Customer; patch: (p: Partial<Customer>) => void; byName: string }) {
  const [tagText, setTagText] = useState((c.tags ?? []).join(', '));
  const minor = isMinor(c);
  const consent = (whatsapp: boolean, sms: boolean) => patch({ consent: newConsent(whatsapp, sms, byName) });
  return (
    <>
      <FormSection title={t('Profile')} note={t('Optional. Used for birthday and anniversary wishes and to know the customer better.')}>
        <DayField label={t('Birthday')} value={c.birthday} onChange={(birthday) => patch({ birthday })} />
        <DayField label={t('Anniversary')} value={c.anniversary} onChange={(anniversary) => patch({ anniversary })} />
        <SelectField
          label={t('Gender')}
          value={c.gender ?? undefined}
          options={[
            { value: 'female', label: t('Female') },
            { value: 'male', label: t('Male') },
            { value: 'other', label: t('Other') },
            { value: 'unsaid', label: t('Prefer not to say') },
          ]}
          onChange={(gender) => patch({ gender })}
        />
        <SelectField label={t('Language for messages')} value={c.language ?? undefined} options={LANGS.map((l) => ({ value: l, label: LANG_NAMES[l] }))} onChange={(language) => patch({ language })} />
        <TextField
          label={t('Tags (comma between)')}
          value={tagText}
          onChange={(v) => {
            setTagText(v);
            patch({ tags: parseTags(v) });
          }}
          maxlength={200}
        />
        <TextArea label={t('Notes (only the shop sees these)')} value={c.profileNote} onChange={(profileNote) => patch({ profileNote: profileNote || undefined })} rows={2} />
        <ToggleRow label={t('Under 18')} checked={!!c.minor} onChange={(m) => patch({ minor: m || undefined })} note={t('Customers under 18 never get offers or wishes.')} />
      </FormSection>
      <FormSection title={t('Offers and wishes')} note={t('Switch on only when the customer said yes to getting offers and wishes from the shop. They can say stop any time.')}>
        <ToggleRow label={t('WhatsApp: customer agreed')} checked={!!c.consent?.whatsapp} disabled={minor || !c.phone} onChange={(on) => consent(on, !!c.consent?.sms)} />
        <ToggleRow label={t('SMS: customer agreed')} checked={!!c.consent?.sms} disabled={minor || !c.phone} onChange={(on) => consent(!!c.consent?.whatsapp, on)} />
        {c.consent && <p className="section-note">{t('Recorded by {name} on {date}.', { name: c.consent.byName, date: new Date(c.consent.at).toLocaleDateString('en-IN') })}</p>}
        {!c.phone && <p className="section-note">{t('Add a mobile number first.')}</p>}
        {minor && <p className="section-note">{t('Under 18: no offers or wishes.')}</p>}
      </FormSection>
    </>
  );
}
