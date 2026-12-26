import React, { useEffect, useState } from 'react';
import { UserPlus } from 'lucide-react';
import { ChoiceMenu } from './ChoiceMenu.jsx';

export const roleLabels = { admin: 'Admin', 'super-admin': 'Super admin', manager: 'Manager', 'team-member': 'Team member' };

export function Accounts({ expired }) {
  const [users, setUsers] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [retry, setRetry] = useState(0);
  const [message, setMessage] = useState(null);
  const [saving, setSaving] = useState(false);
  const [role, setRole] = useState('admin');

  useEffect(() => {
    const controller = new AbortController();
    setLoadError('');
    fetch('/api/users', { signal: controller.signal })
      .then(async response => {
        if (response.status === 401) return expired();
        if (!response.ok) throw new Error('Could not load accounts.');
        setUsers((await response.json()).users);
      })
      .catch(error => { if (error.name !== 'AbortError') setLoadError('Could not load accounts.'); });
    return () => controller.abort();
  }, [expired, retry]);

  async function createAccount(event) {
    event.preventDefault();
    const form = event.currentTarget;
    setSaving(true);
    setMessage(null);
    try {
      const response = await fetch('/api/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.fromEntries(new FormData(form))),
      });
      if (response.status === 401) {
        expired();
        return;
      }
      const result = await response.json();
      if (!response.ok) {
        setMessage({ error: true, text: result.error });
        return;
      }
      setUsers(current => [...(current ?? []), result.user].sort((left, right) => left.email.localeCompare(right.email)));
      form.reset();
      setRole('admin');
      setMessage({ error: false, text: 'Account created for ' + result.user.email + '.' });
    } catch {
      setMessage({ error: true, text: 'Could not create the account. Try again.' });
    } finally {
      setSaving(false);
    }
  }

  return <>
    <div className="intro"><div><h1>Users &amp; permissions</h1><p>Manage access to the studio workspace.</p></div></div>
    <div className="main-grid accounts-grid">
      <section className="panel" aria-labelledby="accounts-title">
        <div className="panel-heading"><div><h2 id="accounts-title">Studio accounts</h2></div></div>
        {loadError ? <div role="alert"><p className="auth-error">{loadError}</p><button className="basic-button" onClick={() => setRetry(retry + 1)}>Try again</button></div> :
          users ? <ul className="account-list">{users.map(user => <li key={user.email}>
            <span><strong>{user.name}</strong><small>{user.email}</small></span><span className="account-role">{roleLabels[user.role]}</span>
          </li>)}</ul> : <p role="status">Loading accounts…</p>}
      </section>
      <section className="panel account-form" aria-labelledby="create-account-title">
        <div className="panel-heading"><div><h2 id="create-account-title">Create account</h2><p>The staff member can sign in with these credentials.</p></div><span className="section-icon"><UserPlus size={18} /></span></div>
        <form onSubmit={createAccount} autoComplete="off">
          <label>Full name<input name="name" maxLength={80} required /></label>
          <label>Email address<input name="email" type="email" maxLength={254} required /></label>
          <input type="hidden" name="role" value={role} />
          <ChoiceMenu label="Role" value={role} options={roleLabels} onChange={setRole} />
          <label>Initial password<input name="password" type="password" autoComplete="new-password" minLength={12} maxLength={256} required aria-describedby="account-password-hint" />
            <small id="account-password-hint">Use at least 12 characters.</small>
          </label>
          {message && <p className={message.error ? 'auth-error' : 'account-success'} role={message.error ? 'alert' : 'status'}>{message.text}</p>}
          <button className="auth-submit" type="submit" disabled={saving || !users}>{saving ? 'Creating account…' : 'Create account'}<UserPlus size={16} /></button>
        </form>
      </section>
    </div>
  </>;
}
