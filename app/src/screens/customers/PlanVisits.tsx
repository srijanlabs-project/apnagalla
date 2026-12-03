import { IonButton, IonButtons, IonCheckbox, IonChip, IonContent, IonHeader, IonItem, IonLabel, IonList, IonModal, IonSearchbar, IonTitle, IonToolbar, useIonToast } from '@ionic/react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState } from 'react';
import { SelectField } from '../../components/Fields';
import { api } from '../../lib/api';
import { useBusiness } from '../../lib/business';
import { db } from '../../lib/db';
import { t } from '../../lib/i18n';
import { planVisits } from '../../lib/visits';

/** Owner: put customers on a salesperson's visit list for a day. */
export default function PlanVisits({ isOpen, onClose, date }: { isOpen: boolean; onClose: () => void; date: string }) {
  const { actor } = useBusiness();
  const [toast] = useIonToast();
  const [team, setTeam] = useState<{ userId: string; name: string }[]>([{ userId: actor.userId, name: actor.userName || t('Me') }]);
  const [person, setPerson] = useState(actor.userId);
  const [day, setDay] = useState(date);
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (!isOpen) return;
    setDay(date);
    setPicked(new Set());
    void api
      .team(actor.businessId)
      .then((r) => setTeam(r.members.filter((m) => m.active).map((m) => ({ userId: m.userId, name: m.name ?? m.phone }))))
      .catch(() => undefined);
  }, [isOpen, date, actor.businessId]);
  const customers = useLiveQuery(
    () =>
      db.customers
        .where('businessId')
        .equals(actor.businessId)
        .filter((c) => !c.deleted)
        .sortBy('name'),
    [actor.businessId],
  );
  const s = q.trim().toLowerCase();
  const shown = (customers ?? []).filter((c) => !s || c.name.toLowerCase().includes(s) || (c.billingAddress?.city ?? '').toLowerCase().includes(s) || (c.beat ?? '').toLowerCase().includes(s));
  const beats = [...new Set((customers ?? []).map((c) => c.beat).filter((b): b is string => !!b))].sort();
  const [weeks, setWeeks] = useState(1);

  async function save() {
    const who = team.find((m) => m.userId === person) ?? team[0]!;
    const list = (customers ?? []).filter((c) => picked.has(c.id));
    let n = 0;
    // R14: a beat repeats on the same weekday.
    for (let w = 0; w < weeks; w++) {
      const d = new Date(`${day}T00:00:00`);
      d.setDate(d.getDate() + 7 * w);
      n += await planVisits(actor, `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`, who, list);
    }
    void toast({ message: t('{n} visits planned for {name}', { n, name: who.name }), duration: 1800, position: 'top', color: 'success' });
    onClose();
  }

  return (
    <IonModal isOpen={isOpen} onDidDismiss={onClose}>
      <IonHeader>
        <IonToolbar>
          <IonTitle>{t('Plan visits')}</IonTitle>
          <IonButtons slot="end">
            <IonButton onClick={onClose}>{t('Cancel')}</IonButton>
          </IonButtons>
        </IonToolbar>
      </IonHeader>
      <IonContent>
        <div className="ion-padding-horizontal">
          <SelectField label={t('Salesperson')} value={person} options={team.map((m) => ({ value: m.userId, label: m.name }))} onChange={setPerson} />
          <label className="date-field">
            <span>{t('Day')}</span>
            <input type="date" value={day} onChange={(e) => e.target.value && setDay(e.target.value)} />
          </label>
        </div>
        {beats.length > 0 && (
          <div className="filter-chips ion-padding-horizontal">
            {beats.map((b) => (
              <IonChip key={b} onClick={() => setPicked(new Set([...picked, ...(customers ?? []).filter((c) => c.beat === b).map((c) => c.id)]))}>
                {t('Beat: {name}', { name: b })}
              </IonChip>
            ))}
          </div>
        )}
        <div className="ion-padding-horizontal">
          <SelectField label={t('Repeat')} value={String(weeks)} options={[{ value: '1', label: t('Only this day') }, { value: '4', label: t('Same day every week, 4 weeks') }, { value: '8', label: t('Same day every week, 8 weeks') }]} onChange={(v) => setWeeks(Number(v))} />
        </div>
        <IonSearchbar value={q} onIonInput={(e) => setQ(String(e.detail.value ?? ''))} placeholder={t('Search customer or city')} />
        <IonList>
          {shown.map((c) => (
            <IonItem key={c.id}>
              <IonCheckbox
                slot="start"
                checked={picked.has(c.id)}
                onIonChange={(e) => {
                  const next = new Set(picked);
                  if (e.detail.checked) next.add(c.id);
                  else next.delete(c.id);
                  setPicked(next);
                }}
              />
              <IonLabel>
                <h3>{c.name}</h3>
                {c.billingAddress?.city && <p>{c.billingAddress.city}</p>}
              </IonLabel>
            </IonItem>
          ))}
        </IonList>
      </IonContent>
      <div className="action-bar">
        <IonButton disabled={!picked.size} onClick={() => void save()}>
          {t('Plan {n} visits', { n: picked.size })}
        </IonButton>
      </div>
    </IonModal>
  );
}
