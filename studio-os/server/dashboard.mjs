const collections = ['clients', 'leads', 'projects', 'tasks', 'content', 'invoices', 'retainers', 'people', 'alerts'];
export const activeProjectStatuses = ['planning', 'not-started', 'in-progress', 'under-review'];
export const closedTaskStatuses = ['completed', 'archived', 'cancelled'];

export function shiftDate(date, days) {
  const value = new Date(date + 'T12:00:00Z');
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

export function studioDate(timeZone, now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(now);
  const date = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return [date.year, date.month, date.day].join('-');
}

export function dashboard(source, days, now = new Date(), userId = '') {
  const timeZone = source.timeZone ?? 'Asia/Kolkata';
  const currency = source.currency ?? 'INR';
  const today = studioDate(timeZone, now);
  const since = days ? shiftDate(today, 1 - days) : '';
  const records = Object.fromEntries(collections.map(key => {
    const rows = source[key] ?? [];
    if (!Array.isArray(rows)) throw new Error('Invalid records collection: ' + key);
    return [key, rows];
  }));

  const outstandingTasks = records.tasks.filter(task => !closedTaskStatuses.includes(task.status))
    .sort((left, right) => (left.dueOn || '9999-12-31').localeCompare(right.dueOn || '9999-12-31'));
  const unpaidInvoices = records.invoices.filter(invoice =>
    ['issued', 'sent', 'partially-paid', 'overdue'].includes(invoice.status) && invoice.totalMinor > invoice.paidMinor);
  const activeRetainers = records.retainers.filter(retainer => retainer.status === 'active');
  const lists = {
    clients: records.clients.filter(client => client.status === 'active'),
    leads: records.leads.filter(lead => lead.createdOn >= since && lead.createdOn <= today),
    projects: records.projects.filter(project => activeProjectStatuses.includes(project.status)),
    myTasks: outstandingTasks,
    tasksToday: outstandingTasks.filter(task => task.dueOn === today),
    tasksOverdue: outstandingTasks.filter(task => task.dueOn && task.dueOn < today),
    internalReview: records.content.filter(item => item.status === 'internal-review'),
    clientApproval: records.content.filter(item => item.status === 'client-approval'),
    publishing: records.content.filter(item => item.publishOn && ['ready-to-publish', 'scheduled'].includes(item.status)),
    retainers: activeRetainers,
    invoicesDue: unpaidInvoices.filter(invoice => invoice.dueOn >= today),
    invoicesOverdue: unpaidInvoices.filter(invoice => invoice.dueOn && invoice.dueOn < today),
    pendingPayments: unpaidInvoices,
    workload: records.people.filter(person => person.status === 'active').map(person => {
      const tasks = outstandingTasks.filter(task => task.assigneeId === person.id);
      return { id: person.id, title: person.title, account: person.account === true, amount: tasks.length, status: 'active', tasks };
    }),
    alerts: [
      ...records.alerts.filter(alert => alert.status === 'unread'),
      ...outstandingTasks.filter(task => userId && task.assigneeId === userId && task.remindOn && task.remindOn <= today).map(task => ({
        id: 'task-reminder-' + task.id, title: 'Reminder: ' + task.title, status: 'unread', taskId: task.id,
        description: task.dueOn ? 'Due ' + task.dueOn : '',
      })),
      ...records.leads.filter(lead => userId && lead.assigneeId === userId && lead.reminder && lead.followUpOn && lead.followUpOn <= today
        && !['won', 'lost'].includes(lead.stage ?? lead.status)).map(lead => ({
        id: 'lead-follow-up-' + lead.id, title: 'Follow up with ' + lead.title, status: 'unread', leadId: lead.id,
        description: lead.followUpOn < today ? 'Overdue since ' + lead.followUpOn : 'Follow-up due today.',
      })),
    ],
  };
  lists.publishing.sort((left, right) => left.publishOn.localeCompare(right.publishOn));
  const total = (rows, amount) => rows.reduce((sum, row) => sum + amount(row), 0);

  return {
    today, timeZone, currency, lists,
    amounts: {
      recurring: total(activeRetainers, row => row.monthlyMinor),
      outstanding: total(unpaidInvoices, row => row.totalMinor - row.paidMinor),
    },
  };
}
