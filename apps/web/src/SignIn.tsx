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
  return <a className={variant === 'primary' ? 'button' : 'button button--secondary'} href={loginHref(target)} onClick={(event) => { if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return; event.preventDefault(); startLogin(target); }}>{label}</a>;
}

/** Shares the authentication notice between the initial gate and session expiry. */
export function useAuthNotice() {
  const [notice, setNotice] = useState<AuthNotice | null>(null);
  useEffect(() => {
    const returned = consumeAuthNoticeFromUrl();
    if (returned) setNotice(returned);
    return onUnauthenticated((next) => setNotice((current) =>
      current && noticeRank[current.kind] >= noticeRank[next.kind] ? current : next));
  }, []);
  return notice;
}

export function AccessLanding({ notice, checking }: { notice: AuthNotice | null; checking: boolean }) {
  const copyForNotice = noticeCopy[notice?.kind ?? 'required'];
  return <main className="access-landing" id="main-content">
    <div className="access-card">
      <div className="access-brand">
        <span className="brand-mark" aria-hidden="true">P</span>
        <span>{copy.brand.name}</span>
      </div>
      <div className="access-content">
        <h1>{checking ? copy.auth.checkingTitle : copyForNotice.title}</h1>
        {checking ? <p role="status">{copy.auth.checkingDetail}</p> : <>
          <p>{copyForNotice.detail}</p>
          <SignInButton returnPath={notice?.returnPath} label={copyForNotice.action} />
          <small>{copy.auth.signInHint}</small>
        </>}
      </div>
    </div>
    <div className="access-identity">
      <div className="access-mark" aria-hidden="true"><span>P</span></div>
      <strong>{copy.auth.workspaceTitle}</strong>
    </div>
  </main>;
}
