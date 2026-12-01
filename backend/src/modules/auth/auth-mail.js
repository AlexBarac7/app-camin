import nodemailer from 'nodemailer';

const appName = 'Căminul Meu';
const smtpErrorCodes = ['EAUTH', 'ECONNECTION', 'ETIMEDOUT', 'ESOCKET', 'EENVELOPE', 'EMESSAGE', 'EPROTOCOL', 'EDNS', 'ECONNRESET'];

export function smtpFailureCategory(error) {
  return smtpErrorCodes.includes(error?.code) ? error.code : 'OTHER';
}

const invitation = {
  subject: 'Invitația ta în aplicația ' + appName,
  heading: 'Bun venit!',
  intro: 'Cererea ta de acces a fost aprobată. Activează-ți contul și alege o parolă. '
    + 'Apoi vei putea rezerva echipamente și trimite sesizări din aplicație.',
  action: 'Activează contul',
  expiry: 'Linkul este valabil 48 de ore și poate fi folosit o singură dată.',
};

const passwordReset = {
  subject: 'Resetarea parolei în aplicația ' + appName,
  heading: 'Resetează parola',
  intro: 'Pentru a schimba parola contului tău Cămin, deschide linkul de mai jos.',
  action: 'Alege o parolă nouă',
  expiry: 'Linkul este valabil 30 de minute și poate fi folosit o singură dată.',
};

const accessRejection = {
  subject: 'Cererea ta de acces a fost respinsă · ' + appName,
  heading: 'Cerere de acces respinsă',
  intro: 'Cererea ta de acces în aplicația ' + appName + ' a fost respinsă.',
};

const accessRequest = {
  subject: 'Cerere de acces nouă · ' + appName,
  heading: 'Cerere de acces nouă',
  intro: 'Ai o cerere de înregistrare de verificat în aplicația ' + appName + '.',
  action: 'Vezi cererile de acces',
};

const laundryNoticeHeadings = {
  announcement: 'Notificare de la Administrator',
  inspection: 'Echipament în verificare',
  'laundry-policy': 'Reguli de utilizare',
  'queue-turn': 'Ai o ofertă în Live-queue',
  'report-new': 'Sesizare nouă de întreținere',
  'report-resolved': 'Sesizare rezolvată',
  'reservation-end-reminder': 'Se apropie finalul rezervării',
  'reservation-reminder': 'Rezervarea ta începe în curând',
  'reservation-start': 'Rezervarea ta a început',
  restored: 'Echipament repus în funcțiune',
  shutdown: 'Echipament defect',
};

export function createAuthMailer({ from, ...smtp }) {
  const transport = nodemailer.createTransport({
    ...smtp, dnsTimeout: 5000, connectionTimeout: 5000, greetingTimeout: 5000, socketTimeout: 8000,
    disableFileAccess: true, disableUrlAccess: true, maxRecipients: 1,
  });
  async function send(to, { subject, heading, intro, action, expiry }, link) {
    const details = link ? [action + ': ' + link, ...(expiry ? [expiry] : [])] : [];
    const introHtml = intro.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
    const actionHtml = link ? `
          <p style="margin:24px 0"><a href="${link}" style="display:inline-block;padding:12px 20px;border-radius:8px;background:#0d4840;color:#ffffff;font-weight:bold;text-decoration:none">${action}</a></p>
          ${expiry ? '<p>' + expiry + '</p>' : ''}` : '';
    const { accepted } = await transport.sendMail({
      from: { name: appName, address: from },
      to: { address: to, name: '' },
      envelope: { from, to: [to] },
      subject,
      text: [heading, intro, ...details, 'Cu bine,\n' + appName].join('\n\n'),
      html: `<!doctype html><html lang="ro"><body style="margin:0;background:#eef5f1;color:#142b28;font:16px/1.55 Arial,sans-serif">
        <div style="max-width:520px;margin:24px auto;padding:28px;background:#ffffff;border-radius:16px">
          <p style="font-weight:bold;color:#0d4840">${appName}</p>
          <h1 style="margin:0 0 16px;font-size:28px">${heading}</h1>
          <p>${introHtml}</p>${actionHtml}
          <p>Cu bine,<br>${appName}</p>
        </div>
      </body></html>`,
    });
    if (accepted.length !== 1) throw new Error('SMTP did not accept the recipient.');
  }
  return {
    sendInvitation: (to, link) => send(to, invitation, link),
    sendPasswordReset: (to, link) => send(to, passwordReset, link),
    sendAccessRejection: to => send(to, accessRejection),
    sendAccessRequest: (to, link) => send(to, accessRequest, link),
    sendLaundryNotice: (to, message, kind, link) => {
      const heading = laundryNoticeHeadings[kind] ?? 'Notificare';
      return send(to, { subject: heading + ' · ' + appName, heading, intro: message,
        action: 'Deschide notificarea' }, link);
    },
  };
}
