import { useId } from 'react';

const CONTROL_CLASS =
  'mt-1.5 w-full rounded-lg border border-neutral-300 bg-white px-3.5 py-2.5 text-neutral-900 outline-none focus:border-neutral-900 aria-[invalid=true]:border-red-600';

// A labelled form control with an error message. `as` can be "input" (default), "select" or "textarea".
export default function Field({ label, error, hint, as: Control = 'input', children, ...controlProps }) {
  const id = useId();
  const errorId = `${id}-error`;
  const hintId = `${id}-hint`;
  const describedBy = [error && errorId, hint && hintId].filter(Boolean).join(' ') || undefined;
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-neutral-800">
        {label}
      </label>
      <Control
        id={id}
        aria-invalid={error ? 'true' : undefined}
        aria-describedby={describedBy}
        className={CONTROL_CLASS}
        {...controlProps}
      >
        {children}
      </Control>
      {hint && (
        <p id={hintId} className="mt-1.5 text-sm text-neutral-500">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="mt-1.5 text-sm text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}