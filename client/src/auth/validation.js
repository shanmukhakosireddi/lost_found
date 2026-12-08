// Quick feedback only. The server re-validates everything and is the authority.
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function checkEmail(email) {
  if (!email.trim()) return 'Email is required';
  if (!EMAIL_PATTERN.test(email.trim())) return 'Enter a valid email address';
  return null;
}

export function validateLogin({ email, password }) {
  const errors = {};
  const emailError = checkEmail(email);
  if (emailError) errors.email = emailError;
  if (!password) errors.password = 'Password is required';
  return errors;
}

export function validateRegister({ name, email, password }) {
  const errors = {};
  if (!name.trim()) errors.name = 'Name is required';
  else if (name.trim().length > 100) errors.name = 'Name must be 100 characters or fewer';
  const emailError = checkEmail(email);
  if (emailError) errors.email = emailError;
  if (password.length < 8) errors.password = 'Password must be at least 8 characters';
  else if (new TextEncoder().encode(password).length > 72) errors.password = 'Password must be at most 72 bytes';
  return errors;
}

// Turns the server's [{ path, message }] validation details into { field: message }.
export function fieldErrorsFromApi(details) {
  const errors = {};
  for (const { path, message } of details || []) {
    if (path && !errors[path]) errors[path] = message;
  }
  return errors;
}