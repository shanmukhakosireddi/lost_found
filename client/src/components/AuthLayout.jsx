export default function AuthLayout({ title, subtitle, children, footer }) {
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-6 py-12">
      <p className="text-xs uppercase tracking-[0.2em] text-neutral-500">Lost &amp; Found Detective</p>
      <h1 className="mt-3 font-serif text-4xl text-neutral-900">{title}</h1>
      {subtitle && <p className="mt-2 text-neutral-600">{subtitle}</p>}
      <div className="mt-8">{children}</div>
      <p className="mt-8 text-sm text-neutral-600">{footer}</p>
    </main>
  );
}