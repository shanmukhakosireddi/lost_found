import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse, mockFetch, renderApp, sampleUser } from '../test-utils.jsx';

beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

describe('route protection', () => {
  it('redirects an anonymous visitor from / to the login page', async () => {
    const fetchMock = mockFetch(() => {
      throw new Error('should not call the API');
    });
    renderApp('/');
    expect(await screen.findByRole('heading', { name: /welcome back/i })).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('restores a session from a saved token', async () => {
    localStorage.setItem('lf_token', 'saved-token');
    const fetchMock = mockFetch(() => jsonResponse(200, { user: sampleUser }));
    renderApp('/');
    expect(await screen.findByRole('heading', { name: /hello, asha/i })).toBeInTheDocument();
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer saved-token');
  });

  it('clears an expired saved token and sends the user to login', async () => {
    localStorage.setItem('lf_token', 'expired');
    mockFetch(() => jsonResponse(401, { error: 'Invalid or expired token' }));
    renderApp('/');
    expect(await screen.findByRole('heading', { name: /welcome back/i })).toBeInTheDocument();
    expect(localStorage.getItem('lf_token')).toBeNull();
  });

  it('offers a retry when the server cannot be reached, then recovers', async () => {
    localStorage.setItem('lf_token', 'saved-token');
    let up = false;
    mockFetch(() => {
      if (!up) throw new TypeError('network down');
      return jsonResponse(200, { user: sampleUser });
    });
    renderApp('/');
    expect(await screen.findByText(/could not reach the server/i)).toBeInTheDocument();
    expect(localStorage.getItem('lf_token')).toBe('saved-token');
    up = true;
    await userEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(await screen.findByRole('heading', { name: /hello, asha/i })).toBeInTheDocument();
  });
});

describe('login page', () => {
  it('signs in, stores the token, and shows the home page', async () => {
    const fetchMock = mockFetch(() => jsonResponse(200, { token: 'new-token', user: sampleUser }));
    renderApp('/login');
    await userEvent.type(screen.getByLabelText('Email'), ' asha@example.com ');
    await userEvent.type(screen.getByLabelText('Password'), 'correct-horse');
    await userEvent.click(screen.getByRole('button', { name: /sign in/i }));

    expect(await screen.findByRole('heading', { name: /hello, asha/i })).toBeInTheDocument();
    expect(localStorage.getItem('lf_token')).toBe('new-token');
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/api\/auth\/login$/);
    expect(JSON.parse(options.body)).toEqual({ email: 'asha@example.com', password: 'correct-horse' });
  });

  it('validates empty fields without calling the API', async () => {
    const fetchMock = mockFetch(() => jsonResponse(200, {}));
    renderApp('/login');
    await userEvent.click(screen.getByRole('button', { name: /sign in/i }));
    expect(screen.getByText('Email is required')).toBeInTheDocument();
    expect(screen.getByText('Password is required')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('shows the server error for wrong credentials and stays signed out', async () => {
    mockFetch(() => jsonResponse(401, { error: 'Invalid email or password' }));
    renderApp('/login');
    await userEvent.type(screen.getByLabelText('Email'), 'asha@example.com');
    await userEvent.type(screen.getByLabelText('Password'), 'wrong');
    await userEvent.click(screen.getByRole('button', { name: /sign in/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid email or password');
    expect(localStorage.getItem('lf_token')).toBeNull();
    expect(screen.getByRole('button', { name: /sign in/i })).toBeEnabled();
  });

  it('shows a clear message when the network is down', async () => {
    mockFetch(() => {
      throw new TypeError('Failed to fetch');
    });
    renderApp('/login');
    await userEvent.type(screen.getByLabelText('Email'), 'asha@example.com');
    await userEvent.type(screen.getByLabelText('Password'), 'whatever1');
    await userEvent.click(screen.getByRole('button', { name: /sign in/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/cannot reach the server/i);
  });

  it('disables the button while the request is in flight', async () => {
    let resolve;
    mockFetch(() => new Promise((r) => { resolve = r; }));
    renderApp('/login');
    await userEvent.type(screen.getByLabelText('Email'), 'asha@example.com');
    await userEvent.type(screen.getByLabelText('Password'), 'correct-horse');
    await userEvent.click(screen.getByRole('button', { name: /sign in/i }));
    expect(await screen.findByRole('button', { name: /signing in/i })).toBeDisabled();
    resolve(jsonResponse(401, { error: 'Invalid email or password' }));
    await waitFor(() => expect(screen.getByRole('button', { name: /sign in/i })).toBeEnabled());
  });

  it('links to the register page', async () => {
    mockFetch(() => jsonResponse(200, {}));
    renderApp('/login');
    await userEvent.click(screen.getByRole('link', { name: /create an account/i }));
    expect(await screen.findByRole('heading', { name: /create your account/i })).toBeInTheDocument();
  });
});

describe('register page', () => {
  async function fill({ name = 'Asha', email = 'asha@example.com', password = 'correct-horse' } = {}) {
    if (name) await userEvent.type(screen.getByLabelText('Name'), name);
    if (email) await userEvent.type(screen.getByLabelText('Email'), email);
    if (password) await userEvent.type(screen.getByLabelText('Password'), password);
    await userEvent.click(screen.getByRole('button', { name: /create account/i }));
  }

  it('creates an account and signs the user in', async () => {
    const fetchMock = mockFetch(() => jsonResponse(201, { token: 'reg-token', user: sampleUser }));
    renderApp('/register');
    await fill();
    expect(await screen.findByRole('heading', { name: /hello, asha/i })).toBeInTheDocument();
    expect(localStorage.getItem('lf_token')).toBe('reg-token');
    expect(fetchMock.mock.calls[0][0]).toMatch(/\/api\/auth\/register$/);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      name: 'Asha',
      email: 'asha@example.com',
      password: 'correct-horse',
    });
  });

  it('validates fields locally without calling the API', async () => {
    const fetchMock = mockFetch(() => jsonResponse(200, {}));
    renderApp('/register');
    await fill({ name: '', email: 'not-an-email', password: 'short' });
    expect(screen.getByText('Name is required')).toBeInTheDocument();
    expect(screen.getByText('Enter a valid email address')).toBeInTheDocument();
    expect(screen.getByText('Password must be at least 8 characters')).toBeInTheDocument();
    expect(screen.getByLabelText('Email')).toHaveAttribute('aria-invalid', 'true');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects a password over 72 bytes locally', async () => {
    const fetchMock = mockFetch(() => jsonResponse(200, {}));
    renderApp('/register');
    await fill({ password: 'a'.repeat(73) });
    expect(screen.getByText('Password must be at most 72 bytes')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('shows a duplicate-email error on the email field', async () => {
    mockFetch(() => jsonResponse(409, { error: 'Email is already registered' }));
    renderApp('/register');
    await fill();
    expect(await screen.findByText('Email is already registered')).toBeInTheDocument();
    expect(screen.getByLabelText('Email')).toHaveAttribute('aria-invalid', 'true');
    expect(localStorage.getItem('lf_token')).toBeNull();
  });

  it('maps server validation details onto fields', async () => {
    mockFetch(() =>
      jsonResponse(400, { error: 'Validation failed', details: [{ path: 'email', message: 'Invalid email address' }] }),
    );
    renderApp('/register');
    await fill();
    expect(await screen.findByText('Invalid email address')).toBeInTheDocument();
  });

  it('shows a generic error for unexpected server failures', async () => {
    mockFetch(() => jsonResponse(500, { error: 'Internal server error' }));
    renderApp('/register');
    await fill();
    expect(await screen.findByRole('alert')).toHaveTextContent('Internal server error');
  });
});

describe('signing out', () => {
  it('clears the token and returns to login', async () => {
    localStorage.setItem('lf_token', 'saved-token');
    mockFetch(() => jsonResponse(200, { user: sampleUser }));
    renderApp('/');
    await userEvent.click(await screen.findByRole('button', { name: /sign out/i }));
    expect(await screen.findByRole('heading', { name: /welcome back/i })).toBeInTheDocument();
    expect(localStorage.getItem('lf_token')).toBeNull();
  });

  it('keeps an authenticated user away from the login and register pages', async () => {
    localStorage.setItem('lf_token', 'saved-token');
    mockFetch(() => jsonResponse(200, { user: sampleUser }));
    renderApp('/login');
    expect(await screen.findByRole('heading', { name: /hello, asha/i })).toBeInTheDocument();
  });
});