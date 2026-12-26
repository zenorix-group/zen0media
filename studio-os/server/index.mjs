import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import {
  acceptInvite, beginSession, createUser, credentials, currentUser, endSession, initializeAuth, isSuperAdmin,
  listUsers, publicUser, validRole, verifyUser,
} from './auth.mjs';
import { dashboard } from './dashboard.mjs';
import { readCalendar, readClientCalendar, saveInternalEvent } from './calendar.mjs';
import { contentOptions, getContent, listContent, saveContent, saveContentSettings } from './content.mjs';
import { dashboardRecords, db } from './database.mjs';
import { createInvoice, getInvoice, invoiceOptions, listInvoices, updateInvoice } from './invoices.mjs';
import { createQuotation, getQuotation, listQuotations, quotationOptions, updateQuotation } from './quotations.mjs';
import { canReadClients, ClientError, clientOptions, createClient, getClient, initializeClients, listClients, updateClient } from './clients.mjs';
import { canManageLeads, conversionDetails, convertLead, createLead, getLead, leadOptions, listLeads, saveLeadStages, similarLeads, updateLead } from './leads.mjs';
import { createProject, getProject, initializeProjects, listProjects, nextProject, projectOptions, saveProjectType, saveTemplate, updateProject } from './projects.mjs';
import { createTask, getTask, initializeTasks, listTasks, nextTask, saveDependencies, taskOptions, updateTask } from './tasks.mjs';
import { changeAssignment, createInvite, getMember, listTeam, reissueInvite, updateMember } from './team.mjs';

const dist = new URL('../dist/', import.meta.url);
const contentTypes = {
  html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8', svg: 'image/svg+xml',
};
const port = Number(process.env.PORT ?? 4174);
const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
let attemptWindow = 0;
let attempts = 0;

function send(response, status, data, headers = {}) {
  response.writeHead(status, { 'Content-Type': 'application/json', ...headers }).end(JSON.stringify(data));
}

function tooManyAttempts() {
  if (Date.now() > attemptWindow) {
    attemptWindow = Date.now() + 60_000;
    attempts = 0;
  }
  return ++attempts > 10;
}

async function readBody(request, maximum = 4096) {
  let length = 0;
  const chunks = [];
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    length += chunk.length;
    if (length > maximum) {
      request.resume();
      return null;
    }
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

async function manageClients(request, response, url) {
  const user = await currentUser(request);
  if (!user) return send(response, 401, { error: 'Sign in to view clients.' });
  if (!canReadClients(user)) return send(response, 403, { error: 'Your role does not have access to the CRM.' });
  const [, , , id, subroute] = url.pathname.split('/');
  if (subroute === 'calendar') {
    if (request.method !== 'GET') return send(response, 405, { error: 'This action is unavailable.' });
    return send(response, 200, await readClientCalendar(user, decodeURIComponent(id), url.searchParams));
  }
  if (request.method === 'GET') {
    if (id === 'options') return send(response, 200, await clientOptions(user));
    return send(response, 200, id ? await getClient(user, decodeURIComponent(id)) : await listClients(user, url.searchParams));
  }
  if (request.headers.origin !== 'http://' + request.headers.host) return send(response, 403, { error: 'Invalid request origin.' });
  if (request.method === 'POST' && !id) return send(response, 201, await createClient(user, await readBody(request, 256000)));
  if (request.method === 'PATCH' && id && id !== 'options') {
    return send(response, 200, await updateClient(user, decodeURIComponent(id), await readBody(request, 256000)));
  }
  return send(response, 405, { error: 'This action is unavailable.' });
}

async function manageLeads(request, response, url) {
  const user = await currentUser(request);
  if (!user) return send(response, 401, { error: 'Sign in to view leads.' });
  if (!canManageLeads(user)) return send(response, 403, { error: 'Your role does not have access to Leads.' });
  const [, , , encoded, action] = url.pathname.split('/');
  const id = encoded && decodeURIComponent(encoded);
  if (request.method === 'GET') {
    if (!id) return send(response, 200, await listLeads(user, url.searchParams));
    if (id === 'options' && !action) return send(response, 200, await leadOptions(user));
    if (id === 'matches' && !action) return send(response, 200, await similarLeads(user, url.searchParams));
    return send(response, 200, action ? await conversionDetails(user, id) : await getLead(user, id));
  }
  if (request.headers.origin !== 'http://' + request.headers.host) return send(response, 403, { error: 'Invalid request origin.' });
  if (request.method === 'POST' && !id) return send(response, 201, await createLead(user, await readBody(request, 128000)));
  if (request.method === 'POST' && action === 'conversion') return send(response, 200, await convertLead(user, id, await readBody(request)));
  if (request.method === 'PATCH' && id && !action) {
    const data = await readBody(request, 128000);
    return send(response, 200, id === 'pipeline' ? await saveLeadStages(user, data) : await updateLead(user, id, data));
  }
  return send(response, 405, { error: 'This action is unavailable.' });
}

async function manageProjects(request, response, url) {
  const user = await currentUser(request);
  if (!user) return send(response, 401, { error: 'Sign in to view projects.' });
  const [, , , encoded, subroute] = url.pathname.split('/');
  const id = encoded && decodeURIComponent(encoded);
  if (request.method === 'GET' && !subroute) {
    if (!id) return send(response, 200, await listProjects(user, url.searchParams));
    if (id === 'options') return send(response, 200, await projectOptions(user, url.searchParams.get('client') ?? ''));
    return send(response, 200, await getProject(user, id));
  }
  if (request.headers.origin !== 'http://' + request.headers.host) return send(response, 403, { error: 'Invalid request origin.' });
  if (request.method === 'POST') {
    if (!id) return send(response, 201, await createProject(user, await readBody(request, 256000)));
    if (id === 'templates' && !subroute) return send(response, 201, await saveTemplate(user, '', await readBody(request, 128000)));
    if (id === 'types' && !subroute) return send(response, 201, await saveProjectType(user, '', await readBody(request)));
    if (subroute === 'next-period') return send(response, 200, await nextProject(user, id));
  }
  if (request.method === 'PATCH' && id) {
    if (id === 'types' && subroute) return send(response, 200, await saveProjectType(user, decodeURIComponent(subroute), await readBody(request)));
    if (id === 'templates' && subroute && subroute !== 'next-period') {
      return send(response, 200, await saveTemplate(user, decodeURIComponent(subroute), await readBody(request, 128000)));
    }
    if (!subroute) return send(response, 200, await updateProject(user, id, await readBody(request, 256000)));
  }
  return send(response, 405, { error: 'This action is unavailable.' });
}

async function manageTasks(request, response, url) {
  const user = await currentUser(request);
  if (!user) return send(response, 401, { error: 'Sign in to view tasks.' });
  const [, , , encoded, action] = url.pathname.split('/');
  const id = encoded && decodeURIComponent(encoded);
  if (request.method === 'GET' && !action) {
    if (!id) return send(response, 200, await listTasks(user, url.searchParams));
    if (id === 'options') return send(response, 200, await taskOptions(user, url.searchParams));
    return send(response, 200, await getTask(user, id));
  }
  if (request.headers.origin !== 'http://' + request.headers.host) return send(response, 403, { error: 'Invalid request origin.' });
  if (request.method === 'POST' && !id) return send(response, 201, await createTask(user, await readBody(request, 256000)));
  if (request.method === 'POST' && action === 'next') return send(response, 200, await nextTask(user, id));
  if (request.method === 'PATCH' && id) {
    if (action === 'dependencies') return send(response, 200, await saveDependencies(user, id, await readBody(request)));
    if (!action) return send(response, 200, await updateTask(user, id, await readBody(request, 256000)));
  }
  return send(response, 405, { error: 'This action is unavailable.' });
}

async function manageTeam(request, response, url) {
  const actor = await currentUser(request);
  if (!actor) return send(response, 401, { error: 'Sign in to view the team.' });
  const [, , , encoded, action] = url.pathname.split('/');
  const id = encoded && (encoded === 'me' ? String(actor._id) : decodeURIComponent(encoded));
  if (request.method === 'GET' && !action) return send(response, 200, id ? await getMember(actor, id) : await listTeam(actor, url.searchParams));
  if (request.headers.origin !== 'http://' + request.headers.host) return send(response, 403, { error: 'Invalid request origin.' });
  if (request.method === 'POST' && id === 'invite' && !action) return send(response, 201, await createInvite(actor, await readBody(request)));
  if (request.method === 'POST' && action === 'invite') return send(response, 200, await reissueInvite(actor, id));
  if (request.method === 'PATCH' && id) {
    if (action === 'assignments') return send(response, 200, await changeAssignment(actor, id, await readBody(request)));
    if (!action) return send(response, 200, await updateMember(actor, id, await readBody(request, 64000)));
  }
  return send(response, 405, { error: 'This action is unavailable.' });
}

async function manageInvoices(request, response, url) {
  const user = await currentUser(request);
  if (!user) return send(response, 401, { error: 'Sign in to view invoices.' });
  if (!isSuperAdmin(user)) return send(response, 403, { error: 'Only super admins can manage invoices.' });
  const id = decodeURIComponent(url.pathname.split('/')[3] ?? '');
  if (request.method === 'GET') {
    if (!id) return send(response, 200, await listInvoices());
    return send(response, 200, id === 'options' ? await invoiceOptions() : await getInvoice(id));
  }
  if (request.headers.origin !== 'http://' + request.headers.host) return send(response, 403, { error: 'Invalid request origin.' });
  if (request.method === 'POST' && !id) return send(response, 201, await createInvoice(user, await readBody(request, 48000)));
  if (request.method === 'PATCH' && id) return send(response, 200, await updateInvoice(user, id, await readBody(request, 48000)));
  return send(response, 405, { error: 'This action is unavailable.' });
}

async function manageQuotations(request, response, url) {
  const user = await currentUser(request);
  if (!user) return send(response, 401, { error: 'Sign in to view quotations.' });
  if (!isSuperAdmin(user)) return send(response, 403, { error: 'Only super admins can manage quotations.' });
  const id = decodeURIComponent(url.pathname.split('/')[3] ?? '');
  if (request.method === 'GET') {
    if (!id) return send(response, 200, await listQuotations());
    return send(response, 200, id === 'options' ? await quotationOptions() : await getQuotation(id));
  }
  if (request.headers.origin !== 'http://' + request.headers.host) return send(response, 403, { error: 'Invalid request origin.' });
  if (request.method === 'POST' && !id) return send(response, 201, await createQuotation(user, await readBody(request, 64000)));
  if (request.method === 'PATCH' && id) return send(response, 200, await updateQuotation(user, id, await readBody(request, 64000)));
  return send(response, 405, { error: 'This action is unavailable.' });
}

async function authenticate(request, response) {
  if (tooManyAttempts()) return send(response, 429, { error: 'Too many sign-in attempts. Try again in a minute.' });
  const values = credentials(await readBody(request));
  const user = values && await verifyUser(values);
  if (!user) return send(response, 401, { error: 'The email or password is incorrect.' });
  attempts = 0;
  const session = await beginSession(user, request);
  return send(response, 200, { user: publicUser(user) }, { 'Set-Cookie': session });
}

async function manageUsers(request, response) {
  const user = await currentUser(request);
  if (!user) return send(response, 401, { error: 'Sign in to manage accounts.' });
  if (!isSuperAdmin(user)) return send(response, 403, { error: 'Only super admins can manage accounts.' });
  if (request.method === 'GET') return send(response, 200, { users: await listUsers() });

  const body = await readBody(request);
  const values = credentials(body);
  if (!values?.name || !validRole(body?.role)) {
    return send(response, 400, { error: 'Enter a name, a valid email, a role, and a password between 12 and 256 characters.' });
  }
  const created = await createUser(values, body.role);
  return created ? send(response, 201, { user: publicUser(created) }) : send(response, 409, { error: 'An account already uses this email address.' });
}

const server = createServer(async (request, response) => {
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('Referrer-Policy', 'no-referrer');
  if (!hosts.includes(request.headers.host)) {
    response.writeHead(403).end();
    return;
  }

  try {
    const url = new URL(request.url, 'http://' + request.headers.host);
    const path = url.pathname;
    if (/^\/api\/invoices(?:\/[^/]{1,180})?$/.test(path)) return await manageInvoices(request, response, url);
    if (/^\/api\/quotations(?:\/[^/]{1,180})?$/.test(path)) return await manageQuotations(request, response, url);
    if (/^\/api\/clients(?:\/[^/]{1,180}(?:\/calendar)?)?$/.test(path)) return await manageClients(request, response, url);
    if (/^\/api\/leads(?:\/[^/]{1,180}(?:\/conversion)?)?$/.test(path)) return await manageLeads(request, response, url);
    if (/^\/api\/projects(?:\/[^/]{1,180}(?:\/[^/]{1,180})?)?$/.test(path)) return await manageProjects(request, response, url);
    if (/^\/api\/tasks(?:\/[^/]{1,180}(?:\/(?:dependencies|next))?)?$/.test(path)) return await manageTasks(request, response, url);
    if (/^\/api\/team(?:\/[^/]{1,180}(?:\/(?:assignments|invite))?)?$/.test(path)) return await manageTeam(request, response, url);
    if (/^\/api\/content(?:\/[^/]{1,180})?$/.test(path)) {
      const user = await currentUser(request);
      if (!user) return send(response, 401, { error: 'Sign in to view Content Studio.' });
      const key = decodeURIComponent(path.split('/')[3] ?? '');
      if (request.method === 'GET') {
        if (!key) return send(response, 200, await listContent(user, url.searchParams));
        return send(response, 200, key === 'options' ? await contentOptions(user) : await getContent(user, key));
      }
      if (request.headers.origin !== 'http://' + request.headers.host) return send(response, 403, { error: 'Invalid request origin.' });
      if ((request.method === 'POST' && !key) || (request.method === 'PATCH' && key)) {
        const data = await readBody(request, 60000);
        if (key === 'settings') return send(response, 200, await saveContentSettings(user, data));
        return send(response, key ? 200 : 201, await saveContent(user, key, data));
      }
      return send(response, 405, { error: 'This action is unavailable.' });
    }
    const calendarEvent = /^\/api\/calendar\/events(?:\/([a-f0-9-]{36}))?$/.exec(path);
    if (calendarEvent) {
      const id = calendarEvent[1];
      if (!(request.method === 'POST' && !id) && !(request.method === 'PATCH' && id)) {
        return send(response, 405, { error: 'This action is unavailable.' });
      }
      if (request.headers.origin !== 'http://' + request.headers.host) return send(response, 403, { error: 'Invalid request origin.' });
      const user = await currentUser(request);
      if (!user) return send(response, 401, { error: 'Sign in to manage internal events.' });
      return send(response, id ? 200 : 201, await saveInternalEvent(user, id, await readBody(request, 24000)));
    }
    if (request.method === 'POST') {
      if (request.headers.origin !== 'http://' + request.headers.host) return send(response, 403, { error: 'Invalid request origin.' });
      if (path === '/api/auth/sign-in') return await authenticate(request, response);
      if (path === '/api/auth/accept-invite') {
        const body = await readBody(request);
        if (!(await acceptInvite(body?.token, body?.password))) return send(response, 400, { error: 'This invitation is invalid or expired. Ask a Super Admin for a new link.' });
        return send(response, 200, { accepted: true }, { 'Set-Cookie': await endSession(request) });
      }
      if (path === '/api/auth/sign-out') return send(response, 200, { user: null }, { 'Set-Cookie': await endSession(request) });
      if (path === '/api/users') return await manageUsers(request, response);
      return send(response, 404, { error: 'Page unavailable.' });
    }
    if (request.method !== 'GET') {
      response.writeHead(405, { Allow: 'GET, POST' }).end();
      return;
    }

    if (path === '/api/auth/session') {
      const user = await currentUser(request);
      return send(response, 200, { user: user ? publicUser(user) : null });
    }
    if (path === '/api/users') return await manageUsers(request, response);
    if (path === '/api/calendar') {
      const user = await currentUser(request);
      if (!user) return send(response, 401, { error: 'Sign in to view the calendar.' });
      return send(response, 200, await readCalendar(user, url.searchParams));
    }
    if (path === '/api/dashboard') {
      const user = await currentUser(request);
      if (!user) return send(response, 401, { error: 'Sign in to view the dashboard.' });
      const days = Number(url.searchParams.get('days') ?? 30);
      if (![0, 7, 30, 90].includes(days)) return send(response, 400, { error: 'Invalid reporting period.' });
      const finance = isSuperAdmin(user);
      const snapshot = dashboard(await dashboardRecords(user), days, new Date(), String(user._id));
      if (!finance) {
        for (const key of ['retainers', 'invoicesDue', 'invoicesOverdue', 'pendingPayments']) delete snapshot.lists[key];
        delete snapshot.amounts;
      }
      if (user.role !== 'team-member') delete snapshot.lists.myTasks;
      if (user.role === 'team-member') {
        for (const key of ['clients', 'leads', 'projects', 'workload']) delete snapshot.lists[key];
      }
      return send(response, 200, snapshot);
    }

    const asset = path === '/' ? '/index.html' : path;
    if (!/^\/(?:index\.html|zeno-media\.svg|assets\/[A-Za-z0-9_.-]+\.(?:js|css))$/.test(asset)) {
      response.writeHead(404).end();
      return;
    }
    const body = await readFile(new URL(asset.slice(1), dist));
    response.writeHead(200, { 'Content-Type': contentTypes[asset.split('.').at(-1)] }).end(body);
  } catch (error) {
    if (error instanceof ClientError) return send(response, error.status, { error: error.message });
    if (error instanceof URIError) return send(response, 400, { error: 'Invalid record reference.' });
    console.error(error);
    send(response, error.code === 'ENOENT' ? 404 : 500, { error: 'Could not complete the request.' });
  }
});

await readFile(new URL('index.html', dist));
try {
  await db.command({ ping: 1 });
  await Promise.all([initializeAuth(), initializeClients(), initializeProjects(), initializeTasks()]);
} catch (error) {
  console.error('Could not connect to local MongoDB. Start mongod or configure ZENO_MONGODB_URI.');
  console.error(error.message);
  process.exit(1);
}
server.listen(port, '127.0.0.1', () => {
  console.log('Zeno Studio OS is running at http://127.0.0.1:' + port);
});
