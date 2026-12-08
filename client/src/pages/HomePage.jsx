import { useAuth } from '../auth/AuthContext.jsx';

// Placeholder landing page for signed-in users. Reporting features arrive in later phases.
export default function HomePage() {
  const { user, logout } = useAuth();
  return (
    <main className="mx-auto max-w-2xl px-6 py-16">
      <p className="text-xs uppercase tracking-[0.2em] text-neutral-500">Lost &amp; Found Detective</p>
      <h1 className="mt-3 font-serif text-4xl text-neutral-900">Hello, {user.name}</h1>
      <p className="mt-2 text-neutral-600">
        Signed in as {user.email} ({user.role}). Reporting lost and found items is coming soon.
      </p>
      <button type="button" onClick={logout} className="mt-8 rounded-full border border-neutral-900 px-5 py-2 text-sm">
        Sign out
      </button>
    </main>
  );
}