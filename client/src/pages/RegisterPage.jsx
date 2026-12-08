import { useState } from 'react';
import { Link, Navigate } from 'react-router';
import { useAuth } from '../auth/AuthContext.jsx';
import { fieldErrorsFromApi, validateRegister } from '../auth/validation.js';
import AuthLayout from '../components/AuthLayout.jsx';
import Field from '../components/Field.jsx';

export default function RegisterPage() {
  const { register, status } = useAuth();
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  if (status === 'authenticated') return <Navigate to="/" replace />;

  const update = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  async function handleSubmit(e) {
    e.preventDefault();
    setFormError('');
    const errors = validateRegister(form);
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;

    setSubmitting(true);
    try {
      await register(form.name.trim(), form.email.trim(), form.password);
    } catch (err) {
      const serverFields = fieldErrorsFromApi(err.details);
      if (err.status === 409) setFieldErrors({ email: err.message });
      else if (Object.keys(serverFields).length > 0) setFieldErrors(serverFields);
      else setFormError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthLayout
      title="Create your account"
      subtitle="One account lets you report lost items and return found ones."
      footer={
        <>
          Already registered?{' '}
          <Link to="/login" className="font-medium text-neutral-900 underline">
            Sign in
          </Link>
        </>
      }
    >
      <form onSubmit={handleSubmit} noValidate className="space-y-5">
        {formError && (
          <p role="alert" className="rounded-lg bg-red-50 px-3.5 py-2.5 text-sm text-red-800">
            {formError}
          </p>
        )}
        <Field label="Name" autoComplete="name" value={form.name} onChange={update('name')} error={fieldErrors.name} />
        <Field label="Email" type="email" autoComplete="email" value={form.email} onChange={update('email')} error={fieldErrors.email} />
        <Field
          label="Password"
          type="password"
          autoComplete="new-password"
          value={form.password}
          onChange={update('password')}
          error={fieldErrors.password}
        />
        <p className="-mt-2 text-sm text-neutral-500">At least 8 characters.</p>
        <button
          type="submit"
          disabled={submitting}
          className="w-full rounded-full bg-neutral-900 px-5 py-3 text-white disabled:opacity-60"
        >
          {submitting ? 'Creating account…' : 'Create account'}
        </button>
      </form>
    </AuthLayout>
  );
}