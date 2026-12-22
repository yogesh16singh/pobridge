import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, Card, ErrorState, Input } from '../components/ui';
import { ApiError, api, setToken, type SessionUser } from '../lib/api';

export function LoginPage() {
  const navigate = useNavigate();
  const [email, setEmail] = useState('operator@northstar.demo');
  const [password, setPassword] = useState('demo-pass');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      const result = await api<{ token: string; user: SessionUser }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      setToken(result.token);
      navigate('/');
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'POBridge API is unavailable');
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-md items-center px-4">
      <Card title="Sign in to POBridge">
        <p className="mb-4 text-sm text-muted">
          Northstar Grocery operations console. Demo password for every seeded user is <span className="font-mono">demo-pass</span>.
        </p>
        <form className="space-y-3" onSubmit={onSubmit}>
          <label className="block text-sm">
            Email
            <Input className="mt-1" type="email" autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} required />
          </label>
          <label className="block text-sm">
            Password
            <Input
              className="mt-1"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
            />
          </label>
          {error ? <ErrorState message={error} /> : null}
          <Button type="submit" disabled={pending}>
            {pending ? 'Signing in…' : 'Sign in'}
          </Button>
        </form>
        <ul className="mt-4 space-y-1 text-xs text-muted">
          <li>operator@northstar.demo — operator</li>
          <li>approver@northstar.demo — approver</li>
          <li>admin@northstar.demo — admin</li>
          <li>operator@southwind.demo — a different brand, for isolation checks</li>
        </ul>
      </Card>
    </main>
  );
}
