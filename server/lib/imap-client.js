'use strict';

const net = require('net');
const tls = require('tls');

/**
 * Pure Node.js RFC 3501 IMAP4rev1 Client (Zero external dependencies)
 * Supports IMAPS (TLS 993), Plain/STARTTLS (143), LOGIN, LIST, SELECT,
 * UID SEARCH, UID FETCH headers & full RFC-5322 MIME body decoding.
 */

function quoteImap(str) {
  return '"' + String(str || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
}

// Decode RFC 2047 MIME encoded-words (=?UTF-8?B?...?= and =?UTF-8?Q?...?=)
function decodeMimeWords(input) {
  if (!input) return '';
  return String(input).replace(/=\?([^?]+)\?([BbQq])\?([^?]*)\?=/g, (_, charset, enc, text) => {
    try {
      let buf;
      if (enc.toUpperCase() === 'B') {
        buf = Buffer.from(text, 'base64');
      } else {
        const bytes = [];
        const s = text.replace(/_/g, ' ');
        for (let i = 0; i < s.length; i++) {
          if (s[i] === '=' && i + 2 < s.length) {
            bytes.push(parseInt(s.slice(i + 1, i + 3), 16));
            i += 2;
          } else {
            bytes.push(s.charCodeAt(i));
          }
        }
        buf = Buffer.from(bytes);
      }
      const cs = charset.toLowerCase();
      if (cs.includes('utf-8') || cs.includes('utf8') || cs.includes('ascii')) {
        return buf.toString('utf8');
      }
      try {
        return new TextDecoder(cs).decode(buf);
      } catch (_) {
        return buf.toString('utf8');
      }
    } catch (_) {
      return text;
    }
  });
}

function decodeQuotedPrintable(str, charset = 'utf-8') {
  const cleaned = String(str || '').replace(/=\r?\n/g, '');
  const bytes = [];
  for (let i = 0; i < cleaned.length; i++) {
    if (cleaned[i] === '=' && i + 2 < cleaned.length && /^[0-9A-Fa-f]{2}$/.test(cleaned.slice(i + 1, i + 3))) {
      bytes.push(parseInt(cleaned.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(cleaned.charCodeAt(i));
    }
  }
  const buf = Buffer.from(bytes);
  try {
    return new TextDecoder(charset).decode(buf);
  } catch (_) {
    return buf.toString('utf8');
  }
}

function parseHeadersBlock(rawHeader) {
  const unfolded = String(rawHeader || '').replace(/\r?\n[ \t]+/g, ' ');
  const headers = {};
  for (const line of unfolded.split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const val = decodeMimeWords(line.slice(idx + 1).trim());
    headers[key] = val;
  }
  return headers;
}

function decodeBodyPart(headers, rawBody) {
  const ct = headers['content-type'] || 'text/plain; charset=utf-8';
  const cte = (headers['content-transfer-encoding'] || '').toLowerCase();
  const csMatch = /charset=["']?([^"';\s]+)/i.exec(ct);
  const charset = csMatch ? csMatch[1] : 'utf-8';

  if (cte.includes('base64')) {
    const buf = Buffer.from(rawBody.replace(/\s+/g, ''), 'base64');
    try { return new TextDecoder(charset).decode(buf); }
    catch (_) { return buf.toString('utf8'); }
  }
  if (cte.includes('quoted-printable')) {
    return decodeQuotedPrintable(rawBody, charset);
  }
  return rawBody;
}

function parseRawRfc822(rawEmail) {
  const text = String(rawEmail || '');
  const sep = text.search(/\r?\n\r?\n/);
  const hdrText = sep >= 0 ? text.slice(0, sep) : text;
  const bodyText = sep >= 0 ? text.slice(sep).replace(/^\r?\n\r?\n/, '') : '';
  const headers = parseHeadersBlock(hdrText);
  const ct = headers['content-type'] || 'text/plain; charset=utf-8';
  const bMatch = /boundary=["']?([^"';\r\n]+)["']?/i.exec(ct);

  let plainBody = '';
  let htmlBody = '';
  const attachments = [];

  if (bMatch) {
    const boundary = '--' + bMatch[1].trim();
    const parts = bodyText.split(boundary).slice(1);
    for (const part of parts) {
      if (part.startsWith('--')) break;
      const trimmed = part.replace(/^\r?\n/, '');
      const pSep = trimmed.search(/\r?\n\r?\n/);
      if (pSep < 0) continue;
      const pHdrs = parseHeadersBlock(trimmed.slice(0, pSep));
      const pBody = trimmed.slice(pSep).replace(/^\r?\n\r?\n/, '').replace(/\r?\n$/, '');
      const pCt = (pHdrs['content-type'] || 'text/plain').toLowerCase();
      const disp = (pHdrs['content-disposition'] || '').toLowerCase();
      if (disp.includes('attachment') || /filename=/i.test(disp)) {
        const fn = /filename\*?=["']?([^"';\r\n]+)["']?/i.exec(disp) || /name=["']?([^"';\r\n]+)["']?/i.exec(pHdrs['content-type'] || '');
        attachments.push({ name: fn ? decodeMimeWords(fn[1]) : 'attachment', size: Buffer.byteLength(pBody) });
      } else if (pCt.includes('multipart/')) {
        const nested = parseRawRfc822(trimmed);
        if (!plainBody && nested.body) plainBody = nested.body;
      } else if (pCt.includes('text/plain') && !plainBody) {
        plainBody = decodeBodyPart(pHdrs, pBody);
      } else if (pCt.includes('text/html') && !htmlBody) {
        htmlBody = decodeBodyPart(pHdrs, pBody);
      }
    }
  } else {
    const decoded = decodeBodyPart(headers, bodyText);
    if (ct.toLowerCase().includes('text/html')) htmlBody = decoded;
    else plainBody = decoded;
  }

  const finalBody = plainBody || htmlBody.replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]+>/g, ' ').replace(/\s{2,}/g, '\n').trim();

  return {
    headers,
    from: headers.from || '',
    to: headers.to || '',
    cc: headers.cc || '',
    subject: headers.subject || '(無主旨)',
    date: headers.date ? (() => { const d = new Date(headers.date); return isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString(); })() : new Date().toISOString(),
    messageId: headers['message-id'] || '',
    body: finalBody,
    attachments
  };
}

class ImapSession {
  constructor({ host, port, secure = true, rejectUnauthorized = true, timeoutMs = 15000 }) {
    this.host = host;
    this.port = Number(port) || (secure ? 993 : 143);
    this.secure = Boolean(secure);
    this.rejectUnauthorized = rejectUnauthorized;
    this.timeoutMs = timeoutMs;
    this.sock = null;
    this.tagNum = 0;
    this.buf = Buffer.alloc(0);
    this.pending = null;
  }

  connect() {
    return new Promise((resolve, reject) => {
      let settled = false;
      const done = (err, val) => {
        if (settled) return;
        settled = true;
        if (err) reject(err);
        else resolve(val);
      };

      const onConnect = () => {
        this.pending = {
          expectGreeting: true,
          resolve: (greeting) => done(null, greeting),
          reject: (err) => done(err)
        };
      };

      this.sock = this.secure
        ? tls.connect({ host: this.host, port: this.port, servername: this.host, rejectUnauthorized: this.rejectUnauthorized }, onConnect)
        : net.connect({ host: this.host, port: this.port }, onConnect);

      this.sock.setTimeout(this.timeoutMs);
      this.sock.on('data', (chunk) => this._onData(chunk));
      this.sock.on('timeout', () => {
        const err = new Error(`連線 IMAP 伺服器 ${this.host}:${this.port} 逾時`);
        this.close();
        if (this.pending) { const p = this.pending; this.pending = null; p.reject(err); }
        done(err);
      });
      this.sock.on('error', (err) => {
        const e = new Error(`IMAP 連線失敗 (${this.host}:${this.port}): ${err.message}`);
        if (this.pending) { const p = this.pending; this.pending = null; p.reject(e); }
        done(e);
      });
    });
  }

  _onData(chunk) {
    this.buf = Buffer.concat([this.buf, chunk]);
    this._processBuffer();
  }

  _processBuffer() {
    if (!this.pending) return;

    // Greeting wait: single line ending with \r\n
    if (this.pending.expectGreeting) {
      const idx = this.buf.indexOf('\r\n');
      if (idx === -1) return;
      const line = this.buf.subarray(0, idx).toString('utf8');
      this.buf = this.buf.subarray(idx + 2);
      const p = this.pending;
      this.pending = null;
      if (line.startsWith('* OK') || line.startsWith('* PREAUTH')) p.resolve(line);
      else p.reject(new Error(`IMAP 伺服器拒絕連線：${line}`));
      return;
    }

    // Tagged command response with literal {N}\r\n support
    while (this.pending) {
      if (this.pending.literalNeed > 0) {
        if (this.buf.length < this.pending.literalNeed) return;
        const lit = this.buf.subarray(0, this.pending.literalNeed);
        this.buf = this.buf.subarray(this.pending.literalNeed);
        this.pending.currentLiterals.push(lit.toString('utf8'));
        this.pending.literalNeed = 0;
        continue;
      }

      const idx = this.buf.indexOf('\r\n');
      if (idx === -1) return;
      const line = this.buf.subarray(0, idx).toString('utf8');
      this.buf = this.buf.subarray(idx + 2);

      // Check if line ends with IMAP literal marker {123}
      const litMatch = /\{(\d+)\}$/.exec(line);
      if (litMatch) {
        this.pending.lines.push(line);
        this.pending.literalNeed = parseInt(litMatch[1], 10);
        continue;
      }

      // Check for tagged completion line: e.g. A001 OK ...
      if (line.startsWith(this.pending.tag + ' ')) {
        const p = this.pending;
        this.pending = null;
        const statusPart = line.slice(p.tag.length + 1);
        if (/^OK\b/i.test(statusPart)) {
          p.resolve({ statusLine: line, lines: p.lines, literals: p.currentLiterals });
        } else {
          p.reject(new Error(`IMAP 指令失敗 (${p.cmdName}): ${statusPart}`));
        }
        return;
      }

      this.pending.lines.push(line);
    }
  }

  command(cmdStr) {
    return new Promise((resolve, reject) => {
      this.tagNum++;
      const tag = `A${String(this.tagNum).padStart(3, '0')}`;
      this.pending = {
        tag,
        cmdName: cmdStr.split(' ')[0],
        lines: [],
        currentLiterals: [],
        literalNeed: 0,
        resolve,
        reject
      };
      this.sock.write(`${tag} ${cmdStr}\r\n`);
    });
  }

  close() {
    try { if (this.sock) this.sock.destroy(); } catch (_) {}
    this.sock = null;
  }
}

async function withImap({ host, port, secure = true, user, pass, rejectUnauthorized = true }, fn) {
  if (!host || !user || !pass) {
    throw new Error('請填寫完整的 IMAP 伺服器主機、登入帳號與授權碼/密碼');
  }
  const sess = new ImapSession({ host, port, secure, rejectUnauthorized });
  try {
    await sess.connect();
    await sess.command(`LOGIN ${quoteImap(user)} ${quoteImap(pass)}`);
    const result = await fn(sess);
    try { await sess.command('LOGOUT'); } catch (_) {}
    return result;
  } finally {
    sess.close();
  }
}

async function listMailboxesAndSync({ host, port, secure = true, user, pass, mailbox = 'INBOX', limit = 25, rejectUnauthorized = true }) {
  return withImap({ host, port, secure, user, pass, rejectUnauthorized }, async (sess) => {
    // 1. Discover real remote folders via LIST
    const listRes = await sess.command('LIST "" "*"');
    const mailboxes = [];
    for (const line of listRes.lines) {
      const m = /^\* LIST \(([^)]*)\) (?:"[^"]*"|NIL) (?:"([^"]+)"|(\S+))/i.exec(line);
      if (m) mailboxes.push(m[2] || m[3]);
    }
    if (!mailboxes.length) mailboxes.push('INBOX');

    // 2. SELECT target mailbox
    const selRes = await sess.command(`SELECT ${quoteImap(mailbox)}`);
    let existsCount = 0;
    for (const line of selRes.lines) {
      const m = /^\* (\d+) EXISTS/i.exec(line);
      if (m) existsCount = parseInt(m[1], 10);
    }

    if (existsCount === 0) {
      return { mailboxes, mailbox, totalExists: 0, messages: [] };
    }

    // 3. UID SEARCH ALL -> take latest `limit` UIDs
    const srchRes = await sess.command('UID SEARCH ALL');
    let uids = [];
    for (const line of srchRes.lines) {
      if (line.toUpperCase().startsWith('* SEARCH')) {
        const nums = line.slice(8).trim().split(/\s+/).filter((x) => /^\d+$/.test(x));
        uids.push(...nums);
      }
    }
    if (!uids.length) {
      return { mailboxes, mailbox, totalExists: existsCount, messages: [] };
    }

    const latestUids = uids.slice(-Math.min(50, Math.max(1, limit)));
    const uidSet = latestUids.join(',');

    // 4. UID FETCH headers (using BODY.PEEK so unread flags are preserved)
    const fetchRes = await sess.command(
      `UID FETCH ${uidSet} (UID FLAGS INTERNALDATE RFC822.SIZE BODY.PEEK[HEADER.FIELDS (FROM TO CC SUBJECT DATE MESSAGE-ID)])`
    );

    const messages = [];
    let litIdx = 0;
    for (const line of fetchRes.lines) {
      if (!/^\* \d+ FETCH /i.test(line)) continue;
      const uidMatch = /\bUID (\d+)/i.exec(line);
      const flagsMatch = /\bFLAGS \(([^)]*)\)/i.exec(line);
      const sizeMatch = /\bRFC822\.SIZE (\d+)/i.exec(line);
      const hasLit = /\{\d+\}$/.test(line);
      const rawHdr = hasLit ? (fetchRes.literals[litIdx++] || '') : '';
      const hdrs = parseHeadersBlock(rawHdr);
      const uidVal = uidMatch ? uidMatch[1] : String(messages.length + 1);
      const flags = flagsMatch ? flagsMatch[1] : '';
      const fromFull = hdrs.from || '(未知寄件人)';
      const nameMatch = /^"?([^"<]+?)"?\s*<([^>]+)>$/.exec(fromFull);

      messages.push({
        uid: uidVal,
        mailbox,
        fromName: nameMatch ? nameMatch[1].trim() : fromFull,
        from: nameMatch ? nameMatch[2].trim() : fromFull,
        to: hdrs.to || user,
        cc: hdrs.cc || '',
        subject: hdrs.subject || '(無主旨)',
        date: hdrs.date ? (() => { const d = new Date(hdrs.date); return isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString(); })() : new Date().toISOString(),
        read: /\\Seen/i.test(flags),
        starred: /\\Flagged/i.test(flags),
        size: sizeMatch ? parseInt(sizeMatch[1], 10) : 0,
        bodyFetched: false
      });
    }

    // Reverse so newest messages appear first
    messages.reverse();
    return { mailboxes, mailbox, totalExists: existsCount, messages };
  });
}

async function fetchFullImapMessage({ host, port, secure = true, user, pass, mailbox = 'INBOX', uid, rejectUnauthorized = true }) {
  if (!/^\d+$/.test(String(uid || ''))) throw new Error('無效的郵件 UID');
  return withImap({ host, port, secure, user, pass, rejectUnauthorized }, async (sess) => {
    await sess.command(`SELECT ${quoteImap(mailbox)}`);
    const res = await sess.command(`UID FETCH ${uid} (BODY.PEEK[])`);
    const raw = (res.literals && res.literals[0]) || '';
    if (!raw) throw new Error(`IMAP 伺服器未回傳 UID ${uid} 的完整郵件內容`);
    const parsed = parseRawRfc822(raw);
    return { uid: String(uid), mailbox, rawLength: Buffer.byteLength(raw), ...parsed };
  });
}

module.exports = {
  parseRawRfc822,
  decodeMimeWords,
  listMailboxesAndSync,
  fetchFullImapMessage
};
