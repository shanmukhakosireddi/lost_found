import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse, renderApp, routeFetch, sampleCategories, sampleReport, sampleUser, sampleVenue } from '../test-utils.jsx';

vi.mock('../lib/resizeImage.js', () => ({
  prepareImage: vi.fn(async () => new File(['small'], 'photo.jpg', { type: 'image/jpeg' })),
}));
const { prepareImage } = await import('../lib/resizeImage.js');

const adminUser = { ...sampleUser, role: 'admin' };
const foundReport = { ...sampleReport, id: 'r2', kind: 'found', category: 'keys', privateDetails: 'Blue keyring with a bottle opener' };

const base = {
  'GET /api/auth/me': jsonResponse(200, { user: sampleUser }),
  'GET /api/venues/v1': jsonResponse(200, { venue: sampleVenue }),
  'GET /api/reports/categories': jsonResponse(200, { categories: sampleCategories }),
  'GET /api/reports/r2/claims': jsonResponse(200, { claims: [] }), // shown on found reports
};

beforeEach(() => {
  localStorage.setItem('lf_token', 'saved-token');
  prepareImage.mockClear();
});
afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

const bodyOf = (fetchMock, method, suffix) => fetchMock.mock.calls.find(([url, o]) => o?.method === method && url.endsWith(suffix))?.[1].body;

describe('new report page', () => {
  it('shows the form with categories and the venue areas', async () => {
    routeFetch(base);
    renderApp('/reports/new');
    expect(await screen.findByRole('heading', { name: /report a lost item/i })).toBeInTheDocument();
    const category = await screen.findByLabelText('Category');
    expect(within(category).getByRole('option', { name: 'Keys' })).toBeInTheDocument();
    const area = screen.getByLabelText('Area');
    expect(within(area).getByRole('option', { name: 'Library' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Private details')).not.toBeInTheDocument();
  });

  it('switches to a found report, which asks for private details', async () => {
    routeFetch(base);
    renderApp('/reports/new');
    await userEvent.click(await screen.findByRole('button', { name: /i found something/i }));
    expect(screen.getByRole('heading', { name: /report a found item/i })).toBeInTheDocument();
    expect(await screen.findByLabelText('Private details')).toBeInTheDocument();
    expect(screen.getByText(/never shown to the person claiming/i)).toBeInTheDocument();
  });

  it('opens as a found report from the home shortcut', async () => {
    routeFetch(base);
    renderApp('/reports/new?kind=found');
    expect(await screen.findByRole('heading', { name: /report a found item/i })).toBeInTheDocument();
  });

  it('validates locally without calling the API', async () => {
    const fetchMock = routeFetch(base);
    renderApp('/reports/new');
    await userEvent.click(await screen.findByRole('button', { name: /submit report/i }));
    expect(screen.getByText('Choose a category')).toBeInTheDocument();
    expect(screen.getByText('Add a photo, a description or a location')).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([, o]) => o?.method === 'POST')).toBe(false);
  });

  it('rejects a date in the future', async () => {
    const fetchMock = routeFetch(base);
    renderApp('/reports/new');
    await userEvent.selectOptions(await screen.findByLabelText('Category'), 'phone');
    await userEvent.type(screen.getByLabelText('Description'), 'A phone');
    fireEvent.change(screen.getByLabelText('When did you lose it?'), { target: { value: '2999-01-01T10:00' } });
    await userEvent.click(screen.getByRole('button', { name: /submit report/i }));
    expect(screen.getByText('The date cannot be in the future')).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([, o]) => o?.method === 'POST')).toBe(false);
  });

  it('files a lost report and shows it', async () => {
    const fetchMock = routeFetch({
      ...base,
      'POST /api/reports': jsonResponse(201, { report: sampleReport }),
      'GET /api/reports/r1': jsonResponse(200, { report: sampleReport }),
    });
    renderApp('/reports/new');
    await userEvent.selectOptions(await screen.findByLabelText('Category'), 'phone');
    await userEvent.type(screen.getByLabelText('Description'), 'Black phone with a cracked corner');
    await userEvent.selectOptions(screen.getByLabelText('Area'), 'a1');
    await userEvent.selectOptions(screen.getByLabelText('Floor or zone'), 'z1');
    await userEvent.type(screen.getByLabelText('Landmark or note'), 'by the window');
    await userEvent.click(screen.getByRole('button', { name: /submit report/i }));

    expect(await screen.findByText('Your report has been filed.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Phone' })).toBeInTheDocument();

    const form = bodyOf(fetchMock, 'POST', '/api/reports');
    expect(form).toBeInstanceOf(FormData);
    expect(Object.fromEntries(form)).toMatchObject({
      kind: 'lost', category: 'phone', description: 'Black phone with a cracked corner', areaId: 'a1', zoneId: 'z1', landmark: 'by the window',
    });
    expect(new Date(form.get('occurredAt')).toString()).not.toBe('Invalid Date');
    expect(form.has('images')).toBe(false);
    expect(form.has('privateDetails')).toBe(false);
    const post = fetchMock.mock.calls.find(([, o]) => o?.method === 'POST');
    expect(post[1].headers.Authorization).toBe('Bearer saved-token');
    expect(post[1].headers['Content-Type']).toBeUndefined(); // the browser sets the multipart boundary
  });

  it('files a found report with a photo and private details', async () => {
    const fetchMock = routeFetch({
      ...base,
      'POST /api/reports': jsonResponse(201, { report: foundReport }),
      'GET /api/reports/r2': jsonResponse(200, { report: foundReport }),
    });
    renderApp('/reports/new?kind=found');
    await userEvent.selectOptions(await screen.findByLabelText('Category'), 'keys');
    await userEvent.upload(screen.getByLabelText('Photo file'), new File(['raw'], 'IMG_0001.heic', { type: 'image/heic' }));
    expect(await screen.findByAltText('Photo 1')).toBeInTheDocument();
    expect(prepareImage).toHaveBeenCalledTimes(1);
    await userEvent.type(screen.getByLabelText('Private details'), 'Blue keyring with a bottle opener');
    await userEvent.click(screen.getByRole('button', { name: /submit report/i }));

    expect(await screen.findByText('Blue keyring with a bottle opener')).toBeInTheDocument();
    const form = bodyOf(fetchMock, 'POST', '/api/reports');
    expect(form.get('kind')).toBe('found');
    expect(form.get('privateDetails')).toBe('Blue keyring with a bottle opener');
    expect(form.getAll('images')[0].name).toBe('photo.jpg'); // the resized copy, not the original
  });

  it('uploads several photos in one request, up to 4', async () => {
    const fetchMock = routeFetch({
      ...base,
      'POST /api/reports': jsonResponse(201, { report: sampleReport }),
      'GET /api/reports/r1': jsonResponse(200, { report: sampleReport }),
    });
    renderApp('/reports/new');
    await userEvent.selectOptions(await screen.findByLabelText('Category'), 'phone');
    const files = [1, 2, 3].map((n) => new File(['raw'], `${n}.jpg`, { type: 'image/jpeg' }));
    await userEvent.upload(screen.getByLabelText('Photo file'), files);
    expect(await screen.findByAltText('Photo 3')).toBeInTheDocument();
    expect(prepareImage).toHaveBeenCalledTimes(3);

    // Two more were chosen but only one slot is left.
    await userEvent.upload(screen.getByLabelText('Photo file'), [files[0], files[1]]);
    expect(await screen.findByAltText('Photo 4')).toBeInTheDocument();
    expect(screen.queryByAltText('Photo 5')).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('up to 4 photos');
    expect(screen.queryByLabelText('Photo file')).not.toBeInTheDocument(); // no more room

    await userEvent.click(screen.getByRole('button', { name: /submit report/i }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([, o]) => o?.method === 'POST')).toBe(true));
    expect(bodyOf(fetchMock, 'POST', '/api/reports').getAll('images')).toHaveLength(4);
  });

  it('can remove the chosen photo again', async () => {
    routeFetch(base);
    renderApp('/reports/new');
    await userEvent.upload(await screen.findByLabelText('Photo file'), new File(['raw'], 'a.jpg', { type: 'image/jpeg' }));
    expect(await screen.findByAltText('Photo 1')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /remove photo/i }));
    expect(screen.queryByAltText('Photo 1')).not.toBeInTheDocument();
  });

  it('tells the user when a photo cannot be read', async () => {
    prepareImage.mockRejectedValueOnce(new Error('This image could not be read. Try a JPEG or PNG photo.'));
    routeFetch(base);
    renderApp('/reports/new');
    await userEvent.upload(await screen.findByLabelText('Photo file'), new File(['raw'], 'a.heic', { type: 'image/heic' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not be read/i);
    expect(screen.queryByAltText('Photo 1')).not.toBeInTheDocument();
  });

  it('shows server validation errors on the matching field and keeps the form usable', async () => {
    routeFetch({
      ...base,
      'POST /api/reports': jsonResponse(400, { error: 'Validation failed', details: [{ path: 'areaId', message: 'Unknown area for this venue' }] }),
    });
    renderApp('/reports/new');
    await userEvent.selectOptions(await screen.findByLabelText('Category'), 'phone');
    await userEvent.type(screen.getByLabelText('Description'), 'A phone');
    await userEvent.click(screen.getByRole('button', { name: /submit report/i }));
    expect(await screen.findByText('Unknown area for this venue')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /submit report/i })).toBeEnabled();
  });

  it.each([
    [502, 'Image upload failed. Please try again.'],
    [413, 'Image must be 4 MB or smaller'],
    [409, 'You can have at most 50 active reports. Close some first.'],
  ])('shows a %s error from the server', async (status, message) => {
    routeFetch({ ...base, 'POST /api/reports': jsonResponse(status, { error: message }) });
    renderApp('/reports/new');
    await userEvent.selectOptions(await screen.findByLabelText('Category'), 'phone');
    await userEvent.type(screen.getByLabelText('Description'), 'A phone');
    await userEvent.click(screen.getByRole('button', { name: /submit report/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(screen.getByRole('button', { name: /submit report/i })).toBeEnabled();
  });

  it('retries when the categories fail to load', async () => {
    let fail = true;
    routeFetch({ ...base, 'GET /api/reports/categories': () => (fail ? jsonResponse(500, { error: 'Internal server error' }) : jsonResponse(200, { categories: sampleCategories })) });
    renderApp('/reports/new');
    expect(await screen.findByRole('alert')).toHaveTextContent('Internal server error');
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(await screen.findByLabelText('Category')).toBeInTheDocument();
  });

  it('sends admins back to the home page', async () => {
    routeFetch({ ...base, 'GET /api/auth/me': jsonResponse(200, { user: adminUser }) });
    renderApp('/reports/new');
    expect(await screen.findByRole('heading', { name: /hello, asha/i })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /report a lost item/i })).not.toBeInTheDocument();
  });
});

describe('home shortcuts', () => {
  it('offers report links to users', async () => {
    routeFetch(base);
    renderApp('/');
    expect(await screen.findByRole('link', { name: 'Report a lost item' })).toHaveAttribute('href', '/reports/new?kind=lost');
    expect(screen.getByRole('link', { name: 'Report a found item' })).toHaveAttribute('href', '/reports/new?kind=found');
    expect(screen.getByRole('link', { name: 'My reports' })).toHaveAttribute('href', '/reports');
  });
});

describe('my reports page', () => {
  const listOf = (reports, extra = {}) => jsonResponse(200, { reports, page: 1, pageSize: 20, total: reports.length, hasMore: false, ...extra });

  it('lists reports with category, description, place and a link to each', async () => {
    routeFetch({ ...base, 'GET /api/reports/mine': listOf([sampleReport, { ...foundReport, description: 'Set of three keys' }]) });
    renderApp('/reports');
    const links = await screen.findAllByRole('link', { name: /Phone|Keys/ });
    expect(links).toHaveLength(2);
    expect(links[0]).toHaveAttribute('href', '/reports/r1');
    expect(links[1]).toHaveAttribute('href', '/reports/r2');
    expect(screen.getByText('Black phone with a cracked corner')).toBeInTheDocument();
    expect(screen.getByText('Set of three keys')).toBeInTheDocument();
    expect(screen.getAllByText(/Library, Ground Floor/)[0]).toBeInTheDocument();
    expect(screen.getByText(/Lost · Active/)).toBeInTheDocument();
    expect(screen.getByText(/Found · Active/)).toBeInTheDocument();
  });

  it('shows an empty state for a new user and a different one when filters match nothing', async () => {
    routeFetch({ ...base, 'GET /api/reports/mine': listOf([]) });
    renderApp('/reports');
    expect(await screen.findByText('You have not filed any reports yet.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Found' }));
    expect(await screen.findByText('No reports match these filters.')).toBeInTheDocument();
  });

  it('asks the server for the chosen filters and resets to page 1', async () => {
    const fetchMock = routeFetch({ ...base, 'GET /api/reports/mine': listOf([sampleReport], { hasMore: true, total: 30 }) });
    renderApp('/reports');
    await screen.findByText(/Page 1/);
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    await screen.findByText(/Page 1|Page 2/);
    await waitFor(() => expect(fetchMock.mock.calls.some(([u]) => u.includes('page=2'))).toBe(true));
    await userEvent.click(screen.getByRole('button', { name: 'Lost' }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([u]) => u.includes('kind=lost') && u.includes('page=1'))).toBe(true));
    await userEvent.click(screen.getByRole('button', { name: 'All statuses' }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([u]) => u.includes('kind=lost') && !u.includes('status='))).toBe(true));
  });

  it('shows an error with a working retry', async () => {
    let fail = true;
    routeFetch({ ...base, 'GET /api/reports/mine': () => (fail ? jsonResponse(500, { error: 'Internal server error' }) : listOf([sampleReport])) });
    renderApp('/reports');
    expect(await screen.findByRole('alert')).toHaveTextContent('Internal server error');
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(await screen.findByRole('link', { name: /Phone/ })).toBeInTheDocument();
  });
});

describe('report detail page', () => {
  const withReport = (report, extra = {}) => routeFetch({ ...base, [`GET /api/reports/${report.id}`]: jsonResponse(200, { report }), ...extra });

  it('says when an administrator removed the report, without a reason', async () => {
    withReport({ ...foundReport, status: 'closed', removedByAdmin: true });
    renderApp('/reports/r2');
    expect(await screen.findByText(/Removed by an administrator/)).toBeInTheDocument();
    expect(screen.queryByText(/Withdrawn/)).not.toBeInTheDocument();
  });

  it('shows the report, including private details for a found item', async () => {
    withReport(foundReport);
    renderApp('/reports/r2');
    expect(await screen.findByRole('heading', { name: 'Keys' })).toBeInTheDocument();
    expect(screen.getByText('Blue keyring with a bottle opener')).toBeInTheDocument();
    expect(screen.getByText(/only you can see these/i)).toBeInTheDocument();
    expect(screen.queryByText(/Your report has been filed/)).not.toBeInTheDocument();
  });

  it('does not show a private-details section for a lost item', async () => {
    withReport(sampleReport);
    renderApp('/reports/r1');
    await screen.findByRole('heading', { name: 'Phone' });
    expect(screen.queryByText(/private details/i)).not.toBeInTheDocument();
  });

  it('says so when the report does not exist', async () => {
    routeFetch({ ...base, 'GET /api/reports/nope': jsonResponse(404, { error: 'Report not found' }) });
    renderApp('/reports/nope');
    expect(await screen.findByRole('alert')).toHaveTextContent('This report could not be found.');
    expect(screen.queryByRole('button', { name: /try again/i })).not.toBeInTheDocument();
  });

  it('edits a report and shows the saved version', async () => {
    const updated = { ...sampleReport, description: 'Black phone, green case' };
    const fetchMock = withReport(sampleReport, { 'PATCH /api/reports/r1': jsonResponse(200, { report: updated }) });
    renderApp('/reports/r1');
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const description = await screen.findByLabelText('Description');
    expect(description).toHaveValue('Black phone with a cracked corner');
    expect(screen.getByLabelText('Area')).toHaveValue('a1');
    await userEvent.clear(description);
    await userEvent.type(description, 'Black phone, green case');
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));

    expect(await screen.findByText('Black phone, green case')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /save changes/i })).not.toBeInTheDocument();
    const form = bodyOf(fetchMock, 'PATCH', '/api/reports/r1');
    expect(form.get('description')).toBe('Black phone, green case');
    expect(form.has('kind')).toBe(false); // the kind cannot be changed
  });

  it('keeps a no-longer-available area selectable while editing', async () => {
    const report = { ...sampleReport, location: { ...sampleReport.location, areaId: 'gone', areaName: 'Old Wing', zoneId: null, zoneName: null } };
    withReport(report);
    renderApp('/reports/r1');
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    expect(await screen.findByRole('option', { name: 'Old Wing (no longer available)' })).toBeInTheDocument();
    expect(screen.getByLabelText('Area')).toHaveValue('gone');
  });

  it('removes one of several photos and keeps the rest while editing', async () => {
    const urls = ['https://img.test/a.jpg', 'https://img.test/b.jpg'];
    const report = { ...sampleReport, imageUrl: urls[0], imageUrls: urls };
    const fetchMock = withReport(report, { 'PATCH /api/reports/r1': jsonResponse(200, { report: { ...report, imageUrls: [urls[1]] } }) });
    renderApp('/reports/r1');
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Remove photo 1' }));
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(screen.queryByRole('button', { name: /save changes/i })).not.toBeInTheDocument());
    const form = bodyOf(fetchMock, 'PATCH', '/api/reports/r1');
    expect(JSON.parse(form.get('removeImages'))).toEqual([urls[0]]);
    expect(form.has('images')).toBe(false);
  });

  it('removes the photo on request', async () => {
    const report = { ...sampleReport, imageUrl: 'https://img.test/a.jpg', imageUrls: ['https://img.test/a.jpg'] };
    const fetchMock = withReport(report, { 'PATCH /api/reports/r1': jsonResponse(200, { report: { ...report, imageUrl: null, imageUrls: [] } }) });
    renderApp('/reports/r1');
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    await userEvent.click(await screen.findByRole('button', { name: /remove photo/i }));
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(screen.queryByRole('button', { name: /save changes/i })).not.toBeInTheDocument());
    expect(JSON.parse(bodyOf(fetchMock, 'PATCH', '/api/reports/r1').get('removeImages'))).toEqual(['https://img.test/a.jpg']);
  });

  it('stays in edit mode and shows the error when saving fails', async () => {
    withReport(sampleReport, { 'PATCH /api/reports/r1': jsonResponse(409, { error: 'Only active reports can be edited' }) });
    renderApp('/reports/r1');
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    await userEvent.click(await screen.findByRole('button', { name: /save changes/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Only active reports can be edited');
    expect(screen.getByRole('button', { name: /save changes/i })).toBeEnabled();
  });

  it('cancels an edit without saving', async () => {
    const fetchMock = withReport(sampleReport);
    renderApp('/reports/r1');
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: 'Edit' })).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([, o]) => o?.method === 'PATCH')).toBe(false);
  });

  it('withdraws after a confirmation step', async () => {
    const fetchMock = withReport(sampleReport, { 'DELETE /api/reports/r1': jsonResponse(200, { report: { ...sampleReport, status: 'closed' } }) });
    renderApp('/reports/r1');
    await userEvent.click(await screen.findByRole('button', { name: 'Withdraw' }));
    expect(fetchMock.mock.calls.some(([, o]) => o?.method === 'DELETE')).toBe(false); // not yet
    await userEvent.click(screen.getByRole('button', { name: /yes, withdraw/i }));
    expect(await screen.findByText(/Lost · Withdrawn/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Withdraw' })).not.toBeInTheDocument();
  });

  it('lets the user back out of withdrawing', async () => {
    const fetchMock = withReport(sampleReport);
    renderApp('/reports/r1');
    await userEvent.click(await screen.findByRole('button', { name: 'Withdraw' }));
    await userEvent.click(screen.getByRole('button', { name: 'Keep it' }));
    expect(screen.getByRole('button', { name: 'Withdraw' })).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([, o]) => o?.method === 'DELETE')).toBe(false);
  });

  it('offers no edit or withdraw for a report that is not active', async () => {
    withReport({ ...sampleReport, status: 'claimed' });
    renderApp('/reports/r1');
    expect(await screen.findByText(/Lost · Claimed/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Withdraw' })).not.toBeInTheDocument();
  });
});