import { Lock, ShieldCheck } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { api } from '../api';

interface AuthScreenProps {
  initialized: boolean;
  onAuthenticated: () => void;
}

export function AuthScreen({ initialized, onAuthenticated }: AuthScreenProps) {
  const [passcode, setPasscode] = useState('');
  const [confirm, setConfirm] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    const trimmed = passcode.trim();
    if (!initialized) {
      if (trimmed.length < 6) {
        setError('口令至少需要 6 位字符');
        return;
      }
      if (trimmed !== confirm.trim()) {
        setError('两次输入的口令不一致');
        return;
      }
    }
    setLoading(true);
    try {
      if (initialized) {
        await api.authLogin(trimmed);
      } else {
        await api.authSetup(trimmed);
      }
      onAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : '验证失败');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-full flex items-center justify-center p-4 bg-[var(--bg-main)]">
      <div className="w-full max-w-sm rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-main)] p-7 shadow-sm">
        <div className="flex flex-col items-center text-center mb-6">
          <div className="w-11 h-11 rounded-2xl bg-[var(--text-primary)] text-[var(--bg-main)] flex items-center justify-center mb-3">
            {initialized ? <Lock className="w-5 h-5" /> : <ShieldCheck className="w-5 h-5" />}
          </div>
          <h1 className="text-xl font-semibold tracking-tight">PocketGPT</h1>
          <p className="text-sm text-[var(--text-secondary)] mt-1.5 leading-relaxed">
            {initialized
              ? '输入访问口令以继续'
              : '首次使用请设置访问口令，保护你的私有实例'}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div>
            <input
              type="password"
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              placeholder={initialized ? '输入访问口令' : '设置访问口令（至少 6 位）'}
              autoFocus
              autoComplete={initialized ? 'current-password' : 'new-password'}
              className="w-full rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 py-3 text-sm outline-none focus:border-[var(--text-primary)] transition-colors"
            />
          </div>

          {!initialized && (
            <div>
              <input
                type="password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                placeholder="再次确认口令"
                autoComplete="new-password"
                className="w-full rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 py-3 text-sm outline-none focus:border-[var(--text-primary)] transition-colors"
              />
            </div>
          )}

          {error && (
            <p className="text-xs text-red-500 px-1" role="alert">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={loading || !passcode.trim()}
            className="w-full rounded-2xl bg-[var(--text-primary)] text-[var(--bg-main)] py-3 text-sm font-medium hover:opacity-90 disabled:opacity-40 transition-opacity cursor-pointer"
          >
            {loading ? '正在验证...' : initialized ? '解锁进入' : '设置并进入'}
          </button>
        </form>

        <p className="mt-5 text-[11px] text-center text-[var(--text-muted)] leading-relaxed">
          自托管私密实例 · API Key 加密隔离保存于服务端私有目录
        </p>
      </div>
    </div>
  );
}
