#!/usr/bin/env node
/**
 * Pulls paid memberships from HelloAsso and writes normalized member paths:
 *   - /assoMembers/{memberId}
 *   - /assoMemberLookup/{sha256(email)}
 *
 * Welcome email: sent once, from the association's Zoho Mail account
 * (ttf-tech@zohomail.eu, SMTP — see smtp-mail.js / welcome-email.js), to each
 * active member (HelloAsso-synced or added in admin.html) who joined on or
 * after WELCOME_EMAIL_SINCE and has no `welcomeEmailSentAt` stamp yet. The
 * stamp is set only after Zoho accepts the message, so a failed send is
 * retried by the next sync — no separate retry/queue needed. At most
 * WELCOME_MAX_PER_RUN emails per run; the rest wait for the next run.
 *
 * Brevo is no longer used for sending. If BREVO_API_KEY is still set, members
 * keep being upserted into the Brevo contact list (NOM/PRENOM/FIRSTNAME/
 * LASTNAME/EXT_ID + "Member Official" list: added when active, removed when
 * lapsed); without it, that step is skipped.
 *
 * Runs weekly plus manual dispatch — see .github/workflows/sync-helloasso.yml.
 * Required GitHub Actions secrets:
 *   HELLOASSO_CLIENT_ID, HELLOASSO_CLIENT_SECRET, FIREBASE_DB_SECRET
 * Welcome email (skipped, not fatal, if either is unset):
 *   ZOHO_SMTP_PASSWORD      — Zoho application-specific password for ttf-tech@zohomail.eu
 *   TTF_WHATSAPP_INVITE_URL — private members' group invite (never commit it: public repo)
 * Optional overrides: ZOHO_SMTP_USER (default ttf-tech@zohomail.eu),
 *   ZOHO_SMTP_HOST (default smtp.zoho.eu), ZOHO_SMTP_PORT (default 465, implicit TLS),
 *   WELCOME_EMAIL_SINCE (YYYY-MM-DD, default 2026-12-04), HELLOASSO_ORG_SLUG,
 *   FIREBASE_DB_URL, BREVO_API_KEY, BREVO_MEMBER_LIST_ID (default 3).
 * Test mode: WELCOME_TEST_TO=<address> sends one sample welcome email to that
 *   address and exits — no HelloAsso call, no Firebase read or write.
 */
'use strict';

const { createHash } = require('node:crypto');
const { buildMessage, smtpSend, isValidEmail } = require('./smtp-mail');
const { buildWelcomeEmail, CONTACT } = require('./welcome-email');

const HELLOASSO_CLIENT_ID     = process.env.HELLOASSO_CLIENT_ID;
const HELLOASSO_CLIENT_SECRET = process.env.HELLOASSO_CLIENT_SECRET;
const HELLOASSO_ORG_SLUG      = process.env.HELLOASSO_ORG_SLUG || 'taiwan-tech-france-association';
const FIREBASE_DB_URL         = process.env.FIREBASE_DB_URL || 'https://groupe-tech-fr-default-rtdb.europe-west1.firebasedatabase.app';
const FIREBASE_DB_SECRET      = process.env.FIREBASE_DB_SECRET;
const BREVO_API_KEY           = process.env.BREVO_API_KEY;
const BREVO_MEMBER_LIST_ID    = Number(process.env.BREVO_MEMBER_LIST_ID || '3');
const ZOHO_SMTP_USER          = process.env.ZOHO_SMTP_USER || CONTACT;
const ZOHO_SMTP_PASSWORD      = process.env.ZOHO_SMTP_PASSWORD;
const ZOHO_SMTP_HOST          = process.env.ZOHO_SMTP_HOST || 'smtp.zoho.eu';
const ZOHO_SMTP_PORT          = Number(process.env.ZOHO_SMTP_PORT || '465');
const WHATSAPP_INVITE_URL     = (process.env.TTF_WHATSAPP_INVITE_URL || '').trim();
const WELCOME_EMAIL_SINCE     = process.env.WELCOME_EMAIL_SINCE || '2026-12-04';
const WELCOME_MAX_PER_RUN     = 25;
const WELCOME_TEST_TO         = (process.env.WELCOME_TEST_TO || testRecipientFromEvent()).trim();

// The "test_to" workflow input is read from the event payload rather than an
// env var, so the address is never echoed into the (public) Actions log.
function testRecipientFromEvent() {
  try {
    if (!process.env.GITHUB_EVENT_PATH) return '';
    const event = JSON.parse(require('node:fs').readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
    return String(event?.inputs?.test_to || '');
  } catch {
    return '';
  }
}

function requireEnv() {
  const missing = ['HELLOASSO_CLIENT_ID', 'HELLOASSO_CLIENT_SECRET', 'FIREBASE_DB_SECRET']
    .filter(key => !process.env[key]);
  if (missing.length) {
    console.error(`Missing required secret(s): ${missing.join(', ')}`);
    process.exit(1);
  }
}

function normalizeEmail(value) {
  return (value || '').trim().toLowerCase();
}

function hashEmail(email) {
  return createHash('sha256').update(normalizeEmail(email)).digest('hex');
}

// Membre d'honneur: named by the Bureau in admin.html (memberType 'honneur'),
// with or without a HelloAsso payment. A distinction only — same 365-day rule.
// Admin-created records are preserved below, and the merge keeps
// memberType/honorSince because HelloAsso orders never carry those fields.
function isHonoraryMember(member) {
  return !!member && member.memberType === 'honneur';
}

function isActiveMembership(joinedAt) {
  if (!joinedAt) return true;
  const joinedTime = new Date(joinedAt).getTime();
  if (!Number.isFinite(joinedTime)) return false;
  const ageDays = (Date.now() - joinedTime) / 86400000;
  return ageDays >= 0 && ageDays <= 365;
}

async function getHelloAssoToken() {
  const response = await fetch('https://api.helloasso.com/oauth2/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: HELLOASSO_CLIENT_ID,
      client_secret: HELLOASSO_CLIENT_SECRET
    })
  });
  if (!response.ok) {
    throw new Error(`HelloAsso auth failed: ${response.status} ${await response.text()}`);
  }
  return (await response.json()).access_token;
}

async function fetchAllMembershipOrders(token) {
  const orders = [];
  const pageSize = 100;
  for (let pageIndex = 1; pageIndex <= 50; pageIndex++) {
    const url = new URL(`https://api.helloasso.com/v5/organizations/${HELLOASSO_ORG_SLUG}/orders`);
    url.searchParams.set('formTypes', 'Membership');
    url.searchParams.set('withDetails', 'true');
    url.searchParams.set('pageSize', String(pageSize));
    url.searchParams.set('pageIndex', String(pageIndex));
    url.searchParams.set('sortOrder', 'Desc');

    const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    if (!response.ok) {
      throw new Error(`HelloAsso orders fetch failed: ${response.status} ${await response.text()}`);
    }
    const json = await response.json();
    const data = Array.isArray(json.data) ? json.data : [];
    orders.push(...data);
    if (data.length < pageSize) break;
  }
  return orders;
}

function findCustomField(customFields, pattern) {
  if (!Array.isArray(customFields)) return '';
  const field = customFields.find(item => pattern.test(item.name || ''));
  return field ? String(field.answer || '').trim() : '';
}

function extractMembersFromOrders(orders) {
  const membersByEmail = new Map();
  for (const order of orders) {
    const payer = order.payer || {};
    const items = Array.isArray(order.items) ? order.items : [];
    for (const item of items) {
      const user = item.user || {};
      const email = normalizeEmail(user.email || payer.email);
      if (!email) continue;

      const firstName = user.firstName || payer.firstName || '';
      const lastName  = user.lastName || payer.lastName || '';
      const member = {
        email,
        name: `${firstName} ${lastName}`.trim() || email.split('@')[0],
        city: payer.city || '',
        phone: findCustomField(item.customFields, /t[eé]l[eé]phone|\btel\b|phone/i),
        linkedin: findCustomField(item.customFields, /linkedin/i),
        expertise: findCustomField(item.customFields, /domaine.*expertise|expertise/i),
        motivation: findCustomField(item.customFields, /pourquoi devenir|motivation/i),
        helloassoRef: `order-${order.id}-item-${item.id}`,
        joinedAt: order.date ? new Date(order.date).toISOString() : new Date().toISOString()
      };
      const existing = membersByEmail.get(email);
      if (!existing || new Date(member.joinedAt) > new Date(existing.joinedAt)) {
        membersByEmail.set(email, member);
      }
    }
  }
  return [...membersByEmail.values()];
}

function objectToMembers(value) {
  if (!value || typeof value !== 'object') return [];
  if (Array.isArray(value)) return value.filter(Boolean);
  return Object.entries(value).map(([id, member]) => ({ id, ...(member || {}) }));
}

// Brevo contact record only (Brevo no longer sends the welcome email).
// This Brevo tenant's contact detail view labels name fields NOM/PRENOM
// (French custom attributes from an earlier manual import), not just the
// Brevo-native FIRSTNAME/LASTNAME — so both pairs are set here, otherwise
// NOM/PRENOM are left stuck on whatever stale value they last had (which is
// what caused contacts to visibly show the literal text "NOM"/"PRENOM").
// listIds/unlinkListIds keep "Member Official" membership in sync with
// active status on every run, not just on a member's first sync.
async function upsertBrevoContact(member) {
  const [firstName, ...rest] = (member.name || '').split(' ');
  const lastName = rest.join(' ');
  const body = {
    email: member.email,
    attributes: {
      FIRSTNAME: firstName || member.name || '',
      LASTNAME: lastName,
      PRENOM: firstName || member.name || '',
      NOM: lastName,
      EXT_ID: member.id || ''
    },
    updateEnabled: true
  };
  if (member.status === 'active') body.listIds = [BREVO_MEMBER_LIST_ID];
  else body.unlinkListIds = [BREVO_MEMBER_LIST_ID];

  const response = await fetch('https://api.brevo.com/v3/contacts', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'api-key': BREVO_API_KEY
    },
    body: JSON.stringify(body)
  });
  if (!response.ok) {
    throw new Error(`Brevo contact upsert failed: ${response.status} ${await response.text()}`);
  }
}

// Keeps the Brevo contact list in step with membership (no email is sent).
async function syncMembersToBrevo(members) {
  if (!BREVO_API_KEY) {
    console.log('[sync-helloasso] BREVO_API_KEY not set — skipping Brevo contact sync');
    return { upserted: 0, upsertFailed: 0, skipped: true };
  }
  let upserted = 0;
  let upsertFailed = 0;
  for (const member of members.filter(m => m.email)) {
    try {
      await upsertBrevoContact(member);
      upserted++;
    } catch (error) {
      console.error(`[sync-helloasso] Brevo upsert failed for ${member.email}:`, error.message);
      upsertFailed++;
    }
  }
  return { upserted, upsertFailed, skipped: false };
}

async function sendWelcomeEmail(member) {
  const mail = buildWelcomeEmail({ name: member.name, memberType: member.memberType, whatsappUrl: WHATSAPP_INVITE_URL });
  const message = buildMessage({
    from: { name: 'Taiwan Tech France', email: ZOHO_SMTP_USER },
    to: { name: member.name || '', email: member.email },
    replyTo: ZOHO_SMTP_USER,
    subject: mail.subject,
    text: mail.text,
    html: mail.html
  });
  await smtpSend({
    host: ZOHO_SMTP_HOST,
    port: ZOHO_SMTP_PORT,
    user: ZOHO_SMTP_USER,
    pass: ZOHO_SMTP_PASSWORD,
    from: ZOHO_SMTP_USER,
    to: member.email,
    message
  });
}

function welcomeEmailConfigError() {
  if (!ZOHO_SMTP_PASSWORD) return 'ZOHO_SMTP_PASSWORD not set';
  if (!WHATSAPP_INVITE_URL) return 'TTF_WHATSAPP_INVITE_URL not set';
  return '';
}

// One-time welcome email, stamp-on-success: `welcomeEmailSentAt` is set on the
// same objects the caller writes to Firebase, only after Zoho accepts the
// message. Members who joined before WELCOME_EMAIL_SINCE are never emailed,
// so switching providers cannot re-welcome (or first-welcome) the existing
// membership.
async function sendWelcomeEmails(members, syncedAt) {
  const configError = welcomeEmailConfigError();
  if (configError) {
    console.log(`[sync-helloasso] ${configError} — skipping welcome emails`);
    return { sent: 0, failed: 0, deferred: 0, skipped: true };
  }
  const since = new Date(`${WELCOME_EMAIL_SINCE}T00:00:00Z`).getTime();
  if (!Number.isFinite(since)) throw new Error(`Invalid WELCOME_EMAIL_SINCE: ${WELCOME_EMAIL_SINCE}`);
  const due = members.filter(member =>
    member.status === 'active' &&
    !member.welcomeEmailSentAt &&
    isValidEmail(member.email) &&
    new Date(member.joinedAt || member.createdAt || 0).getTime() >= since);
  const batch = due.slice(0, WELCOME_MAX_PER_RUN);
  let sent = 0;
  let failed = 0;
  for (const member of batch) {
    try {
      await sendWelcomeEmail(member);
      member.welcomeEmailSentAt = syncedAt;
      sent++;
    } catch (error) {
      console.error(`[sync-helloasso] welcome email failed for ${member.email}:`, error.message);
      failed++;
    }
  }
  const deferred = due.length - batch.length;
  if (deferred) console.log(`[sync-helloasso] ${deferred} welcome email(s) deferred to the next run (max ${WELCOME_MAX_PER_RUN}/run)`);
  return { sent, failed, deferred, skipped: false };
}

async function syncToFirebase(helloAssoMembers) {
  const authQuery = `auth=${encodeURIComponent(FIREBASE_DB_SECRET)}`;
  const v2Url = `${FIREBASE_DB_URL}/assoMembers.json?${authQuery}`;
  const auditUrl = `${FIREBASE_DB_URL}/assoMemberFieldAudit.json?${authQuery}`;
  const rootUrl = `${FIREBASE_DB_URL}/.json?${authQuery}`;

  const [v2Response, auditResponse] = await Promise.all([fetch(v2Url), fetch(auditUrl)]);
  if (!v2Response.ok) {
    throw new Error(`Firebase v2 read failed: ${v2Response.status} ${await v2Response.text()}`);
  }
  if (!auditResponse.ok) {
    throw new Error(`Firebase audit read failed: ${auditResponse.status} ${await auditResponse.text()}`);
  }

  const existingV2 = objectToMembers(await v2Response.json());
  const fieldAudit = await auditResponse.json() || {};
  const baseline = existingV2;
  const membersById = new Map(baseline.map(member => [member.id, { ...member }]));
  const memberByEmail = new Map(baseline
    .filter(member => normalizeEmail(member.email))
    .map(member => [normalizeEmail(member.email), member]));
  const memberByRef = new Map(baseline
    .filter(member => member.helloassoRef)
    .map(member => [member.helloassoRef, member]));
  for (const member of baseline) {
    const audit = fieldAudit[member.id] || {};
    const previousEmail = normalizeEmail(audit.email?.previousValue);
    const previousRef = audit.helloassoRef?.previousValue;
    if (previousEmail) memberByEmail.set(previousEmail, member);
    if (previousRef) memberByRef.set(previousRef, member);
  }

  let added = 0;
  let updated = 0;
  const syncedAt = new Date().toISOString();
  for (const incoming of helloAssoMembers) {
    const email = normalizeEmail(incoming.email);
    const existing = memberByRef.get(incoming.helloassoRef) || memberByEmail.get(email);
    const id = existing?.id || `ha_${hashEmail(email).slice(0, 20)}`;
    const merged = {
      id,
      ...(existing || {}),
      ...incoming,
      email,
      city: incoming.city || existing?.city || '',
      phone: incoming.phone || existing?.phone || '',
      linkedin: incoming.linkedin || existing?.linkedin || '',
      expertise: incoming.expertise || existing?.expertise || '',
      motivation: incoming.motivation || existing?.motivation || '',
      status: isActiveMembership(incoming.joinedAt) ? 'active' : 'inactive',
      syncedAt
    };
    const audit = fieldAudit[id] || {};
    for (const field of Object.keys(audit)) {
      if (existing && Object.prototype.hasOwnProperty.call(existing, field)) merged[field] = existing[field];
    }
    membersById.set(id, merged);
    if (existing) updated++;
    else added++;
  }

  // Preserve admin-created members not returned by HelloAsso.
  const finalMembers = [...membersById.values()].map(member => ({
    ...member,
    id: member.id,
    email: normalizeEmail(member.email),
    status: isActiveMembership(member.joinedAt) ? 'active' : 'inactive'
  }));
  const honorary = finalMembers.filter(isHonoraryMember).length;
  const brevoResult = await syncMembersToBrevo(finalMembers);
  // Runs before memberMap is built so a successful send's welcomeEmailSentAt
  // stamp (mutated onto these same objects) lands in the write below.
  const emailResult = await sendWelcomeEmails(finalMembers, syncedAt);

  const memberMap = Object.fromEntries(finalMembers.map(member => [member.id, member]));
  const lookupMap = Object.fromEntries(finalMembers
    .filter(member => member.email)
    .map(member => [hashEmail(member.email), {
      email: member.email,
      memberId: member.id,
      active: member.status === 'active',
      joinedAt: member.joinedAt || '',
      updatedAt: syncedAt
    }]));

  const brevoNote = brevoResult.skipped
    ? ''
    : ` · Brevo 已同步 ${brevoResult.upserted} 位${brevoResult.upsertFailed ? `，${brevoResult.upsertFailed} 位失敗` : ''} · ${brevoResult.upserted} synced to Brevo${brevoResult.upsertFailed ? `, ${brevoResult.upsertFailed} failed` : ''}`;
  const emailNote = emailResult.skipped || (emailResult.sent === 0 && emailResult.failed === 0)
    ? ''
    : ` · 歡迎信已寄出 ${emailResult.sent} 封${emailResult.failed ? `，${emailResult.failed} 封失敗` : ''} · ${emailResult.sent} welcome email(s) sent${emailResult.failed ? `, ${emailResult.failed} failed` : ''}`;
  const message = (helloAssoMembers.length === 0
    ? '尚無 HelloAsso 會員付款資料 · No HelloAsso payments to sync yet'
    : `已新增 ${added} 位、更新 ${updated} 位 · ${added} added, ${updated} updated`) + brevoNote + emailNote;
  const syncSummary = {
    schemaVersion: 3,
    ts: Date.now(),
    brevoSynced: brevoResult.upserted,
    brevoSyncFailed: brevoResult.upsertFailed,
    emailsSent: emailResult.sent,
    emailsFailed: emailResult.failed,
    emailsDeferred: emailResult.deferred,
    emailProvider: 'zoho',
    added,
    updated,
    totalFromHelloAsso: helloAssoMembers.length,
    totalStored: finalMembers.length,
    honorary,
    message
  };

  // Phase 3 keeps the legacy blob read-only. New syncs update only normalized paths.
  const writeResponse = await fetch(rootUrl, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      assoMembers: memberMap,
      assoMemberLookup: lookupMap,
      'system/helloAssoSync': syncSummary
    })
  });
  if (!writeResponse.ok) {
    throw new Error(`Firebase write failed: ${writeResponse.status} ${await writeResponse.text()}`);
  }

  console.log(`HelloAsso sync done — ${message}; ${finalMembers.length} stored in v2`);
}

// Sends one sample welcome email (sample name "Prénom") and exits. Touches
// neither HelloAsso nor Firebase — a safe way to check Zoho + the design.
async function sendTestEmail() {
  if (!isValidEmail(WELCOME_TEST_TO)) throw new Error('WELCOME_TEST_TO is not a valid email address');
  const configError = welcomeEmailConfigError();
  if (configError) throw new Error(`${configError} — cannot send the test email`);
  await sendWelcomeEmail({ name: 'Prénom Test', email: WELCOME_TEST_TO });
  console.log(`[sync-helloasso] test welcome email sent via ${ZOHO_SMTP_HOST} — check the inbox (and spam folder)`);
}

async function main() {
  if (WELCOME_TEST_TO) {
    try {
      await sendTestEmail();
    } catch (error) {
      console.error('[sync-helloasso] test email failed:', error.message);
      process.exit(1);
    }
    return;
  }
  requireEnv();
  try {
    const token = await getHelloAssoToken();
    const orders = await fetchAllMembershipOrders(token);
    const members = extractMembersFromOrders(orders);
    await syncToFirebase(members);
  } catch (error) {
    console.error('[sync-helloasso] failed:', error.message);
    process.exit(1);
  }
}

module.exports = {
  normalizeEmail,
  hashEmail,
  isHonoraryMember,
  isActiveMembership,
  extractMembersFromOrders,
  objectToMembers,
  sendWelcomeEmails,
  syncToFirebase
};

if (require.main === module) main();
