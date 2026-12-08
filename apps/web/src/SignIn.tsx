import { useEffect, useState } from 'react';
import { copy } from './copy';
import { consumeAuthNoticeFromUrl, currentReturnPath, loginHref, onUnauthenticated, startLogin, type AuthNotice, type AuthNoticeKind } from './auth';

const noticeCopy: Record<AuthNoticeKind, { title: string; detail: string; action: string }> = {
  required: { title: copy.auth.requiredTitle, detail: copy.auth.requiredDetail, action: copy.auth.signIn },
  expired: { title: copy.auth.expiredTitle, detail: copy.auth.expiredDetail, action: copy.auth.signInAgain },
  failed: { title: copy.auth.failedTitle, detail: copy.auth.failedDetail, action: copy.auth.signInAgain },
  cancelled: { title: copy.auth.cancelledTitle, detail: copy.auth.cancelledDetail, action: copy.auth.signIn },
};
// A login that came back broken outranks a plain 401 observed afterwards, so the
// banner keeps explaining the actual failure instead of flipping to a generic
// "please sign in".
const noticeRank: Record<AuthNoticeKind, number> = { required: 0, expired: 1, cancelled: 2, failed: 2 };

/**
 * Primary sign-in affordance. Rendered as a real anchor so that the browser's
 * own keyboard, focus and "open in new tab" behaviour applies, while the click
 * handler keeps the return path in sync with the page the user is actually on.
 */
export function SignInButton({ returnPath, label = copy.auth.signIn, variant = 'primary' }: { returnPath?: string; label?: string; variant?: 'primary' | 'secondary' }) {
  const target = returnPath ?? currentReturnPath();
  return <a className={variant === 'primary' ? 'button' : 'button button--secondary'} href={loginHref(target)} onClick={(event) => { event.preventDefault(); startLogin(target); }}>{label}</a>;
}

/**
 * Shell-level banner for authentication events that are not tied to one page: a
 * 401 on any route, a session that expired mid-session, and a failed or
 * cancelled login redirecting back into the app.
 */
export function AuthNoticeBanner() {
  const [notice, setNotice] = useState<AuthNotice | null>(() => consumeAuthNoticeFromUrl());
  const [dismissedKind, setDismissedKind] = useState<AuthNoticeKind | null>(null);
  useEffect(() => onUnauthenticated((next) => setNotice((current) => (current && noticeRank[current.kind] >= noticeRank[next.kind]) ? current : next)), []);
  if (!notice || dismissedKind === notice.kind) return null;
  const text = noticeCopy[notice.kind];
  return <div className="auth-banner" role="alert" aria-label={copy.auth.noticeLabel}>
    <span className="auth-banner-icon" aria-hidden="true">!</span>
    <div className="auth-banner-text"><strong>{text.title}</strong><span>{text.detail}</span></div>
    <SignInButton returnPath={notice.returnPath} label={text.action} />
    <button className="button button--secondary" type="button" onClick={() => setDismissedKind(notice.kind)}>{copy.auth.dismiss}</button>
  </div>;
}
