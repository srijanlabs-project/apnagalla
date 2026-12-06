import { IonAccordion, IonAccordionGroup, IonButton, IonIcon, IonItem, IonLabel, IonList } from '@ionic/react';
import { callOutline, logoWhatsapp, mailOutline, openOutline, playCircleOutline } from 'ionicons/icons';
import PageShell from '../../components/PageShell';
import { supportWhatsApp, useAppConfig } from '../../lib/appConfig';
import { useBusiness } from '../../lib/business';
import { t } from '../../lib/i18n';
import { APP_VERSION_LABEL } from '../../lib/version';

/** The first ten things a new shop asks about. `id` is the key for its video in APNAGALLA_HELP_VIDEOS. */
const TOPICS: { id: string; title: () => string; steps: () => string[]; open?: string }[] = [
  {
    id: 'first-bill',
    title: () => t('Make your first bill'),
    steps: () => [t('On Home, tap New sale.'), t('Search, scan a barcode or tap an item to add it.'), t('Tap Pay, pick cash, UPI or pay later, and save.'), t('Print it or share it on WhatsApp from the bill.')],
    open: '/tabs/sale',
  },
  {
    id: 'add-items',
    title: () => t('Add your items'),
    steps: () => [t('Open Items and tap +, or pick a ready product list in More → Product list.'), t('Enter name, price, GST rate and stock; scan the barcode to fill the code.'), t('For many items, use More → Import from Excel.')],
    open: '/tabs/items',
  },
  {
    id: 'khata',
    title: () => t('Udhaar and khata'),
    steps: () => [t('Save a bill with Pay later: the amount goes to the customer’s khata.'), t('Open Customers to see who owes you.'), t('Open a customer to take a payment, share a statement or send a WhatsApp reminder with a UPI link.')],
    open: '/tabs/customers',
  },
  {
    id: 'printer',
    title: () => t('Connect a printer'),
    steps: () => [t('Switch on the Bluetooth printer and pair it in the phone’s Bluetooth settings.'), t('Open More → Printer, pick it and choose 58 mm or 80 mm.'), t('Print a test receipt; turn on auto-print if you want every bill printed.')],
    open: '/tabs/more/printer',
  },
  {
    id: 'whatsapp',
    title: () => t('Send bills on WhatsApp'),
    steps: () => [t('Open the bill and tap Share.'), t('Pick WhatsApp; the customer gets the PDF with your UPI QR on it.'), t('Add your UPI ID in More → Payment details first.')],
    open: '/tabs/more/payment',
  },
  {
    id: 'gst',
    title: () => t('Set up GST'),
    steps: () => [t('Add your GST number in More → Business profile.'), t('Set the GST rate on each item.'), t('Every month, Reports → GST gives GSTR-1 and GSTR-3B for your CA.')],
    open: '/tabs/more/business',
  },
  {
    id: 'staff',
    title: () => t('Add staff'),
    steps: () => [t('Open More → Team and invite by mobile number.'), t('Choose what they may do: discounts, cancel bills, see profit.'), t('They sign in with their own number on their own phone.')],
    open: '/tabs/more/team',
  },
  {
    id: 'day-end',
    title: () => t('Counter Open and Counter Close'),
    steps: () => [t('Morning: open Cash book, count the cash in the counter and tap Counter Open.'), t('Closing time: tap Counter Close, count the cash and enter it.'), t('ApnaGalla shows if it is short or extra and makes the day-end report.')],
    open: '/tabs/cash-book',
  },
  {
    id: 'backup',
    title: () => t('Keep your data safe'),
    steps: () => [t('Everything is saved on the phone and copied to the cloud when online.'), t('More → Backup and restore makes a full backup file.'), t('More → Daily Excel backup sends your data every night to email or Google Drive.')],
    open: '/tabs/more/full-backup',
  },
  {
    id: 'install',
    title: () => t('Install on a phone without the Play Store'),
    steps: () => [t('On that phone, open apnagalla.srijanlabs.in/download in the browser.'), t('Tap Download, open the file and allow installing from the browser when asked.'), t('Open ApnaGalla and log in with your mobile number. Download again from the same page to update.')],
  },
  {
    id: 'plans',
    title: () => t('Plans and payment'),
    steps: () => [t('Open More → Plan and billing to see your plan and what is used.'), t('Pick Dukan or Dukan Pro for 6, 12 or 36 months.'), t('After payment your plan turns on in this store and your other stores.')],
    open: '/tabs/more/plan',
  },
];

/** More → Help and support: talk to ApnaGalla on WhatsApp, and short guides (with videos when set). */
export default function HelpScreen() {
  const config = useAppConfig();
  const { profile } = useBusiness();
  const message = t('Hi ApnaGalla, I need help. Store: {store}. App {version}.', { store: profile.name, version: APP_VERSION_LABEL });

  return (
    <PageShell title={t('Help and support')} backHref="/tabs/more">
      {config.supportPhone ? (
        <div className="quick-actions">
          <IonButton expand="block" color="success" href={supportWhatsApp(config.supportPhone, message)} target="_blank">
            <IonIcon icon={logoWhatsapp} slot="start" /> {t('Chat with us on WhatsApp')}
          </IonButton>
          <IonButton expand="block" fill="outline" href={`tel:${config.supportPhone.replace(/[^\d+]/g, '')}`}>
            <IonIcon icon={callOutline} slot="start" /> {t('Call us')}
          </IonButton>
        </div>
      ) : (
        config.supportEmail && (
          <IonButton expand="block" fill="outline" href={`mailto:${config.supportEmail}?subject=${encodeURIComponent(message)}`}>
            <IonIcon icon={mailOutline} slot="start" /> {t('Email us')}
          </IonButton>
        )
      )}
      <p className="section-note">{t('We reply in Hindi or English during shop hours.')}</p>

      <h3>{t('How do I…')}</h3>
      <IonAccordionGroup>
        {TOPICS.map((topic) => {
          const video = config.helpVideos[topic.id];
          return (
            <IonAccordion key={topic.id} value={topic.id}>
              <IonItem slot="header">
                <IonLabel className="ion-text-wrap">{topic.title()}</IonLabel>
                {video && <IonIcon icon={playCircleOutline} slot="end" color="success" />}
              </IonItem>
              <div slot="content" className="ion-padding">
                <IonList lines="none">
                  {topic.steps().map((s, i) => (
                    <IonItem key={i}>
                      <IonLabel className="ion-text-wrap">
                        {i + 1}. {s}
                      </IonLabel>
                    </IonItem>
                  ))}
                </IonList>
                {video && (
                  <IonButton size="small" color="success" href={video} target="_blank">
                    <IonIcon icon={playCircleOutline} slot="start" /> {t('Watch the video')}
                  </IonButton>
                )}
                {topic.open && (
                  <IonButton size="small" fill="outline" routerLink={topic.open}>
                    <IonIcon icon={openOutline} slot="start" /> {t('Open this screen')}
                  </IonButton>
                )}
              </div>
            </IonAccordion>
          );
        })}
      </IonAccordionGroup>
    </PageShell>
  );
}
