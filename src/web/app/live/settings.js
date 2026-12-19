// The settings of a company read from Serve, described as the settings window draws them (see sample/settings.js for the
// shape). Each page reads what it shows when it is opened and saves through the same calls the rest of the app uses, so
// what Serve refuses is said by Serve. Only what a page changes is sent; what it leaves alone stays as it was.
import { stack } from '../shell/settings.js';
import { byStrength } from './company.js';

const listOf = (given, key) => Array.isArray(given) ? given : given?.[key] ?? [];
const sameAs = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const words = text => String(text ?? '').split(',').map(one => one.trim()).filter(Boolean);
const criteriaField = (label, help) => ({ key: 'criteria', label, help, kind: 'list', max: 30, add: 'Add a criterion',
  columns: [{ key: 'id', label: 'Short name', width: '150px' }, { key: 'text', label: 'What the reviewer checks', long: true }] });
const HEALTH = [{ value: 'green', label: 'On track' }, { value: 'amber', label: 'At risk' }, { value: 'red', label: 'In trouble' }];
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const SIGN_IN = { default: 'the sign-in of the computer', config_dir: 'a profile folder', api_key_env: 'a key in an environment variable' };

/** client: the company client from the core. company: the company as the frame draws it, for who is in it. */
export function liveSettings(client, company) {
  const api = client.api;
  let guidance = null, review = null, roles = [], projects = [], accounts = [], policy = null, options = null;
  const person = {}, projectPolicy = {};
  // Every model of every account in use, the strongest first, and any the role already names that is no longer offered.
  const pairChoices = role => {
    const offered = accounts.filter(account => !account.disabled).flatMap(account => (account.usage?.models ?? []).filter(model => !model.alias_of).map(model => ({ id: model.id, value: account.id + '|' + model.id, label: `${model.name || model.id} on ${account.name}` })))
      .sort((a, b) => byStrength(a, b));
    const named = (role.worker_model_pairs ?? []).map(pair => ({ value: pair.account_id + '|' + pair.model, label: `${pair.model} on ${pair.account} (not offered now)` })).filter(one => !offered.some(other => other.value === one.value));
    return [...offered, ...named];
  };
  // What is being looked at in the stacked pages. A role belongs to a project or to the company as a whole.
  const chosen = { project: '', role: '', criteriaOf: '', criteriaOfRole: '' };
  const rolesIn = project => roles.filter(role => (role.project?.slug ?? '') === project);
  const roleOf = slug => roles.find(one => one.slug === slug), projectOf = slug => projects.find(one => one.slug === slug), accountOf = name => accounts.find(one => one.name === name);
  const fullest = account => { const used = (account.usage?.windows ?? []).map(w => w.used_pct).filter(n => n != null); return used.length ? `fullest limit ${Math.round(Math.max(...used))}% used` : null; };

  return [
    { id: 'general', scope: 'Company', title: 'General', about: 'The company as a whole.',
      async load() { await client.watch.state().refresh?.(); },
      sections() {
        const state = client.watch.state().value ?? {}, paused = Boolean(state.host_paused);
        return [
          { fields: [{ key: 'name', label: 'Name', kind: 'info', value: company.company.name, source: 'Set when the company was registered' }] },
          { title: 'Stopping work', danger: true, fields: [state.can_pause
            ? { key: 'pausedAll', label: paused ? 'Resume every agent' : 'Pause every agent', help: paused ? 'Every agent is paused. Resuming lets them carry on from where they stopped.' : 'Agents finish the step they are on and wait. Nothing is lost; resume when ready.',
              kind: 'action', danger: !paused, confirm: paused ? null : 'Pause every agent of the company?', run: async () => { await api.host.pause(!paused); await client.watch.state().refresh?.(); } }
            : { key: 'pausedAll', label: 'Pause every agent', kind: 'info', value: paused ? 'Paused' : 'Running', source: 'Changed by an administrator of the server' }] }];
      } },
    { id: 'roles', scope: 'Company', title: 'Roles', about: 'What each role is for, who it answers to and what its holders are told.',
      async load() { roles = listOf(await api.roles.list(), 'positions'); },
      items: { noun: 'role', list: () => roles.map(role => ({ id: role.slug, title: role.title, detail: [role.kind === 'worker' ? 'a pool of workers' : null, role.occupants.length ? role.occupants.join(', ') : 'vacant'].filter(Boolean).join(' · ') })),
        page: slug => ({ get title() { return roleOf(slug)?.title ?? slug; },
          // What a holder may run on is a choice of one model on one account, so the two are chosen together.
          async load() { [roles, accounts] = await Promise.all([api.roles.list().then(given => listOf(given, 'positions')), api.accounts.list().then(given => listOf(given, 'accounts'), () => accounts)]); },
          values: () => { const role = roleOf(slug); return { title: role.title, reports_to: role.reports_to ?? '', can_manage: Boolean(role.can_manage), description: role.description ?? '', role_prompt: role.role_prompt ?? '',
            runs_on: (role.worker_model_pairs ?? []).map(pair => ({ pair: pair.account_id + '|' + pair.model, effort: pair.effort ?? '' })), exhaustion_migration: role.exhaustion_migration ?? 'off' }; },
          save(values) {
            const before = this.values(), { runs_on, ...rest } = Object.fromEntries(Object.entries(values).filter(([key, value]) => !sameAs(value, before[key])));
            return api.roles.define({ slug, ...rest, ...(runs_on ? { worker_model_pairs: runs_on.map(one => ({ account_id: Number(one.pair.split('|')[0]), model: one.pair.slice(one.pair.indexOf('|') + 1), ...(one.effort ? { effort: one.effort } : {}) })) } : {}) });
          },
          sections: () => { const role = roleOf(slug); return [
            { fields: [
              { key: 'title', label: 'Title', kind: 'text' },
              { key: 'reports_to', label: 'Answers to', kind: 'choice', options: [{ value: '', label: 'No one' }, ...roles.filter(one => one.slug !== slug).map(one => ({ value: one.slug, label: one.title }))] },
              { key: 'can_manage', label: 'May manage', help: 'Hire, assign, change roles and settle what the company decides.', kind: 'toggle' },
              { key: 'held', label: 'Held by', kind: 'info', value: role.occupants.join(', ') || 'No one', source: role.kind === 'worker' ? 'A pool of workers' : null }] },
            { title: 'What it does', fields: [
              { key: 'description', label: 'Answerable for', help: 'One or two sentences. Others read this to know who to ask.', kind: 'long' },
              { key: 'role_prompt', label: 'Standing guidance', help: 'Given to every holder before their first turn.', kind: 'long' }] },
            { title: 'What its holders run on', about: 'A new session of this role starts on one of these that has room. With none listed, each account offers its usual model. A person\'s own choice, made from their badge, comes first.', fields: [
              { key: 'runs_on', label: 'Models it may use', kind: 'list', max: 50, add: 'Add a model', columns: [
                { key: 'pair', label: 'Model, and the account it runs on', options: pairChoices(role) },
                { key: 'effort', label: 'Effort', width: '150px', options: [{ value: '', label: 'The model\'s default' }, ...EFFORTS.map(level => ({ value: level, label: level }))] }] },
              { key: 'exhaustion_migration', label: 'When its account runs out', help: 'What happens to work that is waiting.', kind: 'choice', options: [
                { value: 'off', label: 'Wait for the account' }, { value: 'swap', label: 'Move the session to another of these' }, { value: 'handover', label: 'Start afresh on another, from a brief' }] }] }]; } }) } },
    { id: 'people', scope: 'Company', title: 'People', about: 'Everyone in the company. What an agent runs on is changed from its badge.',
      items: { noun: 'person', list: () => company.people.map(p => ({ id: p.handle, title: p.name, detail: `${p.role} · @${p.handle}` })),
        page: handle => ({ get title() { return person[handle]?.name ?? handle; },
          async load() { person[handle] = await api.staff.get(handle); },
          values: () => ({ name: person[handle].name ?? '', expertise: (person[handle].expertise ?? []).join(', '), persona: person[handle].persona ?? '' }),
          save(values) { const before = this.values(); return api.staff.update({ handle, ...(values.name !== before.name ? { name: values.name } : {}), ...(values.persona !== before.persona ? { persona: values.persona } : {}),
            ...(values.expertise !== before.expertise ? { expertise: words(values.expertise) } : {}) }); },
          sections: () => [{ fields: [
            { key: 'name', label: 'Name', kind: 'text' },
            { key: 'role', label: 'Role', kind: 'info', value: person[handle].positions.map(one => one.title).join(', ') || 'None' },
            { key: 'expertise', label: 'Knows about', help: 'Words others can search to find who to ask, with commas between.', kind: 'text' },
            { key: 'persona', label: 'Manner', help: 'How they come across. Added to their prompt.', kind: 'long' }] }] }) } },
    { id: 'accounts', scope: 'Company', title: 'Model accounts', about: 'The sign-ins agents run on. A key or password is never typed here: an account names where the host finds it.',
      async load() { accounts = listOf(await api.accounts.list(), 'accounts'); },
      items: { noun: 'account', list: () => accounts.map(account => ({ id: account.name, title: account.name, detail: [account.provider, account.disabled ? 'not in use' : null, account.usage?.error ?? fullest(account)].filter(Boolean).join(' · ') })),
        page: name => ({ title: name,
          async load() { accounts = listOf(await api.accounts.list(), 'accounts'); },
          values: () => { const account = accountOf(name); return { note: account.note ?? '', default_model: account.default_model ?? '', disabled: Boolean(account.disabled) }; },
          save(values) { const before = this.values(); return api.accounts.define({ name, ...Object.fromEntries(Object.entries(values).filter(([key, value]) => value !== before[key])) }); },
          sections: () => { const account = accountOf(name); return [
            { fields: [
              { key: 'provider', label: 'Maker', kind: 'info', value: account.provider },
              { key: 'signIn', label: 'Signs in with', kind: 'info', value: SIGN_IN[account.kind] ?? account.kind, source: account.value || null },
              { key: 'checked', label: 'Limits', kind: 'info', value: account.usage?.error ?? fullest(account) ?? 'Not known', source: account.checked_at ? 'Checked ' + new Date(account.checked_at).toLocaleString() : 'Never checked' },
              { key: 'check', label: 'Check now', help: 'Asks the maker again for this account\'s limits and models.', kind: 'action', run: () => api.accounts.refresh(name) },
              { key: 'default_model', label: 'Usual model', help: 'Used when neither the person nor the role names one.', kind: 'choice', options: [{ value: '', label: 'Left to the maker' }, ...(account.usage?.models ?? []).filter(model => !model.alias_of).map(model => ({ value: model.id, label: model.name || model.id }))] },
              { key: 'note', label: 'Note', kind: 'text' }] },
            { title: 'Stopping its use', danger: true, fields: [{ key: 'disabled', label: 'Do not start new sessions on it', kind: 'toggle', source: account.disabled_reason || null }] }]; } }) } },
    { id: 'pulls', scope: 'Company', title: 'Pull requests', about: 'When the author of a pull request is reminded to rebase.',
      async load() { policy = await api.forge.prPolicy(); },
      values: () => ({ behind: policy.company }),
      save: values => api.forge.setPrPolicy({ behind_limit: values.behind === '' ? null : values.behind }),
      sections: [{ fields: [{ key: 'behind', label: 'Remind to rebase when behind by', help: '0 never reminds. Empty goes back to the usual 5. A project can set its own, under Projects.', kind: 'number', min: 0, max: 1000, unit: 'commits' }] }] },
    { id: 'projects', scope: 'Company', title: 'Projects', about: 'What the company is building and who leads each.',
      async load() { projects = listOf(await api.projects.list(), 'projects'); },
      items: { noun: 'project', list: () => projects.map(project => ({ id: project.slug, title: project.name, detail: [project.status, project.now].filter(Boolean).join(' · ') })),
        page: slug => ({ get title() { return projectOf(slug)?.name ?? slug; },
          // The reminder is a manager's to read; without it the page still shows the project.
          async load() {
            [projects, projectPolicy[slug]] = await Promise.all([api.projects.list().then(given => listOf(given, 'projects')), api.forge.prPolicy(slug).catch(() => null)]);
          },
          values: () => { const project = projectOf(slug); return { name: project.name, lead: project.lead ?? '', status: project.status, health: project.health, now: project.now ?? '',
            ...(projectPolicy[slug] ? { behind: projectPolicy[slug].override ?? '' } : {}) }; },
          async save(values) {
            const before = this.values(), changed = key => !sameAs(values[key], before[key]), fields = ['name', 'lead', 'status', 'health', 'now'].filter(changed);
            if (fields.length) await api.projects.define({ slug, ...Object.fromEntries(fields.map(key => [key, values[key]])) });
            if ('behind' in values && changed('behind')) await api.forge.setPrPolicy({ project: slug, behind_limit: values.behind === '' ? null : values.behind });
          },
          sections: () => [
            { fields: [
              { key: 'name', label: 'Name', kind: 'text' },
              { key: 'lead', label: 'Led by', kind: 'choice', options: [...(projectOf(slug).lead ? [] : [{ value: '', label: 'No one' }]), ...company.people.map(p => ({ value: p.handle, label: p.name }))] },
              { key: 'status', label: 'Status', kind: 'choice', options: [{ value: 'active', label: 'Active' }, { value: 'paused', label: 'Paused' }, { value: 'complete', label: 'Complete' }] },
              { key: 'health', label: 'Health', kind: 'choice', options: HEALTH },
              { key: 'now', label: 'Now', help: 'One line: where the project is at.', kind: 'text' }] },
            ...(projectPolicy[slug] ? [{ title: 'Changes', fields: [
              { key: 'behind', label: 'Remind to rebase when behind by', help: 'Empty uses the company\'s number.', kind: 'number', min: 0, max: 1000, unit: 'commits', source: `The company's is ${projectPolicy[slug].company}` }] }] : [])] }) } },
    { id: 'guidance', scope: 'Company', title: 'Guidance', about: 'Standing text an agent is given before its first turn, in this order: the company\'s, then its project\'s, then its role\'s.', ...stack([
      { title: 'Company', about: 'Given to everyone.',
        async load() { [guidance, roles, projects] = await Promise.all([api.guidance.company(), api.roles.list().then(given => listOf(given, 'positions')), api.projects.list().then(given => listOf(given, 'projects'))]);
          if (!rolesIn(chosen.project).some(role => role.slug === chosen.role)) chosen.role = rolesIn(chosen.project)[0]?.slug ?? ''; },
        page: () => ({
          values: () => ({ name: guidance.company?.name ?? '', text: guidance.company?.text ?? '' }),
          save: values => api.guidance.setCompany(values.name, values.text),
          sections: [{ about: guidance.exists ? 'Given to everyone.' : 'Nothing is saved yet. Saving it for the first time also turns on the startup templates kept in the company\'s repositories.', fields: [
            { key: 'name', label: 'Heading', help: 'What the text is called in an agent\'s prompt.', kind: 'text' },
            { key: 'text', label: 'Text', kind: 'long', max: 8000 }] }] }) },
      { title: 'Project', about: 'Then, to everyone working on one project.',
        pick: { label: 'Project', options: () => [{ value: '', label: 'Company-wide: no project' }, ...projects.map(project => ({ value: project.slug, label: project.name }))], get: () => chosen.project,
          set: slug => { chosen.project = slug; chosen.role = rolesIn(slug)[0]?.slug ?? ''; } },
        // An older Serve keeps a project's guidance but does not give it to be read; then it is not offered to be written over unseen.
        page: () => !chosen.project ? null : !guidance.projects
          ? { sections: [{ fields: [{ key: 'text', label: 'Text', kind: 'info', value: 'Not shown', source: 'This Serve does not give a project\'s guidance to be read' }] }] }
          : { values: () => ({ text: guidance.projects.find(one => one.slug === chosen.project)?.text ?? '' }),
            save: values => api.guidance.setProject(chosen.project, values.text),
            sections: [{ fields: [{ key: 'text', label: 'Text', kind: 'long', max: 8000 }] }] } },
      { title: 'Role', about: 'Then, to every holder of one role. The same text as on the role\'s own page.',
        pick: { label: 'Role', options: () => rolesIn(chosen.project).map(role => ({ value: role.slug, label: role.title })), get: () => chosen.role, set: slug => { chosen.role = slug; } },
        page: () => roleOf(chosen.role) ? {
          values: () => ({ role_prompt: roleOf(chosen.role).role_prompt ?? '' }),
          save: values => api.roles.define({ slug: chosen.role, role_prompt: values.role_prompt }),
          sections: [{ fields: [{ key: 'role_prompt', label: 'Text', kind: 'long' }] }] } : null }]) },
    { id: 'review', scope: 'Company', title: 'Review criteria', about: 'What a review checks, in this order: the company\'s criteria, then the project\'s, then those of the role of whoever did the work.', ...stack([
      { title: 'Company', about: 'Checked in every review.',
        async load() {
          review = await api.guidance.reviewCriteria();
          if (!review.projects.some(project => project.slug === chosen.criteriaOf)) chosen.criteriaOf = review.projects[0]?.slug ?? '';
          if (!review.roles?.some(role => role.slug === chosen.criteriaOfRole)) chosen.criteriaOfRole = review.roles?.[0]?.slug ?? '';
        },
        page: () => ({ values: () => ({ criteria: review.company }), save: values => api.guidance.setCompanyReviewCriteria(values.criteria),
          sections: [{ fields: [criteriaField('Criteria', 'A short name is lower-case letters, digits and hyphens.')] }] }) },
      { title: 'Project', about: 'Then, in a review of one project.',
        pick: { label: 'Project', options: () => review.projects.map(project => ({ value: project.slug, label: project.name })), get: () => chosen.criteriaOf, set: slug => { chosen.criteriaOf = slug; } },
        page: () => chosen.criteriaOf ? { values: () => ({ criteria: review.projects.find(one => one.slug === chosen.criteriaOf)?.criteria ?? [] }),
          save: values => api.guidance.setProjectReviewCriteria(chosen.criteriaOf, values.criteria),
          sections: [{ fields: [criteriaField('Criteria', 'A short name is lower-case letters, digits and hyphens.')] }] } : null },
      // An older Serve has no criteria for a role; then the level says so.
      { title: 'Role', about: 'Then, in a review of work done in one role.',
        pick: { label: 'Role', options: () => (review.roles ?? []).map(role => ({ value: role.slug, label: role.title })), get: () => chosen.criteriaOfRole, set: slug => { chosen.criteriaOfRole = slug; } },
        page: () => !review.roles ? { sections: [{ fields: [{ key: 'criteria', label: 'Criteria', kind: 'info', value: 'Not offered', source: 'This Serve has no review criteria for a role' }] }] }
          : chosen.criteriaOfRole ? { values: () => ({ criteria: review.roles.find(one => one.slug === chosen.criteriaOfRole)?.criteria ?? [] }),
            save: values => api.guidance.setRoleReviewCriteria(chosen.criteriaOfRole, values.criteria),
            sections: [{ fields: [criteriaField('Criteria', 'A short name is lower-case letters, digits and hyphens.')] }] } : null }]) },
    { id: 'host', scope: 'Server', title: 'How it was started', about: 'The options the host and the server run with. They are set where those are started, not here.',
      async load() { options = await api.settings(); },
      sections: () => [...new Set(options.rows.map(row => row.group))].map(group => ({ title: group, fields: options.rows.filter(row => row.group === group).map(row => (
        { key: row.key, label: row.key, help: row.description, kind: 'info', value: String(row.observed ?? row.default ?? ''), source: [row.source, row.applies].filter(Boolean).join(' · ') })) })) },
  ];
}
