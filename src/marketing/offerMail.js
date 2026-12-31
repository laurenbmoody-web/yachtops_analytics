/* The two offer emails, shared by the homepage and /start. A mailto link cannot
 * attach a file, so the body reminds them to attach it. */
export const EMAIL = 'info@cargotechnology.co.uk';

const mailto = (subject, body) =>
  `mailto:${EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;

export const SPREADSHEET_MAIL = mailto(
  'Our inventory spreadsheet',
  [
    'Hi Cargo,',
    '',
    'Our inventory spreadsheet is attached. Please upload it so we can try the app.',
    '',
    'Boat name:',
    'Boat size (m):',
    'My name and role:',
    'Email for the login (if different from this one):',
    '',
    '(Remember to attach the spreadsheet before you send.)',
    '',
    'Thanks',
  ].join('\n'),
);

export const SIGN_IN_MAIL = mailto(
  'Start with the sign-in board',
  [
    'Hi Cargo,',
    '',
    "We don't have an inventory spreadsheet to send, so we'd like to start with the sign-in board.",
    '',
    'Boat name:',
    'Boat size (m):',
    'Number of crew:',
    'My name and role:',
    'Email for the login (if different from this one):',
    '',
    'Thanks',
  ].join('\n'),
);
