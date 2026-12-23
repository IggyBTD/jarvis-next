// A small stand-in for iCloud: an IMAP server (plain TCP, enough for the real ImapFlow client) and a CalDAV server. Records what it was asked.
import net from 'node:net';
import http from 'node:http';

export const PASS = 'abcd-efgh-ijkl-mnop';
const MAILS = [
  { uid: 11, seen: true, from: ['Bank', 'info', 'bank.example'], subject: 'Statement', text: 'Your statement is ready.' },
  { uid: 12, seen: false, from: ['Ana', 'ana', 'uni.example'], subject: 'Lab report', text: 'Can you send it?\r\n> old text\r\nThanks' },
];
export const ICS = (body) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//t//EN\r\nBEGIN:VTIMEZONE\r\nTZID:Europe/Madrid\r\nBEGIN:STANDARD\r\nDTSTART:19701025T030000\r\nRRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU\r\nTZOFFSETFROM:+0200\r\nTZOFFSETTO:+0100\r\nEND:STANDARD\r\nBEGIN:DAYLIGHT\r\nDTSTART:19700329T020000\r\nRRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU\r\nTZOFFSETFROM:+0100\r\nTZOFFSETTO:+0200\r\nEND:DAYLIGHT\r\nEND:VTIMEZONE\r\n${body}END:VCALENDAR\r\n`;
const LAB = ICS('BEGIN:VEVENT\r\nUID:lab\r\nDTSTART;TZID=Europe/Madrid:20260907T090000\r\nDTEND;TZID=Europe/Madrid:20260907T110000\r\nRRULE:FREQ=WEEKLY;BYDAY=MO\r\nEXDATE;TZID=Europe/Madrid:20261214T090000\r\nSUMMARY:Physics & lab\r\nLOCATION:Room 4\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nUID:lab\r\nRECURRENCE-ID;TZID=Europe/Madrid:20261221T090000\r\nDTSTART;TZID=Europe/Madrid:20261222T150000\r\nDTEND;TZID=Europe/Madrid:20261222T170000\r\nSUMMARY:Physics & lab (moved)\r\nEND:VEVENT\r\n');
const TRIP = ICS('BEGIN:VEVENT\r\nUID:trip\r\nDTSTART;VALUE=DATE:20261224\r\nDTEND;VALUE=DATE:20261227\r\nSUMMARY:Holiday\r\nEND:VEVENT\r\n');
export const calendars = { LAB, TRIP };

export async function fakeIcloud({ mailUser = 'me@icloud.com' } = {}) {
  const imapLog = [], davLog = [], sent = [], appended = [], made = new Map(); // made: href -> the event as it was put there
  const q = (s) => `"${s.replace(/(["\\])/g, '\\$1')}"`;
  const imap = net.createServer((s) => {
    s.on('error', () => {});
    s.write('* OK [CAPABILITY IMAP4rev1 AUTH=PLAIN] ready\r\n');
    let buf = '', login = null, taking = null;
    const signIn = (tag, given) => s.write(given.includes(mailUser) && given.includes(PASS) ? `${tag} OK done\r\n` : `${tag} NO [AUTHENTICATIONFAILED] Authentication failed\r\n`);
    s.on('data', (d) => {
      buf += d;
      for (let at = buf.indexOf('\r\n'); at >= 0; at = buf.indexOf('\r\n')) {
        if (taking) { if (buf.length < taking.size + 2) return; appended.push({ folder: taking.folder, flags: taking.flags, raw: buf.slice(0, taking.size) }); buf = buf.slice(taking.size + 2); s.write(`${taking.tag} OK done\r\n`); taking = null; continue; }
        const line = buf.slice(0, at); buf = buf.slice(at + 2);
        if (login) { signIn(login, Buffer.from(line, 'base64').toString()); login = null; continue; }
        const [tag, ...rest] = line.split(' '); let cmd = rest.join(' ');
        imapLog.push(cmd.replace(PASS, '***'));
        const ok = (t = 'done') => s.write(`${tag} OK ${t}\r\n`);
        const uid = /^UID /i.test(cmd); if (uid) cmd = cmd.slice(4);
        const verb = cmd.split(' ')[0].toUpperCase();
        if (verb === 'CAPABILITY') { s.write('* CAPABILITY IMAP4rev1 AUTH=PLAIN\r\n'); ok(); }
        else if (verb === 'AUTHENTICATE') { login = tag; s.write('+ \r\n'); }
        else if (verb === 'LOGIN') signIn(tag, cmd);
        else if (/^LIST "" ""$/i.test(cmd)) { s.write('* LIST (\\Noselect) "/" ""\r\n'); ok(); }
        else if (verb === 'LIST' || verb === 'LSUB') { s.write(`* ${verb} () "/" "INBOX"\r\n* ${verb} (\\Drafts) "/" "Drafts"\r\n* ${verb} (\\Sent) "/" "Sent Messages"\r\n* ${verb} (\\Trash) "/" "Deleted Messages"\r\n* ${verb} (\\Archive) "/" "Archive"\r\n`); ok(); }
        else if (verb === 'APPEND') { const m = /^APPEND "?([^"(]+?)"? \(([^)]*)\).*\{(\d+)\+?\}$/.exec(cmd); taking = { tag, folder: m[1], flags: m[2], size: Number(m[3]) }; if (!cmd.endsWith('+}')) s.write('+ go\r\n'); }
        else if (verb === 'EXAMINE' || verb === 'SELECT') { s.write(`* ${MAILS.length} EXISTS\r\n* FLAGS (\\Seen)\r\n* OK [UIDVALIDITY 1] ok\r\n* OK [UIDNEXT 13] ok\r\n`); ok(verb === 'EXAMINE' ? '[READ-ONLY] done' : '[READ-WRITE] done'); }
        else if (verb === 'SEARCH') {
          const word = /TEXT "?([^"]+?)"?(?: |$)/i.exec(cmd)?.[1]?.toLowerCase();
          const hit = MAILS.filter((m) => (!word || `${m.subject} ${m.text}`.toLowerCase().includes(word)) && (!/UNSEEN/i.test(cmd) || !m.seen));
          s.write(`* SEARCH${hit.map((m) => ` ${m.uid}`).join('')}\r\n`); ok();
        } else if (verb === 'FETCH') {
          const want = cmd.split(' ')[1].split(',').flatMap((r) => { const [a, b = a] = r.split(':').map(Number); return MAILS.filter((m) => m.uid >= a && m.uid <= b); });
          for (const m of want) {
            const bits = [`UID ${m.uid}`];
            if (/FLAGS/i.test(cmd)) bits.push(`FLAGS (${m.seen ? '\\Seen' : ''})`);
            if (/ENVELOPE/i.test(cmd)) { const p = `((${q(m.from[0])} NIL ${q(m.from[1])} ${q(m.from[2])}))`; bits.push(`ENVELOPE ("Mon, 21 Dec 2026 10:00:00 +0000" ${q(m.subject)} ${p} ${p} ${p} (("Me" NIL "me" "icloud.com")) NIL NIL NIL "<${m.uid}@x>")`); }
            if (/BODYSTRUCTURE/i.test(cmd)) bits.push(`BODYSTRUCTURE ("TEXT" "PLAIN" ("CHARSET" "UTF-8") NIL NIL "7BIT" ${m.text.length} 3 NIL NIL NIL NIL)`);
            for (const [, sec, from] of cmd.matchAll(/BODY(?:\.PEEK)?\[([^\]]*)\](?:<(\d+)\.\d+>)?/gi)) {
              const body = /MIME|HEADER/i.test(sec) ? 'Content-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: 7bit\r\n\r\n' : m.text;
              const part = from === undefined ? body : body.slice(Number(from));
              bits.push(`BODY[${sec}]${from === undefined ? '' : `<${from}>`} {${Buffer.byteLength(part)}}\r\n${part}`);
            }
            s.write(`* ${MAILS.indexOf(m) + 1} FETCH (${bits.join(' ')})\r\n`);
          }
          ok();
        } else if (verb === 'LOGOUT') { s.write('* BYE\r\n'); ok(); s.end(); } else ok();
      }
    });
  });
  const dav = http.createServer((req, res) => {
    let body = ''; req.on('data', (d) => { body += d; }); req.on('end', () => {
      davLog.push(`${req.method} ${req.url}`);
      if (req.headers.authorization !== `Basic ${Buffer.from(`me@mail.example:${PASS}`).toString('base64')}`) { res.writeHead(401); return res.end(); }
      if (req.method === 'PUT') { if (req.headers['if-none-match'] === '*' && made.has(req.url)) { res.writeHead(412); return res.end(); } if (req.headers['if-match'] && req.headers['if-match'] !== '"1"') { res.writeHead(412); return res.end(); } made.set(req.url, body); res.writeHead(201); return res.end(); }
      if (req.method === 'DELETE') { made.set(req.url, null); res.writeHead(204); return res.end(); }
      if (req.method === 'GET') { const t = made.get(req.url) ?? { '/1/calendars/home/a.ics': LAB, '/1/calendars/home/b.ics': TRIP }[req.url]; res.writeHead(t ? 200 : 404, { etag: '"1"' }); return res.end(t); }
      const x = (inner) => { res.writeHead(207, { 'content-type': 'text/xml' }); res.end(`<?xml version="1.0"?><multistatus xmlns="DAV:">${inner}</multistatus>`); };
      const r = (href, prop) => `<response><href>${href}</href><propstat><prop>${prop}</prop><status>HTTP/1.1 200 OK</status></propstat></response>`;
      if (req.method === 'REPORT') return x(req.url.includes('home') ? r('/1/calendars/home/a.ics', `<calendar-data xmlns="urn:ietf:params:xml:ns:caldav">${LAB.replace(/&/g, '&amp;')}</calendar-data>`) + r('/1/calendars/home/b.ics', `<C:calendar-data xmlns:C="urn:ietf:params:xml:ns:caldav"><![CDATA[${TRIP}]]></C:calendar-data>`) : '');
      if (/current-user-principal/.test(body)) return x(r('/', '<current-user-principal><href>/1/principal/</href></current-user-principal>'));
      if (/calendar-home-set/.test(body)) return x(r('/1/principal/', `<calendar-home-set xmlns="urn:ietf:params:xml:ns:caldav"><href xmlns="DAV:">http://127.0.0.1:${dav.address().port}/1/calendars/</href></calendar-home-set><calendar-user-address-set xmlns="urn:ietf:params:xml:ns:caldav"><href xmlns="DAV:">mailto:me@mail.example</href><href xmlns="DAV:">mailto:me%40icloud.com</href><href xmlns="DAV:">/1/principal/</href></calendar-user-address-set>`));
      const cal = (c) => `<resourcetype><collection/><calendar xmlns="urn:ietf:params:xml:ns:caldav"/></resourcetype><supported-calendar-component-set xmlns="urn:ietf:params:xml:ns:caldav"><comp name="${c}"/></supported-calendar-component-set>`;
      return x(r('/1/calendars/', '<resourcetype><collection/></resourcetype>') + r('/1/calendars/shared/', `<displayname>Shared</displayname><current-user-privilege-set><privilege><read/></privilege></current-user-privilege-set>${cal('VEVENT')}`) + r('/1/calendars/home/', `<displayname>Home</displayname>${cal('VEVENT')}`) + r('/1/calendars/todo/', `<displayname>Reminders</displayname>${cal('VTODO')}`));
    });
  });
  // sending: AUTH PLAIN over plain TCP, every mail kept in `sent`
  const smtp = net.createServer((s) => {
    s.on('error', () => {});
    s.write('220 ready\r\n');
    let buf = '', mail = null, data = false;
    s.on('data', (d) => {
      buf += d;
      for (;;) {
        if (data) { const end = buf.indexOf('\r\n.\r\n'); if (end < 0) return; mail.raw = buf.slice(0, end); buf = buf.slice(end + 5); data = false; sent.push(mail); s.write('250 taken\r\n'); continue; }
        const at = buf.indexOf('\r\n'); if (at < 0) return;
        const line = buf.slice(0, at); buf = buf.slice(at + 2);
        if (/^EHLO/i.test(line)) s.write('250-hi\r\n250 AUTH PLAIN\r\n');
        else if (/^AUTH PLAIN /i.test(line)) s.write(Buffer.from(line.slice(11), 'base64').toString() === `\0${mailUser}\0${PASS}` ? '235 ok\r\n' : '535 no\r\n');
        else if (/^MAIL FROM/i.test(line)) { mail = { from: /<([^>]*)>/.exec(line)[1], to: [] }; s.write('250 ok\r\n'); }
        else if (/^RCPT TO/i.test(line)) { mail.to.push(/<([^>]*)>/.exec(line)[1]); s.write('250 ok\r\n'); }
        else if (/^DATA/i.test(line)) { data = true; s.write('354 go\r\n'); }
        else if (/^QUIT/i.test(line)) { s.write('221 bye\r\n'); s.end(); } else s.write('250 ok\r\n');
      }
    });
  });
  await Promise.all([imap, dav, smtp].map((s) => new Promise((k) => s.listen(0, '127.0.0.1', k))));
  return { imapLog, davLog, sent, appended, made, opts: { smtp: { host: '127.0.0.1', port: smtp.address().port, requireTLS: false, ignoreTLS: true }, imap: { host: '127.0.0.1', port: imap.address().port, secure: false, doSTARTTLS: false }, davUrl: `http://127.0.0.1:${dav.address().port}/`, hostOk: (u) => u.hostname === '127.0.0.1' }, close: () => { imap.close(); smtp.close(); dav.close(); dav.closeAllConnections?.(); } };
}
