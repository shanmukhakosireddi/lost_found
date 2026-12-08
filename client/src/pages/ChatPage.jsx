import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useParams } from 'react-router';
import { apiRequest } from '../api.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { useApiData } from '../hooks/useApiData.js';
import { useClaimSocket } from '../hooks/useClaimSocket.js';
import { categoryLabel, formatWhen } from '../lib/reportText.js';

const MAX_MESSAGE = 1000;
const POLL_MS = 5000;

export default function ChatPage() {
  const { id } = useParams();
  return <Chat key={id} id={id} />;
}

const addUnique = (list, message) => (list.some((m) => m.id === message.id) ? list : [...list, message]);

function Chat({ id }) {
  const { user, token } = useAuth();
  const { data, error, loading, reload } = useApiData(`/api/claims/${id}/chat`);
  const categories = useApiData('/api/reports/categories');
  const [extra, setExtra] = useState({ older: [], newer: [], hasMore: null, status: null, handover: null });
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const [confirming, setConfirming] = useState(false);
  const bottom = useRef(null);
  const chat = data?.chat;

  // Live events fold into local state on top of what the page loaded.
  const socketState = useClaimSocket(chat?.status === 'verified' ? id : null, token, {
    onMessage: (message) => {
      setExtra((e) => ({ ...e, newer: addUnique(e.newer, message) }));
      apiRequest(`/api/claims/${id}/read`, { method: 'POST', token }).catch(() => {});
    },
    onHandover: (event) => {
      if (event.recovered) setExtra((e) => ({ ...e, status: 'recovered' }));
      else if (event.closed) setExtra((e) => ({ ...e, status: 'closed' }));
      else setExtra((e) => ({ ...e, handover: { ...(e.handover ?? chat.handover), theirs: true } }));
    },
  });

  // Without a live socket (or when it drops) the page asks for news every few seconds while it is open.
  const verified = chat?.status === 'verified';
  useEffect(() => {
    if (!verified || socketState !== 'offline') return undefined;
    const timer = setInterval(async () => {
      if (document.hidden) return;
      try {
        const fresh = (await apiRequest(`/api/claims/${id}/chat`, { token })).chat;
        setExtra((e) => {
          const known = new Set([...e.older, ...e.newer].map((m) => m.id));
          const added = fresh.messages.filter((m) => !known.has(m.id));
          // This request also marks the conversation as read on the server.
          return { ...e, newer: [...e.newer, ...added], status: fresh.status, handover: fresh.handover };
        });
      } catch {
        // try again at the next tick
      }
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [verified, socketState, id, token]);

  const messages = chat ? [...extra.older, ...chat.messages.filter((m) => !extra.older.some((o) => o.id === m.id)), ...extra.newer.filter((m) => !chat.messages.some((c) => c.id === m.id))] : [];
  const status = extra.status ?? chat?.status;
  const handover = extra.handover ?? chat?.handover;
  const hasMore = extra.hasMore ?? chat?.hasMore;
  const lastId = messages.at(-1)?.id;

  useEffect(() => {
    bottom.current?.scrollIntoView?.({ block: 'end' });
  }, [lastId]);

  if (user.role === 'admin') return <Navigate to="/" replace />;

  async function send(event) {
    event.preventDefault();
    const body = text.trim();
    if (!body) return;
    setActionError('');
    setBusy(true);
    try {
      const result = await apiRequest(`/api/claims/${id}/messages`, { method: 'POST', body: { text: body }, token });
      setExtra((e) => ({ ...e, newer: addUnique(e.newer, result.message) }));
      setText('');
    } catch (err) {
      setActionError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function loadEarlier() {
    setActionError('');
    try {
      const result = await apiRequest(`/api/claims/${id}/messages?before=${messages[0].id}&limit=50`, { token });
      setExtra((e) => ({ ...e, older: [...result.messages, ...e.older], hasMore: result.hasMore }));
    } catch (err) {
      setActionError(err.message);
    }
  }

  async function confirmHandover() {
    setActionError('');
    setBusy(true);
    try {
      const result = await apiRequest(`/api/claims/${id}/handover`, { method: 'POST', token });
      setExtra((e) => ({ ...e, handover: result.handover, status: result.status }));
      setConfirming(false);
    } catch (err) {
      setActionError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const canSend = status === 'verified';
  return (
    <main className="mx-auto max-w-2xl px-6 py-12">
      <Link to={chat?.role === 'finder' ? '/reports' : `/claims/${id}`} className="text-sm text-neutral-600 underline">
        ← Back
      </Link>

      {loading && <p role="status" className="mt-6 text-neutral-500">Loading chat…</p>}
      {error && (
        <div role="alert" className="mt-6">
          <p className="text-neutral-800">{error.status === 404 ? 'This chat is not available.' : error.message}</p>
          {error.status !== 404 && (
            <button type="button" onClick={reload} className="mt-3 rounded-full border border-neutral-900 px-5 py-2 text-sm">
              Try again
            </button>
          )}
        </div>
      )}

      {chat && (
        <>
          <p className="mt-6 text-xs uppercase tracking-[0.2em] text-neutral-500">
            Chat with {chat.otherName} · {status === 'recovered' ? 'Item recovered' : status === 'closed' ? 'Closed' : 'Arranging the handover'}
          </p>
          <h1 className="mt-2 font-serif text-4xl text-neutral-900">{chat.item ? categoryLabel(categories.data?.categories, chat.item.category) : 'Chat'}</h1>
          {chat.item && <p className="mt-1 text-sm text-neutral-600">{chat.item.description || 'No description'}</p>}

          {canSend && (
            <p className="mt-4 rounded-lg bg-amber-50 px-3.5 py-2.5 text-sm text-amber-900">
              Meet in a public part of the venue, such as the lost-and-found desk. Do not share your home address or other personal details.
            </p>
          )}
          {status === 'recovered' && (
            <p role="status" className="mt-4 rounded-lg bg-emerald-50 px-3.5 py-2.5 text-sm text-emerald-900">
              Both of you confirmed the handover. The item is recovered. This conversation is read-only and will be deleted after a while.
            </p>
          )}
          {status === 'closed' && (
            <p role="status" className="mt-4 rounded-lg bg-neutral-100 px-3.5 py-2.5 text-sm text-neutral-800">
              An administrator closed this handover. The conversation is read-only.
            </p>
          )}

          {canSend && socketState === 'offline' && (
            <p role="status" className="mt-4 text-xs text-neutral-500">Replies appear within a few seconds. You can keep sending messages.</p>
          )}

          <section aria-label="Messages" className="mt-6">
            {hasMore && (
              <button type="button" onClick={loadEarlier} className="mb-4 text-sm underline">
                Load earlier messages
              </button>
            )}
            {messages.length === 0 && <p className="rounded-lg border border-neutral-200 p-6 text-neutral-700">No messages yet. Say hello and agree where to meet.</p>}
            <ol aria-live="polite" className="space-y-3">
              {messages.map((m) => {
                const mine = m.from === chat.role;
                return (
                  <li key={m.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                    <div className={`max-w-[85%] whitespace-pre-wrap break-words rounded-2xl px-4 py-2 text-sm ${mine ? 'bg-neutral-900 text-white' : 'bg-neutral-100 text-neutral-900'}`}>
                      <p>{m.text}</p>
                      <p className={`mt-1 text-xs ${mine ? 'text-neutral-300' : 'text-neutral-500'}`}>
                        {mine ? 'You' : chat.otherName} · {formatWhen(m.createdAt)}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ol>
            <div ref={bottom} />
          </section>

          {actionError && (
            <p role="alert" className="mt-4 rounded-lg bg-red-50 px-3.5 py-2.5 text-sm text-red-800">
              {actionError}
            </p>
          )}

          {canSend && (
            <form onSubmit={send} className="mt-6 space-y-2">
              <label htmlFor="message" className="block text-sm text-neutral-800">
                Your message
              </label>
              <textarea
                id="message"
                value={text}
                maxLength={MAX_MESSAGE}
                rows={2}
                onChange={(e) => setText(e.target.value)}
                className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-neutral-900"
              />
              <button type="submit" disabled={busy || !text.trim()} className="rounded-full bg-neutral-900 px-6 py-2.5 text-sm text-white disabled:opacity-60">
                {busy ? 'Sending…' : 'Send'}
              </button>
            </form>
          )}

          {(canSend || status === 'recovered') && (
            <section aria-label="Handover" className="mt-10 border-t border-neutral-200 pt-6">
              <h2 className="text-xs uppercase tracking-[0.2em] text-neutral-500">Handover</h2>
              <ul className="mt-3 space-y-1 text-sm text-neutral-800">
                <li>
                  {chat.role === 'finder' ? 'You confirmed you handed it over' : 'You confirmed you received it'}: {handover.mine ? 'yes' : 'not yet'}
                </li>
                <li>
                  {chat.otherName} confirmed {chat.role === 'finder' ? 'they received it' : 'they handed it over'}: {handover.theirs ? 'yes' : 'not yet'}
                </li>
              </ul>
              {canSend && !handover.mine && (
                <div className="mt-4 text-sm">
                  {!confirming ? (
                    <button type="button" onClick={() => setConfirming(true)} className="rounded-full border border-neutral-900 px-5 py-2">
                      {chat.role === 'finder' ? 'I handed the item over' : 'I received my item'}
                    </button>
                  ) : (
                    <span className="flex flex-wrap items-center gap-3">
                      {chat.role === 'finder' ? 'Confirm that the owner now has the item?' : 'Confirm that you now have your item?'}
                      <button type="button" onClick={confirmHandover} disabled={busy} className="rounded-full bg-neutral-900 px-5 py-2 text-white disabled:opacity-60">
                        Yes, confirm
                      </button>
                      <button type="button" onClick={() => setConfirming(false)} className="underline">
                        Not yet
                      </button>
                    </span>
                  )}
                </div>
              )}
              {canSend && handover.mine && <p className="mt-4 text-sm text-neutral-600">Waiting for {chat.otherName} to confirm.</p>}
            </section>
          )}
        </>
      )}
    </main>
  );
}
