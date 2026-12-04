/**
 * Minimal SMTP sender (implicit TLS, AUTH PLAIN) + MIME builder.
 *
 * Used by sync-helloasso.js to send the welcome email from the association's
 * Zoho Mail account. No dependencies — just node:tls — in line with the
 * repo's "no package.json" rule. One connection per message: the volume is a
 * handful of new members per weekly sync.
 *
 * Never logs the password: SMTP errors quote the server's reply only.
 */
'use strict';

const tls = require('node:tls');
const { randomBytes } = require('node:crypto');

const CRLF = '\r\n';
const EMAIL_RE = /^[^\s<>()@",;:\\]+@[^\s<>()@",;:\\]+\.[^\s<>()@",;:\\]+$/;

function isValidEmail(value) {
  return EMAIL_RE.test(String(value || ''));
}

// RFC 2047 encoded-words, split on whole characters (≤ 45 bytes → 60 base64
// chars per word) so a header never exceeds the 76-char encoded-word limit.
function encodeHeaderText(text) {
  const value = String(text ?? '');
  if (/^[\x20-\x7e]*$/.test(value)) return value;
  const words = [];
  let chunk = '';
  for (const ch of value) {
    if (chunk && Buffer.byteLength(chunk + ch) > 45) { words.push(chunk); chunk = ''; }
    chunk += ch;
  }
  if (chunk) words.push(chunk);
  return words.map(w => `=?UTF-8?B?${Buffer.from(w, 'utf8').toString('base64')}?=`).join(CRLF + ' ');
}

function formatAddress(name, email) {
  if (!isValidEmail(email)) throw new Error(`Invalid email address: ${JSON.stringify(email)}`);
  const display = String(name || '').trim();
  if (!display) return `<${email}>`;
  if (/^[\x20-\x7e]*$/.test(display)) return `"${display.replace(/["\\]/g, '\\$&')}" <${email}>`;
  return `${encodeHeaderText(display)} <${email}>`;
}

function base64Body(text) {
  return Buffer.from(String(text), 'utf8').toString('base64').replace(/.{1,76}/g, '$&' + CRLF);
}

/**
 * @param {{from:{name?:string,email:string}, to:{name?:string,email:string},
 *          replyTo?:string, subject:string, text:string, html:string}} mail
 * @returns {string} RFC 5322 message with a text + HTML multipart/alternative body
 */
function buildMessage(mail) {
  const boundary = `ttf_${randomBytes(12).toString('hex')}`;
  const domain = String(mail.from.email).split('@')[1];
  const headers = [
    `From: ${formatAddress(mail.from.name, mail.from.email)}`,
    `To: ${formatAddress(mail.to.name, mail.to.email)}`,
    mail.replyTo ? `Reply-To: ${formatAddress('', mail.replyTo)}` : null,
    `Subject: ${encodeHeaderText(mail.subject)}`,
    `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${Date.now()}.${randomBytes(8).toString('hex')}@${domain}>`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`
  ].filter(Boolean);
  return [
    ...headers,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    base64Body(mail.text),
    `--${boundary}`,
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    base64Body(mail.html),
    `--${boundary}--`,
    ''
  ].join(CRLF);
}

/**
 * Sends one message over implicit TLS (port 465).
 * @param {{host:string, port?:number, user:string, pass:string, from:string, to:string,
 *          message:string, timeoutMs?:number, tlsOptions?:object}} opts
 */
function smtpSend(opts) {
  const { host, port = 465, user, pass, from, to, message, timeoutMs = 30000, tlsOptions = {} } = opts;
  if (!isValidEmail(from) || !isValidEmail(to)) return Promise.reject(new Error('Invalid envelope address'));

  return new Promise((resolve, reject) => {
    const socket = tls.connect({ host, port, servername: host, ...tlsOptions });
    const replies = [];
    const waiters = [];
    let partial = '';
    let lines = [];
    let finished = false;

    const fail = error => {
      if (finished) return;
      finished = true;
      waiters.splice(0).forEach(w => w.reject(error));
      socket.destroy();
      reject(error);
    };
    socket.setEncoding('utf8');
    socket.setTimeout(timeoutMs, () => fail(new Error(`SMTP timeout after ${timeoutMs} ms`)));
    socket.on('error', fail);
    socket.on('close', () => fail(new Error('SMTP connection closed unexpectedly')));
    socket.on('data', chunk => {
      partial += chunk;
      let index;
      while ((index = partial.indexOf('\n')) >= 0) {
        const line = partial.slice(0, index).replace(/\r$/, '');
        partial = partial.slice(index + 1);
        lines.push(line);
        if (/^\d{3}(?: |$)/.test(line)) {           // last line of a (multi-line) reply
          const reply = { code: Number(line.slice(0, 3)), text: lines.join(' | ') };
          lines = [];
          const waiter = waiters.shift();
          if (waiter) waiter.resolve(reply); else replies.push(reply);
        }
      }
    });

    const nextReply = () => replies.length
      ? Promise.resolve(replies.shift())
      : new Promise((res, rej) => waiters.push({ resolve: res, reject: rej }));
    const expect = async (codes, step) => {
      const reply = await nextReply();
      if (!codes.includes(reply.code)) throw new Error(`SMTP ${step} rejected: ${reply.text}`);
      return reply;
    };
    const command = line => socket.write(line + CRLF);

    (async () => {
      await expect([220], 'greeting');
      command('EHLO ttf-tech.github.io');
      await expect([250], 'EHLO');
      command(`AUTH PLAIN ${Buffer.from(`\0${user}\0${pass}`, 'utf8').toString('base64')}`);
      await expect([235], 'AUTH (check the Zoho app password)');
      command(`MAIL FROM:<${from}>`);
      await expect([250], 'MAIL FROM');
      command(`RCPT TO:<${to}>`);
      await expect([250, 251], 'RCPT TO');
      command('DATA');
      await expect([354], 'DATA');
      // Dot-stuffing: a line starting with "." gets a second one (RFC 5321 §4.5.2).
      socket.write(message.replace(/(^|\r\n)\./g, '$1..') + `${CRLF}.${CRLF}`);
      const accepted = await expect([250], 'message');
      finished = true;
      socket.removeAllListeners('close');
      command('QUIT');
      socket.end();
      resolve(accepted);
    })().catch(fail);
  });
}

module.exports = { isValidEmail, encodeHeaderText, formatAddress, buildMessage, smtpSend };
