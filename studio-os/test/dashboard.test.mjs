import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import { MongoClient } from 'mongodb';
import { dashboard, shiftDate, studioDate } from '../server/dashboard.mjs';

test('dashboard calculates queues and balances in the studio time zone', () => {
  const now = new Date('2026-12-15T20:00:00Z');
  const result = dashboard({
    leads: [{ createdOn: '2026-12-10' }, { createdOn: '2026-12-09' }, { createdOn: '2026-12-17' }],
    tasks: [
      { id: 'today', dueOn: '2026-12-16', status: 'to-do' },
      { id: 'late', dueOn: '2026-12-15', status: 'in-progress' },
      { id: 'closed', dueOn: '2026-12-15', status: 'completed' },
    ],
    invoices: [
      { status: 'partially-paid', totalMinor: 3000, paidMinor: 1000, dueOn: '2026-12-15' },
      { status: 'sent', totalMinor: 800, paidMinor: 0, dueOn: '2026-12-16' },
      { status: 'sent', totalMinor: 200, paidMinor: 0 },
      { status: 'draft', totalMinor: 9000, paidMinor: 0 },
    ],
    retainers: [{ status: 'active', monthlyMinor: 3500 }, { status: 'paused', monthlyMinor: 400 }],
  }, 7, now);

  assert.equal(result.today, '2026-12-16');
  assert.equal(result.lists.leads.length, 1);
  assert.deepEqual(result.lists.tasksToday.map(row => row.id), ['today']);
  assert.deepEqual(result.lists.tasksOverdue.map(row => row.id), ['late']);
  assert.equal(result.lists.invoicesDue.length, 1);
  assert.equal(result.lists.invoicesOverdue.length, 1);
  assert.equal(result.lists.pendingPayments.length, 3);
  assert.deepEqual(result.amounts, { recurring: 3500, outstanding: 3000 });
});

test('workspace roles scope dashboard records, notification targets, and CRM', async context => {
  const database = 'zeno_dashboard_test_' + randomUUID().replaceAll('-', '');
  const uri = process.env.ZENO_TEST_MONGODB_URI ?? 'mongodb://127.0.0.1:27017';
  const port = process.env.ZENO_TEST_PORT ?? '4184';
  const origin = 'http://127.0.0.1:' + port;
  const mongo = new MongoClient(uri, { serverSelectionTimeoutMS: 3000 });
  const db = mongo.db(database);
  process.env.ZENO_MONGODB_URI = uri;
  process.env.ZENO_MONGODB_DB = database;
  const { bootstrapSuperAdmin, initializeAuth } = await import('../server/auth.mjs');
  const { closeDatabase } = await import('../server/database.mjs');
  const options = { cwd: new URL('..', import.meta.url), env: { ...process.env, PORT: port }, stdio: ['ignore', 'pipe', 'inherit'] };
  let server;

  const access = (cookie) => cookie ? { Cookie: cookie } : {};
  const get = (path, cookie) => fetch(origin + path, { headers: access(cookie) });
  const post = (path, data, cookie) => fetch(origin + path, {
    method: 'POST', headers: { ...access(cookie), 'Content-Type': 'application/json', Origin: origin },
    body: JSON.stringify(data),
  });
  const patch = (path, data, cookie) => fetch(origin + path, {
    method: 'PATCH', headers: { ...access(cookie), 'Content-Type': 'application/json', Origin: origin },
    body: JSON.stringify(data),
  });
  async function signIn(values, role) {
    const response = await post('/api/auth/sign-in', values);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).user.role, role);
    return response.headers.get('set-cookie').split(';')[0];
  }

  try {
    await initializeAuth();
    const owner = { name: 'Test super admin', email: 'super@example.test', password: randomUUID() };
    const superAdmin = await bootstrapSuperAdmin(owner);
    server = spawn(process.execPath, ['server/index.mjs'], options);
    await Promise.race([
      once(server.stdout, 'data', { signal: AbortSignal.timeout(8000) }),
      once(server, 'exit').then(([code]) => { throw new Error('Test server exited with ' + code); }),
    ]);
    assert.equal((await get('/api/dashboard')).status, 401);
    assert.equal((await post('/api/auth/setup', owner)).status, 404);
    const elevated = await signIn(owner, 'super-admin');

    const accounts = {};
    for (const role of ['admin', 'manager', 'team-member']) {
      const email = role + '@example.test';
      const values = { name: role, email, password: randomUUID(), role };
      assert.equal((await post('/api/users', values, elevated)).status, 201);
      const cookie = await signIn(values, role);
      const { _id } = await db.collection('users').findOne({ email });
      accounts[role] = { id: _id, cookie };
      assert.equal((await get('/api/users', cookie)).status, 403);
    }
    const manager = accounts.manager;
    const teamMember = accounts['team-member'];
    const today = studioDate('Asia/Kolkata');
    const yesterday = shiftDate(today, -1);

    await Promise.all([
      db.collection('clients').insertMany([
        { _id: 'client-a', title: 'Client A', status: 'active', managerIds: [manager.id] },
        { _id: 'client-b', title: 'Client B', status: 'active' },
      ]),
      db.collection('projects').insertMany([
        { _id: 'project-a', title: 'Project A', clientId: 'client-a', status: 'in-progress' },
        { _id: 'project-b', title: 'Project B', clientId: 'client-b', status: 'in-progress' },
      ]),
      db.collection('tasks').insertMany([
        { _id: 'task-a', title: 'Task A', projectId: 'project-a', assigneeId: String(teamMember.id), dueOn: today, status: 'to-do' },
        { _id: 'task-b', title: 'Task B', projectId: 'project-b', assigneeId: accounts.admin.id, dueOn: today, status: 'to-do' },
      ]),
      db.collection('content').insertMany([
        { _id: 'post-a', title: 'Post A', projectId: 'project-a', assigneeId: teamMember.id, status: 'internal-review' },
        { _id: 'post-b', title: 'Post B', projectId: 'project-b', assigneeId: accounts.admin.id, status: 'client-approval' },
      ]),
      db.collection('alerts').insertMany([
        { title: 'Assigned', status: 'unread', userId: teamMember.id, recordType: 'task', recordId: 'task-a' },
        { title: 'Out-of-scope task', status: 'unread', userId: teamMember.id, recordType: 'task', recordId: 'task-b' },
        { title: 'Invoice overdue', status: 'unread', userId: superAdmin._id, recordType: 'invoice', recordId: 'invoice-a' },
      ]),
      db.collection('invoices').insertOne({ _id: 'invoice-a', title: 'Invoice A', status: 'sent', totalMinor: 10000, paidMinor: 4000, dueOn: yesterday }),
    ]);

    const snapshots = {};
    for (const [role, cookie] of Object.entries({
      'super-admin': elevated, admin: accounts.admin.cookie, manager: manager.cookie, 'team-member': teamMember.cookie,
    })) {
      const response = await get('/api/dashboard', cookie);
      assert.equal(response.status, 200);
      snapshots[role] = await response.json();
    }
    const managerView = snapshots.manager.lists;
    assert.deepEqual(managerView.clients.map(row => row.id), ['client-a']);
    assert.deepEqual(managerView.projects.map(row => row.id), ['project-a']);
    assert.deepEqual(managerView.tasksToday.map(row => row.id), ['task-a']);
    assert.equal(managerView.workload.length, 1);
    assert.equal(managerView.internalReview.length, 1);
    assert.equal(managerView.clientApproval.length, 0);

    const personalView = snapshots['team-member'].lists;
    assert.deepEqual(personalView.myTasks.map(row => row.id), ['task-a']);
    assert.equal(personalView.internalReview[0].id, 'post-a');
    assert.equal(personalView.alerts.length, 1);
    assert.equal(personalView.alerts[0].related.id, 'task-a');
    assert.equal('clients' in personalView, false);
    assert.equal('workload' in personalView, false);

    assert.equal(snapshots.admin.lists.clients.length, 2);
    assert.equal('amounts' in snapshots.admin, false);
    assert.equal('pendingPayments' in snapshots.admin.lists, false);
    assert.equal(snapshots['super-admin'].amounts.outstanding, 6000);
    assert.equal(snapshots['super-admin'].lists.alerts[0].related.id, 'invoice-a');
    await context.test('CRM validates, filters, edits, archives, and restores the same canonical record', async () => {
      const admin = accounts.admin.cookie;
      const profile = {
        title: 'Bright & Co', status: 'active', industry: 'Retail', website: 'example.test', startOn: today,
        socialProfiles: 'https://example.test/social\n@brightstudio',
        contacts: [{ name: 'Alex', email: 'alex@example.test', phone: '5550101' }],
        managerIds: [String(manager.id)], brand: { voice: 'Conversational', guidelines: 'https://example.test/guidelines', contentRequirements: 'Captions in English' },
      };
      assert.equal((await get('/api/clients')).status, 401);
      assert.equal((await get('/api/clients', teamMember.cookie)).status, 403);
      assert.equal((await post('/api/clients', profile, manager.cookie)).status, 403);
      const first = await post('/api/clients', profile, admin);
      assert.equal(first.status, 201);
      const { id } = await first.json();
      const path = '/api/clients/' + id;
      assert.equal((await post('/api/clients', { ...profile, title: 'BRIGHT  & Co' }, admin)).status, 409);
      assert.equal((await post('/api/clients', { ...profile, title: 'Client B' }, admin)).status, 409);
      assert.equal((await post('/api/clients', { ...profile, title: 'Bad date', startOn: '2026-02-30' }, admin)).status, 400);
      assert.equal((await get('/api/clients/client-b', manager.cookie)).status, 404);
      const found = await (await get('/api/clients?status=active&q=alex%40example.test', manager.cookie)).json();
      assert.deepEqual(found.clients.map(client => client.id), [id]);
      assert.equal(found.clients[0].contact.phone, '5550101');
      assert.equal(found.clients[0].website, 'https://example.test/');
      assert.equal(found.clients[0].socialProfiles, profile.socialProfiles);
      assert.equal((await (await get('/api/clients?status=active&q=5550101', admin)).json()).total, 1);
      assert.equal((await (await get('/api/clients?status=active&q=%40brightstudio', admin)).json()).total, 1);
      assert.equal((await (await get('/api/clients?status=paused&q=Bright', admin)).json()).total, 0);
      assert.equal((await (await get('/api/clients?q=%5B.*%5D', admin)).json()).total, 0);

      const record = (await (await get(path, manager.cookie)).json()).client;
      assert.equal(record.website, 'https://example.test/');
      assert.equal(record.checklist.length, 9);
      assert.deepEqual(record.checklist[0], { id: record.checklist[0].id, title: 'Create the client workspace', done: true });
      assert.equal(record.brand.guidelines, profile.brand.guidelines);
      assert.equal(record.brand.contentRequirements, profile.brand.contentRequirements);
      assert.equal((await patch(path, { action: 'archive', revision: record.revision }, manager.cookie)).status, 403);
      const check = await patch(path, {
        action: 'checklist', revision: record.revision,
        checklist: [{ ...record.checklist[1], done: true }, { title: 'Confirm owner', done: false }],
      }, manager.cookie);
      assert.equal(check.status, 200);
      const checked = (await check.json()).client;
      assert.equal(checked.checklist[0].done, true);
      assert.equal((await patch(path, { action: 'archive', revision: record.revision }, admin)).status, 409);
      const profileEdit = await patch(path, {
        ...profile, action: 'profile', revision: checked.revision, title: 'Bright Studio', status: 'paused', managerIds: [],
        contacts: [{ name: 'Riley', email: 'riley@example.test' }, ...profile.contacts],
      }, manager.cookie);
      assert.equal(profileEdit.status, 200);
      const edited = (await profileEdit.json()).client;
      assert.equal(edited.title, 'Bright Studio');
      assert.equal(edited.status, 'active');
      assert.deepEqual(edited.managerIds, [String(manager.id)]);
      const directory = await (await get('/api/clients?status=active&q=Bright', manager.cookie)).json();
      assert.deepEqual(directory.clients.map(client => client.contact.name), ['Riley']);

      const services = await patch(path, {
        action: 'services', revision: edited.revision,
        services: [
          { name: 'Social media', frequency: 'monthly', priceMinor: 200000, deliverables: 'Content plan' },
          { name: 'Creative support', frequency: 'monthly', priceMinor: 20000 },
          { name: 'Onboarding', frequency: 'one-time', priceMinor: 35000 },
          { name: 'Editing', frequency: 'custom', priceMinor: 9000 },
        ],
      }, elevated);
      assert.equal(services.status, 200);
      const priced = (await services.json()).client;
      assert.equal(priced.services[0].priceMinor, 200000);
      const unpriced = (await (await get(path, admin)).json()).client;
      assert.equal('priceMinor' in unpriced.services[0], false);
      const pricedDirectory = await (await get('/api/clients?status=active&q=Bright', elevated)).json();
      assert.deepEqual(pricedDirectory.clients[0].packageValues, [
        { frequency: 'monthly', amountMinor: 220000 },
        { frequency: 'one-time', amountMinor: 35000 },
        { label: 'Editing', amountMinor: 9000 },
      ]);
      assert.equal('packageValues' in directory.clients[0], false);
      const updated = await patch(path, {
        action: 'services', revision: unpriced.revision,
        services: [{ ...unpriced.services[0], deliverables: 'Updated scope', priceMinor: 1 }, ...unpriced.services.slice(1)],
      }, admin);
      assert.equal(updated.status, 200);
      const latest = (await (await get(path, elevated)).json()).client;
      assert.equal(latest.services[0].priceMinor, 200000);
      assert.equal(latest.services[0].deliverables, 'Updated scope');

      const archivedResult = await patch(path, { action: 'archive', revision: latest.revision }, admin);
      assert.equal(archivedResult.status, 200);
      assert.equal((await (await get('/api/clients?status=active&q=Bright', admin)).json()).total, 0);
      const archived = (await archivedResult.json()).client;
      assert.equal(archived.status, 'archived');
      const restoredResult = await patch(path, { action: 'restore', revision: archived.revision }, admin);
      assert.equal(restoredResult.status, 200);
      const restored = (await restoredResult.json()).client;
      assert.equal(restored.status, 'active');
      assert.equal(restored.id, id);
      assert.equal(restored.activity[0].title, 'Client restored');
      assert.ok((await (await get('/api/dashboard', manager.cookie)).json()).lists.clients.some(client => client.id === id));
    });
    await context.test('won leads convert safely, retain history, and obey role scope', async () => {
      const admin = accounts.admin.cookie;
      const profile = { title: 'Won Business', stage: 'won', source: 'referral', assigneeId: String(manager.id),
        contact: 'Jordan', email: 'jordan@won.example.test', website: 'https://won.example.test', interest: 'Social media', notes: 'Discovery call notes.',
        enquiry: 'Asked about monthly social content.', socialProfiles: '@wonbusiness', lastContactOn: yesterday,
        agreement: { name: 'Social package', packageName: 'Starter', priceMinor: 42000, frequency: 'monthly', deliverables: 'Three posts' },
      };
      async function add(values, cookie = elevated) {
        const response = await post('/api/leads', values, cookie);
        assert.equal(response.status, 201);
        const { id } = await response.json();
        return '/api/leads/' + id;
      }
      assert.equal((await get('/api/leads', teamMember.cookie)).status, 403);
      assert.equal((await post('/api/leads', profile, manager.cookie)).status, 403);
      const lead = await add(profile);
      const inaccessible = await add({ title: 'Admin lead', followUpOn: yesterday, reminder: true }, admin);
      assert.equal((await get(inaccessible, manager.cookie)).status, 404);
      const possibleMatches = await (await get('/api/leads/matches?title=WON%20%20BUSINESS', admin)).json();
      assert.equal(possibleMatches.matches[0].id, lead.split('/').at(-1));
      assert.equal((await (await get('/api/leads/matches?title=Admin%20lead', manager.cookie)).json()).matches.length, 0);
      const leadRows = await (await get('/api/leads?stage=won&q=Won%20Business', admin)).json();
      assert.equal(leadRows.leads[0].website, profile.website + '/');
      assert.equal(leadRows.leads[0].socialProfiles, profile.socialProfiles);
      assert.equal(leadRows.leads[0].notes, profile.notes);
      assert.equal(leadRows.leads[0].lastContactOn, yesterday);
      assert.equal((await post(inaccessible + '/conversion', {}, admin)).status, 409);
      const queue = await (await get('/api/leads?follow=overdue', admin)).json();
      assert.ok(queue.leads.some(row => inaccessible.endsWith(row.id)));
      assert.ok((await (await get('/api/dashboard', admin)).json()).lists.alerts.some(alert => alert.leadId && inaccessible.endsWith(alert.leadId)));
      assert.equal((await post(lead + '/conversion', {}, manager.cookie)).status, 403);

      const original = (await (await get(lead, admin)).json()).lead;
      assert.equal('priceMinor' in original.agreement, false);
      const logged = await patch(lead, { action: 'contact', revision: original.revision, contactOn: today, note: 'Conversation retained.' }, manager.cookie);
      assert.equal(logged.status, 200);
      const before = await (await get(lead + '/conversion', admin)).json();
      assert.deepEqual(before.candidates, []);
      const simultaneous = await Promise.all([post(lead + '/conversion', {}, admin), post(lead + '/conversion', {}, admin)]);
      assert.deepEqual(simultaneous.map(response => response.status), [200, 200]);
      const results = await Promise.all(simultaneous.map(response => response.json()));
      const clientId = results[0].clientId;
      assert.equal(results[1].clientId, clientId);
      assert.equal((await (await post(lead + '/conversion', {}, admin)).json()).clientId, clientId);
      const crm = await (await get('/api/clients/' + clientId, elevated)).json();
      assert.equal(crm.client.status, 'onboarding');
      assert.equal(crm.client.contacts[0].email, profile.email);
      assert.match(crm.client.description, /Asked about monthly social content/);
      assert.equal(crm.client.services[0].priceMinor, 42000);
      assert.equal(crm.sourceLeads.length, 1);
      assert.equal(crm.client.checklist[0].done, true);
      assert.equal((await (await get(lead, admin)).json()).lead.activity.filter(entry => entry.title === 'Won lead converted').length, 1);
      assert.ok((await (await get(lead, admin)).json()).lead.activity.some(entry => entry.note === 'Conversation retained.'));

      const sameBusiness = await add({ ...profile, title: '  WON   BUSINESS ', notes: 'Another history.' });
      assert.equal((await post(sameBusiness + '/conversion', {}, admin)).status, 409);
      const candidates = (await (await get(sameBusiness + '/conversion', admin)).json()).candidates;
      assert.equal(candidates[0].id, clientId);
      const linked = await post(sameBusiness + '/conversion', { clientId }, admin);
      assert.equal(linked.status, 200);
      assert.equal((await linked.json()).clientId, clientId);
      assert.equal(await db.collection('clients').countDocuments({ nameKey: 'won business' }), 1);

      const archived = await patch('/api/clients/' + clientId, { action: 'archive', revision: crm.client.revision + 1 }, admin);
      assert.equal(archived.status, 200);
      const byWebsite = await add({ ...profile, title: 'New trading name', email: 'different@won.example.test' });
      const matching = await (await get(byWebsite + '/conversion', admin)).json();
      assert.equal(matching.candidates[0].id, clientId);
      assert.equal(matching.candidates[0].exactName, false);
      assert.equal(matching.candidates[0].status, 'archived');
      assert.equal((await (await post(byWebsite + '/conversion', { clientId }, admin)).json()).clientId, clientId);
      assert.equal((await (await get('/api/clients/' + clientId, elevated)).json()).client.status, 'archived');

      const overlap = ['First Trading Name', 'Second Trading Name'];
      const aliases = await Promise.all(overlap.map(title => add({ title, stage: 'won', website: 'https://same-owner.example.test' })));
      const raced = await Promise.all(aliases.map(path => post(path + '/conversion', {}, admin)));
      assert.deepEqual(raced.map(response => response.status).sort(), [200, 409]);
      const winner = await raced.find(response => response.status === 200).json();
      const second = aliases[raced.findIndex(response => response.status === 409)];
      assert.equal((await (await post(second + '/conversion', { clientId: winner.clientId }, admin)).json()).clientId, winner.clientId);
      assert.equal(await db.collection('clients').countDocuments({ title: { $in: overlap } }), 1);

      const pipeline = (await (await get('/api/leads/options', admin)).json()).stages;
      const stageOptions = pipeline.map(stage => stage.id === 'won' ? { ...stage, label: 'Accepted' } : stage);
      const customized = await patch('/api/leads/pipeline', { stages: [...stageOptions, { label: 'Qualified' }], revision: 0 }, admin);
      assert.equal(customized.status, 200);
      const config = await customized.json();
      assert.equal(config.stages.find(stage => stage.id === 'won').label, 'Accepted');
      const customId = config.stages.find(stage => stage.label === 'Qualified').id;
      const customLead = await add({ title: 'Historically qualified', stage: customId }, admin);
      assert.equal((await patch('/api/leads/pipeline', { stages: config.stages, revision: 0 }, admin)).status, 409);
      const archivedStage = await patch('/api/leads/pipeline', {
        stages: config.stages.map(stage => stage.id === customId ? { ...stage, archived: true } : stage), revision: config.pipelineRevision,
      }, admin);
      assert.equal(archivedStage.status, 200);
      assert.equal((await post('/api/leads', { title: 'Cannot enter archived stage', stage: customId }, admin)).status, 400);
      assert.equal((await (await get(customLead, admin)).json()).lead.stage, customId);
      assert.equal((await (await get('/api/leads?stage=' + customId, admin)).json()).total, 1);
      assert.equal((await patch('/api/leads/pipeline', { stages: pipeline }, manager.cookie)).status, 403);
    });
    await context.test('projects share dashboard and client filters and create one recurring period', async () => {
      const admin = accounts.admin.cookie;
      const create = (extra, cookie = admin) => post('/api/projects', {
        title: 'January retainer', clientId: 'client-a', managerId: String(manager.id), memberIds: [String(teamMember.id)],
        type: 'retainer', status: 'in-progress', priority: 'normal', recurrence: 'monthly', startOn: '2027-01-31', dueOn: '2027-01-31', scope: 'January package scope',
        templateId: 'monthly', ...extra,
      }, cookie);
      assert.equal((await get('/api/projects')).status, 401);
      assert.equal((await create({}, teamMember.cookie)).status, 403);
      assert.equal((await create({ clientId: 'client-b' }, manager.cookie)).status, 404);
      const response = await create({});
      assert.equal(response.status, 201);
      const { id } = await response.json();
      const path = '/api/projects/' + id;
      const initial = (await (await get(path, teamMember.cookie)).json()).project;
      assert.equal(initial.milestones.length, 2);
      assert.equal(initial.canOpenClient, false);
      assert.equal((await get('/api/projects/project-b', teamMember.cookie)).status, 404);
      assert.equal((await get('/api/projects?client=client-b', manager.cookie)).status, 404);
      assert.equal((await get('/api/projects/options?client=client-a', teamMember.cookie)).status, 403);
      assert.deepEqual((await (await get('/api/projects', teamMember.cookie)).json()).projects.map(project => project.id), [id]);
      const active = await (await get('/api/projects?status=active&client=client-a&q=January', manager.cookie)).json();
      assert.deepEqual(active.projects.map(project => project.id), [id]);
      assert.ok((await (await get('/api/dashboard', manager.cookie)).json()).lists.projects.some(project => project.id === id));
      assert.equal((await patch(path, { action: 'status', revision: initial.revision, status: 'completed' }, teamMember.cookie)).status, 403);
      const commented = await patch(path, { action: 'comment', revision: initial.revision, note: 'Uploaded the first pass.' }, teamMember.cookie);
      assert.equal(commented.status, 200);
      const commentedRow = (await commented.json()).project;
      assert.equal(commentedRow.comments[0].note, 'Uploaded the first pass.');
      const planned = await patch(path, { action: 'plan', revision: commentedRow.revision,
        milestones: [{ title: 'Client review', dueOn: '2027-01-31', done: true }], deliverables: [{ title: 'January concepts', dueOn: '2027-01-31', done: true }], attachments: [] }, manager.cookie);
      assert.equal(planned.status, 200);
      const plannedRow = (await planned.json()).project;
      const budgeted = await patch(path, { action: 'budget', revision: plannedRow.revision, budget: { revenueMinor: 15000, staffMinor: 3000, productionMinor: 1000, method: 'Hours allocated to this project' } }, elevated);
      assert.equal(budgeted.status, 200);
      const budgetedRow = (await budgeted.json()).project;
      assert.equal(budgetedRow.budget.contributionMinor, 11000);
      assert.equal('budget' in (await (await get(path, admin)).json()).project, false);
      assert.equal((await patch(path, { action: 'budget', revision: budgetedRow.revision, budget: {} }, admin)).status, 403);
      const finished = await patch(path, { action: 'status', revision: budgetedRow.revision, status: 'completed' }, manager.cookie);
      assert.equal(finished.status, 200);
      assert.equal((await (await get('/api/projects?status=active&q=January', admin)).json()).total, 0);
      assert.equal((await (await get('/api/projects?client=client-a&month=2027-01&q=January', admin)).json()).projects[0].deliverables.length, 1);
      const retries = await Promise.all([post(path + '/next-period', {}, admin), post(path + '/next-period', {}, manager.cookie)]);
      assert.deepEqual(retries.map(result => result.status), [200, 200]);
      const copiedIds = await Promise.all(retries.map(result => result.json()));
      assert.equal(copiedIds[0].id, copiedIds[1].id);
      const copied = (await (await get('/api/projects/' + copiedIds[0].id, elevated)).json()).project;
      assert.equal(copied.status, 'planning');
      assert.equal(copied.startOn, '2027-02-28');
      assert.equal(copied.milestones[0].done, false);
      assert.equal(copied.budget.staffMinor, null);
      assert.equal((await (await get(path, admin)).json()).project.status, 'completed');
      // Simulate a period generated before recurring date anchors were stored.
      await db.collection('projects').updateOne({ seriesId: id, period: '2027-02' }, { $unset: {
        recurrenceAnchors: '', 'milestones.0.dateAnchor': '', 'deliverables.0.dateAnchor': '',
      } });
      const marchResponse = await post('/api/projects/' + copied.id + '/next-period', {}, manager.cookie);
      assert.equal(marchResponse.status, 200);
      const marchId = (await marchResponse.json()).id;
      const march = (await (await get('/api/projects/' + marchId, elevated)).json()).project;
      assert.equal(march.startOn, '2027-03-31');
      assert.equal(march.dueOn, '2027-03-31');
      assert.equal(march.milestones[0].dueOn, '2027-03-31');
      const inherited = (await (await get('/api/projects/project-a', manager.cookie)).json()).project;
      assert.equal((await patch('/api/projects/project-a', { ...inherited, action: 'profile', clientId: '', status: 'in-progress' }, manager.cookie)).status, 403);
      assert.equal((await (await get('/api/projects/project-a', manager.cookie)).json()).project.clientId, 'client-a');

      const custom = await post('/api/projects/types', { label: 'Website refresh' }, admin);
      assert.equal(custom.status, 201);
      const customId = (await custom.json()).id;
      assert.equal((await post('/api/projects/types', { label: 'WEBSITE   REFRESH' }, admin)).status, 409);
      assert.equal((await post('/api/projects/types', { label: 'Unapproved type' }, manager.cookie)).status, 403);
      const customProject = await create({ title: 'Custom website project', type: customId, templateId: '', recurrence: 'none' });
      assert.equal(customProject.status, 201);
      const customProjectId = (await customProject.json()).id;
      const archivedType = await patch('/api/projects/types/' + customId, { label: 'Website redesign', archived: true, revision: 1 }, admin);
      assert.equal(archivedType.status, 200);
      assert.equal((await create({ title: 'New archived type project', type: customId, templateId: '' })).status, 400);
      const customData = await (await get('/api/projects/' + customProjectId, admin)).json();
      assert.equal(customData.types[customId], 'Website redesign');
      assert.equal('availableTypes' in customData && customId in customData.availableTypes, false);
      assert.equal((await patch('/api/projects/' + customProjectId, { ...customData.project, action: 'profile', title: 'Existing archived type project' }, admin)).status, 200);

      const updatedTemplate = await patch('/api/projects/templates/monthly', { title: 'Monthly studio work', type: 'retainer', scope: 'Default scope', milestones: ['Plan review'], deliverables: ['Content package'] }, admin);
      assert.equal(updatedTemplate.status, 200);
      assert.equal((await (await get('/api/projects/options', admin)).json()).templates.find(template => template.id === 'monthly').title, 'Monthly studio work');
    });
    await context.test('tasks share dashboard and workspace filters and enforce workflow boundaries', async () => {
      const admin = accounts.admin.cookie;
      const base = {
        projectId: 'project-a', clientId: 'client-a', assigneeId: String(teamMember.id), collaboratorIds: [String(manager.id)],
        status: 'to-do', priority: 'normal', repeat: 'none',
      };
      const create = (title, changes = {}, cookie = admin) => post('/api/tasks', { ...base, title, ...changes }, cookie);
      assert.equal((await get('/api/tasks')).status, 401);
      assert.equal((await create('Unauthorized task', {}, teamMember.cookie)).status, 403);
      assert.equal((await create('Wrong client', { clientId: 'client-b' })).status, 400);
      assert.equal((await get('/api/tasks?project=project-b', manager.cookie)).status, 404);
      const first = await create('Proof due today', { dueOn: today, reminderOn: yesterday });
      assert.equal(first.status, 201);
      const { id } = await first.json();
      const path = '/api/tasks/' + id;
      const late = await create('Proof overdue', { dueOn: yesterday }, manager.cookie);
      assert.equal(late.status, 201);
      const lateId = (await late.json()).id;
      assert.equal((await create('Proof complete', { dueOn: today, status: 'completed' })).status, 201);
      const queryRows = async (suffix, cookie = admin) => (await (await get('/api/tasks?' + suffix, cookie)).json()).tasks;
      assert.deepEqual((await queryRows('focus=today&q=Proof')).map(task => task.id), [id]);
      assert.deepEqual((await queryRows('focus=overdue&q=Proof')).map(task => task.id), [lateId]);
      assert.deepEqual(new Set((await queryRows('focus=mine&q=Proof', teamMember.cookie)).map(task => task.id)), new Set([id, lateId]));
      assert.equal((await queryRows('focus=assigned&status=completed&q=Proof', teamMember.cookie))[0].title, 'Proof complete');
      assert.equal((await queryRows('project=project-a&q=Proof')).length, 3);
      assert.equal((await queryRows('client=client-a&q=Task%20A')).length, 1);
      assert.equal((await queryRows('client=client-b&q=Proof')).length, 0);
      assert.equal((await get('/api/tasks?client=client-a', teamMember.cookie)).status, 403);
      assert.equal((await get('/api/tasks/task-b', teamMember.cookie)).status, 404);

      const dashboardView = (await (await get('/api/dashboard', teamMember.cookie)).json()).lists;
      assert.ok(dashboardView.tasksToday.some(task => task.id === id));
      assert.ok(dashboardView.tasksOverdue.some(task => task.id === lateId));
      assert.ok(dashboardView.alerts.some(alert => alert.taskId === id));

      const before = await patch(path + '/dependencies', { beforeIds: [lateId] }, manager.cookie);
      assert.equal(before.status, 200);
      assert.equal((await patch('/api/tasks/' + lateId + '/dependencies', { beforeIds: [id] }, manager.cookie)).status, 409);
      const dependency = (await before.json()).task;
      assert.equal(dependency.dependencies[0].title, 'Proof overdue');
      assert.equal((await patch(path, { revision: dependency.revision, action: 'status', status: 'in-progress' }, teamMember.cookie)).status, 409);
      const lateTask = (await (await get('/api/tasks/' + lateId, manager.cookie)).json()).task;
      assert.equal((await patch('/api/tasks/' + lateId, { revision: lateTask.revision, action: 'status', status: 'completed' }, teamMember.cookie)).status, 200);
      const progress = await patch(path, { revision: dependency.revision, action: 'status', status: 'in-progress' }, teamMember.cookie);
      assert.equal(progress.status, 200);

      const task = (await progress.json()).task;
      assert.equal((await patch(path, { revision: task.revision, action: 'archive' }, teamMember.cookie)).status, 403);
      const planned = await patch(path, { revision: task.revision, action: 'plan', subtasks: [{ title: 'First draft' }], attachments: [{ title: 'Brief', url: 'https://example.test/brief' }] }, manager.cookie);
      assert.equal(planned.status, 200);
      const plan = (await planned.json()).task;
      const done = await patch(path, { revision: plan.revision, action: 'subtasks-progress', doneIds: [plan.subtasks[0].id] }, teamMember.cookie);
      assert.equal(done.status, 200);
      const doneRow = (await done.json()).task;
      assert.equal(doneRow.subtasks[0].done, true);
      const commented = await patch(path, { revision: doneRow.revision, action: 'comment', note: 'Ready for review.', mentions: [String(manager.id)] }, teamMember.cookie);
      assert.equal(commented.status, 200);
      assert.ok((await (await get('/api/dashboard', manager.cookie)).json()).lists.alerts.some(alert => alert.taskId === id && /mention/i.test(alert.title)));
      const archived = await patch(path, { revision: (await commented.json()).task.revision, action: 'archive' }, manager.cookie);
      assert.equal(archived.status, 200);
      assert.equal((await queryRows('focus=today&q=Proof')).length, 0);
      assert.deepEqual((await queryRows('status=archived&q=Proof')).map(row => row.id), [id]);
      assert.equal((await patch(path, { revision: (await archived.json()).task.revision, action: 'restore' }, manager.cookie)).status, 200);

      const repeating = await create('Proof schedule', { repeat: 'weekly', dueOn: today, startOn: yesterday, status: 'completed' });
      const repeatId = (await repeating.json()).id;
      const copies = await Promise.all([post('/api/tasks/' + repeatId + '/next', {}, admin), post('/api/tasks/' + repeatId + '/next', {}, manager.cookie)]);
      assert.deepEqual(copies.map(copy => copy.status), [200, 200]);
      const ids = await Promise.all(copies.map(copy => copy.json()));
      assert.equal(ids[0].id, ids[1].id);
      assert.equal((await (await get('/api/tasks/' + ids[0].id, admin)).json()).task.dueOn, shiftDate(today, 7));
      assert.equal((await (await get('/api/tasks/' + repeatId, admin)).json()).task.status, 'completed');
      const workload = await (await get('/api/tasks?focus=workload&project=project-a', manager.cookie)).json();
      assert.ok(workload.workload.find(person => person.id === String(teamMember.id)).completed >= 2);
      assert.ok((await (await get('/api/tasks?focus=workload', elevated)).json()).workload.some(person => person.id === String(superAdmin._id) && person.assigned === 0));

      const [a, b] = await Promise.all(['Concurrent task', 'Concurrent prerequisite'].map(async title => {
        const response = await create(title);
        assert.equal(response.status, 201);
        return (await response.json()).id;
      }));
      const concurrent = await Promise.all([
        patch('/api/tasks/' + a, { revision: 1, action: 'status', status: 'in-progress' }, manager.cookie),
        patch('/api/tasks/' + a + '/dependencies', { revision: 1, beforeIds: [b] }, manager.cookie),
      ]);
      assert.deepEqual(concurrent.map(result => result.status).sort(), [200, 409]);
      const snapshot = (await (await get('/api/tasks/' + a, admin)).json()).task;
      assert.equal(snapshot.status === 'in-progress' && snapshot.dependencies.some(item => !item.done), false);

      await db.collection('people').insertOne({ _id: 'legacy-assignee', title: 'Legacy Assignee', status: 'active' });
      await db.collection('tasks').insertOne({ _id: 'legacy-task', title: 'Legacy Task', projectId: 'project-a', assigneeId: 'legacy-assignee', status: 'to-do' });
      const legacy = (await (await get('/api/tasks/legacy-task', admin)).json()).task;
      assert.equal(legacy.assignee, 'Legacy Assignee');
      const edit = await patch('/api/tasks/legacy-task', { ...legacy, action: 'profile', repeat: 'none', title: 'Edited Legacy Task' }, admin);
      assert.equal(edit.status, 200);
      assert.equal((await edit.json()).task.assigneeId, 'legacy-assignee');
    });
    await context.test('team profiles, assignments, workload and invitations use existing account permissions', async () => {
      const admin = accounts.admin.cookie;
      const team = '/api/team/' + String(teamMember.id);
      assert.equal((await get('/api/team')).status, 401);
      const mine = (await (await get('/api/team', teamMember.cookie)).json()).members;
      assert.deepEqual(mine.map(row => row.id), [String(teamMember.id)]);
      assert.equal((await get('/api/team/' + String(superAdmin._id), teamMember.cookie)).status, 404);
      const managerDetail = await get(team, manager.cookie);
      assert.equal(managerDetail.status, 200);
      const member = (await managerDetail.json()).member;
      assert.equal('internalNotes' in member, false);
      const elevatedDetail = await (await get(team, elevated)).json();
      assert.ok(elevatedDetail.workload.assigned > 0);
      assert.ok(elevatedDetail.tasks.length > 0);
      const saved = await patch(team, { action: 'profile', revision: member.revision, name: 'Creative Member', phone: '+91 555 0100', engagement: 'contractor',
        startOn: today, availableOn: today, availability: 'limited', skills: 'Motion design', internalNotes: 'Access restricted note' }, elevated);
      assert.equal(saved.status, 200);
      const changed = (await saved.json()).member;
      assert.equal(changed.internalNotes, 'Access restricted note');
      assert.equal('internalNotes' in (await (await get(team, admin)).json()).member, false);
      assert.equal((await (await get('/api/team?q=Motion%20design', admin)).json()).total, 1);
      const ownEdit = await patch(team, { action: 'profile', revision: changed.revision, name: 'Unauthorized rename', phone: '555 0200', availability: 'away',
        skills: 'Motion design', internalNotes: 'Unauthorized edit' }, teamMember.cookie);
      assert.equal(ownEdit.status, 200);
      assert.equal((await ownEdit.json()).member.name, 'Creative Member');
      assert.equal((await (await get(team, elevated)).json()).member.internalNotes, 'Access restricted note');
      assert.equal((await patch(team, { action: 'profile', revision: changed.revision, name: 'Creative Member', availability: 'available' }, admin)).status, 409);

      const grant = await patch(team + '/assignments', { kind: 'project', targetId: 'project-b', assigned: true }, admin);
      assert.equal(grant.status, 200);
      assert.ok((await grant.json()).assignments.projects.some(row => row.id === 'project-b'));
      assert.equal((await get('/api/projects/project-b', teamMember.cookie)).status, 200);
      assert.equal((await patch(team + '/assignments', { kind: 'project', targetId: 'project-b', assigned: false }, admin)).status, 200);
      assert.equal((await get('/api/projects/project-b', teamMember.cookie)).status, 404);
      const allocated = await patch(team + '/assignments', { kind: 'client', targetId: 'client-b', assigned: true }, admin);
      assert.equal(allocated.status, 200);
      assert.ok((await allocated.json()).assignments.clients.some(row => row.id === 'client-b' && row.direct));
      assert.equal((await get('/api/clients/client-b', teamMember.cookie)).status, 403);
      const managerPath = '/api/team/' + String(manager.id);
      assert.equal((await get('/api/projects/project-b', manager.cookie)).status, 404);
      const projectAssignment = { kind: 'project', targetId: 'project-b', assigned: true };
      const managerGrant = await patch(managerPath + '/assignments', projectAssignment, admin);
      assert.equal(managerGrant.status, 200);
      assert.ok((await managerGrant.json()).assignments.projects.some(row => row.id === 'project-b' && row.manager));
      assert.equal((await patch(managerPath + '/assignments', projectAssignment, admin)).status, 200);
      assert.equal((await get('/api/projects/project-b', manager.cookie)).status, 200);
      assert.equal((await patch(managerPath + '/assignments', { ...projectAssignment, assigned: false }, admin)).status, 200);
      assert.equal((await get('/api/projects/project-b', manager.cookie)).status, 404);
      assert.equal((await patch(managerPath + '/assignments', { kind: 'client', targetId: 'client-b', assigned: true }, admin)).status, 200);
      assert.equal((await get('/api/clients/client-b', manager.cookie)).status, 200);
      assert.equal((await patch(managerPath + '/assignments', { kind: 'client', targetId: 'client-b', assigned: false }, admin)).status, 200);
      assert.equal((await get('/api/clients/client-b', manager.cookie)).status, 404);

      const invite = { name: 'Invited Staff', email: 'invited-staff@example.test', role: 'team-member' };
      assert.equal((await post('/api/team/invite', invite, admin)).status, 403);
      const created = await post('/api/team/invite', invite, elevated);
      assert.equal(created.status, 201);
      const first = await created.json();
      const target = '/api/team/' + first.id;
      const password = randomUUID();
      assert.equal((await post('/api/auth/sign-in', { email: invite.email, password })).status, 401);
      assert.equal((await (await get(target, elevated)).json()).member.status, 'invited');
      const reissued = await post(target + '/invite', {}, elevated);
      assert.equal(reissued.status, 200);
      const newest = await reissued.json();
      assert.notEqual(first.token, newest.token);
      assert.equal((await post('/api/auth/accept-invite', { token: first.token, password })).status, 400);
      assert.equal((await post('/api/auth/accept-invite', { token: newest.token, password })).status, 200);
      assert.equal((await post('/api/auth/accept-invite', { token: newest.token, password })).status, 400);
      const signed = await signIn({ email: invite.email, password }, 'team-member');
      const active = (await (await get(target, elevated)).json()).member;
      assert.equal(active.status, 'active');
      assert.equal((await patch(target, { action: 'account', revision: active.revision, role: 'admin', status: 'active' }, admin)).status, 403);
      const deactivated = await patch(target, { action: 'account', revision: active.revision, role: 'manager', status: 'inactive' }, elevated);
      assert.equal(deactivated.status, 200);
      assert.equal((await get('/api/tasks', signed)).status, 401);
      assert.equal((await patch(target + '/assignments', { kind: 'project', targetId: 'project-b', assigned: true }, admin)).status, 409);
      assert.equal((await post('/api/auth/sign-in', { email: invite.email, password })).status, 401);
      const inactive = (await deactivated.json()).member;
      assert.equal((await patch(target, { action: 'account', revision: inactive.revision, role: 'manager', status: 'active' }, elevated)).status, 200);
      assert.equal((await get('/api/dashboard', signed)).status, 401);
      assert.equal((await get('/api/team/me', await signIn({ email: invite.email, password }, 'manager'))).status, 200);
      assert.equal((await patch('/api/team/' + superAdmin._id, { action: 'account', revision: 0, role: 'admin', status: 'inactive' }, elevated)).status, 403);
    });
    await context.test('studio calendar aggregates dates within the caller’s record and team scopes', async () => {
      const calendar = '/api/calendar?start=' + today + '&end=' + today;
      const coll = name => db.collection(name);
      await Promise.all([
        coll('projects').updateOne({ _id: 'project-a' }, { $addToSet: { memberIds: teamMember.id }, $set: {
          milestones: [{ id: 'visible', title: 'Studio handoff', dueOn: today }, { id: 'later', title: 'Next handoff', dueOn: shiftDate(today, 1) }],
        } }),
        coll('projects').updateOne({ _id: 'project-b' }, { $set: { milestones: [{ id: 'private', title: 'Other handoff', dueOn: today }] } }),
        coll('users').updateOne({ _id: teamMember.id }, { $set: { 'teamProfile.availableOn': today, 'teamProfile.availability': 'limited' } }),
        coll('users').updateOne({ _id: accounts.admin.id }, { $set: { 'teamProfile.availableOn': today, 'teamProfile.internalNotes': 'Private schedule note' } }),
        coll('tasks').insertMany([
          { _id: 'calendar-a', title: 'Studio deadline', projectId: 'project-a', assigneeId: teamMember.id, dueOn: today, status: 'to-do' },
          { _id: 'calendar-b', title: 'Other deadline', projectId: 'project-b', assigneeId: accounts.admin.id, dueOn: today, status: 'to-do' },
          { _id: 'calendar-archived', title: 'Old deadline', projectId: 'project-a', assigneeId: teamMember.id, dueOn: today, status: 'archived' },
        ]),
      ]);
      assert.equal((await get(calendar)).status, 401);
      assert.equal((await get('/api/calendar?start=2026-02-30&end=2026-03-01', elevated)).status, 400);
      assert.equal((await get('/api/calendar?start=2026-01-01&end=2026-03-01', elevated)).status, 400);
      const full = await (await get(calendar, elevated)).json();
      assert.ok(full.events.some(event => event.id === 'project-b:private'));
      assert.ok(full.events.some(event => event.id === 'calendar-b'));
      assert.ok(full.events.some(event => event.id === String(accounts.admin.id)));
      assert.ok(!JSON.stringify(full).includes('Private schedule note'));
      for (const viewer of [manager, teamMember]) {
        const response = await get(calendar, viewer.cookie);
        assert.equal(response.status, 200);
        const scoped = await response.json();
        for (const id of ['calendar-a', 'project-a:visible', String(teamMember.id)]) assert.ok(scoped.events.some(event => event.id === id), id);
        for (const id of ['calendar-b', 'calendar-archived', 'project-a:later', 'project-b:private', String(accounts.admin.id)]) {
          assert.ok(!scoped.events.some(event => event.id === id), id);
        }
        assert.ok(!scoped.projects.some(project => project.id === 'project-b'));
        assert.ok(!scoped.clients.some(client => client.id === 'client-b'));
      }
    });
    await context.test('calendar follow-ups and internal events honor audience, lifecycle and dates', async () => {
      const calendar = day => '/api/calendar?start=' + day + '&end=' + day;
      const eventsFor = async (cookie, day = today) => (await (await get(calendar(day), cookie)).json()).events;
      const route = '/api/calendar/events';
      const tomorrow = shiftDate(today, 1);
      const admin = accounts.admin.cookie;
      await db.collection('leads').insertMany([
        { _id: 'follow-manager', title: 'Manager follow-up', assigneeId: manager.id, stage: 'new', followUpOn: today },
        { _id: 'follow-other', title: 'Admin follow-up', assigneeId: accounts.admin.id, stage: 'interested', followUpOn: today },
        { _id: 'follow-closed', title: 'Closed follow-up', assigneeId: manager.id, status: 'won', followUpOn: today },
      ]);
      const leadIds = async cookie => (await eventsFor(cookie)).filter(row => row.kind === 'follow-up').map(row => row.id);
      assert.deepEqual(await leadIds(manager.cookie), ['follow-manager']);
      assert.deepEqual(await leadIds(teamMember.cookie), []);
      assert.deepEqual((await leadIds(admin)).sort(), ['follow-manager', 'follow-other']);

      const studioEvent = { title: 'Studio kickoff', date: today, audience: 'studio' };
      const inviteEvent = { title: 'Creative review', date: today, startTime: '10:00', endTime: '11:00',
        audience: 'participants', memberIds: [String(teamMember.id)], notes: 'Draft discussion' };
      assert.equal((await post(route, studioEvent)).status, 401);
      assert.equal((await post(route, studioEvent, manager.cookie)).status, 403);
      assert.equal((await post(route, { ...inviteEvent, memberIds: [] }, admin)).status, 400);
      assert.equal((await post(route, { ...inviteEvent, endTime: '09:00' }, admin)).status, 400);
      const createdStudio = await post(route, studioEvent, admin);
      const createdInvite = await post(route, inviteEvent, elevated);
      assert.equal(createdStudio.status, 201);
      assert.equal(createdInvite.status, 201);
      const { id: studioId } = await createdStudio.json();
      const { id: inviteId } = await createdInvite.json();
      const managerEvents = await eventsFor(manager.cookie);
      assert.ok(managerEvents.some(row => row.id === studioId));
      assert.ok(!managerEvents.some(row => row.id === inviteId));
      assert.ok(!JSON.stringify(managerEvents).includes('Draft discussion'));
      const invited = (await eventsFor(teamMember.cookie)).find(row => row.id === inviteId);
      assert.equal(invited.notes, 'Draft discussion');
      assert.equal(invited.startTime, '10:00');
      assert.equal(invited.revision, undefined);
      const record = (await eventsFor(admin)).find(row => row.id === inviteId);
      assert.equal((await patch(route + '/' + inviteId, { ...inviteEvent, revision: record.revision, date: tomorrow }, manager.cookie)).status, 403);
      assert.equal((await patch(route + '/' + inviteId, { ...inviteEvent, revision: record.revision, date: tomorrow }, admin)).status, 200);
      assert.equal((await patch(route + '/' + inviteId, { archive: true, revision: record.revision }, admin)).status, 409);
      assert.ok(!(await eventsFor(teamMember.cookie)).some(row => row.id === inviteId));
      assert.ok((await eventsFor(teamMember.cookie, tomorrow)).some(row => row.id === inviteId));
      const moved = (await eventsFor(elevated, tomorrow)).find(row => row.id === inviteId);
      assert.equal((await patch(route + '/' + inviteId, { archive: true, revision: moved.revision }, elevated)).status, 200);
      assert.ok(!(await eventsFor(teamMember.cookie, tomorrow)).some(row => row.id === inviteId));
    });
    await context.test('content studio links scoped tasks, publishing dates and calendar metadata', async () => {
      const base = '/api/content';
      const values = { title: 'Launch carousel', clientId: 'client-a', projectId: 'project-a', taskId: 'calendar-a',
        platform: 'Instagram', format: 'Carousel', campaign: 'Launch', assigneeId: String(teamMember.id),
        status: 'scheduled', approval: 'approved', publishOn: today, caption: 'Introducing our launch',
        references: 'https://example.test/brief' };
      assert.equal((await get(base)).status, 401);
      assert.equal((await post(base, values, teamMember.cookie)).status, 403);
      assert.equal((await post(base, { ...values, publishOn: '' }, manager.cookie)).status, 400);
      assert.equal((await post(base, { ...values, clientId: 'client-b' }, manager.cookie)).status, 400);
      const response = await post(base, values, manager.cookie);
      assert.equal(response.status, 201, await response.clone().text());
      const { id } = await response.json();
      const link = base + '/' + id;
      const assigned = (await (await get(link, teamMember.cookie)).json()).item;
      assert.equal(assigned.task, 'Studio deadline');
      assert.equal(assigned.caption, values.caption);
      assert.equal((await patch(link, { ...values, revision: assigned.revision, status: 'published' }, teamMember.cookie)).status, 403);
      assert.equal((await patch(link, { ...values, revision: 0 }, manager.cookie)).status, 409);
      const task = (await (await get('/api/tasks/calendar-a', teamMember.cookie)).json()).task;
      assert.ok(task.linkedContent.some(item => item.id === id));
      const calendar = '/api/calendar?start=' + today + '&end=' + today;
      const scoped = (await (await get(calendar, teamMember.cookie)).json()).events.find(event => event.id === id);
      assert.equal(scoped.kind, 'content');
      assert.equal(scoped.platform, 'Instagram');
      assert.equal(scoped.status, 'scheduled');
      const dashboardResponse = await (await get('/api/dashboard', teamMember.cookie)).json();
      assert.ok(dashboardResponse.lists.publishing.some(item => item.id === id));
      const unassigned = await post(base, {
        ...values, title: 'Private YouTube post', clientId: 'client-b', projectId: 'project-b', taskId: '',
        assigneeId: String(accounts.admin.id), platform: 'YouTube', status: 'planning',
      }, elevated);
      assert.equal(unassigned.status, 201);
      const { id: unassignedId } = await unassigned.json();
      assert.equal((await get(base + '/' + unassignedId, manager.cookie)).status, 404);
      assert.equal((await get(base + '/' + unassignedId, teamMember.cookie)).status, 404);
      const publicCalendar = (await (await get(calendar, elevated)).json()).events;
      assert.ok(publicCalendar.some(item => item.id === unassignedId && item.status === 'planning' && item.platform === 'YouTube'));
      const publishedOn = shiftDate(today, -1);
      const publication = { ...values, revision: assigned.revision, status: 'published', publishedOn,
        approvalNote: 'Client approved by email', publishedUrl: 'https://example.test/launch' };
      assert.equal((await patch(link, { ...publication, publishedOn: '' }, manager.cookie)).status, 400);
      const saved = await patch(link, publication, manager.cookie);
      assert.equal(saved.status, 200);
      const published = (await saved.json()).item;
      assert.equal(published.approvalNote, 'Client approved by email');
      assert.equal(published.publishOn, today);
      assert.equal(published.publishedOn, publishedOn);
      assert.equal(published.publishedUrl, publication.publishedUrl);
      assert.equal(published.approvalHistory.at(-1).actor, 'manager');
      assert.ok(!(await (await get(calendar, teamMember.cookie)).json()).events.some(item => item.id === id));
      const liveDay = '/api/calendar?start=' + publishedOn + '&end=' + publishedOn;
      assert.ok((await (await get(liveDay, teamMember.cookie)).json()).events.some(item => item.id === id && item.status === 'published'));
      assert.equal((await patch(link, { ...values, revision: published.revision, status: 'archived' }, manager.cookie)).status, 200);
      assert.ok(!(await (await get(calendar, elevated)).json()).events.some(item => item.id === id));
      const list = (await (await get(base + '?platform=Instagram&status=archived&q=Launch', manager.cookie)).json()).items;
      assert.deepEqual(list.map(item => item.id), [id]);
    });
    await context.test('CRM content calendar shows only the selected client’s authorized publications', async () => {
      const forDay = (client, day = today) => '/api/clients/' + client + '/calendar?start=' + day + '&end=' + day;
      const actual = shiftDate(today, -1);
      await db.collection('content').insertMany([
        { _id: 'crm-calendar-a', title: 'Client A scheduled', clientId: 'client-a', platform: 'Instagram', publishOn: today, status: 'scheduled' },
        { _id: 'crm-calendar-b', title: 'Client B scheduled', clientId: 'client-b', platform: 'LinkedIn', publishOn: today, status: 'scheduled' },
        { _id: 'crm-calendar-project', title: 'Project-only legacy content', projectId: 'project-a', publishOn: today, status: 'ready-to-publish' },
        { _id: 'crm-calendar-published', title: 'Client A published', clientId: 'client-a', publishOn: today, publishedOn: actual, status: 'published' },
        { _id: 'crm-calendar-archive', title: 'Archived content', clientId: 'client-a', publishOn: today, status: 'archived' },
        { _id: 'crm-calendar-unlinked', title: 'Legacy client name only', client: 'Client A', publishOn: today, status: 'scheduled' },
      ]);
      assert.equal((await get(forDay('client-a'))).status, 401);
      assert.equal((await get(forDay('client-a'), teamMember.cookie)).status, 403);
      assert.equal((await get(forDay('client-b'), manager.cookie)).status, 404);
      assert.equal((await get(forDay('unknown-client'), elevated)).status, 404);
      for (const cookie of [elevated, accounts.admin.cookie, manager.cookie]) {
        const response = await get(forDay('client-a'), cookie);
        assert.equal(response.status, 200);
        const result = await response.json();
        assert.deepEqual(result.events.map(event => event.id).sort(), ['crm-calendar-a', 'crm-calendar-project']);
        assert.equal(result.events[0].platform, 'Instagram');
        assert.ok(result.events.every(event => event.kind === 'content' && event.date === today));
      }
      const result = await (await get(forDay('client-b'), elevated)).json();
      assert.ok(result.events.some(event => event.id === 'crm-calendar-b'));
      assert.ok(!result.events.some(event => event.id === 'crm-calendar-a'));
      const publishedDay = await (await get(forDay('client-a', actual), manager.cookie)).json();
      assert.ok(publishedDay.events.some(event => event.id === 'crm-calendar-published' && event.date === actual));
    });
    assert.equal((await post('/api/auth/sign-out', {}, teamMember.cookie)).status, 200);
    assert.equal((await get('/api/dashboard', teamMember.cookie)).status, 401);
  } finally {
    if (server?.exitCode === null) {
      server.kill();
      await once(server, 'exit');
    }
    await db.dropDatabase();
    await Promise.all([mongo.close(), closeDatabase()]);
  }
});
