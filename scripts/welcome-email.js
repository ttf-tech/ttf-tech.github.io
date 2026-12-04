/**
 * Welcome email sent once to each new Asso member (see sync-helloasso.js).
 * Bilingual: French first, then Traditional Chinese, as on the site.
 *
 * The WhatsApp invite link is private: it is passed in at send time from the
 * TTF_WHATSAPP_INVITE_URL GitHub secret and must never be committed here,
 * since this repository is public.
 *
 * Email-client-safe HTML: tables, inline styles, 600px max width, no web
 * fonts, no external CSS. Images: only the public site logo.
 */
'use strict';

const SITE = 'https://ttf-tech.github.io';
const LINKS = {
  logo: `${SITE}/logo.png`,
  association: `${SITE}/association.html`,
  statutsFr: `${SITE}/assets/docs/ttf-statuts-fr.pdf`,
  statutsZh: `${SITE}/assets/docs/ttf-statuts-zh.pdf`,
  linkedin: 'https://www.linkedin.com/company/taiwan-tech-france-association/'
};
const CONTACT = 'ttf-tech@zohomail.eu';

const SUBJECT = '🎉 Bienvenue chez Taiwan Tech France (TTF) !｜歡迎正式加入臺法科技人才交流協會';
const PREHEADER = 'Votre adhésion est confirmée — rejoignez notre groupe WhatsApp membres. · 您的正式會員資格已啟用，立即加入社群！';

const C = {
  navy: '#0a2d42', ink: '#0f172a', text: '#334155', muted: '#64748b', faint: '#94a3b8',
  line: '#e2e8f0', page: '#f1f5f9', green: '#16a34a', greenDark: '#166534',
  greenBg: '#f0fdf4', greenLine: '#bbf7d0', purple: '#6d28d9', amber: '#b45309', amberBg: '#fef3c7'
};
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,'PingFang TC','Noto Sans TC','Microsoft JhengHei',sans-serif";

const esc = value => String(value ?? '').replace(/[&<>"']/g, ch =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

// Full name, not a guessed first name: HelloAsso names can be multi-word
// ("Yi Ting Chen") or surname-first, so splitting would greet the wrong word.
function greetingName(fullName) {
  return String(fullName || '').replace(/\s+/g, ' ').trim().slice(0, 80);
}

function isInviteUrl(url) {
  return /^https:\/\/chat\.whatsapp\.com\/[A-Za-z0-9]+(\?[\w=&.-]*)?$/.test(String(url || ''));
}

// ── HTML building blocks ───────────────────────────────────────
const p = (html, style = '') =>
  `<p style="margin:0 0 12px;font-family:${FONT};font-size:15px;line-height:1.65;color:${C.text};${style}">${html}</p>`;
const zh = html => p(html, `font-size:14px;color:${C.muted};`);
const label = (fr, zhText) =>
  `<p style="margin:26px 0 10px;font-family:${FONT};font-size:12px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:${C.purple};">${fr} · ${zhText}</p>`;
const link = (href, text) =>
  `<a href="${esc(href)}" style="color:${C.purple};font-weight:700;text-decoration:none;">${text}</a>`;

function stepRow(number, fr, zhText) {
  return `
  <tr>
    <td valign="top" width="34" style="padding:0 0 14px;">
      <div style="width:26px;height:26px;line-height:26px;border-radius:13px;background:${C.navy};color:#ffffff;text-align:center;font-family:${FONT};font-size:13px;font-weight:800;">${number}</div>
    </td>
    <td valign="top" style="padding:2px 0 14px;font-family:${FONT};font-size:15px;line-height:1.55;color:${C.text};">
      ${fr}<br><span style="font-size:13px;color:${C.muted};">${zhText}</span>
    </td>
  </tr>`;
}

function perkRow(icon, fr, zhText) {
  return `
  <tr>
    <td valign="top" width="30" style="padding:0 0 12px;font-size:16px;line-height:1.5;">${icon}</td>
    <td valign="top" style="padding:0 0 12px;font-family:${FONT};font-size:14px;line-height:1.55;color:${C.text};">
      ${fr}<br><span style="font-size:13px;color:${C.muted};">${zhText}</span>
    </td>
  </tr>`;
}

function button(href, fr, zhText) {
  return `
  <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:16px 0 10px;">
    <tr><td align="center" bgcolor="${C.green}" style="border-radius:12px;">
      <a href="${esc(href)}" target="_blank" style="display:block;padding:15px 18px;font-family:${FONT};font-size:16px;font-weight:800;color:#ffffff;text-decoration:none;border-radius:12px;">
        ${fr}<br><span style="font-size:13px;font-weight:600;opacity:.92;">${zhText}</span>
      </a>
    </td></tr>
  </table>`;
}

/**
 * @param {{name?:string, memberType?:string, whatsappUrl:string}} member
 * @returns {{subject:string, html:string, text:string}}
 */
function buildWelcomeEmail({ name, memberType, whatsappUrl }) {
  if (!isInviteUrl(whatsappUrl)) throw new Error('TTF_WHATSAPP_INVITE_URL is missing or not a chat.whatsapp.com invite link');
  const first = greetingName(name);
  const honor = memberType === 'honneur';
  const badge = honor
    ? `<span style="display:inline-block;padding:5px 14px;border-radius:99px;background:${C.amberBg};color:${C.amber};font-family:${FONT};font-size:12px;font-weight:800;letter-spacing:.04em;">★ MEMBRE D'HONNEUR · 榮譽會員</span>`
    : `<span style="display:inline-block;padding:5px 14px;border-radius:99px;background:#dcfce7;color:${C.greenDark};font-family:${FONT};font-size:12px;font-weight:800;letter-spacing:.04em;">✓ MEMBRE OFFICIEL · 正式會員</span>`;
  const confirmFr = honor
    ? 'Le Bureau vous a nommé(e) <strong>membre d’honneur</strong> de l’association — merci pour votre engagement !'
    : 'Votre cotisation et votre formulaire d’inscription ont bien été validés.';
  const confirmZh = honor
    ? '理事會已授予您<strong>榮譽會員</strong>資格，感謝您對協會的支持與貢獻！'
    : '我們已確認收到您的會費與會員資料表，您的正式會員資格現已啟用。';

  const html = `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>Bienvenue chez Taiwan Tech France</title>
</head>
<body style="margin:0;padding:0;background:${C.page};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${esc(PREHEADER)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.page}" style="background:${C.page};">
<tr><td align="center" style="padding:28px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;background:#ffffff;border:1px solid ${C.line};border-radius:18px;overflow:hidden;">

  <!-- Header -->
  <tr><td align="center" bgcolor="${C.navy}" style="background:${C.navy};padding:34px 28px 30px;">
    <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="#ffffff" style="background:#ffffff;border-radius:16px;padding:12px 18px;">
      <img src="${LINKS.logo}" width="72" alt="TTF — Taiwan Tech France" style="display:block;width:72px;height:auto;border:0;">
    </td></tr></table>
    <p style="margin:16px 0 4px;font-family:${FONT};font-size:11px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:#94a3b8;">Taiwan Tech France · 臺法科技人才交流協會</p>
    <h1 style="margin:0 0 6px;font-family:${FONT};font-size:26px;line-height:1.25;font-weight:800;color:#ffffff;">Bienvenue chez Taiwan Tech France !</h1>
    <p style="margin:0 0 18px;font-family:${FONT};font-size:16px;color:#cbd5e1;">歡迎正式加入臺法科技人才交流協會！</p>
    ${badge}
  </td></tr>

  <!-- Body -->
  <tr><td style="padding:30px 30px 8px;">
    ${p(`<strong style="color:${C.ink};font-size:17px;">Bonjour${first ? ` ${esc(first)}` : ''},</strong>`)}
    ${p(`Toute l’équipe du Bureau de <strong>Taiwan Tech France (TTF)</strong> a le plaisir de vous souhaiter la bienvenue parmi nos membres officiels ! ${confirmFr}`)}
    ${p('En rejoignant TTF, vous intégrez une communauté active de professionnels, chercheurs, étudiants et entrepreneurs qui font vivre les échanges technologiques et d’innovation entre la France et Taïwan.')}
    <div style="height:8px;line-height:8px;">&nbsp;</div>
    ${p(`<strong style="color:${C.ink};font-size:16px;">親愛的${first ? ` ${esc(first)} ` : ''}您好：</strong>`)}
    ${zh(`<strong>臺法科技人才交流協會（Taiwan Tech France, TTF）</strong>理事會全體團隊誠摯歡迎您加入協會！${confirmZh}`)}
    ${zh('感謝您加入這個連結旅法臺灣科技人才、研究者、學生與創業者的專業互助社群，與我們一同推動臺法之間的科技與創新交流。')}
  </td></tr>

  <!-- WhatsApp -->
  <tr><td style="padding:6px 30px 4px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.greenBg}" style="background:${C.greenBg};border:1px solid ${C.greenLine};border-radius:16px;">
      <tr><td style="padding:22px 22px 18px;">
        <p style="margin:0 0 4px;font-family:${FONT};font-size:18px;font-weight:800;color:${C.greenDark};">💬 Rejoignez le groupe WhatsApp des membres</p>
        <p style="margin:0 0 10px;font-family:${FONT};font-size:16px;font-weight:700;color:${C.green};">加入會員專屬 WhatsApp 群組</p>
        <p style="margin:0 0 4px;font-family:${FONT};font-size:14px;line-height:1.6;color:${C.text};">Échanges quotidiens, entraide, offres d’emploi et annonces d’événements. Pensez à vous présenter brièvement à votre arrivée !</p>
        <p style="margin:0;font-family:${FONT};font-size:13px;line-height:1.6;color:${C.muted};">日常資訊交流、職缺與內推分享、活動第一手通知。入群後歡迎簡單自我介紹：名字、所在城市、產業／領域。</p>
        ${button(whatsappUrl, 'Rejoindre le groupe WhatsApp', '加入 WhatsApp 群組')}
        <p style="margin:0;font-family:${FONT};font-size:12px;color:${C.greenDark};opacity:.85;">🔒 Lien privé réservé aux membres — merci de ne pas le partager · 會員專屬連結，請勿轉傳</p>
      </td></tr>
    </table>
  </td></tr>

  <!-- Next steps -->
  <tr><td style="padding:4px 30px 0;">
    ${label('Pour bien démarrer', '開始參與')}
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
      ${stepRow(1, '<strong>Présentez-vous</strong> dans le groupe WhatsApp ci-dessus.', '在 WhatsApp 群組中簡單自我介紹。')}
      ${stepRow(2, `<strong>Suivez-nous sur LinkedIn</strong> : ${link(LINKS.linkedin, 'Taiwan Tech France →')}`, `追蹤協會 LinkedIn，掌握最新動態與人脈機會。`)}
      ${stepRow(3, `<strong>Découvrez l’association</strong> : ${link(LINKS.association, 'site officiel →')} · statuts ${link(LINKS.statutsFr, 'FR')} / ${link(LINKS.statutsZh, '中文')}`, '瀏覽協會官網，查閱協會章程與內部規章。')}
    </table>
  </td></tr>

  <!-- Perks -->
  <tr><td style="padding:0 30px 4px;">
    ${label('Vos avantages membres', '會員專屬權益')}
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
      ${perkRow('📅', '<strong>Accès prioritaire aux événements</strong> — rencontres à Paris, Coffee Chats, Forum franco-taïwanais et ateliers en ligne (carrière, fiscalité, retours d’expérience).', '實體與線上活動優先參與：巴黎會員交流會、Coffee Chat、臺法科技論壇，以及職場、稅務與求職實務講座。')}
      ${perkRow('🎬', '<strong>Ressources réservées</strong> — replays des <em>TTF Talks</em>, opportunités professionnelles partagées et sessions <em>CV Review</em>.', '會員限定資源：TTF Talk 完整錄影回放、夥伴企業職缺資訊、一對一履歷健檢。')}
      ${perkRow('🗳️', '<strong>Vote à l’Assemblée Générale</strong> — après 60 jours d’adhésion, conformément au règlement intérieur.', '協會治理與投票權：依內部規章，入會滿 60 日後享有會員大會投票權。')}
    </table>
  </td></tr>

  <!-- Sign-off -->
  <tr><td style="padding:10px 30px 30px;">
    <div style="border-top:1px solid ${C.line};height:1px;line-height:1px;margin:6px 0 20px;">&nbsp;</div>
    ${p(`Une question ou une idée de collaboration ? Répondez simplement à cet e-mail (${link(`mailto:${CONTACT}`, CONTACT)}).`)}
    ${zh('若您對會務、活動或合作有任何疑問與建議，歡迎直接回覆此信與我們聯繫。')}
    ${p(`<strong style="color:${C.ink};">À très bientôt ! · 期待與您相見！</strong>`, 'margin-top:18px;')}
    ${p(`L’équipe Taiwan Tech France (TTF)<br><span style="color:${C.muted};">臺法科技人才交流協會 理事會敬上</span>`)}
  </td></tr>

  <!-- Footer -->
  <tr><td align="center" bgcolor="#f8fafc" style="background:#f8fafc;border-top:1px solid ${C.line};padding:20px 24px;">
    <p style="margin:0 0 6px;font-family:${FONT};font-size:12px;font-weight:800;letter-spacing:.08em;color:${C.muted};">TAIWAN TECH FRANCE · ASSOCIATION LOI 1901 · RNA W061018695</p>
    <p style="margin:0 0 6px;font-family:${FONT};font-size:12px;line-height:1.6;color:${C.faint};">13 allée Bellevue, 06460 Saint-Vallier-de-Thiey, France · ${link(SITE, 'ttf-tech.github.io')}</p>
    <p style="margin:0;font-family:${FONT};font-size:11px;line-height:1.6;color:${C.faint};">Vous recevez cet e-mail une seule fois, suite à votre adhésion à Taiwan Tech France. · 您收到此信是因為您已加入本協會（僅寄送一次）。</p>
  </td></tr>

</table>
</td></tr>
</table>
</body>
</html>`;

  const text = [
    `Bonjour${first ? ` ${first}` : ''},`,
    '',
    `Toute l’équipe du Bureau de Taiwan Tech France (TTF) a le plaisir de vous souhaiter la bienvenue parmi nos membres officiels ! ${honor ? 'Le Bureau vous a nommé(e) membre d’honneur de l’association.' : 'Votre cotisation et votre formulaire d’inscription ont bien été validés.'}`,
    '',
    `親愛的${first ? ` ${first} ` : ''}您好：`,
    `臺法科技人才交流協會（Taiwan Tech France, TTF）理事會全體團隊誠摯歡迎您加入協會！${honor ? '理事會已授予您榮譽會員資格。' : '您的正式會員資格現已啟用。'}`,
    '',
    'Rejoignez le groupe WhatsApp des membres · 加入會員專屬 WhatsApp 群組 :',
    whatsappUrl,
    '(Lien privé réservé aux membres — merci de ne pas le partager · 會員專屬連結，請勿轉傳)',
    '',
    `LinkedIn : ${LINKS.linkedin}`,
    `Site officiel · 協會官網 : ${LINKS.association}`,
    `Statuts · 章程 : ${LINKS.statutsFr} / ${LINKS.statutsZh}`,
    '',
    `Une question ? Répondez à cet e-mail · 有任何問題請直接回覆此信 (${CONTACT}).`,
    '',
    'À très bientôt ! · 期待與您相見！',
    'L’équipe Taiwan Tech France (TTF) · 臺法科技人才交流協會 理事會敬上',
    '',
    '—',
    'Taiwan Tech France · Association loi 1901 · RNA W061018695',
    '13 allée Bellevue, 06460 Saint-Vallier-de-Thiey, France'
  ].join('\n');

  return { subject: SUBJECT, html, text };
}

module.exports = { SUBJECT, CONTACT, buildWelcomeEmail, greetingName, isInviteUrl };
