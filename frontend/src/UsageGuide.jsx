import { useEffect, useState } from 'react';
import { guideReturnPath } from './GuideLink.jsx';
import PortalIcon from './PortalIcon.jsx';

const topics = [
  { id: 'rezervari', title: 'Resurse și rezervări', icon: 'calendar' },
  { id: 'prezenta-la-rezervari', title: 'Prezența la rezervări', icon: 'clock' },
  { id: 'coada-de-asteptare', title: 'Coada de așteptare (Live-queue)', icon: 'queue' },
  { id: 'sesizari', title: 'Sesizări de întreținere', icon: 'reports' },
  { id: 'notificari', title: 'Notificări', icon: 'bell' },
  { id: 'reguli-de-utilizare', title: 'Programul spălătoriei și regulile de rezervare', icon: 'settings', operatorOnly: true },
  { id: 'reguli-de-rezervare-configurabile', title: 'Configurarea prezenței, predării și Live-queue',
    icon: 'settings', administratorOnly: true },
  { id: 'gestionarea-strike-urilor', title: 'Gestionarea strike-urilor', icon: 'settings', operatorOnly: true },
];
const requestedTopic = window.location.hash.slice(1);

export default function UsageGuide({ reportsPath, canManage, isAdministrator }) {
  const visibleTopics = topics.filter(topic => (!topic.operatorOnly || canManage) &&
    (!topic.administratorOnly || isAdministrator));
  const selectedTopic = visibleTopics.find(topic => topic.id === requestedTopic)?.id;
  const [open, setOpen] = useState([selectedTopic ?? visibleTopics[0].id]);
  const allOpen = visibleTopics.every(topic => open.includes(topic.id));
  const returnPath = guideReturnPath(new URLSearchParams(window.location.search).get('inapoi'));

  useEffect(() => {
    if (selectedTopic) document.getElementById('ghid-' + selectedTopic)?.focus();
  }, [selectedTopic]);

  const body = {
    rezervari: <>
      <p>În <a className="camin-link" href="/resurse">Resurse</a> vezi unde se află mașinile de spălat și uscătoarele
        și în ce stare sunt.</p>
      <p>Deschide calendarul echipamentului, alege ziua și confirmă un interval liber. Ridică cheia de la recepție.</p>
      <p>Limita inițială este de două rezervări în aceeași zi, pentru spălare și uscare cumulat. Poți rezerva în același
        timp o mașină de spălat și un uscător. Limita se aplică și când accepți o ofertă din Live-queue.</p>
      <p>O anulare înainte de începere îți eliberează un loc pentru ziua respectivă. O neprezentare consumă un loc din limita zilei.
        Dacă termini mai devreme, apasă <strong>Încheie</strong>.</p>
      <p>Ai cote separate pentru spălare și uscare în orice interval de 7 zile. O rezervare ocupă din cotă durata de
        utilizare, fără pauza de predare. Dacă anulezi înainte de începere, se eliberează toate minutele. Dacă închei
        mai devreme, se eliberează doar minutele rămase. O neprezentare consumă zero minute din cotă.</p>
      <p>Calendarul afișează cota pentru tipul de echipament ales. După ce selectezi o oră de început, vezi cât timp
        îți permite cota pentru o rezervare la ora aceea.</p>
    </>,
    'prezenta-la-rezervari': <>
      <p>Pentru ca aplicația să fie cât mai utilă tuturor, există un sistem de sancționare a neprezentării la rezervare.
        Dacă știi că nu mai ajungi, anulează rezervarea din calendar înainte de ora programată, ca altcineva să poată folosi intervalul.</p>
      <p>Primești un reminder cu 10 minute înainte și o alertă la ora programată. Când începi, deschide calendarul și apasă
        <strong> Confirmă începerea</strong> până la ora afișată în calendar. Pentru o ofertă imediată din Live-queue, butonul <strong>Începe</strong>
        {' '}confirmă și prezența.</p>
      <p>Dacă nu confirmi la timp, intervalul rămas se eliberează și primești un strike. Ești scutit dacă utilizarea este mai scurtă
        decât fereastra de confirmare sau dacă echipamentul e în verificare și nu poți confirma până la termen.</p>
      <p>În <a className="camin-link" href="/notificari">Notificări</a> găsești mesajul <strong>Ai primit un strike</strong> și un link
        către rezervarea anulată. Deasupra listei vezi câte strike-uri active ai și câte mai sunt până la suspendare.
        Primești un mesaj și când un administrator îți corectează un strike.</p>
      <p>În mod implicit, trei strike-uri în ultimele șapte zile suspendă accesul pentru 48 de ore. Se anulează rezervările
        viitoare programate să înceapă înainte de expirarea suspendării. Rezervările de la ora expirării sau de mai târziu rămân
        valabile. Poți termina utilizarea deja începută. Calendarul îți arată motivul și data la care poți rezerva din nou.</p>
      <p>Conform regulii implicite, fiecare strike iese din calcul la șapte zile de la acordare. Strike-urile care au declanșat o
        suspendare rămân în istoric și ies din calcul pentru suspendările următoare. Dacă un strike a fost acordat pe nedrept,
        cere administratorului să îl corecteze.</p>
    </>,
    'coada-de-asteptare': <p>Dacă aștepți să se elibereze o mașină astăzi, intră în Live-queue din calendar și alege durata ciclului.
      Când se eliberează un interval, prima persoană din coadă al cărei ciclu încape primește o ofertă.
      O poți accepta din calendar sau din Notificări până la termenul afișat în ofertă.</p>,
    sesizari: <>
      <p>Rezidenții pot raporta o defecțiune direct din fișa echipamentului.
        Pentru o problemă în cameră sau într-un spațiu comun, trimit o sesizare din {canManage
          ? <strong>Sesizările mele</strong>
          : <a className="camin-link" href={reportsPath}>Sesizările mele</a>}. Poza este opțională.</p>
      <p>{canManage
        ? <>Din <a className="camin-link" href={reportsPath}>Sesizări</a>, administratorul preia sesizarea,
          îi stabilește prioritatea și o marchează ca rezolvată.</>
        : 'Administratorul preia sesizarea, îi stabilește prioritatea și o marchează ca rezolvată.'}
        {' '}Autorul poate confirma apoi că problema s-a rezolvat.</p>
    </>,
    notificari: <>
      <p>Administratorul este anunțat când apare o sesizare nouă. În <a className="camin-link" href="/notificari">Notificări</a> afli
        când sesizarea ta e preluată sau rezolvată, când o defecțiune îți afectează rezervarea ori când primești o ofertă în Live-queue.
        Apasă <strong>OK</strong> pe un mesaj ca să-l marchezi drept citit.</p>
      <p>Pentru mesajele care trimit alerte pe dispozitiv, primești un e-mail la adresa contului dacă nu ai alertele activate
        pe niciun dispozitiv. E-mailul conține un link către mesajul din aplicație. Ofertele din Live-queue și reminderele
        care au expirat până la trimitere rămân disponibile în lista de notificări.</p>
      <p>Pe un dispozitiv nou, activează alertele din setările notificărilor și acceptă permisiunea browserului.
        Aplicația îți reia alertele când te autentifici din nou cu același cont pe dispozitivul respectiv.
        Poți opri oricând alertele din aceleași setări.</p>
      <p>Când o cerere de înregistrare intră în lista de aprobare, Adminul primește o alertă în aplicație, un e-mail și o alertă
        pe dispozitivele cu notificări activate. Linkul din e-mail deschide <strong>Cereri de acces</strong>.</p>
      <h3>Anunțuri de la Administrator</h3>
      <p>Administratorul poate trimite un mesaj tuturor rezidenților cu cont în aplicație. În <strong>Notificări</strong>,
        apasă <strong>Anunță rezidenții</strong>, scrie mesajul și apasă <strong>Trimite</strong>. Poți atașa până la patru
        poze de cel mult 10 MB fiecare, folosind <strong>Fă o poză</strong> sau <strong>Încarcă poze</strong>.</p>
      <p>Ca rezident, găsești mesajul și pozele în <strong>Notificări</strong>, sub titlul <strong>Notificare de la Administrator</strong>.
        Dacă ai activat alertele în browser, primești și o alertă pe dispozitiv care deschide anunțul.</p>
      <p>Dacă vrei să îi comunici Administratorului că ai citit anunțul, apasă <strong>Confirm că am citit</strong>.
        Confirmarea este opțională. Butonul <strong>OK</strong> marchează mesajul ca citit în lista ta.
        În <strong>Anunțuri trimise</strong>, Administratorul poate deschide fiecare anunț ca să vadă câți rezidenți au confirmat și cine sunt.</p>
      <h3>Schimbări de program, excepții și cote</h3>
      <p>Mesajele cu titlul <strong>Reguli de utilizare</strong> te anunță când se schimbă programul săptămânal, programul
        unei anumite date sau cota pe 7 zile pentru spălare ori uscare. Le găsești în <strong>Notificări</strong>. Dacă ai activat
        alertele pe dispozitiv, primești mesajul și acolo, chiar și cu aplicația închisă.</p>
      <p>O <strong>excepție de program</strong> se aplică doar la data din mesaj și privește ambele spălătorii și uscătoria.
        De exemplu, administratorul poate deschide într-o sâmbătă între 10:00 și 14:00 sau poate închide într-o zi în care
        spațiile sunt de obicei deschise. Pentru alte date se aplică programul săptămânal sau excepția anunțată pentru data respectivă.</p>
      <p>Verifică în calendar intervalele disponibile pentru ziua anunțată. O deschidere excepțională îți permite să alegi
        un interval liber și să îl rezervi din calendar. Apasă <strong>OK</strong> pentru a marca mesajul ca citit.</p>
      <h3>Mesaj înainte de finalul utilizării</h3>
      <p>Cu 15 minute înainte să se termine timpul tău de utilizare, primești un mesaj ca să te pregătești să eliberezi echipamentul.
        De exemplu, dacă ai rezervat de la 18:00 la 18:40 cu o pauză de predare de 10 minute, folosești echipamentul până la 18:30.
        Mesajul vine la <strong>18:15</strong>. Dacă programul zilei se încheie la 20:00 și folosești echipamentul până atunci, mesajul vine la <strong>19:45</strong>.</p>
      <p>Găsești mesajul în <strong>Notificări</strong>. Dacă ai activat alertele în browser pe un dispozitiv, îl primești și pe acel dispozitiv,
        chiar și cu aplicația închisă. Dacă nu ai alerte activate pe niciun dispozitiv, primești mesajul la adresa de e-mail a contului.
        Folosește <strong>Setări pentru alertele pe dispozitiv</strong> din <strong>Notificări</strong> ca să le activezi pe un dispozitiv compatibil.</p>
      <p>Mesajul este omis dacă ai anulat sau ai încheiat rezervarea înainte de ora mesajului, dacă utilizarea durează sub 15 minute
        sau dacă ai rezervat când mai erau sub 15 minute până la finalul utilizării.</p>
    </>,
    'reguli-de-utilizare': <>
      <p>Ca Admin sau Administrator, deschide <strong>Contul meu</strong>, apoi
        {' '}<a className="camin-link" href="/admin/rezervari">Istoricul rezervărilor</a>.</p>
      <h3>Program săptămânal și durate maxime</h3>
      <p>În <strong>Reguli de utilizare → Program săptămânal comun</strong>, stabilești orele pentru ambele spălătorii și
        uscătorie. Pentru fiecare zi deschisă, completează un interval din aceeași zi, cu deschiderea înaintea închiderii.
        Folosește ore în pași de 5 minute, cum ar fi 09:15. Bifează <strong>Închis</strong> pentru o zi fără program.</p>
      <p>Introdu separat durata maximă de spălare și cea de uscare, în minute întregi între 1 și 1.440. De exemplu,
        pentru 3 ore introdu <strong>180</strong>. Apasă <strong>Salvează programul</strong>.</p>
      <h3>Excepție pentru o dată</h3>
      <p>Alege data, completează noul interval sau bifează <strong>Închis</strong>, apoi apasă <strong>Salvează excepția</strong>.
        Excepția înlocuiește programul săptămânal pentru data aleasă. Folosește <strong>Editează</strong> pentru a o modifica sau
        <strong> Elimină excepția</strong> pentru a reveni la programul săptămânal în acea zi.</p>
      <p>Dacă o rezervare existentă sau o ofertă încă valabilă ar rămâne în afara noului program ori ar depăși noua durată
        maximă, aplicația oprește salvarea și afișează intervalul și echipamentul afectat. Alege un program care păstrează
        acel interval sau aplică excepția la altă dată.</p>
      <h3>Limite și cote</h3>
      <p>În <strong>Limită zilnică</strong> poți modifica numărul de rezervări pe zi, cumulat pentru spălare și uscare.
        În <strong>Cote pe 7 zile, per rezident</strong> poți modifica separat minutele pentru spălare și uscare.
        Rezervările deja confirmate rămân valabile când modifici limita sau cotele.</p>
      <h3>Când află rezidenții</h3>
      <p>Când salvezi ore săptămânale noi, o excepție care schimbă programul unei date sau valori noi pentru cote, rezidenții
        primesc automat un mesaj în <strong>Notificări</strong>. Mesajul conține zilele și orele schimbate, data și programul
        excepției ori valorile noi ale cotelor. Eliminarea unei excepții trimite și ea un mesaj când schimbă programul acelei date.
        Dispozitivele cu alerte activate primesc și o alertă Web Push.</p>
      <p>O salvare cu aceleași valori sau o modificare doar la durata maximă ori la limita zilnică nu trimite o notificare automată.</p>
    </>,
    'reguli-de-rezervare-configurabile': <>
      <p>Din <strong>Contul meu</strong>, deschide <strong>Istoricul rezervărilor</strong> și alege
        {' '}<a className="camin-link" href="/admin/rezervari#reguli-de-rezervare">Reguli de rezervare</a>.</p>
      <p>În <strong>Prezență și suspendare</strong> setezi între 1 și 60 de minute pentru confirmarea începerii și între 1 și 20 de
        strike-uri pentru suspendare. Următorul strike declanșează evaluarea cu noul prag. Suspendările active își păstrează termenul.</p>
      <p>În <strong>Predare și Live-queue</strong> setezi o pauză între 0 și 60 de minute, în pași de 5, și o valabilitate a ofertei
        între 1 și 30 de minute. Aplicația poate scurta oferta ca să încapă ciclul în intervalul liber.</p>
      <p>Apasă <strong>Salvează regulile de rezervare</strong>. Rezervările și ofertele deja emise își păstrează timpii.</p>
      <p>Rezidenții primesc un singur mesaj cu valorile schimbate, în <strong>Notificări</strong> și prin Web Push
        sau e-mail dacă nu au un dispozitiv abonat. O salvare cu aceleași valori nu trimite niciun mesaj.</p>
    </>,
    'gestionarea-strike-urilor': <>
      <p>La fiecare strike nou, Administratorul și Adminul primesc mesajul <strong>S-a acordat un strike</strong> în
        {' '}<a className="camin-link" href="/notificari">Notificări</a>, doar în aplicație. Mesajul arată e-mailul rezidentului,
        echipamentul, data și ora rezervării.</p>
      <p>Apasă <strong>Mergi la rezervare</strong> din mesaj pentru a deschide direct detaliile. Poți găsi aceeași rezervare din
        {' '}<strong>Contul meu</strong>, la <a className="camin-link" href="/admin/rezervari">Istoricul rezervărilor</a>,
        folosind filtrul <strong>Anulate</strong>.</p>
      <p>Dacă verifici că strike-ul a fost acordat pe nedrept, apasă <strong>Corectează strike-ul</strong>, scrie motivul și apasă
        {' '}<strong>Confirmă corecția</strong>. Strike-ul apare ca <strong>Corectat</strong>, cu motivul în istoric, și iese din calcul.
        Dacă a contribuit la o suspendare încă activă, suspendarea se ridică imediat. Rezervările anulate rămân în istoric.</p>
      <p>În istoricul rezervărilor, la <strong>Regulă de neprezentare</strong>, poți schimba perioada de acumulare a strike-urilor
        și durata suspendării. Apasă <strong>Salvează regula</strong> pentru a aplica valorile la sancțiunile noi.</p>
    </>,
  };

  return (
    <div className="resident-guide">
      <a className="camin-link guide-back" href={returnPath}>← Înapoi</a>
      <h1>Ghid de utilizare</h1>
      <p className="camin-muted">Cu aplicația Căminul Meu vezi ce mașini sunt libere înainte să cobori la spălătorie.
        Îți poți rezerva un interval și poți urmări problemele semnalate administratorului.</p>
      <div className="guide-toolbar">
        <strong>Cum funcționează?</strong>
        <button type="button" className="camin-link" onClick={() => setOpen(allOpen ? [] : visibleTopics.map(topic => topic.id))}>
          {allOpen ? 'Restrânge tot' : 'Extinde tot'}
        </button>
      </div>
      <div className="guide-topics">
        {visibleTopics.map(({ id, title, icon }) => {
          const expanded = open.includes(id);
          return <section key={id} className="guide-topic">
            <h2><button id={'ghid-' + id} type="button" aria-expanded={expanded} aria-controls={'continut-' + id}
              onClick={() => setOpen(current => expanded ? current.filter(topic => topic !== id) : [...current, id])}>
              <span className="guide-icon"><PortalIcon name={icon} /></span>
              <span>{title}</span>
              <span className="guide-chevron" aria-hidden="true" />
            </button></h2>
            <div className="guide-body" id={'continut-' + id} hidden={!expanded}>{body[id]}</div>
          </section>;
        })}
      </div>
    </div>
  );
}
