// "What's new" (Gap, 3 Dec 2026): one list of what changed, newest first, opened from the account menu. Not posted to News (that would flood it).
// Written for students in plain words. When a release changes something a member would notice, add an entry at the TOP with the release tag.
const WN_SIGN = 'Written by AI, approved by Aj Gap.';
const WHATS_NEW = [
  { v: 'v1.1.0', date: '4 Dec 2026', items: [
    'New Schedule tab: meetings and events you are invited to, all in one place. Tap “Add to my calendar” to put one in Google Calendar, Outlook or any other calendar (you choose once; nothing is linked to this site).',
    'Chats now notify you about new messages, one notification per chat until you open it. In any chat, tap the bell at the top to mute it for an hour, a day, a week, a time you choose, or until you turn it back on. Mentions of you still come through.',
    'The anatomical heart emoji is in the emoji picker.'] },
  { v: 'v1.0.0', date: '4 Dec 2026', items: [
    'Version 1.0: the portal is open to the whole lab.',
    'Notification bubbles now sit on the tab icons instead of over the words, and the News bubble clears once you mark a post as read.',
    'You get a notification on your phone when a News post mentions you.',
    'Lab leads can see their team’s task progress, and Aj Gap can preview exactly what a lead sees.'] },
  { v: 'v0.5.1', date: '4 Dec 2026', items: ['A “What’s new” list in the account menu shows what changed in each version. A red dot tells you when there is something new.'] },
  { v: 'v0.5.0', date: '4 Dec 2026', items: [
    'News posts can now mention people with @ and channels with #. Tap a name to see their profile, tap a channel to jump to it. If a post names you, you get a notification.',
    'The version number now shows at the bottom of the page and in the account menu.',
    'Fixed: the lab head’s “seen by” list sometimes missed people who had read a long post.',
    'The Welcome file now explains Settings.'] },
  { v: 'v0.4.1', date: '3 Dec 2026', items: ['The practice task in your checklist now asks you to attach a file and describe it, the way real tasks work.'] },
  { v: 'v0.4.0', date: '3 Dec 2026', items: ['A getting-started checklist at the top of My tasks, and a Welcome file in Files. “How this works” in the account menu brings the checklist back.'] },
  { v: 'v0.3.0', date: '3 Dec 2026', items: ['A design pass: clearer errors, better dark mode, the bell list, and Files on phones.'] },
  { v: 'v0.2.0', date: '3 Dec 2026', items: ['Notifications: the bell, and notifications on your phone. A better editor for filling and signing PDFs.'] },
  { v: 'v0.1.0', date: '3 Dec 2026', items: ['The first numbered version of the portal.'] },
];
const wnLatest = () => WHATS_NEW[0].v;
// the red dot: shown when the newest entry has not been opened on this device; a brand-new device starts with no dot
function wnUnseen() {
  try { const s = localStorage.getItem('wnSeen'); if (s === null) { localStorage.setItem('wnSeen', wnLatest()); return false; } return s !== wnLatest(); } catch { return false; }
}
function wnShow() {
  try { localStorage.setItem('wnSeen', wnLatest()); } catch {}
  document.querySelectorAll('.new-dot').forEach(d => d.remove());
  dialog(`<h2>What’s new</h2>${WHATS_NEW.map(r => `<h3 style="margin:14px 0 4px">${esc(r.v)} <span class="dim" style="font-weight:400">· ${esc(r.date)}</span></h3><ul style="margin:0 0 0 18px;padding:0">${r.items.map(i => `<li>${esc(i)}</li>`).join('')}</ul>`).join('')}<p class="dim" style="margin-top:14px">${WN_SIGN}</p>`);
}
