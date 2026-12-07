import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { CheckCircle2, AlertCircle, UserPlus } from 'lucide-react';
import { apiFetch } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';

export default function InvitePage() {
  const { token } = useParams();
  const { user, loading: authLoading } = useAuth();
  const navigate = useNavigate();

  const [invite, setInvite] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [accepting, setAccepting] = useState(false);

  useEffect(() => {
    setLoading(true);
    apiFetch(`/api/invites/${token}`)
      .then((res) => {
        setInvite(res.invite);
        setError(null);
      })
      .catch((err) => setError(err.message || 'Invalid invite link'))
      .finally(() => setLoading(false));
  }, [token]);

  const handleAccept = async () => {
    setAccepting(true);
    setError(null);
    try {
      const res = await apiFetch(`/api/invites/${token}/accept`, { method: 'POST' });
      navigate(`/workspaces?selected=${res.workspaceId}`, { replace: true });
    } catch (err) {
      setError(err.message || 'Failed to accept invite');
    } finally {
      setAccepting(false);
    }
  };

  if (loading || authLoading) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-200 flex items-center justify-center">
        Loading invite details...
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4">
      <div className="max-w-md w-full rounded-2xl border border-slate-800 bg-slate-900 p-6 shadow-2xl space-y-5">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-indigo-600/20 border border-indigo-500/40 flex items-center justify-center text-indigo-400">
            <UserPlus className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-lg font-bold">Workspace Invite</h1>
            <p className="text-xs text-slate-400">Join a shared collaborative workspace</p>
          </div>
        </div>

        {error && (
          <div className="flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-300">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {invite && (
          <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-4 space-y-2 text-sm">
            <div className="flex justify-between">
              <span className="text-slate-400">Workspace</span>
              <span className="font-semibold text-slate-100">{invite.workspaceName}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Role</span>
              <span className="rounded bg-indigo-500/20 px-2 py-0.5 text-xs font-semibold text-indigo-300">
                {invite.role}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Expires</span>
              <span className="text-xs text-slate-300">
                {new Date(invite.expiresAt).toLocaleString()}
              </span>
            </div>
          </div>
        )}

        {invite && !invite.isValid ? (
          <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-300">
            {invite.reason}
          </div>
        ) : invite ? (
          user ? (
            <button
              type="button"
              disabled={accepting}
              onClick={handleAccept}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 py-2.5 text-sm font-semibold text-white transition"
            >
              <CheckCircle2 className="w-4 h-4" />
              {accepting ? 'Joining...' : `Join as ${user.name}`}
            </button>
          ) : (
            <Link
              to={`/auth?redirect=${encodeURIComponent(`/invite/${token}`)}`}
              className="block w-full text-center rounded-xl bg-indigo-600 hover:bg-indigo-500 py-2.5 text-sm font-semibold text-white transition"
            >
              Log in or Sign up to Accept
            </Link>
          )
        ) : null}

        <div className="text-center">
          <Link to="/workspaces" className="text-xs text-slate-400 hover:text-slate-200">
            Back to Workspaces
          </Link>
        </div>
      </div>
    </div>
  );
}
